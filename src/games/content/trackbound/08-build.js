/* plan and build a whole ribbon.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { FRAME0, TAU, compose, layoutOf, madd, weatherKey } from './00-core.js';
import { PALETTE } from './03-renderer.js';
import { GROUND_Y, meshNew, pushBox, pushQuad, shade } from './04-mesh.js';
import { ICE_GRIP, ICE_KERB, ICE_PAINT, blockExit, liftFrame, linkFrame, localCurveFrame, pieceDef } from './05-blocks.js';
import { emitBlock } from './06-emit.js';
import { indexMesh, indexWalls, raycast } from './07-index.js';
import { pushCone } from './14-race.js';

/* ── track assembly ───────────────────────────────────────────────────────── */

const ROAD_BASE = 0.65;          // slab thickness under the tarmac
const ROAD_GROUND = GROUND_Y + 2;    // the lowest the tarmac may ever sit
const BRIDGE_CLEAR = 9;          // how far the upper road clears the one below
const BRIDGE_RAMP = 30;          // ribbon length the upper road takes to climb
const ROAD_TOUCH_XZ = 11.5;      // plan distance at which two roads are on each other
const ROAD_TOUCH_Y = 6;          // a gap this big already passes clear

// A cheap pass over a layout: the same centreline frames emitBlock composes,
// without any mesh. The start height and the bridges are decided from it before
// a single triangle is baked.
function planTrack(typeIds, baseY) {
  let entry = Object.assign({}, FRAME0, { p: [0, baseY, 0] });
  const links = [];
  let travelled = 0;
  for (const id of typeIds) {
    const def = pieceDef(id);
    if (!def) continue;
    const span = def.len || 16;
    const samples = [];
    for (let s = 0; s < 12; s++) samples.push(compose(entry, localCurveFrame(def, (s + 0.5) / 12)).p);
    links.push({ def, entry, samples, start: travelled, span, distance: travelled + span });
    travelled += span;
    entry = compose(entry, blockExit(def));
  }
  return links;
}
function humpHeight(humps, distance) {
  let height = 0;
  for (const hump of humps) {
    const u = (distance - hump.at) / hump.ramp;
    if (u > -1 && u < 1) height = Math.max(height, hump.height * 0.5 * (1 + Math.cos(Math.PI * u)));
  }
  return height;
}
function humpSlope(humps, distance) {
  let height = 0, slope = 0;
  for (const hump of humps) {
    const u = (distance - hump.at) / hump.ramp;
    if (u > -1 && u < 1) {
      const h = hump.height * 0.5 * (1 + Math.cos(Math.PI * u));
      if (h > height) {
        height = h;
        slope = -hump.height * 0.5 * Math.PI / hump.ramp * Math.sin(Math.PI * u);
      }
    }
  }
  return slope;
}
// Where the course arrives on top of itself, the later leg climbs onto a deck
// and the road that was laid first keeps the ground, which is what a circuit
// does at a crossing. The old rule refused the layout outright; a deck is put
// at every sample that would fold, so a shallow crossing is carried over its
// whole overlap instead of at one point. A few passes settle the case where
// lifting one leg closes a gap with a third.
function bridgeDeck(links) {
  const humps = [];
  let spent = false;
  for (let pass = 0; pass < 12 && !spent; pass++) {
    let added = false;
    for (let lowerIndex = 0; lowerIndex < links.length && !spent; lowerIndex++) {
      for (let upperIndex = lowerIndex + 2; upperIndex < links.length && !spent; upperIndex++) {
        if (lowerIndex === 0 && upperIndex === links.length - 1) continue;
        // Road next to itself in order is a tight sequence, not a crossing.
        if (Math.abs(links[upperIndex].distance - links[lowerIndex].distance) < 45) continue;
        const lower = links[lowerIndex], upper = links[upperIndex];
        for (let s = 0; s < upper.samples.length && !spent; s++) {
          const b = upper.samples[s];
          const bAt = upper.start + (s + 0.5) / 12 * upper.span;
          const bY = b[1] + humpHeight(humps, bAt);
          for (let k = 0; k < lower.samples.length; k++) {
            const a = lower.samples[k];
            const dx = a[0] - b[0], dz = a[2] - b[2];
            if (dx * dx + dz * dz > ROAD_TOUCH_XZ * ROAD_TOUCH_XZ) continue;
            const aAt = lower.start + (k + 0.5) / 12 * lower.span;
            const aY = a[1] + humpHeight(humps, aAt);
            if (Math.abs(aY - bY) >= ROAD_TOUCH_Y) continue;
            // Climb the later leg until it clears the one it crosses, which can
            // mean climbing out from under a higher road as well as over a
            // level one. The ramp grows with the height so the deck never gets
            // steeper than the climb blocks.
            if (humps.length >= 240) { spent = true; break; }   // too much road on decks already
            const height = humpHeight(humps, bAt) + Math.max(1, aY + BRIDGE_CLEAR - bY);
            humps.push({ at: bAt, height, ramp: BRIDGE_RAMP * height / BRIDGE_CLEAR });
            added = true;
            break;
          }
        }
      }
    }
    if (!added) break;
  }
  if (!humps.length) return null;
  return {
    at: distance => humpHeight(humps, distance),
    slope: distance => humpSlope(humps, distance)
  };
}

