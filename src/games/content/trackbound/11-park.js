/* the freeplay park and its terrain.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { FRAME0, TAU, add, clamp, compose, cross, dot, frame, mul, norm, sub } from './00-core.js';
import { PALETTE } from './03-renderer.js';
import { meshNew, pushBox, pushQuad, pushTri, shade } from './04-mesh.js';
import { localCurveFrame, loopDef } from './05-blocks.js';
import { emitBlock } from './06-emit.js';
import { indexMesh, indexWalls } from './07-index.js';
import { mulberry32 } from './10-daily.js';
import { pushCone, ringMeshFor } from './14-race.js';

/* ── freeplay: a ring road through the hills ───────────────────────────────
   No ribbon and no rails: this is a heightfield the car drives anywhere on,
   laid out as a stunt park. The park is one closed road — a rounded square,
   lapped counter-clockwise — with sixteen kickers set evenly along it. Each
   gate is a wedge facing down the road with a gold ring in the air past its
   lip, so a lap of the road is a lap of the gates. The infield holds a vertical
   loop, two mesas and a sheet of ice, and the raised rim is the edge of the
   field. The terrain mesh is also what the wheels raycast against, so every
   slope you can see is a slope you can land on. */

const PARK_HALF = 200;     // the field is 400 units across
const PARK_STEP = 5;       // terrain grid spacing
const PARK_EDGE = 58;      // the raised rim that keeps the car in
const PAD_BLEND = 10;      // how far a ramp's flat pad feathers into the hills
const PARK_GATES = 16;     // kickers, and gold rings, around the road

// Integer hash in [0,1): the same seed makes the same hills everywhere.
function parkHash(x, z, seed) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function parkNoise(x, z, seed, scale) {
  const fx = x / scale, fz = z / scale;
  const x0 = Math.floor(fx), z0 = Math.floor(fz);
  const tx = fx - x0, tz = fz - z0;
  const sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = parkHash(x0, z0, seed), b = parkHash(x0 + 1, z0, seed);
  const c = parkHash(x0, z0 + 1, seed), d = parkHash(x0 + 1, z0 + 1, seed);
  return (a + (b - a) * sx) * (1 - sz) + (c + (d - c) * sx) * sz;
}

// Rolling ground with a steep rim at the edge. The road is cut into the hills
// by the pads under its gates, so the ground decides how a lap feels but never
// the angle of a ramp.
function parkHeight(x, z, seed) {
  const d = Math.hypot(x, z);
  const open = clamp((d - 24) / 46, 0.05, 1);
  const rim = clamp((d - (PARK_HALF - PARK_EDGE)) / PARK_EDGE, 0, 1);
  const hills = parkNoise(x, z, seed, 110) * 9 +
    parkNoise(x + 41, z - 27, seed + 9, 38) * 3.2 +
    parkNoise(x - 17, z + 63, seed + 21, 16) * 1.1 - 6.2;
  return hills * open + rim * rim * 46;
}

// The road: a rounded square, counter-clockwise, turned by a seeded heading.
// `at(d)` walks it by distance to a point and its tangent, and `distance(x, z)`
// is the distance to its centreline, so gates can be spaced along it and the
// infield can be kept off it without sampling the whole length.
function parkRoad(seed) {
  const random = mulberry32((seed ^ 0x9e3779b9) >>> 0);
  const half = 106 + random() * 10;      // the road's half-extent
  const turn = 34 + random() * 10;       // corner radius
  const spin = random() * TAU;
  const straight = 2 * (half - turn);
  const arc = turn * Math.PI / 2;
  const length = 4 * (straight + arc);
  const cos = Math.cos(spin), sin = Math.sin(spin);
  const place = (x, z, tx, tz) => ({
    x: x * cos - z * sin, z: x * sin + z * cos,
    tx: tx * cos - tz * sin, tz: tx * sin + tz * cos
  });
  const corner = (cx, cz, a) => place(cx + Math.cos(a) * turn, cz + Math.sin(a) * turn,
    -Math.sin(a), Math.cos(a));
  const at = distance => {
    let d = ((distance % length) + length) % length;
    if (d < straight) return place(half, -(half - turn) + d, 0, 1);
    d -= straight;
    if (d < arc) return corner(half - turn, half - turn, d / turn);
    d -= arc;
    if (d < straight) return place(half - turn - d, half, -1, 0);
    d -= straight;
    if (d < arc) return corner(-(half - turn), half - turn, Math.PI / 2 + d / turn);
    d -= arc;
    if (d < straight) return place(-half, half - turn - d, 0, -1);
    d -= straight;
    if (d < arc) return corner(-(half - turn), -(half - turn), Math.PI + d / turn);
    d -= arc;
    if (d < straight) return place(-(half - turn) + d, -half, 1, 0);
    d -= straight;
    return corner(half - turn, -(half - turn), Math.PI * 1.5 + d / turn);
  };
  // The distance to a rounded square is the distance to a box whose corners are
  // `turn` wide, so the outline is the absolute value of that signed distance.
  const distance = (x, z) => {
    const lx = Math.abs(x * cos + z * sin) - (half - turn);
    const lz = Math.abs(-x * sin + z * cos) - (half - turn);
    const outside = Math.hypot(Math.max(lx, 0), Math.max(lz, 0));
    const inside = Math.min(Math.max(lx, lz), 0);
    return Math.abs(outside + inside - turn);
  };
  return { half, turn, spin, length, at, distance };
}

