/* camera and the draw pass.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
let wheelSpin = 0;
import { WEATHER, weatherKey, $ } from './00-core.js';
import { add, cross, dot, madd, mixv, mul, norm, smooth, sub, vlen } from './00-core.js';
import { IDENTITY, frameMatrix, lookAt, m4, perspective } from './02-matrix.js';
import { PALETTE, R, drawMesh, gl, resizeRenderer } from './03-renderer.js';
import { CAR } from './12-car.js';
import { car, ghostAt, race, world } from './14-race.js';
import { mode } from './16-ui.js';

/* ── camera ───────────────────────────────────────────────────────────────── */
const camera = { p: [0, 16, -30], target: [0, 2, 0], up: [0, 1, 0], fov: 1.0, init: false };
const camRight = () => norm(cross(camera.up, norm(sub(camera.target, camera.p))));

function updateCamera(dt) {
  if (!world || !car) return;
  if (mode === 'race') {
    const speed = vlen(car.v);
    const back = 8.4 + speed * 0.045;
    const want = add(sub(car.p, mul(car.f, back)), mul(car.u, 3.1));
    if (!camera.init) { camera.p = want; camera.up = car.u.slice(); camera.init = true; }
    camera.p = mixv(camera.p, want, smooth(9, dt));
    camera.up = norm(mixv(camera.up, car.u, smooth(6.5, dt)));
    camera.target = add(add(car.p, mul(car.f, 6.2)), mul(car.u, 1.1));
    camera.fov = 0.94 + Math.min(0.26, speed * 0.0040);
    return;
  }
  const anchor = world.spawn.p;
  const angle = (performance.now() || 0) * 0.00016;
  camera.p = [anchor[0] + Math.cos(angle) * 36, anchor[1] + 15, anchor[2] + Math.sin(angle) * 36];
  camera.target = add(anchor, [0, 2, 0]);
  camera.up = [0, 1, 0];
  camera.fov = 0.92;
}

/* ── drawing ──────────────────────────────────────────────────────────────── */
const carMatrix = m4(), wheelMatrix = m4(), shadowMatrix = m4();

function drawSky(aspect) {
  const u = R.uniforms.sky;
  gl.useProgram(R.sky);
  gl.disable(gl.DEPTH_TEST);
  gl.depthMask(false);
  gl.bindBuffer(gl.ARRAY_BUFFER, R.bufs.sky);
  gl.enableVertexAttribArray(R.skyLocation);
  gl.vertexAttribPointer(R.skyLocation, 2, gl.FLOAT, false, 0, 0);
  const f = norm(sub(camera.target, camera.p));
  const r = norm(cross(camera.up, f));
  const u2 = cross(f, r);
  const ty = Math.tan(camera.fov / 2);
  gl.uniform3fv(u.top, PALETTE.skyTop);
  gl.uniform3fv(u.horizon, PALETTE.skyHorizon);
  gl.uniform3fv(u.low, PALETTE.skyLow);
  gl.uniform3fv(u.sun, PALETTE.sun);
  gl.uniform3fv(u.sunColor, PALETTE.sunColor);
  gl.uniform3fv(u.camF, f);
  gl.uniform3fv(u.camU, u2);
  gl.uniform3fv(u.camR, r);
  gl.uniform2f(u.tan, ty * aspect, ty);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.enable(gl.DEPTH_TEST);
  gl.depthMask(true);
}

