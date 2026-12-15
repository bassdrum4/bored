/* the track editor and its 3D preview.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, TAU, clamp, madd, WEATHER, WEATHER_KEYS, weatherKey } from './00-core.js';
import { persist, saved } from './01-store.js';
import { EXTRA_KEYS, joinPiece, linkFrame, pieceExtras, pieceLabel, splitPiece, validPiece } from './05-blocks.js';
import { CUSTOM_PACE, buildTrack, layoutOf, trackFolds } from './08-build.js';
import { loadRace } from './14-race.js';
import { el, mode, paused, setMode, setPaused, setScreens } from './16-ui.js';
import { paintPostButton, refreshMenu } from './18-tracks.js';

/* ── local track editor ─────────────────────────────────────────────────────
   A code describes only a sequence of whitelisted road pieces. This makes it
   independent of the embedding site, accounts, usernames and external links. */
const EDITOR_PIECES = [
  'straight', 'sprint', 'curveL', 'curveR', 'hairpinL', 'hairpinR',
  'checkpoint', 'boost', 'ice', 'dirt', 'narrow', 'tunnel',
  'up', 'down', 'wallL', 'wallR', 'whoops', 'kicker', 'loop'
];
const EDITOR_MIN = 3, EDITOR_MAX = 36, EDITOR_LIMIT = 30;
const EDITOR_STARTER = ['sprint', 'curveR', 'straight', 'checkpoint', 'curveL', 'sprint'];
const DEFAULT_TRACK_NAME = 'My track';
let editor = { weather: 'clear', name: DEFAULT_TRACK_NAME, blocks: EDITOR_STARTER.slice(), slot: null, posted: null };
let editorValidation = null;
let draggingPiece = null;
const editorView = {
  yaw: 0.72, pitch: 0.68, zoom: 1,
  selected: null, track: null, faces: [], samples: [],
  projectedSegments: [], drag: null
};
// The extras the next piece is added with. Selecting a piece in the list loads
// that piece's extras here, so the chips always read as the piece in hand.
const editorExtras = new Set();
function paintEditorExtras() {
  const chips = $('editorExtras');
  if (!chips || !chips.children) return;
  for (const button of chips.children) {
    button.setAttribute('aria-pressed', String(editorExtras.has(button.dataset.mod)));
  }
}
function loadEditorExtras(id) {
  editorExtras.clear();
  for (const key of pieceExtras(id)) editorExtras.add(key);
  paintEditorExtras();
}
function withEditorExtras(id) {
  return joinPiece(splitPiece(id).base, [...editorExtras]);
}
function toggleEditorExtra(key) {
  if (editorExtras.has(key)) editorExtras.delete(key); else editorExtras.add(key);
  const index = editorView.selected;
  if (Number.isInteger(index) && editor.blocks[index]) {
    editor.blocks[index] = withEditorExtras(editor.blocks[index]);
    refreshEditor();
  } else {
    paintEditorExtras();
  }
}

