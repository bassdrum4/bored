/* the car: physics, walls and the hitbox.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { add, clamp, cross, dot, madd, mixv, mul, norm, rot, smooth, sub, vlen } from './00-core.js';
import { cellKey, raycast } from './07-index.js';
import { car } from './14-race.js';

/* ── the car ──────────────────────────────────────────────────────────────── */
const CAR = {
  ride: 0.62,
  wheels: [[0.98, 1.38], [-0.98, 1.38], [0.98, -1.42], [-0.98, -1.42]],
  accel: 31,
  brake: 54,
  reverse: 13,
  maxSpeed: 51,
  boostSpeed: 71,
  cap: 82,
  gripRoad: 9.6,
  gripDirt: 4.6,
  gripDrift: 1.8,
  gravity: 41,
  steer: 2.45,
  drag: 0.10,
  stick: 0.06,
  wade: 3.2           // how hard water pulls the car down to its wading speed
};

function makeCar(spawn) {
  return {
    p: madd(spawn.p, spawn.y, CAR.ride + 0.02),
    f: spawn.z.slice(),
    u: spawn.y.slice(),
    v: [0, 0, 0],
    grounded: true,
    airTime: 0,
    boost: 0,
    grip: CAR.gripRoad,
    slow: 1,
    slip: 0,
    impact: 0,
    contact: null
  };
}

/**
 * One physics step. The car finds the track with four wheel rays and then
 * lives in the plane of whatever it hits, which is why a loop, a wall ride and
 * a flat straight need no special cases: the surface normal is the car's up.
 */