// A kicker: a wedge with a lip, built on its own level pad. The pad is the
// average ground under the deck, cut into the hills and feathered over
// PAD_BLEND, so a ramp is never buried on its uphill side with the grass coming
// through the deck, and its angle is the angle it was asked for. The back of the
// wedge is a wall, not a slope: a car driving at it from the far side or in
// reverse is stopped instead of riding up the outside of the deck and slipping
// through the geometry.
function pushKicker(mesh, x, z, yaw, width, length, rise, ground, color, heightAt, walls, pads) {
  const f = [Math.sin(yaw), 0, Math.cos(yaw)];
  const r = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const pt = (side, along, y) => [x + f[0] * along + r[0] * side, y, z + f[2] * along + r[2] * side];
  const hw = width / 2;
  let level = ground;
  if (heightAt) {
    let sum = 0, count = 0;
    for (const side of [-hw, 0, hw]) {
      for (const along of [0, length / 2, length]) {
        const q = pt(side, along, 0);
        sum += heightAt(q[0], q[2]); count += 1;
      }
    }
    level = sum / count;
  }
  const lowGround = level, lipGround = level + rise;
  const lowL = pt(-hw, 0, lowGround), lowR = pt(hw, 0, lowGround);
  const lipL = pt(-hw, length, lipGround), lipR = pt(hw, length, lipGround);
  const backL = pt(-hw, length, lowGround), backR = pt(hw, length, lowGround);
  const face = (a, b, c, tone) => pushTri(mesh, a, b, c, norm(cross(sub(b, a), sub(c, a))), tone);
  const up = [0, 1, 0];
  const n = norm(cross(sub(lipL, lowL), sub(lipR, lowL)));
  pushQuad(mesh, lowL, lipL, lipR, lowR, dot(n, up) < 0 ? mul(n, -1) : n, color);
  // The vertical back and the two sides under the deck close the wedge.
  pushQuad(mesh, lipL, backL, backR, lipR, f, shade(color, 0.8));
  face(lowL, lipL, backL, shade(color, 0.7));
  face(lowR, backR, lipR, shade(color, 0.7));

  // The flanks are solid from the ground up to just under the deck, split into
  // panels so the wall top follows the slope. A car driving at the side at
  // ground level is stopped; a car riding the deck never catches on them.
  if (walls) {
    const steps = 4;
    for (const side of [-1, 1]) {
      for (let k = 0; k < steps; k++) {
        const s0 = length * k / steps, s1 = length * (k + 1) / steps;
        const deck = lowGround + (lipGround - lowGround) * (s0 + s1) / (2 * length);
        const h = deck - lowGround - 1.35;
        if (h < 0.2) continue;
        walls.push({
          a: pt(side * hw, s0, lowGround), t: f, len: s1 - s0,
          n: norm([r[0] * side, 0, r[2] * side]), up: [0, 1, 0], h
        });
      }
    }
    // The back is solid from the ground up to just under the lip: low enough
    // that the wheels leaving the deck clear it, high enough that nothing can
    // be driven through it.
    const backHeight = lipGround - lowGround - 0.7;
    if (backHeight > 0.3) {
      walls.push({ a: backL, t: r, len: width, n: f.slice(), up: [0, 1, 0], h: backHeight });
    }
  }
  // The ground the deck needs: its whole footprint, and enough beyond it that
  // every corner of the entry is level too.
  if (pads) pads.push([x + f[0] * length / 2, z + f[2] * length / 2,
    Math.hypot(length / 2, width / 2) + 4, level]);
  return { lipY: lipGround, ground: lowGround };
}