function cleanTrackName(value) {
  return String(value || '').trim().slice(0, 32) || 'My track';
}
function hashLayout(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  }
  return hash >>> 0;
}
function customTrackId(blocks, weather) {
  const key = weatherKey(weather);
  return 'custom-' + hashLayout(layoutOf(blocks) + (key === 'clear' ? '' : '|weather:' + key)).toString(36);
}
// A code is TB<version>-<body>-<checksum>. Version 1 wrote one character per
// piece and still decodes, so courses already shared keep working. Version 2
// writes the road and its extras mask, two characters a piece, which is what
// lets a code carry an iced tunnel bend.
//
// One base36 digit only carries masks 0-35, and there are six extras, so a
// combination like boost + puddle (48) spilled into two digits and shifted the
// rest of the code. Version 4 writes every mask as two base36 digits, three
// characters a piece, after a weather digit. That holds all 64 masks (0-63) and
// keeps the body at most 1 + 36 * 3 = 109 characters. It is used only when a
// mask needs it, so codes already shared keep their version and meaning.
function extrasMask(extras) {
  let mask = 0;
  EXTRA_KEYS.forEach((key, index) => { if (extras.includes(key)) mask |= 1 << index; });
  return mask;
}
function extrasFromMask(mask) {
  return EXTRA_KEYS.filter((key, index) => mask & (1 << index));
}
function encodeTrackCode(blocks, weather = blocks && blocks.weather) {
  if (!Array.isArray(blocks) || blocks.length < EDITOR_MIN || blocks.length > EDITOR_MAX ||
      blocks.some(id => !validPiece(id))) return '';
  const key = weatherKey(weather);
  const parts = blocks.map(id => ({
    base: EDITOR_PIECES.indexOf(splitPiece(id).base).toString(36),
    mask: extrasMask(splitPiece(id).extras)
  }));
  const version = parts.some(part => part.mask >= 36) ? '4' : key === 'clear' ? '2' : '3';
  let body;
  if (version === '4') {
    body = WEATHER_KEYS.indexOf(key).toString(36) +
      parts.map(part => part.base + part.mask.toString(36).padStart(2, '0')).join('');
  } else {
    body = parts.map(part => part.base + part.mask.toString(36)).join('');
    if (version === '3') body = WEATHER_KEYS.indexOf(key).toString(36) + body;
  }
  const checksum = (hashLayout('TB' + version + ':' + body) % (36 ** 4)).toString(36).padStart(4, '0');
  return 'TB' + version + '-' + body + '-' + checksum;
}
function decodeTrackCode(code) {
  const normalized = String(code || '').trim().toLowerCase();
  const match = /^tb([1234])-([0-9a-z]{3,109})-([0-9a-z]{4})$/.exec(normalized);
  if (!match) throw new Error('That is not a track code.');
  const version = match[1]; let body = match[2];
  const actual = (hashLayout('TB' + version + ':' + body) % (36 ** 4)).toString(36).padStart(4, '0');
  if (actual !== match[3]) throw new Error('Code checksum does not match.');
  if (version === '1') {
    const blocks = [...body].map(token => EDITOR_PIECES[parseInt(token, 36)]);
    if (blocks.some(id => !id)) throw new Error('This code uses a road piece this version does not support.');
    return blocks;
  }
  let weather = 'clear';
  if (version === '3' || version === '4') {
    weather = WEATHER_KEYS[parseInt(body[0], 36)];
    body = body.slice(1);
    if (!weather || (version === '3' && weather === 'clear')) throw new Error('Unknown weather.');
  }
  const blocks = [];
  if (version === '4') {
    if (body.length % 3 || body.length > EDITOR_MAX * 3) throw new Error('This code is damaged.');
    for (let i = 0; i < body.length; i += 3) {
      const base = EDITOR_PIECES[parseInt(body[i], 36)];
      const mask = parseInt(body.slice(i + 1, i + 3), 36);
      if (!base || !(mask >= 0 && mask < (1 << EXTRA_KEYS.length))) {
        throw new Error('This code uses a road piece this version does not support.');
      }
      blocks.push(joinPiece(base, extrasFromMask(mask)));
    }
    Object.defineProperty(blocks, 'weather', { value: weather });
    return blocks;
  }
  if (body.length % 2 || body.length > EDITOR_MAX * 2) throw new Error('This code is damaged.');
  for (let i = 0; i < body.length; i += 2) {
    const base = EDITOR_PIECES[parseInt(body[i], 36)];
    const mask = parseInt(body[i + 1], 36);
    if (!base || !(mask >= 0 && mask < (1 << EXTRA_KEYS.length))) {
      throw new Error('This code uses a road piece this version does not support.');
    }
    blocks.push(joinPiece(base, extrasFromMask(mask)));
  }
  if (version === '3') Object.defineProperty(blocks, 'weather', { value: weather });
  return blocks;
}
function validateCustom(blocks, weather = blocks && blocks.weather) {
  if (!Array.isArray(blocks) || blocks.length < EDITOR_MIN)
    return { ok: false, error: 'Add at least ' + EDITOR_MIN + ' road pieces before driving.' };
  if (blocks.length > EDITOR_MAX)
    return { ok: false, error: 'A track can contain at most ' + EDITOR_MAX + ' road pieces.' };
  if (blocks.some(id => !validPiece(id)))
    return { ok: false, error: 'This layout contains an unknown road piece.' };
  try {
    const track = buildTrack(['start', ...blocks, 'finish'], {
      id: customTrackId(blocks, weather), name: 'My track', author: 30000, weather: weatherKey(weather)
    });
    if (!track.spawn || !track.finish || !track.mesh || !track.mesh.grid.size ||
        track.chain.some(link => !link.exit.p.every(Number.isFinite)))
      return { ok: false, error: 'This layout does not make a complete drivable road.' };
    if (trackFolds(track)) return { ok: false, error: 'The road crosses itself. Move or replace a bend.', track };
    track.author = Math.max(4000, Math.round(track.length / CUSTOM_PACE * 1000));
    return { ok: true, track };
  } catch (error) {
    return { ok: false, error: 'That combination could not be built. Try different pieces.' };
  }
}