// Author times are the author-medal target: a tidy lap, not a finished one.
// The first eight were set from a clean line at about two thirds of the car's
// top speed; the long five were re-set from real player data, where a player's
// best lap is about 1.05x the suite's centreline bot. AUTHOR_PACE pulls every
// published time in 15%, so the campaign numbers below are typed 15% high. The
// gold rung is tightened with it, so the ladder does not just move the top step.
const AUTHOR_PACE = 0.85;
// The daily ribbon is a different length every day, so its author time cannot be
// a constant: it comes from the length the seed produced, at the pace a good lap
// holds. Real finished daily runs (Supabase, November 2026) put a player's best
// at about 1.05x the suite's centreline bot, which is roughly 36 units of ribbon
// a second; the old flat 30-32 seconds made every daily medal trivial.
const DAILY_PACE = 40; // ribbon units per second; updated against December daily runs
const CUSTOM_PACE = 36; // keep existing community track benchmarks unchanged

/* ── weather furniture ─────────────────────────────────────────────────────
   The Elements chapter's conditions are laid into the road, not painted over
   it. Each course gets a `line`: sampled frames with the road's half width and
   the side a turn swings to, so the race can ask "where am I, how wide, and on
   which line?" without a second copy of the geometry. The same pass paints the
   bands a player can read at speed and stands the fog reflectors up. */
