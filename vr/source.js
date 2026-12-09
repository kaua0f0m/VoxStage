// Library access for the headset: pairing with the Windows host, media download
// and lyric normalisation (same song format the desktop app stores).
const TOKEN_KEY = 'voxstage-vr-token';
const Lyrics = globalThis.VoxStageLyrics;

export class HostLibrary {
  constructor() {
    this.token = '';
    this.songs = [];
    this.objectUrls = new Set();
  }

  get origin() { return location.origin; }

  async connect() {
    // Opened from the remote page (QR code scanned through the Quest passthrough):
    // the link carries the session token. Keep it, then drop it from the address bar.
    const linked = new URLSearchParams(location.hash.slice(1)).get('token');
    if (linked) {
      history.replaceState(null, '', location.pathname + location.search);
      this.token = linked;
      try {
        const songs = await this.refresh();
        safeStorage('set', TOKEN_KEY, linked);
        return songs;
      } catch (error) { if (error.status !== 401) throw error; this.token = ''; }
    }
    // On the PC itself the loopback-only host-info endpoint hands out the token.
    if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
      try {
        const info = await this.#json('/api/remote/host-info');
        if (info.token) { this.token = info.token; return this.refresh(); }
      } catch {}
    }
    const stored = safeStorage('get', TOKEN_KEY);
    if (stored) {
      this.token = stored;
      try { return await this.refresh(); } catch (error) { if (error.status !== 401) throw error; }
      this.token = '';
      safeStorage('remove', TOKEN_KEY);
    }
    const error = new Error('Digite o código de 6 dígitos mostrado no PC.');
    error.needsPin = true;
    throw error;
  }

  async pair(pin) {
    const result = await this.#json('/api/remote/pair', {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({pin}),
    });
    this.token = result.token;
    safeStorage('set', TOKEN_KEY, this.token);
    return this.refresh();
  }

  async refresh() {
    const list = await this.#json('/api/remote/library', {headers: this.#auth()});
    this.songs = list.map(song => ({...song, kind: 'host', hasLyrics: hasSyncedLyrics(song), stems: Boolean(song.inst && song.lead)}));
    return this.songs;
  }

  mediaStreamUrl(name) {
    return `/api/remote/media/${encodeURIComponent(name)}?token=${encodeURIComponent(this.token)}`;
  }

  /** Downloads a media file into memory (instant seeking, perfect stem sync). */
  async mediaBlobUrl(name, onProgress) {
    const response = await fetch(`/api/remote/media/${encodeURIComponent(name)}`, {headers: this.#auth()});
    if (!response.ok) throw new Error(`Não consegui baixar ${name} (HTTP ${response.status}).`);
    const total = Number(response.headers.get('Content-Length')) || 0;
    let blob;
    if (response.body && total && onProgress) {
      const reader = response.body.getReader(), parts = [];
      let loaded = 0;
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        parts.push(value); loaded += value.length;
        onProgress(loaded / total);
      }
      blob = new Blob(parts, {type: response.headers.get('Content-Type') || ''});
    } else {
      blob = await response.blob();
    }
    const url = URL.createObjectURL(blob);
    this.objectUrls.add(url);
    return url;
  }

  release() {
    for (const url of this.objectUrls) URL.revokeObjectURL(url);
    this.objectUrls.clear();
  }

  async prepare(song, onProgress = () => {}) {
    this.release();
    const names = song.inst && song.lead
      ? {inst: song.inst, lead: song.lead, back: song.back}
      : {full: song.source || song.inst || song.lead};
    const entries = Object.entries(names).filter(([, name]) => name);
    const progress = Object.fromEntries(entries.map(([key]) => [key, 0]));
    const report = () => onProgress(Object.values(progress).reduce((a, b) => a + b, 0) / entries.length);
    const stems = {};
    await Promise.all(entries.map(async ([key, name]) => {
      stems[key] = await this.mediaBlobUrl(name, value => { progress[key] = value; report(); });
      progress[key] = 1; report();
    }));
    const media = {};
    if (song.cover) media.cover = await this.mediaBlobUrl(song.cover).catch(() => '');
    if (song.background) media.background = await this.mediaBlobUrl(song.background).catch(() => '');
    if (song.backgroundVideo) media.backgroundVideo = this.mediaStreamUrl(song.backgroundVideo);
    return {stems, media, lyrics: lyricLines(song)};
  }

  #auth() { return {Authorization: `Bearer ${this.token}`}; }

  async #json(path, options = {}) {
    const response = await fetch(path, options);
    let body = null;
    try { body = await response.json(); } catch {}
    if (!response.ok) {
      const error = new Error(body?.error || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return body;
  }
}

function safeStorage(action, key, value) {
  try {
    if (action === 'get') return localStorage.getItem(key);
    if (action === 'set') localStorage.setItem(key, value);
    if (action === 'remove') localStorage.removeItem(key);
  } catch {}
  return null;
}

export function hasSyncedLyrics(song) {
  return Boolean(/\[\d+:\d+/.test(song.syncedLyrics || '')
    || ['lead', 'parallel', 'backing'].some(voice => song.lyricVoices?.[voice]?.some(row => Number.isFinite(row.time))));
}

function parseLrc(lrc) {
  return String(lrc || '').split(/\r?\n/).flatMap(line => {
    const tags = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
    const text = line.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]/g, '').replace(/^\s*\[(?:ar|ti|al|by|re|ve|offset|length|la|id):[^\]]+\]\s*/i, '').trim();
    if (!text) return [];
    return tags.map(tag => ({time: (Number(tag[1]) * 60 + Number(tag[2])) * 1000 + Number((tag[3] || '0').padEnd(3, '0').slice(0, 3)), text}));
  }).sort((a, b) => a.time - b.time);
}

