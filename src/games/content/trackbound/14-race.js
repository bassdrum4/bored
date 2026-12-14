/* race state, ghosts and the car meshes.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, FRAME0, TAU, clamp, cross, dot, lerp, madd, mixv, norm, rot, sub, toLocal, vlen } from './00-core.js';
import { WEATHER, weatherKey } from './00-core.js';
import { dailyRecord, persist, saveDaily, saved, seedDate } from './01-store.js';
import { PALETTE, R, applySky, gl, skyFor, uploadMesh } from './03-renderer.js';
import { GROUND_Y, meshNew, pushBox, pushQuad, pushTri, shade } from './04-mesh.js';
import { buildTrack, layoutOf } from './08-build.js';
import { CAMPAIGN, CHAPTERS, MEDALS, PARK_POINTS, bestOnLayout, medalFor } from './09-campaign.js';
import { dailyTrack } from './10-daily.js';
import { PARK_EDGE, PARK_HALF, freeplayWorld, pushRing } from './11-park.js';
import { CAR, makeCar, stepCar } from './12-car.js';
import { blip, chime } from './13-audio.js';
import { camera, wheelSpin } from './15-view.js';
import { paintBest, paintMedals, paintSplit, reportDaily, setScreens } from './16-ui.js';
import { cleanTrackName, customTrackId, validateCustom } from './17-editor.js';
import { postPublicRun, refreshMenu, showResult } from './18-tracks.js';
import { loadCarModel } from './03a-assets.js';

/* ── world and race state ─────────────────────────────────────────────────── */
const keys = { gas: false, brake: false, left: false, right: false, handbrake: false };
const readInput = () => ({
  gas: keys.gas, brake: keys.brake, handbrake: keys.handbrake,
  steer: (keys.right ? 1 : 0) - (keys.left ? 1 : 0)
});

let world = null;
let car = null;
let current = { kind: 'campaign', index: 0, track: null };
const isFreeplay = () => current.kind === 'freeplay';
const isCustom = () => current.kind === 'custom';
const race = {
  state: 'menu', t: 0, cp: 0, cpTotal: 0, finishedAt: null, medal: null,
  respawn: null, record: [], recordClock: 0, best: null, ghost: null, splits: [],
  ghostOn: saved.ghost !== false, message: '', messageUntil: 0,
  missing: 0, boostFlash: 0, thud: 0,
  tricks: 0, points: 0, air: 0, spinDeg: 0, flipDeg: 0, bestAir: 0, safeClock: 0,
  combo: 1, comboClock: 0, bestTrick: 0, lastPoints: 0, stuck: 0,
  rings: 0, laps: 0, ringClock: 0, clean: 0, rival: null,
  weather: null, weatherCue: ''
};
let autopilot = null;
// The menu rebuilds a world of its own, so it hands the new race state over
// here instead of assigning bindings this module owns.
function setRace(nextWorld, nextCar, nextCurrent) {
  world = nextWorld;
  car = nextCar;
  current = nextCurrent;
}

function loadRace(kind, value) {
  let track;
  if (kind === 'campaign') {
    const entry = CAMPAIGN[clamp(value, 0, CAMPAIGN.length - 1)];
    track = buildTrack(entry.blocks, entry);
    current = { kind: 'campaign', index: CAMPAIGN.indexOf(entry), track };
  } else if (kind === 'custom') {
    const layout = validateCustom(value.blocks, value.weather);
    if (!layout.ok) throw new Error(layout.error);
    track = layout.track;
    track.id = customTrackId(value.blocks, value.weather);
    track.name = cleanTrackName(value.name);
    current = { kind: 'custom', index: 0,
      draft: { name: track.name, blocks: value.blocks.slice(), weather: track.weather },
      publicTrack: typeof value.publicTrack === 'string' ? value.publicTrack : null,
      testDrive: value.testDrive === true, track };
  } else if (kind === 'daily') {
    const seed = (window.__boredSeed && window.__boredSeed.seed) || 1;
    track = dailyTrack(seed);
    track.id = 'daily';
    track.name = 'Daily';
    // The author rung comes from dailyTrack(): the ribbon's own length. It used
    // to be overwritten here with a flat 32 seconds, which every finished run
    // beat.
    current = { kind: 'daily', index: 0, track };
  } else if (kind === 'freeplay') {
    const seed = Number.isFinite(value) ? (value >>> 0) : ((Math.random() * 0xFFFFFFFF) >>> 0);
    track = freeplayWorld(seed);
    current = { kind: 'freeplay', index: 0, seed, track };
  }
  useTrack(track);
}

