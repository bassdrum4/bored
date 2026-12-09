/* the road piece catalogue and its extras.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { TAU, add, compose, dot, frame, mul, norm, rot, sub } from './00-core.js';
import { PALETTE } from './03-renderer.js';
import { EDITOR_PIECES } from './17-editor.js';

/* ── block catalogue ────────────────────────────────────────────────────────
   Every block is a road surface described by a curve in its own coordinates:
   the entry connector is at the origin facing +Z, the exit connector is the
   frame at t = 1. Chains are built by composing one exit into the next entry,
   which is what lets a loop end exactly where it started. */

const R90 = 22;
const slopeDef = (angle, len, extra) => {
  const a = angle * Math.PI / 180, sa = Math.sin(a), ca = Math.cos(a);
  return Object.assign({
    len, hw: 6, samples: 14,
    curve: t => ({ p: [0, sa * len * t, ca * len * t], f: [0, sa, ca], u: [0, ca, -sa] })
  }, extra || {});
};
const arcDef = (radius, sweep, dir, extra) => {
  const len = Math.abs(sweep) * radius;
  return Object.assign({
    len, hw: 6, samples: sweep > 1.8 ? 26 : 15, radius,
    arcSweep: Math.abs(sweep), arcSide: dir,   // drives the corner-chevron paint
    curve: t => {
      const a = sweep * t;
      return {
        p: [dir * (radius - radius * Math.cos(a)), 0, radius * Math.sin(a)],
        f: [dir * Math.sin(a), 0, Math.cos(a)],
        u: [0, 1, 0]
      };
    }
  }, extra || {});
};
// A wall ride: a quarter turn whose surface banks hard into the apex and
// flattens again before the exit, so the connector after it stays level. The
// bank leans the surface normal towards the corner, and gravity does the rest.
const WALL_R = 18, WALL_BANK = 0.3;
const wallDef = (dir, name) => ({
  name, len: Math.PI / 2 * WALL_R, hw: 6, samples: 28, radius: WALL_R, grip: 14,
  arcSweep: Math.PI / 2, arcSide: dir,   // wall rides get corner chevrons too
  curve: t => {
    const a = (Math.PI / 2) * t;
    const f = [dir * Math.sin(a), 0, Math.cos(a)];
    const roll = -dir * WALL_BANK * Math.sin(Math.PI * t);
    return {
      p: [dir * (WALL_R - WALL_R * Math.cos(a)), 0, WALL_R * Math.sin(a)],
      f,
      u: rot([0, 1, 0], f, roll)
    };
  }
});

/* Freeplay furniture: wide road with low rails, so the car has room to move
   around on the surface instead of being threaded between walls. Everything
   here returns to a level, straight exit, which is what lets a stunt park close
   on itself and be lapped. */
const paveDef = (len, hw, name, extra) => Object.assign({
  name, len, hw, samples: 9, wall: 0.55,
  curve: t => ({ p: [0, 0, len * t], f: [0, 0, 1], u: [0, 1, 0] })
}, extra || {});
// A sine crest (waves: 1) or a run of rollers (waves: 2). The frame tilts with
// the slope, so the wheels follow the brow and the car lifts off past the top.
const waveDef = (height, len, waves, name) => ({
  name, len, hw: 9, samples: 26, wall: 0.55,
  curve: t => {
    const w = waves * Math.PI;
    const rise = height * w * Math.sin(2 * w * t);
    return {
      p: [0, height * (1 - Math.cos(2 * w * t)) / 2, len * t],
      f: norm([0, rise, len]),
      u: norm([0, len, -rise])
    };
  }
});
// A wide banked right-hander: the surface rolls into the apex and back to level
// at the exit, so four of them can join four equal sides into a closed loop.
const bowlDef = dir => ({
  name: dir > 0 ? 'Bowl L' : 'Bowl R', len: Math.PI / 2 * 26, hw: 10, samples: 30, radius: 26,
  arcSweep: Math.PI / 2, arcSide: dir,
  curve: t => {
    const a = (Math.PI / 2) * t;
    const f = [dir * Math.sin(a), 0, Math.cos(a)];
    const roll = -dir * 0.26 * Math.sin(Math.PI * t);
    return { p: [dir * (26 - 26 * Math.cos(a)), 0, 26 * Math.sin(a)], f, u: rot([0, 1, 0], f, roll) };
  }
});