/**
 * Flattens a song into timed rows: {voice, time, end, text, words:[{word,start,end}]}
 * (seconds). Uses lyricVoices v1 when present, otherwise the legacy LRC fields.
 */
export function lyricLines(song) {
  const rows = [];
  const push = (voice, row) => {
    if (!Number.isFinite(Number(row.time))) return;
    const offset = (Number(row.adjustment?.offsetMs) || 0) / 1000;
    const tokens = Lyrics ? Lyrics.words(row.text) : String(row.text).split(/\s+/);
    const cues = Lyrics && row.words?.length ? Lyrics.cuePositions({text: row.text, words: row.words}) : new Map();
    const words = tokens.map((word, index) => {
      const cue = cues.get(index);
      return cue ? {word, start: Number(cue.start) + offset, end: Number(cue.end) + offset} : {word, start: null, end: null};
    });
    rows.push({voice, text: row.text, time: row.time / 1000 + offset, end: Number.isFinite(Number(row.end)) && row.end != null ? row.end / 1000 + offset : null,
      words, timedWords: words.some(word => word.start != null)});
  };
  if (song.lyricVoices?.version === 1 && Lyrics) {
    const voices = Lyrics.normalize(song.lyricVoices);
    for (const voice of Lyrics.tracks) voices[voice].forEach(row => push(voice, row));
  } else {
    parseLrc(song.syncedLyrics).forEach((line, index) => {
      const backing = /^\s*\(.*\)\s*$/.test(line.text);
      const timing = (song.wordTimings || []).find(item => Number(item.lineIndex) === index);
      const text = backing ? line.text.trim().slice(1, -1).trim() : line.text;
      push(backing ? 'backing' : 'lead', {text, time: line.time, end: song.lyricLineEnds?.[index] ?? null, words: backing ? [] : timing?.words || []});
    });
    parseLrc(song.backingSyncedLyrics).forEach((line, index) => {
      const timing = (song.backingWordTimings || []).find(item => Number(item.lineIndex) === index);
      push('backing', {text: line.text.replace(/^\s*\(|\)\s*$/g, ''), time: line.time, end: song.backingLineEnds?.[index] ?? null, words: timing?.words || []});
    });
  }
  rows.sort((a, b) => a.time - b.time);
  // Fill missing line ends with the next line of the same voice (capped).
  for (const voice of ['lead', 'parallel', 'backing']) {
    const list = rows.filter(row => row.voice === voice);
    list.forEach((row, index) => {
      const lastWord = [...row.words].reverse().find(word => word.end != null);
      if (row.end == null) row.end = lastWord ? lastWord.end : Math.min(list[index + 1]?.time ?? row.time + 5, row.time + 7);
    });
  }
  return rows;
}

