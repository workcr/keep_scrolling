// Liquid Glass Strokes — prototype.
// Draw lines; each becomes a body of liquid glass that keeps the drawing's
// shape while swells, droplets and light move along it.
//
// How it renders: every frame, each stroke is stamped as soft Gaussian dots
// along its path into a small field canvas (additive, so crossing strokes
// blend like metaballs). The glass shader reads that field as a height map
// (edge, slope, thickness) and refracts and lights the background through
// it. Animation only changes the stamps' sizes and the droplets' positions,
// so the drawing itself never moves. Everything repeats exactly once per
// loop, so recordings can loop seamlessly.

const CANVAS_PRESETS = [
  ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
  ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
  ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
  ['Facebook / LinkedIn link preview — 1200 × 630', 1200, 630],
  ['YouTube thumbnail — 1280 × 720', 1280, 720],
  ['X feed / 16:9 — 1600 × 900', 1600, 900],
  ['Pinterest standard pin — 1000 × 1500', 1000, 1500]
];

const FIELD_MAX_EDGE = 720;      // field canvas resolution (long edge)
const SPRITE_SIZE = 96;          // Gaussian stamp texture, sigma = size / 8
const LIGHT_LEVELS = 16;         // stamp variants carrying the light-flow phase
const STROKE_PEAK = 0.2;         // field added by one stroke stamp at its centre
const DROP_PEAK = 0.6;           // droplets and end caps stand alone, so stronger
const THRESHOLD = 0.2;           // field value at the glass edge
const STAMP_SPACING = 0.9;       // stamp distance in sigmas (smooth below ~1.5)
// Field on a stroke's centre line: STROKE_PEAK * sqrt(2π) / STAMP_SPACING.
const CENTER_FIELD = STROKE_PEAK * Math.sqrt(2 * Math.PI) / STAMP_SPACING;
// Edge distance from the centre line in sigmas, so a stroke of half-width w
// uses sigma = w / STROKE_EDGE.
const STROKE_EDGE = Math.sqrt(2 * Math.log(CENTER_FIELD / THRESHOLD));
const DROP_EDGE = Math.sqrt(2 * Math.log(DROP_PEAK / THRESHOLD));

const VERT = `
precision highp float;
attribute vec3 aPosition;
attribute vec2 aTexCoord;
uniform mat4 uModelViewMatrix;
uniform mat4 uProjectionMatrix;
varying vec2 vTexCoord;
void main() {
  vTexCoord = aTexCoord;
  gl_Position = uProjectionMatrix * uModelViewMatrix * vec4(aPosition, 1.0);
}
`;

