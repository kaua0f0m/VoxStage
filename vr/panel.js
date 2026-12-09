import * as THREE from './vendor/three.module.min.js';

// Immediate-mode UI drawn into a canvas that lives on a plane in the world.
// Each draw collects hit regions; rays from controllers/hands (or the mouse in
// the 2D preview) are converted to canvas pixels and dispatched to them.
const FONT = '"DM Sans", "Manrope", system-ui, sans-serif';
export const UI = {bg: '#121215', panel: '#1b1b1f', line: '#2f2f35', text: '#f6f5f3', muted: '#9a9aa2', lime: '#d4fb69', pink: '#ff709a', cyan: '#74dbd3', dark: '#141510'};

export class CanvasPanel {
  constructor({width = 1024, height = 1152, worldWidth = 0.72} = {}) {
    this.width = width; this.height = height;
    this.canvas = document.createElement('canvas');
    this.canvas.width = width; this.canvas.height = height;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    const worldHeight = worldWidth * height / width;
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(worldWidth, worldHeight),
      new THREE.MeshBasicMaterial({map: this.texture, transparent: true, side: THREE.DoubleSide, fog: false, depthWrite: false}));
    this.mesh.renderOrder = 10;
    this.regions = [];
    this.hover = null;
    this.active = null;
    this.dirty = true;
    this.drawFn = null;
  }

  invalidate() { this.dirty = true; }

  redraw() {
    if (!this.drawFn) return;
    this.dirty = false;
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);
    this.regions = [];
    this.drawFn(this);
    this.texture.needsUpdate = true;
  }

  // ------------------------------------------------------------ primitives
  font(size, weight = 600) { return `${weight} ${size}px ${FONT}`; }

  rect(x, y, w, h, r, fill, stroke) {
    const ctx = this.ctx;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke(); }
  }

  text(value, x, y, {size = 28, weight = 600, color = UI.text, align = 'left', max = 0, baseline = 'middle'} = {}) {
    const ctx = this.ctx;
    ctx.font = this.font(size, weight); ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = baseline;
    let label = String(value ?? '');
    if (max && ctx.measureText(label).width > max) {
      while (label.length > 1 && ctx.measureText(label + '…').width > max) label = label.slice(0, -1);
      label += '…';
    }
    ctx.fillText(label, x, y);
  }

  region(id, x, y, w, h, handlers) {
    this.regions.push({id, x, y, w, h, ...handlers});
    return this.hover?.id === id;
  }

  button(id, x, y, w, h, label, {onClick, active = false, disabled = false, primary = false, icon = null, size = 28, color} = {}) {
    const hovered = !disabled && this.region(id, x, y, w, h, disabled ? {} : {onClick});
    const fill = primary ? UI.lime : active ? '#2b3320' : hovered ? '#2a2a30' : '#202024';
    this.rect(x, y, w, h, Math.min(22, h / 2), disabled ? '#18181b' : fill, active && !primary ? '#55663a' : hovered ? '#4a4a52' : UI.line);
    const ink = disabled ? '#55555c' : primary ? UI.dark : color || (active ? UI.lime : UI.text);
    if (icon) {
      drawIcon(this.ctx, icon, x + w / 2, y + h / 2, Math.min(w, h) * 0.38, ink);
      if (label) this.text(label, x + w / 2, y + h - 18, {size: 20, color: ink, align: 'center'});
    } else {
      this.text(label, x + w / 2, y + h / 2 + 1, {size, weight: 700, color: ink, align: 'center', max: w - 24});
    }
  }

  slider(id, x, y, w, value, {label, color = UI.lime, disabled = false, onChange, format} = {}) {
    const h = 64;
    const hovered = !disabled && this.region(id, x, y - 10, w, h + 20, disabled ? {} : {drag: u => onChange?.(u), onClick: u => onChange?.(u), sx: x + 16, sw: w - 32});
    if (label) {
      this.text(label, x, y + 4, {size: 24, color: disabled ? '#55555c' : UI.muted});
      if (format) this.text(format(value), x + w, y + 4, {size: 24, color: disabled ? '#55555c' : UI.text, align: 'right'});
    }
    const ty = y + 42, tx = x + 16, tw = w - 32;
    this.rect(tx, ty - 5, tw, 10, 5, '#2c2c31');
    if (!disabled) this.rect(tx, ty - 5, Math.max(10, tw * value), 10, 5, color);
    this.ctx.beginPath(); this.ctx.arc(tx + tw * value, ty, hovered ? 17 : 14, 0, Math.PI * 2);
    this.ctx.fillStyle = disabled ? '#3a3a40' : '#ffffff'; this.ctx.fill();
  }

  // --------------------------------------------------------------- input
  hit(px, py) {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const r = this.regions[i];
      if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return r;
    }
    return null;
  }

  /** uv from a raycast → canvas pixels */
  toPixels(uv) { return [uv.x * this.width, (1 - uv.y) * this.height]; }

  ratio(region, px) {
    const start = region.sx ?? region.x, width = region.sw ?? region.w;
    return Math.max(0, Math.min(1, (px - start) / width));
  }

  pointerMove(uv) {
    if (!uv) { if (this.hover) { this.hover = null; this.invalidate(); } return; }
    const [px, py] = this.toPixels(uv);
    if (this.active?.drag) { this.active.drag(this.ratio(this.active, px)); this.invalidate(); }
    const region = this.hit(px, py);
    if (region?.id !== this.hover?.id) { this.hover = region; this.invalidate(); }
  }

  pointerDown(uv) {
    if (!uv) return false;
    const [px, py] = this.toPixels(uv);
    const region = this.hit(px, py);
    this.active = region;
    if (region?.drag) { region.drag(this.ratio(region, px)); this.invalidate(); }
    return Boolean(region);
  }

  pointerUp(uv) {
    const region = this.active;
    this.active = null;
    if (!region || !uv) return;
    const [px, py] = this.toPixels(uv);
    const over = this.hit(px, py);
    if (!region.drag && over?.id === region.id) region.onClick?.(this.ratio(region, px));
    this.invalidate();
  }
}

