const MAX_BALLS = 18;

const CANVAS_PRESETS = [
  ['Instagram / Facebook square — 1080 × 1080', 1080, 1080],
  ['Instagram / LinkedIn / Threads portrait — 1080 × 1350', 1080, 1350],
  ['Instagram portrait — 1080 × 1440', 1080, 1440],
  ['Stories / Reels / Shorts / TikTok — 1080 × 1920', 1080, 1920],
  ['Instagram landscape — 1080 × 566', 1080, 566],
  ['Facebook / LinkedIn link preview — 1200 × 630', 1200, 630],
  ['LinkedIn link preview — 1200 × 627', 1200, 627],
  ['Facebook profile/page cover — 851 × 315', 851, 315],
  ['Facebook group cover — 1640 × 856', 1640, 856],
  ['Facebook event cover — 1920 × 1005', 1920, 1005],
  ['YouTube thumbnail — 1280 × 720', 1280, 720],
  ['YouTube channel banner — 2560 × 1440', 2560, 1440],
  ['X feed / 16:9 — 1600 × 900', 1600, 900],
  ['X header — 1500 × 500', 1500, 500],
  ['LinkedIn personal cover — 1584 × 396', 1584, 396],
  ['LinkedIn company cover — 1128 × 191', 1128, 191],
  ['Pinterest standard pin — 1000 × 1500', 1000, 1500],
  ['Large square — 1200 × 1200', 1200, 1200],
  ['YouTube profile — 800 × 800', 800, 800],
  ['LinkedIn / X profile — 400 × 400', 400, 400],
  ['Instagram / Facebook / Threads profile — 320 × 320', 320, 320],
  ['TikTok profile — 200 × 200', 200, 200]
];

// Served from this site: the production Content-Security-Policy allows
// scripts and workers from 'self' only.
const GIF_WORKER_URL = 'vendor/gif.worker.js';
const MAX_UPLOAD_EDGE = 4096;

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
uniform sampler2D uBackground;
uniform sampler2D uFrostBackground;
uniform vec2 uResolution;
uniform vec2 uBackgroundSize;
uniform vec4 uBalls[${MAX_BALLS}];
uniform int uBallCount;
uniform int uMaxSteps;
uniform float uMerge;
uniform float uIOR;
uniform float uDispersion;
uniform float uAbsorption;
uniform float uRoughness;
uniform float uFrost;
uniform float uDepth;

const int MAX_STEPS = 112;
const int EXIT_STEPS = 64;
const float HIT_EPSILON = 0.0012;
const float FAR_CLIP = 8.0;