function useTrack(track) {
  applySky(skyFor(current), track.weather);
  world = track;
  car = makeCar(track.spawn);
  race.state = 'ready';
  race.t = 0;
  race.cp = 0;
  race.cpTotal = track.checkpoints.length;
  race.finishedAt = null;
  race.medal = null;
  race.respawn = { p: track.spawn.p.slice(), x: track.spawn.x.slice(), y: track.spawn.y.slice(), z: track.spawn.z.slice() };
  race.record = [];
  race.recordClock = -1;
  race.missing = 0;
  race.boostFlash = 0;
  race.thud = 0;
  race.tricks = 0;
  race.points = 0;
  race.combo = 1;
  race.comboClock = 0;
  race.bestTrick = 0;
  race.lastPoints = 0;
  race.air = 0;
  race.spinDeg = 0;
  race.flipDeg = 0;
  race.bestAir = 0;
  race.safeClock = 0;
  race.stuck = 0;
  race.rings = 0;
  race.laps = 0;
  race.ringClock = 0;
  race.clean = 0;
  race.publicSent = false;
  const stored = track.id === 'daily' ? dailyRecord(seedDate()) : saved.best[track.id];
  // A best only counts on the road it was set on. The layout stamp is compared
  // in one place, so an edited course shows no time and no ghost until it is
  // raced again, and an older record without a stamp does not survive either.
  race.best = bestOnLayout(stored, layoutOf(track.blocks)) ? stored : null;
  race.weather = null;
  race.weatherCue = '';
  race.ghost = race.best && Array.isArray(race.best.ghost) ? race.best.ghost : null;
  // The fastest other run of the day, if one has been fetched for this record.
  race.rival = race.best && race.best.rival && Array.isArray(race.best.rival.ghost) ? race.best.rival : null;
  race.splits = [];
  rebuildRender();
  paintBest();
  paintMedals();
  const chapter = current.kind === 'campaign' ? CHAPTERS[(CAMPAIGN[current.index] || {}).chapter] : null;
  $('barTrack').textContent = (chapter ? chapter.name + ' · ' : '') + track.name + (track.weather && track.weather !== 'clear' ? ' · ' + WEATHER[track.weather].label : '') + ' · ' +
    (isFreeplay() ? 'stunt park' : track.blocks.length + ' blocks');
  $('btnMenu').hidden = false;
  setScreens();
  showMessage('press W to start', 4);
}

function respawnCar() {
  let frame = race.respawn || { p: world.spawn.p, x: world.spawn.x, y: world.spawn.y, z: world.spawn.z };
  // A park respawn has to be on ground the car can drive from. The rim is not:
  // a stored point up there puts the car straight back onto the slope it just
  // stalled on, so the plaza is the fallback.
  if (isFreeplay() && Math.hypot(frame.p[0], frame.p[2]) > PARK_HALF - PARK_EDGE - 12) {
    frame = { p: world.spawn.p, x: world.spawn.x, y: world.spawn.y, z: world.spawn.z };
  }
  car.p = madd(frame.p, frame.y, CAR.ride + 0.02);
  car.f = frame.z.slice();
  car.u = frame.y.slice();
  car.v = [0, 0, 0];
  car.grounded = true;
  car.airTime = 0;
  car.boost = 0;
  if (isFreeplay()) {
    race.air = 0;
    race.spinDeg = 0;
    race.flipDeg = 0;
    race.safeClock = 1.2;
    race.combo = 1;
    race.comboClock = 0;
  }
  showMessage('respawn', 0.8);
}

// Signed rotation from one heading to another around an axis, in radians.
function signedAngle(from, to, axis) {
  return Math.atan2(dot(cross(from, to), axis), dot(from, to));
}

/* Freeplay is about the air, and the run is the point: every landing pays for
   the time off the ground and the rotation on the way, multiplied by the combo
   you have kept going. Land on the roof, hit a wall or wait too long between
   tricks and the chain starts again. The last patch of good road is remembered
   for respawns, and a personal best is banked as soon as it is beaten. */
const COMBO_WINDOW = 3.4, COMBO_MAX = 8;

function freeplayBest() {
  return (saved.freeplay && saved.freeplay.best) || 0;
}

function bankScore() {
  // Only the park keeps a stunt run: a campaign track is ranked on its clock,
  // so the points a wall-free lap collects are the run's own, not a record.
  if (!isFreeplay()) return false;
  if (race.points <= freeplayBest()) return false;
  saved.freeplay = {
    best: race.points, tricks: race.tricks, bestTrick: race.bestTrick,
    air: Math.round((race.bestAir || 0) * 1000),
    rings: race.rings | 0, laps: race.laps | 0,
    date: (window.__boredSeed && window.__boredSeed.date) || ''
  };
  persist('freeplay');
  paintBest();
  return true;
}

function bailed(reason) {
  const chained = race.combo > 1;
  race.combo = 1;
  race.comboClock = 0;
  if (chained) showMessage('BAILED · ' + reason, 1.1);
  else if (reason) showMessage(reason, 0.9);
  blip(140, 0.18, 0.09, 'sawtooth');
}

// Score a landing: air time, rotation, and the combo it was taken in.
function landFreeplay() {
  const air = race.air;
  const spin = Math.abs(race.spinDeg), flip = Math.abs(race.flipDeg);
  const rotation = Math.max(spin, flip);
  if (car.u[1] < -0.25) { bailed('landed on the roof'); return; }
  if (air < 0.32) return;
  const line = Math.round(rotation / 90) * 90;
  let base = Math.round(air * 14 + Math.floor(rotation / 90) * 7 + (spin >= 330 && flip >= 330 ? 25 : 0));
  // Coming back flat pays a little more: it rewards the recovery, not just
  // the trick.
  const clean = car.u[1] > 0.82;
  if (clean) { base = Math.round(base * 1.25); race.clean = (race.clean || 0) + 1; }
  let name = 'AIR';
  if (spin >= 300 && flip >= 300) name = 'CORK ' + line;
  else if (flip >= 300) name = 'FLIP ' + line;
  else if (spin >= 300) name = 'SPIN ' + line;
  else if (air >= 1.5) name = 'BIG AIR';
  else if (air < 0.55) return;
  if (clean) name = 'CLEAN ' + name;
  const multiplier = race.combo || 1;
  const points = Math.max(4, base) * multiplier;
  race.points += points;
  race.tricks += 1;
  race.lastPoints = points;
  race.bestAir = Math.max(race.bestAir || 0, air);
  race.bestTrick = Math.max(race.bestTrick || 0, points);
  race.combo = Math.min(COMBO_MAX, multiplier + 1);
  race.comboClock = COMBO_WINDOW;
  showMessage(name + ' +' + points + (multiplier > 1 ? ' ×' + multiplier : ''), 1.15);
  blip(480 + Math.min(480, points * 5), 0.12, 0.1, 'triangle');
  bankScore();
}