// New-route pieces. Ice and the tunnel are exactly as long as a straight, so a
// layout that swaps one in keeps the shape it was designed with.
// Sheet ice: grip low enough that the car keeps sliding after the wheel is
// straight, so the next corner has to be set up before entering it, and long
// enough that the slide has to be held rather than dabbed at.
const ICE_LEN = 32;
// One definition of the frozen surface: the Ice block uses it, and so does a
// whole course that declares itself ice, so the two can never drift apart.
const ICE_GRIP = 1.05, ICE_KERB = [0.6, 0.7, 0.79], ICE_PAINT = [0.77, 0.84, 0.9];
// Standing water: the wheels have to push it aside instead of rolling over it,
// so the car wades. PUDDLE_SLOW is the fraction of the top speed the surface
// allows, and the paint is the dark, cool grey a wet road turns.
const PUDDLE_SLOW = 0.55, PUDDLE_KERB = [0.34, 0.37, 0.38], PUDDLE_WATER = [0.31, 0.42, 0.49];
const iceDef = { name: 'Ice', len: ICE_LEN, hw: 6.4, samples: 22, grip: ICE_GRIP,
  paint: ICE_KERB, top: ICE_PAINT,
  curve: t => ({ p: [0, 0, ICE_LEN * t], f: [0, 0, 1], u: [0, 1, 0] }) };
// A tunnel: the road runs between tall walls and under a roof, so it arrives as
// a lit bore rather than a straight with a view.
const TUNNEL_LEN = 32;
const tunnelDef = { name: 'Tunnel', len: TUNNEL_LEN, hw: 6, samples: 20, wall: 4.6, ceiling: true,
  curve: t => ({ p: [0, 0, TUNNEL_LEN * t], f: [0, 0, 1], u: [0, 1, 0] }) };
// Rollers: two short crests in the space of a straight, so the car skips along
// instead of settling.
const whoopsDef = Object.assign(waveDef(2.1, 16, 2, 'Whoops'), { hw: 6, samples: 22 });
// A vertical loop laid as a helix: the road climbs, turns over and comes down
// while sliding sideways, so the exit sits clear of the entrance instead of on
// top of it and the climbing face is seen at an angle rather than head-on. The
// surface normal always points at the inside of the loop, so the car is pressed
// into the road for the whole turn. The sideways slide eases in and out, which
// keeps the entry and exit tangents pointing straight down the track.
const LOOP_R = 11, LOOP_DRIFT = 18, LOOP_SIDE = 26;
const loopPoint = t => {
  const a = TAU * t;
  const ease = t * t * (3 - 2 * t);
  return [LOOP_SIDE * ease, LOOP_R * (1 - Math.cos(a)), LOOP_R * Math.sin(a) + LOOP_DRIFT * t];
};
const LOOP_LEN = (() => {
  let total = 0, previous = loopPoint(0);
  for (let i = 1; i <= 96; i++) {
    const point = loopPoint(i / 96);
    total += Math.hypot(point[0] - previous[0], point[1] - previous[1], point[2] - previous[2]);
    previous = point;
  }
  return total;
})();
const loopDef = {
  name: 'Loop', len: LOOP_LEN, hw: 6, samples: 78, wall: 0.9,
  curve: t => {
    const a = TAU * t;
    const u = [0, Math.cos(a), -Math.sin(a)];
    const tangent = [LOOP_SIDE * 6 * t * (1 - t), Math.sin(a) * TAU * LOOP_R, Math.cos(a) * TAU * LOOP_R + LOOP_DRIFT];
    return { p: loopPoint(t), f: norm(sub(tangent, mul(u, dot(tangent, u)))), u };
  }
};

