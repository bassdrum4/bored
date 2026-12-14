/* palette, skies and the WebGL renderer.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, clamp, norm } from './00-core.js';
import { IDENTITY, m4 } from './02-matrix.js';
import { CAMPAIGN } from './09-campaign.js';

/* ── renderer ─────────────────────────────────────────────────────────────── */
const canvas = $('game');
const PALETTE = {
  skyTop: [0.42, 0.55, 0.64],
  skyHorizon: [0.88, 0.87, 0.79],
  skyLow: [0.55, 0.53, 0.46],
  fog: [0.84, 0.84, 0.78],
  sun: norm([-0.42, 0.72, 0.55]),
  sunColor: [1.0, 0.95, 0.84],
  ground: [0.51, 0.52, 0.55],
  // The road is the darkest thing in the world and the kerb is the brightest,
  // so the ribbon separates from the land at speed and its edge is the first
  // thing the eye finds. The car stays the only saturated thing on screen.
  track: [0.34, 0.34, 0.335],
  kerb: [0.85, 0.82, 0.74],
  kerbDark: [0.62, 0.58, 0.50],
  line: [0.80, 0.78, 0.72],
  wall: [0.62, 0.60, 0.55],
  dirt: [0.52, 0.42, 0.30],
  boost: [0.30, 0.52, 0.64],
  check: [0.42, 0.63, 0.45],
  finish: [0.88, 0.86, 0.79],
  pillar: [0.56, 0.55, 0.51],
  sand: [0.66, 0.63, 0.53],
  horizonSand: [0.61, 0.59, 0.50]
};

/* Five lights over one sky shader. A preset moves the sky, the sun and the fog
   together, and leaves the road, the kerbs and the car alone: the world is
   relit rather than repainted, so the surfaces keep the identities they were
   built with. `day` is the original palette and is what the menu and the first
   course open on; the rest are the campaign's chapters, one light each, so a
   new chapter does not look like the last one seen through a different lens. */
const SKIES = [
  { skyTop: [0.42, 0.55, 0.64], skyHorizon: [0.88, 0.87, 0.79], skyLow: [0.55, 0.53, 0.46],
    fog: [0.84, 0.84, 0.78], ground: [0.51, 0.52, 0.55],
    sun: norm([-0.42, 0.72, 0.55]), sunColor: [1.0, 0.95, 0.84] },
  { skyTop: [0.37, 0.50, 0.62], skyHorizon: [0.87, 0.86, 0.79], skyLow: [0.50, 0.52, 0.50],
    fog: [0.82, 0.83, 0.79], ground: [0.45, 0.50, 0.56],
    sun: norm([-0.64, 0.46, 0.4]), sunColor: [0.94, 0.95, 0.94] },
  { skyTop: [0.52, 0.57, 0.60], skyHorizon: [0.80, 0.80, 0.76], skyLow: [0.57, 0.57, 0.53],
    fog: [0.77, 0.77, 0.73], ground: [0.50, 0.52, 0.53],
    sun: norm([-0.3, 0.92, 0.3]), sunColor: [0.74, 0.75, 0.73] },
  { skyTop: [0.32, 0.43, 0.56], skyHorizon: [0.90, 0.82, 0.68], skyLow: [0.47, 0.45, 0.43],
    fog: [0.86, 0.81, 0.72], ground: [0.50, 0.47, 0.47],
    sun: norm([-0.74, 0.24, 0.42]), sunColor: [1.0, 0.84, 0.62] },
  // Overcast: a pale, flat light with the horizon almost the colour of the fog.
  // It is the Distance chapter's light, and it is what lets the frozen courses
  // read as frozen rather than as blue-tinted tarmac.
  { skyTop: [0.52, 0.60, 0.68], skyHorizon: [0.93, 0.94, 0.94], skyLow: [0.60, 0.63, 0.66],
    fog: [0.90, 0.91, 0.92], ground: [0.56, 0.59, 0.62],
    sun: norm([-0.18, 0.90, 0.35]), sunColor: [0.88, 0.90, 0.94] }
];