function trackTricks(dt, wasGrounded, fPrev, uPrev) {
  if (car.grounded) {
    if (!wasGrounded && race.air > 0.32) landFreeplay();
    race.air = 0;
    race.spinDeg = 0;
    race.flipDeg = 0;
  } else {
    race.air += dt;
    const yaw = signedAngle(fPrev, car.f, uPrev) * 180 / Math.PI;
    const pitch = signedAngle(fPrev, car.f, norm(cross(uPrev, fPrev))) * 180 / Math.PI;
    if (Math.abs(yaw) > 0.6) race.spinDeg += yaw;
    if (Math.abs(pitch) > 0.6) race.flipDeg += pitch;
  }
  // The chain only survives if the next trick lands inside the window.
  if (race.combo > 1) {
    race.comboClock -= dt;
    if (race.comboClock <= 0) { race.combo = 1; race.comboClock = 0; }
  }
  // Wedged on a flank, nose into a wall, nothing moving: give it a moment and
  // put the car back on the last good road instead of waiting for a keypress.
  if (race.state === 'running' && car.grounded && vlen(car.v) < 0.8) {
    race.stuck += dt;
    if (race.stuck > 3.2) { race.stuck = 0; respawnCar(); showMessage('unwedged', 0.7); }
  } else {
    race.stuck = 0;
  }
  // Remember the last bit of road we were happy on: a fall puts us back there
  // instead of back at the grid, which is what makes the park worth wandering.
  // In the park it also has to be flat and inside the rim, or a stall on the
  // rim is remembered as a safe spot and the run cannot get out of it.
  const steady = !isFreeplay() ||
    (car.u[1] > 0.72 && Math.hypot(car.p[0], car.p[2]) < PARK_HALF - PARK_EDGE - 12);
  race.safeClock -= dt;
  if (steady && car.grounded && race.air < 0.05 && vlen(car.v) > 3 && race.safeClock <= 0) {
    race.safeClock = 0.7;
    race.respawn = {
      p: madd(car.p, car.u, -CAR.ride),
      x: norm(cross(car.u, car.f)),
      y: car.u.slice(),
      z: car.f.slice()
    };
  }
}

/* Gates: the gold rings are the park's goal. Crossing one pays out and feeds
   the combo, and puts it out until the route is swept; a clean sweep resets the
   whole set and pays a bonus that grows with every lap. */
function ringMeshFor(rings) {
  const mesh = meshNew();
  let next = -1;
  for (let i = 0; i < rings.length; i++) if (!rings[i].got) { next = i; break; }
  for (let i = 0; i < rings.length; i++) if (!rings[i].got) pushRing(mesh, rings[i], i === next);
  return mesh;
}

function rebuildRings() {
  if (!world || !world.rings) return;
  world.ringMesh = ringMeshFor(world.rings);
  if (!gl) return;
  freeBuffer(R.bufs.rings);
  R.bufs.rings = uploadMesh(world.ringMesh);
}

function nextRing() {
  if (!car || !world || !world.rings) return null;
  for (const ring of world.rings) {
    if (ring.got) continue;
    return { ring, distance: Math.hypot(ring.p[0] - car.p[0], ring.p[2] - car.p[2]) };
  }
  return null;
}

function collectRing(index) {
  const ring = world && world.rings && world.rings[index];
  if (!ring || ring.got) return;
  ring.got = true;
  race.rings = (race.rings || 0) + 1;
  const multiplier = race.combo || 1;
  const points = 50 * multiplier;
  race.points += points;
  race.lastPoints = points;
  race.bestTrick = Math.max(race.bestTrick || 0, points);
  race.combo = Math.min(COMBO_MAX, multiplier + 1);
  race.comboClock = COMBO_WINDOW;
  const total = world.rings.length;
  if (race.rings >= total) {
    race.laps = (race.laps || 0) + 1;
    const bonus = 250 * race.laps;
    race.points += bonus;
    // The first sweep of all sixteen rings is the only one the career keeps.
    const firstSweep = !saved.parkSwept;
    if (firstSweep) { saved.parkSwept = true; persist('parkSwept'); }
    race.ringClock = 4;
    race.combo = COMBO_MAX;
    race.comboClock = COMBO_WINDOW * 1.6;
    showMessage('PARK SWEPT ×' + race.laps + ' · +' + bonus +
      (firstSweep ? ' · CAREER +' + PARK_POINTS : ''), 2.2);
    chime([523, 659, 784, 1046, 1318]);
  } else {
    showMessage('RING ' + race.rings + '/' + total + ' · +' + points +
      (multiplier > 1 ? ' ×' + multiplier : ''), 1.1);
    blip(620 + race.rings * 20, 0.11, 0.1, 'triangle');
  }
  rebuildRings();
  bankScore();
}