const SNOW_PACKED = [0.88, 0.92, 0.95];
const SNOW_BANK = [0.96, 0.98, 1.0];
const PUDDLE_TOP = [0.33, 0.42, 0.48];
const REFLECTOR = [0.98, 0.9, 0.62];
const LAMP = [1.0, 0.86, 0.44];
function weatherFurniture(chain, weather, road, scenery) {
  const mist = [], puddles = [], hazards = [];
  const strip = (link, t0, t1, from, to, colour, lift) => {
    const f0 = linkFrame(link, t0), f1 = linkFrame(link, t1);
    const at = (f, off) => madd(madd(f.p, f.x, off), f.y, lift || 0.035);
    pushQuad(road, at(f0, from), at(f1, from), at(f1, to), at(f0, to), f0.y, colour);
  };
  chain.forEach((link, i) => {
    const def = link.def, span = def.len || 16, hw = def.hw || 6;
    const turn = !!def.arcSweep, side = turn ? def.arcSide : 0;
    const covered = !!def.ceiling;
    if (weather === 'overcast' && turn) {
      mist.push({ from: link.distance - span - 7, to: link.distance - span + span * 0.62 });
    }
    if (weather === 'rain' || weather === 'storm') {
      if (!covered && turn) {
        strip(link, 0.12, 0.9, side * hw * 0.14, side * (hw - 0.8), PUDDLE_TOP);
        puddles.push({ from: link.distance - span * 0.9, to: link.distance - span * 0.1, side, hw });
      } else if (!covered && span >= 32 && i % 2 === 1) {
        strip(link, 0.18, 0.82, -hw * 0.36, hw * 0.36, PUDDLE_TOP);
        puddles.push({ from: link.distance - span * 0.82, to: link.distance - span * 0.18, side: 0, hw });
      }
    }
    if (weather === 'snow') {
      // The packed line is the inside of a bend and one side of a long straight,
      // so the fast line weaves and the edge is always the slow one.
      const pack = turn ? side : (i % 3 === 1 ? 1 : -1);
      strip(link, 0.03, 0.97, pack * hw * 0.2 - hw * 0.22, pack * hw * 0.2 + hw * 0.22, SNOW_PACKED, 0.03);
      strip(link, 0.03, 0.97, -hw + 0.1, -hw + 1.0, SNOW_BANK, 0.045);
      strip(link, 0.03, 0.97, hw - 1.0, hw - 0.1, SNOW_BANK, 0.045);
    }
    if (weather === 'fog' && turn) {
      // A reflector on each side of the corner mouth, and a marshal's lamp on
      // the apex: the fog keeps them invisible until they matter.
      // The reflectors stand on the last metres of the approach, before the
      // bend, so they arrive in the lamps a moment before the road turns.
      const mouth = linkFrame(chain[i - 1] || link, chain[i - 1] ? 0.9 : 0.02);
      const mouthHw = (chain[i - 1] ? chain[i - 1].def.hw : hw) || hw;
      for (const s of [-1, 1]) {
        pushBox(scenery, mouth, madd(madd(mouth.p, mouth.x, s * (mouthHw + 0.7)), mouth.y, 0.8),
          [0.16, 0.8, 0.16], REFLECTOR);
      }
      const apex = linkFrame(link, 0.55);
      const lampAt = madd(madd(apex.p, apex.x, side * (hw + 0.9)), apex.y, 1.4);
      pushBox(scenery, apex, lampAt, [0.18, 1.4, 0.18], shade(LAMP, 0.62));
      pushBox(scenery, apex, madd(lampAt, apex.y, 1.62), [0.44, 0.32, 0.44], LAMP);
      hazards.push({ from: link.distance - span, to: link.distance, side, hw });
    }
  });
  return { mist, puddles, hazards };
}