const WEATHER_SKIES = {
  overcast: { skyTop:[.42,.48,.54], skyHorizon:[.73,.76,.78], skyLow:[.51,.54,.57], fog:[.73,.76,.78], ground:[.53,.56,.59], sunColor:[.63,.69,.75] },
  rain: { skyTop:[.14,.24,.35], skyHorizon:[.47,.58,.65], skyLow:[.27,.34,.40], fog:[.46,.57,.64], ground:[.35,.42,.50], sunColor:[.48,.58,.72] },
  fog: { skyTop:[.59,.66,.69], skyHorizon:[.82,.86,.86], skyLow:[.71,.77,.78], fog:[.80,.85,.85], ground:[.55,.63,.65], sunColor:[.62,.68,.68] },
  snow: { skyTop:[.40,.57,.72], skyHorizon:[.89,.94,.98], skyLow:[.70,.81,.90], fog:[.85,.91,.96], ground:[.71,.82,.90], sunColor:[.83,.91,1] },
  storm: { skyTop:[.075,.12,.21], skyHorizon:[.31,.39,.51], skyLow:[.19,.25,.34], fog:[.31,.40,.52], ground:[.28,.33,.43], sunColor:[.37,.48,.65] },
  hail: { skyTop:[.30,.36,.44], skyHorizon:[.62,.67,.72], skyLow:[.44,.49,.55], fog:[.60,.66,.72], ground:[.44,.49,.55], sunColor:[.55,.62,.70] }
};
function applySky(index, weather) {
  const at = ((Math.round(index) || 0) % SKIES.length + SKIES.length) % SKIES.length;
  const sky = Object.assign({}, SKIES[at], WEATHER_SKIES[weather] || {});
  PALETTE.skyTop = sky.skyTop;
  PALETTE.skyHorizon = sky.skyHorizon;
  PALETTE.skyLow = sky.skyLow;
  PALETTE.fog = sky.fog;
  PALETTE.ground = sky.ground;
  PALETTE.sun = sky.sun;
  PALETTE.sunColor = sky.sunColor;
}

// Which sky a course runs under: the campaign is chaptered, one light per
// chapter, so five courses share a sky and the next five change it; the
// generated courses take one from their seed, which stays the same for the same
// daily ribbon.
function skyFor(selection) {
  if (!selection) return 0;
  if (selection.kind === 'campaign') {
    const entry = CAMPAIGN[clamp(selection.index | 0, 0, CAMPAIGN.length - 1)];
    return entry ? entry.chapter : 0;
  }
  if (selection.kind === 'daily') {
    const seed = (window.__boredSeed && window.__boredSeed.seed) || 1;
    return 1 + (seed >>> 0) % (SKIES.length - 1);
  }
  if (selection.kind === 'freeplay') return (selection.seed >>> 0) % SKIES.length;
  const id = (selection.track && selection.track.id) || 'custom';
  let hash = 7;
  for (let i = 0; i < id.length; i++) hash = (hash * 33 + id.charCodeAt(i)) >>> 0;
  return hash % SKIES.length;
}

let gl = null;
const R = {
  ready: false,
  world: null, sky: null,
  uniforms: {},
  proj: m4(), view: m4(), model: m4(),
  eye: [0, 8, -10], forward: [0, 0, 1], up: [0, 1, 0],
  bufs: { static: null, scenery: null, rings: null, car: null, wheel: null, preview: null, shadow: null },
  counts: {},
  width: 1024, height: 640
};

function glCompile(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error('shader: ' + log);
  }
  return shader;
}
function glProgram(vsSource, fsSource) {
  const program = gl.createProgram();
  const vs = glCompile(gl.VERTEX_SHADER, vsSource);
  const fs = glCompile(gl.FRAGMENT_SHADER, fsSource);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link: ' + gl.getProgramInfoLog(program));
  gl.deleteShader(vs); gl.deleteShader(fs);
  return program;
}