const FRAG = `
precision highp float;
varying vec2 vTexCoord;
uniform sampler2D uField;
uniform sampler2D uBackground;
uniform vec2 uResolution;
uniform vec2 uFieldTexel;
uniform float uThreshold;
uniform float uCenter;
uniform float uLens;
uniform float uRefraction;
uniform float uDispersion;
uniform float uHighlight;
uniform float uAbsorption;
uniform float uLightFlow;

const vec3 KEY_LIGHT = vec3(-0.45, 0.65, 0.62);

float fieldAt(vec2 uv) {
  return texture2D(uField, uv).r;
}

// Rounded profile: steep at the edge, flat on the centre line, higher where
// strokes overlap.
float heightAt(vec2 uv) {
  float x = (fieldAt(uv) - uThreshold) / (uCenter - uThreshold);
  return sqrt(clamp(x, 0.0, 2.4));
}

vec3 backgroundAt(vec2 uv) {
  return texture2D(uBackground, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
}

// A small studio: a soft key box top left, a strip light right, dim surround.
vec3 environment(vec3 direction) {
  float softbox = smoothstep(0.8, 0.97, dot(direction, normalize(KEY_LIGHT)));
  float strip = smoothstep(0.9, 0.985, dot(direction, normalize(vec3(0.78, -0.3, 0.55)))) * 0.55;
  float surround = 0.04 + 0.1 * clamp(direction.y * 0.5 + 0.5, 0.0, 1.0);
  float horizon = pow(1.0 - abs(direction.z), 6.0) * (0.55 + 0.45 * clamp(direction.y + 0.6, 0.0, 1.0));
  return vec3(surround + softbox + strip + horizon);
}

void main() {
  vec2 uv = vTexCoord;
  vec4 field = texture2D(uField, uv);
  vec3 background = backgroundAt(uv);

  // Edge: distance to the threshold in screen pixels, for antialiasing.
  vec2 dx = vec2(uFieldTexel.x, 0.0);
  vec2 dy = vec2(0.0, uFieldTexel.y);
  vec2 fieldSlope = vec2(fieldAt(uv + dx) - fieldAt(uv - dx), fieldAt(uv + dy) - fieldAt(uv - dy)) * 0.5;
  float texelsPerPixel = 1.0 / (uFieldTexel.x * uResolution.x);
  float edgeDistance = (field.r - uThreshold) / max(length(fieldSlope), 1e-5) / texelsPerPixel;
  float coverage = clamp(edgeDistance + 0.5, 0.0, 1.0);
  if (coverage <= 0.0) {
    gl_FragColor = vec4(background, 1.0);
    return;
  }

  // Surface normal from the height map, measured over a small disc so the
  // field's 8-bit steps don't show as grain (screen y points up for lighting).
  vec2 heightSlope = vec2(0.0);
  for (int ring = 1; ring <= 2; ring++) {
    vec2 step = uFieldTexel * (float(ring) * 1.25);
    float weight = 1.0 / (float(ring) * 2.5);
    heightSlope.x += (heightAt(uv + vec2(step.x, 0.0)) - heightAt(uv - vec2(step.x, 0.0))) * weight;
    heightSlope.y += (heightAt(uv + vec2(0.0, step.y)) - heightAt(uv - vec2(0.0, step.y))) * weight;
    vec2 diagonal = step * 0.7071;
    float a = heightAt(uv + diagonal) - heightAt(uv - diagonal);
    float b = heightAt(uv + vec2(diagonal.x, -diagonal.y)) - heightAt(uv + vec2(-diagonal.x, diagonal.y));
    heightSlope += vec2(a + b, a - b) * 0.7071 * weight * 0.5;
  }
  heightSlope /= 1.5 * 1.5;
  vec3 normal = normalize(vec3(-heightSlope.x * uLens, heightSlope.y * uLens, 1.0));
  float thickness = heightAt(uv);

  // Refraction: the background seen through the glass, bent by the slope,
  // split slightly per channel.
  vec2 bend = vec2(normal.x, -normal.y) * -uRefraction * (0.35 + 0.65 * min(thickness, 1.4));
  vec3 transmitted = vec3(
    backgroundAt(uv + bend * (1.0 - uDispersion)).r,
    backgroundAt(uv + bend).g,
    backgroundAt(uv + bend * (1.0 + uDispersion)).b);
  transmitted *= exp(-vec3(0.85, 0.92, 1.0) * uAbsorption * thickness);

  // Light flow: the field's green channel carries a phase along each stroke.
  float flow = clamp(field.g / max(field.r, 0.004), 0.0, 1.0);
  float lightAmount = mix(1.0, 0.2 + 1.6 * flow, uLightFlow);

  float facing = clamp(normal.z, 0.0, 1.0);
  float fresnel = 0.04 + 0.96 * pow(1.0 - facing, 4.0);
  vec3 reflected = environment(reflect(vec3(0.0, 0.0, -1.0), normal)) * lightAmount;
  vec3 halfVector = normalize(normalize(KEY_LIGHT) + vec3(0.0, 0.0, 1.0));
  float specular = pow(max(dot(normal, halfVector), 0.0), 140.0) * lightAmount;
  float rim = pow(1.0 - facing, 3.0);

  vec3 glass = mix(transmitted, reflected, clamp(fresnel * uHighlight, 0.0, 0.95));
  glass += vec3(specular) * 1.2 * uHighlight;
  glass += vec3(0.85, 0.9, 1.0) * rim * 0.45 * uHighlight * mix(1.0, lightAmount, 0.5);
  gl_FragColor = vec4(mix(background, glass, coverage), 1.0);
}
`;

let canvasRenderer, glassShader, backgroundLayer, fieldLayer;
let strokeSprites = [], dropSprite;
let strokes = [], activeStroke = null;
let thicknessSlider, swellSlider, breathingSlider, dropletSlider, lightFlowSlider, loopSlider;
let organicSlider, endSwellSlider, lensSlider, refractionSlider, dispersionSlider, highlightSlider, absorptionSlider;
let backgroundSelect, canvasPresetSelect, canvasSizeLabel, drawHint;
let loopStartMillis = 0;

function setup() {
  pixelDensity(1);
  canvasRenderer = createCanvas(1080, 1080, WEBGL);
  canvasRenderer.parent('ks-stage');
  canvasRenderer.elt.setAttribute('aria-label', 'Drawing canvas: draw lines to make liquid glass strokes');
  fitCanvasPreview();
  if (window.ResizeObserver) new ResizeObserver(fitCanvasPreview).observe(document.getElementById('ks-stage'));
  noStroke();
  noiseSeed(7);
  glassShader = createShader(VERT, FRAG);
  createSprites();
  createLayers();
  createControls();
  rebuildBackground();
  addExampleDrawing();
  attachDrawing();
}