/* ── orbitable 3D editor preview ─────────────────────────────────────────────
   Sample the very same composed block frames as emitBlock, rather than inventing
   a 3D-looking route from map points. Faces include road thickness, kerbs,
   walls, tunnel roofs and start/checkpoint/finish gates. A lightweight
   orthographic/painter renderer keeps this usable even in a Sites iframe. */
function previewMaterial(id) {
  const { base, extras } = splitPiece(id);
  if (base === 'ice' || extras.includes('ice')) return '#a5cedf';
  if (base === 'dirt' || extras.includes('dirt')) return '#937453';
  if (extras.includes('puddle')) return '#4e6a78';
  if (base === 'boost' || extras.includes('boost')) return '#5791ae';
  if (id === 'checkpoint') return '#85af87';
  if (id === 'finish') return '#d8d2ac';
  if (id === 'start') return '#849f8a';
  if (base === 'narrow' || extras.includes('narrow')) return '#60646a';
  return '#777d7d';
}
function editorPreviewGeometry(track) {
  const faces = [], samples = [];
  if (!track || !track.chain) return { faces, samples };
  const put = (corners, color, index, order, kind) =>
    faces.push({ corners, color, index, order, kind });
  const from = (link, t) => linkFrame(link, t);
  track.chain.forEach((link, linkIndex) => {
    const {def, id} = link;
    const index = linkIndex - 1; // start = -1; player blocks = 0..N-1
    const count = Math.max(8, Math.min(30, Math.ceil((def.samples || 12) / 1.4)));
    const hw = def.hw || 6;
    const wall = def.wall === undefined ? 0.95 : def.wall;
    // The preview flares a narrow piece out to meet a wider neighbour exactly as
    // the built road does, so the editor shows the funnel the car drives through
    // rather than a step the geometry does not have.
    const nearHw = offset => {
      const other = track.chain[linkIndex + offset];
      return other ? (other.def.hw || 6) : 0;
    };
    const prevHw = nearHw(-1), nextHw = nearHw(1);
    const span = def.len || 16;
    const blend = Math.min(6, span * 0.45);
    const ease = t => t * t * (3 - 2 * t);
    const halfAt = t => {
      let h = hw;
      if (prevHw > hw + 0.01) {
        const s = clamp((t * span) / blend, 0, 1);
        h = Math.max(h, hw + (prevHw - hw) * (1 - ease(s)));
      }
      if (nextHw > hw + 0.01) {
        const s = clamp(((1 - t) * span) / blend, 0, 1);
        h = Math.max(h, hw + (nextHw - hw) * (1 - ease(s)));
      }
      return h;
    };
    const row = t => {
      const w = from(link, t);
      const h = halfAt(t);
      const left = madd(w.p, w.x, -h);
      const right = madd(w.p, w.x, h);
      return {
        p: w.p, left, right,
        leftIn: madd(w.p, w.x, -(h - 0.55)),
        rightIn: madd(w.p, w.x, h - 0.55),
        centerL: madd(w.p, w.x, -0.11),
        centerR: madd(w.p, w.x, 0.11),
        underL: madd(left, w.y, -0.65),
        underR: madd(right, w.y, -0.65),
        wallL: madd(left, w.y, wall),
        wallR: madd(right, w.y, wall)
      };
    };
    let prev = row(0);
    for (let i = 1; i <= count; i++) {
      const next = row(i / count);
      samples.push({ a: prev.p, b: next.p, index });
      put([prev.underL, next.underL, next.left, prev.left], '#696d68', index, 0, 'side');
      put([prev.right, next.right, next.underR, prev.underR], '#535b59', index, 0, 'side');
      put([prev.left, prev.right, next.right, next.left], previewMaterial(id), index, 1, 'road');
      put([prev.left, prev.leftIn, next.leftIn, next.left], '#ddd5c0', index, 2, 'kerb');
      put([prev.rightIn, prev.right, next.right, next.rightIn], '#ddd5c0', index, 2, 'kerb');
      if (i % 3 !== 0) put([prev.centerL, prev.centerR, next.centerR, next.centerL],
        '#e4e2d2', index, 3, 'stripe');
      if (wall > 0.03) {
        put([prev.left, next.left, next.wallL, prev.wallL], '#c5bcb0', index, 4, 'wall');
        put([prev.wallR, next.wallR, next.right, prev.right], '#a49d8f', index, 4, 'wall');
      }
      if (def.ceiling) {
        put([prev.wallL, prev.wallR, next.wallR, next.wallL],
          '#777982', index, 5, 'roof');
      }
      prev = next;
    }
    // The gates are visible in the preview, so checkpoints are not anonymous road.
    if (def.trigger || def.start) {
      const gate = from(link, def.start ? 0.07 : 0.2);
      const x = gate.x, y = gate.y, z = gate.z, p = gate.p;
      const gateHw = halfAt(def.start ? 0.07 : 0.2);
      const left = madd(p, x, -gateHw + 0.4), right = madd(p, x, gateHw - 0.4);
      const wide = 0.29, high = 4.2;
      const gateColor = def.start ? '#4a936a' : def.trigger === 'finish' ? '#deae52' : '#91c2a1';
      const post = pt => {
        const top = madd(pt, y, high);
        put([madd(pt,x,-wide),madd(pt,x,wide),madd(top,x,wide),madd(top,x,-wide)],
          gateColor,index,6,'gate');
      };
      post(left); post(right);
      const beamL = madd(left,y,high), beamR=madd(right,y,high);
      put([madd(beamL,y,-wide),madd(beamR,y,-wide),beamR,beamL],gateColor,index,6,'gate');
    }
  });
  return { faces, samples };
}
function previewAxes(view) {
  const cy = Math.cos(view.yaw), sy = Math.sin(view.yaw);
  const cp = Math.cos(view.pitch), sp = Math.sin(view.pitch);
  return point => {
    const x = point[0], y = point[1], z = point[2];
    const right = x * cy - z * sy;
    const radial = x * sy + z * cy;
    return [right, radial * sp - y * cp, radial * cp + y * sp];
  };
}
function previewCameraLayout(points, view, width, height) {
  const rotate = previewAxes(view);
  if (!points.length) return { project: () => [width / 2, height / 2, 0], scale: 1 };
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  // Camera-fit is recomputed when rotating, so long roads never vanish offscreen.
  for (const point of points) {
    const p = rotate(point);
    minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
    minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
  }
  const scale = Math.min((width - 42) / Math.max(16, maxX - minX),
    (height - 42) / Math.max(16, maxY - minY)) * view.zoom;
  const centerX = (minX + maxX) / 2, centerY = (minY + maxY) / 2;
  return {
    scale,
    project: point => {
      const p = rotate(point);
      return [width / 2 + (p[0] - centerX) * scale,
        height / 2 + (p[1] - centerY) * scale, p[2]];
    }
  };
}
// A drag fires several pointer events per frame; drawing on the next frame
// rather than inside each event keeps a long course's orbit smooth.
let previewFrame = 0;
function scheduleEditorPreview() {
  if (previewFrame) return;
  previewFrame = requestAnimationFrame(() => {
    previewFrame = 0;
    renderEditorPreview();
  });
}
function renderEditorPreview() {
  const canvas = $('editorPreview');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.beginPath !== 'function') return;
  const w = canvas.width || 660, h = canvas.height || 420;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#d7e0dd'; ctx.fillRect(0, 0, w, h);
  if (!editorView.faces.length) return;
  const points = [];
  for (const face of editorView.faces) for (const p of face.corners) points.push(p);
  const camera = previewCameraLayout(points, editorView, w, h);
  const project = camera.project;
  // Sort whole polygons by camera depth. Highlight is a color on the existing
  // geometry, not an overlay that can glow through a tunnel or raised road.
  const polygons = editorView.faces.map(face => {
    const poly = face.corners.map(project);
    return { face, poly, depth: poly.reduce((sum, p) => sum + p[2], 0) / poly.length };
  });
  polygons.sort((a, b) => a.depth - b.depth || a.face.order - b.face.order);
  for (const {face, poly} of polygons) {
    const selected = face.index >= 0 && editorView.selected === face.index;
    ctx.beginPath();
    ctx.moveTo(poly[0][0], poly[0][1]);
    for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i][0], poly[i][1]);
    ctx.closePath();
    ctx.fillStyle = selected ?
      (face.kind === 'road' ? '#e5a347' :
       face.kind === 'kerb' || face.kind === 'stripe' ? '#ffdb8b' : '#c88539') :
      face.color;
    ctx.fill();
    if (selected && face.kind === 'road') {
      ctx.lineWidth = 1.1; ctx.strokeStyle = '#ffe0a4'; ctx.stroke();
    }
  }
  editorView.projectedSegments = editorView.samples.map(segment => {
    const a = project(segment.a), b = project(segment.b);
    return { a, b, index: segment.index };
  });
}
function drawEditorPreview(track) {
  editorView.track = track;
  const geometry = editorPreviewGeometry(track);
  editorView.faces = geometry.faces;
  editorView.samples = geometry.samples;
  renderEditorPreview();
}
function selectEditorPiece(index) {
  editorView.selected = Number.isInteger(index) && index >= 0 && index < editor.blocks.length
    ? index : null;
  if (editorView.selected !== null) loadEditorExtras(editor.blocks[editorView.selected]);
  const list = $('editorPieces');
  if (list.children) Array.from(list.children).forEach((li, i) => {
    li.classList.toggle('selected', i === editorView.selected);
    const button = li.querySelector && li.querySelector('.editorSelect');
    if (button) button.setAttribute('aria-pressed', String(i === editorView.selected));
  });
  renderEditorPreview();
  drawEditorMap(editorView.track);
}
function previewPick(x, y) {
  let best = -1, distance = Infinity;
  for (const segment of editorView.projectedSegments) {
    if (segment.index < 0 || segment.index >= editor.blocks.length) continue;
    const dx = segment.b[0] - segment.a[0], dy = segment.b[1] - segment.a[1];
    const lenSq = dx * dx + dy * dy || 1;
    const t = clamp(((x - segment.a[0]) * dx + (y - segment.a[1]) * dy) / lenSq, 0, 1);
    const px = segment.a[0] + dx * t, py = segment.a[1] + dy * t;
    const d = Math.hypot(x - px, y - py);
    if (d < distance) { distance = d; best = segment.index; }
  }
  return distance <= 19 ? best : -1;
}
function changeEditorZoom(factor) {
  editorView.zoom = clamp(editorView.zoom * factor, 0.55, 3.5);
  renderEditorPreview();
}
function resetEditorCamera() {
  editorView.yaw = 0.72; editorView.pitch = 0.68; editorView.zoom = 1;
  renderEditorPreview();
}
function wireEditorPreview() {
  const canvas = $('editorPreview');
  const location = event => {
    const box = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) * canvas.width / Math.max(1, box.width),
      y: (event.clientY - box.top) * canvas.height / Math.max(1, box.height)
    };
  };
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== undefined && event.button !== 0) return;
    const p = location(event);
    editorView.drag = { pointerId: event.pointerId, x: p.x, y: p.y, moved: 0 };
    if (canvas.setPointerCapture) canvas.setPointerCapture(event.pointerId);
    canvas.classList.add('dragging');
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', event => {
    const drag = editorView.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const p = location(event), dx = p.x - drag.x, dy = p.y - drag.y;
    drag.x = p.x; drag.y = p.y; drag.moved += Math.hypot(dx,dy);
    if (drag.moved > 3) {
      editorView.yaw += dx * 0.009;
      editorView.pitch = clamp(editorView.pitch + dy * 0.008, 0.13, 1.48);
      scheduleEditorPreview();
    }
    event.preventDefault();
  });
  const end = event => {
    const drag = editorView.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    editorView.drag = null;
    canvas.classList.remove('dragging');
    // Land the last rotation even if its frame has not run yet.
    if (drag.moved > 3 && previewFrame) {
      cancelAnimationFrame(previewFrame);
      previewFrame = 0;
      renderEditorPreview();
    }
    if (event.type === 'pointerup' && drag.moved < 5) {
      const p = location(event);
      const chosen = previewPick(p.x,p.y);
      if (chosen !== -1) selectEditorPiece(chosen);
    }
    if (canvas.releasePointerCapture && canvas.hasPointerCapture &&
        canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
  canvas.addEventListener('lostpointercapture', end);
  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    changeEditorZoom(Math.exp(-event.deltaY * 0.0012));
  }, { passive: false });
}

