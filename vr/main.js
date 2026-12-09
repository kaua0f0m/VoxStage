import * as THREE from './vendor/three.module.min.js';
import {StageWorld} from './world.js';
import {LyricsBoard} from './lyrics-board.js';
import {CanvasPanel, UI} from './panel.js';
import {AudioEngine, Microphone} from './audio.js';
import {HostLibrary, DEMO_SONG, prepareDemo} from './source.js';

const $ = id => document.getElementById(id);
const prefs = (() => { try { return JSON.parse(localStorage.getItem('voxstage-vr-prefs') || '{}'); } catch { return {}; } })();
const savePrefs = () => { try { localStorage.setItem('voxstage-vr-prefs', JSON.stringify(prefs)); } catch {} };

// ------------------------------------------------------------------ renderer
const renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
renderer.xr.setFoveation(1);
$('stage').append(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#07060b');
const camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.05, 400);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);
camera.position.set(0, 1.6, 0);

const board = new LyricsBoard();
const world = new StageWorld(scene, board);
const audio = new AudioEngine();
const mic = new Microphone(audio);
const host = new HostLibrary();

Object.assign(audio.volumes, prefs.volumes || {});
world.lightLevel = prefs.lightLevel ?? 1;
const state = {
  songs: [DEMO_SONG], song: null, loading: null, tab: 'songs', listOffset: 0,
  follow: prefs.follow ?? true, micInHand: prefs.micInHand ?? true, crowd: prefs.crowd ?? true,
  envMode: prefs.envMode || 'arena', inXR: false, xrMode: null, menuVisible: true, coverImage: null,
  guideMemory: audio.volumes.lead || 0.3, notice: '',
};
world.setCrowd(state.crowd);

// Lyric board: hovers in front of the singer, lazily following head yaw.
const boardAnchor = new THREE.Group();
const boardMesh = new THREE.Mesh(new THREE.PlaneGeometry(3.0, 1.5), board.material());
boardMesh.position.set(0, 1.55, -3.0);
boardMesh.renderOrder = 5;
boardAnchor.add(boardMesh);
scene.add(boardAnchor);

// Menu panel, left-front at waist height, tilted towards the user.
const panel = new CanvasPanel();
const panelAnchor = new THREE.Group();
panel.mesh.position.set(-0.42, 1.12, -0.78);
panel.mesh.rotation.set(-0.38, 0.42, 0, 'YXZ');
panelAnchor.add(panel.mesh);
scene.add(panelAnchor);
panel.drawFn = drawMenu;

