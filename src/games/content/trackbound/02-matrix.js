/* column major matrices for the renderer.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { FRAME0, cross, dot, norm, sub } from './00-core.js';

/* ── matrices (column major, as WebGL wants them) ────────────────────────── */
const m4 = () => new Float32Array(16);
function perspective(out, fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
  out[0] = f / aspect; out[1] = 0; out[2] = 0; out[3] = 0;
  out[4] = 0; out[5] = f; out[6] = 0; out[7] = 0;
  out[8] = 0; out[9] = 0; out[10] = (far + near) * nf; out[11] = -1;
  out[12] = 0; out[13] = 0; out[14] = 2 * far * near * nf; out[15] = 0;
  return out;
}
function lookAt(out, eye, target, up) {
  const z = norm(sub(eye, target));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0;
  out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0;
  out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
  out[12] = -dot(x, eye); out[13] = -dot(y, eye); out[14] = -dot(z, eye); out[15] = 1;
  return out;
}
// Model matrix from a world frame, optionally scaled.
function frameMatrix(out, f, scale) {
  const s = scale === undefined ? 1 : scale;
  out[0] = f.x[0] * s; out[1] = f.x[1] * s; out[2] = f.x[2] * s; out[3] = 0;
  out[4] = f.y[0] * s; out[5] = f.y[1] * s; out[6] = f.y[2] * s; out[7] = 0;
  out[8] = f.z[0] * s; out[9] = f.z[1] * s; out[10] = f.z[2] * s; out[11] = 0;
  out[12] = f.p[0]; out[13] = f.p[1]; out[14] = f.p[2]; out[15] = 1;
  return out;
}
const IDENTITY = frameMatrix(m4(), FRAME0, 1);

// ── exports
export { IDENTITY, frameMatrix, lookAt, m4, perspective };
