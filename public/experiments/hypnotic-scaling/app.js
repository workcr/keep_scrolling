/* Hypnotic Scaling — editor UI, playback and export.
 *
 * The motion is in motion.js (window.HypnoticMotion.cardsAt). This file loads
 * the visitor's images and videos, draws the cards for any time t, plays a
 * soundtrack in step with the preview, and exports:
 *   MP4        frame by frame with WebCodecs (H.264, AAC or Opus) and mp4-muxer;
 *              real time with MediaRecorder where WebCodecs cannot.
 *   WebM       real time with MediaRecorder (VP9 keeps the alpha channel).
 *   PNG frames frame by frame, into a folder (File System Access) or a ZIP.
 *   PNG        the current frame.
 * Uploads stay in the browser as blob: URLs and are never saved.
 */
(function () {
  'use strict';
  const M = window.HypnoticMotion;
  if (!M) { console.error('Hypnotic Scaling: motion.js did not load'); return; }

  const STORAGE_KEY = 'ks-hypnotic-scaling-v1';
  const MAX_IMAGE_EDGE = 2400; // larger images are scaled down once, on upload
  const FORMATS = [
    ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
    ['Instagram portrait — 1080 × 1440', 1080, 1440],
    ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
    ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
    ['YouTube / X 16:9 — 1920 × 1080', 1920, 1080],
    ['4K 16:9 — 3840 × 2160', 3840, 2160],
  ];
  // Work from the other Playground experiments, so the tool opens in motion.
  // The first upload replaces them.
  const SAMPLES = [
    ['../liquid-glass/feed/liquid-glass-03.mp4', 'Surface Refractive Metaballs'],
    ['../kinetic-type/poster.webp', 'Kinetic Type Animation'],
    ['../liquid-glass-strokes/feed/liquid-glass-strokes-03.mp4', 'Liquid Glass Strokes'],
    ['../liquid-glass/feed/liquid-glass-01.mp4', 'Surface Refractive Metaballs'],
    ['../liquid-glass-strokes/poster.webp', 'Liquid Glass Strokes'],
    ['../liquid-glass/feed/liquid-glass-05.mp4', 'Surface Refractive Metaballs'],
    ['../kinetic-type/poster.mp4', 'Kinetic Type Animation'],
    ['../liquid-glass/poster.webp', 'Surface Refractive Metaballs'],
  ];

  const DEFAULTS = {
    ...M.DEFAULTS,
    width: 1080,
    height: 1350,
    background: '#ffffff',
    backgroundMode: 'color', // 'color' | 'media' | 'transparent'
    backgroundFit: 'cover',
    volume: 1,
    audioStart: 0,
    fadeOut: 1,
    exportFormat: 'mp4',
    fps: 30,
  };

  const params = new URLSearchParams(location.search);
  const isRender = params.has('render');
  if (isRender) document.documentElement.classList.add('is-render');

  // ---------- state ----------
  function loadState() {
    let saved = {};
    if (params.has('s')) {
      try { saved = JSON.parse(params.get('s')); } catch (e) { console.warn('Ignoring invalid ?s= state', e); }
    } else if (!isRender) {
      try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    }
    const s = { ...DEFAULTS };
    for (const k of Object.keys(DEFAULTS)) if (k in saved && typeof saved[k] === typeof DEFAULTS[k]) s[k] = saved[k];
    if (s.backgroundMode === 'media') s.backgroundMode = 'color'; // the file itself is not kept between visits
    return s;
  }
  let state = loadState();
  const save = () => {
    if (isRender) return;
    const changed = Object.fromEntries(Object.entries(state).filter(([k, v]) => v !== DEFAULTS[k]));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(changed)); } catch (e) { /* storage unavailable */ }
  };

  // ---------- media ----------
  // items: { id, name, kind: 'image' | 'video', aspect, url, sample, source (image canvas or first video), pool }
  // A video can be on screen in several cards at once (a short list repeats), each
  // at its own time, so every card that shows it borrows its own <video>.
  let items = [];
  let itemId = 0;
  const ui = { mediaMessage: '', audioMessage: '', bgMessage: '' };

  function makeVideo(url) {
    const v = document.createElement('video');
    Object.assign(v, { muted: true, defaultMuted: true, loop: true, playsInline: true, preload: 'auto', crossOrigin: 'anonymous' });
    v.src = url;
    return v;
  }
  // Resolves once the video has a frame to draw. loadeddata fires only once in a
  // video's life, so after a seek (readyState drops to 1) wait for canplay or seeked too.
  function videoReady(v, timeout = 20000) {
    if (v.readyState >= 2) return Promise.resolve(v);
    return new Promise((resolve, reject) => {
      const events = ['loadeddata', 'canplay', 'seeked'];
      const finish = (fn) => { clearTimeout(timer); events.forEach((e) => v.removeEventListener(e, check)); v.removeEventListener('error', fail); fn(); };
      const check = () => { if (v.readyState >= 2) finish(() => resolve(v)); };
      const fail = () => finish(() => reject(new Error('This browser cannot play that video.')));
      const timer = setTimeout(() => finish(() => (v.readyState >= 1 ? resolve(v) : reject(new Error('The video took too long to load.')))), timeout);
      events.forEach((e) => v.addEventListener(e, check));
      v.addEventListener('error', fail);
    });
  }
  async function loadImage(url) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const w = img.naturalWidth; const h = img.naturalHeight;
    const s = Math.min(1, MAX_IMAGE_EDGE / Math.max(w, h));
    if (s >= 1) return { source: img, w, h };
    const c = document.createElement('canvas');
    c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { source: c, w, h };
  }
  const kindOf = (type, name) => (/^video\//.test(type) || /\.(mp4|mov|webm|m4v)$/i.test(name) ? 'video' : /^image\//.test(type) || /\.(png|jpe?g|webp|gif|avif)$/i.test(name) ? 'image' : null);

  async function makeItem(url, name, kind, sample) {
    if (kind === 'video') {
      const v = await videoReady(makeVideo(url));
      return { id: ++itemId, name, kind, url, sample, aspect: v.videoWidth / v.videoHeight || 1, source: v, pool: { free: [v], active: new Map() } };
    }
    const { source, w, h } = await loadImage(url);
    return { id: ++itemId, name, kind, url, sample, aspect: w / h || 1, source };
  }
  function disposeItem(item) {
    if (item.kind === 'video') {
      const all = [...item.pool.free, ...item.pool.active.values()];
      all.forEach((v) => { v.pause(); v.removeAttribute('src'); v.load(); });
    }
    if (!item.sample) URL.revokeObjectURL(item.url);
  }
  async function addFiles(files) {
    const list = [...files].filter((f) => kindOf(f.type, f.name));
    if (!list.length) { ui.mediaMessage = 'Those files are not images or videos.'; refresh(); return; }
    ui.mediaMessage = `Loading ${list.length} file${list.length > 1 ? 's' : ''}…`; refresh();
    const added = []; let failed = 0;
    for (const f of list) {
      const url = URL.createObjectURL(f);
      try { added.push(await makeItem(url, f.name, kindOf(f.type, f.name), false)); } catch (e) { URL.revokeObjectURL(url); failed++; console.error('Could not load', f.name, e); }
    }
    if (added.length && items.some((i) => i.sample)) { items.filter((i) => i.sample).forEach(disposeItem); items = items.filter((i) => !i.sample); }
    items = items.concat(added);
    ui.mediaMessage = failed ? `${failed} file${failed > 1 ? 's' : ''} could not be read by this browser.` : '';
    rebuild();
  }
  async function loadSamples() {
    const loaded = await Promise.all(SAMPLES.map(([src, name]) => makeItem(src, name, /\.mp4$/.test(src) ? 'video' : 'image', true).catch((e) => { console.warn('Sample failed', src, e); return null; })));
    if (items.length) { loaded.forEach((i) => i && disposeItem(i)); return; } // the visitor was quicker
    items = loaded.filter(Boolean);
  }

  // Lend each on-screen card of a video its own element, kept while the card stays on screen.
  function videoFor(item, k) {
    const pool = item.pool;
    let v = pool.active.get(k);
    if (!v) {
      v = pool.free.pop() || makeVideo(item.url);
      pool.active.set(k, v);
    }
    return v;
  }
  function releaseVideos(cards) {
    const keep = new Set(cards.map((c) => `${c.item}:${c.k}`));
    items.forEach((item, index) => {
      if (item.kind !== 'video') return;
      for (const [k, v] of item.pool.active) {
        if (!keep.has(`${index}:${k}`)) { v.pause(); item.pool.active.delete(k); item.pool.free.push(v); }
      }
    });
  }
  const loopTime = (v, t) => { const d = v.duration; return Number.isFinite(d) && d > 0 ? t % d : 0; };

  // ---------- background image or video ----------
  const bg = { kind: null, el: null, url: '', name: '' };
  function clearBackground() {
    if (bg.kind === 'video') { bg.el.pause(); bg.el.removeAttribute('src'); bg.el.load(); }
    if (bg.url) URL.revokeObjectURL(bg.url);
    Object.assign(bg, { kind: null, el: null, url: '', name: '' });
  }
  async function loadBackground(file) {
    const kind = kindOf(file.type, file.name);
    if (!kind) throw new Error('Not an image or video.');
    const url = URL.createObjectURL(file);
    let el;
    try {
      el = kind === 'video' ? await videoReady(makeVideo(url)) : (await loadImage(url)).source;
    } catch (e) { URL.revokeObjectURL(url); throw e; }
    clearBackground();
    Object.assign(bg, { kind, el, url, name: file.name });
    set({ backgroundMode: 'media' });
  }
  function paintBackground(c, W, H) {
    if (state.backgroundMode === 'transparent') return;
    c.fillStyle = state.background;
    c.fillRect(0, 0, W, H);
    if (state.backgroundMode !== 'media' || !bg.el) return;
    const m = bg.el;
    const w = bg.kind === 'video' ? m.videoWidth : m.naturalWidth || m.width;
    const h = bg.kind === 'video' ? m.videoHeight : m.naturalHeight || m.height;
    if (!w || !h) return;
    const s = state.backgroundFit === 'cover' ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
    c.drawImage(m, (W - w * s) / 2, (H - h * s) / 2, w * s, h * s);
  }

  // ---------- rendering ----------
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let time = 0;
  let playing = !isRender && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let recording = false; // 'exact' while exporting frame by frame, 'realtime' while recording
  let listeners = [];
  const refresh = () => listeners.forEach((fn) => fn());
  const timing = () => M.timing(state, items.length);
  const cardsNow = (t) => M.cardsAt(state, items, canvas.width, canvas.height, t);

  function drawCards(c, cards) {
    const W = canvas.width; const H = canvas.height;
    for (const card of cards) {
      if (card.scale <= 0) continue;
      const item = items[card.item];
      const src = item.kind === 'video' ? videoFor(item, card.k) : item.source;
      if (item.kind === 'video' && src.readyState < 2) continue;
      const w = card.w * card.scale; const h = card.h * card.scale;
      c.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
    }
  }
  function renderFrame(t) {
    const W = canvas.width; const H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    paintBackground(ctx, W, H);
    const cards = cardsNow(t);
    releaseVideos(cards);
    drawCards(ctx, cards);
    return cards;
  }

  // Preview: videos play and are nudged back when they drift or the time jumps.
  function syncVideos(cards, t, run) {
    for (const card of cards) {
      const item = items[card.item];
      if (item.kind !== 'video') continue;
      const v = videoFor(item, card.k);
      const target = loopTime(v, Math.max(0, card.age));
      if (run) {
        if (v.paused) v.play().catch(() => {});
        if (Math.abs(v.currentTime - target) > 0.3) v.currentTime = target;
      } else {
        if (!v.paused) v.pause();
        if (Math.abs(v.currentTime - target) > 0.04) v.currentTime = target;
      }
    }
    if (bg.kind === 'video' && state.backgroundMode === 'media') {
      const target = loopTime(bg.el, t);
      if (run) { if (bg.el.paused) bg.el.play().catch(() => {}); if (Math.abs(bg.el.currentTime - target) > 0.3) bg.el.currentTime = target; }
      else { if (!bg.el.paused) bg.el.pause(); if (Math.abs(bg.el.currentTime - target) > 0.04) bg.el.currentTime = target; }
    }
  }
  // Export: every video at its exact frame for time t.
  function seek(v, target) {
    v.pause();
    if (Math.abs(v.currentTime - target) < 1e-3 && v.readyState >= 2) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); resolve(); };
      const timer = setTimeout(done, 3000);
      v.addEventListener('seeked', done);
      v.currentTime = target;
    });
  }
  async function seekAll(t) {
    const cards = cardsNow(t);
    releaseVideos(cards);
    const jobs = cards.filter((c) => items[c.item].kind === 'video').map((c) => {
      const v = videoFor(items[c.item], c.k);
      return videoReady(v, 5000).catch(() => {}).then(() => seek(v, loopTime(v, Math.max(0, c.age))));
    });
    if (bg.kind === 'video' && state.backgroundMode === 'media') jobs.push(seek(bg.el, loopTime(bg.el, t)));
    await Promise.all(jobs);
  }

  function draw() {
    const cards = renderFrame(time);
    if (recording !== 'exact') syncVideos(cards, time, playing || recording === 'realtime');
    updateTransport();
  }
  function rebuild() {
    if (canvas.width !== state.width || canvas.height !== state.height) {
      canvas.width = state.width; canvas.height = state.height; fitPreview();
    }
    canvas.classList.toggle('is-transparent', state.backgroundMode === 'transparent');
    time = Math.min(time, timing().duration);
    refresh();
    draw();
    if (playing) audio.restart();
  }
  function set(patch) { state = { ...state, ...patch }; save(); rebuild(); }

  // ---------- preview sizing ----------
  const wrap = document.getElementById('canvas-wrap');
  function fitPreview() {
    if (isRender) return;
    const r = wrap.getBoundingClientRect();
    const s = Math.min(r.width / canvas.width, r.height / canvas.height, 1);
    canvas.style.width = `${Math.floor(canvas.width * s)}px`;
    canvas.style.height = `${Math.floor(canvas.height * s)}px`;
  }
  new ResizeObserver(fitPreview).observe(wrap);

  // ---------- soundtrack ----------
  // Decoded once; the preview plays it from audioStart + time, export renders it offline.
  const audio = {
    buffer: null, name: '', ctx: null, node: null, gain: null,
    context() {
      if (!this.ctx) this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      return this.ctx;
    },
    stop() { if (this.node) { try { this.node.stop(); } catch (e) { /* already stopped */ } this.node.disconnect(); this.node = null; } },
    // Fade the gain down over the last fadeOut seconds of the clip.
    schedule(gainParam, startAt, from, D) {
      const v = state.volume;
      gainParam.cancelScheduledValues(0);
      const fadeStart = D - Math.min(state.fadeOut, D);
      if (state.fadeOut > 0 && from < D) {
        const level = from <= fadeStart ? v : v * (D - from) / Math.min(state.fadeOut, D);
        gainParam.setValueAtTime(level, startAt);
        if (from < fadeStart) gainParam.setValueAtTime(v, startAt + fadeStart - from);
        gainParam.linearRampToValueAtTime(0, startAt + D - from);
      } else gainParam.setValueAtTime(v, startAt);
    },
    restart() {
      this.stop();
      if (!this.buffer || !playing || recording) return;
      const ac = this.context();
      if (ac.state === 'suspended') ac.resume().catch(() => {});
      const D = timing().duration;
      const offset = state.audioStart + time;
      if (offset >= this.buffer.duration) return;
      this.gain = this.gain || ac.createGain();
      this.gain.connect(ac.destination);
      this.schedule(this.gain.gain, ac.currentTime, time, D);
      this.node = ac.createBufferSource();
      this.node.buffer = this.buffer;
      this.node.connect(this.gain);
      this.node.start(ac.currentTime, offset, Math.max(0, D - time));
    },
    async load(file) {
      const ac = this.context();
      const buf = await ac.decodeAudioData(await file.arrayBuffer());
      this.stop();
      Object.assign(this, { buffer: buf, name: file.name });
    },
    clear() { this.stop(); this.buffer = null; this.name = ''; },
    // The clip's soundtrack as an AudioBuffer of exactly D seconds, volume and fade applied.
    async render(D) {
      const b = this.buffer;
      const channels = Math.min(2, b.numberOfChannels);
      const rate = b.sampleRate === 44100 ? 44100 : 48000;
      const oac = new OfflineAudioContext(channels, Math.max(1, Math.round(D * rate)), rate);
      const g = oac.createGain();
      this.schedule(g.gain, 0, 0, D);
      g.connect(oac.destination);
      const src = oac.createBufferSource();
      src.buffer = b; src.connect(g);
      if (state.audioStart < b.duration) src.start(0, state.audioStart, D);
      return oac.startRendering();
    },
  };

  // ---------- transport ----------
  const playBtn = document.getElementById('play');
  const scrub = document.getElementById('scrub');
  const timeLabel = document.getElementById('time');
  function updateTransport() {
    const D = timing().duration;
    scrub.max = String(D);
    scrub.value = String(time);
    scrub.style.setProperty('--fill', `${(time / D) * 100}%`);
    timeLabel.textContent = `${time.toFixed(2)} / ${D.toFixed(2)} s`;
    playBtn.textContent = playing ? 'Pause' : 'Play';
  }
  playBtn.addEventListener('click', () => {
    if (time >= timing().duration) time = 0;
    playing = !playing;
    if (playing) audio.restart(); else audio.stop();
    draw();
  });
  document.getElementById('restart').addEventListener('click', () => { time = 0; playing = true; audio.restart(); draw(); });
  scrub.addEventListener('input', () => { playing = false; audio.stop(); time = Number(scrub.value); draw(); });

  let last = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing && !recording) {
      time += dt;
      if (time >= timing().duration) { time = 0; audio.restart(); } // loop
      draw();
    }
    requestAnimationFrame(tick);
  }

  // Drop files anywhere on the preview to add them.
  const stage = document.querySelector('.ks-stage');
  stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('is-dropping'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('is-dropping'));
  stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('is-dropping'); if (!recording && e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });

  // ---------- panel builders (shared look with Kinetic Type Animation) ----------
  const panel = document.getElementById('panel');
  let uid = 0;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const button = (text, cls) => { const b = el('button', cls, text); b.type = 'button'; return b; };

  function section(title, { open = false, detail, reset } = {}) {
    const id = `ks-section-${++uid}`;
    const s = el('section', `ks-section${open ? ' is-open' : ''}`);
    const head = el('div', 'ks-section-header');
    const h = el('h2', 'ks-section-title');
    const toggle = button(title, 'ks-section-toggle');
    toggle.setAttribute('aria-controls', id);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.addEventListener('click', () => { const o = s.classList.toggle('is-open'); toggle.setAttribute('aria-expanded', String(o)); });
    h.appendChild(toggle); head.appendChild(h);
    if (reset) {
      const r = button('Reset', 'ks-link-button ks-section-reset');
      r.addEventListener('click', () => set(Object.fromEntries(reset.map((k) => [k, DEFAULTS[k]]))));
      head.appendChild(r);
    }
    if (detail) { const d = el('span', 'ks-section-detail'); head.appendChild(d); listeners.push(() => { d.textContent = detail(); }); }
    head.appendChild(Object.assign(el('span', 'ks-section-chevron'), { ariaHidden: 'true' }));
    const body = el('div', 'ks-section-body'); body.id = id;
    const inner = el('div', 'ks-section-inner');
    body.appendChild(inner); s.append(head, body); panel.appendChild(s);
    return inner;
  }
  function slider(parent, key, label, min, max, step, fmt = (v) => v, maxFn) {
    const row = el('div', 'ks-control-row');
    const id = `ks-ctl-${++uid}`;
    const l = el('label', 'ks-control-label', label); l.htmlFor = id;
    const input = Object.assign(el('input'), { type: 'range', id, min, max, step });
    const val = el('span', 'ks-control-value');
    const sync = () => {
      const hi = maxFn ? maxFn() : max;
      input.max = String(hi);
      input.value = String(state[key]);
      input.style.setProperty('--fill', `${hi > min ? ((Math.min(state[key], hi) - min) / (hi - min)) * 100 : 0}%`);
      val.textContent = fmt(state[key]);
    };
    input.addEventListener('input', () => set({ [key]: Number(input.value) }));
    listeners.push(sync);
    row.append(l, input, val); parent.appendChild(row);
    return input;
  }
  function select(parent, label, options, get, onChange) {
    const f = el('div', 'ks-field');
    const id = `ks-ctl-${++uid}`;
    const l = el('label', 'ks-field-label', label); l.htmlFor = id; l.style.display = 'block';
    const pill = el('div', 'ks-pill-select');
    const s = Object.assign(el('select'), { id });
    options.forEach(([text, value]) => s.appendChild(Object.assign(el('option', null, text), { value })));
    s.addEventListener('change', () => onChange(s.value));
    listeners.push(() => { s.value = get(); });
    pill.appendChild(s); f.append(l, pill); parent.appendChild(f);
    return s;
  }
  function color(parent, key, label) {
    const row = el('div', 'ks-color-row');
    const id = `ks-ctl-${++uid}`;
    const l = el('label', 'ks-control-label', label); l.htmlFor = id;
    const box = el('span', 'ks-color');
    const hex = el('span', null);
    const input = Object.assign(el('input'), { type: 'color', id });
    input.addEventListener('input', () => set({ [key]: input.value }));
    listeners.push(() => { input.value = state[key]; hex.textContent = state[key].toUpperCase(); });
    box.append(hex, input); row.append(l, box); parent.appendChild(row);
    return row;
  }
  function fileButton(label, accept, multiple, onFiles) {
    const input = Object.assign(el('input', 'ks-file-input'), { type: 'file', accept, multiple });
    const b = button(label);
    b.addEventListener('click', () => input.click());
    input.addEventListener('change', () => { const files = [...(input.files || [])]; input.value = ''; if (files.length) onFiles(files); });
    return [b, input];
  }
  const sec = (v) => `${Number(v).toFixed(2)} s`;
  const pct = (v) => `${Math.round(v * 100)}%`;

  // ---------- sections ----------
  const header = panel.querySelector('.ks-header');
  const exportUi = {};
  function buildPanel() {
    listeners = [];
    panel.replaceChildren(header);

    // Media
    const media = section('Media', { open: true, detail: () => `${items.length} file${items.length === 1 ? '' : 's'}` });
    const [addBtn, addInput] = fileButton('Add images or videos', 'image/*,video/*', true, addFiles);
    const upRow = el('div', 'ks-upload-row');
    upRow.append(addBtn);
    const msg = el('div', 'ks-meta');
    const list = el('ol', 'ks-media-list');
    const tools = el('div', 'ks-inline-row'); tools.style.marginTop = '12px';
    const shuffle = button('Shuffle order');
    shuffle.addEventListener('click', () => {
      for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
      rebuild();
    });
    const clear = button('Remove all', 'ks-link-button');
    clear.addEventListener('click', () => { items.forEach(disposeItem); items = []; rebuild(); });
    tools.append(shuffle, clear);
    const note = el('div', 'ks-meta', 'Each file becomes a card, in this order, and the list repeats. Drop files on the preview to add them. They stay in this browser and are not saved between visits.');
    media.append(addInput, upRow, msg, list, tools, note);
    listeners.push(() => {
      msg.textContent = ui.mediaMessage || (items.length && items.every((i) => i.sample) ? 'Showing sample work from the Playground. Your first upload replaces it.' : '');
      msg.hidden = !msg.textContent;
      list.replaceChildren(...items.map((item, index) => {
        const li = el('li', 'ks-media-row');
        const name = el('span', 'ks-media-name', item.name);
        name.title = item.name;
        const kind = el('span', 'ks-media-kind', item.kind === 'video' ? 'Video' : 'Image');
        const up = button('↑', 'ks-icon-button'); up.setAttribute('aria-label', `Move ${item.name} up`); up.disabled = index === 0;
        const down = button('↓', 'ks-icon-button'); down.setAttribute('aria-label', `Move ${item.name} down`); down.disabled = index === items.length - 1;
        const rm = button('×', 'ks-icon-button'); rm.setAttribute('aria-label', `Remove ${item.name}`);
        up.addEventListener('click', () => { [items[index - 1], items[index]] = [items[index], items[index - 1]]; rebuild(); });
        down.addEventListener('click', () => { [items[index + 1], items[index]] = [items[index], items[index + 1]]; rebuild(); });
        rm.addEventListener('click', () => { disposeItem(item); items.splice(index, 1); rebuild(); });
        li.append(el('span', 'ks-media-index', String(index + 1)), name, kind, up, down, rm);
        return li;
      }));
      shuffle.disabled = items.length < 2 || !!recording;
      clear.hidden = !items.length;
    });

    // Motion
    const motion = section('Motion', { open: true, reset: ['speed', 'stagger', 'grow', 'easing', 'mode', 'duration'], detail: () => `${timing().duration.toFixed(2)} s` });
    slider(motion, 'speed', 'Speed', 0.25, 3, 0.05, (v) => `${Number(v).toFixed(2)}×`);
    slider(motion, 'stagger', 'Time between cards', 0.1, 1.5, 0.01, sec);
    slider(motion, 'grow', 'Grow time', 0.3, 4, 0.05, sec);
    select(motion, 'Easing', [['Glide (as on the home page)', 'glide'], ['Smooth in and out', 'smooth'], ['Linear', 'linear']], () => state.easing, (v) => set({ easing: v }));
    select(motion, 'Start', [['Seamless loop, already in motion', 'loop'], ['Build up from an empty frame', 'build']], () => state.mode, (v) => set({ mode: v }));
    slider(motion, 'duration', 'Duration', 1, 60, 0.5, sec);
    const tnote = el('div', 'ks-meta');
    motion.appendChild(tnote);
    listeners.push(() => {
      const t = timing();
      tnote.textContent = state.mode === 'loop'
        ? `A seamless loop lasts whole passes through your files (${t.cycle.toFixed(2)} s each), so the clip is ${t.duration.toFixed(2)} s. Speed changes the timing below it: ${t.step.toFixed(2)} s between cards, ${t.grow.toFixed(2)} s to grow.`
        : `${t.step.toFixed(2)} s between cards, ${t.grow.toFixed(2)} s to grow (after Speed).`;
    });

    // Cards
    const cards = section('Cards', { reset: ['size', 'variation', 'padding'], detail: () => pct(state.size) });
    slider(cards, 'size', 'Size', 0.3, 1, 0.01, pct);
    slider(cards, 'variation', 'Size variation', 0, 0.3, 0.01, (v) => `±${Math.round(v * 100)}%`);
    slider(cards, 'padding', 'Edge margin', 0, 0.2, 0.005, pct);
    cards.appendChild(el('div', 'ks-meta', 'Cards keep their own proportions and fit inside Size of the frame, each a little larger or smaller (Size variation), never closer to an edge than Edge margin.'));

    // Canvas
    const canvasSec = section('Canvas', { detail: () => `${state.width} × ${state.height}` });
    select(canvasSec, 'Format', FORMATS.map(([t, w, h]) => [t, `${w}x${h}`]), () => `${state.width}x${state.height}`, (v) => {
      const [w, h] = v.split('x').map(Number); set({ width: w, height: h });
    });
    select(canvasSec, 'Background', [['Colour', 'color'], ['Image or video', 'media'], ['Transparent', 'transparent']], () => state.backgroundMode, (v) => {
      set({ backgroundMode: v });
      if (v === 'media' && !bg.el) bgInput.click();
    });
    const colorRow = color(canvasSec, 'background', 'Colour');
    const [bgBtn, bgInput] = fileButton('Upload background', 'image/*,video/*', false, async ([file]) => {
      ui.bgMessage = 'Loading…'; refresh();
      try { await loadBackground(file); ui.bgMessage = ''; } catch (e) { console.error('Background upload failed', e); ui.bgMessage = e.message || 'That file could not be read.'; }
      refresh();
    });
    const bgRow = el('div', 'ks-upload-row'); bgRow.style.marginTop = '12px';
    const bgName = el('span', 'ks-upload-name');
    const bgRemove = button('Remove', 'ks-link-button');
    bgRemove.addEventListener('click', () => { clearBackground(); set({ backgroundMode: 'color' }); });
    bgRow.append(bgBtn, bgName, bgRemove);
    canvasSec.append(bgInput, bgRow);
    const fitSel = select(canvasSec, 'Background fit', [['Fill the frame (crop)', 'cover'], ['Fit inside the frame', 'contain']], () => state.backgroundFit, (v) => set({ backgroundFit: v }));
    const bgNote = el('div', 'ks-meta');
    canvasSec.appendChild(bgNote);
    listeners.push(() => {
      const mode = state.backgroundMode;
      colorRow.hidden = mode === 'transparent';
      bgRow.hidden = mode !== 'media';
      fitSel.closest('.ks-field').hidden = mode !== 'media';
      bgName.textContent = ui.bgMessage || bg.name;
      bgRemove.hidden = !bg.el;
      bgNote.textContent = mode === 'transparent'
        ? 'Keeps the background clear in WebM and PNG exports. MP4 cannot hold transparency, so an MP4 gets the colour instead.'
        : mode === 'media' ? 'The colour shows around a background that fits inside the frame. A video plays muted and loops.' : '';
    });

    // Soundtrack
    const sound = section('Soundtrack', { detail: () => (audio.buffer ? audio.name : 'None') });
    const [audBtn, audInput] = fileButton('Add soundtrack', 'audio/*,.mp3,.m4a,.wav,.aac,.ogg,.flac', false, async ([file]) => {
      ui.audioMessage = 'Loading…'; refresh();
      try { await audio.load(file); ui.audioMessage = ''; set({ audioStart: 0 }); } catch (e) { console.error('Soundtrack failed', e); ui.audioMessage = 'This browser could not read that audio file.'; refresh(); }
    });
    const audRow = el('div', 'ks-upload-row');
    const audName = el('span', 'ks-upload-name');
    const audRemove = button('Remove', 'ks-link-button');
    audRemove.addEventListener('click', () => { audio.clear(); refresh(); });
    audRow.append(audBtn, audName, audRemove);
    sound.append(audInput, audRow);
    const audControls = el('div'); audControls.style.marginTop = '12px';
    slider(audControls, 'audioStart', 'Start at', 0, 60, 0.05, sec, () => (audio.buffer ? Math.max(0, Math.floor(audio.buffer.duration * 20) / 20) : 60));
    slider(audControls, 'volume', 'Volume', 0, 1, 0.01, pct);
    slider(audControls, 'fadeOut', 'Fade out', 0, 5, 0.1, sec);
    sound.appendChild(audControls);
    const audNote = el('div', 'ks-meta');
    sound.appendChild(audNote);
    listeners.push(() => {
      audName.textContent = ui.audioMessage || audio.name;
      audRemove.hidden = !audio.buffer;
      audControls.hidden = !audio.buffer;
      const D = timing().duration;
      const left = audio.buffer ? audio.buffer.duration - state.audioStart : 0;
      audNote.textContent = !audio.buffer
        ? 'Plays with the preview and goes into MP4 and WebM exports, cut to the clip’s length. PNG frames come with it as a WAV file.'
        : left < D - 0.05 ? `The track ends ${(D - left).toFixed(2)} s before the clip does.` : `The clip uses ${D.toFixed(2)} s of the track from ${state.audioStart.toFixed(2)} s.`;
    });

    buildExport();
  }

  // ---------- export ----------
  const EXPORTS = [
    ['MP4 video (H.264)', 'mp4'],
    ['WebM video, keeps transparency', 'webm'],
    ['PNG frames, keep transparency', 'frames'],
    ['PNG of this frame', 'png'],
  ];
  function buildExport() {
    const exp = section('Export', { open: true });
    select(exp, 'Format', EXPORTS, () => state.exportFormat, (v) => set({ exportFormat: v }));
    const fpsSel = select(exp, 'Frame rate', [['30 fps', '30'], ['60 fps', '60']], () => String(state.fps), (v) => set({ fps: Number(v) }));
    const go = button('Export', 'ks-block-button ks-primary');
    const out = el('div');
    const note = el('div', 'ks-meta');
    const status = el('div', 'ks-status'); status.setAttribute('role', 'status');
    exp.append(go, out, note, status);
    Object.assign(exportUi, { go, out, status });
    listeners.push(() => {
      const f = state.exportFormat;
      fpsSel.closest('.ks-field').hidden = f === 'png';
      go.textContent = { mp4: 'Export MP4', webm: 'Record WebM', frames: 'Export PNG frames', png: 'Save PNG' }[f];
      go.disabled = !!recording || !items.length;
      const transparent = state.backgroundMode === 'transparent';
      note.textContent = {
        mp4: `Encoded frame by frame, faster than real time, with the soundtrack.${transparent ? ' MP4 has no transparency: the background colour fills it.' : ''} For Instagram, TikTok, YouTube and most editors.`,
        webm: `Recorded in real time (${timing().duration.toFixed(1)} s), with the soundtrack.${transparent ? ' The background stays transparent: Chrome, Edge and Firefox play it, Safari and QuickTime do not.' : ''} Chrome, Edge or Firefox.`,
        frames: `One PNG per frame${transparent ? ' with a transparent background' : ''}, for After Effects, Premiere, Resolve or Final Cut. ${window.showDirectoryPicker ? 'You pick a folder and the frames are written into it.' : 'They download as one ZIP.'}${audio.buffer ? ' The soundtrack comes as a WAV.' : ''}`,
        png: `The frame at ${time.toFixed(2)} s${transparent ? ', with a transparent background' : ''}.`,
      }[f];
    });
    go.addEventListener('click', async () => {
      const f = state.exportFormat;
      try {
        if (f === 'png') return savePng();
        if (f === 'frames') return await exportFrames();
        if (f === 'webm') return await recordRealtime('webm');
        if (!(await encodeMp4())) await recordRealtime('mp4');
      } catch (e) {
        console.error('Export failed', e);
        status.textContent = `Export failed: ${e.message || e}`;
        setBusy(false);
      }
    });
  }

  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const fileBase = () => `hypnotic-scaling-${state.width}x${state.height}-${stamp()}`;
  function offerDownload(blob, name) {
    exportUi.out.replaceChildren();
    const a = el('a', 'ks-download', `Download ${name}`);
    a.href = URL.createObjectURL(blob); a.download = name;
    exportUi.out.appendChild(a);
    a.click();
  }
  function setBusy(busy) {
    recording = busy;
    if (busy) { playing = false; audio.stop(); }
    panel.classList.toggle('is-busy', !!busy);
    refresh();
    if (!busy) draw();
  }
  const pause = () => new Promise((r) => setTimeout(r, 0));
  const summary = (size, ext, w, h, fps) => `Saved ${(size / 1048576).toFixed(1)} MB ${ext.toUpperCase()} · ${w} × ${h} · ${fps} fps · ${timing().duration.toFixed(2)} s`;
  const transparentOut = () => state.backgroundMode === 'transparent';

  function savePng() {
    draw();
    canvas.toBlob((b) => { if (b) offerDownload(b, `${fileBase()}.png`); else exportUi.status.textContent = 'PNG export failed.'; }, 'image/png');
  }

  // WebCodecs H.264 + mp4-muxer, every frame exact. Returns false when this browser cannot.
  async function encodeMp4() {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof Mp4Muxer === 'undefined') return false;
    const { status } = exportUi;
    const fps = state.fps;
    const w = state.width + (state.width % 2);
    const h = state.height + (state.height % 2);
    const bitrate = Math.min(60e6, Math.max(6e6, Math.round(w * h * fps * 0.2)));
    let codec = null;
    for (const c of ['avc1.640033', 'avc1.640028', 'avc1.4d0028', 'avc1.42001f']) {
      const r = await VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, bitrate, framerate: fps }).catch(() => ({ supported: false }));
      if (r.supported) { codec = c; break; }
    }
    if (!codec) return false;
    const D = timing().duration;
    // Soundtrack: AAC where the browser has an encoder (Chrome on Mac and Windows), Opus otherwise.
    let aud = null;
    if (audio.buffer && typeof AudioEncoder !== 'undefined') {
      const pcm = await audio.render(D);
      for (const [c, muxCodec] of [['mp4a.40.2', 'aac'], ['opus', 'opus']]) {
        const cfg = { codec: c, sampleRate: pcm.sampleRate, numberOfChannels: pcm.numberOfChannels, bitrate: 192000 };
        const r = await AudioEncoder.isConfigSupported(cfg).catch(() => ({ supported: false }));
        if (r.supported) { aud = { pcm, cfg, muxCodec }; break; }
      }
    }
    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({
      target,
      video: { codec: 'avc', width: w, height: h, frameRate: fps },
      ...(aud ? { audio: { codec: aud.muxCodec, numberOfChannels: aud.pcm.numberOfChannels, sampleRate: aud.pcm.sampleRate } } : {}),
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
    let failure = null;
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
    encoder.configure({ codec, width: w, height: h, bitrate, framerate: fps });
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = w; frameCanvas.height = h;
    const fctx = frameCanvas.getContext('2d', { alpha: false });
    // Frames 0 … total-1: in a loop the next frame would be the first one again.
    const total = Math.max(1, Math.round(D * fps));
    setBusy('exact');
    try {
      for (let i = 0; i < total && !failure; i++) {
        time = i / fps;
        await seekAll(time);
        renderFrame(time);
        fctx.fillStyle = state.background; fctx.fillRect(0, 0, w, h);
        fctx.drawImage(canvas, 0, 0);
        const frame = new VideoFrame(frameCanvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
        frame.close();
        if (encoder.encodeQueueSize > 8) await pause();
        if (i % 10 === 0) { status.textContent = `Encoding MP4 ${Math.round((i / total) * 100)}%`; updateTransport(); await pause(); }
      }
      await encoder.flush();
      encoder.close();
      if (failure) throw failure;
      if (aud) {
        status.textContent = 'Encoding the soundtrack…';
        let afail = null;
        const aenc = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: (e) => { afail = e; } });
        aenc.configure(aud.cfg);
        const { pcm } = aud;
        const block = 4096;
        for (let s = 0; s < pcm.length; s += block) {
          const n = Math.min(block, pcm.length - s);
          const data = new Float32Array(n * pcm.numberOfChannels);
          for (let ch = 0; ch < pcm.numberOfChannels; ch++) data.set(pcm.getChannelData(ch).subarray(s, s + n), ch * n);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: pcm.sampleRate, numberOfFrames: n, numberOfChannels: pcm.numberOfChannels, timestamp: Math.round((s / pcm.sampleRate) * 1e6), data });
          aenc.encode(ad); ad.close();
        }
        await aenc.flush(); aenc.close();
        if (afail) throw afail;
      }
      status.textContent = 'Finishing MP4…';
      muxer.finalize();
    } finally { setBusy(false); }
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    const audioNote = audio.buffer ? (aud ? ` · ${aud.muxCodec === 'aac' ? 'AAC' : 'Opus'} audio` : ' · no audio (this browser cannot encode it)') : '';
    status.textContent = summary(blob.size, 'mp4', w, h, fps) + audioNote + (aud && aud.muxCodec === 'opus' ? '. Some apps (QuickTime, Instagram) need AAC: export from Chrome on Mac or Windows for that.' : '');
    offerDownload(blob, `${fileBase()}.mp4`);
    return true;
  }

  // MediaRecorder: real time. WebM (VP9) keeps the alpha channel; MP4 where WebCodecs is missing.
  async function recordRealtime(kind) {
    const { status } = exportUi;
    if (!window.MediaRecorder || !canvas.captureStream) { status.textContent = 'This browser cannot record the canvas. Try current Chrome, Edge or Firefox.'; return; }
    const withAudio = !!audio.buffer;
    const types = kind === 'webm'
      ? (withAudio ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'] : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'])
      : ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
    const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
    if (!mime) { status.textContent = kind === 'webm' ? 'This browser cannot record WebM (Safari cannot). Use Chrome, Edge or Firefox, or export PNG frames.' : 'This browser cannot record video.'; return; }
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const fps = state.fps;
    const D = timing().duration;
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    let src = null;
    if (withAudio) {
      const ac = audio.context();
      await ac.resume().catch(() => {});
      const dest = ac.createMediaStreamDestination();
      const g = ac.createGain();
      g.connect(dest);
      src = ac.createBufferSource();
      src.buffer = audio.buffer; src.connect(g);
      stream.addTrack(dest.stream.getAudioTracks()[0]);
      src.g = g; src.ac = ac;
    }
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: Math.min(40e6, Math.round(state.width * state.height * fps * 0.25)), audioBitsPerSecond: 192000 });
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    setBusy('realtime');
    time = 0;
    await seekAll(0);
    rec.start();
    if (src) { audio.schedule(src.g.gain, src.ac.currentTime, 0, D); src.start(src.ac.currentTime, state.audioStart, D); }
    const t0 = performance.now();
    const total = Math.round(D * fps);
    for (let i = 0; i < total; i++) {
      time = i / fps;
      draw();
      if (track.requestFrame) track.requestFrame();
      if (i % 5 === 0) status.textContent = `Recording ${Math.round((i / total) * 100)}% · ${ext.toUpperCase()} · real time`;
      const due = t0 + ((i + 1) * 1000) / fps;
      await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
    }
    rec.stop();
    await stopped;
    stream.getTracks().forEach((t) => t.stop());
    if (src) { try { src.stop(); } catch (e) { /* ended */ } src.disconnect(); }
    setBusy(false);
    const blob = new Blob(chunks, { type: mime });
    status.textContent = summary(blob.size, ext, state.width, state.height, fps) + (ext === 'webm' && transparentOut() ? ' · transparent background' : '');
    offerDownload(blob, `${fileBase()}.${ext}`);
  }

  // PNG per frame: into a folder the visitor picks, or a ZIP (stored, no compression: PNG is already compressed).
  async function exportFrames() {
    const { status } = exportUi;
    const fps = state.fps;
    const D = timing().duration;
    const total = Math.max(1, Math.round(D * fps));
    const base = fileBase();
    let dir = null;
    if (window.showDirectoryPicker) {
      try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; dir = null; }
      if (dir) dir = await dir.getDirectoryHandle(base, { create: true });
    }
    const zip = dir ? null : new ZipWriter();
    const write = async (name, blob) => {
      if (dir) { const fh = await dir.getFileHandle(name, { create: true }); const w = await fh.createWritable(); await w.write(blob); await w.close(); }
      else await zip.add(name, blob);
    };
    setBusy('exact');
    try {
      const digits = String(total - 1).length < 5 ? 5 : String(total - 1).length;
      for (let i = 0; i < total; i++) {
        time = i / fps;
        await seekAll(time);
        renderFrame(time);
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        if (!blob) throw new Error('A frame could not be saved as PNG.');
        await write(`frame_${String(i).padStart(digits, '0')}.png`, blob);
        if (i % 5 === 0) { status.textContent = `Saving PNG frames ${Math.round((i / total) * 100)}% (${i + 1} of ${total})`; updateTransport(); await pause(); }
      }
      if (audio.buffer) { status.textContent = 'Saving the soundtrack…'; await write('soundtrack.wav', wav(await audio.render(D))); }
    } finally { setBusy(false); }
    const what = `${total} PNG frames · ${state.width} × ${state.height} · ${fps} fps${transparentOut() ? ' · transparent' : ''}${audio.buffer ? ' + soundtrack.wav' : ''}`;
    if (dir) { status.textContent = `Saved ${what} in the folder “${base}”.`; exportUi.out.replaceChildren(); return; }
    const blob = zip.finish();
    status.textContent = `Saved ${(blob.size / 1048576).toFixed(1)} MB ZIP · ${what}`;
    offerDownload(blob, `${base}-png.zip`);
  }

  // 16-bit PCM WAV from an AudioBuffer.
  function wav(buf) {
    const ch = buf.numberOfChannels; const n = buf.length; const rate = buf.sampleRate;
    const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true); out.setUint32(24, rate, true);
    out.setUint32(28, rate * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true);
    str(36, 'data'); out.setUint32(40, n * ch * 2, true);
    const data = [...Array(ch)].map((_, c) => buf.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { const v = Math.max(-1, Math.min(1, data[c][i])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2; }
    return new Blob([out.buffer], { type: 'audio/wav' });
  }

  // Minimal ZIP writer (store method). The Blob keeps the frames as parts, so they need not fit in one buffer.
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(bytes) { let c = 0xffffffff; for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  class ZipWriter {
    constructor() { this.parts = []; this.central = []; this.offset = 0; }
    async add(name, blob) {
      const data = new Uint8Array(await blob.arrayBuffer());
      const nameBytes = new TextEncoder().encode(name);
      const crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
      local.setUint16(26, nameBytes.length, true);
      const cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true); cen.setUint16(4, 20, true); cen.setUint16(6, 20, true); cen.setUint16(8, 0x0800, true);
      cen.setUint32(16, crc, true); cen.setUint32(20, data.length, true); cen.setUint32(24, data.length, true);
      cen.setUint16(28, nameBytes.length, true); cen.setUint32(42, this.offset, true);
      this.parts.push(local.buffer, nameBytes, new Blob([data]));
      this.central.push(cen.buffer, nameBytes);
      this.offset += 30 + nameBytes.length + data.length;
    }
    finish() {
      const size = this.central.reduce((s, p) => s + p.byteLength, 0);
      const end = new DataView(new ArrayBuffer(22));
      const count = this.central.length / 2;
      end.setUint32(0, 0x06054b50, true); end.setUint16(8, count, true); end.setUint16(10, count, true);
      end.setUint32(12, size, true); end.setUint32(16, this.offset, true);
      return new Blob([...this.parts, ...this.central, end.buffer], { type: 'application/zip' });
    }
  }

  // ---------- boot ----------
  if (!isRender) buildPanel();
  const ready = Promise.all([document.fonts.load('12px Octagrid').catch(() => {}), loadSamples()]).then(() => {
    rebuild();
    fitPreview();
    if (!isRender) requestAnimationFrame((n) => { last = n; tick(n); });
  });

  // Frame-exact offline rendering (posters): await HYPNOTIC.renderAt(t).
  window.HYPNOTIC = {
    ready,
    get duration() { return timing().duration; },
    async renderAt(t) { recording = 'exact'; time = t; await seekAll(t); renderFrame(t); },
    get state() { return state; },
  };
})();
