// Liquid Glass Strokes — prototype.
// Draw lines; each becomes a body of liquid glass that keeps the drawing's
// shape while swells, droplets and light move along it.
//
// How it renders: every frame, each stroke is laid down as soft Gaussian
// dots along its path into a floating-point field (summed, so crossing
// strokes melt together like metaballs). The field is packed at 16 bits into
// two small canvases: the field itself, and the local stroke width. The
// shader rebuilds the glass surface from them (a flattened round tube, like
// the metaballs' flattened spheres) and shades it with the same model as
// Surface Refractive Metaballs: same camera, refraction in and out through
// two surfaces, dispersion, absorption, Fresnel reflection, highlights and
// frost. Animation only changes widths and droplet positions, so the drawing
// never moves, and everything repeats once per loop.

const CANVAS_PRESETS = [
  ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
  ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
  ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
  ['Facebook / LinkedIn link preview — 1200 × 630', 1200, 630],
  ['YouTube thumbnail — 1280 × 720', 1280, 720],
  ['X feed / 16:9 — 1600 × 900', 1600, 900],
  ['Pinterest standard pin — 1000 × 1500', 1000, 1500]
];
const MAX_UPLOAD_EDGE = 4096;

const FIELD_MAX_EDGE = 640;      // field resolution (long edge)
const STAMP_SPACING = 1.25;      // dot spacing along a stroke, in sigmas
const STAMP_REACH = 3.5;         // dots are cut off this many sigmas out
// Field on a stroke's centre line for dots of strength 1.
const CENTER_FIELD = Math.sqrt(2 * Math.PI) / STAMP_SPACING;
const FIELD_RANGE = CENTER_FIELD * 4;   // packing range of the field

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
uniform sampler2D uWidth;
uniform sampler2D uBackground;
uniform sampler2D uFrostBackground;
uniform vec2 uResolution;
uniform vec2 uBackgroundSize;
uniform vec2 uFieldTexel;
uniform float uFieldRange;
uniform float uWidthRange;
uniform float uThreshold;
uniform float uLogRatio;
uniform float uIOR;
uniform float uDispersion;
uniform float uAbsorption;
uniform float uRoughness;
uniform float uFrost;
uniform float uDepth;
uniform float uLightFlow;

// The metaballs' camera: the canvas spans 2 * SCENE_SCALE scene units
// vertically at the z = 0 plane.
const float SCENE_SCALE = 3.15 / 2.45;

float unpack16(vec2 bytes) {
  return (bytes.x * 65280.0 + bytes.y * 255.0) / 65535.0;
}

float fieldAt(vec2 uv) {
  return unpack16(texture2D(uField, uv).rg) * uFieldRange;
}

// Height of the glass top above the background, in scene units. A single
// stroke's cross-section is a half ellipse (a flattened round tube); where
// strokes meet the field adds up and the glass swells a little.
float topAt(vec2 uv) {
  float field = fieldAt(uv);
  if (field <= uThreshold) return 0.0;
  float shape = log(field / uThreshold) / uLogRatio;
  float halfWidth = unpack16(texture2D(uWidth, uv).rg) * uWidthRange * (2.0 * SCENE_SCALE / uResolution.y);
  float sizeDepth = mix(0.78, 1.22, smoothstep(0.12, 0.32, halfWidth));
  float depthRatio = clamp(uDepth * sizeDepth, 0.12, 0.85);
  return halfWidth * depthRatio * sqrt(min(shape, 1.8));
}

vec2 coverUV(vec2 uv) {
  float canvasAspect = uResolution.x / uResolution.y;
  float textureAspect = uBackgroundSize.x / max(uBackgroundSize.y, 1.0);
  vec2 scale = vec2(1.0);
  if (textureAspect > canvasAspect) scale.x = canvasAspect / textureAspect;
  else scale.y = textureAspect / canvasAspect;
  return (uv - 0.5) * scale + 0.5;
}

vec3 backgroundAt(vec2 uv) {
  return texture2D(uBackground, coverUV(clamp(uv, vec2(0.001), vec2(0.999)))).rgb;
}