const WORLD_VS = [
  'attribute vec3 aPos; attribute vec3 aNormal; attribute vec3 aColor;',
  'uniform mat4 uProj, uView, uModel;',
  'varying vec3 vN, vC, vW;',
  'void main(){',
  '  vec4 w = uModel * vec4(aPos, 1.0);',
  '  vW = w.xyz; vN = (uModel * vec4(aNormal, 0.0)).xyz; vC = aColor;',
  '  gl_Position = uProj * uView * w;',
  '}'
].join('\n');

const WORLD_FS = [
  'precision mediump float;',
  'varying vec3 vN, vC, vW;',
  'uniform vec3 uSun, uSunColor, uSky, uGroundColor, uFogColor, uEye, uTint;',
  'uniform float uFog, uAlpha, uShine;',
  'void main(){',
  '  vec3 n = normalize(vN);',
  '  if (!gl_FrontFacing) n = -n;',
  '  vec3 V = normalize(uEye - vW);',
  '  float diff = max(dot(n, uSun), 0.0);',
  '  float lift = 0.5 + 0.5 * n.y;',
  '  vec3 amb = mix(uGroundColor * 0.5, uSky, lift);',
  '  vec3 c = vC * uTint * (amb * 0.66 + uSunColor * (diff * 0.92 + 0.10));',
  '  vec3 H = normalize(uSun + V);',
  '  c += uSunColor * pow(max(dot(n, H), 0.0), 42.0) * uShine;',
  '  float d = length(vW - uEye);',
  '  c = mix(c, uFogColor, clamp(1.0 - exp(-d * d * uFog * uFog), 0.0, 0.93));',
  '  gl_FragColor = vec4(c, uAlpha);',
  '}'
].join('\n');

const SKY_VS = [
  'attribute vec2 aPos; varying vec2 vUv;',
  'void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }'
].join('\n');

const SKY_FS = [
  'precision mediump float;',
  'varying vec2 vUv;',
  'uniform vec3 uTop, uHorizon, uLow, uSun, uSunColor, uCamF, uCamU, uCamR;',
  'uniform vec2 uTan;',
  'void main(){',
  '  vec3 d = normalize(uCamF + uCamR * ((vUv.x * 2.0 - 1.0) * uTan.x) + uCamU * ((vUv.y * 2.0 - 1.0) * uTan.y));',
  '  float h = d.y;',
  '  vec3 c = h >= 0.0 ? mix(uHorizon, uTop, pow(clamp(h, 0.0, 1.0), 0.62))',
  '                    : mix(uHorizon, uLow, pow(clamp(-h, 0.0, 1.0), 0.55));',
  // A warm band sitting on the horizon: it separates the sky from the land and
  // gives the light somewhere to come from, without becoming a glow.
  '  c += uSunColor * pow(clamp(1.0 - abs(h) * 1.5, 0.0, 1.0), 5.0) * 0.07;',
  '  float s = max(dot(d, uSun), 0.0);',
  '  c += uSunColor * (pow(s, 420.0) * 1.1 + pow(s, 9.0) * 0.10);',
  '  gl_FragColor = vec4(c, 1.0);',
  '}'
].join('\n');