function draw() {
  const loopSeconds = Number(loopSlider.value());
  const phase = ((millis() - loopStartMillis) / 1000 / loopSeconds) % 1;
  renderField(phase);
  shader(glassShader);
  glassShader.setUniform('uField', fieldLayer);
  glassShader.setUniform('uBackground', backgroundLayer);
  glassShader.setUniform('uResolution', [width, height]);
  glassShader.setUniform('uFieldTexel', [1 / fieldLayer.width, 1 / fieldLayer.height]);
  glassShader.setUniform('uThreshold', THRESHOLD);
  glassShader.setUniform('uCenter', CENTER_FIELD);
  glassShader.setUniform('uLens', 4 + Number(lensSlider.value()) * 28);
  glassShader.setUniform('uRefraction', Number(refractionSlider.value()));
  glassShader.setUniform('uDispersion', Number(dispersionSlider.value()));
  glassShader.setUniform('uHighlight', Number(highlightSlider.value()));
  glassShader.setUniform('uAbsorption', Number(absorptionSlider.value()));
  glassShader.setUniform('uLightFlow', Number(lightFlowSlider.value()));
  rect(-width / 2, -height / 2, width, height);
}

// ---------------------------------------------------------------------------
// Canvas

function fitCanvasPreview() {
  if (!canvasRenderer || !canvasRenderer.elt) return;
  const stage = document.getElementById('ks-stage');
  const styles = getComputedStyle(stage);
  const availableWidth = stage.clientWidth - parseFloat(styles.paddingLeft) - parseFloat(styles.paddingRight);
  const availableHeight = stage.clientHeight - parseFloat(styles.paddingTop) - parseFloat(styles.paddingBottom);
  if (availableWidth <= 0 || availableHeight <= 0) return;
  const scale = Math.min(availableWidth / width, availableHeight / height);
  canvasRenderer.elt.style.width = Math.floor(width * scale) + 'px';
  canvasRenderer.elt.style.height = Math.floor(height * scale) + 'px';
}

function createLayers() {
  if (backgroundLayer) backgroundLayer.remove();
  if (fieldLayer) fieldLayer.remove();
  backgroundLayer = createGraphics(width, height);
  const fieldScale = Math.min(1, FIELD_MAX_EDGE / Math.max(width, height));
  fieldLayer = createGraphics(Math.max(2, Math.round(width * fieldScale)), Math.max(2, Math.round(height * fieldScale)));
  fieldLayer.pixelDensity(1);
}

function applyCanvasPreset() {
  const dimensions = canvasPresetSelect.value().split('x').map(Number);
  resizeCanvas(dimensions[0], dimensions[1]);
  fitCanvasPreview();
  createLayers();
  canvasSizeLabel.html(dimensions[0] + ' × ' + dimensions[1]);
  rebuildBackground();
}

// ---------------------------------------------------------------------------
// Strokes. Points are stored relative to the canvas centre in units of its
// shorter side, so a drawing keeps its shape when the format changes.

function minDimension() {
  return Math.min(width, height);
}

function toCanvas(point) {
  return { x: width / 2 + point.u * minDimension(), y: height / 2 + point.v * minDimension() };
}

function canvasPointFromEvent(event) {
  const bounds = canvasRenderer.elt.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width * width;
  const y = (event.clientY - bounds.top) / bounds.height * height;
  // Pens report pressure; mice report 0.5 while pressed.
  const pressure = event.pointerType === 'pen' && event.pressure > 0 ? event.pressure : 0.5;
  return { u: (x - width / 2) / minDimension(), v: (y - height / 2) / minDimension(), p: pressure };
}

function attachDrawing() {
  const element = canvasRenderer.elt;
  element.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    element.setPointerCapture(event.pointerId);
    activeStroke = { points: [canvasPointFromEvent(event)], seed: Math.random() * 1000, path: null };
    strokes.push(activeStroke);
    updateDrawHint();
  });
  element.addEventListener('pointermove', event => {
    if (!activeStroke) return;
    const events = event.getCoalescedEvents ? event.getCoalescedEvents() : [event];
    events.forEach(sample => {
      const point = canvasPointFromEvent(sample);
      const last = activeStroke.points[activeStroke.points.length - 1];
      // Keep points at least ~2 canvas pixels apart.
      if (Math.hypot(point.u - last.u, point.v - last.v) * minDimension() < 2) return;
      activeStroke.points.push(point);
      activeStroke.path = null;
    });
  });
  const finish = () => { activeStroke = null; };
  element.addEventListener('pointerup', finish);
  element.addEventListener('pointercancel', finish);
  document.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      undoStroke();
    }
  });
}

