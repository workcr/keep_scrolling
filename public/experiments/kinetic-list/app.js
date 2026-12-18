/* Kinetic List — editor UI, playback and export. Rendering lives in engine.js. */
(function () {
  'use strict';
  const { DEFAULTS, plan, renderAt } = window.KineticList;
  const STORAGE_KEY = 'ks-kinetic-list-v1';
  const CUSTOM_FONT = 'Kinetic List Custom';

  const FORMATS = [
    ['Instagram portrait — 1080 × 1440', 1080, 1440],
    ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
    ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
    ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
    ['YouTube / X 16:9 — 1920 × 1080', 1920, 1080],
  ];
  const ORDERS = [['Mixed (first, last, then between)', 'mixed'], ['Centre (each new line in the middle)', 'centre'], ['Top down', 'down'], ['Bottom up', 'up'], ['Random', 'random']];

  const params = new URLSearchParams(location.search);
  const isRender = params.has('render');
  if (isRender) document.documentElement.classList.add('is-render');

  // ---------- state ----------
  const LEGACY_SAMPLE_HASH = 1343948900;
  const hash = (t) => { let h = 5381; for (const c of t) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h; };
  const loadState = () => {
    if (params.has('s')) { try { return { ...DEFAULTS, ...JSON.parse(params.get('s')) }; } catch (e) { console.warn('Ignoring invalid ?s= state', e); } }
    if (isRender) return { ...DEFAULTS };
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      // Settings saved before only changes were stored carry the old sample text: drop it.
      if (saved && typeof saved.text === 'string' && hash(saved.text) === LEGACY_SAMPLE_HASH) delete saved.text;
      return saved ? { ...DEFAULTS, ...saved, fontFamily: /^Kinetic List Custom/.test(saved.fontFamily || '') ? DEFAULTS.fontFamily : saved.fontFamily || DEFAULTS.fontFamily } : { ...DEFAULTS };
    } catch (e) { return { ...DEFAULTS }; }
  };
  let state = loadState();
  let customFontName = '';

  // Fonts with their weights and italics. Octagrid is the site's own; the rest are
  // Google Fonts (SIL Open Font License, Latin subset, licences in fonts/). A face
  // with a weight range is a variable font. Files load only when first used.
  const OCTAGRID = '../../assets/fonts/OctagridCR-';
  const LIBRARY = [
    { family: 'Octagrid CR', style: 'site font', faces: [['Thin', 100], ['ExtraLight', 200], ['Light', 300], ['Regular', 400], ['Medium', 500]].map(([n, w]) => ({ file: `${OCTAGRID}${n}.woff`, italic: false, weight: [w, w] })) },
    { family: "Inter Tight", style: "grotesk", faces: [{ file: "fonts/inter-tight-italic-var.woff2", italic: true, weight: [100,900] }, { file: "fonts/inter-tight-roman-var.woff2", italic: false, weight: [100,900] }] },
    { family: "Space Grotesk", style: "grotesk", faces: [{ file: "fonts/space-grotesk-roman-var.woff2", italic: false, weight: [300,700] }] },
    { family: "Bricolage Grotesque", style: "grotesk", faces: [{ file: "fonts/bricolage-grotesque-roman-var.woff2", italic: false, weight: [200,800] }] },
    { family: "Syne", style: "display", faces: [{ file: "fonts/syne-roman-var.woff2", italic: false, weight: [400,800] }] },
    { family: "Archivo Black", style: "display", faces: [{ file: "fonts/archivo-black-roman-400.woff2", italic: false, weight: [400,400] }] },
    { family: "Bebas Neue", style: "condensed", faces: [{ file: "fonts/bebas-neue-roman-400.woff2", italic: false, weight: [400,400] }] },
    { family: "Instrument Serif", style: "serif", faces: [{ file: "fonts/instrument-serif-italic-400.woff2", italic: true, weight: [400,400] }, { file: "fonts/instrument-serif-roman-400.woff2", italic: false, weight: [400,400] }] },
    { family: "DM Serif Display", style: "serif", faces: [{ file: "fonts/dm-serif-display-italic-400.woff2", italic: true, weight: [400,400] }, { file: "fonts/dm-serif-display-roman-400.woff2", italic: false, weight: [400,400] }] },
    { family: "Playfair Display", style: "serif", faces: [{ file: "fonts/playfair-display-italic-var.woff2", italic: true, weight: [400,900] }, { file: "fonts/playfair-display-roman-var.woff2", italic: false, weight: [400,900] }] },
    { family: "Fraunces", style: "serif", faces: [{ file: "fonts/fraunces-italic-var.woff2", italic: true, weight: [100,900] }, { file: "fonts/fraunces-roman-var.woff2", italic: false, weight: [100,900] }] },
    { family: "Space Mono", style: "mono", faces: [{ file: "fonts/space-mono-italic-400.woff2", italic: true, weight: [400,400] }, { file: "fonts/space-mono-italic-700.woff2", italic: true, weight: [700,700] }, { file: "fonts/space-mono-roman-400.woff2", italic: false, weight: [400,400] }, { file: "fonts/space-mono-roman-700.woff2", italic: false, weight: [700,700] }] },
  ];
  const fontInfo = (family) => LIBRARY.find((f) => f.family === family) || null;
  const facesFor = (info, italic) => info.faces.filter((f) => f.italic === !!italic);
  const hasItalic = (info) => !!info && info.faces.some((f) => f.italic);
  // Weight range for the slider, and the nearest weight the font really has.
  function weightRange(info, italic) {
    if (!info) return { min: 400, max: 400, variable: false };
    const faces = facesFor(info, italic);
    return { min: Math.min(...faces.map((f) => f.weight[0])), max: Math.max(...faces.map((f) => f.weight[1])), variable: faces.some((f) => f.weight[0] !== f.weight[1]) };
  }
  function nearestWeight(info, italic, w) {
    if (!info) return 400;
    let best = 400; let dist = Infinity;
    for (const f of facesFor(info, italic)) {
      const c = Math.min(Math.max(w, f.weight[0]), f.weight[1]);
      if (Math.abs(c - w) < dist) { dist = Math.abs(c - w); best = c; }
    }
    return Math.round(best);
  }
  // A font setting the font really has: unknown weights snap, missing italics turn off.
  function fitFont(family, weight, italic) {
    const info = fontInfo(family);
    const it = !!italic && hasItalic(info);
    return { fontFamily: family, italic: it, fontWeight: nearestWeight(info, it, weight) };
  }
  const fontLoads = new Map();
  function loadFont(family, weight = 400, italic = false) {
    const info = fontInfo(family);
    if (!info) return Promise.resolve();
    const face = facesFor(info, italic).find((f) => weight >= f.weight[0] && weight <= f.weight[1]);
    if (!face) return Promise.resolve();
    if (!fontLoads.has(face.file)) {
      const ff = new FontFace(family, `url("${face.file}")`, { weight: `${face.weight[0]} ${face.weight[1]}`, style: face.italic ? 'italic' : 'normal' });
      const p = ff.load().then((f) => { document.fonts.add(f); });
      p.catch(() => fontLoads.delete(face.file));
      fontLoads.set(face.file, p);
    }
    return fontLoads.get(face.file);
  }
  let fontRequest = 0; // the latest choice wins when loads finish out of order
  async function applyFont(family, weight, italic) {
    const next = fitFont(family, weight, italic);
    const req = ++fontRequest;
    try {
      await loadFont(next.fontFamily, next.fontWeight, next.italic);
      if (req === fontRequest) set(next);
    } catch (e) {
      fontStatus.textContent = 'That font could not be loaded.';
      console.error('Font load failed', next, e);
      listeners.forEach((fn) => fn());
    }
  }

  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let current = null; // plan
  let time = 0;
  let playing = !isRender && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let recording = false;
  const listeners = [];

  // Only settings that differ from the defaults are saved, so a new default
  // (sample text, timing) reaches visitors who never changed it.
  const save = () => {
    if (isRender) return;
    const changed = Object.fromEntries(Object.entries(state).filter(([k, v]) => k !== 'groups' && v !== DEFAULTS[k]));
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(changed)); } catch (e) { /* storage unavailable */ }
  };

  function rebuild() {
    if (canvas.width !== state.width || canvas.height !== state.height) {
      canvas.width = state.width; canvas.height = state.height; fitPreview();
    }
    current = plan(ctx, state);
    time = Math.min(time, current.duration);
    listeners.forEach((fn) => fn());
    draw();
  }
  function set(patch) { state = { ...state, ...patch }; save(); rebuild(); }
  function draw() { renderAt(ctx, current, time); updateTransport(); }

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

  // ---------- transport ----------
  const playBtn = document.getElementById('play');
  const scrub = document.getElementById('scrub');
  const timeLabel = document.getElementById('time');
  function updateTransport() {
    if (!current) return;
    scrub.max = String(current.duration);
    scrub.value = String(time);
    scrub.style.setProperty('--fill', `${(time / current.duration) * 100}%`);
    timeLabel.textContent = `${time.toFixed(2)} / ${current.duration.toFixed(2)} s`;
    playBtn.textContent = playing ? 'Pause' : 'Play';
  }
  playBtn.addEventListener('click', () => { if (time >= current.duration) time = 0; playing = !playing; updateTransport(); });
  document.getElementById('restart').addEventListener('click', () => { time = 0; playing = true; draw(); });
  scrub.addEventListener('input', () => { playing = false; time = Number(scrub.value); draw(); });

  let last = performance.now();
  function tick(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing && !recording && current) {
      time += dt;
      if (time > current.duration) time = 0; // loop
      draw();
    }
    requestAnimationFrame(tick);
  }

  // ---------- panel builders ----------
  const panel = document.getElementById('panel');
  let uid = 0;
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  function section(title, { open = false, detail, reset } = {}) {
    const id = `ks-section-${++uid}`;
    const s = el('section', `ks-section${open ? ' is-open' : ''}`);
    const head = el('div', 'ks-section-header');
    const h = el('h2', 'ks-section-title');
    const toggle = el('button', 'ks-section-toggle', title);
    toggle.type = 'button';
    toggle.setAttribute('aria-controls', id);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.addEventListener('click', () => { const o = s.classList.toggle('is-open'); toggle.setAttribute('aria-expanded', String(o)); });
    h.appendChild(toggle); head.appendChild(h);
    if (reset) {
      const r = el('button', 'ks-link-button ks-section-reset', 'Reset');
      r.type = 'button';
      r.addEventListener('click', () => { set(Object.fromEntries(reset.map((k) => [k, DEFAULTS[k]]))); });
      head.appendChild(r);
    }
    if (detail) { const d = el('span', 'ks-section-detail'); head.appendChild(d); listeners.push(() => { d.textContent = detail(); }); }
    head.appendChild(Object.assign(el('span', 'ks-section-chevron'), { ariaHidden: 'true' }));
    const body = el('div', 'ks-section-body'); body.id = id;
    const inner = el('div', 'ks-section-inner');
    body.appendChild(inner); s.append(head, body); panel.appendChild(s);
    return inner;
  }

  function slider(parent, key, label, min, max, step, fmt = (v) => v) {
    const row = el('div', 'ks-control-row');
    const id = `ks-ctl-${++uid}`;
    const l = el('label', 'ks-control-label', label); l.htmlFor = id;
    const input = Object.assign(el('input'), { type: 'range', id, min, max, step });
    const val = el('span', 'ks-control-value');
    const sync = () => {
      input.value = String(state[key]);
      input.style.setProperty('--fill', `${((state[key] - min) / (max - min)) * 100}%`);
      val.textContent = fmt(state[key]);
    };
    input.addEventListener('input', () => set({ [key]: Number(input.value) }));
    listeners.push(sync);
    row.append(l, input, val); parent.appendChild(row);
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
  }

  // ---------- sections ----------
  const text = section('Text', { open: true, detail: () => `${current.items.length} ${current.items.length === 1 ? 'line' : 'lines'}` });
  const tf = el('div', 'ks-field');
  const tl = el('label', 'ks-field-label', 'Each line grows in on its own. Use | to break a line without splitting it.'); tl.htmlFor = 'ks-text'; tl.style.display = 'block';
  const ta = Object.assign(el('textarea', 'ks-textarea'), { id: 'ks-text', spellcheck: false });
  ta.value = state.text;
  let typing;
  ta.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => set({ text: ta.value }), 150); });
  tf.append(tl, ta); text.appendChild(tf);

  const type = section('Type', { detail: () => `${Math.round(current.fontSize)} px`, reset: ['fontSize', 'lineHeight', 'tracking', 'wrapWidth'] });
  slider(type, 'fontSize', 'Size', 0.03, 0.2, 0.001, (v) => `${Math.round(v * state.width)}`);
  slider(type, 'lineHeight', 'Line height', 0.8, 2, 0.01, (v) => v.toFixed(2));
  slider(type, 'tracking', 'Tracking', -0.08, 0.1, 0.001, (v) => v.toFixed(3));
  slider(type, 'wrapWidth', 'Wrap width', 0.3, 1, 0.01, (v) => `${Math.round(v * 100)}%`);
  // Font: Octagrid, a Google Font (open licence, served from fonts/, loaded when picked) or an upload.
  const fontField = el('div', 'ks-field');
  const fontSelect = select(fontField, 'Font', [], () => state.fontFamily, (family) => {
    fontStatus.textContent = '';
    applyFont(family, state.fontWeight, state.italic);
  });
  // Weight: a free slider for variable fonts, snapping to the real weights for the others.
  const wRow = el('div', 'ks-control-row');
  const wId = `ks-ctl-${++uid}`;
  const wLabel = el('label', 'ks-control-label', 'Weight'); wLabel.htmlFor = wId;
  const wInput = Object.assign(el('input'), { type: 'range', id: wId });
  const wVal = el('span', 'ks-control-value');
  wInput.addEventListener('input', () => {
    const w = nearestWeight(fontInfo(state.fontFamily), state.italic, Number(wInput.value));
    wVal.textContent = String(w);
    applyFont(state.fontFamily, w, state.italic);
  });
  wRow.append(wLabel, wInput, wVal);
  const italicBtn = el('button', 'ks-block-button', 'Italic'); italicBtn.type = 'button';
  italicBtn.style.marginTop = '8px';
  italicBtn.addEventListener('click', () => applyFont(state.fontFamily, state.fontWeight, !state.italic));
  listeners.push(() => {
    const info = fontInfo(state.fontFamily);
    const r = weightRange(info, state.italic);
    Object.assign(wInput, { min: r.min, max: r.max, step: r.variable ? 1 : 100, disabled: r.min === r.max });
    wInput.value = String(state.fontWeight);
    wInput.style.setProperty('--fill', `${r.max > r.min ? ((state.fontWeight - r.min) / (r.max - r.min)) * 100 : 100}%`);
    wVal.textContent = String(state.fontWeight);
    italicBtn.disabled = !hasItalic(info);
    italicBtn.setAttribute('aria-pressed', String(!!state.italic));
    italicBtn.classList.toggle('is-active', !!state.italic);
    italicBtn.title = hasItalic(info) ? '' : 'This font has no italic';
  });
  const updateFontOptions = () => {
    const opts = LIBRARY.map((f) => [`${f.family} · ${f.style}`, f.family]);
    if (customFontName) opts.push([`Uploaded · ${uploadedName}`, customFontName]);
    fontSelect.replaceChildren(...opts.map(([text, value]) => Object.assign(el('option', null, text), { value })));
    fontSelect.value = state.fontFamily;
  };
  const upRow = el('div', 'ks-upload-row'); upRow.style.marginTop = '8px';
  const fileInput = Object.assign(el('input', 'ks-file-input'), { type: 'file', accept: '.otf,.ttf,.woff,.woff2,font/*', id: 'ks-font' });
  const upBtn = el('button', null, 'Upload font'); upBtn.type = 'button';
  upBtn.addEventListener('click', () => fileInput.click());
  const fontStatus = el('span', 'ks-upload-name', '');
  let uploadedName = '';
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const name = `${CUSTOM_FONT} ${++uid}`;
      const face = new FontFace(name, await file.arrayBuffer());
      await face.load();
      document.fonts.add(face);
      customFontName = name; uploadedName = file.name.replace(/\.[^.]+$/, '');
      fontStatus.textContent = '';
      state = { ...state, fontFamily: customFontName, fontWeight: 400, italic: false };
      updateFontOptions();
      set({});
    } catch (e) {
      fontStatus.textContent = 'That file could not be read as a font.';
      console.error('Font upload failed', e);
    }
    fileInput.value = '';
  });
  upRow.append(upBtn, fontStatus);
  const credit = el('div', 'ks-meta', 'Google Fonts are free under the SIL Open Font License.');
  fontField.append(wRow, italicBtn, fileInput, upRow, credit);
  type.prepend(fontField);
  updateFontOptions();

  const motion = section('Motion', { detail: () => `${current.duration.toFixed(1)} s`, reset: ['build', 'order', 'interval', 'hold', 'scrollDuration', 'endHold'] });
  slider(motion, 'build', 'Lines that grow in', 0, 20, 1, (v) => (v ? String(v) : `Auto · ${current.build}`));
  select(motion, 'Insert order', ORDERS, () => state.order, (v) => set({ order: v }));
  slider(motion, 'interval', 'Insert every', 0.2, 1.5, 0.01, (v) => `${v.toFixed(2)}s`);
  slider(motion, 'hold', 'Hold before scroll', 0, 3, 0.01, (v) => `${v.toFixed(2)}s`);
  slider(motion, 'scrollDuration', 'Scroll duration', 1, 10, 0.1, (v) => `${v.toFixed(1)}s`);
  slider(motion, 'endHold', 'Hold at end', 0, 2, 0.05, (v) => `${v.toFixed(2)}s`);
  const reshuffle = el('button', 'ks-block-button', 'Shuffle random order'); reshuffle.type = 'button';
  reshuffle.addEventListener('click', () => set({ order: 'random', seed: Math.floor(Math.random() * 1e6) }));
  motion.appendChild(reshuffle);

  const canvasSec = section('Canvas', { detail: () => `${state.width} × ${state.height}` });
  select(canvasSec, 'Format', FORMATS.map(([t, w, h]) => [t, `${w}x${h}`]), () => `${state.width}x${state.height}`, (v) => {
    const [w, h] = v.split('x').map(Number); set({ width: w, height: h });
  });
  color(canvasSec, 'background', 'Background');
  color(canvasSec, 'color', 'Text');
  const swap = el('button', 'ks-block-button', 'Swap colours'); swap.type = 'button';
  swap.addEventListener('click', () => set({ background: state.color, color: state.background }));
  canvasSec.appendChild(swap);

  // ---------- export ----------
  const exp = section('Export');
  let fps = 30;
  select(exp, 'Frame rate', [['30 fps', '30'], ['60 fps', '60']], () => String(fps), (v) => { fps = Number(v); });
  const buttons = el('div', 'ks-export-buttons');
  const videoBtn = el('button', null, 'Record video'); videoBtn.type = 'button';
  const pngBtn = el('button', null, 'Save PNG'); pngBtn.type = 'button';
  buttons.append(videoBtn, pngBtn); exp.appendChild(buttons);
  const out = el('div'); exp.appendChild(out);
  const status = el('div', 'ks-status', 'MP4 is encoded frame by frame. Browsers without an H.264 encoder record WebM in real time instead.');
  status.setAttribute('role', 'status');
  exp.appendChild(status);

  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  function offerDownload(blob, name) {
    out.replaceChildren();
    const a = el('a', 'ks-download', `Download ${name}`);
    a.href = URL.createObjectURL(blob); a.download = name;
    out.appendChild(a);
    a.click();
  }

  pngBtn.addEventListener('click', () => {
    canvas.toBlob((b) => { if (b) offerDownload(b, `kinetic-list-${stamp()}.png`); else status.textContent = 'PNG export failed.'; }, 'image/png');
  });

  function pickMime() {
    const types = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  const setBusy = (busy) => { recording = busy; videoBtn.disabled = busy; pngBtn.disabled = busy; if (busy) playing = false; };
  const summary = (blob, ext, w, h) => `Saved ${(blob.size / 1048576).toFixed(1)} MB ${ext.toUpperCase()} · ${w} × ${h} · ${fps} fps · ${current.duration.toFixed(2)} s`;

  // WebCodecs H.264 + mp4-muxer: every frame encoded exactly, faster than real time.
  // Returns false when this browser cannot encode H.264 this way.
  async function encodeMp4() {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof Mp4Muxer === 'undefined') return false;
    const w = state.width + (state.width % 2);
    const h = state.height + (state.height % 2);
    const bitrate = Math.min(40e6, Math.max(5e6, Math.round(w * h * fps * 0.18)));
    const codecs = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f'];
    let codec = null;
    for (const c of codecs) {
      const r = await VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, bitrate, framerate: fps }).catch(() => ({ supported: false }));
      if (r.supported) { codec = c; break; }
    }
    if (!codec) return false;
    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({ target, video: { codec: 'avc', width: w, height: h }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
    let failure = null;
    const encoder = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => { failure = e; } });
    encoder.configure({ codec, width: w, height: h, bitrate, framerate: fps });
    const frameCanvas = document.createElement('canvas');
    frameCanvas.width = w; frameCanvas.height = h;
    const fctx = frameCanvas.getContext('2d', { alpha: false });
    const total = Math.max(1, Math.round(current.duration * fps));
    setBusy(true);
    try {
      for (let i = 0; i < total && !failure; i++) {
        time = Math.min(i / fps, current.duration);
        draw();
        fctx.fillStyle = state.background; fctx.fillRect(0, 0, w, h);
        fctx.drawImage(canvas, 0, 0);
        const frame = new VideoFrame(frameCanvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
        encoder.encode(frame, { keyFrame: i % (fps * 2) === 0 });
        frame.close();
        if (encoder.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 0));
        if (i % 10 === 0) { status.textContent = `Encoding MP4 ${Math.round((i / total) * 100)}%`; await new Promise((r) => setTimeout(r, 0)); }
      }
      status.textContent = 'Finishing MP4…';
      await encoder.flush();
      encoder.close();
      if (failure) throw failure;
      muxer.finalize();
    } finally { setBusy(false); }
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    status.textContent = summary(blob, 'mp4', w, h);
    offerDownload(blob, `kinetic-list-${w}x${h}-${stamp()}.mp4`);
    return true;
  }

  videoBtn.addEventListener('click', async () => {
    try {
      if (await encodeMp4()) return;
    } catch (e) {
      console.error('MP4 encoding failed; recording in real time instead', e);
    }
    await recordRealtime();
  });

  // MediaRecorder fallback: records in real time; MP4 in Safari, WebM elsewhere.
  async function recordRealtime() {
    if (!window.MediaRecorder || !canvas.captureStream) { status.textContent = 'This browser cannot record canvas video. Try current Chrome, Edge or Safari.'; return; }
    const mime = pickMime();
    const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
    const stream = canvas.captureStream(0);
    const track = stream.getVideoTracks()[0];
    const chunks = [];
    let rec;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: Math.round(state.width * state.height * fps * 0.25) });
    } catch (e) { status.textContent = `Recording could not start: ${e.message}`; return; }
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    setBusy(true);
    const total = Math.ceil(current.duration * fps);
    rec.start();
    const t0 = performance.now();
    for (let i = 0; i <= total; i++) {
      time = Math.min(i / fps, current.duration);
      draw();
      if (track.requestFrame) track.requestFrame();
      status.textContent = `Recording ${Math.round((i / total) * 100)}% · ${ext.toUpperCase()}`;
      const due = t0 + ((i + 1) * 1000) / fps;
      await new Promise((r) => setTimeout(r, Math.max(0, due - performance.now())));
    }
    rec.stop();
    await stopped;
    track.stop();
    setBusy(false);
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    status.textContent = summary(blob, ext, state.width, state.height);
    offerDownload(blob, `kinetic-list-${state.width}x${state.height}-${stamp()}.${ext}`);
  }

  // ---------- boot ----------
  const fontsReady = Promise.all([
    document.fonts.load('100px "Octagrid CR"'),
    document.fonts.load('12px Octagrid'),
    (() => {
      state = { ...state, ...fitFont(state.fontFamily, state.fontWeight, state.italic) };
      return loadFont(state.fontFamily, state.fontWeight, state.italic).catch((e) => {
        console.error('Font load failed', e);
        state = { ...state, fontFamily: DEFAULTS.fontFamily, fontWeight: 400, italic: false };
      });
    })(),
  ]).catch(() => {}).then(() => document.fonts.ready);

  const ready = fontsReady.then(() => {
    save(); // rewrite storage in the changes-only form
    rebuild();
    fitPreview();
    if (!isRender) requestAnimationFrame((n) => { last = n; tick(n); });
  });

  // Hook for frame-exact offline rendering (render.mjs).
  window.KINETIC = {
    ready,
    get LOOP() { return current ? current.duration : 0; },
    renderAt(t) { time = t; draw(); },
    get CONFIG() { return state; },
  };
})();