function stepCar(car, input, dt, mesh) {
  const steer = clamp(input.steer || 0, -1, 1);
  const gas = !!input.gas, brake = !!input.brake, handbrake = !!input.handbrake;

  let right = norm(cross(car.u, car.f));
  let normalSum = [0, 0, 0], hitCount = 0, distance = 0;
  for (let i = 0; i < CAR.wheels.length; i++) {
    const wheel = CAR.wheels[i];
    const origin = madd(madd(car.p, car.f, wheel[1]), right, wheel[0]);
    const hit = raycast(mesh, origin, mul(car.u, -1), 3.1);
    if (!hit) continue;
    if (hit.t > CAR.ride + 0.62) continue;
    if (dot(hit.n, car.u) < 0.32) continue;
    normalSum = add(normalSum, hit.n);
    distance += hit.t;
    hitCount++;
    if (i === 0 || !car.contact) car.contact = hit;
  }

  if (hitCount > 0) {
    const n = norm(normalSum);
    // How far the surface has fallen away since the last step, against how far
    // gravity could have pulled the car down in that step. A road that drops
    // faster than that is a crest, not a rail: keep the momentum and fly.
    const gap = distance / hitCount - CAR.ride;
    const fall = Math.max(0, -dot(car.v, car.u)) * dt + 0.5 * CAR.gravity * dt * dt + CAR.stick;
    if (gap > fall) {
      car.grounded = false;
      car.airTime += dt;
      car.launch = gap;
    } else {
      // Sit the chassis exactly ride height above the surface it found.
      car.p = madd(car.p, car.u, -gap);
      // The chassis has to face the surface it is riding. A fixed 17 rad/s
      // turn is plenty on a bend but lags badly on the inside of a loop at
      // speed: the up vector falls behind the road, the wheel rays start to
      // point past it, and a fast car ends up inside the loop instead of on
      // it. Chasing the normal proportionally to speed keeps the wheels on the
      // road at every speed and still eases on a slow crest.
      const toward = smooth(Math.max(17, vlen(car.v) * 1.8), dt);
      const up2 = norm(mixv(car.u, n, toward));
      let f2 = sub(car.f, mul(up2, dot(car.f, up2)));
      if (vlen(f2) < 0.05) f2 = cross(cross(up2, car.f), up2);
      car.u = up2;
      car.f = norm(f2);
      car.grounded = true;
      car.airTime = 0;
    }
  } else {
    car.grounded = false;
    car.airTime += dt;
  }

  if (car.grounded) {
    let v = car.v;
    // Stick to the surface: no normal velocity while a wheel is down.
    v = sub(v, mul(car.u, dot(v, car.u)));
    // Gravity in the surface plane, which is what makes slopes worth driving.
    const g = [0, -CAR.gravity, 0];
    v = add(v, mul(sub(g, mul(car.u, dot(g, car.u))), dt * 0.92));

    const forwardSpeed = dot(v, car.f);
    // A puddle lowers the ceiling while the wheels are in the water, so the gas
    // cannot push the car back up to road speed inside it.
    const slow = car.slow === undefined ? 1 : car.slow;
    const ceiling = (car.boost > 0 ? CAR.boostSpeed : CAR.maxSpeed) * slow;
    const weatherAccel = car.weatherAccel ?? 1, weatherBrake = car.weatherBrake ?? 1;
    if (gas) {
      const headroom = clamp(1 - Math.max(0, forwardSpeed) / ceiling, 0.06, 1);
      v = madd(v, car.f, CAR.accel * weatherAccel * headroom * dt);
    }
    if (brake) {
      v = madd(v, car.f, (forwardSpeed > 1.2 ? -CAR.brake * weatherBrake : -CAR.reverse) * dt);
    }
    if (car.boost > 0) {
      v = madd(v, car.f, 30 * dt);
      car.boost = Math.max(0, car.boost - dt);
    }

    // Steering turns the chassis; grip pulls the velocity after it. The car's
    // own +x axis reads to the screen's left from the chase camera, so an
    // input of +1 (press right) yaws the car the other way.
    const pace = vlen(v);
    const bite = clamp(pace / 9, 0, 1);
    const direction = forwardSpeed < -0.8 ? -1 : 1;
    car.f = norm(rot(car.f, car.u, -steer * CAR.steer * bite * direction * dt));
    right = norm(cross(car.u, car.f));
    const grip = (handbrake ? CAR.gripDrift : car.grip) * (car.grounded ? 1 : 0.3);
    const lateral = dot(v, right) * Math.exp(-grip * dt);
    v = add(sub(v, mul(right, dot(v, right))), mul(right, lateral));
    car.slip = Math.abs(lateral) / (pace + 0.001);

    v = mul(v, 1 - CAR.drag * dt);
    // Water drags even when the driver keeps the gas down: whatever speed the
    // car arrived with is pulled down to the wading ceiling above. The pull
    // follows the road, not the nose: on a bank or a crest the nose is tilted,
    // and slowing along it lifted the car off the surface like a ramp.
    if (slow < 1 && forwardSpeed > ceiling) {
      const along = norm(sub(car.f, mul(car.u, dot(car.f, car.u))));
      v = madd(v, along, (ceiling - forwardSpeed) * Math.min(1, CAR.wade * dt));
    }
    car.v = v;
  } else {
    car.slip = 0;
    car.v = add(car.v, mul([0, -CAR.gravity, 0], dt));
    car.v = mul(car.v, 1 - 0.02 * dt);
    // Air control levels the chassis, it does not steer it: the heading is
    // locked, while the pitch and bank it took off the ramp unwind toward the
    // horizon so the car straightens out and lands square. Yaw and pitch used
    // to be on the stick, which spun a jump for no reason and, once the up
    // vector pointed at the sky, left no wheel able to read a landing.
    const upWorld = [0, 1, 0];
    const level = 1 - Math.exp(-6 * dt);
    const u = norm(add(mul(car.u, 1 - level), mul(upWorld, level)));
    // The nose comes down (or up) at the same rate as the bank, so the car
    // straightens out over a few tenths of a second instead of snapping level.
    let flat = [car.f[0], 0, car.f[2]];
    // A car climbing straight up has no horizontal heading left to keep; it
    // levels from whatever forward direction is still square to its new up.
    if (vlen(flat) < 0.08) flat = sub(car.f, mul(u, dot(car.f, u)));
    flat = norm(flat);
    const f = norm(add(mul(car.f, 1 - level), mul(flat, level)));
    car.f = norm(sub(f, mul(u, dot(f, u))));
    car.u = u;
    car.boost = Math.max(0, car.boost - dt);
  }

  const speed = vlen(car.v);
  if (speed > CAR.cap) car.v = mul(car.v, CAR.cap / speed);
  car.p = madd(car.p, car.v, dt);

  catchFall(car, mesh);
  // Walls: the car's box against the wall panels laid down with the track.
  collideWalls(car, mesh && mesh.walls);
  return car;
}