function undoStroke() {
  strokes.pop();
  activeStroke = null;
  updateDrawHint();
}

function clearStrokes() {
  strokes = [];
  activeStroke = null;
  updateDrawHint();
}

// Smoothed path in canvas pixels: resampled every 3 px, then averaged, with
// arc length and pressure per point. Cached until the stroke changes.
function strokePath(stroke) {
  if (stroke.path && stroke.path.width === width && stroke.path.height === height) return stroke.path;
  const raw = stroke.points.map(point => Object.assign(toCanvas(point), { p: point.p }));
  const spacing = 3;
  const resampled = [raw[0]];
  let carry = 0;
  for (let index = 1; index < raw.length; index++) {
    const from = raw[index - 1], to = raw[index];
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    let position = spacing - carry;
    while (position <= length) {
      const t = position / length;
      resampled.push({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t, p: from.p + (to.p - from.p) * t });
      position += spacing;
    }
    carry = length - (position - spacing);
  }
  if (raw.length > 1) resampled.push(raw[raw.length - 1]);
  // Moving average (window 9) takes out hand jitter, keeps the ends fixed.
  const smoothed = resampled.map((point, index) => {
    const window = Math.min(4, index, resampled.length - 1 - index);
    let x = 0, y = 0, p = 0;
    for (let offset = -window; offset <= window; offset++) {
      const neighbour = resampled[index + offset];
      x += neighbour.x; y += neighbour.y; p += neighbour.p;
    }
    const count = window * 2 + 1;
    return { x: x / count, y: y / count, p: p / count };
  });
  let arc = 0;
  smoothed.forEach((point, index) => {
    if (index > 0) arc += Math.hypot(point.x - smoothed[index - 1].x, point.y - smoothed[index - 1].y);
    point.s = arc;
  });
  stroke.path = { points: smoothed, length: arc, width, height };
  return stroke.path;
}

// Position, direction and pressure at arc length s (points are ~3 px apart).
function samplePath(path, s, cursor) {
  const points = path.points;
  let index = cursor.index;
  while (index < points.length - 2 && points[index + 1].s < s) index++;
  while (index > 0 && points[index].s > s) index--;
  cursor.index = index;
  const a = points[index], b = points[Math.min(index + 1, points.length - 1)];
  const span = b.s - a.s;
  const t = span > 0 ? Math.min(1, Math.max(0, (s - a.s) / span)) : 0;
  const dxPath = b.x - a.x, dyPath = b.y - a.y;
  const segment = Math.hypot(dxPath, dyPath) || 1;
  return { x: a.x + dxPath * t, y: a.y + dyPath * t, p: a.p + (b.p - a.p) * t, tx: dxPath / segment, ty: dyPath / segment };
}

// ---------------------------------------------------------------------------
// Field

// Gaussian stamps. Red carries the field; green carries field × light level,
// so green / red in the shader is the light-flow phase.
function createSprites() {
  const makeSprite = (peak, light) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SPRITE_SIZE;
    const context = canvas.getContext('2d');
    const image = context.createImageData(SPRITE_SIZE, SPRITE_SIZE);
    const sigma = SPRITE_SIZE / 8;
    const middle = (SPRITE_SIZE - 1) / 2;
    for (let y = 0; y < SPRITE_SIZE; y++) {
      for (let x = 0; x < SPRITE_SIZE; x++) {
        const gaussian = Math.exp(-((x - middle) ** 2 + (y - middle) ** 2) / (2 * sigma * sigma));
        const offset = (y * SPRITE_SIZE + x) * 4;
        image.data[offset] = Math.round(255 * peak * gaussian);
        image.data[offset + 1] = Math.round(255 * peak * gaussian * light);
        image.data[offset + 2] = 0;
        image.data[offset + 3] = 255;
      }
    }
    context.putImageData(image, 0, 0);
    return canvas;
  };
  strokeSprites = Array.from({ length: LIGHT_LEVELS }, (_, level) => makeSprite(STROKE_PEAK, level / (LIGHT_LEVELS - 1)));
  dropSprite = makeSprite(DROP_PEAK, 0.5);
}

function stamp(context, sprite, x, y, sigma, scale) {
  const size = sigma * 8 * scale;
  context.drawImage(sprite, x * scale - size / 2, y * scale - size / 2, size, size);
}