// ------------------------------------------------------------------ demo song
// An original 47 s pop loop rendered in the browser, so the stage can be tried
// without a host. Stems are rendered separately like real MVSEP output.
const BPM = 112, BEAT = 60 / BPM, BAR = BEAT * 4;
const CHORDS = [[48, 52, 55], [43, 47, 50], [45, 48, 52], [41, 45, 48]]; // C G Am F
const DEMO_LINES = [
  {bar: 4, words: 'Acende a luz do palco agora', notes: [64, 64, 67, 67, 65, 64]},
  {bar: 6, words: 'o som te chama pra cantar', notes: [62, 62, 64, 67, 64, 62]},
  {bar: 8, words: 'olha em volta, é tudo teu', notes: [64, 67, 69, 69, 67, 64]},
  {bar: 10, words: 'trezentos e sessenta graus', notes: [65, 64, 62, 60]},
  {bar: 12, words: 'Canta comigo, deixa ecoar', notes: [72, 71, 69, 67], chorus: true},
  {bar: 14, words: 'a noite inteira é nossa voz', notes: [67, 69, 71, 72, 71, 67], chorus: true},
  {bar: 16, words: 'Canta comigo, até o céu', notes: [72, 71, 72, 74, 76], chorus: true},
  {bar: 18, words: 'o palco inteiro é você', notes: [74, 72, 71, 69, 72], chorus: true},
];
const DEMO_BACKING = [12, 16].map(bar => ({bar, start: 6, words: 'ô ô ô', notes: [76, 79, 76]}));
const DEMO_BARS = 22;

function demoVoices() {
  const lead = DEMO_LINES.map((line, index) => {
    const tokens = line.words.split(' '), span = 6 * BEAT, each = span / tokens.length;
    const start = line.bar * BAR;
    const words = tokens.map((word, i) => ({word, index: i, start: start + i * each, end: start + (i + 1) * each - 0.04}));
    return {id: `demo-lead-${index}`, text: line.words, time: start * 1000, end: (start + span) * 1000, words};
  });
  const backing = DEMO_BACKING.map((line, index) => {
    const start = line.bar * BAR + line.start * BEAT;
    const words = line.words.split(' ').map((word, i) => ({word, index: i, start: start + i * BEAT * 0.66, end: start + (i + 1) * BEAT * 0.66 - 0.05}));
    return {id: `demo-back-${index}`, text: line.words, time: start * 1000, end: (start + 2 * BEAT) * 1000, words};
  });
  return {version: 1, lead, parallel: [], backing};
}

const midiHz = note => 440 * 2 ** ((note - 69) / 12);

function noiseBuffer(ctx, seconds) {
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 7;
  for (let i = 0; i < data.length; i++) { seed = (seed * 16807) % 2147483647; data[i] = seed / 1073741823.5 - 1; }
  return buffer;
}