// A gate counts when the car's path between two physics steps crosses the
// hoop's plane inside its mouth, so a fast pass cannot tunnel through one.
function freeplayGates(prevP, dt) {
  if (!world || !world.rings) return;
  if (race.ringClock > 0) {
    race.ringClock -= dt;
    if (race.ringClock <= 0) {
      race.ringClock = 0;
      for (const ring of world.rings) ring.got = false;
      race.rings = 0;
      rebuildRings();
      showMessage('rings back up · a sweep pays ' + 250 * (race.laps || 1), 1.4);
    }
  }
  if (!prevP || !car) return;
  for (let i = 0; i < world.rings.length; i++) {
    const ring = world.rings[i];
    if (ring.got) continue;
    const before = dot(sub(prevP, ring.p), ring.axis);
    const after = dot(sub(car.p, ring.p), ring.axis);
    if ((before > 0) === (after > 0)) continue;
    const t = before / ((before - after) || 1);
    const hit = mixv(prevP, car.p, t);
    if (vlen(sub(hit, ring.p)) > ring.r - 0.2) continue;
    collectRing(i);
  }
}

function insideZone(frame, hw, halfLen, point) {
  const local = toLocal(frame, point);
  return Math.abs(local[0]) < hw + 0.45 && Math.abs(local[2]) < halfLen && Math.abs(local[1]) < 3.2;
}

function finishRun() {
  race.state = 'finished';
  race.finishedAt = race.t;
  if(world.huntTarget){showMessage('The other road still awaits.',2);return;}
  const ms = Math.round(race.t * 1000);
  race.medal = isCustom() ? null : medalFor(world.author, ms);
  // A daily ribbon is filed under its day; a campaign track under its id.
  const daily = world.id === 'daily';
  const day = seedDate();
  const stored = daily ? dailyRecord(day) : saved.best[world.id];
  // A time from another road shape is not a comparison: this run is the first
  // on this layout, so it is kept and shown as a new best.
  const previous = bestOnLayout(stored, world.layout) ? stored : null;
  const isBest = !previous || ms < previous.ms;
  race.previousBest = previous ? previous.ms : null;
  if (isBest) {
    const record = {
      ms,
      medal: race.medal,
      ghost: race.record.map(sample => sample.map(value => Math.round(value * 100) / 100)),
      splits: race.splits.map(msSplit => Math.round(msSplit) || 0),
      pts: race.points,
      layout: world.layout,
      date: day
    };
    // The rival belongs to the day rather than the run, so a new personal best
    // does not erase the ghost it was chasing.
    if (previous && previous.rival) record.rival = previous.rival;
    if (daily) saveDaily(day, record);
    else { saved.best[world.id] = record; persist('best'); }
    race.best = record;
    race.ghost = record.ghost;
  }
  // A daily medal is a fact about one ribbon, not a campaign trophy.
  if (race.medal && !daily && !isCustom()) {
    const order = m => m ? MEDALS.findIndex(medal => medal.id === m) : 99;
    if (order(race.medal) < order(saved.medals[world.id])) { saved.medals[world.id] = race.medal; persist('medals'); }
  }
  // A clean lap that never leaves the ground has no trick points to bank, which
  // would leave a finished open track reading "no score" in the campaign list.
  // Finishing pays a small floor; tricks still dwarf it, and a closed track is
  // ranked on time so it needs nothing. Kept inside the function because the
  // suite slices function bodies out of this file.
  const OPEN_FINISH_POINTS = 10;
  if (world.open) race.points = Math.max(race.points, OPEN_FINISH_POINTS);
  // The line can be crossed while still carrying trick points, so bank them now.
  bankScore();
  chime(isBest ? [523, 659, 784, 1046] : [440, 523, 659]);
  paintBest();
  paintMedals();
  showResult(isBest, ms);
  refreshMenu();
  // The daily is the same road for everyone, so once it is finished ask where
  // this time sits, and whether there is a ghost worth chasing next run.
  if (daily) void reportDaily(ms, race.medal);
  // A course driven from the public list also reports this run to its board.
  if (!daily && isCustom() && current.publicTrack && !race.publicSent) {
    race.publicSent = true;
    void postPublicRun(current.publicTrack, ms);
  }
}

function showMessage(text, seconds) {
  race.message = text;
  const node = $('hudCenter');
  node.textContent = text;
  node.classList.add('show');
  race.messageUntil = performance.now() + (seconds || 1) * 1000;
}

/* ── weather on the road ────────────────────────────────────────────────────
   The first four conditions only changed the sky and a grip number. The five
   Elements courses need the weather to be part of the drive, so the builder
   lays a sampled centre line into every course and this reads it: the width of
   the road, the side a bend swings to, whether a piece is roofed, and the
   bands painted on the tarmac. The result is a small set of multipliers plus
   the flags the screen draws from. */
function roadFrameAt(track, point) {
  const line = track && track.line;
  if (!line || !line.length) return null;
  let best = null, bestDistance = Infinity;
  for (const frame of line) {
    const dx = frame.p[0] - point[0], dy = frame.p[1] - point[1], dz = frame.p[2] - point[2];
    const distance = dx * dx + dy * dy + dz * dz;
    if (distance < bestDistance) { bestDistance = distance; best = frame; }
  }
  return best;
}