function renderField(phase) {
  const context = fieldLayer.drawingContext;
  const scale = fieldLayer.width / width;
  context.globalCompositeOperation = 'source-over';
  context.fillStyle = '#000';
  context.fillRect(0, 0, fieldLayer.width, fieldLayer.height);
  context.globalCompositeOperation = 'lighter';
  const size = minDimension();
  const baseWidth = Number(thicknessSlider.value()) * size;
  const swell = Number(swellSlider.value());
  const breathing = 1 + Number(breathingSlider.value()) * 0.2 * Math.sin(phase * Math.PI * 2);
  const organic = Number(organicSlider.value());
  const endSwell = Number(endSwellSlider.value());
  const droplets = Number(dropletSlider.value());
  const swellWavelength = size * 0.2;
  const lightWavelength = size * 0.35;

  strokes.forEach(stroke => {
    const path = strokePath(stroke);
    const widthAt = (s, pressure) => {
      const organicWidth = 1 + organic * 0.5 * (noise(stroke.seed + s / (size * 0.09)) * 2 - 1);
      const swellWidth = 1 + swell * 0.45 * Math.sin((s / swellWavelength - phase) * Math.PI * 2);
      const pressureWidth = 0.45 + pressure * 1.1;
      return Math.max(1.5, baseWidth * organicWidth * swellWidth * pressureWidth * breathing);
    };

    // A tap, or a very short stroke: a single droplet.
    if (path.length < baseWidth * 0.6) {
      const point = path.points[0];
      const radius = baseWidth * (1 + endSwell * 0.4) * breathing * (1 + swell * 0.15 * Math.sin(phase * Math.PI * 2));
      stamp(context, dropSprite, point.x, point.y, radius / DROP_EDGE, scale);
      return;
    }

    // The stroke body: stamps every STAMP_SPACING sigmas along the path.
    const cursor = { index: 0 };
    let s = 0;
    while (s <= path.length) {
      const sample = samplePath(path, s, cursor);
      const halfWidth = widthAt(s, sample.p);
      const sigma = halfWidth / STROKE_EDGE;
      const light = 0.5 + 0.5 * Math.sin((s / lightWavelength - phase) * Math.PI * 2);
      stamp(context, strokeSprites[Math.round(light * (LIGHT_LEVELS - 1))], sample.x, sample.y, sigma, scale);
      s += Math.max(1, sigma * STAMP_SPACING);
    }

    // Swollen, rounded ends, like drops at the tips of the reference.
    [0, path.length].forEach(endS => {
      const sample = samplePath(path, endS, cursor);
      const radius = widthAt(endS, sample.p) * (1 + endSwell * 0.6);
      stamp(context, dropSprite, sample.x, sample.y, radius / DROP_EDGE * 0.85, scale);
    });

    // Droplets slide back and forth along the stroke, pull away from it and
    // merge back in, once per loop.
    const dropletCount = Math.round(droplets * path.length / (size * 0.12));
    for (let index = 0; index < dropletCount; index++) {
      const random = fractional(Math.sin(stroke.seed * 12.9898 + index * 78.233) * 43758.5453);
      const timing = fractional(random * 7.31);
      const angle = (phase + timing) * Math.PI * 2;
      const along = fractional(random + 0.07 * index) * path.length + Math.sin(angle) * size * 0.05;
      const sample = samplePath(path, Math.min(path.length, Math.max(0, along)), cursor);
      const bodyWidth = widthAt(Math.min(path.length, Math.max(0, along)), sample.p);
      const side = index % 2 === 0 ? 1 : -1;
      const reach = bodyWidth * (0.9 + 1.4 * Math.pow(0.5 + 0.5 * Math.cos(angle), 2));
      const radius = baseWidth * (0.22 + 0.22 * fractional(random * 3.7));
      stamp(context, dropSprite,
        sample.x - sample.ty * reach * side,
        sample.y + sample.tx * reach * side,
        radius / DROP_EDGE, scale);
    }
  });
  context.globalCompositeOperation = 'source-over';
}

function fractional(value) {
  return value - Math.floor(value);
}

// ---------------------------------------------------------------------------
// Backgrounds

function rebuildBackground() {
  const mode = backgroundSelect ? backgroundSelect.value() : 'black';
  backgroundLayer.push();
  backgroundLayer.clear();
  if (mode === 'type') drawAffirmationBackground(backgroundLayer);
  else if (mode === 'checker') drawTransparencyCheckerboard(backgroundLayer);
  else if (mode === 'white') backgroundLayer.background(255);
  else drawDarkBackground(backgroundLayer);
  backgroundLayer.pop();
  if (drawHint) drawHint.elt.classList.toggle('is-on-light', mode === 'white' || mode === 'checker');
}