vec3 frostedBackgroundAt(vec2 uv) {
  return texture2D(uFrostBackground, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
}

vec2 refractedBackgroundUV(vec2 uv, vec3 cameraRight, vec3 cameraUp, vec3 originalRay, vec3 exitRay, vec3 entryPoint, vec3 exitPoint) {
  vec3 directionChange = exitRay - originalRay;
  vec3 volumeTravel = exitPoint - entryPoint;
  vec2 angularOffset = vec2(dot(directionChange, cameraRight), dot(directionChange, cameraUp));
  vec2 volumeOffset = vec2(dot(volumeTravel, cameraRight), dot(volumeTravel, cameraUp));
  return uv + angularOffset * 0.22 + volumeOffset * 0.12;
}

vec3 exitRefraction(vec3 incident, vec3 entryNormal, vec3 exitNormal, float ior) {
  vec3 insideRay = refract(incident, entryNormal, 1.0 / ior);
  vec3 outsideRay = refract(insideRay, -exitNormal, ior);
  if (dot(outsideRay, outsideRay) < 0.0001) outsideRay = reflect(insideRay, -exitNormal);
  return normalize(outsideRay);
}

// Outward normal of the glass top, in scene coordinates. Scene x runs
// against canvas x (the camera's right vector is -x); scene y runs with uv.y.
vec3 topNormal(vec2 uv, vec2 scenePerUV) {
  vec2 dx = vec2(uFieldTexel.x, 0.0);
  vec2 dy = vec2(0.0, uFieldTexel.y);
  float slopeX = (topAt(uv + dx) - topAt(uv - dx)) / (2.0 * uFieldTexel.x * scenePerUV.x);
  float slopeY = (topAt(uv + dy) - topAt(uv - dy)) / (2.0 * uFieldTexel.y * scenePerUV.y);
  return normalize(vec3(-slopeX, -slopeY, 1.0));
}

void main() {
  vec2 uv = vTexCoord;
  vec3 background = backgroundAt(uv);

  // Edge coverage from the field's distance to the threshold, in pixels.
  float field = fieldAt(uv);
  vec2 dx = vec2(uFieldTexel.x, 0.0);
  vec2 dy = vec2(0.0, uFieldTexel.y);
  vec2 fieldSlope = vec2(fieldAt(uv + dx) - fieldAt(uv - dx), fieldAt(uv + dy) - fieldAt(uv - dy)) * 0.5;
  float pixelsPerTexel = uFieldTexel.x * uResolution.x;
  float edgeDistance = (field - uThreshold) / max(length(fieldSlope), 1e-6) * pixelsPerTexel;
  float coverage = clamp(edgeDistance + 0.5, 0.0, 1.0);
  if (coverage <= 0.0) {
    gl_FragColor = vec4(background, 1.0);
    return;
  }

  vec2 centered = (uv * 2.0 - 1.0) * vec2(uResolution.x / uResolution.y, 1.0);
  vec3 rayOrigin = vec3(0.0, 0.12, 3.15);
  vec3 forward = normalize(vec3(0.0) - rayOrigin);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
  vec3 up = cross(forward, right);
  vec3 rayDirection = normalize(centered.x * right + centered.y * up + 2.45 * forward);
  vec2 scenePerUV = vec2(-2.0 * SCENE_SCALE * uResolution.x / uResolution.y, 2.0 * SCENE_SCALE);

  // Entry on the glass top, above where this pixel's ray meets the backdrop.
  vec3 floorPoint = rayOrigin + rayDirection * (-rayOrigin.z / rayDirection.z);
  float top = topAt(uv);
  vec3 entryPoint = vec3(floorPoint.xy, top);
  vec3 entryNormal = topNormal(uv, scenePerUV);

  // Through the body to the mirrored underside (the metaballs' lower half).
  vec3 insideRay = refract(rayDirection, entryNormal, 1.0 / uIOR);
  if (dot(insideRay, insideRay) < 0.0001) insideRay = reflect(rayDirection, entryNormal);
  float thickness = 2.0 * top / max(-insideRay.z, 0.25);
  vec3 exitPoint = entryPoint + insideRay * thickness;
  vec2 exitUV = uv + (exitPoint.xy - entryPoint.xy) / scenePerUV;
  vec3 exitTop = topNormal(exitUV, scenePerUV);
  vec3 exitNormal = topAt(exitUV) > 0.0 ? vec3(exitTop.xy, -exitTop.z) : vec3(entryNormal.xy, -entryNormal.z);

  float redIOR = max(1.001, uIOR - uDispersion);
  vec3 redRay = exitRefraction(rayDirection, entryNormal, exitNormal, redIOR);
  vec3 greenRay = exitRefraction(rayDirection, entryNormal, exitNormal, uIOR);
  vec3 blueRay = exitRefraction(rayDirection, entryNormal, exitNormal, uIOR + uDispersion);
  vec2 redUV = refractedBackgroundUV(uv, right, up, rayDirection, redRay, entryPoint, exitPoint);
  vec2 greenUV = refractedBackgroundUV(uv, right, up, rayDirection, greenRay, entryPoint, exitPoint);
  vec2 blueUV = refractedBackgroundUV(uv, right, up, rayDirection, blueRay, entryPoint, exitPoint);
  vec3 transmitted = vec3(backgroundAt(redUV).r, backgroundAt(greenUV).g, backgroundAt(blueUV).b);
  float pathLength = clamp(thickness, 0.0, 3.0);
  float frostAmount = smoothstep(0.0, 1.0, uFrost);
  if (uFrost > 0.0) transmitted = vec3(
    frostedBackgroundAt(redUV).r,
    frostedBackgroundAt(greenUV).g,
    frostedBackgroundAt(blueUV).b);
  transmitted *= exp(-vec3(0.78, 0.88, 1.0) * uAbsorption * pathLength);

  // Light flow: the field's blue channel carries a phase along each stroke.
  float flow = texture2D(uField, uv).b;
  float lightAmount = mix(1.0, 0.2 + 1.6 * flow, uLightFlow);

  vec3 viewDirection = normalize(-rayDirection);
  vec3 lightDirection = normalize(vec3(-0.55, 0.78, 0.62));
  vec3 halfVector = normalize(lightDirection + viewDirection);
  float normalView = clamp(dot(entryNormal, viewDirection), 0.0, 1.0);
  float f0 = pow((uIOR - 1.0) / (uIOR + 1.0), 2.0);
  float fresnel = f0 + (1.0 - f0) * pow(1.0 - normalView, 5.0);
  float materialRoughness = clamp(mix(uRoughness, 1.0, frostAmount * 0.82), 0.0, 1.0);
  float specular = pow(max(dot(entryNormal, halfVector), 0.0), mix(180.0, 18.0, materialRoughness));
  float broadHighlight = pow(max(dot(entryNormal, halfVector), 0.0), mix(28.0, 5.0, materialRoughness));
  float rim = pow(1.0 - normalView, 2.4);
  vec3 reflectedRay = reflect(rayDirection, entryNormal);
  vec2 reflectionOffset = vec2(dot(reflectedRay, right), dot(reflectedRay, up)) * 0.08;
  vec3 reflected = backgroundAt(uv + reflectionOffset);
  if (uFrost > 0.0) reflected = frostedBackgroundAt(uv + reflectionOffset);
  vec3 glass = mix(transmitted, reflected, clamp(fresnel, 0.0, 0.92));
  glass += vec3(1.0, 1.02, 1.06) * specular * mix(0.35, 1.5, fresnel) * mix(1.0, 0.48, frostAmount) * lightAmount;
  glass += vec3(0.55, 0.72, 0.95) * broadHighlight * fresnel * mix(0.26, 0.52, frostAmount) * lightAmount;
  glass += vec3(0.7, 0.82, 1.0) * rim * fresnel * 0.34 * lightAmount;
  gl_FragColor = vec4(mix(background, glass, coverage), 1.0);
}
`;

let canvasRenderer, glassShader, backgroundLayer, fieldLayer, widthLayer;
let uploadedTexture = null, uploadedVideo = null;
let frostLayer, frostInputLayer, frostCache = null, backgroundRevision = 0;
let fieldSum, widthSum, lightSum, fieldImage, widthImage, rowWeights, columnWeights;
let strokes = [], activeStroke = null;
let thicknessSlider, organicSlider, endSwellSlider;
let swellSlider, breathingSlider, dropletSlider, lightFlowSlider, loopSlider;
let depthSlider, mergeSlider, iorSlider, dispersionSlider, absorptionSlider, roughnessSlider, frostSlider;
let backgroundSelect, canvasPresetSelect, canvasSizeLabel, drawHint;
let uploadName, uploadRemoveButton, backgroundFileInput, backgroundStatus;
let loopStartMillis = 0;
let exportPhase = null, exportInProgress = false;
let loopsSelect, exportLengthNote, frameRateSelect, exportStatus, downloadLink, openLink, exportButtons = [];
const GIF_WORKER_URL = '../liquid-glass/vendor/gif.worker.js';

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
  createLayers();
  createControls();
  rebuildBackground();
  addExampleDrawing();
  attachDrawing();
}

function draw() {
  const loopSeconds = Number(loopSlider.value());
  const phase = exportPhase !== null ? exportPhase % 1 : ((millis() - loopStartMillis) / 1000 / loopSeconds) % 1;
  const edge = mergeEdge();
  renderField(phase, edge);
  const backgroundSource = uploadedTexture || backgroundLayer;
  const frostTexture = prepareFrostTexture(backgroundSource);
  shader(glassShader);
  glassShader.setUniform('uField', fieldLayer);
  glassShader.setUniform('uWidth', widthLayer);
  glassShader.setUniform('uBackground', backgroundSource);
  glassShader.setUniform('uFrostBackground', frostTexture);
  glassShader.setUniform('uResolution', [width, height]);
  glassShader.setUniform('uBackgroundSize', textureDimensions(backgroundSource));
  glassShader.setUniform('uFieldTexel', [1 / fieldLayer.width, 1 / fieldLayer.height]);
  glassShader.setUniform('uFieldRange', FIELD_RANGE);
  glassShader.setUniform('uWidthRange', widthRange());
  glassShader.setUniform('uThreshold', CENTER_FIELD * Math.exp(-edge * edge / 2));
  glassShader.setUniform('uLogRatio', edge * edge / 2);
  glassShader.setUniform('uIOR', Number(iorSlider.value()));
  glassShader.setUniform('uDispersion', Number(dispersionSlider.value()));
  glassShader.setUniform('uAbsorption', Number(absorptionSlider.value()));
  glassShader.setUniform('uRoughness', Number(roughnessSlider.value()));
  glassShader.setUniform('uFrost', Number(frostSlider.value()));
  glassShader.setUniform('uDepth', Number(depthSlider.value()));
  glassShader.setUniform('uLightFlow', Number(lightFlowSlider.value()));
  rect(-width / 2, -height / 2, width, height);
  runAfterRenderCallbacks();
}

// Merge distance sets how far each stroke's soft field reaches past its
// visible edge, in sigmas: a short reach keeps strokes apart, a long one
// lets nearby strokes bridge and melt together.
function mergeEdge() {
  const merge = Number(mergeSlider.value());
  return 2.4 - (merge - 0.04) / (0.26 - 0.04) * 1.3;
}

function widthRange() {
  return minDimension() * 0.5;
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
  [backgroundLayer, fieldLayer, widthLayer].forEach(layer => layer && layer.remove());
  backgroundLayer = createGraphics(width, height);
  const fieldScale = Math.min(1, FIELD_MAX_EDGE / Math.max(width, height));
  const fieldWidth = Math.max(2, Math.round(width * fieldScale));
  const fieldHeight = Math.max(2, Math.round(height * fieldScale));
  fieldLayer = createGraphics(fieldWidth, fieldHeight);
  widthLayer = createGraphics(fieldWidth, fieldHeight);
  fieldLayer.pixelDensity(1);
  widthLayer.pixelDensity(1);
  const count = fieldWidth * fieldHeight;
  fieldSum = new Float32Array(count);
  widthSum = new Float32Array(count);
  lightSum = new Float32Array(count);
  fieldImage = fieldLayer.drawingContext.createImageData(fieldWidth, fieldHeight);
  widthImage = widthLayer.drawingContext.createImageData(fieldWidth, fieldHeight);
  rowWeights = new Float32Array(Math.max(fieldWidth, fieldHeight) + 2);
  columnWeights = new Float32Array(Math.max(fieldWidth, fieldHeight) + 2);
}

function applyCanvasPreset() {
  const dimensions = canvasPresetSelect.value().split('x').map(Number);
  resizeCanvas(dimensions[0], dimensions[1]);
  fitCanvasPreview();
  createLayers();
  frostCache = null;
  canvasSizeLabel.html(dimensions[0] + ' × ' + dimensions[1]);
  rebuildBackground();
}

// ---------------------------------------------------------------------------
// Field. Sums are kept in floating point, so the surface the shader derives
// from them is smooth; 8-bit sums made the highlights shimmer.

// One Gaussian dot at canvas position (x, y) with the given sigma (canvas
// pixels), strength, stroke half-width and light level.
function addDot(x, y, sigma, strength, halfWidth, light) {
  const fieldWidth = fieldLayer.width, fieldHeight = fieldLayer.height;
  const scale = fieldWidth / width;
  const centerX = x * scale, centerY = y * scale;
  const fieldSigma = Math.max(0.35, sigma * scale);
  const reach = fieldSigma * STAMP_REACH;
  const left = Math.max(0, Math.floor(centerX - reach)), right = Math.min(fieldWidth - 1, Math.ceil(centerX + reach));
  const topRow = Math.max(0, Math.floor(centerY - reach)), bottomRow = Math.min(fieldHeight - 1, Math.ceil(centerY + reach));
  if (left > right || topRow > bottomRow) return;
  const falloff = -1 / (2 * fieldSigma * fieldSigma);
  for (let column = left; column <= right; column++) {
    const distance = column + 0.5 - centerX;
    columnWeights[column - left] = Math.exp(distance * distance * falloff);
  }
  for (let row = topRow; row <= bottomRow; row++) {
    const distance = row + 0.5 - centerY;
    rowWeights[row - topRow] = strength * Math.exp(distance * distance * falloff);
  }
  for (let row = topRow; row <= bottomRow; row++) {
    const rowWeight = rowWeights[row - topRow];
    if (rowWeight < 1e-5) continue;
    let index = row * fieldWidth + left;
    for (let column = left; column <= right; column++, index++) {
      const value = rowWeight * columnWeights[column - left];
      fieldSum[index] += value;
      widthSum[index] += value * halfWidth;
      lightSum[index] += value * light;
    }
  }
}

function renderField(phase, edge) {
  fieldSum.fill(0);
  widthSum.fill(0);
  lightSum.fill(0);
  const size = minDimension();
  const baseWidth = Number(thicknessSlider.value()) * size;
  const swell = Number(swellSlider.value());
  const breathingAmount = Number(breathingSlider.value());
  const breathing = 1 + breathingAmount * 0.2 * Math.sin(phase * Math.PI * 2);
  const organic = Number(organicSlider.value());
  const endSwell = Number(endSwellSlider.value());
  const droplets = Number(dropletSlider.value());
  const swellWavelength = size * 0.2;
  const lightWavelength = size * 0.35;

  strokes.forEach(stroke => {
    const path = strokePath(stroke);
    // Each end has a calm zone, three tip widths long, where nothing
    // moves; past it, swell and light flow fade in over one wavelength. At a
    // tip a travelling wave has nowhere to go, so it would only pump the
    // rounded end and flash its highlights in place.
    const tipRadius = baseWidth * (1 + endSwell * 0.45);
    const calmLength = Math.min(tipRadius * 3, path.length / 2);
    const fadeLength = swellWavelength;
    const motionEnvelope = s => smootherStep((Math.min(s, path.length - s) - calmLength) / fadeLength);
    const stillWidthAt = (s, pressure) => {
      const organicWidth = 1 + organic * 0.5 * (noise(stroke.seed + s / (size * 0.09)) * 2 - 1);
      return Math.max(1.5, baseWidth * organicWidth * (0.45 + pressure * 1.1));
    };
    const widthAt = (s, pressure) => {
      const organicWidth = 1 + organic * 0.5 * (noise(stroke.seed + s / (size * 0.09)) * 2 - 1);
      const swellWidth = 1 + swell * 0.45 * motionEnvelope(s) * Math.sin((s / swellWavelength - phase) * Math.PI * 2);
      const pressureWidth = 0.45 + pressure * 1.1;
      return Math.max(1.5, baseWidth * organicWidth * swellWidth * pressureWidth * breathing);
    };
    const lightAt = s => 0.5 + 0.5 * motionEnvelope(s) * Math.sin((s / lightWavelength - phase) * Math.PI * 2);

    // A tap, or a very short stroke: a single droplet.
    if (path.length < baseWidth * 0.6) {
      const point = path.points[0];
      const radius = baseWidth * (1 + endSwell * 0.4) * breathing * (1 + swell * 0.15 * Math.sin(phase * Math.PI * 2));
      addDot(point.x, point.y, radius / edge, CENTER_FIELD, radius, 0.5);
      return;
    }

    // The stroke body: dots along the path. Their positions come from the
    // still (unanimated) width at its thinnest point in the loop and are
    // pinned to both ends, so they never move: the animation only changes
    // their sizes. Dots that shifted with the swell made the tips pulse.
    const cursor = { index: 0 };
    const thinnest = (1 - swell * 0.45) * (1 - breathingAmount * 0.2);
    const positions = [0];
    for (let s = 0; s < path.length;) {
      const sample = samplePath(path, s, cursor);
      s += Math.max(1, stillWidthAt(s, sample.p) * thinnest / edge * STAMP_SPACING);
      positions.push(s);
    }
    const stretch = path.length / positions[positions.length - 1];
    positions.forEach(position => {
      const s = position * stretch;
      const sample = samplePath(path, s, cursor);
      const halfWidth = widthAt(s, sample.p);
      addDot(sample.x, sample.y, halfWidth / edge, 1, halfWidth, lightAt(s));
    });

    // Swollen, rounded ends, like drops at the tips of a brush line.
    [0, path.length].forEach(endS => {
      const sample = samplePath(path, endS, cursor);
      const radius = widthAt(endS, sample.p) * (1 + endSwell * 0.45);
      addDot(sample.x, sample.y, radius / edge, CENTER_FIELD * 0.9, radius, lightAt(endS));
    });

    // Droplets slide back and forth along the stroke, pull away from it and
    // merge back in, once per loop.
    // They stay out of the calm zones, so they never dent a tip.
    const dropletSpan = path.length - 2 * (calmLength + size * 0.05 + tipRadius);
    const dropletCount = dropletSpan > 0 ? Math.round(droplets * dropletSpan / (size * 0.12)) : 0;
    for (let index = 0; index < dropletCount; index++) {
      const random = fractional(Math.sin(stroke.seed * 12.9898 + index * 78.233) * 43758.5453);
      const timing = fractional(random * 7.31);
      const angle = (phase + timing) * Math.PI * 2;
      const along = path.length / 2 + (fractional(random + 0.07 * index) - 0.5) * dropletSpan + Math.sin(angle) * size * 0.05;
      const sample = samplePath(path, along, cursor);
      const bodyWidth = widthAt(along, sample.p);
      const side = index % 2 === 0 ? 1 : -1;
      const reach = bodyWidth * (0.9 + 1.4 * Math.pow(0.5 + 0.5 * Math.cos(angle), 2));
      const radius = baseWidth * (0.22 + 0.22 * fractional(random * 3.7));
      addDot(sample.x - sample.ty * reach * side, sample.y + sample.tx * reach * side,
        radius / edge, CENTER_FIELD, radius, lightAt(along));
    }
  });
  packField();
}

// Field and width go out at 16 bits (high byte in red, low byte in green;
// linear filtering of both bytes still interpolates the value correctly).
function packField() {
  const fieldData = fieldImage.data, widthData = widthImage.data;
  const range = widthRange();
  for (let index = 0, offset = 0; index < fieldSum.length; index++, offset += 4) {
    const value = fieldSum[index];
    const packedField = Math.min(65535, Math.round(value / FIELD_RANGE * 65535));
    fieldData[offset] = packedField >> 8;
    fieldData[offset + 1] = packedField & 255;
    fieldData[offset + 3] = 255;
    if (value > 1e-6) {
      fieldData[offset + 2] = Math.round(Math.min(1, lightSum[index] / value) * 255);
      const packedWidth = Math.min(65535, Math.round(widthSum[index] / value / range * 65535));
      widthData[offset] = packedWidth >> 8;
      widthData[offset + 1] = packedWidth & 255;
    } else {
      fieldData[offset + 2] = 0;
      widthData[offset] = 0;
      widthData[offset + 1] = 0;
    }
    widthData[offset + 3] = 255;
  }
  fieldLayer.drawingContext.putImageData(fieldImage, 0, 0);
  widthLayer.drawingContext.putImageData(widthImage, 0, 0);
}

function smootherStep(value) {
  const t = Math.min(1, Math.max(0, value));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function fractional(value) {
  return value - Math.floor(value);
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
// Backgrounds (built-in ones, uploads and frost work as in Surface Refractive
// Metaballs).

function rebuildBackground() {
  backgroundRevision++;
  const mode = backgroundSelect ? backgroundSelect.value() : 'checker';
  backgroundLayer.push();
  backgroundLayer.clear();
  if (mode === 'type') drawAffirmationBackground(backgroundLayer);
  else if (mode === 'checker') drawTransparencyCheckerboard(backgroundLayer);
  else if (mode === 'white') backgroundLayer.background(255);
  else drawDarkBackground(backgroundLayer);
  backgroundLayer.pop();
  if (drawHint) drawHint.elt.classList.toggle('is-on-light', !uploadedTexture && (mode === 'white' || mode === 'checker'));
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
  const columns = ceil(width / cell) + 1;
  const rows = ceil(height / cell) + 1;
  Array.from({ length: rows }).forEach((_, row) => Array.from({ length: columns }).forEach((__, column) => {
    target.fill((row + column) % 2 === 0 ? '#ffffff' : '#d1d3d4');
    target.rect(column * cell, row * cell, cell + 0.5, cell + 0.5);
  }));
}

function drawAffirmationBackground(target) {
  target.background(0);
  target.fill(255);
  target.noStroke();
  target.textFont('Octagrid CR');
  target.textStyle(NORMAL);
  target.textAlign(LEFT, TOP);
  if ('fontKerning' in target.drawingContext) target.drawingContext.fontKerning = 'normal';
  if ('fontVariantLigatures' in target.drawingContext) {
    target.drawingContext.fontVariantLigatures = 'common-ligatures discretionary-ligatures contextual';
  }
  if (target.canvas && target.canvas.style) {
    target.canvas.style.fontFeatureSettings = '"liga" 1, "dlig" 1, "calt" 1';
    target.canvas.style.fontVariantLigatures = 'common-ligatures discretionary-ligatures contextual';
  }

  const referenceSize = 1080;
  const scaleFactor = max(width / referenceSize, height / referenceSize);
  const originX = (width - referenceSize * scaleFactor) * 0.5;
  const originY = (height - referenceSize * scaleFactor) * 0.5;
  const lines = [
    { text: 'Affirmation', y: 70, maxWidth: 930 },
    { text: 'Detectably', y: 260, maxWidth: 930 },
    { text: 'Mysterious', y: 455, maxWidth: 930 },
    { text: 'Affiliations', y: 650, maxWidth: 930 },
    { text: 'Goldfishes', y: 845, maxWidth: 930 }
  ];

  lines.forEach(line => {
    const targetWidth = line.maxWidth * scaleFactor;
    let fontSize = 190 * scaleFactor;
    target.textSize(fontSize);
    const measuredWidth = target.textWidth(line.text);
    if (measuredWidth > targetWidth) {
      fontSize *= targetWidth / measuredWidth;
      target.textSize(fontSize);
    }
    target.text(line.text, originX + 58 * scaleFactor, originY + line.y * scaleFactor);
  });
}

function textureDimensions(backgroundSource) {
  if (backgroundSource === uploadedVideo && uploadedVideo) return [uploadedVideo.elt.videoWidth || width, uploadedVideo.elt.videoHeight || height];
  return [backgroundSource.width || width, backgroundSource.height || height];
}

// Cache static backdrops; refresh video frames. Blur before refraction so
// every texture lookup sees a continuous image, without sparse-sample echoes.
function prepareFrostTexture(source) {
  const amount = Number(frostSlider.value());
  if (amount <= 0) return source;
  const scale = Math.min(1, 512 / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale));
  const h = Math.max(2, Math.round(height * scale));
  const media = source.canvas || source.elt || source;
  const dimensions = textureDimensions(source);
  if (source === uploadedVideo && (!media.videoWidth || media.readyState < 2)) return backgroundLayer;
  const stamp = source === uploadedVideo ? media.currentTime : backgroundRevision;
  const key = [amount, w, h, dimensions[0], dimensions[1], stamp].join(':');
  if (frostCache && frostCache.source === source && frostCache.key === key) return frostLayer;
  if (!frostLayer || frostLayer.width !== w || frostLayer.height !== h) {
    if (frostLayer) frostLayer.remove();
    if (frostInputLayer) frostInputLayer.remove();
    frostLayer = createGraphics(w, h);
    frostInputLayer = createGraphics(w, h);
    frostLayer.pixelDensity(1);
    frostInputLayer.pixelDensity(1);
  }
  const cover = Math.max(w / dimensions[0], h / dimensions[1]);
  const dw = dimensions[0] * cover, dh = dimensions[1] * cover;
  const input = frostInputLayer.drawingContext;
  input.clearRect(0, 0, w, h);
  input.drawImage(media, (w - dw) / 2, (h - dh) / 2, dw, dh);
  const sigma = Math.max(0.1, amount * amount * Math.min(w, h) * 0.075);
  const ctx = frostLayer.drawingContext;
  ctx.clearRect(0, 0, w, h);
  if (canvasBlurSupported()) {
    ctx.save();
    ctx.filter = 'blur(' + sigma + 'px)';
    // Sum the disjoint tiles' blurred coverage without source-over seams.
    ctx.globalCompositeOperation = 'lighter';
    // Extend edge pixels beyond the viewport to avoid dark blur borders.
    const pad = Math.ceil(sigma * 4);
    const tile = frostInputLayer.canvas;
    [0, 1, 2].forEach(y => [0, 1, 2].forEach(x => {
      const sx = x === 0 ? 0 : x === 1 ? 0 : w - 1;
      const sy = y === 0 ? 0 : y === 1 ? 0 : h - 1;
      ctx.drawImage(tile, sx, sy, x === 1 ? w : 1, y === 1 ? h : 1,
        x === 0 ? -pad : x === 1 ? 0 : w,
        y === 0 ? -pad : y === 1 ? 0 : h,
        x === 1 ? w : pad, y === 1 ? h : pad);
    }));
    ctx.restore();
  } else {
    // Without canvas filters (Safari), p5's filter(BLUR) costs seconds per
    // slider step; a three-pass box blur approximates the same Gaussian.
    const image = input.getImageData(0, 0, w, h);
    boxBlurImage(image.data, w, h, sigma);
    ctx.putImageData(image, 0, 0);
  }
  frostCache = { source, key };
  return frostLayer;
}

// Some browsers expose ctx.filter but ignore it: blur one white pixel and
// check that it spread.
let canvasBlurResult = null;
function canvasBlurSupported() {
  if (canvasBlurResult !== null) return canvasBlurResult;
  canvasBlurResult = false;
  try {
    const probe = document.createElement('canvas');
    probe.width = probe.height = 9;
    const probeContext = probe.getContext('2d', { willReadFrequently: true });
    if (!('filter' in probeContext)) return false;
    const dot = document.createElement('canvas');
    dot.width = dot.height = 9;
    const dotContext = dot.getContext('2d');
    dotContext.fillStyle = '#fff';
    dotContext.fillRect(4, 4, 1, 1);
    probeContext.filter = 'blur(2px)';
    probeContext.drawImage(dot, 0, 0);
    canvasBlurResult = probeContext.getImageData(2, 4, 1, 1).data[3] > 0;
  } catch (error) {
    canvasBlurResult = false;
  }
  return canvasBlurResult;
}

// Gaussian approximated by three box blurs (Kovesi), edges clamped.
function boxBlurImage(pixels, w, h, sigma) {
  const passes = 3;
  const ideal = Math.sqrt(12 * sigma * sigma / passes + 1);
  let lower = Math.floor(ideal);
  if (lower % 2 === 0) lower--;
  const upper = lower + 2;
  const lowerCount = Math.round((12 * sigma * sigma - passes * lower * lower - 4 * passes * lower - 3 * passes) / (-4 * lower - 4));
  const scratch = new Uint8ClampedArray(pixels.length);
  for (let pass = 0; pass < passes; pass++) {
    const radius = ((pass < lowerCount ? lower : upper) - 1) / 2;
    if (radius < 1) continue;
    boxBlurLine(pixels, scratch, w, h, radius, 4, w * 4);
    boxBlurLine(scratch, pixels, h, w, radius, w * 4, 4);
  }
}

// Running-sum box blur along one axis: `count` samples per line, `step`
// bytes between samples, `lineStep` bytes between lines.
function boxBlurLine(source, target, count, lines, radius, step, lineStep) {
  const r = Math.min(radius, count - 1);
  const span = 2 * r + 1;
  for (let line = 0; line < lines; line++) {
    const start = line * lineStep;
    const last = start + (count - 1) * step;
    for (let channel = 0; channel < 4; channel++) {
      let sum = source[start + channel] * (r + 1);
      for (let i = 1; i <= r; i++) sum += source[Math.min(start + i * step, last) + channel];
      for (let i = 0; i < count; i++) {
        target[start + i * step + channel] = sum / span;
        const add = Math.min(i + r + 1, count - 1);
        const remove = Math.max(i - r, 0);
        sum += source[start + add * step + channel] - source[start + remove * step + channel];
      }
    }
  }
}

function stopUploadedVideo() {
  if (!uploadedVideo) return;
  uploadedVideo.pause();
  uploadedVideo.remove();
  uploadedVideo = null;
}

// Uploads never leave the browser. Images are drawn into a buffer (capped at
// MAX_UPLOAD_EDGE, a safe WebGL texture size) from an object URL rather than
// through p5's loader, which fetches and so needs a looser connect-src.
function handleBackgroundUpload(file) {
  if (!file) return;
  const raw = file.file || file;
  const type = file.type || String(raw.type || '').split('/')[0];
  const showName = () => {
    uploadName.html(raw.name || 'Uploaded file');
    uploadRemoveButton.show();
    backgroundSelect.elt.parentElement.classList.add('is-inactive');
  };
  if (type === 'image') {
    const url = URL.createObjectURL(raw);
    const element = new Image();
    element.onload = () => {
      const scale = Math.min(1, MAX_UPLOAD_EDGE / Math.max(element.naturalWidth, element.naturalHeight));
      const imageWidth = Math.max(1, Math.round(element.naturalWidth * scale));
      const imageHeight = Math.max(1, Math.round(element.naturalHeight * scale));
      const buffer = createGraphics(imageWidth, imageHeight);
      buffer.pixelDensity(1);
      buffer.drawingContext.drawImage(element, 0, 0, imageWidth, imageHeight);
      URL.revokeObjectURL(url);
      stopUploadedVideo();
      if (uploadedTexture && uploadedTexture.remove && uploadedTexture !== uploadedVideo) uploadedTexture.remove();
      uploadedTexture = buffer;
      showName();
      setBackgroundStatus('Background: ' + (raw.name || 'image') + '.');
    };
    element.onerror = () => {
      URL.revokeObjectURL(url);
      setBackgroundStatus('That image could not be read. Try a JPG, PNG or WebP.');
    };
    element.src = url;
  } else if (type === 'video') {
    stopUploadedVideo();
    const url = URL.createObjectURL(raw);
    uploadedVideo = createVideo(url, () => uploadedVideo.loop());
    uploadedVideo.hide();
    uploadedVideo.elt.muted = true;
    uploadedVideo.elt.playsInline = true;
    uploadedVideo.elt.addEventListener('error', () => setBackgroundStatus('That video could not be played in this browser. Try an MP4 (H.264).'));
    uploadedTexture = uploadedVideo;
    showName();
    setBackgroundStatus('Background: ' + (raw.name || 'video') + '.');
  } else {
    setBackgroundStatus('Choose an image or a video file.');
  }
}

function useGeneratedBackground() {
  if (uploadedTexture && uploadedTexture !== uploadedVideo && uploadedTexture.remove) uploadedTexture.remove();
  uploadedTexture = null;
  stopUploadedVideo();
  uploadName.html('No file chosen');
  uploadRemoveButton.hide();
  backgroundSelect.elt.parentElement.classList.remove('is-inactive');
  if (backgroundFileInput) backgroundFileInput.elt.value = '';
}

// ---------------------------------------------------------------------------
// Export

// Exports render each frame at an exact place in the loop (not in real
// time), so MP4s and GIFs loop seamlessly whatever the computer's speed.
// Their length is a whole number of loops.
function exportLoops() {
  return Number(loopsSelect.value());
}

function exportDurationSeconds() {
  return exportLoops() * Number(loopSlider.value());
}

function durationLabel(seconds) {
  return (Number.isInteger(seconds) ? seconds : seconds.toFixed(1)) + ' s';
}

function setStatus(message) {
  if (exportStatus) exportStatus.html(message);
}

function setBackgroundStatus(message) {
  if (backgroundStatus) backgroundStatus.html(message);
}

// Finished exports are offered as a Download button the visitor clicks.
// Browsers block downloads a page starts on its own after a long task, and
// can remember that block for the site (Chrome "Automatic downloads",
// Safari "Allow downloads"), after which even clicked links do nothing.
// So the button saves through the browser's Save dialog where there is one
// (Chrome, Edge, Comet), which needs no download permission. Elsewhere
// (Safari) it downloads from the page around the tool, and "Open in new
// tab" shows the file to save from there. URLs are kept until the next
// export replaces them.
let downloadURL = null;
let pendingDownload = null;

function clearDownload() {
  if (downloadURL) URL.revokeObjectURL(downloadURL);
  downloadURL = null;
  pendingDownload = null;
  if (downloadLink) downloadLink.hide();
  if (openLink) openLink.hide();
}

function formatBytes(bytes) {
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function offerDownload(fileBlob, fileName, label, details) {
  clearDownload();
  downloadURL = URL.createObjectURL(fileBlob);
  pendingDownload = { blob: fileBlob, name: fileName, label };
  downloadLink.attribute('href', downloadURL);
  downloadLink.attribute('download', fileName);
  downloadLink.html('Download ' + label + ' (' + formatBytes(fileBlob.size) + ')');
  downloadLink.style('display', 'flex');
  openLink.attribute('href', downloadURL);
  openLink.style('display', 'block');
  const clickIsActive = navigator.userActivation ? navigator.userActivation.isActive : false;
  if (clickIsActive) {
    downloadLink.elt.click();
    setStatus(label + ' ready: ' + details + '.');
  } else {
    setStatus(label + ' ready: ' + details + '. Click Download to save it.');
    downloadLink.elt.focus({ preventScroll: true });
  }
}

// Safari ignores download links clicked inside an iframe, and this tool
// runs in one on the site. The page around it is the same origin, so the
// same click starts the download there.
function downloadFromTopPage(event) {
  if (window.top === window) return; // standalone: the link itself works
  let topDocument;
  try {
    topDocument = window.top.document;
  } catch (error) {
    return; // embedded elsewhere: leave it to the link
  }
  event.preventDefault();
  const topLink = topDocument.createElement('a');
  topLink.href = downloadURL;
  topLink.download = pendingDownload.name;
  topDocument.body.appendChild(topLink);
  topLink.click();
  topLink.remove();
}

async function saveDownload(event) {
  if (!pendingDownload) return;
  if (typeof window.showSaveFilePicker !== 'function') {
    downloadFromTopPage(event);
    return;
  }
  event.preventDefault();
  const { blob, name, label } = pendingDownload;
  const extension = name.slice(name.lastIndexOf('.'));
  const options = { suggestedName: name };
  if (blob.type) options.types = [{ description: label, accept: { [blob.type]: [extension] } }];
  try {
    const handle = await window.showSaveFilePicker(options);
    const writable = await handle.createWritable();
    await writable.write(blob);
    await writable.close();
    setStatus(label + ' saved as ' + handle.name + '.');
  } catch (error) {
    if (error.name === 'AbortError') return; // the visitor closed the dialog
    setStatus(label + ' could not be saved (' + error.message + '). Use Open in new tab and save it from there.');
  }
}

function exportFileBaseName() {
  return 'liquid-glass-strokes-' + width + 'x' + height;
}

// WebGL canvases are only readable right after a frame is drawn (the buffer
// is cleared once shown; Safari is strict about it). Exports register a
// callback that draw() runs after rendering.
let afterRenderCallbacks = [];
function afterRender(callback) {
  return new Promise((resolve, reject) => {
    afterRenderCallbacks.push(() => {
      try { resolve(callback()); } catch (error) { reject(error); }
    });
  });
}

function runAfterRenderCallbacks() {
  if (!afterRenderCallbacks.length) return;
  const callbacks = afterRenderCallbacks;
  afterRenderCallbacks = [];
  callbacks.forEach(callback => callback());
}

// p5's saveCanvas clicks a detached link and revokes its URL at once, which
// Safari drops; toBlob snapshots the canvas when called.
async function saveStillImage() {
  if (exportInProgress) return;
  clearDownload();
  try {
    const fileBlob = await afterRender(() => new Promise((resolve, reject) => {
      canvasRenderer.elt.toBlob(result => (result ? resolve(result) : reject(new Error('empty image'))), 'image/png');
    }));
    offerDownload(fileBlob, exportFileBaseName() + '.png', 'PNG', width + ' × ' + height + ' px');
  } catch (error) {
    setStatus('PNG could not be created (' + error.message + ').');
  }
}

// One export at a time: there is no cancel, so the buttons lock until done.
function setExporting(isExporting) {
  exportInProgress = isExporting;
  exportButtons.forEach(button => { button.elt.disabled = isExporting; });
}

async function recordMp4Video() {
  if (exportInProgress) return;
  const seconds = exportDurationSeconds();
  if (seconds === null) return;
  const framesPerSecond = Number(frameRateSelect.value());
  setExporting(true);
  clearDownload();
  try {
    const encoded = await encodeMp4(seconds, framesPerSecond);
    if (!encoded) await recordVideoFallback(canvasRenderer.elt, seconds, framesPerSecond);
  } catch (error) {
    // A WebCodecs failure (configuration, encoder) falls back to the
    // browser's own recorder.
    try {
      setStatus('MP4 encoder failed (' + error.message + '); recording with the browser instead…');
      await recordVideoFallback(canvasRenderer.elt, seconds, framesPerSecond);
    } catch (fallbackError) {
      setStatus('This browser could not record video (' + fallbackError.message + ').');
    }
  } finally {
    exportPhase = null;
    setExporting(false);
  }
}

// WebCodecs H.264 + mp4-muxer, frame by frame (exact timing, any length).
// Returns false when this browser cannot encode H.264 this way.
async function encodeMp4(seconds, framesPerSecond) {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined' || typeof Mp4Muxer === 'undefined') return false;
  const encodeWidth = width + (width % 2);
  const encodeHeight = height + (height % 2);
  const codecCandidates = ['avc1.42001f', 'avc1.4d001f', 'avc1.640028'];
  const supportResults = await Promise.all(codecCandidates.map(codec => VideoEncoder.isConfigSupported({ codec, width: encodeWidth, height: encodeHeight, bitrate: 12000000, framerate: framesPerSecond }).catch(() => ({ supported: false }))));
  const supportedIndex = supportResults.findIndex(result => result.supported);
  if (supportedIndex < 0) return false;

  const codec = codecCandidates[supportedIndex];
  const mp4Target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({
    target: mp4Target,
    video: { codec: 'avc', width: encodeWidth, height: encodeHeight },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset'
  });
  let encoderFailure = null;
  // Warm-up frames (the end of the loop, encoded first and discarded) let
  // the encoder's rate control settle, so the file's first frames match
  // the rest and the loop point doesn't flicker. Their decoder setup is
  // carried over to the first kept frame.
  let decoderMetadata = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      if (metadata && metadata.decoderConfig) decoderMetadata = metadata;
      if (chunk.timestamp < 0) return;
      muxer.addVideoChunk(chunk, decoderMetadata || metadata);
      decoderMetadata = null;
    },
    error: encodingError => { encoderFailure = encodingError; }
  });
  const bitrate = constrain(round(encodeWidth * encodeHeight * framesPerSecond * 0.18), 5000000, 40000000);
  encoder.configure({ codec, width: encodeWidth, height: encodeHeight, bitrate, framerate: framesPerSecond });

  const recordingCanvas = document.createElement('canvas');
  recordingCanvas.width = encodeWidth;
  recordingCanvas.height = encodeHeight;
  const recordingContext = recordingCanvas.getContext('2d', { alpha: false });
  const totalFrames = Math.max(1, round(seconds * framesPerSecond));

  setStatus('Recording MP4… 0%');
  const warmupFrames = Math.min(totalFrames, framesPerSecond);
  for (let frameNumber = -warmupFrames; frameNumber < totalFrames && !encoderFailure; frameNumber++) {
    exportPhase = (frameNumber + totalFrames) / totalFrames * exportLoops();
    await afterRender(() => {
      recordingContext.fillStyle = '#000';
      recordingContext.fillRect(0, 0, encodeWidth, encodeHeight);
      recordingContext.drawImage(canvasRenderer.elt, 0, 0, width, height);
    });
    const timestamp = round(frameNumber * 1000000 / framesPerSecond);
    const videoFrame = new VideoFrame(recordingCanvas, { timestamp, duration: round(1000000 / framesPerSecond) });
    encoder.encode(videoFrame, { keyFrame: frameNumber === -warmupFrames || frameNumber % (framesPerSecond * 2) === 0 });
    videoFrame.close();
    if (frameNumber >= 0 && frameNumber % max(1, framesPerSecond) === 0) setStatus('Recording MP4… ' + round(frameNumber / totalFrames * 100) + '%');
  }
  exportPhase = null;
  setStatus('Finishing MP4…');
  await encoder.flush();
  encoder.close();
  if (encoderFailure) throw encoderFailure;
  muxer.finalize();
  const padded = encodeWidth !== width || encodeHeight !== height ? ' (padded to even size)' : '';
  offerDownload(new Blob([mp4Target.buffer], { type: 'video/mp4' }), exportFileBaseName() + '.mp4', 'MP4',
    encodeWidth + ' × ' + encodeHeight + ' px, ' + durationLabel(seconds) + padded);
  return true;
}

// MediaRecorder records in real time; Safari produces MP4, others WebM.
async function recordVideoFallback(sourceCanvas, seconds, framesPerSecond) {
  if (typeof MediaRecorder === 'undefined' || !sourceCanvas.captureStream) {
    setStatus('This browser cannot record video. Try current Chrome, Edge or Safari.');
    return;
  }
  const mimeCandidates = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mimeType = mimeCandidates.find(candidate => MediaRecorder.isTypeSupported(candidate));
  if (!mimeType) {
    setStatus('No supported recording format was found in this browser.');
    return;
  }
  const chunks = [];
  const recorder = new MediaRecorder(sourceCanvas.captureStream(framesPerSecond), { mimeType, videoBitsPerSecond: 16000000 });
  recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
  const finished = new Promise(resolve => { recorder.onstop = resolve; });
  loopStartMillis = millis();
  recorder.start(250);
  setStatus(mimeType.includes('mp4') ? 'Recording MP4…' : 'Recording WebM (this browser cannot make MP4)…');
  await new Promise(resolve => setTimeout(resolve, seconds * 1000));
  recorder.stop();
  await finished;
  const extension = mimeType.includes('mp4') ? 'mp4' : 'webm';
  const fileBlob = new Blob(chunks, { type: mimeType.split(';')[0] });
  if (!fileBlob.size) {
    setStatus('The recording came out empty. Try again, or try another browser.');
    return;
  }
  offerDownload(fileBlob, exportFileBaseName() + '.' + extension, extension.toUpperCase(),
    width + ' × ' + height + ' px, ' + durationLabel(seconds));
}

async function recordGifImage() {
  if (exportInProgress) return;
  if (typeof GIF === 'undefined') {
    setStatus('GIF encoder did not load. Reload the page and try again.');
    return;
  }
  const seconds = exportDurationSeconds();
  if (seconds === null) return;
  setExporting(true);
  clearDownload();
  try {
    const gifRate = 12;
    const maximumEdge = 800;
    const scale = min(1, maximumEdge / max(width, height));
    const gifWidth = max(2, round(width * scale));
    const gifHeight = max(2, round(height * scale));
    const gifCanvas = document.createElement('canvas');
    gifCanvas.width = gifWidth;
    gifCanvas.height = gifHeight;
    const gifContext = gifCanvas.getContext('2d', { alpha: false, willReadFrequently: true });
    const gif = new GIF({ workers: 2, quality: 10, width: gifWidth, height: gifHeight, workerScript: GIF_WORKER_URL });
    const totalFrames = Math.max(1, round(seconds * gifRate));
    for (let frameNumber = 0; frameNumber < totalFrames; frameNumber++) {
      exportPhase = frameNumber / totalFrames * exportLoops();
      await afterRender(() => {
        gifContext.fillStyle = '#000';
        gifContext.fillRect(0, 0, gifWidth, gifHeight);
        gifContext.drawImage(canvasRenderer.elt, 0, 0, gifWidth, gifHeight);
      });
      gif.addFrame(gifContext, { copy: true, delay: round(1000 / gifRate) });
      // Let the page breathe between frames.
      await new Promise(resolve => setTimeout(resolve, 0));
      setStatus('Capturing GIF… ' + round((frameNumber + 1) / totalFrames * 100) + '%');
    }
    exportPhase = null;
    setStatus('Encoding GIF…');
    const fileBlob = await new Promise((resolve, reject) => {
      gif.on('progress', progress => setStatus('Encoding GIF… ' + round(progress * 100) + '%'));
      gif.on('finished', resolve);
      gif.on('abort', () => reject(new Error('encoding stopped')));
      gif.render();
    });
    offerDownload(fileBlob, exportFileBaseName() + '.gif', 'GIF', gifWidth + ' × ' + gifHeight + ' px, ' + durationLabel(seconds) + ' at 12 fps');
  } catch (error) {
    setStatus('GIF could not be created (' + error.message + ').');
  } finally {
    exportPhase = null;
    setExporting(false);
  }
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

// Interface. Styles live in tool.css (the site's CSP blocks injected <style>).
// Buttons use click, not p5's mousePressed (mousedown), so Enter and Space
// work from the keyboard too.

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

// A section: rule, title, optional detail or Reset on the right.
// Collapsible section: the whole title row toggles it (the chevron alone is
// a small target). Controls go in the returned body.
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
      if (options.onReset) options.onReset();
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
  // Double-click a label to put one setting back.
  row.elt.ksReset = () => { slider.value(value); sync(); if (callback) callback(); };
  row.elt.querySelector('label').addEventListener('dblclick', row.elt.ksReset);
  row.elt.querySelector('label').title = 'Double-click to reset';
  slider.row = row;
  sync();
  return slider;
}

function setControlEnabled(slider, enabled) {
  slider.elt.disabled = !enabled;
  slider.row.elt.classList.toggle('is-disabled', !enabled);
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
    const selectedOption = options.find(option => option.value === currentValue) || options[0];
    if (selectedOption) selectedOption.button.elt.scrollIntoView({ block: 'nearest' });
    return selectedOption;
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
    elt: root.elt,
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
    changed(handler) { changeHandler = handler; return api; },
    style(property, value) { root.style(property, value); return api; },
    addClass(className) { root.addClass(className); return api; }
  };
  return api;
}

function updateDrawHint() {
  if (drawHint) drawHint.elt.classList.toggle('is-hidden', strokes.length > 0);
}

// The typography background is drawn to a canvas, which does not wait for
// web fonts: redraw it once Octagrid (tool.css) has loaded.
function loadInterfaceFonts() {
  if (!document.fonts || !document.fonts.load) return;
  document.fonts.load('190px "Octagrid CR"').then(() => {
    if (backgroundLayer && backgroundSelect && backgroundSelect.value() === 'type') rebuildBackground();
  }).catch(() => {});
}

function createControls() {
  loadInterfaceFonts();
  drawHint = createDiv('Draw here').parent('ks-stage').addClass('ks-draw-hint is-hidden');
  drawHint.attribute('aria-hidden', 'true');
  const panel = select('#ks-panel');

  const header = createElement('header').parent(panel).addClass('ks-header');
  const title = createElement('h1', 'Liquid Glass Strokes').parent(header).addClass('ks-title');
  createSpan('Prototype').parent(title).addClass('ks-title-tag');
  createP('Draw with liquid glass. Strokes keep their shape while swells, droplets and light flow along them.').parent(header).addClass('ks-intro');

  // Canvas
  const canvasSection = section(panel, 'Canvas', {
    detail: sectionHeader => { canvasSizeLabel = createSpan('1080 × 1080').parent(sectionHeader).addClass('ks-section-detail'); }
  });
  canvasPresetSelect = createPillSelect(field(canvasSection, 'Format'), 'Canvas format');
  CANVAS_PRESETS.forEach(preset => canvasPresetSelect.option(preset[0], preset[1] + 'x' + preset[2]));
  canvasPresetSelect.selected('1080x1080');
  canvasPresetSelect.changed(applyCanvasPreset);

  // Background
  const backgroundSection = section(panel, 'Background');
  backgroundSelect = createPillSelect(field(backgroundSection, 'Built-in'), 'Built-in background');
  backgroundSelect.option('Black', 'black');
  backgroundSelect.option('Typography', 'type');
  backgroundSelect.option('Checkerboard', 'checker');
  backgroundSelect.option('White', 'white');
  // The checkerboard says "put something here": a hint the backdrop can change.
  backgroundSelect.selected('checker');
  // Picking a built-in background replaces an uploaded one.
  backgroundSelect.changed(() => {
    if (uploadedTexture) useGeneratedBackground();
    rebuildBackground();
  });
  const uploadField = field(backgroundSection, 'Your image or video');
  const uploadRow = createDiv().parent(uploadField).addClass('ks-upload-row');
  const upload = createFileInput(handleBackgroundUpload, false).parent(uploadRow);
  upload.elt.accept = 'image/*,video/*';
  backgroundFileInput = upload;
  upload.addClass('ks-file-input');
  upload.attribute('tabindex', '-1');
  upload.attribute('aria-hidden', 'true');
  textButton(uploadRow, 'Upload', () => upload.elt.click());
  uploadName = createSpan('No file chosen').parent(uploadRow).addClass('ks-upload-name');
  uploadRemoveButton = textButton(uploadRow, 'Remove', () => { useGeneratedBackground(); rebuildBackground(); }, 'ks-link-button');
  uploadRemoveButton.hide();
  createDiv('Files stay on your device. Nothing is uploaded to a server.').parent(uploadField).addClass('ks-meta');
  backgroundStatus = createDiv('').parent(backgroundSection).addClass('ks-status');
  backgroundStatus.attribute('role', 'status');
  backgroundStatus.attribute('aria-live', 'polite');

  // Draw
  const drawSection = section(panel, 'Draw', { open: true, resettable: true });
  createP('Drag on the canvas to draw; tap for a droplet. Undo with ⌘Z or Ctrl+Z.').parent(drawSection).addClass('ks-note');
  thicknessSlider = control(drawSection, 'Thickness', 0.008, 0.07, 0.03, 0.001);
  organicSlider = control(drawSection, 'Organic width', 0, 1, 0.5, 0.01);
  endSwellSlider = control(drawSection, 'End swell', 0, 1, 0.5, 0.01);
  const drawButtons = createDiv().parent(drawSection).addClass('ks-export-buttons');
  textButton(drawButtons, 'Undo', undoStroke);
  textButton(drawButtons, 'Clear', clearStrokes);
  textButton(drawButtons, 'Example', () => { clearStrokes(); addExampleDrawing(); updateDrawHint(); });

  // Motion
  const motionSection = section(panel, 'Motion', { resettable: true });
  swellSlider = control(motionSection, 'Flowing swell', 0, 1, 0.5, 0.01);
  breathingSlider = control(motionSection, 'Breathing', 0, 1, 0, 0.01);
  dropletSlider = control(motionSection, 'Droplets', 0, 1, 0.35, 0.01);
  lightFlowSlider = control(motionSection, 'Light flow', 0, 1, 0.4, 0.01);
  loopSlider = control(motionSection, 'Loop length (s)', 2, 12, 6, 0.5, () => { loopStartMillis = millis(); });

  // Glass: the same parameters and ranges as Surface Refractive Metaballs.
  const glassSection = section(panel, 'Glass', { resettable: true, open: true });
  depthSlider = control(glassSection, 'Lens height', 0.18, 0.78, 0.48, 0.01);
  mergeSlider = control(glassSection, 'Merge distance', 0.04, 0.26, 0.19, 0.005);
  iorSlider = control(glassSection, 'Index of refraction', 1.02, 1.65, 1.38, 0.01);
  dispersionSlider = control(glassSection, 'Chromatic dispersion', 0, 0.045, 0.012, 0.001);
  absorptionSlider = control(glassSection, 'Thickness absorption', 0, 3, 0.25, 0.05);
  roughnessSlider = control(glassSection, 'Highlight roughness', 0, 1, 0.24, 0.01);
  frostSlider = control(glassSection, 'Frost', 0, 1, 0, 0.01);

  // Export
  const exportSection = section(panel, 'Export');
  const exportOptionsRow = createDiv().parent(exportSection).addClass('ks-export-options');
  loopsSelect = createPillSelect(field(exportOptionsRow, 'Length'), 'Recording length');
  [1, 2, 3, 4].forEach(loops => loopsSelect.option(loops === 1 ? '1 loop' : loops + ' loops', String(loops)));
  loopsSelect.selected('1');
  frameRateSelect = createPillSelect(field(exportOptionsRow, 'Frame rate'), 'Frame rate');
  [24, 30, 60].forEach(framesPerSecond => frameRateSelect.option(framesPerSecond + ' fps', String(framesPerSecond)));
  frameRateSelect.selected('30');
  exportLengthNote = createDiv('').parent(exportSection).addClass('ks-meta');
  loopsSelect.changed(updateExportLengthNote);
  loopSlider.elt.addEventListener('input', updateExportLengthNote);
  loopSlider.row.elt.addEventListener('dblclick', updateExportLengthNote);
  updateExportLengthNote();
  const exportButtonsRow = createDiv().parent(exportSection).addClass('ks-export-buttons');
  exportButtons = [
    textButton(exportButtonsRow, 'PNG', saveStillImage),
    textButton(exportButtonsRow, 'MP4', recordMp4Video),
    textButton(exportButtonsRow, 'GIF', recordGifImage)
  ];
  exportButtons[0].attribute('aria-label', 'Save PNG');
  exportButtons[1].attribute('aria-label', 'Record MP4');
  exportButtons[2].attribute('aria-label', 'Record GIF');
  downloadLink = createA('#', '').parent(exportSection).addClass('ks-download');
  downloadLink.elt.addEventListener('click', saveDownload);
  downloadLink.hide();
  openLink = createA('#', 'Open in new tab', '_blank').parent(exportSection).addClass('ks-open-link');
  openLink.attribute('rel', 'noopener');
  openLink.hide();
  exportStatus = createDiv('Ready to export. Videos and GIFs loop seamlessly; GIFs are 12 fps, up to 800 px.').parent(exportSection).addClass('ks-status');
  exportStatus.attribute('role', 'status');
  exportStatus.attribute('aria-live', 'polite');
}

function updateExportLengthNote() {
  if (exportLengthNote) exportLengthNote.html('Videos and GIFs: ' + durationLabel(exportDurationSeconds()) + ', set by Loop length in Motion.');
}