function initRenderer() {
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false, depth: true });
    if (!gl) gl = canvas.getContext('experimental-webgl');
  } catch (error) { gl = null; }
  if (!gl) { $('noGl').hidden = false; return false; }

  R.world = glProgram(WORLD_VS, WORLD_FS);
  R.sky = glProgram(SKY_VS, SKY_FS);
  R.uniforms = {
    world: {
      proj: gl.getUniformLocation(R.world, 'uProj'),
      view: gl.getUniformLocation(R.world, 'uView'),
      model: gl.getUniformLocation(R.world, 'uModel'),
      sun: gl.getUniformLocation(R.world, 'uSun'),
      sunColor: gl.getUniformLocation(R.world, 'uSunColor'),
      sky: gl.getUniformLocation(R.world, 'uSky'),
      ground: gl.getUniformLocation(R.world, 'uGroundColor'),
      fogColor: gl.getUniformLocation(R.world, 'uFogColor'),
      eye: gl.getUniformLocation(R.world, 'uEye'),
      tint: gl.getUniformLocation(R.world, 'uTint'),
      fog: gl.getUniformLocation(R.world, 'uFog'),
      alpha: gl.getUniformLocation(R.world, 'uAlpha'),
      shine: gl.getUniformLocation(R.world, 'uShine')
    },
    sky: {
      top: gl.getUniformLocation(R.sky, 'uTop'),
      horizon: gl.getUniformLocation(R.sky, 'uHorizon'),
      low: gl.getUniformLocation(R.sky, 'uLow'),
      sun: gl.getUniformLocation(R.sky, 'uSun'),
      sunColor: gl.getUniformLocation(R.sky, 'uSunColor'),
      camF: gl.getUniformLocation(R.sky, 'uCamF'),
      camU: gl.getUniformLocation(R.sky, 'uCamU'),
      camR: gl.getUniformLocation(R.sky, 'uCamR'),
      tan: gl.getUniformLocation(R.sky, 'uTan')
    }
  };

  // Full screen triangle for the sky.
  R.bufs.sky = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, R.bufs.sky);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  R.locations = [
    gl.getAttribLocation(R.world, 'aPos'),
    gl.getAttribLocation(R.world, 'aNormal'),
    gl.getAttribLocation(R.world, 'aColor')
  ];
  R.skyLocation = gl.getAttribLocation(R.sky, 'aPos');
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.cullFace(gl.BACK);
  gl.clearColor(PALETTE.fog[0], PALETTE.fog[1], PALETTE.fog[2], 1);
  R.ready = true;
  return true;
}

// Upload a buildMesh() result (pos/nrm/col arrays) as an interleaved buffer.
function uploadMesh(mesh) {
  if (!gl || !mesh || !mesh.pos.length) return null;
  const count = mesh.pos.length / 3;
  const data = new Float32Array(count * 9);
  for (let i = 0, v = 0; i < count; i++, v += 9) {
    data[v] = mesh.pos[i * 3]; data[v + 1] = mesh.pos[i * 3 + 1]; data[v + 2] = mesh.pos[i * 3 + 2];
    data[v + 3] = mesh.nrm[i * 3]; data[v + 4] = mesh.nrm[i * 3 + 1]; data[v + 5] = mesh.nrm[i * 3 + 2];
    data[v + 6] = mesh.col[i * 3]; data[v + 7] = mesh.col[i * 3 + 1]; data[v + 8] = mesh.col[i * 3 + 2];
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return { buffer, count };
}

function resizeRenderer() {
  if (!gl) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w; canvas.height = h;
  }
  R.width = w; R.height = h;
  gl.viewport(0, 0, w, h);
}

function bindMesh(record) {
  gl.bindBuffer(gl.ARRAY_BUFFER, record.buffer);
  const stride = 9 * 4;
  const loc = R.locations;
  gl.enableVertexAttribArray(loc[0]);
  gl.vertexAttribPointer(loc[0], 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(loc[1]);
  gl.vertexAttribPointer(loc[1], 3, gl.FLOAT, false, stride, 12);
  gl.enableVertexAttribArray(loc[2]);
  gl.vertexAttribPointer(loc[2], 3, gl.FLOAT, false, stride, 24);
}

function drawMesh(record, model, options) {
  if (!gl || !record || !record.count) return;
  const o = options || {};
  const u = R.uniforms.world;
  gl.uniformMatrix4fv(u.model, false, model || IDENTITY);
  gl.uniform1f(u.alpha, o.alpha === undefined ? 1 : o.alpha);
  gl.uniform1f(u.shine, o.shine === undefined ? 0.06 : o.shine);
  gl.uniform3fv(u.tint, o.tint || [1, 1, 1]);
  if (o.alpha !== undefined && o.alpha < 1) {
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
  }
  bindMesh(record);
  gl.drawArrays(gl.TRIANGLES, 0, record.count);
  if (o.alpha !== undefined && o.alpha < 1) {
    gl.disable(gl.BLEND);
    gl.depthMask(true);
  }
}

// ── exports
export { PALETTE, R, applySky, canvas, drawMesh, gl, initRenderer, resizeRenderer, skyFor, uploadMesh };