function buildTrack(typeIds, meta) {
  const road = meshNew(), scenery = meshNew();
  const triggers = [], boxes = [], chain = [], line = [];
  let finish = null, spawn = null, travelled = 0;
  const legs = [];
  const walls = [];
  const open = !!(meta && meta.open);
  // A frozen course: every piece of road takes the ice paint and the ice grip,
  // including the start, the checkpoints and the finish, so the whole ribbon is
  // one surface rather than a few blocks named after it.
  const ice = !!(meta && meta.ice);

  // Plan the ribbon before any of it is baked, because the road is built as it
  // goes. How high the start sits depends on the whole descent: a course that
  // drops a long way starts high enough that no tarmac ever reaches the ground.
  const outline = planTrack(typeIds, 0);
  let lowest = Infinity;
  for (const link of outline) {
    const base = link.def.base === undefined ? ROAD_BASE : link.def.base;
    const hw = link.def.hw || 6;
    const wall = link.def.wall === undefined ? 0.95 : link.def.wall;
    // The lowest point of a cross-section is not its centre: a banked or
    // sloped piece hangs its kerb below the line, and a piece that has been
    // rolled over hangs its walls there, so both are measured against the
    // ground as well.
    for (let s = 0; s <= 24; s++) {
      const w = compose(link.entry, localCurveFrame(link.def, s / 24));
      const hang = base * Math.abs(w.y[1]) + Math.max(0, -wall * w.y[1]) + hw * Math.abs(w.x[1]);
      lowest = Math.min(lowest, w.p[1] - hang);
    }
  }
  const foot = lowest === Infinity ? 0 : Math.max(0, ROAD_GROUND - lowest);
  const plan = planTrack(typeIds, foot);
  const bridge = bridgeDeck(plan);
  let entry = Object.assign({}, FRAME0, { p: [0, foot, 0] });

  for (let i = 0; i < typeIds.length; i++) {
    const source = pieceDef(typeIds[i]);
    if (!source) continue;
    // An open track has no guide walls at all: nothing keeps the car on the
    // ribbon, so the trick points banked in the air are part of the run.
    const surface = open ? Object.assign({}, source, { wall: 0 }) : source;
    const def = ice ? Object.assign({}, surface, { grip: ICE_GRIP, paint: ICE_KERB, top: ICE_PAINT }) : surface;
    const span = def.len || 16;
    const startAt = travelled;
    const lift = bridge ? { at: bridge.at, slope: bridge.slope, start: startAt, span } : null;
    const exit = compose(entry, blockExit(def));
    const prevDef = pieceDef(typeIds[i - 1]), nextDef = pieceDef(typeIds[i + 1]);
    const box = emitBlock(road, scenery, entry, def, i, legs, walls,
      prevDef ? (prevDef.hw || 6) : 0, nextDef ? (nextDef.hw || 6) : 0, lift);
    const frameAt = t => liftFrame(compose(entry, localCurveFrame(def, t)), lift, startAt + t * span);
    boxes.push(box);
    if (def.trigger === 'checkpoint' || def.trigger === 'finish') {
      const gate = frameAt(0.2);
      const trigger = { type: def.trigger, frame: gate, hw: def.hw || 6, halfLen: 1.6 };
      triggers.push(trigger);
      if (def.trigger === 'finish') finish = trigger;
    }
    // A gantry over the start, every checkpoint and the finish: the one piece
    // of furniture a time trial needs to read at speed. Scenery only, so it
    // never touches the surface rays or the wall tests.
    if (def.trigger === 'checkpoint' || def.trigger === 'finish') {
      const at = frameAt(0.5);
      const span = def.hw || 6;
      const paint = def.trigger === 'finish' ? [0.92, 0.9, 0.86]
        : def.trigger === 'checkpoint' ? [0.95, 0.72, 0.3]
        : [0.86, 0.88, 0.9];
      const height = 5.4;
      for (const side of [-1, 1]) {
        pushBox(scenery, at, madd(madd(at.p, at.x, side * (span + 1.1)), at.y, height / 2),
          [0.3, height / 2, 0.3], shade(paint, 0.86));
      }
      pushBox(scenery, at, madd(at.p, at.y, height), [span + 1.4, 0.42, 0.42], paint);
      pushBox(scenery, at, madd(at.p, at.y, height - 0.52), [span * 0.72, 0.12, 0.16], shade(paint, 1.06));
    }
    if (def.boost) triggers.push({ type: 'boost', frame: frameAt(0.5), hw: def.hw || 6, halfLen: span * 0.42 });
    if (def.grip || def.slow) triggers.push({ type: 'surface', grip: def.grip, slow: def.slow,
      frame: frameAt(0.5), hw: def.hw || 6, halfLen: span * 0.55 });
    if (def.start) spawn = frameAt(0.06);
    const samples = [];
    for (let s = 0; s < 12; s++) {
      const t = (s + 0.5) / 12;
      const point = compose(entry, localCurveFrame(def, t)).p;
      samples.push(lift ? [point[0], point[1] + lift.at(startAt + t * span), point[2]] : point);
    }
    // The sampled centre line, with the width and the side the road turns to:
    // the weather reads this and nothing else, so a new piece cannot be read
    // one way by the paint and another by the grip.
    // One frame per twelfth of the piece, starting exactly at its seam. Twelve
    // and not thirteen: the last frame would sit on the next piece's first and
    // the weather would read the wrong side of a tunnel mouth.
    for (let s = 0; s < 12; s++) {
      const w = frameAt(s / 12);
      line.push({ p: w.p, x: w.x, y: w.y, z: w.z, distance: startAt + s / 12 * span,
        hw: def.hw || 6, side: def.arcSweep ? def.arcSide : 0, turn: !!def.arcSweep,
        pack: def.arcSweep ? def.arcSide : (i % 3 === 1 ? 1 : -1), covered: !!def.ceiling });
    }
    travelled += span;
    chain.push({ id: typeIds[i], entry, exit, def, box, samples, distance: travelled, lift });
    entry = exit;
  }
  const weather = weatherKey(meta && meta.weather);
  const weatherMarks = weatherFurniture(chain, weather, road, scenery);
  let huntTarget=null;
  const hunt=window.__boredHunt;
  if(hunt&&meta?.id===hunt.track&&chain[hunt.link]){
    const link=chain[hunt.link];const frame=liftFrame(compose(link.entry,localCurveFrame(link.def,.5)),link.lift,link.distance-(link.def.len||16)/2);
    huntTarget=hunt.trackTarget(frame);
    const horizontal={...FRAME0,x:[frame.x[0],0,frame.x[2]],z:[frame.z[0],0,frame.z[2]]};
    pushBox(road,horizontal,[huntTarget.x,huntTarget.y-.6,huntTarget.z],[7.5,.6,19],[.58,.48,.28]);
  }
  indexMesh(road);
  road.walls = indexWalls(walls);

  // Support legs, laid down now that the whole ribbon is indexed: a leg under
  // a crossing drops straight through the road below and must simply not
  // exist, so any leg with road underneath it is skipped.
  for (const top of legs) {
    const below = raycast(road, [top[0], top[1] - 3, top[2]], [0, -1, 0], 48);
    if (below) continue;
    const h = (top[1] - 0.4 - GROUND_Y) / 2;
    pushBox(scenery, FRAME0, [top[0], GROUND_Y + h, top[2]], [0.62, h, 0.62], PALETTE.pillar);
  }

  // Scenery: rocks and brush kept clear of the tarmac, a ring of mid-ground
  // hills and a hazy ridge at the horizon, all placed from a stable per-index
  // hash so a track looks the same every run.
  const flat = [];
  for (const link of chain) for (const p of link.samples) flat.push(p);
  const clearOf = p => {
    let best = Infinity;
    for (const s of flat) { const d = Math.hypot(s[0] - p[0], s[2] - p[2]); if (d < best) best = d; }
    return best;
  };
  const rand = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < chain.length; i++) {
    const link = chain[i];
    const w = compose(link.entry, localCurveFrame(link.def, 0.3 + 0.4 * rand(i * 3 + 1)));
    const side = rand(i * 7 + 2) > 0.5 ? 1 : -1;
    const spot = madd(w.p, w.x, side * (15 + 26 * rand(i * 11 + 3)));
    if (clearOf(spot) < 13) continue;       // another part of the ribbon is here
    const at = [spot[0], GROUND_Y, spot[2]];
    const kind = rand(i * 13 + 5);
    if (kind < 0.42) {
      // A rock is a cluster, not one cone: a broad base and two or three
      // shoulder stones read as rock at speed, at a third of the triangles a
      // real model would take.
      const scale = 0.75 + 0.85 * rand(i * 17 + 7);
      const tone = shade([0.56, 0.51, 0.44], 0.68 + 0.5 * rand(i * 23 + 9));
      pushCone(scenery, at, 2.6 * scale, 3.0 * scale, shade(tone, 0.8));
      for (let k = 0; k < 3; k++) {
        const angle = rand(i * 29 + k * 7) * TAU;
        const reach = (1.5 + 1.4 * rand(i * 31 + k)) * scale;
        const spot2 = [at[0] + Math.cos(angle) * reach, GROUND_Y, at[2] + Math.sin(angle) * reach];
        pushCone(scenery, spot2, (1.1 + 1.5 * rand(i * 37 + k)) * scale,
          (1.2 + 1.3 * rand(i * 41 + k)) * scale, shade(tone, 0.66 + 0.4 * rand(i * 43 + k)));
      }
    } else if (kind < 0.78) {
      pushCone(scenery, at, 0.9 + 1.3 * rand(i * 17 + 7), 1.5 + 1.7 * rand(i * 19 + 8),
        shade([0.43, 0.47, 0.3], 0.85 + 0.35 * rand(i * 23 + 9)));       // brush
    } else {
      pushBox(scenery, FRAME0, [at[0], GROUND_Y + 1.1, at[2]], [0.15, 1.1, 0.15], [0.44, 0.33, 0.24]);
      pushCone(scenery, [at[0], GROUND_Y + 1.1, at[2]], 2.6 + 2.2 * rand(i * 17 + 7),
        1.6 + 1.2 * rand(i * 19 + 8), shade([0.35, 0.44, 0.27], 0.9 + 0.3 * rand(i * 23 + 9)));
    }
  }
  const mass = flat.reduce((soFar, p) => [soFar[0] + p[0], soFar[1] + p[1], soFar[2] + p[2]], [0, 0, 0]);
  const center = [mass[0] / flat.length, GROUND_Y, mass[2] / flat.length];
  // A hill whose base overlaps the ribbon pushes its flank up through the
  // tarmac, and a long route reaches the ring these hills sit on: two campaign
  // tracks had terrain poking through the road. Place a hill only when its
  // whole base clears every sample of the track.
  const hillClears = (x, z, radius) => clearOf([x, GROUND_Y, z]) > radius + 9;
  for (let i = 0; i < 16; i++) {
    const a = i / 16 * TAU + 0.28;
    const r = 150 + 50 * rand(i * 47 + 29);
    const x = center[0] + Math.cos(a) * r, z = center[2] + Math.sin(a) * r;
    const radius = 16 + 24 * rand(i * 53 + 31);
    if (!hillClears(x, z, radius)) continue;
    pushCone(scenery, [x, GROUND_Y, z], radius, 30 + 26 * rand(i * 59 + 37),
      shade([0.58, 0.53, 0.44], 0.84 + 0.22 * rand(i * 61 + 41)));          // near hills, in silhouette
  }
  for (let i = 0; i < 30; i++) {
    const a = i / 30 * TAU + 0.11;
    const r = 310 + 66 * rand(i * 31 + 13);
    const x = center[0] + Math.cos(a) * r, z = center[2] + Math.sin(a) * r;
    const radius = 34 + 60 * rand(i * 37 + 17);
    if (!hillClears(x, z, radius)) continue;
    pushCone(scenery, [x, GROUND_Y, z], radius, 36 + 38 * rand(i * 41 + 19),
      shade([0.58, 0.60, 0.60], 0.94 + 0.10 * rand(i * 43 + 23)));          // far ridge, nearly the fog
  }

  // Scenery is drawn, never queried: only the road is raycast for contacts and
  // legs. Indexing it cost more than the road, because a distant hill's cone
  // spans thousands of cells for a handful of triangles.
  const checkpoints = triggers.filter(trigger => trigger.type === 'checkpoint');
  return {
    weather,
    weatherMarks,
    line,
    id: (meta && meta.id) || 'track',
    name: (meta && meta.name) || 'Track',
    author: Math.round(((meta && meta.author) || 30000) * AUTHOR_PACE),
    length: travelled,
    layout: layoutOf(typeIds),
    blocks: typeIds.slice(),
    mesh: road, scenery, triggers, checkpoints, finish,
    spawn: spawn || FRAME0, end: entry, chain, boxes,
    open,huntTarget,
    // The surface the whole ribbon is made of, when it is not plain tarmac.
    grip: ice ? ICE_GRIP : 0,
    poles: 0
  };
}