function weatherDrive(track, point, clock) {
  const kind = weatherKey(track.weather);
  const conditions = WEATHER[kind];
  const fx = { kind, grip: 1, slow: 1, wind: 0, nudge: 0, splat: 0, mist: 0, haze: 0, flash: 0, danger: 0, cue: '' };
  if (kind === 'clear' || !track.line) return fx;
  const frame = roadFrameAt(track, point);
  if (!frame) return fx;
  const marks = track.weatherMarks || {};
  const along = frame.distance, hw = frame.hw || 6;
  const lateral = toLocal(frame, point)[0];
  if (conditions.mist) {
    for (const bank of marks.mist || []) {
      if (along < bank.from || along > bank.to) continue;
      fx.mist = 1; fx.haze = 0.55; fx.cue = 'mist bank'; break;
    }
    // A bank does not appear at its own edge: the road ahead fades into it from
    // a distance, so the corner is blind before the car reaches the white. The
    // lead-in is the setup time that makes the corner fair.
    if (!fx.mist) {
      for (const bank of marks.mist || []) {
        const lead = bank.from - along;
        if (lead > 0 && lead < 42) fx.haze = Math.max(fx.haze, 1 - lead / 42);
      }
    }
  }
  if (conditions.puddle) {
    for (const pool of marks.puddles || []) {
      if (along < pool.from || along > pool.to) continue;
      // A bend holds water on the inside half; a long straight holds it down
      // the middle, leaving a dry line on one side to take at full speed.
      const wet = pool.side
        ? lateral * pool.side > 0.15 && Math.abs(lateral) < pool.hw - 0.4
        : Math.abs(lateral) < pool.hw * 0.4;
      if (!wet) continue;
      fx.grip *= conditions.puddle;
      fx.slow = Math.min(fx.slow, conditions.wade);
      fx.cue = 'standing water';
      break;
    }
  }
  if (conditions.packed) {
    // The snow collected at the kerbs drags the car; the packed strip holds it.
    if (Math.abs(lateral) > hw - 1.05) {
      fx.grip *= conditions.bank;
      fx.slow = Math.min(fx.slow, conditions.bankSlow);
      fx.cue = 'snow bank';
    } else if (frame.pack && lateral * frame.pack > hw * 0.12 && Math.abs(lateral) < hw * 0.78) {
      fx.grip *= conditions.packed;
      fx.cue = 'packed snow';
    }
  }
  if (conditions.wind) {
    // Gusts alternate sides every few seconds and only push on open road: a
    // tunnel or a walled piece is shelter, so there is somewhere to breathe.
    const cycle = 7.2, phase = clock % cycle, side = Math.floor(clock / cycle) % 2 ? 1 : -1;
    const gust = phase > 3.4 && phase < 5.2 ? Math.sin((phase - 3.4) / 1.8 * Math.PI) : 0;
    if (gust > 0 && !frame.covered) {
      fx.wind = side * conditions.wind * gust;
      fx.cue = side > 0 ? 'crosswind \u2190' : 'crosswind \u2192';
    }
    // Lightning is a lantern, not a blackout: the screen brightens for a
    // heartbeat, which is the moment a corner shows itself.
    const flashAt = (clock + 1.1) % conditions.flash;
    fx.flash = flashAt < 0.16 ? 1 - flashAt / 0.16 : 0;
  }
  if (conditions.nudge) {
    // Hail is a strike, not a shove. Each stone that lands yanks the wheels for a
    // fraction of a second and lets go, so the car darts out of line instead of
    // drifting across the road like the crosswind does. A tunnel is shelter.
    const cycle = 2.6, phase = clock % cycle, side = Math.floor(clock / cycle) % 2 ? 1 : -1;
    const strike = phase < 0.16 ? 1 - phase / 0.16 : 0;
    fx.splat = conditions.splat * (strike > 0 ? 1 : 0.5);
    if (strike > 0 && !frame.covered) {
      fx.nudge = side * conditions.nudge * strike;
      fx.cue = side > 0 ? 'hail strike \u2190' : 'hail strike \u2192';
    }
  }
  if (conditions.lights) {
    for (const danger of marks.hazards || []) {
      if (along < danger.from - 30 || along > danger.to) continue;
      fx.danger = 1;
      if (along < danger.from + 4) fx.cue = 'marshal light';
      break;
    }
  }
  return fx;
}