// A plateau with sloped flanks: something to climb onto and launch off, and
// there is no vertical face to drive straight through.
function pushMesa(mesh, x, z, width, length, top, ground, color, heightAt) {
  const hw = width / 2, hl = length / 2, spread = top + 3.4;
  const up = [0, 1, 0];
  const topPlan = [[x - hw, z - hl], [x - hw, z + hl], [x + hw, z + hl], [x + hw, z - hl]];
  const basePlan = [[x - hw - spread, z - hl - spread], [x - hw - spread, z + hl + spread],
    [x + hw + spread, z + hl + spread], [x + hw + spread, z - hl - spread]];
  let topY = ground + top, baseY = ground - 1.2;
  if (heightAt) {
    for (const [px, pz] of topPlan) topY = Math.max(topY, heightAt(px, pz) + 0.7);
    for (const [px, pz] of basePlan) baseY = Math.min(baseY, heightAt(px, pz) - 0.8);
  }
  const top4 = topPlan.map(([px, pz]) => [px, topY, pz]);
  const base4 = basePlan.map(([px, pz]) => [px, baseY, pz]);
  pushQuad(mesh, top4[0], top4[1], top4[2], top4[3], up, color);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    const a = base4[i], b = base4[j], c = top4[j], d = top4[i];
    const n = norm(cross(sub(b, a), sub(c, a)));
    pushQuad(mesh, a, b, c, d, dot(n, up) < 0 ? mul(n, -1) : n, shade(color, 0.86 + i * 0.02));
  }
}

// A sheet of ice: a flat disc laid on level ground, with a raised kerb so the
// edge reads as an edge instead of a colour change.
function pushIce(mesh, x, z, radius, ground, color) {
  const sides = 12;
  const y = ground + 0.08;
  const centre = [x, y, z];
  for (let i = 0; i < sides; i++) {
    const a0 = i / sides * TAU, a1 = (i + 1) / sides * TAU;
    const p0 = [x + Math.cos(a0) * radius, y, z + Math.sin(a0) * radius];
    const p1 = [x + Math.cos(a1) * radius, y, z + Math.sin(a1) * radius];
    pushTri(mesh, centre, p1, p0, [0, 1, 0], color);
    pushQuad(mesh, p0, p1,
      [p1[0], y + 0.28, p1[2]], [p0[0], y + 0.28, p0[2]],
      norm([p0[0] - x, 0, p0[2] - z]), shade(color, 0.72));
  }
}

// A boost pad painted on the ground, pointing down the frame it is given.
function pushPad(mesh, f, color) {
  const at = (sx, sz) => add(add(f.p, mul(f.x, sx)), mul(f.z, sz));
  const lift = v => add(v, mul(f.y, 0.06));
  pushQuad(mesh, lift(at(-5, -8)), lift(at(-5, 8)), lift(at(5, 8)), lift(at(5, -8)), f.y, color);
  for (let i = 0; i < 3; i++) {
    const z0 = -6 + i * 4.6;
    const stripe = add(mul(f.y, 0.02), [0, 0, 0]);
    pushQuad(mesh, lift(add(at(-4.6, z0), stripe)), lift(add(at(-4.6, z0 + 1.5), stripe)),
      lift(add(at(4.6, z0 + 1.5), stripe)), lift(add(at(4.6, z0), stripe)), f.y, shade(color, 1.4));
  }
}

