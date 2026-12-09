// Stem playback for the headset: one <audio> per stem routed through Web Audio,
// kept in sync with the instrumental, plus music analysis that drives the arena.
const Pitch = globalThis.VoxStagePitch;

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.tracks = {};
    this.playing = false;
    this.volumes = {inst: 1, lead: 0.3, back: 0.9, full: 1, master: 0.9};
    this.spatial = true;
    this.onended = null;
    this._bins = null;
    this._beatAverage = 0;
    this._lastBeat = 0;
    this.energy = {level: 0, bass: 0, mid: 0, high: 0, beat: 0, smooth: 0};
  }

  ensureContext() {
    if (this.ctx) return this.ctx;
    const ctx = this.ctx = new AudioContext({latencyHint: 'interactive'});
    this.master = ctx.createGain();
    this.master.gain.value = this.volumes.master;
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.analyser.smoothingTimeConstant = 0.55;
    this.master.connect(this.analyser);
    this.analyser.connect(ctx.destination);
    this._bins = new Uint8Array(this.analyser.frequencyBinCount);
    return ctx;
  }

  async load(stems) {
    this.unload();
    const ctx = this.ensureContext();
    const order = ['inst', 'full', 'lead', 'back'];
    for (const key of order) {
      if (!stems[key]) continue;
      const element = new Audio();
      element.preload = 'auto';
      element.src = stems[key];
      const source = ctx.createMediaElementSource(element);
      const gain = ctx.createGain();
      gain.gain.value = this.volumes[key] ?? 1;
      let node = source.connect(gain);
      let panner = null;
      if (key === 'back') {
        // Backing vocals sound like a choir standing behind the singer: turn
        // around on stage and they move with the arena, not with your head.
        panner = new PannerNode(ctx, {panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 3, positionX: 0, positionY: 1.7, positionZ: 3.2});
        node = node.connect(panner);
      }
      node.connect(this.master);
      this.tracks[key] = {element, gain, panner, source};
    }
    this.clockKey = ['inst', 'full', 'lead', 'back'].find(key => this.tracks[key]);
    const clock = this.tracks[this.clockKey]?.element;
    if (clock) clock.onended = () => { this.playing = false; this.onended?.(); };
    await Promise.all(Object.values(this.tracks).map(({element}) => new Promise(resolve => {
      if (element.readyState >= 3) return resolve();
      const done = () => resolve();
      element.addEventListener('canplaythrough', done, {once: true});
      element.addEventListener('error', done, {once: true});
      setTimeout(done, 8000);
    })));
    this.setSpatial(this.spatial);
  }

  unload() {
    for (const track of Object.values(this.tracks)) {
      track.element.pause();
      track.element.removeAttribute('src');
      track.element.load();
      try { track.source.disconnect(); track.gain.disconnect(); track.panner?.disconnect(); } catch {}
    }
    this.tracks = {};
    this.playing = false;
  }

  get loaded() { return Boolean(this.clockKey && this.tracks[this.clockKey]); }
  get clock() { return this.tracks[this.clockKey]?.element; }
  get currentTime() { return this.clock?.currentTime || 0; }
  get duration() { const d = this.clock?.duration; return Number.isFinite(d) ? d : 0; }
  has(key) { return Boolean(this.tracks[key]); }

  async play() {
    if (!this.loaded) return;
    await this.ctx.resume();
    const t = this.currentTime;
    for (const [key, track] of Object.entries(this.tracks)) {
      if (key !== this.clockKey) track.element.currentTime = t;
    }
    await Promise.all(Object.values(this.tracks).map(track => track.element.play().catch(() => {})));
    this.playing = true;
  }

  pause() {
    for (const track of Object.values(this.tracks)) track.element.pause();
    this.playing = false;
  }

  toggle() { return this.playing ? (this.pause(), false) : this.play().then(() => true); }

  seek(seconds) {
    if (!this.loaded) return;
    const t = Math.max(0, Math.min(this.duration ? this.duration - 0.05 : seconds, seconds));
    for (const track of Object.values(this.tracks)) track.element.currentTime = t;
  }

  setVolume(key, value) {
    this.volumes[key] = value;
    if (key === 'master') { if (this.master) this.master.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02); return; }
    const track = this.tracks[key];
    if (track) track.gain.gain.setTargetAtTime(value, this.ctx.currentTime, 0.02);
  }

  setSpatial(enabled) {
    this.spatial = enabled;
    const panner = this.tracks.back?.panner;
    if (!panner) return;
    panner.panningModel = enabled ? 'HRTF' : 'equalpower';
    panner.positionZ.value = enabled ? 3.2 : 0.01;
    panner.positionY.value = enabled ? 1.7 : 1.6;
  }

  /** Head tracking for the 3D choir: call once per frame with the camera. */
  updateListener(position, forward, up) {
    if (!this.ctx) return;
    const l = this.ctx.listener, t = this.ctx.currentTime;
    if (l.positionX) {
      l.positionX.setTargetAtTime(position.x, t, 0.02); l.positionY.setTargetAtTime(position.y, t, 0.02); l.positionZ.setTargetAtTime(position.z, t, 0.02);
      l.forwardX.setTargetAtTime(forward.x, t, 0.02); l.forwardY.setTargetAtTime(forward.y, t, 0.02); l.forwardZ.setTargetAtTime(forward.z, t, 0.02);
      l.upX.setTargetAtTime(up.x, t, 0.02); l.upY.setTargetAtTime(up.y, t, 0.02); l.upZ.setTargetAtTime(up.z, t, 0.02);
    } else {
      l.setPosition(position.x, position.y, position.z);
      l.setOrientation(forward.x, forward.y, forward.z, up.x, up.y, up.z);
    }
  }

  /** Keeps the vocal stems glued to the instrumental and updates the analysis. */
  tick(dt) {
    if (this.playing) {
      const t = this.currentTime;
      for (const [key, track] of Object.entries(this.tracks)) {
        if (key === this.clockKey) continue;
        const drift = track.element.currentTime - t;
        if (Math.abs(drift) > 0.25) { track.element.currentTime = t; track.element.playbackRate = 1; }
        else if (Math.abs(drift) > 0.02) track.element.playbackRate = drift > 0 ? 0.97 : 1.03;
        else if (track.element.playbackRate !== 1) track.element.playbackRate = 1;
      }
    }
    const e = this.energy;
    if (!this.analyser) return e;
    this.analyser.getByteFrequencyData(this._bins);
    const bins = this._bins, binHz = this.ctx.sampleRate / this.analyser.fftSize;
    const band = (lo, hi) => {
      let sum = 0, count = 0;
      for (let i = Math.max(1, Math.floor(lo / binHz)); i <= Math.min(bins.length - 1, Math.ceil(hi / binHz)); i++) { sum += bins[i]; count++; }
      return count ? sum / count / 255 : 0;
    };
    const bass = band(30, 160), mid = band(300, 2500), high = band(4000, 12000);
    const level = this.playing ? Math.min(1, bass * 0.5 + mid * 0.8 + high * 0.6) : 0;
    e.bass = bass; e.mid = mid; e.high = high; e.level = level;
    e.smooth += (level - e.smooth) * Math.min(1, dt * 1.6);
    // Simple onset detector on the low band.
    this._beatAverage += (bass - this._beatAverage) * Math.min(1, dt * 3);
    const now = performance.now();
    if (this.playing && bass > this._beatAverage * 1.28 && bass > 0.32 && now - this._lastBeat > 280) {
      this._lastBeat = now;
      e.beat = 1;
    } else {
      e.beat = Math.max(0, e.beat - dt * 3.2);
    }
    return e;
  }

  /** Synthesised applause + whistles for the end of a song. */
  cheer(strength = 1) {
    const ctx = this.ensureContext();
    const seconds = 4.5;
    const buffer = ctx.createBuffer(2, ctx.sampleRate * seconds, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const data = buffer.getChannelData(c);
      let clap = 0;
      for (let i = 0; i < data.length; i++) {
        const t = i / ctx.sampleRate;
        if (Math.random() < 0.012) clap = 1;
        clap *= 0.9965;
        const env = Math.min(1, t * 3) * Math.max(0, 1 - t / seconds) ** 1.4;
        data[i] = (Math.random() * 2 - 1) * (0.25 + clap * 0.75) * env * 0.5;
      }
    }
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = buffer;
    filter.type = 'bandpass'; filter.frequency.value = 2200; filter.Q.value = 0.5;
    gain.gain.value = 0.55 * strength;
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start();
    for (let i = 0; i < 5; i++) {
      const osc = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.3 + Math.random() * 2.5;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1400 + Math.random() * 600, t);
      osc.frequency.exponentialRampToValueAtTime(2600 + Math.random() * 600, t + 0.25);
      osc.frequency.exponentialRampToValueAtTime(1700, t + 0.6);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.035 * strength, t + 0.05); g.gain.linearRampToValueAtTime(0, t + 0.6);
      osc.connect(g).connect(ctx.destination); osc.start(t); osc.stop(t + 0.65);
    }
  }
}