const BLOCKS = {
  start: { name: 'Start', len: 16, hw: 6, samples: 10, start: true,
    curve: t => ({ p: [0, 0, 16 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  straight: { name: 'Straight', len: 16, hw: 6, samples: 8,
    curve: t => ({ p: [0, 0, 16 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  sprint: { name: 'Sprint', len: 32, hw: 6, samples: 10,
    curve: t => ({ p: [0, 0, 32 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  // The car's own +x axis reads to the screen's left from the chase camera, so
  // a bend that swings towards +x is a left-hander. Every R/L name below
  // follows what the driver sees on screen.
  curveR: Object.assign(arcDef(R90, Math.PI / 2, 1), { name: 'Left' }),
  curveL: Object.assign(arcDef(R90, Math.PI / 2, -1), { name: 'Right' }),
  hairpinR: Object.assign(arcDef(12, Math.PI, 1), { name: 'Hairpin L', samples: 30 }),
  hairpinL: Object.assign(arcDef(12, Math.PI, -1), { name: 'Hairpin R', samples: 30 }),
  up: Object.assign(slopeDef(24, 18), { name: 'Climb' }),
  down: Object.assign(slopeDef(-24, 18), { name: 'Drop' }),
  kicker: Object.assign(slopeDef(30, 9, { samples: 8, wall: 0.5 }), { name: 'Kicker' }),
  // The second kicker on the Kicker course lands at speed, so it takes the same
  // ramp at a shallower angle: the launch is shorter and much easier to hold.
  kicker2: Object.assign(slopeDef(18, 9, { samples: 8, wall: 0.5 }), { name: 'Kicker' }),
  wallL: wallDef(-1, 'Wall ride R'),
  wallR: wallDef(1, 'Wall ride L'),
  checkpoint: { name: 'Checkpoint', len: 16, hw: 6, samples: 8, trigger: 'checkpoint',
    curve: t => ({ p: [0, 0, 16 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  finish: { name: 'Finish', len: 18, hw: 6, samples: 8, trigger: 'finish',
    curve: t => ({ p: [0, 0, 18 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  boost: { name: 'Boost', len: 16, hw: 6, samples: 8, boost: true, paint: PALETTE.boost,
    curve: t => ({ p: [0, 0, 16 * t], f: [0, 0, 1], u: [0, 1, 0] }) },
  // New-route features: ice, a roofed tunnel, two crests in one straight and a
  // full vertical loop.
  ice: iceDef,
  tunnel: tunnelDef,
  whoops: whoopsDef,
  loop: loopDef,
  dirt: { name: 'Dirt', len: 18, hw: 6.4, samples: 9, grip: 4.4, paint: PALETTE.dirt, top: PALETTE.dirt,
    curve: t => ({ p: [0, 0, 18 * t], f: [0, 0, 1], u: [0, 1, 0] }) },  narrow: { name: 'Narrow', len: 16, hw: 3.9, samples: 9,
    curve: t => ({ p: [0, 0, 16 * t], f: [0, 0, 1], u: [0, 1, 0] })
  },
  // Freeplay park pieces.
  grid: paveDef(18, 9, 'Grid', { samples: 10, start: true, wall: 0.6 }),
  run: paveDef(24, 9, 'Run'),
  pad: paveDef(20, 9, 'Pad', { samples: 8, boost: true, paint: PALETTE.boost }),
  loose: paveDef(22, 9.6, 'Loose', { grip: 4.4, paint: PALETTE.dirt, top: PALETTE.dirt }),
  crest: waveDef(2.2, 20, 1, 'Crest'),
  launch: waveDef(4.6, 24, 1, 'Launch'),
  rollers: waveDef(1.9, 30, 2, 'Rollers'),
  bowlR: bowlDef(1),
  bowlL: bowlDef(-1)
};

/* ── extras ─────────────────────────────────────────────────────────────────
   An extra is a surface or a feature laid over a road piece: ice and dirt
   change the grip and the paint, a puddle slows the car to a wade, narrow
   pinches the ribbon, a tunnel roofs it and boost lays chevrons on it. A piece
   id carries its extras after the road it follows — 'curveR+tunnel',
   'straight+ice+narrow' — so a bend, a hairpin or a sprint can take any of them
   without a catalogue full of variants. */
const PIECE_EXTRAS = {
  ice: { label: 'Ice',
    apply: def => Object.assign(def, { grip: ICE_GRIP, paint: ICE_KERB, top: ICE_PAINT }) },
  narrow: { label: 'Narrow', apply: def => Object.assign(def, { hw: 3.9 }) },
  tunnel: { label: 'Tunnel', apply: def => Object.assign(def,
    { wall: Math.max(def.wall === undefined ? 0.95 : def.wall, 4.6), ceiling: true }) },
  // Dirt stays for the campaign's quarry courses; a player's own track takes a
  // puddle instead, which changes the pace of a piece rather than its grip.
  dirt: { label: 'Dirt',
    apply: def => Object.assign(def, { grip: 4.4, paint: PALETTE.dirt, top: PALETTE.dirt }) },
  boost: { label: 'Boost', apply: def => Object.assign(def, { boost: true, paint: PALETTE.boost }) },
  puddle: { label: 'Puddle',
    apply: def => Object.assign(def, { slow: PUDDLE_SLOW, paint: PUDDLE_KERB, top: PUDDLE_WATER }) }
};
const EXTRA_KEYS = Object.keys(PIECE_EXTRAS);
const EXTRA_SET = new Set(EXTRA_KEYS);
function splitPiece(id) {
  const text = String(id === undefined || id === null ? '' : id);
  const cut = text.indexOf('+');
  return cut < 0
    ? { base: text, extras: [] }
    : { base: text.slice(0, cut), extras: text.slice(cut + 1).split('+').filter(Boolean) };
}
// Extras are written in catalogue order, so the same set of extras always makes
// the same id and a saved track or a shared code stays stable.
function joinPiece(base, extras) {
  const list = EXTRA_KEYS.filter(key => extras && extras.includes(key));
  return list.length ? base + '+' + list.join('+') : base;
}
function pieceExtras(id) { return splitPiece(id).extras; }
const pieceDefs = new Map();
function pieceDef(id) {
  const text = String(id === undefined || id === null ? '' : id);
  const cached = pieceDefs.get(text);
  if (cached !== undefined) return cached;
  const { base, extras } = splitPiece(text);
  const source = BLOCKS[base];
  if (!source) return null;
  let def = source;
  if (extras.length) {
    def = Object.assign({}, source);     // the catalogue entry never takes the extras
    for (const key of extras) if (PIECE_EXTRAS[key]) PIECE_EXTRAS[key].apply(def);
    const labels = EXTRA_KEYS.filter(key => extras.includes(key)).map(key => PIECE_EXTRAS[key].label);
    def.name = source.name + ' · ' + labels.join(' + ');
  }
  pieceDefs.set(text, def);
  return def;
}
function pieceLabel(id) {
  const def = pieceDef(id);
  return def ? def.name : String(id);
}
function validPiece(id) {
  const { base, extras } = splitPiece(id);
  return EDITOR_PIECES.includes(base) && extras.length === new Set(extras).size &&
    extras.every(key => EXTRA_SET.has(key));
}

function localCurveFrame(def, t) {
  const c = def.curve(t);
  return frame(c.p, c.f, c.u);
}
function blockExit(def) { return localCurveFrame(def, 1); }
// Raise a frame onto a bridge deck and tilt it with the ramp, so the slab, the
// kerbs and the walls ride up the deck instead of standing vertically through
// it. `lift` is a deck profile: at(distance) is the height, slope(distance) the
// climb per unit of ribbon.
function liftFrame(w, lift, distance) {
  if (!lift) return w;
  const height = lift.at(distance);
  if (!(height > 0)) return w;
  const slope = lift.slope(distance);
  return {
    p: [w.p[0], w.p[1] + height, w.p[2]],
    x: w.x,
    y: norm(add(w.y, mul(w.z, -slope))),
    z: norm(add(w.z, mul(w.y, slope)))
  };
}
function linkFrame(link, t) {
  const w = compose(link.entry, localCurveFrame(link.def, t));
  return link.lift ? liftFrame(w, link.lift, link.lift.start + t * link.lift.span) : w;
}

// Bake one block into the road mesh (and its legs into the scenery mesh).
// Wall collision panels go into `walls`; prevHw/nextHw are the neighbours'
// half widths, used to cap wall ends where the road narrows.

// ── exports
export { BLOCKS, EXTRA_KEYS, ICE_GRIP, ICE_KERB, ICE_PAINT, PIECE_EXTRAS, blockExit, joinPiece, liftFrame, linkFrame, localCurveFrame, loopDef, pieceDef, pieceExtras, pieceLabel, splitPiece, validPiece };
