/* input, boot, hub surface and wiring.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, clamp, compose, sub, vlen } from './00-core.js';
import { dailyRecord, dailyStreak, persist, playerScope, saveDaily, saved, seedDate, startSaved } from './01-store.js';
import { R, canvas, initRenderer, resizeRenderer, skyFor, uploadMesh } from './03-renderer.js';
import { GROUND_Y } from './04-mesh.js';
import { BLOCKS, EXTRA_KEYS, PIECE_EXTRAS, joinPiece, linkFrame, localCurveFrame, pieceDef, pieceExtras, pieceLabel, splitPiece, validPiece } from './05-blocks.js';
import { raycast } from './07-index.js';
import { buildTrack, layoutOf, trackFolds } from './08-build.js';
import { CAMPAIGN, CHAPTERS, MEDALS, careerPoints, medalFor, medalTimes } from './09-campaign.js';
import { dailyTrack } from './10-daily.js';
import { PARK_GATES, freeplayWorld, parkHeight, parkRoad, pushRing } from './11-park.js';
import { CAR, HITBOX, collideWalls, makeCar, stepCar } from './12-car.js';
import { audioTick, initAudio, toggleMute } from './13-audio.js';
import { autopilot, bailed, buildCarMeshes, buildGroundMesh, car, collectRing, current, freeplayBest, freeplayGates, ghostAt, isCustom, isFreeplay, keys, landFreeplay, loadRace, nextRing, race, respawnCar, ringMeshFor, signedAngle, stepRace, trackTricks, useTrack, world } from './14-race.js';
import { camera, drawScene, updateCamera } from './15-view.js';
import { el, goldCount, mode, packGhost, paintBest, paintCrowd, paintHud, paintMedals, paused, setMode, setScreens, unpackGhost } from './16-ui.js';
import { EDITOR_LIMIT, EDITOR_MAX, EDITOR_MIN, EDITOR_PIECES, EDITOR_STARTER, changeEditorZoom, customTrackId, decodeTrackCode, editor, editorExtras, editorPreviewGeometry, editorView, encodeTrackCode, loadEditorExtras, moveBlockTo, openEditor, paintEditorExtras, previewCameraLayout, previewPick, publishedId, refreshEditor, renderEditorPreview, resetEditorCamera, saveCustomTrack, selectEditorPiece, startCustomTrack, toggleEditorExtra, validateCustom, wireEditorPreview, withEditorExtras } from './17-editor.js';
import { closeNamePopup, deletePublicTrack, drivePublic, hideTrackBoard, nextTimesLabel, openMenu, openNamePopup, paintPostButton, placeTrackBoard, postPublicTrack, postState, publicTracks, refreshMenu, refreshPublicList, renderPublicList, restartRace, setPublicTracks, showMenuLibrary, startCampaign, startDaily, startFreeplay, submitNamePopup, timeLabel, togglePause } from './18-tracks.js';

/* ── input ────────────────────────────────────────────────────────────────── */
const DRIVE_KEYS = { arrowup: 'gas', w: 'gas', arrowdown: 'brake', s: 'brake',
  arrowleft: 'left', a: 'left', arrowright: 'right', d: 'right' };

function onKeyDown(event) {
  const key = event.key || '';
  const lower = key.toLowerCase();
  if (event.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target.tagName)) return;
  initAudio();
  if (lower === 'm') { toggleMute(); event.preventDefault(); return; }
  if (lower === 'escape') {
    if (mode === 'race') togglePause();
    else if (mode === 'editor') openMenu();
    event.preventDefault(); return;
  }
  if (mode === 'race' && paused) return;
  if (lower === 'r') { if (mode === 'race') { restartRace(); event.preventDefault(); } return; }
  if (lower === 'n' && mode === 'race' && isFreeplay()) { startFreeplay(); event.preventDefault(); return; }
  if (lower === 'backspace') {
    if (mode === 'race' && (race.state === 'running' || race.state === 'ready')) respawnCar();
    event.preventDefault();
    return;
  }
  const action = DRIVE_KEYS[lower];
  if (action) { keys[action] = true; event.preventDefault(); }
  if (lower === ' ' || lower === 'spacebar') { keys.handbrake = true; event.preventDefault(); }
}

function onKeyUp(event) {
  const lower = (event.key || '').toLowerCase();
  const action = DRIVE_KEYS[lower];
  if (action) keys[action] = false;
  if (lower === ' ' || lower === 'spacebar') keys.handbrake = false;
}

/* ── boot and the frame loop ──────────────────────────────────────────────── */
let accumulator = 0;
let lastFrameTime = 0;
const FIXED_STEP = 1 / 120;

