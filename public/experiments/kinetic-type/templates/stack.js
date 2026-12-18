/* Kinetic Type Animation — "Grow & scroll" template.
 * Lines of text grow into a centred stack one insert at a time, then the whole text scrolls off the top.
 * Motion curves were measured frame by frame from a 30 fps reference.
 * renderAt(ctx, plan, t) draws one frame for any time t; nothing depends on wall-clock time.
 * The template contract (id, name, DEFAULTS, plan, renderAt, panel) is described in ../app.js.
 */
(function (global) {
  'use strict';

  const REF_FPS = 30;
  const REF_INTERVAL = 18 / REF_FPS; // the curves below were measured at one insert every 0.6 s

  // Per-insert curves in reference frames relative to the snap frame (first entry = SNAP_FROM).
  const SNAP_FROM = -7;
  const SLOT = [0.004, 0.015, 0.037, 0.06, 0.096, 0.155, 0.25, 0.51, 0.77, 0.87, 0.92, 0.955, 0.985, 1];
  const GLYPH = [0.004, 0.015, 0.037, 0.06, 0.096, 0.155, 0.25, 0.5, 0.74, 0.83, 0.88, 0.92, 0.945, 0.962,
    0.976, 0.985, 0.991, 0.996, 0.998, 1];
  // Normalised scroll progress per reference frame (108 frames = 3.6 s): slow start, peak speed at ~60 %, long settle.
  const SCROLL_RAW = [0, -1, -2, -3, -4, -6, -8, -10, -13, -16, -20, -23, -27, -32, -37, -42, -48, -54, -60, -67, -75,
    -83, -91, -100, -109, -119, -130, -142, -154, -167, -181, -195, -210, -226, -243, -261, -280, -300, -321, -344, -368,
    -393, -420, -448, -479, -511, -546, -583, -623, -666, -712, -762, -816, -875, -940, -1012, -1092, -1182, -1285, -1404,
    -1545, -1718, -1938, -2229, -2602, -2986, -3293, -3524, -3704, -3851, -3974, -4080, -4172, -4254, -4327, -4393, -4453,
    -4508, -4559, -4606, -4649, -4690, -4727, -4762, -4795, -4826, -4854, -4882, -4907, -4931, -4954, -4975, -4996, -5015,
    -5033, -5051, -5067, -5083, -5097, -5111, -5124, -5137, -5148, -5159, -5169, -5179, -5188, -5197, -5205, -5213];
  const SCROLL = SCROLL_RAW.map((v) => v / SCROLL_RAW[SCROLL_RAW.length - 1]);

  const DEFAULTS = Object.freeze({
    text: 'Matthew\nMark\nLuke\nJohn\nActs\nRomans\n1 Corinthians\n2 Corinthians\nGalatians\nEphesians\nPhilippians\nColossians\n1 Thessalonians\n2 Thessalonians\n1 Timothy\n2 Timothy\nTitus\nPhilemon\nHebrews\nJames\n1 Peter\n2 Peter\n1 John\n2 John\n3 John\nJude\nRevelation', // the 27 books of the New Testament
    width: 1080,
    height: 1440,
    fontFamily: 'Instrument Serif',
    fontWeight: 400,
    italic: true,
    fontSize: 120 / 1080, // × canvas width
    lineHeight: 1,        // × font size
    tracking: 0,          // em
    wrapWidth: 0.92,      // × canvas width
    build: 0,             // lines that grow in before the scroll; 0 = as many as fill the frame
    order: 'mixed',       // mixed | down | up | random
    seed: 7,
    interval: 0.6,        // s between inserts
    hold: 0.47,           // s after the last insert, before the scroll
    scrollDuration: 3.6,  // s
    endHold: 0.25,        // s of empty frame at the end
    background: '#ffffff', // the Turning loop's colours, inverted
    color: '#000000',
  });

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function sample(table, x) {
    if (x <= 0) return table[0];
    const last = table.length - 1;
    if (x >= last) return table[last];
    const i = Math.floor(x);
    return table[i] + (table[i + 1] - table[i]) * (x - i);
  }

  // Curve value for a snap at `snapTime`, time-scaled so slower intervals grow proportionally slower.
  function insertCurve(table, t, snapTime, timeScale) {
    const frames = ((t - snapTime) / timeScale) * REF_FPS;
    return frames < SNAP_FROM ? 0 : sample(table, frames - SNAP_FROM);
  }

  function seededRandom(seed) {
    let s = (Math.floor(seed) >>> 0) || 1;
    return () => {
      s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  // Order in which the first `count` lines arrive. Returns groups of indices (a group lands together).
  function insertOrder(count, order, seed) {
    const idx = Array.from({ length: count }, (_, i) => i);
    if (order === 'down') return idx.map((i) => [i]);
    if (order === 'up') return idx.reverse().map((i) => [i]);
    if (order === 'random') {
      const rnd = seededRandom(seed);
      const pool = idx.slice(1);
      for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
      return [[0], ...pool.map((i) => [i])];
    }
    // centre: every new line lands in the middle of the stack. Built backwards by
    // taking the middle line out of the full list until one is left.
    if (order === 'centre') {
      const left = idx.slice(); const out = [];
      while (left.length) out.push(left.splice(Math.floor(left.length / 2), 1));
      return out.reverse();
    }
    // mixed (as in the reference): first line, then the last, then each gap is split near its top
    if (count <= 2) return idx.map((i) => [i]);
    const groups = [[0], [count - 1]];
    const gaps = [[1, count - 2]];
    while (gaps.length) {
      gaps.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) || a[0] - b[0]);
      const [lo, hi] = gaps.shift();
      const mid = lo + Math.floor((hi - lo) / 3);
      groups.push([mid]);
      if (mid - 1 >= lo) gaps.push([lo, mid - 1]);
      if (mid + 1 <= hi) gaps.push([mid + 1, hi]);
    }
    return groups;
  }

  function fontString(o, size) {
    return `${o.italic ? 'italic ' : ''}${Math.round(o.fontWeight || 400)} ${size}px "${o.fontFamily}", "Octagrid CR", Octagrid, sans-serif`;
  }

  // Splits one line of text into rows that fit maxWidth; "|" forces a break.
  function wrapLine(ctx, text, maxWidth) {
    const out = [];
    text.split('|').map((p) => p.trim()).filter(Boolean).forEach((part) => {
      let line = '';
      part.split(/\s+/).forEach((word) => {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > maxWidth) { out.push(line); line = word; } else { line = next; }
      });
      if (line) out.push(line);
    });
    return out.length ? out : [''];
  }

  // Everything that does not change per frame: wrapped lines, insert schedule, scroll distance, duration.
  function plan(ctx, input) {
    const o = { ...DEFAULTS, ...input };
    const W = o.width, H = o.height;
    const fontSize = o.fontSize * W;
    const pitch = fontSize * o.lineHeight;
    ctx.save();
    ctx.font = fontString(o, fontSize);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${o.tracking * fontSize}px`;
    const entries = o.text.split('\n').map((s) => s.trim()).filter(Boolean);
    const items = entries.map((text) => ({ text, lines: wrapLine(ctx, text, o.wrapWidth * W) }));
    ctx.restore();

    let build = Math.round(o.build);
    if (!build) { // as many as fill the frame
      let h = 0; build = 0;
      for (const it of items) { if (h + it.lines.length * pitch > H && build > 0) break; h += it.lines.length * pitch; build++; }
    }
    build = clamp(build, Math.min(1, items.length), items.length);

    const timeScale = o.interval / REF_INTERVAL;
    const firstSnap = (2 / REF_FPS) * timeScale;
    const groups = o.groups || insertOrder(build, o.order, o.seed);
    groups.forEach((g, gi) => g.forEach((i) => { if (items[i]) items[i].snap = firstSnap + gi * o.interval; }));
    const lastSnap = firstSnap + (groups.length - 1) * o.interval;

    const blockFull = items.slice(0, build).reduce((s, it) => s + it.lines.length * pitch, 0);
    const restH = items.slice(build).reduce((s, it) => s + it.lines.length * pitch, 0);
    const scrollAt = lastSnap + o.hold;
    const scrollDistance = H / 2 + blockFull / 2 + restH; // until the last line clears the top
    const duration = scrollAt + o.scrollDuration + o.endHold;
    // Later lines wait just below the frame (not inside it) and catch up with
    // the block during the first part of the scroll.
    const waitGap = Math.max(0, (H - blockFull) / 2 + Math.max(0, fontSize - pitch) / 2 + 2);
    return { o, W, H, fontSize, pitch, items, build, timeScale, scrollAt, scrollDistance, blockFull, waitGap, duration };
  }

  function renderAt(ctx, p, time) {
    const { o, W, H, fontSize, pitch, items, build, timeScale } = p;
    const t = clamp(time, 0, p.duration);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = o.background;
    ctx.fillRect(0, 0, W, H);
    if (o.paintBackground) o.paintBackground(ctx, W, H); // an uploaded image or video, from app.js
    ctx.font = fontString(o, fontSize);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${o.tracking * fontSize}px`;
    ctx.fillStyle = o.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const prog = items.map((it, i) => (i < build
      ? { slot: insertCurve(SLOT, t, it.snap, timeScale), glyph: insertCurve(GLYPH, t, it.snap, timeScale) }
      : { slot: 1, glyph: 1 }));
    const blockH = items.reduce((s, it, i) => (i < build ? s + prog[i].slot * it.lines.length * pitch : s), 0);
    const scrollU = (t - p.scrollAt) / o.scrollDuration;
    const scroll = scrollU <= 0 ? 0 : -p.scrollDistance * sample(SCROLL, Math.min(1, scrollU) * (SCROLL.length - 1));
    const centre = H / 2 + scroll;
    let y = centre - blockH / 2;

    items.forEach((it, i) => {
      if (i === build) { // later lines wait off-frame below the grown block, then close the gap
        const k = p.waitGap ? Math.min(1, -scroll / (2 * p.waitGap)) : 1;
        y = Math.max(y, centre + p.blockFull / 2 + p.waitGap * (1 - k * k * (3 - 2 * k)));
      }
      const full = it.lines.length * pitch;
      const h = prog[i].slot * full;
      const g = prog[i].glyph;
      if (g > 0.002 && y + h > -pitch && y < H + pitch) {
        const cy = y + h / 2;
        ctx.save();
        ctx.translate(W / 2, cy);
        ctx.scale(g, g);
        it.lines.forEach((line, li) => ctx.fillText(line, 0, (li - (it.lines.length - 1) / 2) * pitch));
        ctx.restore();
      }
      y += h;
    });
    ctx.restore();
  }

  const round = (a, d = 4) => a.map((v) => +v.toFixed(d));
  // A brief for an AI coding agent that rebuilds this animation with these settings.
  function prompt(o, p) {
    const groups = insertOrder(p.build, o.order, o.seed).map((g) => g[0] + 1);
    return [
      '## Motion: "Grow & scroll"',
      'Lines of text grow into a centred stack one at a time, then the whole text scrolls off the top.',
      '',
      '### Layout',
      `- Split the text on newlines, trim, drop empty lines. Wrap each line into rows no wider than ${o.wrapWidth} × width (${Math.round(o.wrapWidth * p.W)} px), breaking at spaces; "|" forces a break. Every row is ${p.pitch.toFixed(2)} px tall (font size ${p.fontSize.toFixed(2)} px × line height ${o.lineHeight}). Rows are centred horizontally.`,
      `- The first ${p.build} lines grow in (here: ${o.build ? 'set by hand' : 'as many as fill the frame'}); the rest wait below the frame.`,
      '',
      '### Timing (seconds)',
      `- timeScale = interval / 0.6 = ${p.timeScale.toFixed(4)}. Inserts land at snap = ${(2 / REF_FPS * p.timeScale).toFixed(4)} + k × ${o.interval} for k = 0, 1, 2…`,
      `- Insert order (1-based line numbers, one per insert): ${groups.join(', ')}.`,
      `- The scroll starts at ${p.scrollAt.toFixed(4)} s (last snap + ${o.hold} s hold), lasts ${o.scrollDuration} s; then ${o.endHold} s of empty frame. Total ${p.duration.toFixed(4)} s.`,
      '',
      '### Per-line growth',
      `- For a line with snap time s, f = (t − s) / timeScale × 30 is the time in reference frames. Before f = ${SNAP_FROM} the line is absent.`,
      `- Sample these tables at index f − (${SNAP_FROM}) with linear interpolation, clamped to the last value:`,
      `  - SLOT (share of the line\'s full height it occupies in the stack): [${SLOT.join(', ')}]`,
      `  - GLYPH (scale of its glyphs, about the line\'s centre): [${GLYPH.join(', ')}]`,
      '- Lines after the grown block have SLOT = GLYPH = 1.',
      '',
      '### Stack and scroll',
      '- blockH = Σ SLOT × (rows × rowHeight) over the grown lines. centre = height/2 + scroll. Lay the lines out top to bottom from centre − blockH/2, each taking SLOT × its full height, glyphs drawn scaled by GLYPH about the middle of that slot.',
      `- scroll = −${p.scrollDistance.toFixed(2)} px × SCROLL(u), u = (t − scrollStart) / scrollDuration in [0, 1], 0 before. SCROLL has ${SCROLL.length} samples evenly spaced over u (linear interpolation): [${round(SCROLL).join(', ')}]`,
      `- The first waiting line starts at max(its natural position, centre + fullBlockHeight/2 + gap × (1 − smoothstep(k))) with fullBlockHeight = ${p.blockFull.toFixed(2)} px, gap = ${p.waitGap.toFixed(2)} px and k = min(1, −scroll / (2 × gap)); the lines after it follow on.`,
    ].join('\n');
  }

  const ORDERS = [['Mixed (first, last, then between)', 'mixed'], ['Centre (each new line in the middle)', 'centre'],
    ['Top down', 'down'], ['Bottom up', 'up'], ['Random', 'random']];
  const secs = (d) => (v) => `${v.toFixed(d)}s`;

  const template = {
    id: 'stack',
    name: 'Grow & scroll',
    description: 'Lines grow into a centred stack one at a time, then the whole text scrolls away.',
    DEFAULTS, plan, renderAt, insertOrder, prompt,
    lineCount: (p) => p.items.length,
    panel: [
      { title: 'Text', open: true, detail: (p) => `${p.items.length} ${p.items.length === 1 ? 'line' : 'lines'}`, controls: [
        { type: 'textarea', key: 'text', label: 'Each line grows in on its own. Use | to break a line without splitting it.' },
      ] },
      { title: 'Type', detail: (p) => `${Math.round(p.fontSize)} px`, reset: ['fontSize', 'lineHeight', 'tracking', 'wrapWidth'], controls: [
        { type: 'font' },
        { type: 'slider', key: 'fontSize', label: 'Size', min: 0.03, max: 0.2, step: 0.001, fmt: (v, s) => `${Math.round(v * s.width)}` },
        { type: 'slider', key: 'lineHeight', label: 'Line height', min: 0.8, max: 2, step: 0.01, fmt: (v) => v.toFixed(2) },
        { type: 'slider', key: 'tracking', label: 'Tracking', min: -0.08, max: 0.1, step: 0.001, fmt: (v) => v.toFixed(3) },
        { type: 'slider', key: 'wrapWidth', label: 'Wrap width', min: 0.3, max: 1, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
      ] },
      { title: 'Motion', detail: (p) => `${p.duration.toFixed(1)} s`, reset: ['build', 'order', 'interval', 'hold', 'scrollDuration', 'endHold'], controls: [
        { type: 'slider', key: 'build', label: 'Lines that grow in', min: 0, max: 20, step: 1, fmt: (v, s, p) => (v ? String(v) : `Auto · ${p.build}`) },
        { type: 'select', key: 'order', label: 'Insert order', options: ORDERS },
        { type: 'slider', key: 'interval', label: 'Insert every', min: 0.2, max: 1.5, step: 0.01, fmt: secs(2) },
        { type: 'slider', key: 'hold', label: 'Hold before scroll', min: 0, max: 3, step: 0.01, fmt: secs(2) },
        { type: 'slider', key: 'scrollDuration', label: 'Scroll duration', min: 1, max: 10, step: 0.1, fmt: secs(1) },
        { type: 'slider', key: 'endHold', label: 'Hold at end', min: 0, max: 2, step: 0.05, fmt: secs(2) },
        { type: 'button', label: 'Shuffle random order', patch: () => ({ order: 'random', seed: Math.floor(Math.random() * 1e6) }) },
      ] },
    ],
  };
  (global.KineticTemplates = global.KineticTemplates || []).push(template);
})(window);
