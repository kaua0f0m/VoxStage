import * as THREE from './vendor/three.module.min.js';

// Karaoke lyrics rendered as a two-layer atlas: the top half of the canvas holds
// the lines in their resting colours, the bottom half the sung (highlighted)
// version of the current lines. The canvas is only redrawn when a line changes;
// the word-by-word wipe is a per-frame shader uniform, which keeps texture
// uploads off the headset's hot path.
const W = 2048, H = 1024, ROWS = 6;
const COLORS = {lead: '#ffffff', sung: '#d4fb69', backing: '#74dbd3', backingSung: '#c9fff9', parallel: '#ff709a', parallelSung: '#ffd0dc'};
const FONT = '"Manrope", "DM Sans", system-ui, sans-serif';

const vertexShader = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const fragmentShader = `
  uniform sampler2D map; uniform vec4 rows[${ROWS}]; uniform float opacity; uniform vec3 backdrop; uniform float solid; uniform float glow;
  varying vec2 vUv;
  void main(){
    vec4 base = texture2D(map, vec2(vUv.x, 0.5 + vUv.y * 0.5));
    vec4 sung = texture2D(map, vec2(vUv.x, vUv.y * 0.5));
    float pick = 0.0;
    for (int i = 0; i < ${ROWS}; i++) {
      vec4 r = rows[i];
      float inside = step(r.x, vUv.y) * step(vUv.y, r.y);
      pick = max(pick, inside * smoothstep(r.z + 0.004, r.z - 0.004, vUv.x));
    }
    vec4 color = mix(base, sung, pick * sung.a);
    color.rgb *= 1.0 + glow * pick * 0.35;
    vec3 rgb = mix(color.rgb, mix(backdrop, color.rgb, color.a), solid);
    float alpha = mix(color.a, 1.0, solid) * opacity;
    gl_FragColor = vec4(rgb, alpha);
    #include <colorspace_fragment>
  }`;