// The floor gets the last word. A car that has tipped past what its wheels can
// read, or been shoved under the mesh, is set back down on the surface with its
// wheels square to it, instead of dropping out of the park.
function catchFall(car, mesh) {
  if (!mesh || !mesh.grid || car.grounded) return;
  const up = [0, 1, 0];
  const hit = raycast(mesh, madd(car.p, up, 3.2), [0, -1, 0], 9.5);
  if (!hit || dot(hit.n, up) < 0.25) return;      // a wall face is not a floor
  const floor = hit.p[1] + CAR.ride;
  if (car.p[1] > floor + 0.3) return;             // still flying over it
  // The ray starts above the car, so on a curve it can find the deck of the
  // road the car just fell beside: snapping to that lifted the car back up
  // through the tarmac. Only catch a car that is already at or under the
  // surface; anything deeper is a fall, and a fall respawns.
  if (floor > car.p[1] + 0.35) return;
  car.p = [car.p[0], floor, car.p[2]];
  const drop = dot(car.v, up);
  if (drop < 0) car.v = sub(car.v, mul(up, drop));
  car.u = hit.n;
  let f = sub(car.f, mul(car.u, dot(car.f, car.u)));
  if (vlen(f) < 0.05) f = cross(cross(car.u, [0, 0, 1]), car.u);
  car.f = norm(f);
  car.grounded = true;
  car.airTime = 0;
  car.launch = 0;
}

// The car's outline in its own plane: [right, forward]. Corners plus side
// midpoints, so the inside wall of a tight corner can't poke between corners.
const HITBOX = { low: 0.3, outline: [
  [1.17, 1.82], [-1.17, 1.82], [1.17, -1.98], [-1.17, -1.98],
  [1.17, 0.6], [-1.17, 0.6], [1.17, -0.7], [-1.17, -0.7],
  [0, 1.82], [0, -1.98]
] };

function collideWalls(car, walls) {
  car.impact = 0;
  if (!walls) return;
  const nearby = walls.grid.get(cellKey(car.p[0], car.p[1], car.p[2]));
  if (!nearby) return;

  for (let pass = 0; pass < 3; pass++) {
    const right = norm(cross(car.u, car.f));
    const base = madd(car.p, car.u, -HITBOX.low);   // wheel height, below every wall top
    let deepest = 0, push = null;

    for (const [sx, sz] of HITBOX.outline) {
      const p = madd(madd(base, right, sx), car.f, sz);
      // For each point, the shallowest way out wins (that's how you leave a wall end).
      let pointDepth = Infinity, pointNormal = null;
      for (const k of nearby) {
        const seg = walls.list[k];
        // A car whose centre sits behind this panel has gone over it; leave it alone.
        if (dot(sub(car.p, seg.a), seg.n) < -0.15) continue;
        const d = sub(p, seg.a);
        const s = dot(d, seg.t);
        if (s < -0.1 || s > seg.len + 0.1) continue;
        const h = dot(d, seg.up);
        if (h < -0.9 || h > seg.h + 0.25) continue;
        const depth = -dot(d, seg.n);
        if (depth > 0 && depth < 2.6 && depth < pointDepth) { pointDepth = depth; pointNormal = seg.n; }
      }
      if (pointNormal && pointDepth > deepest) { deepest = pointDepth; push = pointNormal; }
    }
    if (!push) break;

    // Push out within the driving plane so a wall never lifts or sinks the car.
    let n = sub(push, mul(car.u, dot(push, car.u)));
    if (vlen(n) < 0.1) break;
    n = norm(n);
    car.p = madd(car.p, n, deepest + 0.01);

    const into = dot(car.v, n);
    if (into < 0) {
      car.impact = Math.max(car.impact, -into);
      const tangential = sub(car.v, mul(n, into));
      const scrub = clamp(1 + into * 0.025, 0.55, 1);   // harder hits cost more speed
      car.v = madd(mul(tangential, scrub), n, -into * 0.22);
      // Turn the nose along the wall so a glancing hit slides instead of sticking.
      const fn = dot(car.f, n);
      if (fn < 0) car.f = norm(sub(car.f, mul(n, fn * clamp(-into * 0.04, 0, 0.6))));
    }
  }
}

// ── exports
export { CAR, HITBOX, collideWalls, makeCar, stepCar };