// Near-black with faint grain and a soft glow, so the glass has something
// to bend (pure black would only show highlights).
function drawDarkBackground(target) {
  target.background(6);
  const context = target.drawingContext;
  const glow = context.createRadialGradient(width * 0.5, height * 0.45, 0, width * 0.5, height * 0.45, Math.max(width, height) * 0.7);
  glow.addColorStop(0, 'rgba(60, 60, 64, 1)');
  glow.addColorStop(1, 'rgba(6, 6, 6, 1)');
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
  target.noStroke();
  randomSeed(3);
  for (let index = 0; index < width * height / 900; index++) {
    target.fill(255, random(4, 16));
    target.rect(random(width), random(height), 1.5, 1.5);
  }
}

function drawTransparencyCheckerboard(target) {
  target.background(255);
  target.noStroke();
  const cell = max(10, min(width, height) / 44);
  for (let row = 0; row < ceil(height / cell) + 1; row++) {
    for (let column = 0; column < ceil(width / cell) + 1; column++) {
      target.fill((row + column) % 2 === 0 ? '#ffffff' : '#d1d3d4');
      target.rect(column * cell, row * cell, cell + 0.5, cell + 0.5);
    }
  }
}

function drawAffirmationBackground(target) {
  target.background(0);
  target.fill(255);
  target.noStroke();
  target.textFont('Octagrid CR');
  target.textAlign(LEFT, TOP);
  const referenceSize = 1080;
  const scaleFactor = max(width / referenceSize, height / referenceSize);
  const originX = (width - referenceSize * scaleFactor) * 0.5;
  const originY = (height - referenceSize * scaleFactor) * 0.5;
  [['Affirmation', 70], ['Detectably', 260], ['Mysterious', 455], ['Affiliations', 650], ['Goldfishes', 845]].forEach(([text, y]) => {
    let fontSize = 190 * scaleFactor;
    target.textSize(fontSize);
    const targetWidth = 930 * scaleFactor;
    const measuredWidth = target.textWidth(text);
    if (measuredWidth > targetWidth) {
      fontSize *= targetWidth / measuredWidth;
      target.textSize(fontSize);
    }
    target.text(text, originX + 58 * scaleFactor, originY + y * scaleFactor);
  });
}

// ---------------------------------------------------------------------------
// A starting drawing, so the page opens on something alive. Clear removes it.

function addExampleDrawing() {
  const line = (count, pointAt) => ({
    seed: Math.random() * 1000,
    path: null,
    points: Array.from({ length: count }, (_, index) => Object.assign(pointAt(index / (count - 1)), { p: 0.5 }))
  });
  // A looping script line, a crossing bar and two droplets.
  strokes.push(line(220, t => {
    const angle = t * Math.PI * 2 * 1.15 - 0.4;
    return {
      u: -0.33 + t * 0.66 + 0.11 * Math.sin(angle * 2.0),
      v: 0.05 + 0.16 * Math.cos(angle * 2.0) * (0.6 + 0.4 * Math.sin(t * Math.PI))
    };
  }));
  strokes.push(line(40, t => ({ u: -0.05 + t * 0.2, v: -0.2 + t * 0.03 + 0.02 * Math.sin(t * Math.PI) })));
  strokes.push({ seed: 11, path: null, points: [{ u: 0.3, v: -0.24, p: 0.5 }] });
  strokes.push({ seed: 12, path: null, points: [{ u: -0.36, v: 0.26, p: 0.35 }] });
}

// ---------------------------------------------------------------------------
// Interface (same building blocks as Surface Refractive Metaballs).

function onClick(element, handler) {
  element.elt.addEventListener('click', handler);
  return element;
}

function textButton(parentElement, label, handler, className) {
  const button = createButton(label).parent(parentElement);
  button.elt.type = 'button';
  if (className) button.addClass(className);
  return onClick(button, handler);
}

function slug(text) {
  return 'ks-' + String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '');
}

function section(parentElement, title, options = {}) {
  const root = createElement('section').parent(parentElement).addClass('ks-section');
  const header = createDiv().parent(root).addClass('ks-section-header');
  const heading = createElement('h2').parent(header).addClass('ks-section-title');
  const bodyId = 'ks-section-' + slug(title);
  const toggle = createButton(title).parent(heading).addClass('ks-section-toggle');
  toggle.elt.type = 'button';
  toggle.attribute('aria-controls', bodyId);
  if (options.detail) options.detail(header);
  if (options.resettable) {
    textButton(header, 'Reset', () => {
      root.elt.querySelectorAll('.ks-control-row').forEach(row => row.ksReset && row.ksReset());
    }, 'ks-link-button ks-section-reset').attribute('aria-label', 'Reset ' + title.toLowerCase() + ' settings');
  }
  createSpan('').parent(header).addClass('ks-section-chevron').attribute('aria-hidden', 'true');
  const body = createDiv().parent(root).addClass('ks-section-body').id(bodyId);
  const inner = createDiv().parent(body).addClass('ks-section-inner');
  const setOpen = isOpen => {
    root.elt.classList.toggle('is-open', isOpen);
    toggle.attribute('aria-expanded', String(isOpen));
  };
  toggle.elt.addEventListener('click', () => setOpen(!root.elt.classList.contains('is-open')));
  setOpen(Boolean(options.open));
  return inner;
}