/** Headset microphone: level + pitch (YIN from the desktop scoring core). */
export class Microphone {
  constructor(engine) {
    this.engine = engine;
    this.active = false;
    this.state = {level: 0, frequency: 0, note: '', confidence: 0};
    this._last = 0;
  }

  async start() {
    const ctx = this.engine.ensureContext();
    this.stream = await navigator.mediaDevices.getUserMedia({audio: {echoCancellation: true, noiseSuppression: false, autoGainControl: false}});
    this.source = ctx.createMediaStreamSource(this.stream);
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 4096;
    this.source.connect(this.analyser); // analysis only — never routed to the speakers
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.active = true;
  }

  stop() {
    this.stream?.getTracks().forEach(track => track.stop());
    try { this.source?.disconnect(); } catch {}
    this.active = false;
    this.state = {level: 0, frequency: 0, note: '', confidence: 0};
  }

  tick(dt) {
    if (!this.active) return this.state;
    const now = performance.now();
    if (now - this._last < 45) return this.state;
    this._last = now;
    this.analyser.getFloatTimeDomainData(this.buffer);
    let sum = 0;
    for (const sample of this.buffer) sum += sample * sample;
    const rms = Math.sqrt(sum / this.buffer.length);
    const level = Math.min(1, rms * 9);
    this.state.level += (level - this.state.level) * 0.5;
    if (Pitch && rms > 0.01) {
      const samples = Pitch.resample(this.buffer, this.engine.ctx.sampleRate);
      const result = Pitch.detect(samples.subarray(Math.max(0, samples.length - Pitch.FRAME * 1.4 | 0)));
      if (result.frequency && result.confidence >= Pitch.MIN_CONFIDENCE) {
        this.state.frequency = result.frequency;
        this.state.confidence = result.confidence;
        this.state.note = Pitch.noteName(result.frequency);
      } else {
        this.state.confidence *= 0.7;
      }
    } else {
      this.state.confidence *= 0.7;
      if (this.state.confidence < 0.2) this.state.note = '';
    }
    return this.state;
  }
}