// True when two parts of the layout physically occupy the same space. Sampled
// centre lines rather than bounding boxes: a hairpin's box overlaps the road it
// doubles back towards, but the tarmac itself does not.
function trackFolds(track) {
  const links = track.chain;
  for (let i = 0; i < links.length; i++) {
    for (let j = i + 2; j < links.length; j++) {
      if (i === 0 && j === links.length - 1) continue;
      // Road that is next to itself in order is simply a tight sequence; only
      // parts of the track that are far apart along it can be a real overlap.
      if (Math.abs(links[j].distance - links[i].distance) < 45) continue;
      for (const a of links[i].samples) {
        for (const b of links[j].samples) {
          // A road that has been carried over on a bridge deck is clear of the
          // one below it, so the plan distance has to be close *and* the deck
          // close in height before this is a real overlap.
          const dx = a[0] - b[0], dz = a[2] - b[2];
          if (dx * dx + dz * dz > ROAD_TOUCH_XZ * ROAD_TOUCH_XZ) continue;
          if (Math.abs(a[1] - b[1]) >= ROAD_TOUCH_Y) continue;
          return true;
        }
      }
    }
  }
  return false;
}

// ── exports
export { CUSTOM_PACE, DAILY_PACE, buildTrack, layoutOf, trackFolds };