float smoothMinimum(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

float sceneSDF(vec3 point) {
  float distanceToScene = 1000.0;
  for (int index = 0; index < ${MAX_BALLS}; index++) {
    if (index >= uBallCount) break;
    vec4 ball = uBalls[index];
    float sizeDepth = mix(0.78, 1.22, smoothstep(0.12, 0.32, ball.w));
    float depthRatio = clamp(uDepth * sizeDepth, 0.12, 0.85);
    float halfDepth = ball.w * depthRatio;
    vec3 localPoint = point - vec3(ball.xy, halfDepth * 0.94);
    vec3 lensPoint = vec3(localPoint.xy, localPoint.z / depthRatio);
    float surfaceLens = (length(lensPoint) - ball.w) * depthRatio;
    distanceToScene = smoothMinimum(distanceToScene, surfaceLens, uMerge);
  }
  return distanceToScene;
}

vec3 surfaceNormal(vec3 point) {
  vec2 offset = vec2(0.0015, 0.0);
  return normalize(vec3(
    sceneSDF(point + offset.xyy) - sceneSDF(point - offset.xyy),
    sceneSDF(point + offset.yxy) - sceneSDF(point - offset.yxy),
    sceneSDF(point + offset.yyx) - sceneSDF(point - offset.yyx)
  ));
}

bool marchToSurface(vec3 origin, vec3 direction, out vec3 hitPoint) {
  float travel = 0.0;
  for (int stepIndex = 0; stepIndex < MAX_STEPS; stepIndex++) {
    if (stepIndex >= uMaxSteps) break;
    hitPoint = origin + direction * travel;
    float distanceToSurface = sceneSDF(hitPoint);
    if (distanceToSurface < HIT_EPSILON) return true;
    travel += max(distanceToSurface, HIT_EPSILON * 0.5);
    if (travel > FAR_CLIP) break;
  }
  return false;
}

bool marchToExit(vec3 origin, vec3 direction, out vec3 exitPoint, out float thickness) {
  float travel = HIT_EPSILON * 5.0;
  for (int stepIndex = 0; stepIndex < EXIT_STEPS; stepIndex++) {
    exitPoint = origin + direction * travel;
    float signedDistance = sceneSDF(exitPoint);
    if (signedDistance > -HIT_EPSILON && travel > HIT_EPSILON * 8.0) {
      thickness = travel;
      return true;
    }
    travel += max(abs(signedDistance) * 0.72, HIT_EPSILON * 0.8);
    if (travel > 4.0) break;
  }
  thickness = travel;
  return false;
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

void main() {
  vec2 uv = vTexCoord;
  vec2 centered = (uv * 2.0 - 1.0) * vec2(uResolution.x / uResolution.y, 1.0);
  vec3 rayOrigin = vec3(0.0, 0.12, 3.15);
  vec3 forward = normalize(vec3(0.0) - rayOrigin);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), forward));
  vec3 up = cross(forward, right);
  vec3 rayDirection = normalize(centered.x * right + centered.y * up + 2.45 * forward);

  vec3 entryPoint;
  if (!marchToSurface(rayOrigin, rayDirection, entryPoint)) {
    gl_FragColor = vec4(backgroundAt(uv), 1.0);
    return;
  }

  vec3 entryNormal = surfaceNormal(entryPoint);
  vec3 insideRay = refract(rayDirection, entryNormal, 1.0 / uIOR);
  if (dot(insideRay, insideRay) < 0.0001) insideRay = reflect(rayDirection, entryNormal);
  vec3 exitPoint;
  float thickness;
  bool foundExit = marchToExit(entryPoint - entryNormal * HIT_EPSILON * 4.0, insideRay, exitPoint, thickness);
  vec3 exitNormal = foundExit ? surfaceNormal(exitPoint) : -entryNormal;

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
  glass += vec3(1.0, 1.02, 1.06) * specular * mix(0.35, 1.5, fresnel) * mix(1.0, 0.48, frostAmount);
  glass += vec3(0.55, 0.72, 0.95) * broadHighlight * fresnel * mix(0.26, 0.52, frostAmount);
  glass += vec3(0.7, 0.82, 1.0) * rim * fresnel * 0.34;
  gl_FragColor = vec4(glass, 1.0);
}
`;

let glassShader, backgroundLayer, uploadedTexture = null, uploadedVideo = null;
let balls = [];
let frostLayer, frostInputLayer, frostCache = null, backgroundRevision = 0;
let backgroundSelect, motionSelect, countSlider, gravitySlider, viscositySlider;
let sizeSlider, coverageSlider, depthSlider, mergeSlider, iorSlider, dispersionSlider, absorptionSlider, roughnessSlider, frostSlider, speedSlider, qualitySlider;
let canvasRenderer, canvasPresetSelect, customWidthInput, customHeightInput, canvasSizeLabel;
let durationSelect, customDurationInput, frameRateSelect, exportStatus;
let exportInProgress = false;
let uploadName, uploadRemoveButton, backgroundFileInput, downloadLink, openLink, exportButtons = [];

class BallState {
  constructor(index) {
    this.index = index;
    this.radius = random(0.13, 0.255);
    this.x = random(-0.58, 0.58);
    this.y = random(-0.62, 0.62);
    this.z = 0;
    this.vx = random(-0.006, 0.006);
    this.vy = random(-0.006, 0.006);
    this.vz = 0;
    this.phase = random(TWO_PI);
  }

  update(gravity, viscosity, speed, mode) {
    if (mode === 'glide') return;
    const drag = map(viscosity, 0, 1, 0.998, 0.91);
    const lavaY = mode === 'lava' ? sin(frameCount * 0.014 * speed + this.phase) * 0.0018 : 0;
    const lavaX = mode === 'lava' ? cos(frameCount * 0.011 * speed + this.phase * 1.7) * 0.0007 : 0;
    this.vx = (this.vx + lavaX) * drag;
    this.vy = (this.vy - gravity * 0.012 + lavaY) * drag;
    this.x += this.vx * speed;
    this.y += this.vy * speed;
    this.z = 0;
    this.constrainToSurface();
  }

  constrainToSurface() {
    const xLimit = 0.78 - this.radius;
    const yLimit = 0.82 - this.radius;
    if (this.x < -xLimit) { this.x = -xLimit; this.vx = abs(this.vx) * 0.5; }
    if (this.x > xLimit) { this.x = xLimit; this.vx = -abs(this.vx) * 0.5; }
    if (this.y < -yLimit) { this.y = -yLimit; this.vy = abs(this.vy) * 0.42; }
    if (this.y > yLimit) { this.y = yLimit; this.vy = -abs(this.vy) * 0.42; }
    this.z = 0;
  }

  surfacePosition(time) {
    const number = this.index;
    const motionSpeed = 0.28 + number * 0.063;
    const fast = number === 3 || number === 7 ? 1.9 : 1.0;
    const phase = number + 1;
    return [
      sin(time * motionSpeed * fast + phase * 1.31) * 0.38 + (number === 3 ? cos(time * motionSpeed * 1.7) * 0.14 : 0),
      cos(time * motionSpeed * 0.73 + phase * 2.17) * 0.48,
      0
    ];
  }
}

function setup() {
  pixelDensity(1);
  canvasRenderer = createCanvas(1080, 1080, WEBGL);
  canvasRenderer.parent('ks-stage');
  canvasRenderer.elt.setAttribute('aria-label', 'Preview of the liquid glass animation');
  fitCanvasPreview();
  if (window.ResizeObserver) new ResizeObserver(fitCanvasPreview).observe(document.getElementById('ks-stage'));
  noStroke();
  glassShader = createShader(VERT, FRAG);
  backgroundLayer = createGraphics(1080, 1080);
  createControls();
  rebuildBackground();
  resetBalls();
}

// Show the whole canvas inside the stage at any aspect ratio; the output
// size (width × height) is unaffected.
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

function applyCanvasSize(canvasWidth, canvasHeight) {
  const nextWidth = constrain(round(Number(canvasWidth) || 1080), 128, 4096);
  const nextHeight = constrain(round(Number(canvasHeight) || 1080), 128, 4096);
  resizeCanvas(nextWidth, nextHeight);
  fitCanvasPreview();
  if (backgroundLayer) backgroundLayer.remove();
  backgroundLayer = createGraphics(nextWidth, nextHeight);
  customWidthInput.value(nextWidth);
  customHeightInput.value(nextHeight);
  canvasSizeLabel.html(nextWidth + ' × ' + nextHeight);
  rebuildBackground();
}

function applyCanvasPreset() {
  const selection = canvasPresetSelect.value();
  if (selection === 'custom') return;
  const dimensions = selection.split('x').map(Number);
  applyCanvasSize(dimensions[0], dimensions[1]);
}

function applyCustomCanvasSize() {
  canvasPresetSelect.selected('custom');
  applyCanvasSize(customWidthInput.value(), customHeightInput.value());
}

function resetBalls() {
  const count = countSlider ? Number(countSlider.value()) : 10;
  balls = Array.from({ length: count }, (_, index) => new BallState(index));
}

function resolveBallContacts(viscosity) {
  const pairs = balls.flatMap((ball, index) => balls.slice(index + 1).map(other => [ball, other]));
  pairs.forEach(pair => {
    const first = pair[0], otherBall = pair[1];
    const dx = otherBall.x - first.x, dy = otherBall.y - first.y;
    const separation = sqrt(dx * dx + dy * dy) || 0.0001;
    const minimum = (first.radius + otherBall.radius) * map(viscosity, 0, 1, 0.68, 0.38);
    if (separation >= minimum) return;
    const correction = (minimum - separation) * 0.035;
    const nx = dx / separation, ny = dy / separation;
    first.x -= nx * correction; first.y -= ny * correction;
    otherBall.x += nx * correction; otherBall.y += ny * correction;
    first.z = 0; otherBall.z = 0;
  });
}

function currentBallData(mode, speed) {
  const time = millis() * 0.001 * speed;
  const sizeScale = Number(sizeSlider.value());
  const coverage = Number(coverageSlider.value());
  return Array.from({ length: MAX_BALLS }, (_, index) => {
    const ball = balls[index];
    if (!ball) return [0, 0, 0, 0.01];
    const position = mode === 'glide' ? ball.surfacePosition(time) : [ball.x, ball.y, 0];
    const referenceRadius = map(index, 0, max(balls.length - 1, 1), 0.15, 0.25);
    const radius = (mode === 'glide' ? referenceRadius : ball.radius) * sizeScale;
    return [position[0] * coverage, position[1] * coverage, 0, radius];
  }).flat();
}

function draw() {
  const mode = motionSelect.value();
  const speed = Number(speedSlider.value());
  const gravity = Number(gravitySlider.value());
  const viscosity = Number(viscositySlider.value());
  balls.forEach(ball => ball.update(gravity, viscosity, speed, mode));
  if (mode !== 'glide') Array.from({ length: 2 }).forEach(() => resolveBallContacts(viscosity));
  const backgroundSource = uploadedTexture || backgroundLayer;
  const frostTexture = prepareFrostTexture(backgroundSource);
  shader(glassShader);
  glassShader.setUniform('uBackground', backgroundSource);
  glassShader.setUniform('uFrostBackground', frostTexture);
  glassShader.setUniform('uResolution', [width, height]);
  glassShader.setUniform('uBackgroundSize', textureDimensions(backgroundSource));
  glassShader.setUniform('uBalls', currentBallData(mode, speed));
  glassShader.setUniform('uBallCount', balls.length);
  glassShader.setUniform('uMaxSteps', Number(qualitySlider.value()));
  glassShader.setUniform('uMerge', Number(mergeSlider.value()));
  glassShader.setUniform('uIOR', Number(iorSlider.value()));
  glassShader.setUniform('uDispersion', Number(dispersionSlider.value()));
  glassShader.setUniform('uAbsorption', Number(absorptionSlider.value()));
  glassShader.setUniform('uRoughness', Number(roughnessSlider.value()));
  glassShader.setUniform('uFrost', Number(frostSlider.value()));
  glassShader.setUniform('uDepth', Number(depthSlider.value()));
  rect(-width / 2, -height / 2, width, height);
  runAfterRenderCallbacks();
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

function rebuildBackground() {
  backgroundRevision++;
  backgroundLayer.push();
  backgroundLayer.clear();
  const mode = backgroundSelect ? backgroundSelect.value() : 'checker';
  if (mode === 'type') {
    drawAffirmationBackground(backgroundLayer);
  } else {
    drawTransparencyCheckerboard(backgroundLayer);
  }
  backgroundLayer.pop();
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
      setStatus('Background: ' + (raw.name || 'image') + '.');
    };
    element.onerror = () => {
      URL.revokeObjectURL(url);
      setStatus('That image could not be read. Try a JPG, PNG or WebP.');
    };
    element.src = url;
  } else if (type === 'video') {
    stopUploadedVideo();
    const url = URL.createObjectURL(raw);
    uploadedVideo = createVideo(url, () => uploadedVideo.loop());
    uploadedVideo.hide();
    uploadedVideo.elt.muted = true;
    uploadedVideo.elt.playsInline = true;
    uploadedVideo.elt.addEventListener('error', () => setStatus('That video could not be played in this browser. Try an MP4 (H.264).'));
    uploadedTexture = uploadedVideo;
    showName();
    setStatus('Background: ' + (raw.name || 'video') + '.');
  } else {
    setStatus('Choose an image or a video file.');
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
  return 'liquid-glass-' + width + 'x' + height;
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

function setStatus(message) {
  if (exportStatus) exportStatus.html(message);
}

// One export at a time: there is no cancel, so the buttons lock until done.
function setExporting(isExporting) {
  exportInProgress = isExporting;
  exportButtons.forEach(button => { button.elt.disabled = isExporting; });
}

function exportDurationSeconds() {
  const selectedDuration = durationSelect.value();
  const requestedDuration = selectedDuration === 'custom'
    ? Number(customDurationInput.value())
    : Number(selectedDuration);
  if (!Number.isFinite(requestedDuration) || requestedDuration < 0.5 || requestedDuration > 300) {
    setStatus('Enter a duration from 0.5 to 300 seconds. Long GIFs can use substantial memory.');
    return null;
  }
  return requestedDuration;
}

function durationLabel(seconds) {
  return (Number.isInteger(seconds) ? seconds : seconds.toFixed(1)) + ' s';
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
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => muxer.addVideoChunk(chunk, metadata),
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
  for (let frameNumber = 0; frameNumber < totalFrames && !encoderFailure; frameNumber++) {
    await afterRender(() => {
      recordingContext.fillStyle = '#000';
      recordingContext.fillRect(0, 0, encodeWidth, encodeHeight);
      recordingContext.drawImage(canvasRenderer.elt, 0, 0, width, height);
    });
    const timestamp = round(frameNumber * 1000000 / framesPerSecond);
    const videoFrame = new VideoFrame(recordingCanvas, { timestamp, duration: round(1000000 / framesPerSecond) });
    encoder.encode(videoFrame, { keyFrame: frameNumber % (framesPerSecond * 2) === 0 });
    videoFrame.close();
    if (frameNumber % max(1, framesPerSecond) === 0) setStatus('Recording MP4… ' + round(frameNumber / totalFrames * 100) + '%');
  }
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
      await new Promise(resolve => setTimeout(resolve, 1000 / gifRate));
      await afterRender(() => {
        gifContext.fillStyle = '#000';
        gifContext.fillRect(0, 0, gifWidth, gifHeight);
        gifContext.drawImage(canvasRenderer.elt, 0, 0, gifWidth, gifHeight);
      });
      gif.addFrame(gifContext, { copy: true, delay: round(1000 / gifRate) });
      setStatus('Capturing GIF… ' + round((frameNumber + 1) / totalFrames * 100) + '%');
    }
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
    setExporting(false);
  }
}


// ---------------------------------------------------------------------------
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

// The typography background is drawn to a canvas, which does not wait for
// web fonts: redraw it once Octagrid (tool.css) has loaded.
function loadInterfaceFonts() {
  if (!document.fonts || !document.fonts.load) return;
  document.fonts.load('190px "Octagrid CR"').then(() => {
    if (backgroundLayer && (!backgroundSelect || backgroundSelect.value() === 'type')) rebuildBackground();
  });
}

function updateMotionControls() {
  const usesForces = motionSelect.value() !== 'glide';
  setControlEnabled(gravitySlider, usesForces);
  setControlEnabled(viscositySlider, usesForces);
}

function createControls() {
  loadInterfaceFonts();
  const panel = select('#ks-panel');

  const header = createElement('header').parent(panel).addClass('ks-header');
  createElement('h1', 'Surface Refractive Metaballs').parent(header).addClass('ks-title');
  createP('Liquid glass sliding over type, an image or a video. Shape it, then save a PNG, MP4 or GIF.').parent(header).addClass('ks-intro');

  // Canvas
  const canvasSection = section(panel, 'Canvas', {
    detail: header => { canvasSizeLabel = createSpan('1080 × 1080').parent(header).addClass('ks-section-detail'); }
  });
  canvasPresetSelect = createPillSelect(field(canvasSection, 'Format'), 'Canvas format');
  CANVAS_PRESETS.forEach(preset => canvasPresetSelect.option(preset[0], preset[1] + 'x' + preset[2]));
  canvasPresetSelect.option('Custom size', 'custom');
  canvasPresetSelect.selected('1080x1080');
  const customSizeRow = createDiv().parent(canvasSection).addClass('ks-inline-row ks-custom-size');
  customSizeRow.hide();
  customWidthInput = createInput('1080', 'number').parent(customSizeRow).attribute('aria-label', 'Width in pixels');
  customWidthInput.attribute('min', '128');
  customWidthInput.attribute('max', '4096');
  createSpan('×').parent(customSizeRow).attribute('aria-hidden', 'true');
  customHeightInput = createInput('1080', 'number').parent(customSizeRow).attribute('aria-label', 'Height in pixels');
  customHeightInput.attribute('min', '128');
  customHeightInput.attribute('max', '4096');
  textButton(customSizeRow, 'Apply', applyCustomCanvasSize);
  [customWidthInput, customHeightInput].forEach(input => input.elt.addEventListener('keydown', event => {
    if (event.key === 'Enter') applyCustomCanvasSize();
  }));
  canvasPresetSelect.changed(() => {
    const isCustom = canvasPresetSelect.value() === 'custom';
    if (isCustom) customSizeRow.style('display', 'flex');
    else customSizeRow.hide();
    applyCanvasPreset();
  });
  qualitySlider = control(canvasSection, 'Render quality', 48, 112, 80, 8);

  // Background
  const backgroundSection = section(panel, 'Background');
  backgroundSelect = createPillSelect(field(backgroundSection, 'Built-in'), 'Built-in background');
  backgroundSelect.option('Typography', 'type');
  backgroundSelect.option('Checkerboard', 'checker');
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
  uploadRemoveButton = textButton(uploadRow, 'Remove', useGeneratedBackground, 'ks-link-button');
  uploadRemoveButton.hide();
  createDiv('Files stay on your device. Nothing is uploaded to a server.').parent(uploadField).addClass('ks-meta');

  // Motion
  const motionSection = section(panel, 'Motion', { resettable: true, onReset: () => { motionSelect.selected('glide'); updateMotionControls(); } });
  motionSelect = createPillSelect(field(motionSection, 'Mode'), 'Motion mode');
  motionSelect.option('Surface glide', 'glide');
  motionSelect.option('Gravity', 'gravity');
  motionSelect.option('Lava lamp', 'lava');
  motionSelect.changed(updateMotionControls);
  countSlider = control(motionSection, 'Blob count', 3, MAX_BALLS, 10, 1, resetBalls);
  sizeSlider = control(motionSection, 'Blob size', 0.35, 2.5, 1, 0.05);
  coverageSlider = control(motionSection, 'Area coverage', 0.45, 1.65, 1, 0.05);
  speedSlider = control(motionSection, 'Motion speed', 0.15, 1.6, 0.72, 0.01);
  gravitySlider = control(motionSection, 'Gravity', -0.08, 0.08, 0.014, 0.002);
  viscositySlider = control(motionSection, 'Viscosity', 0, 1, 0.58, 0.01);
  textButton(motionSection, 'Shuffle blobs', resetBalls, 'ks-block-button');
  updateMotionControls();

  // Glass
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
  durationSelect = createPillSelect(field(exportOptionsRow, 'Duration'), 'Recording duration');
  [3, 5, 8, 10, 15].forEach(seconds => durationSelect.option(seconds + ' seconds', String(seconds)));
  durationSelect.option('Custom…', 'custom');
  durationSelect.selected('5');
  frameRateSelect = createPillSelect(field(exportOptionsRow, 'Frame rate'), 'Frame rate');
  [24, 30, 60].forEach(framesPerSecond => frameRateSelect.option(framesPerSecond + ' fps', String(framesPerSecond)));
  frameRateSelect.selected('30');
  const customDurationRow = createDiv().parent(exportSection).addClass('ks-inline-row');
  customDurationRow.hide();
  customDurationInput = createInput('20', 'number').parent(customDurationRow).attribute('aria-label', 'Duration in seconds');
  customDurationInput.attribute('min', '0.5');
  customDurationInput.attribute('max', '300');
  customDurationInput.attribute('step', '0.5');
  createSpan('seconds (0.5–300)').parent(customDurationRow).addClass('ks-meta');
  durationSelect.changed(() => {
    if (durationSelect.value() === 'custom') customDurationRow.style('display', 'flex');
    else customDurationRow.hide();
  });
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
  exportStatus = createDiv('Ready to export. GIFs are 12 fps, up to 800 px.').parent(exportSection).addClass('ks-status');
  exportStatus.attribute('role', 'status');
  exportStatus.attribute('aria-live', 'polite');
}
