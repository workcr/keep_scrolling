/* Kinetic Type Animation — "Turning loop" template.
 * An endless column of lines scrolls up at a steady speed. Each line turns in as it rises
 * through the bottom of the frame and turns out the same way as it leaves at the top,
 * so only the middle lines face the camera. The loop is seamless: it scrolls a whole
 * number of passes of the text.
 *
 * Ported from a CSS 3D version (perspective, rotateY/rotateZ per line). The lines are
 * drawn as textured quads in WebGL with the same matrices, so the canvas, the PNG and
 * the MP4 match the CSS original; without WebGL an affine approximation is drawn.
 * Lengths are relative to the 1080 × 1350 reference frame (191.8 px type, 0.85 leading,
 * black on white, side captions); the defaults are a square, white-on-black variant.
 */
(function (global) {
  'use strict';

  const REF_W = 1080;
  const REF_H = 1350;

  const DEFAULTS = Object.freeze({
    text: 'Matthew\nMark\nLuke\nJohn\nActs\nRomans\n1 Corinthians\n2 Corinthians\nGalatians\nEphesians\nPhilippians\nColossians\n1 Thessalonians\n2 Thessalonians\n1 Timothy\n2 Timothy\nTitus\nPhilemon\nHebrews\nJames\n1 Peter\n2 Peter\n1 John\n2 John\n3 John\nJude\nRevelation', // the 27 books of the New Testament
    caption: '',
    width: 1080,
    height: 1080,
    fontFamily: 'Instrument Serif',
    fontWeight: 400,
    italic: true,
    fontSize: 120 / REF_W,     // × canvas width
    leading: 1,                // × font size
    tracking: 0,               // em
    captionSize: 24 / REF_W,   // × canvas width; 0 hides the captions
    seconds: 15,               // loop length
    passes: 2,                 // times the text goes by per loop
    turn: 80,                  // degrees a line is turned at the edge of the frame
    tilt: 5,                   // degrees of roll that goes with the turn
    drift: 0.11,               // sideways shift at full turn, × canvas width
    shrink: 0.82,              // scale at full turn
    reach: 1.38,               // how far past the frame edge the turn completes, in lines
    ease: 2.2,                 // curve of the turn: 1 = linear, higher = holds flat longer
    perspective: 1600 / REF_W, // camera distance, × canvas width
    background: '#000000',
    color: '#ffffff',
  });

  const clamp01 = (x) => Math.min(1, Math.max(0, x));
  const mod = (a, n) => ((a % n) + n) % n;
  const isAlt = (line) => /^\[.*\]$/.test(line); // a line in [brackets] uses the other style

  // Main style and the other one (roman ↔ italic); a font without italics stays roman.
  function styles(o) {
    const main = !!o.italic;
    return { main, alt: o.altItalicAvailable === false ? main : !main };
  }
  function fontString(o, size, italic) {
    return `${italic ? 'italic ' : ''}${Math.round(o.fontWeight || 400)} ${size}px "${o.fontFamily}", "Instrument Serif", serif`;
  }

  // Caption: parts in *asterisks* use the other style.
  function captionRuns(caption) {
    return String(caption || '').split('*').map((text, i) => ({ text, alt: i % 2 === 1 })).filter((r) => r.text);
  }

  function plan(ctx, input) {
    const o = { ...DEFAULTS, ...input };
    const W = o.width, H = o.height;
    const fontSize = o.fontSize * W;
    const pitch = fontSize * o.leading;
    const lines = String(o.text).split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length) lines.push(' ');
    const st = styles(o);
    // CSS centres the glyphs' content area in each line box (half-leading); match it.
    ctx.save();
    ctx.font = fontString(o, fontSize, st.main);
    const m = ctx.measureText('Hg');
    ctx.restore();
    const ascent = m.fontBoundingBoxAscent ?? fontSize * 0.9;
    const descent = m.fontBoundingBoxDescent ?? fontSize * 0.25;
    const period = lines.length * pitch;
    // Reference: thirteen rows centred in a box at y 21, h 1268 of a 1350 frame; row 0 starts two rows above.
    const phase = (H * (21 + 1268 / 2)) / REF_H - 6.5 * pitch + 2 * pitch;
    const turnFrom = H / 2 - pitch; // the turn starts where the middle two rows end
    const turnTo = -o.reach * pitch;
    return {
      o, W, H, fontSize, pitch, lines, st, ascent, descent, period, phase, turnFrom, turnTo,
      boxLeft: (52 / REF_W) * W, boxWidth: (964 / REF_W) * W,
      extraGap: Math.max(0, fontSize - pitch), // a turning line opens up to 100 % leading
      speed: (o.passes * period) / o.seconds,  // px per second
      duration: o.seconds,
    };
  }

  // ---------- geometry (CSS transform order) ----------
  function turnParams(p, side, k) {
    const o = p.o, s = side === 'rise' ? 1 : -1;
    return { k, rotY: s * o.turn * k, rotZ: s * o.tilt * k, dx: s * o.drift * p.W * k, scale: 1 - (1 - o.shrink) * k };
  }
  // Local point (u, v) of a line box → homogeneous screen point [X·w, Y·w, w].
  function project(p, line, u, v) {
    let x = u - p.boxWidth / 2, y = v, z = 0; // transform-origin: 50% 0
    for (const t of [line.exit, line.rise]) { // the rightmost CSS function applies first
      if (!t.k) continue;
      x *= t.scale; y *= t.scale; z *= t.scale;
      const a = (t.rotZ * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
      [x, y] = [x * ca - y * sa, x * sa + y * ca];
      const b = (t.rotY * Math.PI) / 180, cb = Math.cos(b), sb = Math.sin(b);
      [x, z] = [x * cb + z * sb, -x * sb + z * cb];
      x += t.dx;
    }
    x += p.boxLeft + p.boxWidth / 2;
    y += line.y;
    const cx = p.W / 2, cy = p.H / 2;
    const w = 1 - z / (p.o.perspective * p.W);
    return [x - cx + cx * w, y - cy + cy * w, w];
  }

  // Visible lines for time t, in paint order.
  function layout(p, time) {
    const { o, pitch, period, phase, H, turnFrom, turnTo } = p;
    const shift = mod(p.speed * time, period);
    const rise = (bottom) => clamp01((bottom - (H - turnFrom)) / (turnFrom - turnTo)) ** o.ease;
    const exit = (top) => clamp01((turnFrom - top) / (turnFrom - turnTo)) ** o.ease;
    const out = [];
    let leading = 0;
    const j0 = Math.floor((-2.5 * pitch - phase + shift) / pitch);
    for (let j = j0; j < j0 + 400; j++) {
      let y = phase + j * pitch - shift + leading;
      if (y > H + pitch) break;
      const k = rise(y + pitch);
      leading += p.extraGap * k;
      y += p.extraGap * k;
      const q = exit(y);
      if (q >= 0.999) continue;
      const text = p.lines[mod(j - 1, p.lines.length)]; // row 0 shows the last line, row 1 the first
      out.push({ text, alt: isAlt(text), y, rise: turnParams(p, 'rise', k), exit: turnParams(p, 'exit', q) });
    }
    return out;
  }

  // ---------- line textures ----------
  const SUPERSAMPLE = 2;
  const textures = new Map(); // key → { canvas, x0, y0, w, h, tex }
  function lineTexture(p, text, alt) {
    const italic = alt ? p.st.alt : p.st.main;
    const font = fontString(p.o, p.fontSize, italic);
    const key = `${font}|${p.o.tracking}|${p.pitch}|${text}`;
    let t = textures.get(key);
    if (t) return t;
    if (textures.size > 96) { textures.forEach((v) => gl && v.tex && gl.ctx.deleteTexture(v.tex)); textures.clear(); }
    const c = document.createElement('canvas');
    const g = c.getContext('2d');
    g.font = font;
    if ('letterSpacing' in g) g.letterSpacing = `${p.o.tracking * p.fontSize}px`;
    const padX = p.fontSize * 0.4, padY = p.fontSize * 0.6;
    const w = Math.ceil(g.measureText(text).width + 2 * padX);
    const h = Math.ceil(p.pitch + 2 * padY);
    c.width = w * SUPERSAMPLE; c.height = h * SUPERSAMPLE;
    g.scale(SUPERSAMPLE, SUPERSAMPLE);
    g.font = font;
    if ('letterSpacing' in g) g.letterSpacing = `${p.o.tracking * p.fontSize}px`;
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    const baseline = (p.pitch - (p.ascent + p.descent)) / 2 + p.ascent;
    g.fillText(text, w / 2, padY + baseline);
    t = { canvas: c, x0: p.boxWidth / 2 - w / 2, y0: -padY, w, h, tex: null };
    textures.set(key, t);
    return t;
  }

  // ---------- WebGL ----------
  let gl = null; // { canvas, ctx, prog, buf, loc, mip } or false when unavailable
  function initGL() {
    if (gl !== null) return gl;
    const canvas = document.createElement('canvas');
    const opts = { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: true };
    const ctx = canvas.getContext('webgl2', opts) || canvas.getContext('webgl', opts);
    if (!ctx) { gl = false; return gl; }
    const sh = (type, src) => { const s = ctx.createShader(type); ctx.shaderSource(s, src); ctx.compileShader(s); return s; };
    const prog = ctx.createProgram();
    ctx.attachShader(prog, sh(ctx.VERTEX_SHADER,
      'attribute vec3 a_pos; attribute vec2 a_uv; uniform vec2 u_size; varying vec2 v_uv;\n'
      + 'void main(){ v_uv = a_uv; gl_Position = vec4(2.0 * a_pos.x / u_size.x - a_pos.z, a_pos.z - 2.0 * a_pos.y / u_size.y, 0.0, a_pos.z); }'));
    ctx.attachShader(prog, sh(ctx.FRAGMENT_SHADER,
      'precision mediump float; uniform sampler2D u_tex; uniform vec3 u_color; varying vec2 v_uv;\n'
      + 'void main(){ float a = texture2D(u_tex, v_uv).a; gl_FragColor = vec4(u_color * a, a); }'));
    ctx.linkProgram(prog);
    if (!ctx.getProgramParameter(prog, ctx.LINK_STATUS)) { console.error('Turning loop: WebGL program failed', ctx.getProgramInfoLog(prog)); gl = false; return gl; }
    const loc = {
      pos: ctx.getAttribLocation(prog, 'a_pos'), uv: ctx.getAttribLocation(prog, 'a_uv'),
      size: ctx.getUniformLocation(prog, 'u_size'), color: ctx.getUniformLocation(prog, 'u_color'),
    };
    gl = { canvas, ctx, prog, buf: ctx.createBuffer(), loc, mip: typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext };
    canvas.addEventListener('webglcontextlost', () => { gl = false; textures.clear(); });
    return gl;
  }
  function uploadTexture(G, t) {
    const c = G.ctx;
    t.tex = c.createTexture();
    c.bindTexture(c.TEXTURE_2D, t.tex);
    c.pixelStorei(c.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    c.texImage2D(c.TEXTURE_2D, 0, c.RGBA, c.RGBA, c.UNSIGNED_BYTE, t.canvas);
    c.texParameteri(c.TEXTURE_2D, c.TEXTURE_WRAP_S, c.CLAMP_TO_EDGE);
    c.texParameteri(c.TEXTURE_2D, c.TEXTURE_WRAP_T, c.CLAMP_TO_EDGE);
    c.texParameteri(c.TEXTURE_2D, c.TEXTURE_MAG_FILTER, c.LINEAR);
    if (G.mip) { c.generateMipmap(c.TEXTURE_2D); c.texParameteri(c.TEXTURE_2D, c.TEXTURE_MIN_FILTER, c.LINEAR_MIPMAP_LINEAR); }
    else c.texParameteri(c.TEXTURE_2D, c.TEXTURE_MIN_FILTER, c.LINEAR);
  }
  const hexRGB = (hex) => { const n = parseInt(String(hex).replace('#', ''), 16) || 0; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };

  function drawLinesGL(G, p, list) {
    const c = G.ctx;
    if (G.canvas.width !== p.W || G.canvas.height !== p.H) { G.canvas.width = p.W; G.canvas.height = p.H; }
    c.viewport(0, 0, p.W, p.H);
    c.clearColor(0, 0, 0, 0);
    c.clear(c.COLOR_BUFFER_BIT);
    c.useProgram(G.prog);
    c.enable(c.BLEND);
    c.blendFunc(c.ONE, c.ONE_MINUS_SRC_ALPHA);
    c.uniform2f(G.loc.size, p.W, p.H);
    c.uniform3fv(G.loc.color, hexRGB(p.o.color));
    c.bindBuffer(c.ARRAY_BUFFER, G.buf);
    c.enableVertexAttribArray(G.loc.pos);
    c.enableVertexAttribArray(G.loc.uv);
    c.vertexAttribPointer(G.loc.pos, 3, c.FLOAT, false, 20, 0);
    c.vertexAttribPointer(G.loc.uv, 2, c.FLOAT, false, 20, 12);
    for (const line of list) {
      const t = lineTexture(p, line.text, line.alt);
      if (!t.tex) uploadTexture(G, t);
      c.bindTexture(c.TEXTURE_2D, t.tex);
      const corners = [[0, 0], [1, 0], [0, 1], [1, 1]];
      const data = new Float32Array(20);
      corners.forEach(([a, b], i) => {
        data.set(project(p, line, t.x0 + a * t.w, t.y0 + b * t.h), i * 5);
        data.set([a, b], i * 5 + 3);
      });
      c.bufferData(c.ARRAY_BUFFER, data, c.STREAM_DRAW);
      c.drawArrays(c.TRIANGLE_STRIP, 0, 4);
    }
  }

  // Without WebGL: each line drawn with the affine transform through three projected corners.
  function drawLines2D(ctx, p, list) {
    for (const line of list) {
      const t = lineTexture(p, line.text, line.alt);
      const pt = (a, b) => { const [x, y, w] = project(p, line, t.x0 + a * t.w, t.y0 + b * t.h); return [x / w, y / w]; };
      const [o0, o1, o2] = [pt(0, 0), pt(1, 0), pt(0, 1)];
      const s = 1 / SUPERSAMPLE;
      ctx.save();
      ctx.setTransform((o1[0] - o0[0]) / t.w * s, (o1[1] - o0[1]) / t.w * s, (o2[0] - o0[0]) / t.h * s, (o2[1] - o0[1]) / t.h * s, o0[0], o0[1]);
      ctx.drawImage(tinted(t, p.o.color), 0, 0);
      ctx.restore();
    }
  }
  function tinted(t, color) {
    if (t.tintColor === color) return t.tint;
    t.tint = t.tint || document.createElement('canvas');
    t.tint.width = t.canvas.width; t.tint.height = t.canvas.height;
    const g = t.tint.getContext('2d');
    g.drawImage(t.canvas, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, t.tint.width, t.tint.height);
    t.tintColor = color;
    return t.tint;
  }

  function drawCaptions(ctx, p) {
    const runs = captionRuns(p.o.caption);
    const size = p.o.captionSize * p.W;
    if (!runs.length || size < 1) return;
    const fonts = runs.map((r) => fontString(p.o, size, r.alt ? p.st.alt : p.st.main));
    const widths = runs.map((r, i) => { ctx.font = fonts[i]; return ctx.measureText(r.text).width; });
    const total = widths.reduce((a, b) => a + b, 0);
    ctx.font = fonts[0];
    const m = ctx.measureText('Hg');
    const baseline = ((m.fontBoundingBoxAscent ?? size * 0.9) - (m.fontBoundingBoxDescent ?? size * 0.25)) / 2;
    ctx.fillStyle = p.o.color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const [x, angle] of [[(55 / REF_W) * p.W, -Math.PI / 2], [(1025 / REF_W) * p.W, Math.PI / 2]]) {
      ctx.save();
      ctx.translate(x, p.H / 2);
      ctx.rotate(angle);
      let cx = -total / 2;
      runs.forEach((r, i) => { ctx.font = fonts[i]; ctx.fillText(r.text, cx, baseline); cx += widths[i]; });
      ctx.restore();
    }
  }

  function renderAt(ctx, p, time) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = p.o.background;
    ctx.fillRect(0, 0, p.W, p.H);
    if (p.o.paintBackground) p.o.paintBackground(ctx, p.W, p.H); // an uploaded image or video, from app.js
    const list = layout(p, time);
    const G = initGL();
    if (G) { drawLinesGL(G, p, list); ctx.drawImage(G.canvas, 0, 0); } else drawLines2D(ctx, p, list);
    drawCaptions(ctx, p);
    ctx.restore();
  }

  // A brief for an AI coding agent that rebuilds this animation with these settings.
  function prompt(o, p) {
    const f = (v) => +v.toFixed(3);
    const plus = (v) => (v < 0 ? `− ${f(-v)}` : `+ ${f(v)}`); // "+ 3" or "− 3"
    const gap = p.extraGap > 0.001
      ? ` A rising row also opens up: it moves down by ${f(p.extraGap)} px × k, and every row below it moves down by the same amount (accumulate it as you go down the column).`
      : '';
    return [
      '## Motion: "Turning loop"',
      'An endless column of lines scrolls up at a steady speed. Each line turns in 3D as it rises in at the bottom and keeps turning the same way as it leaves at the top, so only the middle lines face the camera. Seamless loop.',
      '',
      '### Column',
      `- Lines: the text split on newlines, trimmed, empty lines dropped (${p.lines.length} lines), repeated forever. A line written in [brackets] uses the other style (${p.st.main ? 'roman' : 'italic'}); the rest are ${p.st.main ? 'italic' : 'roman'}. Lines never wrap.`,
      `- Row pitch P = ${f(p.pitch)} px (font size ${f(p.fontSize)} px × ${o.leading}). Each line box is ${f(p.boxWidth)} px wide, left edge at x = ${f(p.boxLeft)} px, text centred in it; inside the P-tall box the glyphs are placed as CSS does (content area centred: baseline = (P − (ascent + descent)) / 2 + ascent, font-box ascent/descent).`,
      `- Scroll: shift = (${o.passes} × ${p.lines.length} × P / ${o.seconds} s × t) mod (${p.lines.length} × P). Row j (integer) has y = j × P ${plus(p.phase)} − shift${gap ? ', plus the extra gap of the turning rows above it (below)' : ''}; it shows line (j − 1) mod ${p.lines.length}. Draw rows from j = floor((shift − 2.5P ${plus(-p.phase)}) / P) down until y > height + P.`,
      '',
      '### Turn',
      `- Rise (bottom): k = clamp((y + P − (height − A)) / (A − B), 0, 1) ^ ${o.ease} with A = height/2 − P = ${f(p.turnFrom)} px and B = −${o.reach} × P = ${f(p.turnTo)} px.${gap}`,
      `- Exit (top): q = clamp((A − y) / (A − B), 0, 1) ^ ${o.ease}, using the row\'s final y. Skip a row once q ≥ 0.999.`,
      `- Each line box gets this CSS transform (transform-origin: 50% 0, i.e. top centre of the box), with the column having perspective ${f(o.perspective * p.W)} px and perspective-origin at the frame centre:`,
      `  translate3d(0, y, 0) translate3d(${f(o.drift * p.W)}·k px, 0, 0) rotateY(${o.turn}·k deg) rotateZ(${o.tilt}·k deg) scale(1 − ${f(1 - o.shrink)}·k) translate3d(−${f(o.drift * p.W)}·q px, 0, 0) rotateY(−${o.turn}·q deg) rotateZ(−${o.tilt}·q deg) scale(1 − ${f(1 - o.shrink)}·q)`,
      '- Rows are painted top to bottom with no depth test. CSS 3D on DOM elements is the simplest faithful build; on a canvas, draw each line as a texture on a quad with the same 4×4 matrices (e.g. WebGL) so the perspective is exact.',
      '',
      '### Captions',
      o.caption && o.captionSize > 0
        ? `- The caption "${o.caption.replace(/\*/g, '')}" (parts written in *asterisks* in the other style) at ${f(o.captionSize * p.W)} px, centred vertically, rotated −90° centred at x = ${f(55 / REF_W * p.W)} px and rotated +90° centred at x = ${f(1025 / REF_W * p.W)} px.`
        : '- None.',
    ].join('\n');
  }

  const secs = (d) => (v) => `${v.toFixed(d)}s`;
  const deg = (v) => `${Math.round(v)}°`;

  const template = {
    id: 'turning-loop',
    name: 'Turning loop',
    description: 'An endless column of lines: each one turns in at the bottom and turns away at the top. Seamless loop.',
    DEFAULTS, plan, renderAt, prompt,
    altStyle: true, // needs the font's roman and italic
    lineCount: (p) => p.lines.length,
    panel: [
      { title: 'Text', open: true, detail: (p) => `${p.lines.length} ${p.lines.length === 1 ? 'line' : 'lines'}`, controls: [
        { type: 'textarea', key: 'text', label: 'One line per row; the column repeats them. A line in [brackets] uses the other style (roman ↔ italic).' },
        { type: 'input', key: 'caption', label: 'Side captions. Parts in *asterisks* use the other style; leave empty for none.' },
      ] },
      { title: 'Type', detail: (p) => `${Math.round(p.fontSize)} px`, reset: ['fontSize', 'leading', 'tracking', 'captionSize'], controls: [
        { type: 'font' },
        { type: 'slider', key: 'fontSize', label: 'Size', min: 0.05, max: 0.3, step: 0.001, fmt: (v, s) => `${Math.round(v * s.width)}` },
        { type: 'slider', key: 'leading', label: 'Line height', min: 0.6, max: 1.6, step: 0.01, fmt: (v) => v.toFixed(2) },
        { type: 'slider', key: 'tracking', label: 'Tracking', min: -0.08, max: 0.1, step: 0.001, fmt: (v) => v.toFixed(3) },
        { type: 'slider', key: 'captionSize', label: 'Caption size', min: 0, max: 0.05, step: 0.0005, fmt: (v, s) => (v ? `${Math.round(v * s.width)}` : 'Off') },
      ] },
      { title: 'Motion', detail: (p) => `${p.duration.toFixed(1)} s loop`, reset: ['seconds', 'passes', 'turn', 'tilt', 'drift', 'shrink', 'reach', 'ease', 'perspective'], controls: [
        { type: 'slider', key: 'seconds', label: 'Loop length', min: 3, max: 60, step: 0.5, fmt: secs(1) },
        { type: 'slider', key: 'passes', label: 'Passes per loop', min: 1, max: 6, step: 1, fmt: (v) => String(v) },
        { type: 'slider', key: 'turn', label: 'Turn', min: 0, max: 90, step: 1, fmt: deg },
        { type: 'slider', key: 'tilt', label: 'Roll', min: -20, max: 20, step: 0.5, fmt: deg },
        { type: 'slider', key: 'drift', label: 'Drift', min: -0.3, max: 0.3, step: 0.005, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'slider', key: 'shrink', label: 'Scale at edge', min: 0.3, max: 1.2, step: 0.01, fmt: (v) => `${Math.round(v * 100)}%` },
        { type: 'slider', key: 'reach', label: 'Turn reach', min: 0.3, max: 4, step: 0.01, fmt: (v) => `${v.toFixed(2)} lines` },
        { type: 'slider', key: 'ease', label: 'Turn curve', min: 1, max: 4, step: 0.05, fmt: (v) => v.toFixed(2) },
        { type: 'slider', key: 'perspective', label: 'Camera distance', min: 0.5, max: 4, step: 0.01, fmt: (v, s) => `${Math.round(v * s.width)}` },
      ] },
    ],
  };
  (global.KineticTemplates = global.KineticTemplates || []).push(template);
})(window);