function stepRace(dt, override) {
  if (!world || !car) return;
  const input = override || readInput();
  if (race.state === 'ready') {
    if (input.gas || input.brake || input.steer) {
      race.state = 'running';
      race.t = 0;
      race.recordClock = -1;
      // The clock starts from a standstill with the nose on the grid: whatever
      // the weather did to the car before the lights, it does not carry into
      // the run, so hail on the start line cannot spin the kart round.
      car.v = [0, 0, 0];
      const grid = race.respawn && race.respawn.z;
      if (grid) car.f = norm([grid[0], grid[1], grid[2]]);
      blip(660, 0.1, 0.1, 'square');
    }
  }
  if (race.state === 'ready' || race.state === 'running') {
    if (race.state === 'running') race.t += dt;
    // Dirt sections have less grip than tarmac. A frozen course is slippery
    // everywhere, so its grip is the default the zones only refine. A puddle
    // works the other way: it leaves the grip and lowers the speed.
    let surfaceGrip = world.grip || CAR.gripRoad;
    let surfaceSlow = 1;
    for (const zone of world.triggers) {
      if (zone.type !== 'surface') continue;
      if (!insideZone(zone.frame, zone.hw, zone.halfLen, car.p)) continue;
      surfaceGrip = zone.grip || surfaceGrip;
      surfaceSlow = zone.slow || surfaceSlow;
    }
    const conditions = WEATHER[weatherKey(world.weather)];
    // The weather is a handling condition, not a filter: mist hides the corner,
    // a puddle lets the wheels go, packed snow holds a line and a gust pushes
    // the car across the road. One call decides all of it from the road's own
    // frames, so the painted bands and the grip cannot disagree.
    const fx = weatherDrive(world, car.p, race.t);
    race.weather = fx;
    car.grip = surfaceGrip * conditions.grip * fx.grip;
    car.weatherBrake = conditions.brake;
    car.weatherAccel = conditions.accel;
    car.slow = Math.min(surfaceSlow, fx.slow);
    const wasGrounded = car.grounded;
    const fPrev = car.f.slice(), uPrev = car.u.slice();
    const pPrev = car.p.slice();
    stepCar(car, input, dt, world.mesh);
    // A gust is a sideways force on the whole car, applied after the wheels have
    // done their work so it reads as the road being pushed, not as steering.
    // It only blows on a car that is already under way: on the grid, before the
    // lights, the hail used to shove the parked kart sideways along the wall.
    if (fx.wind && race.state === 'running' && vlen(car.v) > 1.5)
      car.v = madd(car.v, norm(cross(car.u, car.f)), fx.wind * dt);
    // A hail strike turns the chassis itself, and only while it lasts, so the
    // correction is sharp: the wheel is pulled out of the driver's hands.
    // While ready, the clock is frozen at zero, which would repeat the strike.
    if (race.state === 'running' && fx.nudge) car.f = norm(rot(car.f, car.u, fx.nudge * dt));
    if (race.state === 'running' && fx.cue && fx.cue !== race.weatherCue) {
      race.weatherCue = fx.cue;
      showMessage(fx.cue, 0.75);
      if (fx.cue === 'standing water') blip(210, 0.1, 0.05, 'sine');
      else if (fx.cue === 'snow bank') blip(160, 0.12, 0.05, 'triangle');
    } else if (!fx.cue) race.weatherCue = '';
    if(world.huntTarget&&car.grounded){const t=world.huntTarget;if(Math.hypot(car.p[0]-t.x,car.p[2]-t.z)<19&&Math.abs(car.p[1]-t.y)<3)window.__boredHunt.complete('land');}
    if (isFreeplay() || world.open) {
      trackTricks(dt, wasGrounded, fPrev, uPrev);
      if (isFreeplay()) freeplayGates(pPrev, dt);
      if (isFreeplay() && car.impact > 13 && race.combo > 1) bailed('into the wall');
    }

    // A thud when the hitbox meets a wall hard enough to matter.
    race.thud = Math.max(0, (race.thud || 0) - dt);
    if (car.impact > 7 && race.thud === 0) {
      blip(95 + car.impact * 2, 0.14, clamp(car.impact * 0.008, 0.05, 0.16), 'square');
      race.thud = 0.18;
    }

    if (race.state === 'running') {
      for (let i = 0; i < world.checkpoints.length; i++) {
        if (i !== race.cp) continue;
        const gate = world.checkpoints[i];
        if (!insideZone(gate.frame, gate.hw, gate.halfLen, car.p)) continue;
        race.cp = i + 1;
        race.respawn = { p: gate.frame.p.slice(), x: gate.frame.x.slice(), y: gate.frame.y.slice(), z: gate.frame.z.slice() };
        race.splits[i] = Math.round(race.t * 1000);
        paintSplit(race.cp, race.splits[i]);
        showMessage('checkpoint ' + race.cp + '/' + race.cpTotal, 0.9);
        blip(880 + race.cp * 60, 0.1, 0.11, 'triangle');
      }
      for (const zone of world.triggers) {
        if (zone.type !== 'boost') continue;
        if (!insideZone(zone.frame, zone.hw, zone.halfLen, car.p)) continue;
        if (car.boost < 0.2) blip(300, 0.18, 0.09, 'sawtooth');
        car.boost = 0.62;
        race.boostFlash = 0.4;
      }
      if (world.finish && insideZone(world.finish.frame, world.finish.hw, world.finish.halfLen + 0.6, car.p)) {
        if (race.cp >= race.cpTotal) finishRun();
        else if (race.missing < 1) {
          race.missing = 1;
          showMessage('checkpoint missed', 1.4);
          blip(180, 0.16, 0.1, 'square');
        }
      }
      // ghost sampling at 20 Hz is plenty for a smooth playback and a small record
      if (!isFreeplay() && race.t - race.recordClock >= 0.05) {
        race.recordClock = race.t;
        race.record.push([race.t, car.p[0], car.p[1], car.p[2],
          car.f[0], car.f[1], car.f[2], car.u[0], car.u[1], car.u[2]]);
        if (race.record.length > 4000) race.record.shift();
      }
      // The field is a disc, so the edge is a radius: the old pair of axis
      // checks let a car driven diagonally reach 257 and drop off the 400-unit
      // mesh. The rim itself stays drivable (route ramps put rings out on it),
      // and only the far side of it is out.
      if (isFreeplay() && Math.hypot(car.p[0], car.p[2]) > PARK_HALF - 4) {
        showMessage('edge of the park', 0.8);
        respawnCar();
      } else if (car.p[1] < GROUND_Y - 0.5) {
        showMessage('off track', 0.8);
        respawnCar();
      } else if (car.airTime > (isFreeplay() ? 9 : 4.5)) {
        respawnCar();
      }
    }
  } else if (race.state === 'finished') {
    // Roll to a stop under the finish gate, but the clock is already stopped.
    stepCar(car, { gas: false, brake: true, steer: 0, handbrake: false }, dt, world.mesh);
  }
  if (race.boostFlash > 0) race.boostFlash -= dt;
  if (race.messageUntil && performance.now() > race.messageUntil) {
    race.messageUntil = 0;
    $('hudCenter').classList.remove('show');
  }
}