function tick(now) {
  const elapsed = lastFrameTime ? (now - lastFrameTime) / 1000 : 0;
  lastFrameTime = now;
  const dt = clamp(elapsed, 0, 0.05);
  if (mode === 'race' && !paused) {
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED_STEP && steps < 8) {
      stepRace(FIXED_STEP, autopilot ? autopilot() : undefined);
      accumulator -= FIXED_STEP;
      steps++;
    }
    if (steps >= 8) accumulator = 0;
    paintHud();
    audioTick(car, race.state === 'running');
  }
  // Nothing is drawn under the home screen: the loop keeps running so a race
  // starts without a hitch, but the camera and the frame are idle.
  if (mode !== 'menu') {
    updateCamera(dt || 1 / 60);
    drawScene(dt || 1 / 60);
  }
  requestAnimationFrame(tick);
}

function centerline(track) {
  const points = [];
  if (!track) return points;
  for (const link of track.chain) {
    const def = link.def;
    const samples = def.samples || 12;
    for (let i = 0; i < samples; i++) {
      const w = linkFrame(link, i / samples);
      points.push({ p: w.p, f: w.z, u: w.y });
    }
  }
  return points;
}

function nearestCenterline(point, track) {
  const points = centerline(track || world);
  let best = -1, bestDistance = Infinity;
  for (let i = 0; i < points.length; i++) {
    const distance = vlen(sub(points[i].p, point));
    if (distance < bestDistance) { bestDistance = distance; best = i; }
  }
  return { distance: bestDistance, index: best, sample: best >= 0 ? points[best] : null, points };
}

/* Only official campaign bests feed the pace comparison. Do not put this large
   record set in __boredSnapshot: snapshots also feed daily and analytics. */
window.__boredCareerRecords = () => {
  try {
    if (playerScope && localStorage.getItem('bored.player.active') !== playerScope) return [];
  } catch { return []; }
  return CAMPAIGN.flatMap(entry => {
  const best = saved.best[entry.id];
  return best && Number.isInteger(best.ms) && best.ms > 0 &&
    best.layout === layoutOf(entry.blocks)
    ? [{ track: entry.id, ms: best.ms, layout: best.layout }]
    : [];
  });
};

/* ── what the hub reads ───────────────────────────────────────────────────── */
window.__boredSnapshot = () => ({
  slug: 'trackbound',
  medals: goldCount(),
  points: careerPoints(),
  // The hub holds the career sync and the board's ceiling to the campaign as
  // the game reports it, so adding a chapter does not need the hub edited too.
  campaign: CAMPAIGN.length,
  runPoints: race.points | 0,
  open: !!(world && world.open),
  finished: race.state === 'finished' && !isCustom(),
  timeMs: race.state === 'finished' && race.finishedAt ? Math.round(race.finishedAt * 1000) : 0,
  seconds: race.state === 'finished' && race.finishedAt ? Math.round(race.finishedAt) : 0,
  track: world ? String(world.id) : '',
  daily: !!(world && world.id === 'daily'),
  // The daily challenge's goal is the medal, not a second count: the ladder is
  // derived from each morning's layout, so a fixed time cannot be fair.
  dailyGold: world && world.id === 'daily' && race.state === 'finished' &&
    (race.medal === 'gold' || race.medal === 'author') ? 1 : 0,
  dailyMs: world && world.id === 'daily' && race.state === 'finished' && race.finishedAt
    ? Math.round(race.finishedAt * 1000) : 0,
  dailyStreak: dailyStreak().current,
  freeplay: isFreeplay(),
  tricks: race.tricks | 0,
  score: race.points | 0,
  rings: race.rings | 0,
  ringTotal: world && world.rings ? world.rings.length : 0,
  freeplayBest: freeplayBest(),
  airMs: Math.round((race.bestAir || 0) * 1000),
  checkpoints: race.cp,
  checkpointTotal: race.cpTotal
});

/* ── wiring ───────────────────────────────────────────────────────────────── */
addEventListener('keydown', onKeyDown);
addEventListener('keyup', onKeyUp);
addEventListener('blur', () => { keys.gas = keys.brake = keys.left = keys.right = keys.handbrake = false; });
addEventListener('resize', () => resizeRenderer());

canvas.addEventListener('pointerdown', () => initAudio());

for (const pad of document.querySelectorAll('[data-drive]')) {
  const action = pad.dataset.drive;
  const set = value => event => {
    event.preventDefault();
    initAudio();
    keys[action] = value;
  };
  pad.addEventListener('pointerdown', set(true));
  pad.addEventListener('pointerup', set(false));
  pad.addEventListener('pointercancel', set(false));
  pad.addEventListener('pointerleave', set(false));
}


