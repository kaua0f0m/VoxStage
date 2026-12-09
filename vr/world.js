import * as THREE from './vendor/three.module.min.js';

// A theatre-in-the-round arena: the singer stands on a circular stage with the
// crowd, LED walls and lights all around — every direction has something to see.
// Built for Quest-class GPUs: instanced crowd animated in the vertex shader,
// unlit/additive materials, no real-time shadows.
const LIME = new THREE.Color('#d4fb69'), PINK = new THREE.Color('#ff709a'), CYAN = new THREE.Color('#74dbd3');
const PALETTE = [LIME, PINK, CYAN, new THREE.Color('#9b7bff'), new THREE.Color('#ffb36b')];

// Adds colour without touching destination alpha: in VR it looks like normal additive
// light; in mixed reality the passthrough camera stays visible underneath.
function lightBlend(material) {
  material.blending = THREE.CustomBlending;
  material.blendEquation = THREE.AddEquation;
  material.blendSrc = THREE.OneFactor; material.blendDst = THREE.OneFactor;
  material.blendSrcAlpha = THREE.ZeroFactor; material.blendDstAlpha = THREE.OneFactor;
  material.transparent = true; material.depthWrite = false;
  return material;
}

function mulberry(seed) {
  return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

function mergeGeometries(list) {
  const parts = list.map(g => (g.index ? g.toNonIndexed() : g));
  const count = parts.reduce((sum, g) => sum + g.attributes.position.count, 0);
  const position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
  let offset = 0;
  for (const g of parts) {
    position.set(g.attributes.position.array, offset * 3);
    normal.set(g.attributes.normal.array, offset * 3);
    offset += g.attributes.position.count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  return merged;
}

export class StageWorld {
  constructor(scene, board) {
    this.scene = scene;
    this.board = board;
    this.root = new THREE.Group();
    this.arena = new THREE.Group();
    this.root.add(this.arena);
    scene.add(this.root);
    this.time = 0;
    this.beatPulse = 0;
    this.colorIndex = 0;
    this.crowdEnabled = true;
    this.lightLevel = 1;
    this.mode = 'arena';
    this.rand = mulberry(42);
    this.#sky();
    this.#stage();
    this.#venue();
    this.#crowd();
    this.#rig();
    this.#screens();
    this.#confetti();
    this.#roomLights();
    scene.fog = new THREE.FogExp2('#0b0812', 0.012);
    scene.add(new THREE.HemisphereLight('#8f86c9', '#1a1020', 1.6));
    const key = new THREE.DirectionalLight('#ffd9c2', 0.9);
    key.position.set(4, 10, 6);
    scene.add(key);
  }

  // ------------------------------------------------------------------ build
  #sky() {
    const sky = new THREE.Mesh(new THREE.SphereGeometry(180, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {top: {value: new THREE.Color('#05050c')}, horizon: {value: new THREE.Color('#2a1238')}, pulse: {value: 0}},
      vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform float pulse; varying vec3 vDir;
        void main(){ float h = clamp(vDir.y * 1.6 + 0.15, 0.0, 1.0); vec3 c = mix(horizon * (1.0 + pulse * 0.6), top, h); gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
        }`,
    }));
    this.sky = sky;
    this.root.add(sky);
    const count = 1400, positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = this.rand() * Math.PI * 2, phi = Math.acos(this.rand() * 0.9 + 0.1);
      positions.set([Math.sin(phi) * Math.cos(theta) * 160, Math.cos(phi) * 160, Math.sin(phi) * Math.sin(theta) * 160], i * 3);
    }
    const stars = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)),
      new THREE.PointsMaterial({color: '#cfd2ff', size: 0.55, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.8, depthWrite: false}));
    this.stars = stars;
    this.root.add(stars);
    // 360° background (equirectangular photo / video from the song).
    this.panoramaMaterial = new THREE.MeshBasicMaterial({fog: false, depthWrite: false});
    const sphere = new THREE.SphereGeometry(150, 64, 32);
    sphere.scale(-1, 1, 1); // faces inward, image not mirrored
    this.panorama = new THREE.Mesh(sphere, this.panoramaMaterial);
    this.panorama.visible = false;
    this.root.add(this.panorama);
  }

  #stage() {
    const stage = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(3.6, 3.9, 1.3, 64, 1, true), new THREE.MeshLambertMaterial({color: '#141418'}));
    body.position.y = -0.65;
    stage.add(body);
    this.stageFloorUniforms = {time: {value: 0}, beat: {value: 0}, color: {value: LIME.clone()}, level: {value: 0}};
    const floor = new THREE.Mesh(new THREE.CircleGeometry(3.6, 96), new THREE.ShaderMaterial({
      uniforms: this.stageFloorUniforms,
      vertexShader: 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `uniform float time; uniform float beat; uniform float level; uniform vec3 color; varying vec2 vP;
        void main(){
          float r = length(vP); float a = atan(vP.y, vP.x);
          float rings = smoothstep(0.035, 0.0, abs(fract(r * 1.5 - time * 0.25) - 0.5) - 0.46);
          float spokes = smoothstep(0.02, 0.0, abs(fract(a / 6.2831853 * 24.0) - 0.5) - 0.48) * smoothstep(0.6, 1.2, r);
          float edge = smoothstep(3.35, 3.58, r);
          vec3 base = vec3(0.035, 0.035, 0.045) + vec3(0.03) * (1.0 - r / 3.6);
          float lit = (rings * 0.35 + spokes * 0.25) * (0.25 + level * 0.9 + beat * 0.6) + edge * (0.6 + beat * 0.8);
          gl_FragColor = vec4(base + color * lit, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.001;
    stage.add(floor);
    this.edgeRing = new THREE.Mesh(new THREE.TorusGeometry(3.62, 0.035, 8, 128), new THREE.MeshBasicMaterial({color: LIME}));
    this.edgeRing.rotation.x = Math.PI / 2;
    stage.add(this.edgeRing);
    // Monitor wedges facing the singer (front) and a small riser behind.
    const wedgeMaterial = new THREE.MeshLambertMaterial({color: '#1d1d22'});
    for (const angle of [-0.35, 0.35]) {
      const wedge = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.32, 0.45), wedgeMaterial);
      wedge.position.set(Math.sin(angle) * 2.3, 0.16, -Math.cos(angle) * 2.3);
      wedge.rotation.set(-0.45, -angle, 0);
      const grill = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.22), new THREE.MeshBasicMaterial({color: '#0a0a0c'}));
      grill.position.set(0, 0, 0.226);
      wedge.add(grill);
      stage.add(wedge);
    }
    this.stage = stage;
    this.root.add(stage);
  }

  #venue() {
    // Pit floor and stepped tiers rising away from the stage.
    const pit = new THREE.Mesh(new THREE.RingGeometry(3.8, 13.5, 96, 1), new THREE.MeshLambertMaterial({color: '#0f0d14'}));
    pit.rotation.x = -Math.PI / 2;
    pit.position.y = -1.3;
    this.arena.add(pit);
    const profile = [new THREE.Vector2(13.5, -1.3)];
    for (let i = 0; i < 18; i++) {
      const r = 14 + i * 1.2, y = -0.6 + i * 0.55;
      profile.push(new THREE.Vector2(r, y), new THREE.Vector2(r + 1.2, y));
    }
    profile.push(new THREE.Vector2(36, 10), new THREE.Vector2(36, 16));
    const tiers = new THREE.Mesh(new THREE.LatheGeometry(profile, 96), new THREE.MeshLambertMaterial({color: '#141019', side: THREE.DoubleSide}));
    this.arena.add(tiers);
    // Aisle light strips on the tiers.
    const stripMaterial = new THREE.MeshBasicMaterial({color: '#3a2a55'});
    for (let a = 0; a < 8; a++) {
      const angle = a / 8 * Math.PI * 2 + Math.PI / 8;
      for (let i = 0; i < 18; i += 1) {
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.03, 1.15), stripMaterial);
        const r = 14.6 + i * 1.2;
        strip.position.set(Math.sin(angle) * r, -0.58 + i * 0.55, Math.cos(angle) * r);
        strip.rotation.y = angle;
        this.arena.add(strip);
      }
    }
    // Crowd barrier ring.
    const barrier = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 1.1, 96, 1, true), new THREE.MeshLambertMaterial({color: '#2a2a30', side: THREE.DoubleSide}));
    barrier.position.y = -0.75;
    this.arena.add(barrier);
  }

  #crowd() {
    const body = new THREE.CapsuleGeometry(0.21, 0.72, 2, 7);
    body.translate(0, 0.62, 0);
    const head = new THREE.IcosahedronGeometry(0.135, 1);
    head.translate(0, 1.42, 0);
    const armsDown = mergeGeometries([body, head]);
    const armL = new THREE.CapsuleGeometry(0.055, 0.5, 2, 5); armL.rotateZ(0.35); armL.translate(-0.3, 1.55, 0);
    const armR = new THREE.CapsuleGeometry(0.055, 0.5, 2, 5); armR.rotateZ(-0.35); armR.translate(0.3, 1.55, 0);
    const armsUp = mergeGeometries([body, head, armL, armR]);

    this.crowdUniforms = {uTime: {value: 0}, uEnergy: {value: 0}, uBeat: {value: 0}};
    const makeMaterial = () => {
      const material = new THREE.MeshLambertMaterial({color: '#ffffff'});
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, this.crowdUniforms);
        shader.vertexShader = shader.vertexShader
          .replace('#include <common>', '#include <common>\nattribute float aPhase;\nuniform float uTime; uniform float uEnergy; uniform float uBeat;')
          .replace('#include <begin_vertex>', `#include <begin_vertex>
            float tempo = 3.8 + fract(aPhase * 13.0) * 0.9;
            float hop = max(0.0, sin(uTime * tempo + aPhase * 6.2831)) * (0.02 + 0.2 * uEnergy);
            hop += uBeat * 0.16 * step(0.45, fract(aPhase * 7.0)) * uEnergy;
            transformed.y += hop;
            transformed.x += sin(uTime * 1.4 + aPhase * 12.0) * 0.07 * position.y * (0.3 + uEnergy);`);
      };
      return material;
    };
    const spots = [];
    const add = (x, y, z) => spots.push([x, y, z]);
    const rand = this.rand;
    const aisle = angle => { const a = ((angle % (Math.PI / 4)) + Math.PI / 4) % (Math.PI / 4); return Math.abs(a - Math.PI / 8) < 0.035; };
    // Standing pit
    for (let r = 5.2; r < 13; r += 0.78) {
      const n = Math.floor(2 * Math.PI * r / 0.72);
      for (let i = 0; i < n; i++) {
        if (rand() < 0.12) continue;
        const a = (i + rand() * 0.6) / n * Math.PI * 2, rr = r + (rand() - 0.5) * 0.35;
        add(Math.sin(a) * rr, -1.3, Math.cos(a) * rr);
      }
    }
    // Seated/standing tiers
    for (let i = 0; i < 18; i++) {
      const r = 14.6 + i * 1.2, y = -0.6 + i * 0.55, n = Math.floor(2 * Math.PI * r / (0.82 + i * 0.03));
      for (let k = 0; k < n; k++) {
        const a = (k + 0.5) / n * Math.PI * 2;
        if (aisle(a) || rand() < 0.08 + i * 0.012) continue;
        add(Math.sin(a) * r, y, Math.cos(a) * r);
      }
    }
    const upShare = 0.38;
    const groups = [[armsDown, []], [armsUp, []]];
    for (const spot of spots) groups[rand() < upShare ? 1 : 0][1].push(spot);
    const shirt = ['#2b2f45', '#3a2433', '#1f3a3a', '#45392a', '#2a2a2e', '#4a2b54', '#23324d', '#5b3a2e', '#d4fb69', '#ff709a'];
    const matrix = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), color = new THREE.Color();
    this.crowd = [];
    this.headPositions = [];
    for (const [geometry, list] of groups) {
      const mesh = new THREE.InstancedMesh(geometry, makeMaterial(), list.length);
      const phases = new Float32Array(list.length);
      list.forEach(([x, y, z], i) => {
        const scale = 0.88 + rand() * 0.24;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-x, -z));
        matrix.compose(p.set(x, y, z), q, s.set(scale, scale, scale));
        mesh.setMatrixAt(i, matrix);
        const pick = shirt[Math.floor(rand() ** 1.6 * shirt.length)];
        color.set(pick).multiplyScalar(0.55 + rand() * 0.6);
        mesh.setColorAt(i, color);
        phases[i] = rand();
        if (rand() < 0.22) this.headPositions.push([x, y + 1.75 * scale, z, phases[i]]);
      });
      geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.frustumCulled = false;
      this.crowd.push(mesh);
      this.arena.add(mesh);
    }
    this.crowdCount = spots.length;
    // Phone flashlights / lighters swaying above the crowd.
    const lights = this.headPositions, positions = new Float32Array(lights.length * 3), phase = new Float32Array(lights.length);
    lights.forEach(([x, y, z, ph], i) => { positions.set([x, y + 0.35, z], i * 3); phase[i] = ph; });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    this.phoneUniforms = {uTime: {value: 0}, uAmount: {value: 0.6}};
    this.phones = new THREE.Points(geometry, new THREE.ShaderMaterial({
      uniforms: this.phoneUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aPhase; uniform float uTime; uniform float uAmount; varying float vA;
        void main(){ vec3 p = position; p.x += sin(uTime * 1.1 + aPhase * 30.0) * 0.25; p.z += cos(uTime * 0.9 + aPhase * 20.0) * 0.12;
          vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
          vA = uAmount * step(aPhase, uAmount + 0.15); gl_PointSize = 160.0 / -mv.z; }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); float a = smoothstep(0.5, 0.0, d); gl_FragColor = vec4(vec3(1.0, 0.95, 0.82) * a * vA, 1.0); }`,
    }));
    this.phones.frustumCulled = false;
    this.arena.add(this.phones);
  }

  #rig() {
    // Truss ring with moving heads, beams and lasers.
    this.rigGroup = new THREE.Group();
    this.root.add(this.rigGroup);
    const truss = new THREE.Mesh(new THREE.TorusGeometry(6.5, 0.14, 6, 72), new THREE.MeshLambertMaterial({color: '#3b3b44'}));
    truss.rotation.x = Math.PI / 2;
    truss.position.y = 8.5;
    this.rigGroup.add(truss);
    const beamGeometry = new THREE.ConeGeometry(1.5, 12, 24, 1, true);
    beamGeometry.translate(0, -6, 0);
    this.beams = [];
    const beamVertex = 'varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }';
    const beamFragment = 'uniform vec3 color; uniform float intensity; varying vec2 vUv; varying vec3 vN; varying vec3 vV; void main(){ float along = pow(vUv.y, 1.6); float rim = pow(abs(dot(vN, vV)), 1.5); gl_FragColor = vec4(color * along * rim * intensity, 1.0); }';
    const headMaterial = new THREE.MeshLambertMaterial({color: '#222228'});
    for (let i = 0; i < 12; i++) {
      const angle = i / 12 * Math.PI * 2;
      const mount = new THREE.Group();
      mount.position.set(Math.sin(angle) * 6.5, 8.3, Math.cos(angle) * 6.5);
      const head = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.4, 10), headMaterial);
      mount.add(head);
      const pivot = new THREE.Group();
      mount.add(pivot);
      const uniforms = {color: {value: PALETTE[i % PALETTE.length].clone()}, intensity: {value: 0.25}};
      const beam = new THREE.Mesh(beamGeometry, lightBlend(new THREE.ShaderMaterial({uniforms, vertexShader: beamVertex, fragmentShader: beamFragment, side: THREE.DoubleSide})));
      beam.frustumCulled = false;
      pivot.add(beam);
      this.rigGroup.add(mount);
      this.beams.push({mount, pivot, uniforms, angle, offset: i * 0.7});
    }
    this.lasers = [];
    const laserGeometry = new THREE.BoxGeometry(0.025, 0.025, 70);
    laserGeometry.translate(0, 0, -35);
    for (let i = 0; i < 8; i++) {
      const angle = i / 8 * Math.PI * 2 + 0.2;
      const material = lightBlend(new THREE.MeshBasicMaterial({color: i % 2 ? CYAN : LIME, opacity: 0, fog: false, premultipliedAlpha: true}));
      const laser = new THREE.Mesh(laserGeometry, material);
      laser.position.set(Math.sin(angle) * 6.5, 8.6, Math.cos(angle) * 6.5);
      laser.rotation.order = 'YXZ';
      laser.frustumCulled = false;
      this.rigGroup.add(laser);
      this.lasers.push({laser, material, angle});
    }
  }

  #screens() {
    // Four LED walls (lyrics) and four cover-art walls around the arena.
    this.screenMaterial = this.board.material({solid: true});
    this.coverMaterial = new THREE.MeshBasicMaterial({color: '#18161f', fog: false});
    const frameMaterial = new THREE.MeshLambertMaterial({color: '#0c0c10'});
    this.screens = [];
    for (let i = 0; i < 8; i++) {
      const angle = i / 8 * Math.PI * 2, lyric = i % 2 === 0;
      const group = new THREE.Group();
      const w = lyric ? 15 : 7.5, h = lyric ? 7.5 : 7.5;
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lyric ? this.screenMaterial : this.coverMaterial);
      const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.6, h + 0.6, 0.4), frameMaterial);
      frame.position.z = -0.25;
      group.add(frame, screen);
      const r = lyric ? 34 : 34.5;
      group.position.set(Math.sin(angle) * r, lyric ? 15.5 : 14.5, -Math.cos(angle) * r);
      group.lookAt(0, 6, 0);
      this.arena.add(group);
      this.screens.push(group);
    }
  }

  #confetti() {
    const count = 900;
    this.confettiData = {pos: new Float32Array(count * 3), vel: new Float32Array(count * 3), life: 0};
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { const c = PALETTE[i % PALETTE.length]; colors.set([c.r, c.g, c.b], i * 3); }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.confettiData.pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.confetti = new THREE.Points(geometry, new THREE.PointsMaterial({size: 0.09, vertexColors: true, transparent: true, opacity: 1, depthWrite: false}));
    this.confetti.visible = false;
    this.confetti.frustumCulled = false;
    this.root.add(this.confetti);
  }

  #roomLights() {
    // Mixed reality: moving-head spotlights projected onto the real room. The floor
    // disc always works; walls/tables come from WebXR plane detection (Space Setup).
    const COUNT = 6;
    this.roomUniforms = {
      lightPos: {value: [...Array(COUNT)].map(() => new THREE.Vector3())},
      lightDir: {value: [...Array(COUNT)].map(() => new THREE.Vector3(0, -1, 0))},
      lightColor: {value: [...Array(COUNT)].map((_, i) => PALETTE[i % PALETTE.length].clone())},
      intensity: {value: 1}, wash: {value: 0}, washColor: {value: LIME.clone()},
    };
    this.roomMaterial = lightBlend(new THREE.ShaderMaterial({
      uniforms: this.roomUniforms, side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform vec3 lightPos[${COUNT}]; uniform vec3 lightDir[${COUNT}]; uniform vec3 lightColor[${COUNT}]; uniform float intensity; uniform float wash; uniform vec3 washColor; varying vec3 vW;
        void main(){
          vec3 sum = vec3(0.0);
          for (int i = 0; i < ${COUNT}; i++) {
            vec3 L = vW - lightPos[i]; float d = length(L);
            float spot = smoothstep(0.935, 0.975, dot(L / d, lightDir[i]));
            sum += lightColor[i] * spot * 1.6 / (1.0 + 0.12 * d * d);
          }
          sum += washColor * wash * 0.12;
          gl_FragColor = vec4(sum * intensity, 0.0);
        }`,
    }));
    this.roomFloor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), this.roomMaterial);
    this.roomFloor.rotation.x = -Math.PI / 2;
    this.roomFloor.position.y = 0.003;
    this.roomFloor.visible = false;
    this.root.add(this.roomFloor);
    this.roomSurfaces = new Map();
  }

  /** Sync WebXR detected planes (walls, floor, tables) into light-receiving meshes. */
  syncRoomPlanes(frame, referenceSpace, parent) {
    const planes = frame?.detectedPlanes;
    if (!planes) return;
    for (const [plane, mesh] of this.roomSurfaces) {
      if (!planes.has(plane)) { parent.remove(mesh); mesh.geometry.dispose(); this.roomSurfaces.delete(plane); }
    }
    for (const plane of planes) {
      let mesh = this.roomSurfaces.get(plane);
      if (!mesh || mesh.userData.changed !== plane.lastChangedTime) {
        const points = plane.polygon.map(p => [p.x, p.y, p.z]);
        const position = [];
        for (let i = 1; i < points.length - 1; i++) position.push(...points[0], ...points[i], ...points[i + 1]);
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
        if (mesh) { mesh.geometry.dispose(); mesh.geometry = geometry; }
        else {
          mesh = new THREE.Mesh(geometry, this.roomMaterial);
          mesh.matrixAutoUpdate = false;
          mesh.frustumCulled = false;
          parent.add(mesh);
          this.roomSurfaces.set(plane, mesh);
        }
        mesh.userData.changed = plane.lastChangedTime;
      }
      const pose = frame.getPose(plane.planeSpace, referenceSpace);
      if (pose) mesh.matrix.fromArray(pose.transform.matrix);
      mesh.visible = Boolean(pose) && this.mode === 'mixed';
    }
    // Real floor found: the fallback disc would double the light.
    this.roomFloor.visible = this.mode === 'mixed' && ![...planes].some(p => p.orientation === 'horizontal' && (p.semanticLabel === 'floor' || !p.semanticLabel));
  }

  // ------------------------------------------------------------------ public
  burst() {
    const {pos, vel} = this.confettiData;
    for (let i = 0; i < pos.length / 3; i++) {
      const a = this.rand() * Math.PI * 2, r = this.rand() * 4;
      pos.set([Math.sin(a) * r, 9 + this.rand() * 2, Math.cos(a) * r], i * 3);
      vel.set([(this.rand() - 0.5) * 2.5, -0.6 - this.rand() * 1.4, (this.rand() - 0.5) * 2.5], i * 3);
    }
    this.confettiData.life = 9;
    this.confetti.visible = true;
  }

  setCover(texture) {
    this.coverMaterial.map = texture || null;
    this.coverMaterial.color.set(texture ? '#ffffff' : '#18161f');
    this.coverMaterial.needsUpdate = true;
  }

  /** Song background: 2:1 images/videos become the 360° world. */
  setPanorama(texture) {
    if (this.panoramaMaterial.map && this.panoramaMaterial.map !== texture) this.panoramaMaterial.map.dispose?.();
    this.panoramaMaterial.map = texture || null;
    this.panoramaMaterial.needsUpdate = true;
    this.hasPanorama = Boolean(texture);
    if (!texture && this.mode === 'panorama') this.setMode('arena');
    else this.setMode(this.mode);
  }

  setMode(mode) {
    this.mode = mode;
    const arena = mode === 'arena', panorama = mode === 'panorama' && this.hasPanorama, mixed = mode === 'mixed';
    this.sky.visible = arena || (mode === 'panorama' && !this.hasPanorama);
    this.stars.visible = this.sky.visible;
    this.panorama.visible = panorama;
    this.arena.visible = arena || (mode === 'panorama' && !this.hasPanorama);
    this.stage.visible = !mixed;
    this.rigGroup.visible = !mixed;
    this.roomFloor.visible = mixed;
    for (const mesh of this.roomSurfaces.values()) mesh.visible = mixed;
    this.scene.fog = arena ? new THREE.FogExp2('#0b0812', 0.012) : null;
    for (const mesh of this.crowd) mesh.visible = this.crowdEnabled;
    this.phones.visible = this.crowdEnabled;
  }

  setCrowd(enabled) { this.crowdEnabled = enabled; this.setMode(this.mode); }

  update(dt, energy, singing = 0) {
    this.time += dt;
    const t = this.time;
    const level = Math.min(1, energy.smooth * 1.25 + singing * 0.35);
    if (energy.beat > 0.95) {
      this.beatPulse = 1;
      if (this.rand() < 0.18) this.colorIndex = (this.colorIndex + 1) % PALETTE.length;
    }
    this.beatPulse = Math.max(0, this.beatPulse - dt * 3.5);
    const accent = PALETTE[this.colorIndex];
    this.crowdUniforms.uTime.value = t;
    this.crowdUniforms.uEnergy.value = level;
    this.crowdUniforms.uBeat.value = this.beatPulse;
    this.phoneUniforms.uTime.value = t;
    // Lights out for quiet parts → phone lights come up.
    this.phoneUniforms.uAmount.value += ((level < 0.28 ? 0.85 : 0.18) - this.phoneUniforms.uAmount.value) * dt * 0.6;
    this.stageFloorUniforms.time.value = t;
    this.stageFloorUniforms.beat.value = this.beatPulse;
    this.stageFloorUniforms.level.value = level;
    this.stageFloorUniforms.color.value.lerp(accent, dt * 2);
    this.edgeRing.material.color.copy(this.stageFloorUniforms.color.value).multiplyScalar(0.6 + this.beatPulse * 0.8);
    this.sky.material.uniforms.pulse.value = this.beatPulse * 0.5 * this.lightLevel;
    const intensity = (0.12 + level * 0.55 + this.beatPulse * 0.35) * this.lightLevel;
    for (const beam of this.beams) {
      const sweep = t * (0.35 + level * 0.5) + beam.offset;
      beam.pivot.rotation.set(Math.sin(sweep) * 0.6 + 0.15, 0, Math.cos(sweep * 0.8) * 0.6);
      beam.mount.lookAt(0, 8.3, 0);
      beam.uniforms.intensity.value = intensity;
      beam.uniforms.color.value.lerp(this.beatPulse > 0.9 && this.rand() < 0.3 ? PALETTE[(this.colorIndex + 1) % PALETTE.length] : accent, dt * 1.5);
    }
    const laserOn = level > 0.55 ? Math.min(1, (level - 0.55) * 4) : 0;
    for (const item of this.lasers) {
      item.laser.rotation.set(-0.25 - Math.sin(t * 0.7 + item.angle) * 0.2, item.angle + Math.PI + Math.sin(t * 1.3 + item.angle * 2) * 0.7, 0);
      item.material.opacity = laserOn * (0.5 + this.beatPulse * 0.5) * this.lightLevel;
      item.laser.visible = item.material.opacity > 0.01 && this.mode !== 'mixed';
    }
    if (this.mode === 'mixed') {
      // Six moving heads ~2.4 m up around the singer, sweeping across floor and walls.
      const u = this.roomUniforms;
      for (let i = 0; i < u.lightPos.value.length; i++) {
        const a = i / u.lightPos.value.length * Math.PI * 2;
        u.lightPos.value[i].set(Math.sin(a) * 0.8, 2.4, Math.cos(a) * 0.8);
        const sweep = t * (0.4 + level * 0.6) + i * 1.7;
        const reach = 0.6 + 0.5 * Math.sin(sweep * 0.7), heading = a + Math.sin(sweep) * 1.4;
        u.lightDir.value[i].set(Math.sin(heading) * reach, -0.75, Math.cos(heading) * reach).normalize();
        u.lightColor.value[i].lerp(PALETTE[(i + this.colorIndex) % PALETTE.length], dt * 2);
      }
      u.intensity.value = (0.35 + level * 0.8 + this.beatPulse * 0.5) * this.lightLevel;
      u.wash.value = this.beatPulse * this.lightLevel;
      u.washColor.value.copy(accent);
    }
    if (this.confetti.visible) {
      const data = this.confettiData;
      data.life -= dt;
      for (let i = 0; i < data.pos.length; i += 3) {
        data.pos[i] += data.vel[i] * dt + Math.sin(t * 3 + i) * dt * 0.4;
        data.pos[i + 1] = Math.max(-1.3, data.pos[i + 1] + data.vel[i + 1] * dt);
        data.pos[i + 2] += data.vel[i + 2] * dt + Math.cos(t * 2.4 + i) * dt * 0.4;
      }
      this.confetti.geometry.attributes.position.needsUpdate = true;
      this.confetti.material.opacity = Math.min(1, data.life / 2);
      if (data.life <= 0) this.confetti.visible = false;
    }
  }
}