/* ── ghost playback ───────────────────────────────────────────────────────── */
function ghostAt(time, trail) {
  const record = trail || race.ghost;
  if (!record || record.length < 2) return null;
  if (time > record[record.length - 1][0]) return null;
  let index = 0;
  while (index < record.length - 1 && record[index + 1][0] < time) index++;
  const a = record[index], b = record[Math.min(index + 1, record.length - 1)];
  const span = Math.max(0.001, b[0] - a[0]);
  const t = clamp((time - a[0]) / span, 0, 1);
  return {
    p: [lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3], b[3], t)],
    f: norm([lerp(a[4], b[4], t), lerp(a[5], b[5], t), lerp(a[6], b[6], t)]),
    u: norm([lerp(a[7], b[7], t), lerp(a[8], b[8], t), lerp(a[9], b[9], t)])
  };
}

/* ── static meshes for the car, the shadow and the ground ─────────────────── */

function buildCarMeshes() {
  const body = meshNew();
  const shell = [0.76, 0.35, 0.12], carbon = [0.15, 0.145, 0.14];
  const glass = [0.55, 0.64, 0.68], trim = [0.9, 0.87, 0.8];

  // A tapered hull between two wall cross-sections [half width, top y, bottom
  // y]. Sections run z0 -> z1 toward the nose; every face faces outward.
  const hull = (z0, s0, z1, s1, color) => {
    const pt = (z, s, sx, top) => [sx * s[0], top ? s[1] : s[2], z];
    const fl0 = pt(z0, s0, -1, 1), fr0 = pt(z0, s0, 1, 1), bl0 = pt(z0, s0, -1, 0), br0 = pt(z0, s0, 1, 0);
    const fl1 = pt(z1, s1, -1, 1), fr1 = pt(z1, s1, 1, 1), bl1 = pt(z1, s1, -1, 0), br1 = pt(z1, s1, 1, 0);
    pushQuad(body, fl1, fr1, fr0, fl0, [0, 1, 0], shade(color, 1.06));    // top
    pushQuad(body, bl0, br0, br1, bl1, [0, -1, 0], shade(color, 0.76));   // floor
    pushQuad(body, br0, fr0, fr1, br1, [1, 0, 0], color);                 // right flank
    pushQuad(body, bl1, fl1, fl0, bl0, [-1, 0, 0], color);                // left flank
    pushQuad(body, bl0, fl0, fr0, br0, [0, 0, -1], shade(color, 0.68));   // rear cap
    pushQuad(body, br1, fr1, fl1, bl1, [0, 0, 1], shade(color, 0.85));    // front cap
  };

  const tip = [0.13, 0.3, 0.12], mid = [0.31, 0.44, 0.13];
  const wide = [0.42, 0.55, 0.13], tail = [0.27, 0.41, 0.13];
  hull(0.7, mid, 1.56, tip, shell);        // the nose
  hull(-0.5, wide, 0.7, mid, shell);       // the tub, widening at the cabin
  hull(-1.62, tail, -0.5, wide, shell);    // engine cover, falling to the tail
  pushBox(body, FRAME0, [0, 0.62, -0.45], [0.22, 0.09, 0.32], glass);      // cockpit canopy
  pushBox(body, FRAME0, [0, 0.68, -0.92], [0.085, 0.13, 0.06], carbon);    // roll hoop
  pushBox(body, FRAME0, [0.44, 0.3, -0.45], [0.14, 0.19, 0.44], carbon);   // side pod
  pushBox(body, FRAME0, [-0.44, 0.3, -0.45], [0.14, 0.19, 0.44], carbon);  // side pod
  pushBox(body, FRAME0, [0, 0.9, -1.78], [0.5, 0.04, 0.2], carbon);        // rear wing
  pushBox(body, FRAME0, [0, 0.75, -1.74], [0.055, 0.16, 0.05], carbon);    // wing pylon
  pushBox(body, FRAME0, [0.505, 0.84, -1.76], [0.04, 0.14, 0.18], shade(shell, 1.02));  // endplate
  pushBox(body, FRAME0, [-0.505, 0.84, -1.76], [0.04, 0.14, 0.18], shade(shell, 1.02)); // endplate
  pushBox(body, FRAME0, [0, 0.17, 1.58], [0.52, 0.035, 0.22], carbon);     // front wing
  pushBox(body, FRAME0, [0.52, 0.24, 1.56], [0.04, 0.075, 0.2], shell);    // splitter plate
  pushBox(body, FRAME0, [-0.52, 0.24, 1.56], [0.04, 0.075, 0.2], shell);   // splitter plate
  pushBox(body, FRAME0, [0, 0.4, 0.98], [0.14, 0.022, 0.13], trim);        // nose stripe
  R.bufs.car = uploadMesh(body);

  const wheel = meshNew();
  const segments = 12, radius = 0.4, halfWidth = 0.17;
  for (let i = 0; i < segments; i++) {
    const a0 = i / segments * TAU, a1 = (i + 1) / segments * TAU;
    const mid = (a0 + a1) / 2;
    const p0 = [-halfWidth, Math.cos(a0) * radius, Math.sin(a0) * radius];
    const p1 = [-halfWidth, Math.cos(a1) * radius, Math.sin(a1) * radius];
    const p2 = [halfWidth, Math.cos(a1) * radius, Math.sin(a1) * radius];
    const p3 = [halfWidth, Math.cos(a0) * radius, Math.sin(a0) * radius];
    const outward = norm([0, Math.cos(mid), Math.sin(mid)]);
    pushQuad(wheel, p0, p1, p2, p3, outward, [0.16, 0.155, 0.15]);
    const c0 = [-halfWidth, 0, 0], c1 = [halfWidth, 0, 0];
    pushTri(wheel, c0, p0, p1, [-1, 0, 0], [0.62, 0.6, 0.55]);
    pushTri(wheel, c1, p2, p3, [1, 0, 0], [0.75, 0.73, 0.67]);
  }
  // Spokes on both faces, because the chase camera sees the outside of one
  // wheel and the inside of the other, and a wheel with nothing on it reads as
  // a black blob. A pale hub cap gives the rotation something to turn around.
  for (const face of [-1, 1]) {
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * TAU + 0.4;
      const r = 0.3;
      pushBox(wheel, FRAME0, [face * (halfWidth + 0.01), Math.cos(a) * r, Math.sin(a) * r],
        [0.02, 0.055, 0.055], [0.26, 0.25, 0.24]);
    }
    pushBox(wheel, FRAME0, [face * (halfWidth + 0.02), 0, 0], [0.025, 0.11, 0.11], [0.9, 0.88, 0.8]);
  }
  R.bufs.wheel = uploadMesh(wheel);

  const shadow = meshNew();
  const sides = 20;
  for (let i = 0; i < sides; i++) {
    const a0 = i / sides * TAU, a1 = (i + 1) / sides * TAU;
    pushTri(shadow, [0, 0, 0], [Math.cos(a1), 0, Math.sin(a1)], [Math.cos(a0), 0, Math.sin(a0)], [0, 1, 0], [0.1, 0.09, 0.08]);
  }
  R.bufs.shadow = uploadMesh(shadow);

  // The Blender body replaces the boxed car when the page asks for it with
  // ?blender=1. It is off by default because the hand-built car is what the
  // chase camera was tuned against; if the folder is missing, the fetch fails
  // or the file will not parse, these buffers stay and nothing changes.
  const wantsBlender = typeof location !== 'undefined' && /[?&]blender=1/.test(location.search);
  if (wantsBlender) loadCarModel().then(model => {
    if (!model || !gl || !R.bufs.car) return;
    const body = uploadMesh(model.body);
    const tyre = model.wheel ? uploadMesh(model.wheel) : null;
    if (body) {
      freeBuffer(R.bufs.car);
      R.bufs.car = body;
    }
    if (tyre) {
      freeBuffer(R.bufs.wheel);
      R.bufs.wheel = tyre;
    }
  }).catch(() => {});
}