function field(parentElement, label) {
  const root = createDiv().parent(parentElement).addClass('ks-field');
  createDiv(label).parent(root).addClass('ks-field-label');
  return root;
}

function formatValue(value, step) {
  const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0;
  return Number(value).toFixed(decimals);
}

function control(parentElement, label, low, high, value, step, callback) {
  const id = slug(label);
  const row = createDiv().parent(parentElement).addClass('ks-control-row');
  createElement('label', label).parent(row).addClass('ks-control-label').attribute('for', id);
  const slider = createSlider(low, high, value, step).parent(row);
  slider.id(id);
  const output = createElement('output', formatValue(value, step)).parent(row).addClass('ks-control-value');
  output.attribute('for', id);
  const sync = () => {
    output.html(formatValue(slider.value(), step));
    slider.elt.style.setProperty('--fill', ((slider.value() - low) / (high - low) * 100) + '%');
  };
  slider.input(() => { sync(); if (callback) callback(); });
  row.elt.ksReset = () => { slider.value(value); sync(); if (callback) callback(); };
  row.elt.querySelector('label').addEventListener('dblclick', row.elt.ksReset);
  row.elt.querySelector('label').title = 'Double-click to reset';
  slider.row = row;
  sync();
  return slider;
}

function createPillSelect(parentElement, accessibleName) {
  const root = createDiv().parent(parentElement).addClass('ks-pill-select');
  const trigger = createButton('').parent(root).addClass('ks-pill-trigger');
  const selectedLabel = createSpan('').parent(trigger).addClass('ks-pill-label');
  createSpan('').parent(trigger).addClass('ks-pill-chevron').attribute('aria-hidden', 'true');
  const optionsPanel = createDiv().parent(root).addClass('ks-pill-options');
  const options = [];
  let currentValue = '';
  let changeHandler = null;
  trigger.elt.type = 'button';
  trigger.elt.setAttribute('aria-haspopup', 'listbox');
  trigger.elt.setAttribute('aria-expanded', 'false');
  if (accessibleName) trigger.elt.setAttribute('aria-label', accessibleName);
  optionsPanel.elt.setAttribute('role', 'listbox');

  function closeMenu(returnFocus) {
    if (!root.elt.classList.contains('is-open')) return;
    root.removeClass('is-open');
    trigger.elt.setAttribute('aria-expanded', 'false');
    if (returnFocus) trigger.elt.focus();
  }

  function openMenu() {
    document.querySelectorAll('.ks-pill-select.is-open').forEach(element => {
      if (element !== root.elt) element.classList.remove('is-open');
    });
    root.addClass('is-open');
    trigger.elt.setAttribute('aria-expanded', 'true');
    return options.find(option => option.value === currentValue) || options[0];
  }

  function selectValue(nextValue, announceChange) {
    const match = options.find(option => option.value === String(nextValue));
    if (!match) return;
    currentValue = match.value;
    selectedLabel.html(match.label);
    options.forEach(option => {
      const isSelected = option.value === currentValue;
      option.button.elt.setAttribute('aria-selected', String(isSelected));
      option.button.elt.classList.toggle('is-selected', isSelected);
    });
    closeMenu(announceChange);
    if (announceChange && changeHandler) changeHandler();
  }

  onClick(trigger, () => {
    if (root.elt.classList.contains('is-open')) closeMenu();
    else openMenu();
  });
  trigger.elt.addEventListener('keydown', event => {
    if (event.key === 'Escape') closeMenu();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const selectedOption = openMenu();
      if (selectedOption) selectedOption.button.elt.focus();
    }
  });
  optionsPanel.elt.addEventListener('keydown', event => {
    const index = options.findIndex(option => option.button.elt === document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); closeMenu(true); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = options[Math.max(0, Math.min(options.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))];
      if (next) next.button.elt.focus();
    }
  });
  document.addEventListener('click', event => {
    if (!root.elt.contains(event.target)) closeMenu();
  });

  const api = {
    option(label, value = label) {
      const optionValue = String(value);
      const optionButton = createButton(label).parent(optionsPanel).addClass('ks-pill-option');
      optionButton.elt.type = 'button';
      optionButton.elt.setAttribute('role', 'option');
      onClick(optionButton, () => selectValue(optionValue, true));
      options.push({ label, value: optionValue, button: optionButton });
      if (!currentValue) selectValue(optionValue, false);
      return api;
    },
    selected(value) { selectValue(value, false); return api; },
    value() { return currentValue; },
    changed(handler) { changeHandler = handler; return api; }
  };
  return api;
}