// ------------------------------------------------------------------ helpers
const tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3(), tmpQ = new THREE.Quaternion();
function headPose() {
  camera.getWorldPosition(tmpV);
  camera.getWorldDirection(tmpV2);
  return {position: tmpV.clone(), yaw: Math.atan2(-tmpV2.x, -tmpV2.z), forward: tmpV2.clone()};
}
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
const fmt = s => !Number.isFinite(s) ? '0:00' : `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function recenter() {
  const head = headPose();
  boardAnchor.position.set(head.position.x, 0, head.position.z);
  boardAnchor.rotation.y = head.yaw;
  panelAnchor.position.set(head.position.x, 0, head.position.z);
  panelAnchor.rotation.y = head.yaw;
}

function setNotice(text) { state.notice = text; state.noticeAt = 0; panel.invalidate(); }

// ------------------------------------------------------------------ songs
async function selectSong(song) {
  if (state.loading != null) return;
  audio.ensureContext();
  audio.ctx.resume();
  state.song = song;
  state.loading = 0;
  state.tab = 'now';
  state.coverImage = null;
  board.setSong([], song.title, song.artist);
  board.setMessage('Carregando a música…');
  panel.invalidate();
  updateLauncher();
  try {
    const prepared = song.kind === 'demo' ? await prepareDemo(p => { state.loading = p; panel.invalidate(); }) : await host.prepare(song, p => { state.loading = p; panel.invalidate(); });
    await audio.load(prepared.stems);
    for (const key of ['inst', 'lead', 'back', 'master']) audio.setVolume(key, audio.volumes[key]);
    board.setSong(prepared.lyrics, song.title, song.artist);
    applyMedia(prepared.media);
    state.loading = null;
    await audio.play();
  } catch (error) {
    console.error(error);
    state.loading = null;
    board.setMessage(error.message || 'Não consegui carregar a música.');
  }
  panel.invalidate();
  updateLauncher();
}

const textureLoader = new THREE.TextureLoader();
let backgroundVideo = null;
function applyMedia(media) {
  world.setCover(null);
  world.setPanorama(null);
  if (backgroundVideo) { backgroundVideo.pause(); backgroundVideo.removeAttribute('src'); backgroundVideo = null; }
  if (media.cover) {
    textureLoader.load(media.cover, texture => { texture.colorSpace = THREE.SRGBColorSpace; world.setCover(texture); state.coverImage = texture.image; panel.invalidate(); });
  }
  const usePanorama = texture => {
    world.setPanorama(texture);
    // A 360° background is the point of VR — switch to it unless the user chose otherwise.
    if (prefs.envMode !== 'arena') setEnvironment('panorama', false);
    panel.invalidate();
  };
  if (media.background) {
    textureLoader.load(media.background, texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      const ratio = texture.image.width / texture.image.height;
      if (ratio > 1.9 && ratio < 2.1) usePanorama(texture);
      else if (!media.cover) world.setCover(texture);
    });
  }
  if (media.backgroundVideo) {
    const video = backgroundVideo = document.createElement('video');
    Object.assign(video, {muted: true, loop: true, playsInline: true, crossOrigin: 'anonymous', preload: 'auto', src: media.backgroundVideo});
    video.addEventListener('loadedmetadata', () => {
      const texture = new THREE.VideoTexture(video);
      texture.colorSpace = THREE.SRGBColorSpace;
      const ratio = video.videoWidth / video.videoHeight;
      if (ratio > 1.9 && ratio < 2.1) usePanorama(texture); else world.setCover(texture);
      video.play().catch(() => {});
    }, {once: true});
  }
}

function setEnvironment(mode, remember = true) {
  if (state.xrMode === 'immersive-ar') mode = 'mixed';
  state.envMode = mode;
  if (remember) { prefs.envMode = mode; savePrefs(); }
  world.setMode(mode);
  scene.background = mode === 'mixed' ? null : new THREE.Color('#07060b');
  panel.invalidate();
}

function songIndex() { return state.songs.findIndex(song => song.id === state.song?.id); }
function nextSong(step = 1) {
  if (!state.songs.length) return;
  const index = (songIndex() + step + state.songs.length) % state.songs.length;
  selectSong(state.songs[index]);
}

async function togglePlay() {
  if (!audio.loaded) { if (!state.song) { state.tab = 'songs'; state.menuVisible = true; panel.invalidate(); } return; }
  await audio.toggle();
  panel.invalidate();
  updateLauncher();
}

function toggleGuideVoice() {
  if (!audio.has('lead')) return;
  if (audio.volumes.lead > 0.01) { state.guideMemory = audio.volumes.lead; setVolume('lead', 0); setNotice('Voz guia desligada'); }
  else { setVolume('lead', state.guideMemory || 0.6); setNotice('Voz guia ligada'); }
}

function setVolume(key, value) {
  audio.setVolume(key, value);
  prefs.volumes = {...audio.volumes}; savePrefs();
  panel.invalidate();
}

// Voice return = willzmkv's vocal monitor (vocal-fx.js), on this page's AudioContext.
window.addEventListener('voxstage-vocal-monitor-state', () => panel.invalidate());
async function toggleVocalMonitor() {
  window.VoxStageAudioContext = audio.ensureContext();
  await audio.ctx.resume();
  const running = await window.VoxStageVocalMonitor?.toggle();
  if (running === false && !window.VoxStageVocalMonitor?.isRunning) setNotice('Retorno de voz desligado.');
  panel.invalidate();
}

audio.onended = () => {
  audio.cheer();
  world.burst();
  state.menuVisible = true;
  state.tab = 'songs';
  panel.invalidate();
  updateLauncher();
};

async function toggleMic() {
  try {
    if (mic.active) mic.stop();
    else await mic.start();
  } catch (error) {
    setNotice(error.name === 'NotAllowedError' ? 'Permissão de microfone negada.' : 'Microfone indisponível.');
  }
  panel.invalidate();
}

// ------------------------------------------------------------------ menu
function drawMenu(ui) {
  const ctx = ui.ctx;
  ui.rect(4, 4, ui.width - 8, ui.height - 8, 40, 'rgba(16,16,19,0.94)', '#34343b');
  ui.text('vox', 44, 66, {size: 40, weight: 800});
  ctx.font = ui.font(40, 800);
  const voxWidth = ctx.measureText('vox').width;
  ui.text('stage', 44 + voxWidth, 66, {size: 40, weight: 800, color: UI.lime});
  ui.text('VR', 44 + voxWidth + ctx.measureText('stage').width + 12, 68, {size: 24, weight: 700, color: UI.muted});
  const tabs = [['now', 'Tocando'], ['songs', 'Músicas'], ['stage', 'Palco']];
  tabs.forEach(([id, label], i) => ui.button(`tab-${id}`, 470 + i * 182, 30, 170, 70, label, {active: state.tab === id, size: 26, onClick: () => { state.tab = id; panel.invalidate(); }}));
  ui.rect(40, 120, ui.width - 80, 2, 1, '#2a2a30');
  if (state.tab === 'now') drawNowPlaying(ui);
  else if (state.tab === 'songs') drawSongs(ui);
  else drawStageSettings(ui);
  if (state.notice) ui.text(state.notice, ui.width / 2, ui.height - 76, {size: 24, color: UI.lime, align: 'center', max: ui.width - 80});
  ui.text('Gatilho/pinça: tocar · A: play/pausa · B: voz guia · Grip/X: menu · Y: recentralizar', ui.width / 2, ui.height - 34, {size: 19, color: '#6f6f78', align: 'center', max: ui.width - 60});
}

function drawNowPlaying(ui) {
  const ctx = ui.ctx, song = state.song;
  ui.rect(40, 150, 210, 210, 24, '#24202c');
  if (state.coverImage) {
    ctx.save(); ctx.beginPath(); ctx.roundRect(40, 150, 210, 210, 24); ctx.clip();
    ctx.drawImage(state.coverImage, 40, 150, 210, 210); ctx.restore();
  } else {
    ui.text((song?.title || '♫')[0].toUpperCase(), 145, 258, {size: 96, weight: 800, color: '#ffffffaa', align: 'center'});
  }
  ui.text(song?.title || 'Nenhuma música', 280, 190, {size: 40, weight: 800, max: 700});
  ui.text(song ? song.artist || 'Artista desconhecido' : 'Escolha uma música na aba Músicas', 280, 240, {size: 27, color: UI.muted, max: 700});
  if (song?.lyricProvider === 'lrc.red') ui.text('Letra: lrc.red', 280, 272, {size: 19, color: '#77777f'});
  const parts = [];
  if (audio.has('inst')) parts.push('Instrumental'); if (audio.has('lead')) parts.push('Voz'); if (audio.has('back')) parts.push('Backing'); if (audio.has('full')) parts.push('Faixa completa');
  if (state.loading != null) {
    ui.text(`Baixando do PC… ${Math.round(state.loading * 100)}%`, 280, 300, {size: 24, color: UI.lime});
    ui.rect(280, 325, 700, 10, 5, '#2c2c31'); ui.rect(280, 325, Math.max(10, 700 * state.loading), 10, 5, UI.lime);
  } else if (parts.length) {
    ui.text(parts.join(' · '), 280, 312, {size: 23, color: '#7d7d86', max: 700});
  }
  const y = 400, playing = audio.playing;
  ui.button('back10', 40, y, 150, 110, '', {icon: 'back10', onClick: () => audio.seek(audio.currentTime - 10)});
  ui.button('prev', 205, y, 150, 110, '', {icon: 'prev', onClick: () => audio.currentTime > 3 ? audio.seek(0) : nextSong(-1)});
  ui.button('play', 370, y, 284, 110, '', {icon: playing ? 'pause' : 'play', primary: true, onClick: togglePlay});
  ui.button('next', 669, y, 150, 110, '', {icon: 'next', onClick: () => nextSong(1)});
  ui.button('fwd10', 834, y, 150, 110, '', {icon: 'fwd10', onClick: () => audio.seek(audio.currentTime + 10)});
  const d = audio.duration, t = audio.currentTime;
  ui.slider('seek', 40, 540, 944, d ? t / d : 0, {label: fmt(t), format: () => fmt(d), disabled: !audio.loaded, onChange: u => audio.seek(u * d)});
  const pct = v => `${Math.round(v * 100)}%`;
  ui.slider('vol-inst', 40, 636, 944, audio.volumes.inst, {label: 'Instrumental', format: pct, disabled: !audio.has('inst'), onChange: v => setVolume('inst', v)});
  ui.slider('vol-lead', 40, 724, 944, audio.volumes.lead, {label: 'Voz guia', color: UI.pink, format: pct, disabled: !audio.has('lead'), onChange: v => setVolume('lead', v)});
  ui.slider('vol-back', 40, 812, 944, audio.volumes.back, {label: 'Backing vocals', color: UI.cyan, format: pct, disabled: !audio.has('back'), onChange: v => setVolume('back', v)});
  ui.slider('vol-master', 40, 900, 944, audio.volumes.master, {label: 'Volume geral', format: pct, onChange: v => setVolume('master', v)});
  ui.button('mic', 40, 990, 250, 70, mic.active ? 'Microfone ligado' : 'Ligar microfone', {active: mic.active, size: 23, onClick: toggleMic});
  const vocal = window.VoxStageVocalMonitor;
  ui.button('voice-return', 304, 990, 230, 70, vocal?.isRunning ? 'Retorno ligado' : 'Retorno de voz', {active: vocal?.isRunning, disabled: !vocal, size: 23, onClick: toggleVocalMonitor});
  ui.rect(550, 1016, 300, 18, 9, '#2c2c31');
  if (mic.active) ui.rect(550, 1016, Math.max(18, 300 * mic.state.level), 18, 9, mic.state.level > 0.75 ? UI.pink : UI.lime);
  ui.text(mic.active ? (mic.state.note || '—') : '', 984, 1025, {size: 30, weight: 800, color: UI.lime, align: 'right'});
}

function drawSongs(ui) {
  const rows = 7, rowH = 112, list = state.songs, start = state.listOffset;
  list.slice(start, start + rows).forEach((song, i) => {
    const y = 145 + i * (rowH + 8), current = song.id === state.song?.id;
    const hovered = ui.region(`song-${song.id}`, 40, y, 944, rowH, {onClick: () => selectSong(song)});
    ui.rect(40, y, 944, rowH, 22, current ? '#262d1c' : hovered ? '#26262b' : '#1c1c20', current ? '#55663a' : '#2c2c32');
    ui.text(song.title || 'Sem título', 70, y + 40, {size: 31, weight: 700, max: 640, color: current ? UI.lime : UI.text});
    ui.text(song.artist || 'Artista desconhecido', 70, y + 80, {size: 23, color: UI.muted, max: 640});
    let bx = 964;
    for (const [label, color, show] of [['LETRA', UI.lime, song.hasLyrics], ['STEMS', UI.cyan, song.stems], ['DEMO', UI.pink, song.kind === 'demo']]) {
      if (!show) continue;
      ui.ctx.font = ui.font(18, 800);
      const w = ui.ctx.measureText(label).width + 24;
      bx -= w + 8;
      ui.rect(bx, y + rowH / 2 - 18, w, 36, 10, '#ffffff0d', color + '66');
      ui.text(label, bx + w / 2, y + rowH / 2 + 1, {size: 18, weight: 800, color, align: 'center'});
    }
  });
  const y = 145 + rows * (rowH + 8) + 6;
  ui.button('list-up', 40, y, 120, 76, '', {icon: 'up', disabled: start === 0, onClick: () => { state.listOffset = Math.max(0, start - rows); panel.invalidate(); }});
  ui.button('list-down', 172, y, 120, 76, '', {icon: 'down', disabled: start + rows >= list.length, onClick: () => { state.listOffset = Math.min(Math.max(0, list.length - rows), start + rows); panel.invalidate(); }});
  ui.text(`${list.length} música${list.length === 1 ? '' : 's'}`, 316, y + 39, {size: 24, color: UI.muted});
  ui.button('reload', 704, y, 280, 76, 'Atualizar', {size: 24, disabled: !host.token, onClick: refreshLibrary});
}

function drawStageSettings(ui) {
  let y = 150;
  const label = text => { ui.text(text, 40, y + 18, {size: 24, color: UI.muted}); y += 44; };
  label('Ambiente');
  if (state.xrMode === 'immersive-ar') {
    ui.button('env-mixed', 40, y, 944, 84, 'Realidade mista (sua sala)', {active: true});
  } else {
    ui.button('env-arena', 40, y, 466, 84, 'Arena 360°', {active: state.envMode === 'arena', onClick: () => setEnvironment('arena')});
    ui.button('env-pano', 518, y, 466, 84, world.hasPanorama ? 'Fundo 360° da música' : 'Sem fundo 360°', {active: state.envMode === 'panorama' && world.hasPanorama, disabled: !world.hasPanorama, size: 25, onClick: () => setEnvironment('panorama')});
  }
  y += 112;
  label('Plateia ao redor');
  ui.button('crowd-on', 40, y, 466, 80, 'Ligada', {active: state.crowd, onClick: () => { state.crowd = prefs.crowd = true; world.setCrowd(true); savePrefs(); panel.invalidate(); }});
  ui.button('crowd-off', 518, y, 466, 80, 'Desligada', {active: !state.crowd, onClick: () => { state.crowd = prefs.crowd = false; world.setCrowd(false); savePrefs(); panel.invalidate(); }});
  y += 108;
  label('Letra');
  ui.button('follow-on', 40, y, 466, 80, 'Segue o olhar', {active: state.follow, onClick: () => { state.follow = prefs.follow = true; savePrefs(); panel.invalidate(); }});
  ui.button('follow-off', 518, y, 466, 80, 'Fixa à frente', {active: !state.follow, onClick: () => { state.follow = prefs.follow = false; savePrefs(); recenter(); panel.invalidate(); }});
  y += 104;
  ui.slider('lights', 40, y, 944, world.lightLevel, {label: 'Intensidade das luzes', format: v => `${Math.round(v * 100)}%`, onChange: v => { world.lightLevel = prefs.lightLevel = v; savePrefs(); }});
  y += 100;
  ui.button('spatial', 40, y, 466, 80, audio.spatial ? 'Coro 3D: ligado' : 'Coro 3D: desligado', {active: audio.spatial, size: 25, onClick: () => { audio.setSpatial(!audio.spatial); panel.invalidate(); }});
  ui.button('mic-hand', 518, y, 466, 80, state.micInHand ? 'Microfone na mão' : 'Sem microfone', {active: state.micInHand, size: 25, onClick: () => { state.micInHand = prefs.micInHand = !state.micInHand; savePrefs(); panel.invalidate(); }});
  y += 100;
  const vocal = window.VoxStageVocalMonitor, fx = vocal?.settings || {reverb: 0.35, delay: 0.16};
  ui.slider('return-reverb', 40, y - 14, 466, fx.reverb, {label: 'Reverb da voz', format: v => `${Math.round(v * 100)}%`, disabled: !vocal, onChange: v => vocal.setReverb(v)});
  ui.slider('return-delay', 518, y - 14, 466, fx.delay, {label: 'Eco da voz', format: v => `${Math.round(v * 100)}%`, disabled: !vocal, onChange: v => vocal.setDelay(v)});
  y += 72;
  ui.button('recenter', 40, y, 466, 84, 'Recentralizar', {onClick: recenter});
  ui.button('exit', 518, y, 466, 84, state.inXR ? 'Sair do VR' : 'Tela cheia', {onClick: () => state.inXR ? renderer.xr.getSession()?.end() : document.documentElement.requestFullscreen?.()});
}

// ------------------------------------------------------------------ XR input
const raycaster = new THREE.Raycaster();
const controllers = [0, 1].map(index => {
  const controller = renderer.xr.getController(index);
  const grip = renderer.xr.getControllerGrip(index);
  rig.add(controller, grip);
  const rayGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0, -1)]);
  rayGeometry.setAttribute('color', new THREE.Float32BufferAttribute([0.83, 0.98, 0.41, 0.83, 0.98, 0.41], 3));
  const ray = new THREE.Line(rayGeometry, new THREE.LineBasicMaterial({vertexColors: true, transparent: true, opacity: 0.75}));
  ray.scale.z = 2;
  controller.add(ray);
  const cursor = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.011, 24), new THREE.MeshBasicMaterial({color: UI.lime, depthTest: false}));
  cursor.renderOrder = 20;
  cursor.visible = false;
  scene.add(cursor);
  const microphone = buildHandheldMic();
  grip.add(microphone);
  const data = {controller, grip, ray, cursor, microphone, source: null, uv: null, buttons: [], stick: {x: 0, armed: true}};
  controller.addEventListener('connected', event => { data.source = event.data; ray.visible = event.data.targetRayMode === 'tracked-pointer'; });
  controller.addEventListener('disconnected', () => { data.source = null; });
  controller.addEventListener('selectstart', () => { if (data.uv) panel.pointerDown(data.uv); });
  controller.addEventListener('selectend', () => { panel.pointerUp(data.uv); });
  controller.addEventListener('squeezestart', () => { if (!data.source?.hand) toggleMenu(); });
  return data;
});

function buildHandheldMic() {
  const group = new THREE.Group();
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.012, 0.17, 16), new THREE.MeshLambertMaterial({color: '#1c1c20'}));
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.012, 16), new THREE.MeshBasicMaterial({color: UI.lime}));
  ring.position.y = 0.09;
  const grille = new THREE.Mesh(new THREE.SphereGeometry(0.033, 16, 12), new THREE.MeshLambertMaterial({color: '#9a9aa2', emissive: '#202024'}));
  grille.position.y = 0.12;
  group.add(handle, ring, grille);
  group.rotation.x = -Math.PI / 2 + 0.55;
  group.position.set(0, -0.01, -0.05);
  return group;
}

function toggleMenu() {
  state.menuVisible = !state.menuVisible;
  if (state.menuVisible) { recenterPanelOnly(); panel.invalidate(); }
}
function recenterPanelOnly() {
  const head = headPose();
  panelAnchor.position.set(head.position.x, 0, head.position.z);
  panelAnchor.rotation.y = head.yaw;
}

function snapTurn(angle) {
  const head = headPose();
  rig.position.sub(head.position).applyAxisAngle(new THREE.Vector3(0, 1, 0), angle).add(head.position);
  rig.rotation.y += angle;
}

function pollGamepads() {
  for (const data of controllers) {
    const source = data.source, pad = source?.gamepad;
    if (!pad || source.hand) continue;
    const pressed = pad.buttons.map(b => b.pressed);
    const edge = i => pressed[i] && !data.buttons[i];
    const right = source.handedness === 'right';
    if (right) {
      if (edge(4)) togglePlay();
      if (edge(5)) toggleGuideVoice();
    } else {
      if (edge(4)) toggleMenu();
      if (edge(5)) recenter();
    }
    data.buttons = pressed;
    const x = pad.axes[2] ?? 0;
    if (data.stick.armed && Math.abs(x) > 0.75) {
      data.stick.armed = false;
      if (right) { if (state.xrMode !== 'immersive-ar') snapTurn(x > 0 ? -Math.PI / 6 : Math.PI / 6); }
      else if (audio.loaded) { audio.seek(audio.currentTime + (x > 0 ? 5 : -5)); setNotice(x > 0 ? '+5 s' : '−5 s'); }
    } else if (Math.abs(x) < 0.3) data.stick.armed = true;
  }
}

function updatePointers() {
  let hovering = null;
  for (const data of controllers) {
    data.uv = null;
    data.cursor.visible = false;
    const source = data.source;
    data.microphone.visible = state.micInHand && Boolean(source?.gamepad) && !source.hand && source.handedness === 'right';
    if (!source || !state.menuVisible) { data.ray.scale.z = 2; continue; }
    raycaster.setFromXRController(data.controller);
    const hit = raycaster.intersectObject(panel.mesh, false)[0];
    if (hit) {
      data.uv = hit.uv;
      data.ray.scale.z = hit.distance;
      data.cursor.visible = true;
      data.cursor.position.copy(hit.point);
      data.cursor.quaternion.copy(panel.mesh.getWorldQuaternion(tmpQ));
      hovering = hit.uv;
    } else {
      data.ray.scale.z = 2;
    }
  }
  if (state.inXR) panel.pointerMove(hovering);
}

// Hand tracking: draw the joints as small spheres so pinch-pointing feels anchored.
const JOINTS = ['wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip', 'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip', 'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip', 'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip', 'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'];
const handMesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshLambertMaterial({color: '#e8e2da', emissive: '#2a2622'}), JOINTS.length * 2);
handMesh.frustumCulled = false;
handMesh.count = 0;
rig.add(handMesh);
const jointMatrix = new THREE.Matrix4(), jointScale = new THREE.Vector3();
function updateHands(frame) {
  handMesh.count = 0;
  if (!frame || !frame.getJointPose) return;
  const space = renderer.xr.getReferenceSpace();
  let n = 0;
  for (const source of frame.session.inputSources) {
    if (!source.hand) continue;
    for (const name of JOINTS) {
      const joint = source.hand.get(name);
      const pose = joint && frame.getJointPose(joint, space);
      if (!pose) continue;
      jointMatrix.fromArray(pose.transform.matrix);
      const r = (pose.radius || 0.008) * 0.9;
      jointMatrix.scale(jointScale.set(r, r, r));
      handMesh.setMatrixAt(n++, jointMatrix);
    }
  }
  handMesh.count = n;
  handMesh.instanceMatrix.needsUpdate = true;
}

// ------------------------------------------------------------------ 2D preview input
let drag = null, lookYaw = 0, lookPitch = 0;
const mouse = new THREE.Vector2();
function mouseUv(event) {
  mouse.set(event.clientX / innerWidth * 2 - 1, -(event.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(mouse, camera);
  return state.menuVisible ? raycaster.intersectObject(panel.mesh, false)[0]?.uv || null : null;
}
renderer.domElement.addEventListener('pointerdown', event => {
  const uv = mouseUv(event);
  if (uv && panel.pointerDown(uv)) { drag = {panel: true}; return; }
  drag = {x: event.clientX, y: event.clientY, yaw: lookYaw, pitch: lookPitch};
  renderer.domElement.setPointerCapture(event.pointerId);
});
renderer.domElement.addEventListener('pointermove', event => {
  if (state.inXR) return;
  if (drag && !drag.panel) {
    lookYaw = drag.yaw + (event.clientX - drag.x) * 0.005;
    lookPitch = Math.max(-1.2, Math.min(1.2, drag.pitch + (event.clientY - drag.y) * 0.005));
    camera.rotation.set(lookPitch, lookYaw, 0, 'YXZ');
  } else {
    panel.pointerMove(mouseUv(event));
  }
});
renderer.domElement.addEventListener('pointerup', event => {
  if (drag?.panel) panel.pointerUp(mouseUv(event));
  drag = null;
});
renderer.domElement.addEventListener('wheel', event => {
  if (state.tab !== 'songs') return;
  state.listOffset = Math.max(0, Math.min(Math.max(0, state.songs.length - 7), state.listOffset + Math.sign(event.deltaY)));
  panel.invalidate();
}, {passive: true});
addEventListener('keydown', event => {
  if (event.target.tagName === 'INPUT') return;
  if (event.code === 'Space') { event.preventDefault(); togglePlay(); }
  if (event.code === 'KeyM') toggleMenu();
  if (event.code === 'KeyV') toggleGuideVoice();
  if (event.code === 'ArrowRight') audio.seek(audio.currentTime + 5);
  if (event.code === 'ArrowLeft') audio.seek(audio.currentTime - 5);
});
addEventListener('resize', () => {
  if (state.inXR) return;
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ------------------------------------------------------------------ XR session
let needsRecenter = false;
async function enterXR(mode) {
  if (!navigator.xr) return;
  audio.ensureContext(); audio.ctx.resume();
  try {
    const session = await navigator.xr.requestSession(mode, {optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking', ...(mode === 'immersive-ar' ? ['plane-detection'] : [])]});
    state.xrMode = mode;
    rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
    camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0);
    await renderer.xr.setSession(session);
    state.inXR = true;
    state.menuVisible = !audio.playing;
    setEnvironment(mode === 'immersive-ar' ? 'mixed' : (prefs.envMode === 'panorama' && world.hasPanorama ? 'panorama' : prefs.envMode === 'panorama' ? 'arena' : state.envMode === 'mixed' ? 'arena' : state.envMode), false);
    needsRecenter = true;
    document.body.classList.add('in-xr');
    session.addEventListener('end', () => {
      state.inXR = false; state.xrMode = null;
      document.body.classList.remove('in-xr');
      setEnvironment(prefs.envMode === 'panorama' && world.hasPanorama ? 'panorama' : 'arena', false);
      rig.position.set(0, 0, 0); rig.rotation.set(0, 0, 0);
      camera.position.set(0, 1.6, 0); camera.rotation.set(lookPitch, lookYaw, 0, 'YXZ');
      boardAnchor.position.set(0, 0, 0); boardAnchor.rotation.set(0, 0, 0);
      panelAnchor.position.set(0, 0, 0); panelAnchor.rotation.set(0, 0, 0);
      state.menuVisible = true;
      camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
      updateLauncher();
    });
  } catch (error) {
    console.error(error);
    $('xrHint').textContent = `Não consegui iniciar: ${error.message}`;
  }
}

// ------------------------------------------------------------------ frame loop
const clock = new THREE.Clock();
let lastPanelDraw = 0;
const up = new THREE.Vector3(0, 1, 0);
renderer.setAnimationLoop((time, frame) => {
  const dt = Math.min(0.1, clock.getDelta());
  const energy = audio.tick(dt);
  mic.tick(dt);
  if (needsRecenter && frame) { needsRecenter = false; recenter(); }
  board.update(audio.currentTime, energy.beat * 0.6);
  world.update(dt, energy, mic.active ? mic.state.level : 0);
  // Lazy follow: the lyrics glide after you once you turn away (~35°).
  if (state.follow && state.inXR) {
    const head = headPose();
    const delta = wrapAngle(head.yaw - boardAnchor.rotation.y);
    if (Math.abs(delta) > 0.6) boardAnchor.userData.chasing = true;
    if (boardAnchor.userData.chasing) {
      boardAnchor.rotation.y += delta * Math.min(1, dt * 2.5);
      boardAnchor.position.lerp(tmpV.set(head.position.x, 0, head.position.z), Math.min(1, dt * 2.5));
      if (Math.abs(delta) < 0.04) boardAnchor.userData.chasing = false;
    }
  }
  panel.mesh.visible = state.menuVisible;
  if (state.inXR) { pollGamepads(); updatePointers(); updateHands(frame); }
  if (state.xrMode === 'immersive-ar' && frame) world.syncRoomPlanes(frame, renderer.xr.getReferenceSpace(), rig);
  const head = headPose();
  audio.updateListener(head.position, head.forward, up);
  if (state.menuVisible && (panel.dirty || ((audio.playing || mic.active || state.loading != null) && time - lastPanelDraw > 200))) {
    lastPanelDraw = time;
    panel.redraw();
  }
  if (state.notice && !panel.dirty && time - (state.noticeAt ||= time) > 2500) { state.notice = ''; state.noticeAt = 0; panel.invalidate(); }
  if (!state.inXR && !drag && !audio.playing && !state.song) {
    lookYaw += dt * 0.04;
    camera.rotation.set(lookPitch, lookYaw, 0, 'YXZ');
  }
  renderer.render(scene, camera);
});

// ------------------------------------------------------------------ 2D launcher
async function refreshLibrary() {
  try {
    const songs = await host.refresh();
    state.songs = [...songs, DEMO_SONG];
    setNotice(`${songs.length} músicas do PC`);
  } catch (error) { setNotice(error.message); }
  renderLauncherSongs();
  panel.invalidate();
}

function renderLauncherSongs() {
  const list = $('songList');
  list.replaceChildren(...state.songs.map(song => {
    const button = document.createElement('button');
    button.className = 'song' + (song.id === state.song?.id ? ' current' : '');
    const title = document.createElement('strong'); title.textContent = song.title || 'Sem título';
    const artist = document.createElement('small'); artist.textContent = song.artist || 'Artista desconhecido';
    const badges = document.createElement('span'); badges.className = 'badges';
    for (const [label, show] of [['letra', song.hasLyrics], ['stems', song.stems], ['demo', song.kind === 'demo']]) {
      if (!show) continue;
      const badge = document.createElement('i'); badge.textContent = label; badge.dataset.kind = label; badges.append(badge);
    }
    button.append(title, artist, badges);
    button.onclick = () => selectSong(song);
    return button;
  }));
}

function updateLauncher() {
  renderLauncherSongs();
  $('nowPlaying').textContent = state.song ? `${audio.playing ? '▶' : '❚❚'}  ${state.song.title}` : 'Nenhuma música tocando';
}

async function setupXRButtons() {
  const vr = navigator.xr && await navigator.xr.isSessionSupported('immersive-vr').catch(() => false);
  const ar = navigator.xr && await navigator.xr.isSessionSupported('immersive-ar').catch(() => false);
  $('enterVR').disabled = !vr;
  $('enterAR').disabled = !ar;
  $('enterVR').onclick = () => enterXR('immersive-vr');
  $('enterAR').onclick = () => enterXR('immersive-ar');
  if (!window.isSecureContext) $('xrHint').textContent = 'Abra pelo endereço https:// mostrado no PC — o VR exige conexão segura.';
  else if (!navigator.xr) $('xrHint').textContent = 'Este navegador não tem WebXR. No Meta Quest 3S, use o navegador do Quest.';
  else if (!vr) $('xrHint').textContent = 'Nenhum óculos VR detectado. Você pode testar aqui mesmo: arraste para olhar em volta.';
  else $('xrHint').textContent = 'Escolha uma música e entre no palco. No VR: gatilho/pinça para tocar no menu.';
}

async function connectHost() {
  $('hostStatus').textContent = 'Procurando o VoxStage no PC…';
  try {
    const songs = await host.connect();
    state.songs = [...songs, DEMO_SONG];
    $('hostStatus').textContent = `Conectado ao PC · ${songs.length} música${songs.length === 1 ? '' : 's'}`;
    $('pinForm').hidden = true;
    $('launcher').classList.add('connected');
  } catch (error) {
    $('hostStatus').textContent = error.needsPin ? 'Digite o código de 6 dígitos exibido no PC (VoxStage → Conectar → Meta Quest).' : `Sem conexão com o PC: ${error.message}. A música demo continua disponível.`;
    $('pinForm').hidden = !error.needsPin;
  }
  renderLauncherSongs();
  panel.invalidate();
}

$('pinForm').addEventListener('submit', async event => {
  event.preventDefault();
  const pin = $('pinInput').value.replace(/\D/g, '');
  $('pinSubmit').disabled = true;
  try {
    const songs = await host.pair(pin);
    state.songs = [...songs, DEMO_SONG];
    $('hostStatus').textContent = `Conectado ao PC · ${songs.length} música${songs.length === 1 ? '' : 's'}`;
    $('pinForm').hidden = true;
    $('launcher').classList.add('connected');
    renderLauncherSongs();
    panel.invalidate();
  } catch (error) {
    $('hostStatus').textContent = error.message;
  } finally {
    $('pinSubmit').disabled = false;
  }
});
$('collapse').onclick = () => document.body.classList.toggle('launcher-hidden');

(async () => {
  await Promise.allSettled([
    new FontFace('Manrope', 'url(fonts/Manrope-Variable.ttf)', {weight: '200 800'}).load().then(font => document.fonts.add(font)),
    new FontFace('DM Sans', 'url(fonts/DMSans-Variable.ttf)', {weight: '100 1000'}).load().then(font => document.fonts.add(font)),
  ]);
  board.key = '';
  panel.invalidate();
  setupXRButtons();
  renderLauncherSongs();
  if (location.protocol === 'file:') $('hostStatus').textContent = 'Modo offline: só a música demo.';
  else connectHost();
})();

window.voxstageVR = {state, audio, world, board, panel, selectSong, enterXR}; // debugging aid