function drawCarAndGhost() {
  if (!car) return;
  const right = norm(cross(car.u, car.f));
  frameMatrix(carMatrix, { p: car.p, x: right, y: car.u, z: car.f }, 1);
  drawMesh(R.bufs.car, carMatrix, { shine: 0.45 });
  for (const wheel of CAR.wheels) {
    const center = add(add(car.p, mul(car.f, wheel[1])), mul(right, wheel[0]));
    const y = add(mul(car.u, Math.cos(wheelSpin)), mul(car.f, Math.sin(wheelSpin)));
    const z = add(mul(car.f, Math.cos(wheelSpin)), mul(car.u, -Math.sin(wheelSpin)));
    frameMatrix(wheelMatrix, { p: madd(center, car.u, -0.22), x: right, y, z }, 1);
    drawMesh(R.bufs.wheel, wheelMatrix, { shine: 0.25 });
  }
  if (mode === 'race' && race.ghostOn && race.ghost && race.state === 'running') {
    const sample = ghostAt(race.t);
    if (sample) {
      frameMatrix(carMatrix, { p: sample.p, x: norm(cross(sample.u, sample.f)), y: sample.u, z: sample.f }, 1);
      drawMesh(R.bufs.car, carMatrix, { alpha: 0.32, tint: [0.62, 0.8, 0.92], shine: 0.2 });
    }
  }
  // The day's fastest run, when it is faster than the one being driven.
  if (mode === 'race' && race.ghostOn && race.rival && race.rival.ghost && race.state === 'running') {
    const sample = ghostAt(race.t, race.rival.ghost);
    if (sample) {
      frameMatrix(carMatrix, { p: sample.p, x: norm(cross(sample.u, sample.f)), y: sample.u, z: sample.f }, 1);
      drawMesh(R.bufs.car, carMatrix, { alpha: 0.3, tint: [0.58, 0.73, 0.62], shine: 0.15 });
    }
  }
  if (car.grounded && car.contact) {
    const frame2 = { p: madd(car.contact.p, car.u, 0.03), x: right, y: car.u, z: car.f };
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(-3, -3);
    // A wide faint pool under a tight dark core: this reads as contact with the
    // road instead of a smudge under the car.
    frameMatrix(shadowMatrix, frame2, 1.7);
    drawMesh(R.bufs.shadow, shadowMatrix, { alpha: 0.10, tint: [0.20, 0.18, 0.15], shine: 0 });
    frameMatrix(shadowMatrix, frame2, 1.25);
    drawMesh(R.bufs.shadow, shadowMatrix, { alpha: 0.32, tint: [0.13, 0.12, 0.10], shine: 0 });
    gl.disable(gl.POLYGON_OFFSET_FILL);
  }
}

function drawScene(dt) {
  if (!gl || !R.ready) return;
  resizeRenderer();
  if (car) wheelSpin += dot(car.v, car.f) * dt / 0.4;
  const aspect = R.width / R.height;
  perspective(R.proj, camera.fov, aspect, 0.16, 1500);
  lookAt(R.view, camera.p, camera.target, camera.up);
  R.eye = camera.p;
  gl.clearColor(PALETTE.fog[0], PALETTE.fog[1], PALETTE.fog[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  drawSky(aspect);

  gl.useProgram(R.world);
  const u = R.uniforms.world;
  gl.uniformMatrix4fv(u.proj, false, R.proj);
  gl.uniformMatrix4fv(u.view, false, R.view);
  gl.uniform3fv(u.sun, PALETTE.sun);
  gl.uniform3fv(u.sunColor, PALETTE.sunColor);
  gl.uniform3fv(u.sky, PALETTE.skyTop);
  gl.uniform3fv(u.ground, PALETTE.ground);
  gl.uniform3fv(u.fogColor, PALETTE.fog);
  gl.uniform3fv(u.eye, camera.p);
  const weather = weatherKey(world && world.weather);
  const conditions = WEATHER[weather];
  const fx = mode === 'race' ? race.weather : null;
  const flash = fx && fx.flash ? fx.flash : 0;
  // A flash is a lantern, never a blackout: it opens the fog for a heartbeat and
  // lifts the light on the road, then hands the road back to the weather.
  const haze = fx && fx.haze ? fx.haze : 0;
  gl.uniform1f(u.fog, (conditions.fog + haze * 0.06) * (1 - flash * 0.62));
  const overlay = $('weatherFX');
  if (overlay) {
    const active = mode === 'race' ? weather : 'clear';
    if (overlay.dataset.weather !== active) overlay.dataset.weather = active;
    overlay.dataset.mist = fx && fx.mist ? '1' : '0';
    overlay.dataset.flash = flash > 0 ? '1' : '0';
    overlay.dataset.danger = fx && fx.danger ? '1' : '0';
    overlay.dataset.splat = fx && fx.splat > 0.75 ? '1' : '0';
  }
  const base = world && world.weather === 'snow' ? [1.12, 1.18, 1.26]
    : world && ['rain', 'storm', 'hail'].includes(world.weather) ? [.76, .84, .94] : [1, 1, 1];
  const lift = 1 + flash * 0.8;
  const tint = [base[0] * lift, base[1] * lift, base[2] * lift];
  drawMesh(R.bufs.ground, IDENTITY, { shine: 0, tint: [lift, lift, lift] });
  drawMesh(R.bufs.static, IDENTITY, { shine: conditions.shine, tint });
  drawMesh(R.bufs.scenery, IDENTITY, { shine: 0 });
  drawMesh(R.bufs.rings, IDENTITY, { shine: 0.5 });
  drawCarAndGhost();
}

// ── exports
export { camera, drawScene, updateCamera, wheelSpin };