function updateDrawHint() {
  if (drawHint) drawHint.elt.classList.toggle('is-hidden', strokes.length > 0);
}

function createControls() {
  if (document.fonts && document.fonts.load) {
    document.fonts.load('190px "Octagrid CR"').then(() => {
      if (backgroundSelect && backgroundSelect.value() === 'type') rebuildBackground();
    }).catch(() => {});
  }
  drawHint = createDiv('Draw here').parent('ks-stage').addClass('ks-draw-hint is-hidden');
  drawHint.attribute('aria-hidden', 'true');
  const panel = select('#ks-panel');

  const header = createElement('header').parent(panel).addClass('ks-header');
  const title = createElement('h1', 'Liquid Glass Strokes').parent(header).addClass('ks-title');
  createSpan('Prototype').parent(title).addClass('ks-title-tag');
  createP('Draw with liquid glass. Strokes keep their shape while swells, droplets and light flow along them.').parent(header).addClass('ks-intro');

  const drawSection = section(panel, 'Draw', { open: true });
  createP('Drag on the canvas to draw; tap for a droplet. Undo with ⌘Z or Ctrl+Z.').parent(drawSection).addClass('ks-note');
  thicknessSlider = control(drawSection, 'Thickness', 0.008, 0.07, 0.03, 0.001);
  const drawButtons = createDiv().parent(drawSection).addClass('ks-export-buttons');
  textButton(drawButtons, 'Undo', undoStroke);
  textButton(drawButtons, 'Clear', clearStrokes);
  textButton(drawButtons, 'Example', () => { clearStrokes(); addExampleDrawing(); updateDrawHint(); });

  const motionSection = section(panel, 'Motion', { open: true, resettable: true });
  swellSlider = control(motionSection, 'Flowing swell', 0, 1, 0.5, 0.01);
  breathingSlider = control(motionSection, 'Breathing', 0, 1, 0, 0.01);
  dropletSlider = control(motionSection, 'Droplets', 0, 1, 0.35, 0.01);
  lightFlowSlider = control(motionSection, 'Light flow', 0, 1, 0.6, 0.01);
  loopSlider = control(motionSection, 'Loop length (s)', 2, 12, 6, 0.5, () => { loopStartMillis = millis(); });

  const glassSection = section(panel, 'Glass', { resettable: true });
  organicSlider = control(glassSection, 'Organic width', 0, 1, 0.5, 0.01);
  endSwellSlider = control(glassSection, 'End swell', 0, 1, 0.5, 0.01);
  lensSlider = control(glassSection, 'Lens height', 0, 1, 0.45, 0.01);
  refractionSlider = control(glassSection, 'Refraction', 0, 0.08, 0.03, 0.001);
  dispersionSlider = control(glassSection, 'Chromatic dispersion', 0, 0.4, 0.12, 0.01);
  highlightSlider = control(glassSection, 'Highlights', 0, 2, 1, 0.01);
  absorptionSlider = control(glassSection, 'Thickness absorption', 0, 2, 0.2, 0.01);

  const backgroundSection = section(panel, 'Background');
  backgroundSelect = createPillSelect(field(backgroundSection, 'Backdrop'), 'Background');
  backgroundSelect.option('Black', 'black');
  backgroundSelect.option('Typography', 'type');
  backgroundSelect.option('Checkerboard', 'checker');
  backgroundSelect.option('White', 'white');
  backgroundSelect.changed(rebuildBackground);

  const canvasSection = section(panel, 'Canvas', {
    detail: sectionHeader => { canvasSizeLabel = createSpan('1080 × 1080').parent(sectionHeader).addClass('ks-section-detail'); }
  });
  canvasPresetSelect = createPillSelect(field(canvasSection, 'Format'), 'Canvas format');
  CANVAS_PRESETS.forEach(preset => canvasPresetSelect.option(preset[0], preset[1] + 'x' + preset[2]));
  canvasPresetSelect.selected('1080x1080');
  canvasPresetSelect.changed(applyCanvasPreset);

  const exportSection = section(panel, 'Export');
  createP('PNG, MP4 and GIF export come after the prototype, with seamless loops.').parent(exportSection).addClass('ks-note');
}
