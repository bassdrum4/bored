/* vector maths, frames and the DOM lookup.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

"use strict";
/* Trackmania — a three dimensional time trial on modular blocks.
   Everything is in this document: geometry, a small WebGL renderer, a car that
   follows whatever surface it finds (including the inside of a loop), medals
   and ghosts. The hub talks to it through __boredSnapshot. */

const $ = id => document.getElementById(id);
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (rate, dt) => 1 - Math.exp(-rate * dt);

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vlen = a => Math.hypot(a[0], a[1], a[2]);
const norm = a => { const l = vlen(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mixv = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
// Rotate v around a unit axis k (Rodrigues).
function rot(v, k, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return add(add(mul(v, c), mul(cross(k, v), s)), mul(k, dot(k, v) * (1 - c)));
}
// Right handed frame from a forward and a rough up. x = right, y = up, z = forward.
function frame(p, forward, up) {
  const z = norm(forward);
  let y = norm(up);
  const x = norm(cross(y, z));
  y = norm(cross(z, x));
  return { p, x, y, z };
}
const FRAME0 = { p: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
// Compose a local frame inside a parent frame: local coordinates -> world.
function compose(parent, local) {
  const local3 = v => add(add(mul(parent.x, v[0]), mul(parent.y, v[1])), mul(parent.z, v[2]));
  return {
    p: add(parent.p, local3(local.p)),
    x: local3(local.x),
    y: local3(local.y),
    z: local3(local.z)
  };
}
const toLocal = (parent, worldPoint) => {
  const d = sub(worldPoint, parent.p);
  return [dot(d, parent.x), dot(d, parent.y), dot(d, parent.z)];
};

// ── exports
export { $, FRAME0, TAU, add, clamp, compose, cross, dot, frame, lerp, madd, mixv, mul, norm, rot, smooth, sub, toLocal, vlen };