function drawEditorMap(track) {
  const canvas = $('editorMap');
  if (!canvas || typeof canvas.getContext !== 'function') return;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.beginPath !== 'function') return;
  const w = canvas.width || 440, h = canvas.height || 260;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#e7e4da';
  ctx.fillRect(0, 0, w, h);
  if (!track) return;
  const points = [];
  for (const link of track.chain) for (const sample of link.samples) points.push(sample);
  if (!points.length) return;
  const xs = points.map(p => p[0]), zs = points.map(p => p[2]);
  const loX = Math.min(...xs), hiX = Math.max(...xs);
  const loZ = Math.min(...zs), hiZ = Math.max(...zs);
  const scale = Math.min((w - 48) / Math.max(24, hiX - loX), (h - 48) / Math.max(24, hiZ - loZ));
  const xy = p => [w / 2 + (p[0] - (hiX + loX) / 2) * scale,
                    h / 2 - (p[2] - (hiZ + loZ) / 2) * scale];
  ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.beginPath();
  points.forEach((p, i) => { const pos = xy(p); if (!i) ctx.moveTo(...pos); else ctx.lineTo(...pos); });
  ctx.lineWidth = 12; ctx.strokeStyle = '#bcb7a8'; ctx.stroke();
  ctx.lineWidth = 3; ctx.strokeStyle = '#38352e'; ctx.stroke();
  const mark = (p, color) => {
    const pos = xy(p);
    ctx.beginPath(); ctx.arc(pos[0], pos[1], 5, 0, TAU);
    ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#fffdf7'; ctx.stroke();
  };
  if (editorView.selected != null && track.chain[editorView.selected + 1]) {
    const selected = track.chain[editorView.selected + 1];
    ctx.beginPath();
    selected.samples.forEach((p,i) => {
      const xyPoint = xy(p);
      if (!i) ctx.moveTo(...xyPoint); else ctx.lineTo(...xyPoint);
    });
    ctx.lineWidth = 7; ctx.strokeStyle = '#d38a2f'; ctx.stroke();
  }
  mark(points[0], '#47835f');
  mark(points[points.length - 1], '#b45309');
}
function refreshEditor() {
  const list = $('editorPieces');
  list.replaceChildren();
  editor.blocks.forEach((id, index) => {
    const li = el('li', editorView.selected === index ? 'selected' : '');
    // Dropping a piece onto another moves it there. The arrows stay for touch
    // and keyboard, where a drag is not available.
    li.draggable = true;
    li.addEventListener('dragstart', event => {
      draggingPiece = index;
      li.className = (editorView.selected === index ? 'selected ' : '') + 'dragging';
      if (event.dataTransfer) { try {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(index));
      } catch (error) { /* some embeds expose no data store */ } }
    });
    li.addEventListener('dragend', () => { draggingPiece = null; refreshEditor(); });
    li.addEventListener('dragover', event => {
      if (draggingPiece === null || draggingPiece === index) return;
      event.preventDefault();
      if (event.dataTransfer) { try { event.dataTransfer.dropEffect = 'move'; } catch (error) {} }
    });
    li.addEventListener('drop', event => {
      event.preventDefault();
      let from = draggingPiece;
      if (from === null && event.dataTransfer) from = Number(event.dataTransfer.getData('text/plain'));
      moveBlockTo(from, index);
    });
    li.appendChild(el('span', 'partNumber', String(index + 1).padStart(2, '0')));
    const select = el('button', 'editorSelect', pieceLabel(id));
    select.type = 'button';
    select.setAttribute('aria-label', 'Select ' + pieceLabel(id) + ' block ' + (index + 1));
    select.setAttribute('aria-pressed', String(editorView.selected === index));
    select.addEventListener('click', () => selectEditorPiece(index));
    li.appendChild(select);
    const action = (label, desc, allowed, change) => {
      const button = el('button', 'quiet', label);
      button.type = 'button'; button.disabled = !allowed;
      button.setAttribute('aria-label', desc + ' ' + (index + 1));
      button.addEventListener('click', () => { change(); refreshEditor(); });
      li.appendChild(button);
    };
    action('+', 'Insert the chosen piece and extras after block', editor.blocks.length < EDITOR_MAX,
      () => { editor.blocks.splice(index + 1, 0, withEditorExtras($('editorPiece').value)); editorView.selected = index + 1; });
    action('↑', 'Move block up', index > 0, () => {
      [editor.blocks[index - 1], editor.blocks[index]] = [editor.blocks[index], editor.blocks[index - 1]];
      editorView.selected = index - 1;
    });
    action('↓', 'Move block down', index < editor.blocks.length - 1, () => {
      [editor.blocks[index + 1], editor.blocks[index]] = [editor.blocks[index], editor.blocks[index + 1]];
      editorView.selected = index + 1;
    });
    action('×', 'Remove block', true, () => {
      editor.blocks.splice(index, 1);
      editorView.selected = editor.blocks.length ? Math.min(index, editor.blocks.length - 1) : null;
    });
    list.appendChild(li);
  });
  $('editorCount').textContent = editor.blocks.length + '/' + EDITOR_MAX +
    ' road pieces · Start and Finish are automatic';
  const validation = validateCustom(editor.blocks, editor.weather);
  editorValidation = validation;
  const status = $('editorStatus');
  status.className = 'note' + (validation.ok ? '' : ' invalid');
  status.textContent = validation.ok
    ? 'Road ready · ' + validation.track.checkpoints.length + ' checkpoints · ' +
      Math.round(validation.track.length) + ' m · ' + WEATHER[weatherKey(editor.weather)].label + '. Test the drive before posting.'
    : validation.error;
  $('editorTest').disabled = !validation.ok;
  $('editorSave').disabled = !validation.ok;
  paintPostButton(validation);
  let previewTrack = validation.track || null;
  // Incomplete or intersecting courses still need a visual preview to fix them.
  if (!previewTrack && editor.blocks.every(id => validPiece(id))) {
    try { previewTrack = buildTrack(['start', ...editor.blocks, 'finish'],
      { id: 'preview', name: editor.name, author: 30000 }); } catch (error) {}
  }
  paintEditorExtras();
  drawEditorPreview(previewTrack);
  drawEditorMap(previewTrack);
  return validation;
}
// The drag-and-drop reorder: take the piece out and put it back where it was
// dropped. Same result as the arrows, one gesture.
function moveBlockTo(from, to) {
  if (!Number.isInteger(from) || from < 0 || from >= editor.blocks.length ||
      !Number.isInteger(to) || to < 0 || to >= editor.blocks.length) { draggingPiece = null; refreshEditor(); return; }
  if (from !== to) {
    const [piece] = editor.blocks.splice(from, 1);
    editor.blocks.splice(to, 0, piece);
    editorView.selected = to;
  }
  draggingPiece = null;
  refreshEditor();
}
function openEditor(draft, slot) {
  if (draft) {
    editor = { weather: weatherKey(draft.weather), name: cleanTrackName(draft.name), blocks: draft.blocks.slice(),
      slot: Number.isInteger(slot) ? slot : null,
      posted: draft.posted && typeof draft.posted.code === 'string'
        ? { id: draft.posted.id || null, code: draft.posted.code } : null };
    editorView.selected = null;
    editorExtras.clear();
  }
  paintEditorExtras();
  setMode('editor'); setPaused(false);
  $('editorName').value = editor.name;
  $('editorWeather').value = editor.weather;
  $('barTrack').textContent = 'editor · custom track';
  refreshEditor();
  setScreens();
}
function saveCustomTrack() {
  const validation = refreshEditor();
  if (!validation.ok) return false;
  editor.name = cleanTrackName($('editorName').value);
  $('editorName').value = editor.name;
  if (!Array.isArray(saved.custom)) saved.custom = [];
  const record = { name: editor.name, blocks: editor.blocks.slice(), weather: weatherKey(editor.weather) };
  // Which published version this draft is, so reopening it knows whether the
  // editor still matches the public list.
  if (editor.posted && editor.posted.code) record.posted = { id: editor.posted.id || null, code: editor.posted.code };
  if (Number.isInteger(editor.slot) && saved.custom[editor.slot]) {
    saved.custom[editor.slot] = record;
  } else {
    if (saved.custom.length >= EDITOR_LIMIT) {
      // A full library blocks the save, not the post: say both, so the track in
      // the editor is not lost and the player knows they can still share it.
      $('editorStatus').textContent = 'Your local library is full (30 tracks). Delete one in My tracks, or post this track now without saving.';
      return false;
    }
    editor.slot = saved.custom.push(record) - 1;
  }
  persist('custom');
  $('editorStatus').textContent = 'Saved locally · ' + editor.name;
  refreshMenu();
  return true;
}
function startCustomTrack(draft, publicTrack, testDrive) {
  const validation = validateCustom(draft.blocks, draft.weather);
  if (!validation.ok) { $('editorStatus').textContent = validation.error; return false; }
  setMode('race'); setPaused(false);
  loadRace('custom', { name: cleanTrackName(draft.name), blocks: draft.blocks.slice(), weather: weatherKey(draft.weather),
    publicTrack: typeof publicTrack === 'string' ? publicTrack : null,
    testDrive: testDrive === true });
  setScreens();
  return true;
}
// A saved course that still matches the version its author posted is that
// public course, so its runs belong on the board.
function publishedId(track) {
  if (!track || !track.posted || !track.posted.id) return null;
  try { return encodeTrackCode(track.blocks, track.weather) === track.posted.code ? track.posted.id : null; }
  catch (error) { return null; }
}
function refreshCustomList() {
  const list = $('customTrackList');
  list.replaceChildren();
  const tracks = Array.isArray(saved.custom) ? saved.custom : [];
  $('menuCustomTab').textContent = 'My tracks · ' + tracks.length;
  if (!tracks.length) {
    const empty = el('li');
    empty.appendChild(el('span', 'empty', 'No saved tracks yet. Build the first.'));
    list.appendChild(empty);
  }
  tracks.forEach((track, index) => {
    if (!track || !Array.isArray(track.blocks)) return;
    const li = el('li');
    li.appendChild(el('span', '', cleanTrackName(track.name) + ' · ' + track.blocks.length + ' pieces'));
    const action = (label, handler) => {
      const button = el('button', 'quiet', label);
      button.type = 'button'; button.addEventListener('click', handler); li.appendChild(button);
      return button;
    };
    action('Drive', () => { editor.slot = index; startCustomTrack(track, publishedId(track)); });
    action('Edit', () => openEditor(track, index));
    // Two clicks rather than window.confirm: Google Sites embeds may block modals.
    const remove = action('Delete', () => {
      if (remove.textContent !== 'Confirm?') { remove.textContent = 'Confirm?'; return; }
      saved.custom.splice(index, 1);
      if (editor.slot === index) editor.slot = null;
      else if (Number.isInteger(editor.slot) && editor.slot > index) editor.slot--;
      persist('custom'); refreshMenu();
    });
    list.appendChild(li);
  });
}

// ── exports
export { DEFAULT_TRACK_NAME, EDITOR_LIMIT, EDITOR_MAX, EDITOR_MIN, EDITOR_PIECES, EDITOR_STARTER, changeEditorZoom, cleanTrackName, customTrackId, decodeTrackCode, editor, editorExtras, editorPreviewGeometry, editorValidation, editorView, encodeTrackCode, loadEditorExtras, moveBlockTo, openEditor, paintEditorExtras, previewCameraLayout, previewPick, publishedId, refreshCustomList, refreshEditor, renderEditorPreview, resetEditorCamera, saveCustomTrack, selectEditorPiece, startCustomTrack, toggleEditorExtra, validateCustom, wireEditorPreview, withEditorExtras };
