/* AI Video Edit Dashboard — a storyboard for an edit you make with an AI agent.
 *
 * The project is plain JSON (see FIELD_GUIDE): the agent writes a cut, the
 * visitor plays it, changes shots and framing, leaves notes, and exports the
 * file back. Footage stays in the browser as blob: URLs, matched to the
 * project's clips by file name; the project is saved in localStorage.
 */
(function () {
  'use strict';
  const STORE = 'ks-ai-video-edit-dashboard-v1';
  const GAP = 12; // px between stacked panels, at the output size
  const FORMATS = [
    ['Portrait 4:5 — 1080 × 1350', 1080, 1350],
    ['Vertical 9:16 — 1080 × 1920', 1080, 1920],
    ['Square — 1080 × 1080', 1080, 1080],
    ['Portrait 3:4 — 1080 × 1440', 1080, 1440],
    ['Landscape 16:9 — 1920 × 1080', 1920, 1080],
  ];
  const FIELD_GUIDE = {
    about: 'An AI Video Edit Dashboard project: a video edit as a list of shots, made to pass between a person and an AI agent. Open it at https://keep-scrolling.com/playground/ai-video-edit-dashboard. Keep every field you do not change; add new clips to "clips" before using them in a shot.',
    format: 'Output size in pixels.',
    targetSeconds: 'The length the cut should add up to.',
    clips: 'Footage by id. file: the file name the person adds (matched by name). width, height: the size of the source in pixels; every position below is in these pixels. duration: seconds (0 for images). image: true for a still image.',
    shots: 'In order. duration: seconds on screen. panels: 1 fills the frame; 2 or 3 are stacked top to bottom with 12 px gaps, each as wide as the frame. note: what the person wants changed in this shot. start (export only): where the shot begins in the cut, for reference.',
    panel: 'clip: a clips id. in: seconds into the clip where the shot starts. speed: playback rate. freeze: hold the frame at "in". rotate: turn the source 90° clockwise before framing (width and height swap). center: [x, y] of the middle of what shows, in source pixels after rotation. zoom: output pixels per source pixel; anything less than what fills the panel is raised to fill it. pushIn: [from, to] scale over the shot, a slow push in.',
    notes: 'cut: notes on the whole edit. reference: what to match from reference videos. wanted: footage that still has to be captured.',
  };

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const r2 = (v) => Math.round(v * 100) / 100;

  let S = null; // the project
  let ORIGINAL = null; // as last opened, for Revert
  const MEDIA = {}; // clip id -> { url, strip, frames, kind } for footage this visit has
  let sel = 0, tab = 0;
  let undoS = [], redoS = [];

  // ---------- project shape ----------
  function blank() {
    return { tool: 'AI Video Edit Dashboard', version: 1, title: 'Untitled cut', format: { width: 1080, height: 1350 }, targetSeconds: 30, clips: {}, shots: [], notes: { cut: '', reference: '', wanted: '' } };
  }
  function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }
  // Accepts this tool's files, and the storyboard's older field names (ss, z, rot, kb, still, dur, cx/cy).
  function normalize(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.shots)) throw new Error('This is not a AI Video Edit Dashboard file: it has no "shots" list.');
    const p = blank();
    p.title = String(raw.title || p.title).slice(0, 200);
    const fw = num(raw.format?.width, 1080), fh = num(raw.format?.height, 1350);
    p.format = { width: Math.max(16, Math.round(fw)), height: Math.max(16, Math.round(fh)) };
    p.targetSeconds = Math.max(0, num(raw.targetSeconds ?? raw.target, 30));
    for (const [id, c] of Object.entries(raw.clips || {})) {
      if (!c || typeof c !== 'object') continue;
      p.clips[id] = {
        label: String(c.label || id),
        file: String(c.file || '').split('/').pop() || id,
        width: Math.max(1, num(c.width ?? c.w, p.format.width)),
        height: Math.max(1, num(c.height ?? c.h, p.format.height)),
        duration: Math.max(0, num(c.duration ?? c.dur, 0)),
        ...(c.image ? { image: true } : {}),
        ...(c.sample ? { sample: true } : {}),
      };
    }
    const ids = new Set();
    p.shots = raw.shots.map((s, i) => {
      let id = String(s.id || `s${i + 1}`); while (ids.has(id)) id += '_'; ids.add(id);
      const panels = (Array.isArray(s.panels) && s.panels.length ? s.panels : [{}]).slice(0, 3).map((q) => {
        const clip = String(q.clip || Object.keys(p.clips)[0] || '');
        if (clip && !p.clips[clip]) p.clips[clip] = { label: clip, file: clip, width: p.format.width, height: p.format.height, duration: 0 };
        const c = p.clips[clip] || { width: p.format.width, height: p.format.height };
        const rotate = !!(q.rotate ?? q.rot);
        const [sw, sh] = rotate ? [c.height, c.width] : [c.width, c.height];
        const center = Array.isArray(q.center) ? q.center : [q.cx, q.cy];
        const kb = q.pushIn ?? q.kb;
        return {
          clip,
          in: Math.max(0, num(q.in ?? q.ss, 0)),
          speed: Math.max(0.05, num(q.speed, 1)),
          rotate,
          freeze: !!(q.freeze ?? (q.still != null)),
          center: [num(center[0], sw / 2), num(center[1], sh / 2)],
          zoom: Math.max(0, num(q.zoom ?? q.z, 0)),
          ...(Array.isArray(kb) && kb.length === 2 ? { pushIn: [num(kb[0], 1), num(kb[1], 1)] } : {}),
        };
      });
      return { id, duration: Math.max(0.1, num(s.duration ?? s.dur, 2)), note: String(s.note || ''), panels };
    });
    const n = raw.notes || {};
    p.notes = { cut: String(n.cut ?? n.gnotes ?? ''), reference: String(n.reference ?? n.rnotes ?? ''), wanted: String(n.wanted ?? n.wnotes ?? '') };
    return p;
  }
  function exportable() {
    let t = 0;
    const shots = S.shots.map((s) => { const o = { id: s.id, start: r2(t), ...clone(s) }; t += s.duration; return o; });
    const clips = {};
    for (const [id, c] of Object.entries(S.clips)) { const { sample, ...rest } = c; clips[id] = sample ? c : rest; }
    return { tool: 'AI Video Edit Dashboard', version: 1, title: S.title, format: S.format, targetSeconds: S.targetSeconds, totalSeconds: r2(total()), exportedAt: new Date().toISOString(), fieldGuide: FIELD_GUIDE, clips, shots, notes: S.notes };
  }

  // ---------- geometry (output pixels) ----------
  const W = () => S.format.width, H = () => S.format.height;
  const boxH = (k) => { if (k === 1) return H(); const b = Math.floor((H() - GAP * (k - 1)) / k); return b - (b % 2); };
  const boxY = (k, j) => j * (boxH(k) + GAP) + Math.floor((H() - (k * boxH(k) + (k - 1) * GAP)) / 2);
  const meta = (p) => S.clips[p.clip] || { width: W(), height: H(), duration: 0, label: p.clip || 'No footage' };
  const post = (p) => { const c = meta(p); return p.rotate ? [c.height, c.width] : [c.width, c.height]; };
  const zmin = (p, bh) => { const [sw, sh] = post(p); return Math.max(W() / sw, bh / sh); };
  function win(p, bh) {
    const [sw, sh] = post(p); const z = Math.max(p.zoom, zmin(p, bh));
    const cw = W() / z, ch = bh / z;
    const x0 = Math.max(0, Math.min(sw - cw, p.center[0] - cw / 2)), y0 = Math.max(0, Math.min(sh - ch, p.center[1] - ch / 2));
    return { z, cw, ch, x0, y0, sw, sh };
  }
  function clampPanel(p, bh) { const w = win(p, bh); p.zoom = +w.z.toFixed(4); p.center = [+(w.x0 + w.cw / 2).toFixed(1), +(w.y0 + w.ch / 2).toFixed(1)]; }
  function placeSrc(el, p, bh) {
    const c = meta(p); const w = win(p, bh);
    el.style.width = c.width * w.z + 'px'; el.style.height = c.height * w.z + 'px';
    const tx = -w.x0 * w.z, ty = -w.y0 * w.z;
    el.style.transform = p.rotate ? `translate(${tx + c.height * w.z}px,${ty}px) rotate(90deg)` : `translate(${tx}px,${ty}px)`;
  }
  const shotStart = (i) => S.shots.slice(0, i).reduce((a, s) => a + s.duration, 0);
  const total = () => S.shots.reduce((a, s) => a + s.duration, 0);
  const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
  const kindOf = (s) => {
    if (s.panels.length > 1) return `${s.panels.length}-up split`;
    const p = s.panels[0];
    return meta(p).image ? 'Still image' : p.freeze ? 'Freeze frame' : p.rotate ? 'Rotated' : p.zoom > zmin(p, H()) * 1.15 ? 'Close-up' : 'Full frame';
  };

  // A filmstrip frame (or the image) as a background, for thumbnails and the framing map.
  function paintFrame(el, p, t) {
    const m = MEDIA[p.clip];
    if (!m) { el.classList.add('missing'); return; }
    if (m.kind === 'image') { el.style.background = `url("${m.url}") 0 0 / 100% 100%`; return; }
    if (!m.strip) { el.style.background = '#e9e9e9'; return; }
    const idx = Math.max(0, Math.min(m.frames - 1, Math.round(t * m.fps)));
    el.style.backgroundImage = `url("${m.strip}")`;
    el.style.backgroundSize = `${m.frames * 100}% 100%`;
    el.style.backgroundPosition = `${m.frames > 1 ? (idx / (m.frames - 1)) * 100 : 0}% 0`;
  }
  function missingEl(p) {
    const d = document.createElement('div'); d.className = 'missing-label';
    d.textContent = p.clip ? `Add ${meta(p).file || p.clip}` : 'No footage';
    d.style.fontSize = Math.round(Math.min(W(), H()) / 16) + 'px';
    return d;
  }

  // ---------- state, undo, save ----------
  function commit(fn, coalesce) {
    const before = JSON.stringify(S);
    fn();
    if (!coalesce || !undoS.length || undoS[undoS.length - 1].key !== coalesce) undoS.push({ s: before, key: coalesce, sel });
    if (undoS.length > 200) undoS.shift();
    redoS = []; changed();
  }
  function changed(skipLayer) { renderAll(skipLayer); scheduleSave(); }
  function undo() { const u = undoS.pop(); if (!u) return; redoS.push({ s: JSON.stringify(S), sel }); S = JSON.parse(u.s); sel = Math.min(u.sel, S.shots.length - 1); changed(); }
  function redo() { const r = redoS.pop(); if (!r) return; undoS.push({ s: JSON.stringify(S), sel }); S = JSON.parse(r.s); sel = Math.min(r.sel, S.shots.length - 1); changed(); }
  const setStatus = (t) => { $('status').textContent = t; };
  let saveT = 0;
  function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(save, 500); }
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify({ project: S, original: ORIGINAL })); setStatus(`Saved in this browser ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`); }
    catch (e) { setStatus('Not saved: this browser blocks storage here. Export to keep your changes.'); }
  }

  // ---------- footage ----------
  const SAMPLE = 'sample/';
  function attachSamples() {
    for (const [id, c] of Object.entries(S.clips)) {
      if (!c.sample || MEDIA[id]) continue;
      if (c.image) MEDIA[id] = { kind: 'image', url: SAMPLE + 'clips/' + c.file };
      else {
        const m = MEDIA[id] = { kind: 'video', url: SAMPLE + 'clips/' + c.file, strip: null, frames: 1, fps: 2 };
        const img = new Image();
        img.onload = () => { m.frames = Math.max(1, Math.round(img.naturalWidth / (img.naturalHeight * (c.width / c.height)))); m.strip = img.src; refreshPictures(); };
        img.src = SAMPLE + 'strips/' + c.file.replace(/\.[^.]+$/, '.jpg');
      }
    }
  }
  const idFrom = (name) => name.replace(/\.[^.]+$/, '').trim().replace(/[^\w-]+/g, '_').slice(0, 60) || 'clip';
  const kindOfFile = (f) => (/^video\//.test(f.type) || /\.(mp4|mov|m4v|webm)$/i.test(f.name) ? 'video' : /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|avif)$/i.test(f.name) ? 'image' : null);
  async function addFiles(files) {
    const list = [...files].filter(kindOfFile);
    if (!list.length) { setStatus('Those files are not videos or images.'); return; }
    setStatus(`Reading ${list.length} file${list.length > 1 ? 's' : ''}…`);
    const before = JSON.stringify(S);
    let linked = 0, added = 0, failed = 0;
    for (const f of list) {
      const kind = kindOfFile(f);
      const url = URL.createObjectURL(f);
      let info;
      try { info = await probe(url, kind); } catch (e) { URL.revokeObjectURL(url); failed++; continue; }
      // The project's clip with this file name, else one with this id, else a new clip.
      let id = Object.keys(S.clips).find((k) => S.clips[k].file === f.name) || Object.keys(S.clips).find((k) => k === idFrom(f.name) && !S.clips[k].sample);
      if (id) linked++; else { id = idFrom(f.name); let n = 2; while (S.clips[id]) id = `${idFrom(f.name)}_${n++}`; added++; }
      const old = S.clips[id];
      if (MEDIA[id]?.url?.startsWith('blob:')) URL.revokeObjectURL(MEDIA[id].url);
      S.clips[id] = { label: old?.label && old.label !== old.file ? old.label : f.name.replace(/\.[^.]+$/, ''), file: f.name, width: info.width, height: info.height, duration: info.duration, ...(kind === 'image' ? { image: true } : {}) };
      // A clip the agent sized differently keeps the agent's frame: rescale its panels to the real size.
      if (old && (old.width !== info.width || old.height !== info.height)) rescalePanels(id, old, S.clips[id]);
      MEDIA[id] = { kind, url, file: f.name, strip: null, frames: 1, fps: 2 };
      if (kind === 'video') makeStrip(id, url, info).catch(() => {});
    }
    if (!S.shots.length && Object.keys(S.clips).length) {
      // A new project: one shot per new clip, so there is something to play.
      for (const id of Object.keys(S.clips)) S.shots.push(newShot(id));
    }
    undoS.push({ s: before, sel }); redoS = [];
    changed();
    setStatus([linked && `${linked} linked to the project`, added && `${added} added`, failed && `${failed} this browser cannot read`].filter(Boolean).join(' · '));
  }
  function rescalePanels(id, a, b) {
    for (const s of S.shots) for (const p of s.panels) {
      if (p.clip !== id) continue;
      const k = p.rotate ? b.height / a.height : b.width / a.width;
      p.center = [p.center[0] * k, p.center[1] * k]; p.zoom = p.zoom / k;
    }
  }
  function probe(url, kind) {
    return new Promise((resolve, reject) => {
      if (kind === 'image') { const i = new Image(); i.onload = () => resolve({ width: i.naturalWidth, height: i.naturalHeight, duration: 0 }); i.onerror = reject; i.src = url; return; }
      const v = document.createElement('video'); v.muted = true; v.preload = 'metadata';
      v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight, duration: r2(v.duration || 0) });
      v.onerror = reject; v.src = url;
    });
  }
  // Frames every half second (at most 60) side by side: thumbnails and the framing map read them.
  async function makeStrip(id, url, info) {
    const frames = Math.max(1, Math.min(60, Math.ceil(info.duration * 2)));
    const fps = frames / Math.max(0.01, info.duration);
    const th = info.width > info.height ? 160 : 200, tw = Math.round((th * info.width) / info.height);
    const c = document.createElement('canvas'); c.width = tw * frames; c.height = th;
    const g = c.getContext('2d');
    const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = url;
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = j; });
    for (let i = 0; i < frames; i++) {
      await new Promise((r) => { const t = setTimeout(r, 2000); v.onseeked = () => { clearTimeout(t); r(); }; v.currentTime = Math.min(info.duration - 0.05, i / fps); });
      g.drawImage(v, i * tw, 0, tw, th);
    }
    v.removeAttribute('src'); v.load();
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.7));
    if (!MEDIA[id] || MEDIA[id].url !== url) return;
    Object.assign(MEDIA[id], { strip: URL.createObjectURL(blob), frames, fps });
    refreshPictures();
  }
  let picT = 0;
  function refreshPictures() { clearTimeout(picT); picT = setTimeout(() => { renderCards(); renderLibrary(); if (S.shots[sel]) drawMap(S.shots[sel].panels[tab], boxH(S.shots[sel].panels.length)); }, 50); }
  function newShot(id) {
    const c = S.clips[id];
    const p = { clip: id, in: 0, speed: 1, rotate: false, freeze: false, center: [c ? c.width / 2 : W() / 2, c ? c.height / 2 : H() / 2], zoom: 0 };
    const s = { id: newId(), duration: c && !c.image && c.duration ? Math.min(3, r2(c.duration)) : 2, note: '', panels: [p] };
    clampPanel(p, H());
    return s;
  }

  // ---------- preview ----------
  const unit = $('unit'), stage = $('stage');
  function sizeUnit(u, host) {
    u.style.width = W() + 'px'; u.style.height = H() + 'px';
    u.style.transform = `scale(${host.clientWidth / W()})`;
  }
  new ResizeObserver(() => { stage.style.aspectRatio = `${W()} / ${H()}`; sizeUnit(unit, stage); }).observe(stage);
  let playing = false, cur = 0, t0 = 0, raf = 0, loop = false, curLayer = null, nextLayer = null, nextFor = -1;

  function buildLayer(i) {
    const s = S.shots[i], k = s.panels.length, bh = boxH(k);
    const L = document.createElement('div'); L.className = 'layer'; const vids = [], kbs = [];
    s.panels.forEach((p, j) => {
      const b = document.createElement('div'); b.className = 'box'; b.style.top = boxY(k, j) + 'px'; b.style.height = bh + 'px'; b.style.width = W() + 'px';
      const kb = document.createElement('div'); kb.className = 'kb'; b.appendChild(kb);
      const m = MEDIA[p.clip]; const c = meta(p); let el;
      if (m && m.kind === 'image') { el = document.createElement('img'); el.src = m.url; el.alt = ''; }
      else if (m) {
        el = document.createElement('video'); el.muted = true; el.playsInline = true; el.preload = 'auto'; el.src = m.url;
        el.addEventListener('loadedmetadata', () => { try { el.currentTime = Math.min(p.in, Math.max(0, (el.duration || c.duration) - 0.05)); } catch (e) { /* not seekable yet */ } }, { once: true });
        vids.push({ v: el, p });
      } else { el = document.createElement('div'); el.classList.add('missing'); el.appendChild(missingEl(p)); }
      el.classList.add('src'); placeSrc(el, p, bh);
      if (!m) { el.style.transform = 'none'; el.style.width = W() + 'px'; el.style.height = bh + 'px'; }
      kb.appendChild(el); L.appendChild(b); kbs.push({ kb, p });
    });
    unit.appendChild(L);
    return { i, el: L, vids, kbs };
  }
  function dropLayer(l) { if (!l) return; l.vids.forEach(({ v }) => { v.pause(); v.removeAttribute('src'); v.load(); }); l.el.remove(); }
  function showShot(i) {
    dropLayer(curLayer); dropLayer(nextLayer); nextLayer = null; nextFor = -1; curLayer = null;
    sizeUnit(unit, stage); stage.style.aspectRatio = `${W()} / ${H()}`;
    if (!S.shots[i]) { tick(true); return; }
    curLayer = buildLayer(i); curLayer.el.classList.add('show'); applyKb(curLayer, 0); cur = i; tick(true);
  }
  function applyKb(l, el) {
    const s = S.shots[l.i]; if (!s) return;
    l.kbs.forEach(({ kb, p }) => { kb.style.transform = p.pushIn ? `scale(${p.pushIn[0] + (p.pushIn[1] - p.pushIn[0]) * Math.min(1, el / s.duration)})` : ''; });
  }
  function startLayer(l) { l.el.classList.add('show'); l.vids.forEach(({ v, p }) => { v.playbackRate = Math.min(16, Math.max(0.0625, p.speed)); if (!p.freeze) v.play().catch(() => {}); }); }
  function play() {
    if (playing) return pause();
    if (!S.shots.length) return;
    playing = true; $('play').textContent = 'Pause'; $('play').classList.add('on');
    if (!curLayer || curLayer.i !== sel) showShot(sel);
    cur = sel; t0 = performance.now(); startLayer(curLayer); raf = requestAnimationFrame(loopFn);
  }
  function pause() { playing = false; cancelAnimationFrame(raf); $('play').textContent = 'Play'; $('play').classList.remove('on'); curLayer?.vids.forEach(({ v }) => v.pause()); }
  function loopFn(now) {
    const s = S.shots[cur]; const el = (now - t0) / 1000;
    applyKb(curLayer, el);
    const nxt = loop ? cur : (cur + 1) % S.shots.length;
    if (nextFor !== nxt && el > 0.05) { dropLayer(nextLayer); nextLayer = buildLayer(nxt); nextFor = nxt; }
    if (el >= s.duration) {
      if (!loop && cur === S.shots.length - 1) { pause(); sel = 0; showShot(0); renderSel(); return; }
      const old = curLayer; curLayer = nextLayer; nextLayer = null; nextFor = -1; cur = nxt; t0 = now;
      startLayer(curLayer); dropLayer(old); if (sel !== cur) { sel = cur; renderSel(); }
    }
    tick(); raf = requestAnimationFrame(loopFn);
  }
  function tick(paused) {
    if (!S.shots.length) { $('tc').textContent = fmt(0); $('ph').style.left = '0'; $('shotlbl').textContent = 'No shots'; return; }
    const el = paused || !playing ? 0 : Math.min(S.shots[cur].duration, (performance.now() - t0) / 1000);
    const t = shotStart(cur) + el; $('tc').textContent = fmt(t);
    $('ph').style.left = (t / Math.max(0.001, total())) * 100 + '%'; $('shotlbl').textContent = `Shot ${cur + 1} of ${S.shots.length}`;
  }

  // ---------- rendering ----------
  function thumb(s) {
    const k = s.panels.length, bh = boxH(k);
    const u = document.createElement('div'); u.className = 'unit';
    s.panels.forEach((p, j) => {
      const b = document.createElement('div'); b.className = 'box'; b.style.top = boxY(k, j) + 'px'; b.style.height = bh + 'px'; b.style.width = W() + 'px';
      const el = document.createElement('div'); el.className = 'src';
      paintFrame(el, p, p.freeze ? p.in : p.in + (s.duration * p.speed) / 2);
      if (MEDIA[p.clip]) placeSrc(el, p, bh); else { el.style.width = W() + 'px'; el.style.height = bh + 'px'; el.appendChild(missingEl(p)); }
      b.appendChild(el); u.appendChild(b);
    });
    return u;
  }
  function renderAll(skipLayer) {
    sel = Math.max(0, Math.min(sel, S.shots.length - 1));
    const T = total();
    $('tot').innerHTML = `<b class="${S.targetSeconds && Math.abs(T - S.targetSeconds) > 0.05 ? 'over' : ''}">${T.toFixed(1)} s</b>${S.targetSeconds ? ` of ${S.targetSeconds} s` : ''} · ${S.shots.length} shot${S.shots.length === 1 ? '' : 's'} · ${W()} × ${H()}`;
    $('tdur').textContent = fmt(T);
    $('tl').innerHTML = S.shots.map((s, i) => `<div style="flex:${s.duration}" class="${i === sel ? 'sel' : ''}${s.note ? ' noted' : ''}" title="Shot ${i + 1}${s.note ? ': ' + esc(s.note.slice(0, 80)) : ''}"></div>`).join('');
    if (document.activeElement !== $('title')) $('title').value = S.title;
    $('format').value = `${W()}x${H()}`;
    if (!$('format').value) { addFormatOption(); $('format').value = `${W()}x${H()}`; }
    if (document.activeElement !== $('target')) $('target').value = S.targetSeconds;
    renderCards(); renderInsp(); renderLibrary();
    if (!skipLayer && !playing) showShot(sel);
    $('undo').disabled = !undoS.length; $('redo').disabled = !redoS.length;
    for (const k of ['cut', 'reference', 'wanted']) if (document.activeElement !== $('n-' + k)) $('n-' + k).value = S.notes[k] || '';
  }
  function renderSel() {
    [...$('tl').children].forEach((d, i) => d.classList.toggle('sel', i === sel));
    [...$('cards').querySelectorAll('.card')].forEach((c, i) => c.classList.toggle('sel', i === sel));
    renderInsp(); if (!playing) showShot(sel); else tick();
  }
  function select(i) { if (!S.shots.length) return; sel = (i + S.shots.length) % S.shots.length; tab = 0; if (playing) pause(); renderSel(); }

  function renderCards() {
    const host = $('cards'); host.innerHTML = '';
    S.shots.forEach((s, i) => {
      const c = document.createElement('div'); c.className = 'card' + (i === sel ? ' sel' : ''); c.draggable = true; c.tabIndex = 0; c.dataset.i = i;
      c.setAttribute('role', 'button'); c.setAttribute('aria-label', `Shot ${i + 1}, ${kindOf(s)}, ${s.duration} seconds${s.note ? ', has a note' : ''}`);
      const th = document.createElement('div'); th.className = 'th'; th.style.aspectRatio = `${W()} / ${H()}`;
      const u = thumb(s); th.appendChild(u); c.appendChild(th);
      const m = document.createElement('div'); m.className = 'meta';
      m.innerHTML = `<span class="n">${i + 1}${s.note ? ' <span class="dot" aria-hidden="true">●</span>' : ''}</span><span>${s.duration.toFixed(1)} s</span>`;
      const k = document.createElement('div'); k.textContent = `${kindOf(s)} · ${fmt(shotStart(i))}`; k.className = 'small';
      c.append(m, k); host.appendChild(c);
      requestAnimationFrame(() => sizeUnit(u, th));
    });
    const a = document.createElement('button'); a.type = 'button'; a.className = 'add'; a.textContent = 'Add shot';
    a.style.aspectRatio = `${W()} / ${H()}`;
    a.onclick = () => { if (!Object.keys(S.clips).length) { $('files').click(); return; } insertShot(S.shots.length - 1); };
    host.appendChild(a);
  }
  // Thumbnails are full-size frames scaled down: refit them whenever the cards change width.
  new ResizeObserver(() => $('cards').querySelectorAll('.th').forEach((th) => { const u = th.querySelector('.unit'); if (u) sizeUnit(u, th); })).observe($('cards'));
  let dragFrom = -1;
  $('cards').addEventListener('click', (e) => { const c = e.target.closest('.card'); if (c) select(+c.dataset.i); });
  $('cards').addEventListener('keydown', (e) => { const c = e.target.closest('.card'); if (c && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(+c.dataset.i); } });
  $('cards').addEventListener('dragstart', (e) => { const c = e.target.closest('.card'); if (!c) return; dragFrom = +c.dataset.i; e.dataTransfer.effectAllowed = 'move'; try { e.dataTransfer.setData('text/plain', String(dragFrom)); } catch (err) { /* old browsers */ } });
  $('cards').addEventListener('dragover', (e) => { const c = e.target.closest('.card'); if (!c || dragFrom < 0) return; e.preventDefault(); document.querySelectorAll('.card.drop').forEach((x) => x.classList.remove('drop')); c.classList.add('drop'); });
  $('cards').addEventListener('dragend', () => { dragFrom = -1; document.querySelectorAll('.card.drop').forEach((x) => x.classList.remove('drop')); });
  $('cards').addEventListener('drop', (e) => { const c = e.target.closest('.card'); if (!c || dragFrom < 0) return; e.preventDefault(); moveShot(dragFrom, +c.dataset.i); dragFrom = -1; });
  function moveShot(a, b) { if (a === b || b < 0 || b >= S.shots.length) return; commit(() => { const [s] = S.shots.splice(a, 1); S.shots.splice(b, 0, s); sel = b; }); }
  function newId() { let n = S.shots.length + 1; const ids = new Set(S.shots.map((s) => s.id)); while (ids.has('s' + String(n).padStart(2, '0'))) n++; return 's' + String(n).padStart(2, '0'); }
  function insertShot(i) {
    commit(() => {
      const src = S.shots[i];
      const s = src ? clone(src) : newShot(Object.keys(S.clips)[0]);
      s.id = newId(); s.note = ''; S.shots.splice(i + 1, 0, s); sel = i + 1;
    });
  }

  const clipOptions = () => Object.entries(S.clips).map(([k, c]) => `<option value="${esc(k)}">${esc(c.label)}${MEDIA[k] ? '' : ' (not added)'}</option>`).join('');
  function renderInsp() {
    const s = S.shots[sel];
    if (!s) {
      $('insp').innerHTML = `<h2>No shots yet</h2><p class="sub">Add footage below and each file becomes a shot, or open a project an agent made for you.</p><div class="bar"><button type="button" id="i-add">Add footage</button><button type="button" id="i-open">Open a project</button><button type="button" id="i-sample">Open the sample</button></div>`;
      return;
    }
    const k = s.panels.length; tab = Math.min(tab, k - 1); const p = s.panels[tab]; const c = meta(p);
    const bh = boxH(k); const w = win(p, bh); const zm = zmin(p, bh);
    const isImg = !!c.image;
    const over = !isImg && !p.freeze && c.duration > 0 && p.in + s.duration * p.speed > c.duration + 0.05;
    const focusId = document.activeElement?.id; const caret = document.activeElement?.selectionStart;
    $('insp').innerHTML = `
      <h2>Shot ${sel + 1}</h2>
      <p class="sub">${esc(kindOf(s))} · starts at ${fmt(shotStart(sel))} · ${s.duration.toFixed(1)} s</p>
      <div class="f" style="margin-bottom:16px"><label for="note">Note on this shot</label><textarea id="note" rows="3" placeholder="What should change here?">${esc(s.note)}</textarea></div>
      <div class="row">
        <div class="f"><label for="dur">Length (seconds)</label><input id="dur" type="number" min="0.1" max="120" step="0.1" value="${s.duration}"></div>
        <div class="f"><label for="lay">Layout</label><select id="lay"><option value="1">Full frame</option><option value="2">Split, 2 stacked</option><option value="3">Split, 3 stacked</option></select></div>
      </div>
      <div class="bar" style="margin-bottom:16px">
        <button type="button" id="mvl" ${sel === 0 ? 'disabled' : ''}>Move earlier</button><button type="button" id="mvr" ${sel === S.shots.length - 1 ? 'disabled' : ''}>Move later</button><button type="button" id="dup">Duplicate</button><button type="button" id="del">Delete</button>
      </div>
      ${k > 1 ? `<div class="tabs">${s.panels.map((_, j) => `<button type="button" class="${j === tab ? 'on' : ''}" data-tab="${j}">${['Top', k === 3 ? 'Middle' : 'Bottom', 'Bottom'][j]} panel</button>`).join('')}</div>` : ''}
      <div class="panel">
        <div class="row">
          <div class="f"><label for="clip">Footage</label><select id="clip">${clipOptions()}</select></div>
          <div class="f"><label for="spd">Speed (×)</label><input id="spd" type="number" min="0.1" max="8" step="0.05" value="${p.speed}" ${isImg ? 'disabled' : ''}></div>
        </div>
        <div class="f" style="margin-bottom:12px"><label for="ss">In-point: ${p.in.toFixed(2)} s of ${(c.duration || 0).toFixed(1)} s</label><input id="ss" type="range" min="0" max="${Math.max(0, (c.duration || 0) - 0.1).toFixed(2)}" step="0.05" value="${p.in}" ${isImg || !c.duration ? 'disabled' : ''}></div>
        <div class="row">
          <label class="chk"><input id="rot" type="checkbox" ${p.rotate ? 'checked' : ''}> Rotate 90°</label>
          <label class="chk"><input id="still" type="checkbox" ${p.freeze ? 'checked' : ''} ${isImg ? 'disabled' : ''}> Freeze frame</label>
        </div>
        <div class="mapw">
          <div><div class="map" id="map"></div><p class="small">Drag the box to reframe.</p></div>
          <div>
            <div class="f" style="margin-bottom:12px"><label for="zoom">Zoom: ${(w.z / zm).toFixed(2)}× of fill</label><input id="zoom" type="range" min="1" max="4" step="0.01" value="${(w.z / zm).toFixed(3)}"></div>
            <div class="f" style="margin-bottom:12px"><label for="kb">Push in over the shot: ${p.pushIn ? (p.pushIn[1] / p.pushIn[0]).toFixed(2) : '1.00'}×</label><input id="kb" type="range" min="1" max="1.6" step="0.01" value="${p.pushIn ? (p.pushIn[1] / p.pushIn[0]).toFixed(2) : 1}"></div>
            <div class="bar"><button type="button" id="fit">Fill frame</button><button type="button" id="ctr">Center</button></div>
          </div>
        </div>
        <p class="warn">${over ? `This runs past the end of the footage at this speed: the last frame holds for ${(p.in + s.duration * p.speed - c.duration).toFixed(1)} s.` : ''}${!MEDIA[p.clip] && p.clip ? ` Add “${esc(c.file)}” under Footage to see this shot.` : ''}</p>
      </div>`;
    $('lay').value = String(k); $('clip').value = p.clip;
    drawMap(p, bh);
    if (focusId && $(focusId)) { $(focusId).focus(); if (caret != null && $(focusId).setSelectionRange) try { $(focusId).setSelectionRange(caret, caret); } catch (e) { /* not a text field */ } }
  }
  function drawMap(p, bh) {
    const m = $('map'); if (!m || !p) return;
    const [sw, sh] = post(p); const mw = m.clientWidth || 260; const sc = mw / sw; m.style.height = sh * sc + 'px';
    const s = S.shots[sel]; const cc = meta(p);
    const el = document.createElement('div'); el.className = 'src';
    paintFrame(el, p, p.in);
    const holder = document.createElement('div'); holder.style.cssText = `position:absolute;left:0;top:0;width:${sw}px;height:${sh}px;transform:scale(${sc});transform-origin:0 0`;
    el.style.width = cc.width + 'px'; el.style.height = cc.height + 'px'; el.style.transform = p.rotate ? `translate(${cc.height}px,0) rotate(90deg)` : '';
    holder.appendChild(el); m.innerHTML = ''; m.appendChild(holder);
    const w = win(p, bh); const r = document.createElement('div'); r.className = 'win';
    Object.assign(r.style, { left: w.x0 * sc + 'px', top: w.y0 * sc + 'px', width: w.cw * sc + 'px', height: w.ch * sc + 'px' }); m.appendChild(r);
    let drag = null;
    m.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, cx: w.x0 + w.cw / 2, cy: w.y0 + w.ch / 2 }; m.setPointerCapture(e.pointerId); };
    m.onpointermove = (e) => {
      if (!drag) return; const P = s.panels[tab]; const before = JSON.stringify(S);
      P.center = [drag.cx + (e.clientX - drag.x) / sc, drag.cy + (e.clientY - drag.y) / sc]; clampPanel(P, bh);
      const ww = win(P, bh); Object.assign(r.style, { left: ww.x0 * sc + 'px', top: ww.y0 * sc + 'px' });
      if (!drag.pushed) { undoS.push({ s: before, sel }); redoS = []; drag.pushed = true; }
      const srcs = curLayer && !playing ? curLayer.el.querySelectorAll('.src') : [];
      if (srcs[tab] && MEDIA[P.clip]) placeSrc(srcs[tab], P, bh);
    };
    m.onpointerup = () => { if (drag?.pushed) changed(); drag = null; };
  }

  // inspector events
  const P = () => S.shots[sel].panels[tab];
  $('insp').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'i-add') return $('files').click();
    if (b.id === 'i-open') return openDialog();
    if (b.id === 'i-sample') return loadSample();
    const s = S.shots[sel];
    if (b.dataset.tab != null) { tab = +b.dataset.tab; renderInsp(); return; }
    if (b.id === 'mvl') moveShot(sel, sel - 1);
    if (b.id === 'mvr') moveShot(sel, sel + 1);
    if (b.id === 'dup') insertShot(sel);
    if (b.id === 'del') commit(() => { S.shots.splice(sel, 1); sel = Math.max(0, Math.min(sel, S.shots.length - 1)); });
    if (b.id === 'fit') commit(() => { const p = P(); p.zoom = 0; clampPanel(p, boxH(s.panels.length)); });
    if (b.id === 'ctr') commit(() => { const p = P(); const [sw, sh] = post(p); p.center = [sw / 2, sh / 2]; clampPanel(p, boxH(s.panels.length)); });
  });
  $('insp').addEventListener('input', (e) => {
    const t = e.target, s = S.shots[sel]; if (!s) return; const bh = boxH(s.panels.length);
    if (t.id === 'note') { commit(() => { s.note = t.value; }, 'note' + sel); return; }
    if (t.id === 'dur' && +t.value >= 0.1) commit(() => { s.duration = Math.round(+t.value * 10) / 10; }, 'dur' + sel);
    if (t.id === 'spd' && +t.value > 0) commit(() => { P().speed = +t.value; }, 'spd' + sel);
    if (t.id === 'ss') commit(() => { P().in = +t.value; }, 'ss' + sel);
    if (t.id === 'zoom') commit(() => { const p = P(); p.zoom = zmin(p, bh) * +t.value; clampPanel(p, bh); }, 'zoom' + sel);
    if (t.id === 'kb') commit(() => { const v = +t.value; if (v <= 1.001) delete P().pushIn; else P().pushIn = [1, v]; }, 'kb' + sel);
  });
  $('insp').addEventListener('change', (e) => {
    const t = e.target, s = S.shots[sel]; if (!s) return;
    if (t.id === 'lay') commit(() => { const n = +t.value; while (s.panels.length < n) s.panels.push(clone(s.panels[s.panels.length - 1])); s.panels.length = n; s.panels.forEach((p) => clampPanel(p, boxH(n))); tab = 0; });
    if (t.id === 'clip') commit(() => { const p = P(); p.clip = t.value; const c = meta(p); p.in = Math.min(p.in, Math.max(0, (c.duration || 0) - 0.5)); if (c.image) { p.freeze = false; p.rotate = false; } p.zoom = 0; const [sw, sh] = post(p); p.center = [sw / 2, sh / 2]; clampPanel(p, boxH(s.panels.length)); });
    if (t.id === 'rot') commit(() => { const p = P(); p.rotate = t.checked; p.zoom = 0; const [sw, sh] = post(p); p.center = [sw / 2, sh / 2]; clampPanel(p, boxH(s.panels.length)); });
    if (t.id === 'still') commit(() => { P().freeze = t.checked; });
  });
  for (const k of ['cut', 'reference', 'wanted']) $('n-' + k).addEventListener('input', () => { S.notes[k] = $('n-' + k).value; scheduleSave(); });
  $('title').addEventListener('input', () => { S.title = $('title').value; scheduleSave(); });

  // ---------- footage list ----------
  function renderLibrary() {
    const ids = Object.keys(S.clips);
    const used = new Set(S.shots.flatMap((s) => s.panels.map((p) => p.clip)));
    const missing = ids.filter((id) => !MEDIA[id] && used.has(id));
    $('libnote').textContent = !ids.length ? 'Add videos or images. Files stay in this browser.'
      : missing.length ? `${missing.length} clip${missing.length > 1 ? 's' : ''} used in the cut ${missing.length > 1 ? 'are' : 'is'} not added yet. Add the files with these names and they link up.`
      : 'Every clip the cut uses is here.';
    $('clips').innerHTML = ids.map((id) => {
      const c = S.clips[id], m = MEDIA[id];
      const n = S.shots.filter((s) => s.panels.some((p) => p.clip === id)).length;
      const bg = !m ? '' : m.kind === 'image' ? m.url : m.strip ? '' : '';
      return `<li data-id="${esc(id)}">
        <div class="thumb" data-thumb="${esc(id)}" ${bg ? `style="background-image:url('${esc(bg)}')"` : ''}></div>
        <div><input value="${esc(c.label)}" aria-label="Name of ${esc(c.file)}" data-label="${esc(id)}"><div class="info ${m ? '' : 'bad'}">${esc(c.file)} · ${c.width} × ${c.height}${c.image ? ' · image' : ` · ${(c.duration || 0).toFixed(1)} s`} · ${m ? 'added' : 'not added'}</div></div>
        <span class="info">${n ? `${n} shot${n > 1 ? 's' : ''}` : 'unused'}</span>
        <button type="button" data-remove="${esc(id)}" ${n ? 'disabled title="Used in the cut"' : ''}>Remove</button>
      </li>`;
    }).join('');
    // The video thumbnail is the strip's first frame.
    $('clips').querySelectorAll('[data-thumb]').forEach((t) => {
      const m = MEDIA[t.dataset.thumb]; if (!m || m.kind !== 'video' || !m.strip) return;
      t.style.backgroundImage = `url("${m.strip}")`; t.style.backgroundSize = `${m.frames * 100}% 100%`; t.style.backgroundPosition = '0 0';
    });
  }
  $('clips').addEventListener('input', (e) => { const id = e.target.dataset.label; if (id && S.clips[id]) { commit(() => { S.clips[id].label = e.target.value; }, 'label' + id); } });
  $('clips').addEventListener('click', (e) => { const id = e.target.dataset.remove; if (id) commit(() => { delete S.clips[id]; delete MEDIA[id]; }); });
  $('add').onclick = () => $('files').click();
  $('files').addEventListener('change', () => { const f = [...$('files').files]; $('files').value = ''; if (f.length) addFiles(f); });
  document.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return; e.preventDefault();
    const files = [...e.dataTransfer.files]; const json = files.find((f) => /\.json$/i.test(f.name));
    if (json) openFile(json); else addFiles(files);
  });

  // ---------- open, export, notes ----------
  function load(project, how) {
    pause();
    S = normalize(project); ORIGINAL = clone(S); sel = 0; tab = 0; undoS = []; redoS = [];
    // Footage already added carries over to a clip with the same id and file name
    // (a revised cut from the agent); anything else is dropped.
    for (const id of Object.keys(MEDIA)) {
      const c = S.clips[id];
      if (c && !c.sample && MEDIA[id].file === c.file) continue;
      if (MEDIA[id].url.startsWith('blob:')) URL.revokeObjectURL(MEDIA[id].url);
      delete MEDIA[id];
    }
    attachSamples(); changed(); setStatus(how);
  }
  async function loadSample() {
    try { const r = await fetch(SAMPLE + 'project.json'); load(await r.json(), 'Opened the sample: the keep-scrolling.com launch reel'); }
    catch (e) { setStatus('Could not load the sample.'); }
  }
  function openDialog() { $('openerr').textContent = ''; $('paste').value = ''; $('opendlg').showModal(); }
  async function openFile(f) {
    try { load(JSON.parse(await f.text()), `Opened ${f.name}`); if ($('opendlg').open) $('opendlg').close(); }
    catch (e) { const msg = `Could not open ${f.name}: ${e.message}`; if ($('opendlg').open) $('openerr').textContent = msg; else setStatus(msg); }
  }
  $('open').onclick = openDialog;
  $('openfile').onclick = () => $('jsonfile').click();
  $('jsonfile').addEventListener('change', () => { const f = $('jsonfile').files[0]; $('jsonfile').value = ''; if (f) openFile(f); });
  $('openpaste').onclick = () => {
    const text = $('paste').value.trim();
    // Agents often wrap JSON in a code fence.
    const body = text.replace(/^```[a-z]*\s*/i, '').replace(/```\s*$/, '');
    try { load(JSON.parse(body), 'Opened the pasted project'); $('opendlg').close(); } catch (e) { $('openerr').textContent = `That is not an AI Video Edit Dashboard project: ${e.message}`; }
  };
  const slug = () => (S.title || 'ai-video-edit-dashboard').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'ai-video-edit-dashboard';
  $('export').onclick = () => {
    const blob = new Blob([JSON.stringify(exportable(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${slug()}.video-edit.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setStatus(`Exported ${a.download}: give it to the agent`);
  };
  function brief() {
    const lines = [`# ${S.title}`, '', `${W()} × ${H()} · ${total().toFixed(1)} s${S.targetSeconds ? ` of a ${S.targetSeconds} s target` : ''} · ${S.shots.length} shots. The exact settings are in the AI Video Edit Dashboard file (JSON).`, ''];
    const n = S.notes;
    if (n.cut) lines.push('## The whole cut', n.cut, '');
    if (n.reference) lines.push('## From the references', n.reference, '');
    if (n.wanted) lines.push('## Footage still needed', n.wanted, '');
    lines.push('## Shots');
    S.shots.forEach((s, i) => {
      const parts = s.panels.map((p) => `${p.clip}${meta(p).image ? '' : ` from ${p.in.toFixed(2)} s${p.freeze ? ', frozen' : p.speed !== 1 ? ` at ${p.speed}×` : ''}`}${p.rotate ? ', rotated' : ''}`).join(' / ');
      lines.push(`${i + 1}. ${fmt(shotStart(i))}, ${s.duration.toFixed(1)} s, ${kindOf(s).toLowerCase()}: ${parts}${s.note ? `\n   Note: ${s.note.replace(/\n/g, '\n   ')}` : ''}`);
    });
    return lines.join('\n');
  }
  $('brief').onclick = async () => {
    const text = brief();
    try { await navigator.clipboard.writeText(text); setStatus('Notes copied: paste them to the agent'); }
    catch (e) {
      const blob = new Blob([text], { type: 'text/markdown' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${slug()}-notes.md`; a.click();
      setStatus('The clipboard is blocked here, so the notes downloaded as a file');
    }
  };
  $('more').onclick = () => { const open = $('menu').hidden; $('menu').hidden = !open; $('more').setAttribute('aria-expanded', String(open)); $('more').classList.toggle('on', open); };
  $('revert').onclick = () => {
    const b = $('revert');
    if (!b.dataset.arm) { b.dataset.arm = 1; b.textContent = 'Click again to revert'; setTimeout(() => { delete b.dataset.arm; b.textContent = 'Revert to the opened version'; }, 3000); return; }
    delete b.dataset.arm; b.textContent = 'Revert to the opened version';
    commit(() => { S = clone(ORIGINAL); sel = 0; });
  };
  $('new').onclick = () => { load(blank(), 'New project: add footage to start'); };
  $('sample').onclick = loadSample;
  function addFormatOption() {
    if ([...$('format').options].some((o) => o.value === `${W()}x${H()}`)) return;
    $('format').appendChild(Object.assign(document.createElement('option'), { value: `${W()}x${H()}`, textContent: `${W()} × ${H()}` }));
  }
  $('format').innerHTML = FORMATS.map(([t, w, h]) => `<option value="${w}x${h}">${t}</option>`).join('');
  $('format').addEventListener('change', () => commit(() => {
    const [w, h] = $('format').value.split('x').map(Number); S.format = { width: w, height: h };
    S.shots.forEach((s) => s.panels.forEach((p) => clampPanel(p, boxH(s.panels.length))));
  }));
  $('target').addEventListener('input', () => { const v = +$('target').value; if (v > 0) commit(() => { S.targetSeconds = v; }, 'target'); });

  // transport + keys
  $('play').onclick = play; $('prev').onclick = () => select(sel - 1); $('next').onclick = () => select(sel + 1);
  $('loop').onclick = () => { loop = !loop; $('loop').classList.toggle('on', loop); $('loop').setAttribute('aria-pressed', String(loop)); };
  $('undo').onclick = undo; $('redo').onclick = redo;
  $('tl').addEventListener('pointerdown', (e) => { if (!S.shots.length) return; const r = $('tl').getBoundingClientRect(); const t = ((e.clientX - r.left) / r.width) * total(); let i = 0; while (i < S.shots.length - 1 && shotStart(i + 1) <= t) i++; select(i); });
  addEventListener('keydown', (e) => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || $('opendlg').open;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (typing) return;
    if (e.key === ' ') { e.preventDefault(); play(); } else if (e.key === 'ArrowLeft') select(sel - 1); else if (e.key === 'ArrowRight') select(sel + 1);
  });
  addEventListener('pagehide', () => { clearTimeout(saveT); save(); });

  // ---------- boot ----------
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(STORE) || 'null'); } catch (e) { saved = null; }
  if (saved?.project && !new URLSearchParams(location.search).has('sample')) {
    try {
      S = normalize(saved.project); ORIGINAL = saved.original ? normalize(saved.original) : clone(S);
      attachSamples(); renderAll();
      const missing = Object.keys(S.clips).filter((id) => !MEDIA[id]).length;
      setStatus(missing ? `Your project is back. Add its footage again to see it (${missing} file${missing > 1 ? 's' : ''}).` : 'Your project is back');
    } catch (e) { saved = null; }
  }
  if (!S) { S = blank(); ORIGINAL = clone(S); renderAll(); loadSample(); }
  window.VIDEO_EDIT_DASHBOARD = { get project() { return S; }, exportable, brief, load };
})();