// Keep the editor's controls separate from the drive keys. Ice, dirt, narrow
// and tunnel used to be pieces of their own; they are extras now, so the picker
// lists road shapes and the chips under it add the surface to any of them.
// Dirt is a campaign surface only, so no chip offers it: a player's own track
// gets ice, a pinch, a tunnel, boost and a puddle.
const SURFACE_ONLY = ['ice', 'dirt', 'narrow', 'tunnel'];
const EDITOR_EXTRA_KEYS = EXTRA_KEYS.filter(key => key !== 'dirt');
for (const id of EDITOR_PIECES) {
  if (SURFACE_ONLY.includes(id)) continue;
  const option = el('option', '', pieceLabel(id));
  option.value = id;
  $('editorPiece').appendChild(option);
}
$('editorPiece').value = 'straight';
for (const key of EDITOR_EXTRA_KEYS) {
  const chip = el('button', '', PIECE_EXTRAS[key].label);
  chip.type = 'button';
  chip.dataset.mod = key;
  chip.setAttribute('aria-pressed', 'false');
  chip.addEventListener('click', () => toggleEditorExtra(key));
  $('editorExtras').appendChild(chip);
}
paintEditorExtras();
$('editorName').addEventListener('input', () => { editor.name = $('editorName').value; paintPostButton(); });
$('editorAdd').addEventListener('click', () => {
  if (editor.blocks.length >= EDITOR_MAX) return;
  editor.blocks.push(withEditorExtras($('editorPiece').value));
  editorView.selected = editor.blocks.length - 1;
  refreshEditor();
});
wireEditorPreview();
$('previewZoomIn').addEventListener('click', () => changeEditorZoom(1.25));
$('previewZoomOut').addEventListener('click', () => changeEditorZoom(1 / 1.25));
$('previewReset').addEventListener('click', resetEditorCamera);
$('menuCampaignTab').addEventListener('click', () => showMenuLibrary('campaign'));
$('menuCustomTab').addEventListener('click', () => showMenuLibrary('custom'));
$('menuPublicTab').addEventListener('click', () => {
  showMenuLibrary('public');
  if (!publicTracks) void refreshPublicList();
});
$('menuPublicReload').addEventListener('click', () => { setPublicTracks(null); void refreshPublicList(); });
// Scrolling the list moves the rows out from under the box, so put it away.
$('publicTrackList').addEventListener('scroll', hideTrackBoard, { passive: true });
$('menuNewTrack').addEventListener('click', () => openEditor({ name: 'My track', blocks: EDITOR_STARTER }, null));
$('editorNew').addEventListener('click', () => openEditor({ name: 'My track', blocks: EDITOR_STARTER }, null));
$('editorBack').addEventListener('click', () => openMenu());
$('editorTest').addEventListener('click', () =>
  startCustomTrack({ name: $('editorName').value, blocks: editor.blocks }, null, true));
$('editorSave').addEventListener('click', () => saveCustomTrack());
$('editorPost').addEventListener('click', () => { void postPublicTrack(); });
$('namePopupPost').addEventListener('click', () => { submitNamePopup(); });
$('namePopupCancel').addEventListener('click', () => { closeNamePopup(); });
// Typing the new name must not drive the car; Enter posts it, Escape puts it away.
$('namePopup').addEventListener('keydown', event => {
  if (event.key === 'Escape') { event.preventDefault(); closeNamePopup(); }
  else if (event.key === 'Enter') { event.preventDefault(); submitNamePopup(); }
});
$('btnEditor').addEventListener('click', () => openEditor());
$('pauseEdit').addEventListener('click', () => openEditor(current.draft, editor.slot));
$('resEdit').addEventListener('click', () => openEditor(current.draft, editor.slot));
$('btnMenu').addEventListener('click', () => openMenu());
$('btnDaily').addEventListener('click', () => startDaily());
$('btnFreeplay').addEventListener('click', () => startFreeplay());
$('pauseNewPark').addEventListener('click', () => {
  if (!isFreeplay()) return;
  setMode('race');
  setPaused(false);
  loadRace('freeplay', (Math.random() * 0xFFFFFFFF) >>> 0);
  setScreens();
});
$('pauseResume').addEventListener('click', () => togglePause());
$('pauseRestart').addEventListener('click', () => restartRace());
$('pauseGhost').addEventListener('click', () => {
  race.ghostOn = !race.ghostOn;
  saved.ghost = race.ghostOn;
  persist('ghost');
  $('pauseGhost').textContent = 'Ghost: ' + (race.ghostOn ? 'on' : 'off');
});
$('pauseMute').addEventListener('click', () => toggleMute());
$('pauseMenu').addEventListener('click', () => openMenu());
$('resRestart').addEventListener('click', () => restartRace());
$('resRivalBtn').addEventListener('click', () => restartRace());
$('resNext').addEventListener('click', () => {
  if (current.kind === 'campaign' && current.index < CAMPAIGN.length - 1) startCampaign(current.index + 1);
  else restartRace();
});
$('resMenu').addEventListener('click', () => openMenu());