function renderInstrumental(ctx) {
  const out = ctx.createGain(); out.gain.value = 0.55; out.connect(ctx.destination);
  const noise = noiseBuffer(ctx, 1);
  for (let bar = 0; bar < DEMO_BARS; bar++) {
    const chord = CHORDS[bar % 4], t0 = bar * BAR, intro = bar < 4, outro = bar >= 20;
    // Pad
    for (const note of chord) {
      const osc = ctx.createOscillator(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
      osc.type = 'sawtooth'; osc.frequency.value = midiHz(note + 12); osc.detune.value = (note % 3 - 1) * 6;
      filter.type = 'lowpass'; filter.frequency.value = intro ? 900 : 1600;
      gain.gain.setValueAtTime(0, t0); gain.gain.linearRampToValueAtTime(0.05, t0 + 0.25); gain.gain.setValueAtTime(0.05, t0 + BAR - 0.15); gain.gain.linearRampToValueAtTime(0, t0 + BAR);
      osc.connect(filter).connect(gain).connect(out); osc.start(t0); osc.stop(t0 + BAR);
    }
    if (outro && bar === DEMO_BARS - 1) continue;
    for (let eighth = 0; eighth < 8; eighth++) {
      const t = t0 + eighth * BEAT / 2;
      // Bass
      if (!intro || bar >= 2) {
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.type = 'triangle'; osc.frequency.value = midiHz(chord[0] - 12 + (eighth % 4 === 3 ? 7 : 0));
        gain.gain.setValueAtTime(0.32, t); gain.gain.exponentialRampToValueAtTime(0.01, t + BEAT / 2 - 0.02);
        osc.connect(gain).connect(out); osc.start(t); osc.stop(t + BEAT / 2);
      }
      // Hi-hat
      if (!intro) {
        const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        src.buffer = noise; filter.type = 'highpass'; filter.frequency.value = 7000;
        gain.gain.setValueAtTime(eighth % 2 ? 0.05 : 0.09, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
        src.connect(filter).connect(gain).connect(out); src.start(t, Math.random() * 0.5, 0.06);
      }
    }
    for (let beat = 0; beat < 4; beat++) {
      const t = t0 + beat * BEAT;
      if (intro && bar < 2) continue;
      if (beat % 2 === 0) { // Kick
        const osc = ctx.createOscillator(), gain = ctx.createGain();
        osc.frequency.setValueAtTime(140, t); osc.frequency.exponentialRampToValueAtTime(42, t + 0.12);
        gain.gain.setValueAtTime(0.9, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
        osc.connect(gain).connect(out); osc.start(t); osc.stop(t + 0.32);
      } else if (!intro) { // Snare
        const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
        src.buffer = noise; filter.type = 'bandpass'; filter.frequency.value = 1800; filter.Q.value = 0.7;
        gain.gain.setValueAtTime(0.45, t); gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
        src.connect(filter).connect(gain).connect(out); src.start(t, 0.2, 0.2);
      }
    }
  }
}

function voiceNote(ctx, out, note, start, end, level, bright) {
  const osc = ctx.createOscillator(), osc2 = ctx.createOscillator(), vibrato = ctx.createOscillator(), depth = ctx.createGain();
  const filter = ctx.createBiquadFilter(), gain = ctx.createGain();
  osc.type = 'triangle'; osc2.type = 'sine';
  osc.frequency.value = midiHz(note); osc2.frequency.value = midiHz(note) * 2;
  vibrato.frequency.value = 5.2; depth.gain.value = midiHz(note) * 0.012;
  vibrato.connect(depth); depth.connect(osc.frequency); depth.connect(osc2.frequency);
  filter.type = 'lowpass'; filter.frequency.value = bright ? 3200 : 2200;
  const mix = ctx.createGain(); mix.gain.value = 0.35;
  osc.connect(filter); osc2.connect(mix).connect(filter);
  gain.gain.setValueAtTime(0, start); gain.gain.linearRampToValueAtTime(level, start + 0.04);
  gain.gain.setValueAtTime(level, Math.max(start + 0.05, end - 0.06)); gain.gain.linearRampToValueAtTime(0, end);
  filter.connect(gain).connect(out);
  for (const node of [osc, osc2, vibrato]) { node.start(start); node.stop(end + 0.02); }
}

function renderLead(ctx) {
  const out = ctx.createGain(); out.connect(ctx.destination);
  for (const row of demoVoices().lead) {
    const line = DEMO_LINES.find(item => item.words === row.text);
    row.words.forEach((word, i) => voiceNote(ctx, out, line.notes[i % line.notes.length], word.start, word.end, 0.32, line.chorus));
  }
}

function renderBacking(ctx) {
  const out = ctx.createGain(); out.connect(ctx.destination);
  for (const row of demoVoices().backing) {
    row.words.forEach((word, i) => {
      const note = DEMO_BACKING[0].notes[i];
      voiceNote(ctx, out, note, word.start, word.end, 0.18, false);
      voiceNote(ctx, out, note - 4, word.start, word.end, 0.12, false);
    });
  }
}

function wavBlob(buffer) {
  const channels = buffer.numberOfChannels, rate = buffer.sampleRate, frames = buffer.length;
  const data = new DataView(new ArrayBuffer(44 + frames * channels * 2));
  const text = (offset, value) => [...value].forEach((ch, i) => data.setUint8(offset + i, ch.charCodeAt(0)));
  text(0, 'RIFF'); data.setUint32(4, 36 + frames * channels * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, channels, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * channels * 2, true); data.setUint16(32, channels * 2, true);
  data.setUint16(34, 16, true); text(36, 'data'); data.setUint32(40, frames * channels * 2, true);
  const inputs = [...Array(channels)].map((_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) for (let c = 0; c < channels; c++) {
    const sample = Math.max(-1, Math.min(1, inputs[c][i]));
    data.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true); offset += 2;
  }
  return new Blob([data], {type: 'audio/wav'});
}

export const DEMO_SONG = {
  id: 'demo', kind: 'demo', title: 'Palco 360', artist: 'VoxStage (demonstração)',
  hasLyrics: true, stems: true, back: 'demo',
};

let demoCache = null;
export async function prepareDemo(onProgress = () => {}) {
  if (demoCache) return demoCache;
  const rate = 32000, length = Math.ceil((DEMO_BARS * BAR + 0.5) * rate);
  const stems = {};
  const renderers = {inst: renderInstrumental, lead: renderLead, back: renderBacking};
  let done = 0;
  for (const [key, render] of Object.entries(renderers)) {
    const ctx = new OfflineAudioContext(1, length, rate);
    render(ctx);
    stems[key] = URL.createObjectURL(wavBlob(await ctx.startRendering()));
    onProgress(++done / 3);
  }
  demoCache = {stems, media: {}, lyrics: lyricLines({lyricVoices: demoVoices()})};
  return demoCache;
}
