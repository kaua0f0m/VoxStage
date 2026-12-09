/* lrc.red — word-by-word synced lyrics (TTML), opt-in.
 * Terms (https://lrc.red/api): identify the app with a link and a contact address
 * (X-Client-ID, since browsers cannot set User-Agent) and credit/link lrc.red
 * wherever its lyrics are shown. The contact is typed by the user in Settings;
 * nothing personal is embedded in the source.
 * They rate-limit aggressively, so this client is deliberately conservative:
 *  - at most one HTTP request per MIN_INTERVAL_MS, shared across reloads;
 *  - honours 429 Retry-After with a longer back-off;
 *  - caches searches and lyrics locally, so repeats never hit the network;
 *  - never runs from automatic lookups — only when the user searches. */
(() => {
  'use strict';
  const BASE = 'https://lrc.red';
  const APP = 'VoxStage/2.0 (+https://github.com/kaua0f0m/VoxStage)';
  const MIN_INTERVAL_MS = 60_000;
  const KEYS = {enabled: 'voxstage-lrcred-enabled', contact: 'voxstage-lrcred-contact', next: 'voxstage-lrcred-next', cache: 'voxstage-lrcred-cache'};
  const CACHE_LIMIT = 40, CACHE_DAYS = 14;
  const store = {
    get(key, fallback) { try { const v = localStorage.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
    set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch {} },
  };
  let queue = Promise.resolve();
  const validContact = value => /^[^\s@<>;()]+@[^\s@<>;()]+\.[a-z]{2,}$/i.test(String(value || '').trim());
  const clientId = () => `${APP.slice(0, -1)}; ${String(store.get(KEYS.contact, '')).trim()})`;

  function cache() { return store.get(KEYS.cache, {}); }
  function cached(key) {
    const entry = cache()[key];
    return entry && Date.now() - entry.at < CACHE_DAYS * 864e5 ? entry.value : null;
  }
  function remember(key, value) {
    const all = cache();
    all[key] = {at: Date.now(), value};
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const old of keys.slice(CACHE_LIMIT)) delete all[old];
    store.set(KEYS.cache, all);
    // localStorage can be full: drop half the cache and retry once.
    if (!cache()[key]) { keys.slice(CACHE_LIMIT / 2).forEach(old => delete all[old]); store.set(KEYS.cache, all); }
  }

  const wait = (ms, signal) => new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Cancelado', 'AbortError')); }, {once: true});
  });

  /** Serialised, rate-limited GET. onWait(seconds) reports the countdown. */
  function request(path, {signal, onWait, type = 'json'} = {}) {
    const run = async () => {
      if (!validContact(store.get(KEYS.contact, ''))) throw new Error('Ative o lrc.red em Configurações → Nuvem e informe seu e-mail de contato.');
      for (;;) {
        const remaining = store.get(KEYS.next, 0) - Date.now();
        if (remaining <= 0) break;
        onWait?.(Math.ceil(remaining / 1000));
        await wait(Math.min(1000, remaining), signal);
      }
      store.set(KEYS.next, Date.now() + MIN_INTERVAL_MS);
      const response = await fetch(BASE + path, {signal, headers: {'X-Client-ID': clientId()}});
      if (response.status === 429) {
        const retry = Number(response.headers.get('Retry-After')) || 300;
        store.set(KEYS.next, Date.now() + Math.max(MIN_INTERVAL_MS, retry * 1000));
        throw new Error(`O lrc.red pediu uma pausa. Tente de novo em ${Math.ceil(Math.max(60, retry) / 60)} min.`);
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new Error(`O lrc.red respondeu ${response.status}.`);
      return type === 'text' ? response.text() : response.json();
    };
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  }

  // ------------------------------------------------------------ TTML → voices
  const TTM = 'http://www.w3.org/ns/ttml#metadata';
  const roleOf = element => element.getAttributeNS(TTM, 'role') || element.getAttribute('ttm:role');
  const seconds = value => {
    if (value == null || value === '') return null;
    return String(value).trim().split(':').map(Number).reduce((total, part) => total * 60 + part, 0);
  };

  /** Groups syllable <span>s into words: whitespace between spans separates words. */
  function wordsOf(element, skipBackground) {
    const words = [];
    let currentWord = null, gap = true;
    const visit = node => {
      for (const child of node.childNodes) {
        if (child.nodeType === 3) { if (/\s/.test(child.nodeValue)) gap = true; continue; }
        if (child.nodeType !== 1) continue;
        if (roleOf(child) === 'x-bg') { if (!skipBackground) visit(child); gap = true; continue; }
        if (child.getElementsByTagName('span').length) { visit(child); continue; }
        const text = child.textContent;
        const start = seconds(child.getAttribute('begin')), end = seconds(child.getAttribute('end'));
        if (gap || !currentWord) { currentWord = {word: '', start, end}; words.push(currentWord); }
        currentWord.word += text.trim();
        if (currentWord.start == null) currentWord.start = start;
        if (end != null) currentWord.end = end;
        gap = /\s$/.test(text);
      }
    };
    visit(element);
    return words.filter(word => word.word);
  }

  function toVoices(ttml) {
    const doc = new DOMParser().parseFromString(ttml, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('Letra do lrc.red em formato inesperado.');
    const voices = {version: 1, lead: [], parallel: [], backing: []};
    let lineIndex = 0;
    const makeRow = (track, words, breakBefore, element) => {
      const clean = words.map(word => ({...word, word: track === 'backing' ? word.word.replace(/^\(|\)$/g, '') : word.word})).filter(word => word.word).map((word, index) => ({...word, index}));
      if (!clean.length) return;
      const timed = clean.filter(word => word.start != null && word.end != null);
      const start = timed.length ? Math.min(...timed.map(w => w.start)) : seconds(element.getAttribute('begin'));
      const end = timed.length ? Math.max(...timed.map(w => w.end)) : seconds(element.getAttribute('end'));
      voices[track].push({id: `lrcred-${track}-${lineIndex}`, text: clean.map(w => w.word).join(' '), time: start != null ? Math.round(start * 1000) : null,
        end: end != null ? Math.round(end * 1000) : null, words: timed.length ? clean : [], ...(breakBefore ? {breakBefore: true} : {})});
    };
    for (const part of doc.getElementsByTagName('div')) {
      let firstOfPart = voices.lead.length > 0;
      for (const p of part.getElementsByTagName('p')) {
        makeRow('lead', wordsOf(p, true), firstOfPart, p);
        firstOfPart = false;
        for (const span of p.getElementsByTagName('span')) if (roleOf(span) === 'x-bg') makeRow('backing', wordsOf(span, false), false, span);
        lineIndex++;
      }
    }
    if (!voices.lead.length) throw new Error('Esta letra do lrc.red veio sem linhas.');
    return voices;
  }

  // -------------------------------------------------------------------- API
  window.VoxStageLrcRed = {
    get enabled() { return store.get(KEYS.enabled, false) === true && validContact(store.get(KEYS.contact, '')); },
    get wanted() { return store.get(KEYS.enabled, false) === true; },
    set enabled(value) { store.set(KEYS.enabled, Boolean(value)); },
    get contact() { return store.get(KEYS.contact, ''); },
    set contact(value) { store.set(KEYS.contact, String(value || '').trim()); },
    validContact,
    credit: {label: 'lrc.red', url: 'https://lrc.red'},
    cooldown: () => Math.max(0, Math.ceil((store.get(KEYS.next, 0) - Date.now()) / 1000)),

    /** Cached results for this query, or null — never touches the network. */
    cachedSearch(query) { return cached(`q:${String(query || '').trim().toLocaleLowerCase()}`); },

    /** → [{isrc, title, artist, album, duration, cover}] */
    async search(query, options = {}) {
      const key = `q:${query.trim().toLocaleLowerCase()}`;
      const hit = cached(key);
      if (hit) return hit;
      const result = await request(`/search.json?q=${encodeURIComponent(query.trim())}`, options);
      const hits = (result?.hits || []).slice(0, 12).map(({isrc, title, artist, album, duration, cover}) => ({isrc, title, artist, album, duration, cover}));
      remember(key, hits);
      return hits;
    },

    /** → lyricVoices (VoxStage v1) with word timings and backing vocals. */
    async lyrics(isrc, options = {}) {
      if (!/^[A-Z0-9]{12}$/i.test(isrc)) throw new Error('Identificador de faixa inválido.');
      const key = `l:${isrc}`;
      const hit = cached(key);
      if (hit) return hit;
      const ttml = await request(`/s/${isrc}.ttml`, {...options, type: 'text'});
      if (!ttml) throw new Error('O lrc.red ainda não tem letra sincronizada para esta faixa.');
      const voices = toVoices(ttml);
      remember(key, voices);
      return voices;
    },
    _toVoices: toVoices,
  };
})();