/* ── test surface: the suite drives the real functions, not copies ────────── */
window.__test = {
  CAMPAIGN, CHAPTERS, BLOCKS, CAR, MEDALS, HITBOX, GROUND_Y, skyFor,
  buildTrack, trackFolds, raycast, stepCar, collideWalls, makeCar, stepRace, compose, localCurveFrame,
  medalTimes, medalFor, dailyTrack, ghostAt, goldCount, centerline, nearestCenterline,
  car: () => car,
  world: () => world,
  race,
  keys,
  camera,
  current: () => current,
  mode: () => mode,
  layoutOf,
  snapshot: () => window.__boredSnapshot(),
  startCampaign, startDaily, loadRace, restartRace, respawnCar, useTrack,
  startFreeplay, freeplayWorld, parkHeight, parkRoad, PARK_GATES, isFreeplay, trackTricks, signedAngle,
  freeplayGates, collectRing, nextRing, ringMeshFor, pushRing,
  landFreeplay, bailed, freeplayBest, careerPoints,
  seedDate, dailyRecord, dailyStreak, saveDaily, packGhost, unpackGhost, paintCrowd,
  openMenu, toggleMute,
  EDITOR_PIECES, EDITOR_MIN, EDITOR_MAX, validateCustom, encodeTrackCode, decodeTrackCode,
  PIECE_EXTRAS, EXTRA_KEYS, EDITOR_EXTRA_KEYS, splitPiece, joinPiece, pieceExtras, pieceDef, pieceLabel, validPiece,
  editorExtras, toggleEditorExtra, loadEditorExtras, paintEditorExtras,
  placeTrackBoard, hideTrackBoard, renderPublicList,
  customTrackId, openEditor, refreshEditor, saveCustomTrack, startCustomTrack,
  editorDraft: () => editor, customTracks: () => saved.custom, showMenuLibrary,
  refreshPublicList, drivePublic, postPublicTrack, postState, paintPostButton, moveBlockTo,
  openNamePopup, closeNamePopup, submitNamePopup, namePopupOpen: () => !$('namePopup').hidden,
  deletePublicTrack, publishedId, timeLabel, nextTimesLabel,
  publicTracks: () => publicTracks,
  editorView, previewCameraLayout, editorPreviewGeometry, previewPick, selectEditorPiece,
  renderEditorPreview, changeEditorZoom, resetEditorCamera,
  render: () => { updateCamera(1 / 60); drawScene(1 / 60); }
};

function boot() {
  const ready = initRenderer();
  if (ready) {
    R.bufs.ground = uploadMesh(buildGroundMesh());
    buildCarMeshes();
  }
  openMenu();
  setScreens();
  requestAnimationFrame(tick);
  startSaved(() => {
    race.ghostOn = saved.ghost !== false;
    $('pauseGhost').textContent = 'Ghost: ' + (race.ghostOn ? 'on' : 'off');
    $('pauseMute').textContent = 'Sound: ' + (saved.mute ? 'off' : 'on');
    paintMedals();
    // A layout can change between releases: a ghost made on yesterday's road
    // would chase the wrong corners, so stale bests are dropped on load.
    let pruned = 0;
    for (const key of Object.keys(saved.best)) {
      const entry = CAMPAIGN.find(item => item.id === key);
      if (entry && saved.best[key].layout !== layoutOf(entry.blocks)) { delete saved.best[key]; pruned++; }
    }
    // Older builds filed every daily run under the single id "daily", which is
    // how a stale ghost outlived its road. Those records belong to no day.
    if (saved.best.daily) { delete saved.best.daily; pruned++; }
    if (pruned) persist('best');
    if (world && race.state === 'ready') {
      // A track is already on screen: hand it its best time and ghost now.
      const best = saved.best[world.id];
      const alive = best && Number.isFinite(best.ms) && (!best.layout || best.layout === layoutOf(world.blocks));
      race.best = alive ? best : null;
      race.ghost = race.best && Array.isArray(race.best.ghost) ? race.best.ghost : null;
      paintBest();
    }
    if (!Array.isArray(saved.custom)) saved.custom = [];
    saved.custom = saved.custom.filter(track => track && Array.isArray(track.blocks) &&
      track.blocks.length >= EDITOR_MIN && track.blocks.length <= EDITOR_MAX &&
      track.blocks.every(id => validPiece(id))).slice(0, EDITOR_LIMIT);
    if (mode === 'menu') refreshMenu();
  });
}

boot();