function buildGroundMesh() {
  const mesh = meshNew();
  const cell = 44, cells = 56, half = cell * cells / 2;
  for (let ix = 0; ix < cells; ix++) {
    for (let iz = 0; iz < cells; iz++) {
      const x0 = -half + ix * cell, z0 = -half + iz * cell;
      const jig = ((ix * 73 + iz * 151) % 97) / 97;
      // Two scales of hash: patches a few hundred metres across, and a grain per
      // cell inside them, so the plain reads as land rather than a colour field.
      const broad = ((Math.floor(ix / 6) * 29 + Math.floor(iz / 6) * 47) % 89) / 89;
      let tone = broad < 0.46 ? PALETTE.sand : PALETTE.horizonSand;
      if (jig > 0.88) tone = shade(PALETTE.horizonSand, 0.88);
      const color = shade(tone, 0.88 + 0.18 * jig + 0.07 * broad);
      pushQuad(mesh, [x0, GROUND_Y, z0], [x0, GROUND_Y, z0 + cell],
        [x0 + cell, GROUND_Y, z0 + cell], [x0 + cell, GROUND_Y, z0], [0, 1, 0], color);
    }
  }
  return mesh;
}

// A low-poly cone: a rock, a bush, a ridge. Tip up, base on the ground plane.
function pushCone(mesh, at, h, r, color) {
  const segments = 8;
  const tip = [at[0], at[1] + h, at[2]];
  for (let i = 0; i < segments; i++) {
    const a0 = i / segments * TAU, a1 = (i + 1) / segments * TAU;
    const base0 = [at[0] + Math.cos(a0) * r, at[1], at[2] + Math.sin(a0) * r];
    const base1 = [at[0] + Math.cos(a1) * r, at[1], at[2] + Math.sin(a1) * r];
    pushTri(mesh, tip, base1, base0, norm(cross(sub(base1, tip), sub(base0, tip))), color);
  }
}

function freeBuffer(record) { if (gl && record && record.buffer) gl.deleteBuffer(record.buffer); }
function rebuildRender() {
  if (!gl || !world) return;
  freeBuffer(R.bufs.static);
  freeBuffer(R.bufs.scenery);
  R.bufs.static = uploadMesh(world.mesh);
  R.bufs.scenery = uploadMesh(world.scenery);
  freeBuffer(R.bufs.rings);
  R.bufs.rings = uploadMesh(world.ringMesh || ringMeshFor(world.rings || []));
  camera.init = false;
}

// ── exports
export { COMBO_WINDOW, autopilot, bailed, buildCarMeshes, buildGroundMesh, car, collectRing, current, freeplayBest, freeplayGates, ghostAt, isCustom, isFreeplay, keys, landFreeplay, loadRace, nextRing, pushCone, race, rebuildRender, respawnCar, ringMeshFor, roadFrameAt, setRace, signedAngle, stepRace, trackTricks, useTrack, weatherDrive, world };