export class LyricsBoard {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W; this.canvas.height = H * 2;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.uniforms = {
      map: {value: this.texture},
      rows: {value: [...Array(ROWS)].map(() => new THREE.Vector4(2, 2, 0, 0))},
      opacity: {value: 1}, backdrop: {value: new THREE.Color('#07070a')}, solid: {value: 0}, glow: {value: 0},
    };
    this.lines = [];
    this.key = '';
    this.layout = [];
    this.title = '';
    this.subtitle = '';
    this.message = 'Escolha uma música no menu';
  }

  /** A material for a surface showing the board (lyric panel, arena LED walls). */
  material({solid = false} = {}) {
    const uniforms = {...this.uniforms, solid: {value: solid ? 1 : 0}};
    return new THREE.ShaderMaterial({uniforms, vertexShader, fragmentShader, transparent: !solid, depthWrite: solid, side: THREE.DoubleSide});
  }

  setSong(lines, title = '', subtitle = '') {
    this.lines = lines || [];
    this.lead = this.lines.filter(line => line.voice === 'lead');
    this.extra = this.lines.filter(line => line.voice !== 'lead');
    this.title = title; this.subtitle = subtitle;
    this.message = this.lines.length ? '' : 'Esta música ainda não tem letra sincronizada';
    this.key = '';
  }

  setMessage(message) { this.message = message; this.key = ''; }

  update(t, energy = 0) {
    this.uniforms.glow.value = energy;
    const lead = this.lead || [];
    let index = -1;
    for (let i = 0; i < lead.length; i++) { if (lead[i].time <= t + 0.08) index = i; else break; }
    const currentLine = index >= 0 ? lead[index] : null;
    const next = lead[index + 1];
    // Long instrumental gap: show what comes next with a countdown.
    const holding = currentLine && t > currentLine.end + 1.2;
    const gapTo = !currentLine || holding ? (next ? next.time - t : null) : null;
    const showCountdown = gapTo != null && gapTo > 0 && gapTo <= 6 && (!currentLine || next.time - currentLine.end > 4);
    const active = holding ? null : currentLine;
    const extras = (this.extra || []).filter(line => line.time <= t + 0.08 && t <= line.end + 0.5).slice(-2);
    const countdown = showCountdown ? Math.ceil(gapTo) : 0;
    const key = `${this.message}|${index}|${holding}|${countdown}|${extras.map(line => line.time).join(',')}|${this.title}`;
    if (key !== this.key) {
      this.key = key;
      this.#draw({active, previous: holding ? currentLine : lead[index - 1], upcoming: holding || !currentLine ? [next, lead[index + 2]] : [next, lead[index + 2]], extras, countdown, intro: index < 0});
    }
    this.#wipe(t);
  }

  #font(size, weight = 800) { return `${weight} ${size}px ${FONT}`; }

  #wrap(text, size, maxWidth, weight) {
    const ctx = this.ctx;
    ctx.font = this.#font(size, weight);
    const words = String(text).split(/\s+/).filter(Boolean), rows = [[]];
    for (const word of words) {
      const row = rows[rows.length - 1];
      const candidate = [...row, word].join(' ');
      if (row.length && ctx.measureText(candidate).width > maxWidth) rows.push([word]); else row.push(word);
    }
    return rows;
  }

  #fit(text, size, maxWidth, maxRows, weight = 800) {
    let rows = this.#wrap(text, size, maxWidth, weight);
    while (rows.length > maxRows && size > 40) { size -= 6; rows = this.#wrap(text, size, maxWidth, weight); }
    return {rows, size};
  }

  #panel(y0) {
    const ctx = this.ctx;
    ctx.save();
    const gradient = ctx.createLinearGradient(0, y0, 0, y0 + H);
    gradient.addColorStop(0, 'rgba(10,10,14,0.0)');
    gradient.addColorStop(0.18, 'rgba(10,10,14,0.55)');
    gradient.addColorStop(0.82, 'rgba(10,10,14,0.55)');
    gradient.addColorStop(1, 'rgba(10,10,14,0.0)');
    ctx.fillStyle = gradient;
    ctx.beginPath(); ctx.roundRect(40, y0 + 30, W - 80, H - 60, 60); ctx.fill();
    ctx.restore();
  }

  #draw({active, previous, upcoming, extras, countdown, intro}) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, W, H * 2);
    this.#panel(0);
    this.layout = [];
    ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    const maxWidth = W - 260;
    const drawRows = (rows, size, y, color, weight, alpha = 1, layer = 0) => {
      ctx.font = this.#font(size, weight);
      ctx.globalAlpha = alpha; ctx.fillStyle = color;
      ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = size * 0.25;
      const placed = [];
      rows.forEach((words, r) => {
        const text = words.join(' '), width = ctx.measureText(text).width, x = (W - width) / 2, yy = y + r * size * 1.18;
        ctx.fillText(text, x, yy + layer * H);
        let cursor = x;
        const spans = words.map(word => { const w = ctx.measureText(word).width; const span = {x0: cursor, x1: cursor + w}; cursor += w + ctx.measureText(' ').width; return span; });
        placed.push({y: yy, size, spans, x0: x, x1: x + width});
      });
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      return placed;
    };

    if (this.message) {
      const {rows, size} = this.#fit(this.message, 84, maxWidth, 2, 700);
      drawRows(rows, size, H / 2 - (rows.length - 1) * size * 0.6, '#d8d8de', 700);
      if (this.title) drawRows([[this.title]], 52, H / 2 + 150, '#d4fb69', 800, 0.9);
      this.texture.needsUpdate = true;
      return;
    }

    // Previous line (small, faded)
    if (previous) {
      const {rows, size} = this.#fit(previous.text, 54, maxWidth, 1, 700);
      drawRows(rows, size, 150, '#ffffff', 700, 0.35);
    }
    // Current line, big — drawn in both layers.
    let y = 340;
    if (active) {
      const {rows, size} = this.#fit(active.text, 118, maxWidth, 3);
      const startY = 400 - (rows.length - 1) * size * 0.55;
      const placed = drawRows(rows, size, startY, COLORS.lead, 800);
      drawRows(rows, size, startY, COLORS.sung, 800, 1, 1);
      this.layout.push({line: active, placed});
      y = startY + rows.length * size * 1.18;
    } else if (countdown || intro) {
      const label = countdown ? '●'.repeat(Math.min(countdown, 3)).split('').join('  ') : '♪';
      drawRows([[label]], 110, 400, '#d4fb69', 800, 0.9);
      if (intro && this.title) drawRows([[this.title]], 64, 250, '#ffffff', 800, 0.8);
      y = 520;
    }
    // Backing / parallel voices
    for (const extra of extras) {
      const sung = extra.voice === 'backing' ? COLORS.backingSung : COLORS.parallelSung;
      const color = extra.voice === 'backing' ? COLORS.backing : COLORS.parallel;
      const text = extra.voice === 'backing' ? `(${extra.text})` : extra.text;
      const {rows, size} = this.#fit(text, 70, maxWidth, 1, 700);
      const placed = drawRows(rows, size, y + 30, color, 700, 0.95);
      drawRows(rows, size, y + 30, sung, 700, 1, 1);
      // Parentheses are not words with timing; shift spans to the inner text.
      this.layout.push({line: extra, placed, wrapped: extra.voice === 'backing'});
      y += size * 1.3;
    }
    // Upcoming lines
    let uy = Math.max(y + 40, 640);
    upcoming.filter(Boolean).forEach((line, i) => {
      if (uy > H - 90) return;
      const {rows, size} = this.#fit(line.text, i ? 50 : 66, maxWidth, 1, 700);
      drawRows(rows, size, uy, '#ffffff', 700, i ? 0.32 : 0.55);
      uy += size * 1.45;
    });
    this.texture.needsUpdate = true;
  }

  #wipe(t) {
    const rows = this.uniforms.rows.value;
    let slot = 0;
    for (const {line, placed, wrapped} of this.layout) {
      const spans = placed.flatMap((row, r) => row.spans.map(span => ({...span, r})));
      // Skip the "(" / ")" glyph width on backing lines.
      const words = line.words;
      let progressByRow = placed.map(() => -1);
      if (line.timedWords) {
        words.forEach((word, i) => {
          const span = spans[i];
          if (!span || word.start == null || t < word.start) return;
          const p = Math.min(1, (t - word.start) / Math.max(0.05, word.end - word.start));
          progressByRow[span.r] = Math.max(progressByRow[span.r], span.x0 + (span.x1 - span.x0) * p);
        });
        // A row after a sung row is fully sung if a later row already started.
        for (let r = 0; r < placed.length; r++) if (progressByRow.slice(r + 1).some(v => v >= 0)) progressByRow[r] = placed[r].x1;
      } else {
        const p = Math.max(0, Math.min(1, (t - line.time) / Math.max(0.3, line.end - line.time)));
        const total = placed.reduce((sum, row) => sum + (row.x1 - row.x0), 0);
        let remaining = p * total;
        progressByRow = placed.map(row => { const w = row.x1 - row.x0; const x = remaining <= 0 ? -1 : row.x0 + Math.min(w, remaining); remaining -= w; return x; });
      }
      placed.forEach((row, r) => {
        if (slot >= ROWS) return;
        const half = row.size * 0.62;
        // canvas y (top half) → board v (flipY): v = 1 - y / H
        const v0 = 1 - (row.y + half) / H, v1 = 1 - (row.y - half) / H;
        let x = progressByRow[r];
        if (wrapped && x >= 0 && x >= row.spans[row.spans.length - 1]?.x1 - 1) x = row.x1 + 40;
        rows[slot++].set(v0, v1, x < 0 ? -1 : x / W, 0);
      });
    }
    while (slot < ROWS) rows[slot++].set(2, 2, -1, 0);
  }
}
