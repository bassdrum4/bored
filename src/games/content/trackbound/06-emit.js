/* one road piece into triangles and collision.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { add, clamp, compose, cross, madd, mul, norm, sub, vlen } from './00-core.js';
import { PALETTE } from './03-renderer.js';
import { GROUND_Y, pushBox, pushQuad, shade } from './04-mesh.js';
import { liftFrame, localCurveFrame } from './05-blocks.js';

function emitBlock(road, scenery, entry, def, index, legs, walls, prevHw, nextHw, deck) {
  legs = legs || [];      // callers that only want the geometry pass nothing
  const segments = def.samples || 12;
  const hw = def.hw || 6;
  const wallH = def.wall === undefined ? 0.95 : def.wall;
  const base = def.base === undefined ? 0.65 : def.base;
  // A block never steps sideways into its neighbour. Where the neighbour is
  // wider, this block flares out over its first or last few metres so the edge
  // of a wide road eases into a narrow one, and the guide walls follow the
  // flare: a car riding the kerb is funnelled in instead of meeting a wall
  // across the seam. This is what used to stop a car dead at the edge where a
  // straight joined ice (6.4 wide) or narrow (3.9 wide).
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
  // A bridge deck is a height added along the ribbon, so it is sampled at the
  // same distance in every block and the seams meet without a step.
  const place = (w, t) => liftFrame(w, deck, deck ? deck.start + t * span : 0);
  const columns = h => [-h, -h + 0.55, -0.18, 0.18, h - 0.55, h];
  const rows = [];
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const grow = p => {
    for (let a = 0; a < 3; a++) { box.min[a] = Math.min(box.min[a], p[a]); box.max[a] = Math.max(box.max[a], p[a]); }
  };

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const w = place(compose(entry, localCurveFrame(def, t)), t);
    const rowHw = halfAt(t);
    const pts = columns(rowHw).map(offset => madd(w.p, w.x, offset));
    const low = pts.map(p => madd(p, w.y, -base));
    pts.forEach(grow); low.forEach(grow);
    rows.push({ w, h: rowHw, pts, low });
  }

  const roadColor = idx => {
    if (def.top) return shade(def.top, 0.94 + ((idx * 11) % 5) * 0.015);
    return shade(PALETTE.track, 0.96 + ((idx * 7) % 5) * 0.014);
  };

  for (let i = 0; i < segments; i++) {
    const a = rows[i], b = rows[i + 1];
    for (let j = 0; j < 5; j++) {
      let color;
      // The kerb alternates two tones segment by segment: the oldest circuit
      // cue there is, and the reason the road edge stays readable at speed.
      if (j === 0 || j === 4) color = def.paint ? shade(def.paint, 1.08) : (i % 2 ? PALETTE.kerb : PALETTE.kerbDark);
      else if (j === 2) color = def.paint ? shade(def.paint, 1.16) : (i % 3 === 0 ? PALETTE.line : roadColor(i));
      else color = j === 1 || j === 3 ? roadColor(i + j) : roadColor(i);
      pushQuad(road, a.pts[j], b.pts[j], b.pts[j + 1], a.pts[j + 1], a.w.y, color);
    }
    // underside and the two skirts under the kerbs, so the slab reads solid
    pushQuad(road, a.low[0], a.low[5], b.low[5], b.low[0], mul(a.w.y, -1), shade(PALETTE.wall, 0.72));
    pushQuad(road, a.low[0], b.low[0], b.pts[0], a.pts[0], mul(a.w.x, -1), shade(PALETTE.wall, 0.8));
    pushQuad(road, a.low[5], a.pts[5], b.pts[5], b.low[5], a.w.x, shade(PALETTE.wall, 0.8));

    // Low guide walls down both sides.
    if (wallH > 0.02) {
      const outer = 0.34;
      const aL = a.pts[0], bL = b.pts[0], aR = a.pts[5], bR = b.pts[5];
      const aLT = madd(aL, a.w.y, wallH), bLT = madd(bL, b.w.y, wallH);
      const aRT = madd(aR, a.w.y, wallH), bRT = madd(bR, b.w.y, wallH);
      const aLO = madd(aLT, a.w.x, -outer), bLO = madd(bLT, b.w.x, -outer);
      const aRO = madd(aRT, a.w.x, outer), bRO = madd(bRT, b.w.x, outer);
      const wallColor = def.paint ? shade(def.paint, 1.02) : def.ceiling ? shade(PALETTE.wall, 0.62) : PALETTE.wall;
      pushQuad(road, aL, aLT, bLT, bL, a.w.x, wallColor);
      pushQuad(road, aLT, aLO, bLO, bLT, a.w.y, shade(wallColor, 1.05));
      pushQuad(road, aLO, bLO, bLT, aLT, mul(a.w.x, -1), shade(wallColor, 0.82));
      pushQuad(road, aR, bR, bRT, aRT, mul(a.w.x, -1), wallColor);
      pushQuad(road, aRT, aRO, bRO, bRT, a.w.y, shade(wallColor, 1.05));
      pushQuad(road, aRO, bRO, bRT, aRT, a.w.x, shade(wallColor, 0.82));
    }

    // The wall edge gets a cap rail and posts. It is scenery, so it is drawn
    // from the same frames as the wall but never enters the surface rays or the
    // wall tests: the car touches exactly the geometry it touched before.
    if (scenery && wallH > 0.02) {
      const capIn = 0.02, capOut = 0.36, capH = 0.07;
      const capColor = shade(PALETTE.kerb, 0.92);
      for (const side of [-1, 1]) {
        const edge = side < 0 ? 0 : 5;
        const aT = madd(a.pts[edge], a.w.y, wallH);
        const bT = madd(b.pts[edge], b.w.y, wallH);
        const aI = madd(aT, a.w.x, -side * capIn), bI = madd(bT, b.w.x, -side * capIn);
        const aO = madd(aT, a.w.x, side * capOut), bO = madd(bT, b.w.x, side * capOut);
        const aIT = madd(aI, a.w.y, capH), bIT = madd(bI, b.w.y, capH);
        const aOT = madd(aO, a.w.y, capH), bOT = madd(bO, b.w.y, capH);
        pushQuad(scenery, aI, bI, bIT, aIT, mul(a.w.x, -side), capColor);
        pushQuad(scenery, aO, bO, bOT, aOT, mul(a.w.x, side), shade(capColor, 0.78));
        pushQuad(scenery, aIT, aOT, bOT, bIT, a.w.y, capColor);
      }
      if (i % 3 === 0) {
        for (const side of [-1, 1]) {
          const edge = side < 0 ? 0 : 5;
          const base = madd(madd(a.pts[edge], a.w.y, wallH), a.w.x, side * 0.16);
          pushBox(scenery, a.w, madd(base, a.w.y, capH + 0.3), [0.05, 0.3, 0.05], shade(PALETTE.wall, 0.9));
        }
      }
    }

    // A tunnel closes over the road: a dark ceiling on the wall tops with a pale
    // strip down the crown and ribs every few segments, so it reads as a lit
    // bore from the outside and a roof from inside.
    if (def.ceiling) {
      const aLT = madd(a.pts[0], a.w.y, wallH), aRT = madd(a.pts[5], a.w.y, wallH);
      const bLT = madd(b.pts[0], b.w.y, wallH), bRT = madd(b.pts[5], b.w.y, wallH);
      const aMid = mul(add(aLT, aRT), 0.5), bMid = mul(add(bLT, bRT), 0.5);
      const down = mul(a.w.y, -1);
      const roof = shade(PALETTE.wall, 0.5 + (i % 2) * 0.035);
      pushQuad(road, aLT, bLT, bMid, aMid, down, roof);
      pushQuad(road, aMid, bMid, bRT, aRT, down, roof);
      // the outside of the roof, so the tunnel is a solid casing from above
      const aLT2 = madd(aLT, a.w.y, 0.12), bLT2 = madd(bLT, b.w.y, 0.12);
      const aRT2 = madd(aRT, a.w.y, 0.12), bRT2 = madd(bRT, b.w.y, 0.12);
      const aMid2 = madd(aMid, a.w.y, 0.12), bMid2 = madd(bMid, b.w.y, 0.12);
      pushQuad(road, aLT2, bLT2, bMid2, aMid2, a.w.y, shade(PALETTE.wall, 0.7));
      pushQuad(road, aMid2, bMid2, bRT2, aRT2, a.w.y, shade(PALETTE.wall, 0.7));
      pushQuad(road,
        madd(aMid, a.w.y, -0.02), madd(bMid, b.w.y, -0.02),
        madd(madd(bMid, b.w.x, 1.1), b.w.y, -0.02), madd(madd(aMid, a.w.x, 1.1), a.w.y, -0.02),
        down, shade(PALETTE.line, 0.72));
      if (i % 3 === 0) pushBox(road, a.w, madd(aMid, a.w.y, -0.2), [hw, 0.18, 0.24], shade(PALETTE.wall, 0.38));
    }

    // Collision panels: the inner face of each wall, one per segment. These
    // are what the car's hitbox is tested against.
    if (wallH > 0.02 && walls) {
      const up = norm(add(a.w.y, b.w.y));
      for (const side of [-1, 1]) {
        const p0 = side < 0 ? a.pts[0] : a.pts[5];
        const p1 = side < 0 ? b.pts[0] : b.pts[5];
        const dir = sub(p1, p0);
        const len = vlen(dir);
        if (len < 1e-4) continue;
        const t = mul(dir, 1 / len);
        const n = mul(norm(cross(up, t)), -side);   // points back onto the road
        walls.push({ a: p0, t, len, n, up, h: wallH });
      }
    }

    // legs down to the ground so elevated blocks are not floating slabs
    if (i % 4 === 0 && rows[i].w.y[1] > 0.5 && rows[i].w.p[1] > GROUND_Y + 5) {
      legs.push(rows[i].w.p);
    }
  }

  // Tunnel mouths: a dark frame around each end, so the bore reads as a portal
  // cut into the ground rather than a roof floating over the road.
  if (def.ceiling) {
    for (const row of [rows[0], rows[segments]]) {
      const frame = row.w;
      const mouthHw = Math.max(hw, row.h);
      const top = madd(frame.p, frame.y, wallH + 0.3);
      pushBox(road, frame, top, [mouthHw + 1.2, 0.62, 0.7], shade(PALETTE.wall, 0.38));
      for (const side of [-1, 1]) {
        pushBox(road, frame, madd(madd(frame.p, frame.x, side * (mouthHw + 0.45)), frame.y, wallH / 2), [0.62, wallH / 2 + 0.3, 0.7], shade(PALETTE.wall, 0.38));
      }
    }
  }

  // No end caps: a narrower block flares out to meet a wider one, so there is
  // no wall across the seam for a car to hit. See halfAt above.

  // painted details: start line, finish chequer, boost chevrons, gates
  const paintFrame = t => place(compose(entry, localCurveFrame(def, t)), t);
  const paintQuad = (t0, t1, color, lift) => {
    const f0 = paintFrame(t0), f1 = paintFrame(t1);
    const up0 = lift === undefined ? 0.02 : lift;
    const h0 = Math.max(0.6, halfAt(t0) - 0.4), h1 = Math.max(0.6, halfAt(t1) - 0.4);
    const a = madd(madd(f0.p, f0.x, -h0), f0.y, up0);
    const b = madd(madd(f1.p, f1.x, -h1), f1.y, up0);
    const c = madd(madd(f1.p, f1.x, h1), f1.y, up0);
    const d = madd(madd(f0.p, f0.x, h0), f0.y, up0);
    pushQuad(road, a, b, c, d, f0.y, color);
  };
  if (def.start) {
    paintQuad(0.12, 0.2, PALETTE.line);
    paintQuad(0.2, 0.26, PALETTE.kerb);
  }
  if (def.trigger === 'finish') {
    const steps = 8;
    for (let i = 0; i < steps; i++) {
      const t0 = 0.3 + i * 0.02, t1 = t0 + 0.02;
      paintQuad(t0, t1, i % 2 ? PALETTE.kerb : PALETTE.track, 0.024);
    }
  }
  if (def.boost) {
    for (let i = 0; i < 4; i++) {
      const t = 0.16 + i * 0.18;
      paintQuad(t, t + 0.07, PALETTE.boost, 0.026);
    }
  }
  // Corner chevrons: V arrows whose tips lean into the turn, painted through
  // the whole of every sweeping block so the apex is announced from the entry.
  if (def.arcSweep) {
    const side = def.arcSide;
    const inner = side * 0.9;
    const outer = side * (hw - 2.3);
    const wing = (tWing, tTip) => {
      const fW = paintFrame(tWing), fT = paintFrame(tTip);
      pushQuad(road,
        madd(madd(fW.p, fW.x, inner - side * 0.5), fW.y, 0.03),
        madd(madd(fT.p, fT.x, outer - side * 0.5), fT.y, 0.03),
        madd(madd(fT.p, fT.x, outer + side * 0.5), fT.y, 0.03),
        madd(madd(fW.p, fW.x, inner + side * 0.5), fW.y, 0.03), fW.y, PALETTE.kerb);
    };
    const marks = def.arcSweep > 1.8 ? 4 : 3;
    for (let k = 0; k < marks; k++) {
      const t = 0.18 + k * 0.22;
      wing(t, t + 0.1);
      wing(t + 0.2, t + 0.1);
    }
  }
  if (def.trigger === 'checkpoint' || def.trigger === 'finish') {
    const gate = paintFrame(0.2);
    const post = def.trigger === 'checkpoint' ? PALETTE.check : PALETTE.finish;
    const half = 4.4;
    const gateHw = halfAt(0.2);
    for (const side of [-1, 1]) {
      const center = madd(madd(gate.p, gate.x, side * (gateHw + 0.35)), gate.y, half / 2);
      pushBox(road, gate, center, [0.28, half / 2, 0.28], shade(post, 0.9));
    }
    const beam = madd(gate.p, gate.y, half);
    pushBox(road, gate, beam, [gateHw + 0.6, 0.34, 0.3], post);
  }

  return box;
}

// Uniform spatial hash so a ray only tests nearby triangles. Cells are packed
// into one integer per axis triple: a string key for every one of a long
// course's triangles was ~700 ms of hashing and garbage per rebuild, and the
// editor rebuilds a course on every edit.
// 8-unit cells rather than 4: a course's road triangles straddle fewer of them,
// and indexing a 22k-triangle course fell from ~250 ms of main-thread work to
// ~35 ms. Rays test a few more triangles per cell and still came out faster.

// ── exports
export { emitBlock };
