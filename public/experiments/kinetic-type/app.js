/* Kinetic Type Animation — editor UI, playback and export for every template.
 *
 * A template (templates/*.js) registers itself in window.KineticTemplates as
 *   { id, name, description, DEFAULTS, plan(ctx, state), renderAt(ctx, plan, t), prompt(o, plan), panel, altStyle? }
 * DEFAULTS must include width, height, background, color, fontFamily, fontWeight, italic.
 * plan() returns at least { duration }; renderAt() draws the frame for time t, deterministically.
 * panel lists the template's own sections: { title, open?, detail(plan, state)?, reset?: [keys], controls }
 * with controls of type textarea | input | slider | select | font | button (see buildControl).
 * altStyle: the template sets some text in the font's other style, so both are loaded.
 * renderAt must call state.paintBackground(ctx, w, h), when given, right after filling the
 * background colour (the visitor's image or video). prompt() describes the motion for an AI agent.
 * The Template picker, Canvas (format, colours) and Export sections are shared.
 */
(function () {
  'use strict';
  const TEMPLATES = window.KineticTemplates || [];
  const byId = (id) => TEMPLATES.find((t) => t.id === id) || TEMPLATES[0];
  const STORAGE_KEY = 'ks-kinetic-type-v1';
  const LEGACY_KEY = 'ks-kinetic-list-v1'; // settings saved when this tool was "Kinetic List" (Grow & scroll only)
  const CUSTOM_FONT = 'Kinetic Type Custom';

  const FORMATS = [
    ['Instagram portrait — 1080 × 1440', 1080, 1440],
    ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
    ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
    ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
    ['YouTube / X 16:9 — 1920 × 1080', 1920, 1080],
  ];

  const params = new URLSearchParams(location.search);
  const isRender = params.has('render');
  if (isRender) document.documentElement.classList.add('is-render');
  if (!TEMPLATES.length) { console.error('Kinetic Type Animation: no templates loaded'); return; }

  // ---------- state ----------
  // Saved as { template, settings: { [id]: settings that differ from that template's defaults } },
  // so a new default (sample text, timing) reaches visitors who never changed it.
  const LEGACY_SAMPLE_HASH = 1343948900; // the first sample text, which must not come back from old settings
  const hash = (t) => { let h = 5381; for (const c of t) h = ((h * 33) ^ c.codePointAt(0)) >>> 0; return h; };
  const isCustom = (family) => typeof family === 'string' && new RegExp(`^(${CUSTOM_FONT}|Kinetic List Custom)`).test(family);
  const withDefaults = (t, saved) => {
    const s = { ...t.DEFAULTS, ...(saved || {}) };
    if (isCustom(s.fontFamily)) Object.assign(s, { fontFamily: t.DEFAULTS.fontFamily, fontWeight: t.DEFAULTS.fontWeight, italic: t.DEFAULTS.italic });
    return s;
  };
  function readStore() {
    try {
      const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
      if (stored && typeof stored === 'object') return { template: stored.template, settings: stored.settings || {} };
      const legacy = JSON.parse(localStorage.getItem(LEGACY_KEY) || 'null');
      if (legacy && typeof legacy === 'object') {
        if (typeof legacy.text === 'string' && hash(legacy.text) === LEGACY_SAMPLE_HASH) delete legacy.text;
        return { template: 'stack', settings: { stack: legacy } };
      }
    } catch (e) { /* storage unavailable or unreadable */ }
    return { template: null, settings: {} };
  }
  function loadState() {
    if (params.has('s')) {
      try {
        const s = JSON.parse(params.get('s'));
        const t = byId(s.template);
        return { tpl: t, states: { [t.id]: withDefaults(t, s) } };
      } catch (e) { console.warn('Ignoring invalid ?s= state', e); }
    }
    const tplParam = params.get('template');
    if (isRender) return { tpl: byId(tplParam), states: {} };
    const store = readStore();
    const states = Object.fromEntries(Object.entries(store.settings)
      .filter(([id]) => TEMPLATES.some((t) => t.id === id))
      .map(([id, s]) => [id, withDefaults(byId(id), s)]));
    return { tpl: byId(tplParam || store.template), states };
  }
  const initial = loadState();
  let tpl = initial.tpl;
  const states = initial.states;
  let state = states[tpl.id] || withDefaults(tpl);
  let customFontName = '';
  let uploadedName = '';

  // ---------- fonts ----------
  // Octagrid is the site's own; the rest are Google Fonts (SIL Open Font License, Latin
  // subset, licences in fonts/). A face with a weight range is a variable font. Files load
  // only when first used.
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
  const hasRoman = (info) => !!info && info.faces.some((f) => !f.italic);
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
  function loadFace(family, weight, italic) {
    const info = fontInfo(family);
    if (!info) return Promise.resolve();
    const faces = facesFor(info, italic);
    const face = faces.find((f) => weight >= f.weight[0] && weight <= f.weight[1]) || faces[0];
    if (!face) return Promise.resolve();
    if (!fontLoads.has(face.file)) {
      const ff = new FontFace(family, `url("${face.file}")`, { weight: `${face.weight[0]} ${face.weight[1]}`, style: face.italic ? 'italic' : 'normal' });
      const p = ff.load().then((f) => { document.fonts.add(f); });
      p.catch(() => fontLoads.delete(face.file));
      fontLoads.set(face.file, p);
    }
    return fontLoads.get(face.file);
  }
  // The chosen face, plus the other style when the template sets some text in it.
  function loadFont(family, weight = 400, italic = false, altStyle = tpl.altStyle) {
    const loads = [loadFace(family, weight, italic)];
    const info = fontInfo(family);
    if (altStyle && (italic ? hasRoman(info) : hasItalic(info))) loads.push(loadFace(family, nearestWeight(info, !italic, weight), !italic));
    return Promise.all(loads);
  }
  let fontRequest = 0; // the latest choice wins when loads finish out of order
  async function applyFont(family, weight, italic) {
    const next = fitFont(family, weight, italic);
    const req = ++fontRequest;
    try {
      await loadFont(next.fontFamily, next.fontWeight, next.italic);
      if (req === fontRequest) set(next);
    } catch (e) {
      if (ui.fontStatus) ui.fontStatus.textContent = 'That font could not be loaded.';
      console.error('Font load failed', next, e);
      refresh();
    }
  }

  // ---------- rendering ----------
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  let current = null; // plan
  let time = 0;
  let playing = !isRender && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  let recording = false;
  let listeners = [];
  const ui = { fontStatus: null, templateSelect: null, exp: null, mediaMessage: '' };
  const refresh = () => listeners.forEach((fn) => fn());

  const save = () => {
    if (isRender) return;
    states[tpl.id] = state;
    const settings = Object.fromEntries(Object.entries(states).map(([id, s]) => {
      const d = byId(id).DEFAULTS;
      return [id, Object.fromEntries(Object.entries(s).filter(([k, v]) => k !== 'groups' && v !== d[k] && !isCustom(v)))];
    }));
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ template: tpl.id, settings }));
      localStorage.removeItem(LEGACY_KEY);
    } catch (e) { /* storage unavailable */ }
  };

  // ---------- background image or video ----------
  // The visitor's own file, drawn behind the text. It stays in this browser (a blob:
  // URL) and is not saved between visits. A video follows the animation's clock.
  const media = { kind: null, el: null, url: '', name: '', fit: 'cover' };
  function paintBackground(c, W, H) {
    const m = media.el;
    if (!m) return;
    const w = media.kind === 'video' ? m.videoWidth : m.naturalWidth;
    const h = media.kind === 'video' ? m.videoHeight : m.naturalHeight;
    if (!w || !h || (media.kind === 'video' && m.readyState < 2)) return;
    const s = media.fit === 'cover' ? Math.max(W / w, H / h) : Math.min(W / w, H / h);
    c.drawImage(m, (W - w * s) / 2, (H - h * s) / 2, w * s, h * s);
  }
  function clearMedia() {
    if (media.kind === 'video') { media.el.pause(); media.el.removeAttribute('src'); media.el.load(); }
    if (media.url) URL.revokeObjectURL(media.url);
    Object.assign(media, { kind: null, el: null, url: '', name: '' });
  }
  async function loadMedia(file) {
    const kind = /^video\//.test(file.type) ? 'video' : /^image\//.test(file.type) ? 'image' : null;
    if (!kind) throw new Error(`Not an image or video: ${file.type || file.name}`);
    const url = URL.createObjectURL(file);
    let m;
    try {
      if (kind === 'video') {
        m = document.createElement('video');
        Object.assign(m, { muted: true, defaultMuted: true, loop: true, playsInline: true, preload: 'auto' });
        await new Promise((resolve, reject) => {
          m.addEventListener('loadeddata', resolve, { once: true });
          m.addEventListener('error', () => reject(new Error('This browser cannot play that video.')), { once: true });
          m.src = url;
        });
        m.addEventListener('seeked', () => { if (!recording && media.el === m) draw(); });
      } else {
        m = new Image();
        m.src = url;
        await m.decode();
      }
    } catch (e) { URL.revokeObjectURL(url); throw e; }
    clearMedia();
    Object.assign(media, { kind, el: m, url, name: file.name });
    rebuild();
  }
  const videoTime = (t) => { const d = media.el.duration; return Number.isFinite(d) && d > 0 ? t % d : 0; };
  // Preview: the video plays with the animation and is re-aligned when it drifts or the time jumps.
  function syncVideo() {
    if (media.kind !== 'video' || recording) return;
    const v = media.el;
    const target = videoTime(time);
    if (playing) {
      if (v.paused) v.play().catch(() => {});
      if (Math.abs(v.currentTime - target) > 0.25) v.currentTime = target;
    } else {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - target) > 0.04) v.currentTime = target;
    }
  }
  // Export: the exact video frame for time t.
  function seekVideo(t) {
    if (media.kind !== 'video') return Promise.resolve();
    const v = media.el;
    v.pause();
    const target = videoTime(t);
    if (Math.abs(v.currentTime - target) < 1e-3) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); v.removeEventListener('seeked', done); resolve(); };
      const timer = setTimeout(done, 3000);
      v.addEventListener('seeked', done);
      v.currentTime = target;
    });
  }

  // Templates that use both styles need to know whether the font has the other one.
  function planInput() {
    const info = fontInfo(state.fontFamily);
    return { ...state, paintBackground, altItalicAvailable: info ? (state.italic ? hasRoman(info) : hasItalic(info)) : false };
  }
  function rebuild() {
    if (canvas.width !== state.width || canvas.height !== state.height) {
      canvas.width = state.width; canvas.height = state.height; fitPreview();
    }
    try {
      current = tpl.plan(ctx, planInput());
    } catch (e) {
      console.error(`Template "${tpl.id}" could not plan these settings`, e);
    }
    if (!current) return;
    time = Math.min(time, current.duration);
    refresh();
    draw();
  }
  function set(patch) { state = { ...state, ...patch }; save(); rebuild(); }
  function draw() {
    syncVideo();
    try { tpl.renderAt(ctx, current, time); } catch (e) { console.error(`Template "${tpl.id}" failed to draw`, e); }
    updateTransport();
  }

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
      r.addEventListener('click', () => { set(Object.fromEntries(reset.map((k) => [k, tpl.DEFAULTS[k]]))); });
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

  // Text fields commit after a short pause in typing.
  function textField(parent, key, label, multiline) {
    const f = el('div', 'ks-field');
    const id = `ks-ctl-${++uid}`;
    const l = el('label', 'ks-field-label', label); l.htmlFor = id; l.style.display = 'block';
    const input = multiline
      ? Object.assign(el('textarea', 'ks-textarea'), { id, spellcheck: false })
      : Object.assign(el('input', 'ks-text-input'), { id, type: 'text', spellcheck: false });
    input.value = state[key];
    let typing;
    input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => set({ [key]: input.value }), 150); });
    listeners.push(() => { if (document.activeElement !== input && input.value !== state[key]) input.value = state[key]; });
    f.append(l, input); parent.appendChild(f);
  }

  // Font: Octagrid, a Google Font (open licence, served from fonts/, loaded when picked) or an upload;
  // weight is a free slider for variable fonts and snaps to the real weights for the others.
  function fontControl(parent) {
    const fontField = el('div', 'ks-field');
    const fontSelect = select(fontField, 'Font', [], () => state.fontFamily, (family) => {
      ui.fontStatus.textContent = '';
      applyFont(family, state.fontWeight, state.italic);
    });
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
    const fileInput = Object.assign(el('input', 'ks-file-input'), { type: 'file', accept: '.otf,.ttf,.woff,.woff2,font/*' });
    const upBtn = el('button', null, 'Upload font'); upBtn.type = 'button';
    upBtn.addEventListener('click', () => fileInput.click());
    ui.fontStatus = el('span', 'ks-upload-name', '');
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      try {
        const name = `${CUSTOM_FONT} ${++uid}`;
        const face = new FontFace(name, await file.arrayBuffer());
        await face.load();
        document.fonts.add(face);
        customFontName = name; uploadedName = file.name.replace(/\.[^.]+$/, '');
        ui.fontStatus.textContent = '';
        state = { ...state, fontFamily: customFontName, fontWeight: 400, italic: false };
        updateFontOptions();
        set({});
      } catch (e) {
        ui.fontStatus.textContent = 'That file could not be read as a font.';
        console.error('Font upload failed', e);
      }
      fileInput.value = '';
    });
    upRow.append(upBtn, ui.fontStatus);
    const credit = el('div', 'ks-meta', 'Google Fonts are free under the SIL Open Font License.');
    fontField.append(wRow, italicBtn, fileInput, upRow, credit);
    parent.appendChild(fontField);
    updateFontOptions();
  }

  function buildControl(parent, c) {
    const fmt = c.fmt ? (v) => c.fmt(v, state, current || {}) : undefined;
    if (c.type === 'textarea' || c.type === 'input') textField(parent, c.key, c.label, c.type === 'textarea');
    else if (c.type === 'slider') slider(parent, c.key, c.label, c.min, c.max, c.step, fmt);
    else if (c.type === 'select') select(parent, c.label, c.options, () => state[c.key], (v) => set({ [c.key]: v }));
    else if (c.type === 'font') fontControl(parent);
    else if (c.type === 'button') {
      const b = el('button', 'ks-block-button', c.label); b.type = 'button';
      b.addEventListener('click', () => set(c.patch(state)));
      parent.appendChild(b);
    } else console.warn(`Unknown control type "${c.type}" in template "${tpl.id}"`);
  }

  // ---------- sections ----------
  const header = panel.querySelector('.ks-header');
  function buildPanel() {
    listeners = [];
    panel.replaceChildren(header);

    const pick = section('Template', { open: true, detail: () => tpl.name });
    ui.templateSelect = select(pick, 'Template', TEMPLATES.map((t) => [t.name, t.id]), () => tpl.id, switchTemplate);
    const note = el('p', 'ks-template-note');
    pick.appendChild(note);
    listeners.push(() => { note.textContent = tpl.description; });

    tpl.panel.forEach((spec) => {
      const inner = section(spec.title, {
        open: !!spec.open,
        reset: spec.reset,
        detail: spec.detail ? () => (current ? spec.detail(current, state) : '') : undefined,
      });
      spec.controls.forEach((c) => buildControl(inner, c));
    });

    const canvasSec = section('Canvas', { detail: () => `${state.width} × ${state.height}` });
    select(canvasSec, 'Format', FORMATS.map(([t, w, h]) => [t, `${w}x${h}`]), () => `${state.width}x${state.height}`, (v) => {
      const [w, h] = v.split('x').map(Number); set({ width: w, height: h });
    });
    color(canvasSec, 'background', 'Background');
    color(canvasSec, 'color', 'Text');
    const swap = el('button', 'ks-block-button', 'Swap colours'); swap.type = 'button';
    swap.addEventListener('click', () => set({ background: state.color, color: state.background }));
    canvasSec.appendChild(swap);
    mediaControl(canvasSec);

    buildExport();
  }

  function mediaControl(parent) {
    const f = el('div', 'ks-field'); f.style.marginTop = '16px';
    const l = el('div', 'ks-field-label', 'Background image or video');
    const row = el('div', 'ks-upload-row');
    const input = Object.assign(el('input', 'ks-file-input'), { type: 'file', accept: 'image/*,video/*' });
    const up = el('button', null, 'Upload'); up.type = 'button';
    up.addEventListener('click', () => input.click());
    const name = el('span', 'ks-upload-name', '');
    const remove = el('button', 'ks-link-button', 'Remove'); remove.type = 'button';
    remove.addEventListener('click', () => { clearMedia(); rebuild(); });
    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      ui.mediaMessage = 'Loading…'; refresh();
      try {
        await loadMedia(file);
        ui.mediaMessage = '';
      } catch (e) {
        console.error('Background upload failed', e);
        ui.mediaMessage = /browser|image or video/.test(e.message || '') ? e.message : 'That file could not be read.';
      }
      refresh();
    });
    row.append(up, name, remove);
    f.append(l, input, row);
    parent.appendChild(f);
    const fit = select(parent, 'Background fit', [['Fill the frame (crop)', 'cover'], ['Fit inside the frame', 'contain']], () => media.fit, (v) => { media.fit = v; draw(); });
    const note = el('div', 'ks-meta', 'Your file stays in this browser and is not saved between visits. A video plays muted and loops with the animation.');
    parent.appendChild(note);
    listeners.push(() => {
      name.textContent = ui.mediaMessage || media.name;
      remove.hidden = !media.el;
      fit.disabled = !media.el;
    });
  }

  let switching = 0;
  async function switchTemplate(id) {
    if (id === tpl.id || recording) return;
    const req = ++switching;
    const next = byId(id);
    let nextState = states[next.id] || withDefaults(next);
    nextState = { ...nextState, ...fitFont(nextState.fontFamily, nextState.fontWeight, nextState.italic) };
    await loadFont(nextState.fontFamily, nextState.fontWeight, nextState.italic, next.altStyle).catch((e) => console.error('Font load failed', e));
    if (req !== switching || recording) return;
    states[tpl.id] = state;
    tpl = next;
    state = nextState;
    time = 0;
    current = null;
    save();
    buildPanel();
    rebuild();
  }

  // ---------- export ----------
  let fps = 30;
  function buildExport() {
    const exp = section('Export');
    select(exp, 'Frame rate', [['30 fps', '30'], ['60 fps', '60']], () => String(fps), (v) => { fps = Number(v); });
    const buttons = el('div', 'ks-export-buttons');
    const videoBtn = el('button', null, 'Record video'); videoBtn.type = 'button';
    const pngBtn = el('button', null, 'Save PNG'); pngBtn.type = 'button';
    buttons.append(videoBtn, pngBtn); exp.appendChild(buttons);
    const out = el('div'); exp.appendChild(out);
    const status = el('div', 'ks-status', 'MP4 is encoded frame by frame. Browsers without an H.264 encoder record WebM in real time instead.');
    status.setAttribute('role', 'status');
    exp.appendChild(status);
    ui.exp = { videoBtn, pngBtn, out, status };

    // A brief an AI coding agent can follow to rebuild this animation with these settings.
    const ai = el('div', 'ks-field'); ai.style.marginTop = '16px';
    const aiLabel = el('div', 'ks-field-label', 'Rebuild it in code');
    const aiBtn = el('button', 'ks-block-button', 'Copy prompt for your AI agent'); aiBtn.type = 'button';
    const aiStatus = el('div', 'ks-meta', 'A detailed brief with your text, type, timing and the motion formulas. Paste it into your AI coding agent to reproduce the animation.');
    aiStatus.setAttribute('role', 'status');
    const aiText = Object.assign(el('textarea', 'ks-textarea'), { readOnly: true, hidden: true, spellcheck: false });
    aiText.setAttribute('aria-label', 'Prompt for your AI agent');
    aiBtn.addEventListener('click', async () => {
      const text = agentPrompt();
      aiText.value = text;
      const copied = `Copied (${text.length.toLocaleString()} characters). Paste it into your AI agent.`;
      try {
        await navigator.clipboard.writeText(text);
        aiText.hidden = true;
        aiStatus.textContent = copied;
        return;
      } catch (e) { /* no clipboard permission here: try the selection, then let the visitor copy */ }
      aiText.hidden = false;
      aiText.focus(); aiText.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      aiStatus.textContent = ok ? copied : 'Copying was blocked; the prompt is selected below. Copy it with Cmd+C or Ctrl+C.';
    });
    ai.append(aiLabel, aiBtn, aiStatus, aiText);
    exp.appendChild(ai);
    pngBtn.addEventListener('click', () => {
      canvas.toBlob((b) => { if (b) offerDownload(b, `${fileBase()}-${stamp()}.png`); else status.textContent = 'PNG export failed.'; }, 'image/png');
    });
    videoBtn.addEventListener('click', async () => {
      try {
        if (await encodeMp4()) return;
      } catch (e) {
        console.error('MP4 encoding failed; recording in real time instead', e);
      }
      await recordRealtime();
    });
  }

  function agentPrompt() {
    const p = current;
    const o = p.o || state;
    const info = fontInfo(state.fontFamily);
    const font = isCustom(state.fontFamily)
      ? `a font the user uploaded ("${uploadedName}"); ask them for the file`
      : state.fontFamily === 'Octagrid CR'
        ? 'Octagrid CR (keep-scrolling.com\'s own typeface, not freely available); ask the user for the files or pick a similar geometric sans'
        : `${state.fontFamily}${info ? ', from Google Fonts (SIL Open Font License)' : ''}`;
    const settings = Object.fromEntries(Object.entries(state).filter(([k]) => k !== 'groups'));
    return [
      '# Recreate this kinetic type animation',
      `Build a self-contained web page (HTML, CSS and plain JavaScript, no build step) that plays the animation below in a ${state.width} × ${state.height} px frame, scaled to fit the window, and loops it. It was made with the "${tpl.name}" template of Kinetic Type Animation (https://keep-scrolling.com/playground/kinetic-type).`,
      '',
      '## Requirements',
      '- Drive everything from one function renderAt(t) that draws the frame for time t in seconds, so playback, scrubbing and frame-by-frame video export give identical frames. No wall-clock timers or CSS transitions for the motion.',
      `- Loop length: ${p.duration.toFixed(3)} s.`,
      '- Load the font before drawing the first frame.',
      '- Optional: export an MP4 by stepping renderAt through every frame at 30 or 60 fps (WebCodecs plus an MP4 muxer).',
      '',
      '## Look',
      `- Frame ${state.width} × ${state.height} px, background ${state.background}, text ${state.color}.`,
      `- Font: ${font}; weight ${state.fontWeight}, ${state.italic ? 'italic' : 'roman'}; letter spacing ${(state.tracking || 0)} em.`,
      media.el
        ? `- Behind the text, over the background colour: the user's ${media.kind} "${media.name}" (ask them for it), centred and scaled to ${media.fit === 'cover' ? 'cover the frame, cropping the overflow' : 'fit inside the frame'}.${media.kind === 'video' ? ' The video is muted and loops; its time is t modulo its duration.' : ''}`
        : '- No background image or video.',
      '',
      '## Text',
      '```',
      state.text,
      '```',
      '',
      tpl.prompt ? tpl.prompt(o, p) : '',
      '',
      '## All settings (JSON, sizes relative to the frame width where noted in the tool)',
      '```json',
      JSON.stringify(settings, null, 2),
      '```',
    ].join('\n');
  }

  const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const fileBase = () => `kinetic-type-${tpl.id}`;
  function offerDownload(blob, name) {
    ui.exp.out.replaceChildren();
    const a = el('a', 'ks-download', `Download ${name}`);
    a.href = URL.createObjectURL(blob); a.download = name;
    ui.exp.out.appendChild(a);
    a.click();
  }

  function pickMime() {
    const types = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
    return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }

  const setBusy = (busy) => {
    recording = busy;
    ui.exp.videoBtn.disabled = busy; ui.exp.pngBtn.disabled = busy;
    if (ui.templateSelect) ui.templateSelect.disabled = busy;
    if (busy) playing = false;
  };
  const summary = (blob, ext, w, h) => `Saved ${(blob.size / 1048576).toFixed(1)} MB ${ext.toUpperCase()} · ${w} × ${h} · ${fps} fps · ${current.duration.toFixed(2)} s`;

  // WebCodecs H.264 + mp4-muxer: every frame encoded exactly, faster than real time.
  // Returns false when this browser cannot encode H.264 this way.
  async function encodeMp4() {
    if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof Mp4Muxer === 'undefined') return false;
    const { status } = ui.exp;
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
    // Frames 0 … total-1: a seamless loop's last frame would repeat its first.
    const total = Math.max(1, Math.round(current.duration * fps));
    setBusy(true);
    try {
      for (let i = 0; i < total && !failure; i++) {
        time = Math.min(i / fps, current.duration);
        await seekVideo(time);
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
    } finally { setBusy(false); syncVideo(); }
    const blob = new Blob([target.buffer], { type: 'video/mp4' });
    status.textContent = summary(blob, 'mp4', w, h);
    offerDownload(blob, `${fileBase()}-${w}x${h}-${stamp()}.mp4`);
    return true;
  }

  // MediaRecorder fallback: records in real time; MP4 in Safari, WebM elsewhere.
  async function recordRealtime() {
    const { status } = ui.exp;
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
    if (media.kind === 'video') { media.el.currentTime = 0; media.el.play().catch(() => {}); }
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
    syncVideo();
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    status.textContent = summary(blob, ext, state.width, state.height);
    offerDownload(blob, `${fileBase()}-${state.width}x${state.height}-${stamp()}.${ext}`);
  }

  // ---------- boot ----------
  const fontsReady = Promise.all([
    document.fonts.load('100px "Octagrid CR"'),
    document.fonts.load('12px Octagrid'),
    (() => {
      state = { ...state, ...fitFont(state.fontFamily, state.fontWeight, state.italic) };
      return loadFont(state.fontFamily, state.fontWeight, state.italic).catch((e) => {
        console.error('Font load failed', e);
        state = { ...state, fontFamily: tpl.DEFAULTS.fontFamily, fontWeight: tpl.DEFAULTS.fontWeight, italic: tpl.DEFAULTS.italic };
        return loadFont(state.fontFamily, state.fontWeight, state.italic).catch(() => {});
      });
    })(),
  ]).catch(() => {}).then(() => document.fonts.ready);

  if (!isRender) buildPanel();
  const ready = fontsReady.then(() => {
    save(); // rewrite storage in the current, changes-only form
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
    get TEMPLATE() { return tpl.id; },
  };
})();