// The flattest of a handful of candidates, so a ramp sits on ground that can
// hold it instead of hanging off a hillside.
function parkSpot(random, s, minR, maxR, size, tries) {
  let best = null;
  for (let i = 0; i < (tries || 24); i++) {
    const angle = random() * TAU, radius = minR + random() * (maxR - minR);
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    if (Math.abs(x) > PARK_HALF - size - 26 || Math.abs(z) > PARK_HALF - size - 26) continue;
    const ground = parkHeight(x, z, s);
    let spread = 0;
    for (const [dx, dz] of [[size, 0], [-size, 0], [0, size], [0, -size],
      [size, size], [-size, -size], [size, -size], [-size, size]]) {
      spread = Math.max(spread, Math.abs(parkHeight(x + dx, z + dz, s) - ground));
    }
    if (!best || spread < best.spread) best = { x, z, ground, spread };
    if (spread < 0.8) break;
  }
  return best;
}

// A gold gate: sixteen panels laid into a hoop. pushBox already winds its faces
// outward, so a ring can face any way without a culling surprise.
function pushRing(mesh, ring, next) {
  const segments = 16;
  const f = frame(ring.p, ring.axis, [0, 1, 0]);
  const color = next ? [0.92, 0.72, 0.24] : [0.7, 0.58, 0.34];
  const half = ring.r * Math.tan(Math.PI / segments) * 1.1;
  for (let i = 0; i < segments; i++) {
    const a = i / segments * TAU;
    const radial = add(mul(f.x, Math.cos(a)), mul(f.y, Math.sin(a)));
    const tangent = add(mul(f.x, -Math.sin(a)), mul(f.y, Math.cos(a)));
    const center = add(ring.p, mul(radial, ring.r));
    const panel = { p: center, x: radial, y: tangent, z: f.z };
    pushBox(mesh, panel, center, [0.32, half, 0.4], color);
  }
}

// Four panels around a footprint. Trees, piers and posts live in the scenery
// mesh, which the wheels never raycast, so without this they are drawings you
// can drive straight through.
function pushWallBox(walls, x, z, y, half, height) {
  if (!walls || height <= 0.2) return;
  const up = [0, 1, 0];
  for (let k = 0; k < 4; k++) {
    const yaw = k * Math.PI / 2;
    const n = [Math.cos(yaw), 0, Math.sin(yaw)];
    const t = [-n[2], 0, n[0]];
    walls.push({
      a: [x + n[0] * half - t[0] * half, y, z + n[2] * half - t[2] * half],
      t, len: half * 2, n, up, h: height
    });
  }
}

// A concrete arch: two piers and a beam, tall enough to fly through.
function pushArch(scenery, walls, x, z, yaw, span, height, ground, color) {
  const f = frame([x, ground, z], [Math.sin(yaw), 0, Math.cos(yaw)], [0, 1, 0]);
  const at = (side, y) => add(add(f.p, mul(f.x, side * span / 2)), mul(f.y, y));
  for (const side of [-1, 1]) {
    pushBox(scenery, f, at(side, height / 2), [0.9, height / 2, 0.9], shade(color, 0.94));
    pushWallBox(walls, x + f.x[0] * side * span / 2, z + f.x[2] * side * span / 2, ground, 1.0, height);
  }
  pushBox(scenery, f, at(0, height + 0.8), [span / 2 + 1.6, 0.85, 1.15], color);
  pushBox(scenery, f, at(0, height + 1.5), [span / 2 + 0.5, 0.14, 1.2], shade(color, 1.14));
}