export function drawIcon(ctx, icon, cx, cy, s, color) {
  ctx.save();
  ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = Math.max(3, s * 0.16); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  const tri = (x, y, size) => { ctx.moveTo(x - size * 0.45, y - size * 0.8); ctx.lineTo(x + size * 0.8, y); ctx.lineTo(x - size * 0.45, y + size * 0.8); ctx.closePath(); };
  switch (icon) {
    case 'play': tri(cx + s * 0.1, cy, s); ctx.fill(); break;
    case 'pause': ctx.rect(cx - s * 0.55, cy - s * 0.75, s * 0.38, s * 1.5); ctx.rect(cx + s * 0.17, cy - s * 0.75, s * 0.38, s * 1.5); ctx.fill(); break;
    case 'next': tri(cx - s * 0.15, cy, s * 0.8); ctx.fill(); ctx.beginPath(); ctx.rect(cx + s * 0.5, cy - s * 0.65, s * 0.2, s * 1.3); ctx.fill(); break;
    case 'prev': ctx.translate(cx, cy); ctx.scale(-1, 1); tri(-s * 0.15, 0, s * 0.8); ctx.fill(); ctx.beginPath(); ctx.rect(s * 0.5, -s * 0.65, s * 0.2, s * 1.3); ctx.fill(); break;
    case 'back10': case 'fwd10': {
      const dir = icon === 'fwd10' ? 1 : -1;
      ctx.arc(cx, cy, s * 0.75, dir > 0 ? -Math.PI * 0.95 : -Math.PI * 0.05, dir > 0 ? Math.PI * 0.6 : Math.PI * 0.4 + Math.PI, dir < 0);
      ctx.stroke();
      ctx.font = `800 ${s * 0.62}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('10', cx, cy + 1);
      break;
    }
    case 'mic':
      ctx.roundRect(cx - s * 0.28, cy - s * 0.85, s * 0.56, s * 1.05, s * 0.28); ctx.fill();
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.15, s * 0.55, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.42); ctx.lineTo(cx, cy + s * 0.8); ctx.stroke();
      break;
    case 'up': ctx.moveTo(cx - s * 0.6, cy + s * 0.3); ctx.lineTo(cx, cy - s * 0.35); ctx.lineTo(cx + s * 0.6, cy + s * 0.3); ctx.stroke(); break;
    case 'down': ctx.moveTo(cx - s * 0.6, cy - s * 0.3); ctx.lineTo(cx, cy + s * 0.35); ctx.lineTo(cx + s * 0.6, cy - s * 0.3); ctx.stroke(); break;
  }
  ctx.restore();
}