function freeplayWorld(seed) {
  const s = (seed >>> 0) || 1;
  const random = mulberry32(s);
  const heightAt = (x, z) => parkHeight(x, z, s);
  const mesh = meshNew(), scenery = meshNew();
  const triggers = [], placed = [], rings = [], walls = [];
  // The real ramp decks, for checking that no two ramps are laid through each
  // other.
  const rampFeet = [];
  // Flat pads under the wedges, rinks and the loop, as [x, z, radius, y]. The
  // ground is pulled to each one, so a ramp stands on ground of its own height
  // instead of on whichever side of a slope it happened to land.
  const pads = [];
  const padHeight = (x, z) => {
    const base = parkHeight(x, z, s);
    let sum = 0, weight = 0;
    for (const pad of pads) {
      const d = Math.hypot(x - pad[0], z - pad[1]);
      if (d >= pad[2] + PAD_BLEND) continue;
      const t = d <= pad[2] ? 1 : 1 - (d - pad[2]) / PAD_BLEND;
      const w = t * t * (3 - 2 * t);
      sum += pad[3] * w; weight += w;
    }
    if (weight <= 0) return base;
    if (weight > 1) { sum /= weight; weight = 1; }
    return base * (1 - weight) + sum;
  };
  const road = parkRoad(s);
  const gateStep = road.length / PARK_GATES;
  const cells = Math.round(PARK_HALF * 2 / PARK_STEP);
  const heights = [];
  // The hills are painted last, once every pad is known, so the ground under a
  // ramp is the ramp's own and nothing laid on the ground can float. The road
  // is painted into that same terrain, so a lap is a line you can see.
  const paintGround = () => {
    for (let ix = 0; ix <= cells; ix++) {
      heights[ix] = new Float64Array(cells + 1);
      for (let iz = 0; iz <= cells; iz++) {
        heights[ix][iz] = padHeight(-PARK_HALF + ix * PARK_STEP, -PARK_HALF + iz * PARK_STEP);
      }
    }

    const grass = [0.43, 0.49, 0.32], dust = [0.59, 0.54, 0.41], rock = [0.5, 0.47, 0.43];
    const tarmac = [0.55, 0.54, 0.5];
    for (let ix = 0; ix < cells; ix++) {
      for (let iz = 0; iz < cells; iz++) {
        const x0 = -PARK_HALF + ix * PARK_STEP, z0 = -PARK_HALF + iz * PARK_STEP;
        const x1 = x0 + PARK_STEP, z1 = z0 + PARK_STEP;
        const h00 = heights[ix][iz], h10 = heights[ix + 1][iz];
        const h01 = heights[ix][iz + 1], h11 = heights[ix + 1][iz + 1];
        const a = [x0, h00, z0], b = [x0, h01, z1], c = [x1, h11, z1], d = [x1, h10, z0];
        const slope = Math.max(Math.abs(h10 - h00), Math.abs(h01 - h00)) / PARK_STEP;
        const lane = road.distance((x0 + x1) / 2, (z0 + z1) / 2);
        const tone = lane < 10 ? tarmac : lane < 13 ? shade(dust, 0.98)
          : slope > 0.8 ? rock : slope > 0.4 ? dust : grass;
        const color = shade(tone, 0.9 + parkHash(ix, iz, s) * 0.18);
        pushQuad(mesh, a, b, c, d, norm(cross(sub(b, a), sub(c, a))), color);
      }
    }
  };

  const ramp = [0.68, 0.54, 0.34], gold = [0.86, 0.68, 0.3], concrete = [0.64, 0.62, 0.57];
  const remember = (x, z, radius) => placed.push([x, z, radius]);
  const clearOf = (x, z, radius) => placed.every(p => Math.hypot(p[0] - x, p[1] - z) > radius + (p[2] || 0));
  // An infield spot with room for a prop and a shoulder off the road.
  const infield = (radius, minR, maxR, size, tries) => {
    const spot = parkSpot(random, s, minR, maxR, size, tries);
    return !spot || road.distance(spot.x, spot.z) < radius + 16 ? null : spot;
  };

  /* The road is one lap. Gate zero is the launcher — wider, taller and set a
     short run from the spawn — so the first thing in front of the car is a
     gate, and every gate after it stands on the same line. */
  for (let i = 0; i < PARK_GATES; i++) {
    const launch = 26 + i * gateStep;
    const at = road.at(launch);
    const launcher = i === 0;
    const width = launcher ? 20 : 14;
    const length = launcher ? 24 : 16;
    const rise = launcher ? 10 : 6;
    // Aim the wedge at the road where its ring will hang, not down the local
    // tangent: on a corner the tangent leaves the road, and a gate that fires
    // you off the outside of a bend is a gate you cannot take.
    const travel = length + 13;
    const ahead = road.at(launch + travel);
    const dx = ahead.x - at.x, dz = ahead.z - at.z;
    const reach = Math.hypot(dx, dz) || 1;
    const forward = [dx / reach, 0, dz / reach];
    const yaw = Math.atan2(forward[0], forward[2]);
    const kicker = pushKicker(mesh, at.x, at.z, yaw, width, length, rise,
      heightAt(at.x, at.z), shade(ramp, launcher ? 1.08 : 0.9 + random() * 0.18),
      heightAt, walls, pads);
    const cx = at.x + forward[0] * length / 2, cz = at.z + forward[2] * length / 2;
    rampFeet.push([cx, cz, Math.hypot(length / 2, width / 2)]);
    remember(cx, cz, Math.hypot(length / 2, width / 2) + 4);
    // Only the launcher gets a boost: the road's own speed is the right speed
    // for its gates, and a boosted gate flies so far that it skips the next
    // ring altogether. The loop keeps one too.
    if (launcher) {
      const boostX = at.x - forward[0] * 13, boostZ = at.z - forward[2] * 13;
      const boostFrame = frame([boostX, padHeight(boostX, boostZ), boostZ], forward, [0, 1, 0]);
      pushPad(mesh, boostFrame, PALETTE.boost);
      triggers.push({ type: 'boost', frame: boostFrame, hw: 5, halfLen: 8 });
    }
    // The ring hangs past the lip, low enough that a gate taken at road speed
    // passes through it, and high enough to see coming.
    const r = launcher ? 7.4 : 7;
    const ringX = at.x + forward[0] * travel, ringZ = at.z + forward[2] * travel;
    const ringY = Math.max(kicker.lipY + r * 0.7, padHeight(ringX, ringZ) + r + 0.6);
    rings.push({ p: [ringX, ringY, ringZ], axis: forward, r, got: false });
  }

  // The loop stands in the infield on its own pad, with a boost pad at its
  // foot: the one place the car goes upside down. It is a landmark rather than
  // a gate, so all sixteen rings stay on the road.
  const loopYaw = random() * TAU;
  const loopForward = [Math.sin(loopYaw), 0, Math.cos(loopYaw)];
  const loopGroundY = parkHeight(0, 0, s);
  pads.push([loopForward[0] * 8, loopForward[2] * 8, 18, loopGroundY]);
  const loopEntry = frame([0, loopGroundY + 0.08, 0], loopForward, [0, 1, 0]);
  const parkLoop = Object.assign({}, loopDef, { wall: 0.7, samples: 64 });
  const legTops = [];
  emitBlock(mesh, scenery, loopEntry, parkLoop, 0, legTops, walls, 0, 0);
  const loopProps = legTops.map(top => ({ x: top[0], z: top[2], top: top[1] }));
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      const along = 10 + i * 7;
      loopProps.push({
        x: -loopForward[0] * along + Math.cos(loopYaw) * side * 8.4,
        z: -loopForward[2] * along - Math.sin(loopYaw) * side * 8.4
      });
    }
  }
  const approachX = -loopForward[0] * 18, approachZ = -loopForward[2] * 18;
  const loopPad = frame([approachX, padHeight(approachX, approachZ), approachZ], loopForward, [0, 1, 0]);
  pushPad(mesh, loopPad, PALETTE.boost);
  triggers.push({ type: 'boost', frame: loopPad, hw: 5, halfLen: 8 });
  remember(loopForward[0] * 9, loopForward[2] * 9, 24);
  const loopExit = compose(loopEntry, localCurveFrame(parkLoop, 1));
  const loopSeg = { ax: loopEntry.p[0], az: loopEntry.p[2], bx: loopExit.p[0], bz: loopExit.p[2] };
  const loopDist = (x, z) => {
    const vx = loopSeg.bx - loopSeg.ax, vz = loopSeg.bz - loopSeg.az;
    const t = clamp(((x - loopSeg.ax) * vx + (z - loopSeg.az) * vz) / (vx * vx + vz * vz || 1), 0, 1);
    return Math.hypot(x - (loopSeg.ax + vx * t), z - (loopSeg.az + vz * t));
  };

  // Mesas: something to climb onto and land on inside the road.
  for (let tries = 0, count = 0; tries < 90 && count < 2; tries++) {
    const width = 13 + random() * 8, length = 13 + random() * 8;
    const radius = Math.hypot(width / 2, length / 2) + 2;
    const spot = infield(radius, 26, 60, Math.max(width, length) / 2, 8);
    if (!spot || !clearOf(spot.x, spot.z, radius) || loopDist(spot.x, spot.z) < radius + 18) continue;
    pushMesa(mesh, spot.x, spot.z, width, length,
      3.4 + random() * 3.2, padHeight(spot.x, spot.z), shade(concrete, 0.96), heightAt);
    remember(spot.x, spot.z, radius); count += 1;
  }

  // A sheet of ice: a long slide, laid on a pad of its own so the disc is flat.
  for (let tries = 0, count = 0; tries < 70 && count < 1; tries++) {
    const radius = 11 + random() * 5;
    const spot = infield(radius + 2, 28, 62, radius, 6);
    if (!spot || !clearOf(spot.x, spot.z, radius + 2) || loopDist(spot.x, spot.z) < radius + 16) continue;
    const iceY = padHeight(spot.x, spot.z);
    pads.push([spot.x, spot.z, radius + 2, iceY]);
    pushIce(mesh, spot.x, spot.z, radius, iceY, shade([0.72, 0.8, 0.89], 0.96));
    triggers.push({ type: 'surface', grip: 1.3, hw: radius, halfLen: radius,
      frame: frame([spot.x, iceY, spot.z], [0, 0, 1], [0, 1, 0]) });
    remember(spot.x, spot.z, radius + 2); count += 1;
  }

  // Rocks and brush on the rim, out of the driving area, to frame the view.
  for (let i = 0; i < 130; i++) {
    const angle = random() * TAU, radius = PARK_HALF - 46 + random() * 42;
    const x = Math.cos(angle) * radius, z = Math.sin(angle) * radius;
    const ground = padHeight(x, z);
    if (random() < 0.55) {
      const tall = 1.4 + random() * 3.4, wide = 1.6 + random() * 2.6;
      pushCone(scenery, [x, ground, z], tall, wide, shade([0.5, 0.48, 0.45], 0.8 + random() * 0.4));
      pushWallBox(walls, x, z, ground, wide * 0.62, tall * 0.66);
    } else {
      const trunkH = 3 + random() * 2.6, crownR = 1.8 + random() * 1.6;
      pushBox(scenery, FRAME0, [x, ground + 1.4, z], [0.16, 1.4, 0.16], [0.42, 0.33, 0.24]);
      pushCone(scenery, [x, ground + 1.4, z], trunkH, crownR, shade([0.41, 0.48, 0.31], 0.9 + random() * 0.3));
      pushWallBox(walls, x, z, ground, 0.5, 2.8);
    }
  }

  // The loop's legs and kerbs stand on the ground, so they are laid once every
  // pad is cut: a kerb is never left hanging in a flattened hollow.
  for (const prop of loopProps) {
    const ground = padHeight(prop.x, prop.z);
    if (prop.top !== undefined) {
      const height = (prop.top - ground) / 2;
      if (height < 1) continue;
      pushBox(scenery, FRAME0, [prop.x, ground + height, prop.z], [0.5, height, 0.5], PALETTE.pillar);
    } else {
      const kerb = frame([prop.x, ground + 0.2, prop.z], loopForward, [0, 1, 0]);
      pushBox(scenery, kerb, [prop.x, ground + 0.2, prop.z], [0.3, 0.42, 2.6], shade(gold, 0.9));
    }
  }

  // The spawn is the start of the road, facing the launcher, on level ground.
  const spawnAt = road.at(0);
  pads.push([spawnAt.x, spawnAt.z, 11, parkHeight(spawnAt.x, spawnAt.z, s)]);
  paintGround();
  indexMesh(mesh);
  if (walls.length) mesh.walls = indexWalls(walls);
  const spawn = frame([spawnAt.x, padHeight(spawnAt.x, spawnAt.z) + 0.1, spawnAt.z],
    [spawnAt.tx, 0, spawnAt.tz], [0, 1, 0]);
  return {
    id: 'freeplay', name: 'Freeplay', author: 0, layout: 'open', blocks: [],
    ramps: placed.length, spots: placed.slice(), rampFeet, gates: PARK_GATES,
    loop: { a: [loopEntry.p[0], loopEntry.p[2]], b: [loopExit.p[0], loopExit.p[2]] },
    mesh, scenery, rings, ringMesh: ringMeshFor(rings),
    triggers, checkpoints: [], finish: null, spawn, end: spawn, chain: [], boxes: []
  };
}

// ── exports
export { PARK_EDGE, PARK_GATES, PARK_HALF, freeplayWorld, parkHeight, parkRoad, pushRing };
