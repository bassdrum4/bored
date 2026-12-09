/* triangle soup builders.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { mul } from './00-core.js';

/* ── meshes ───────────────────────────────────────────────────────────────── */
const GROUND_Y = -26;

function meshNew() { return { pos: [], nrm: [], col: [], tris: [], grid: null, bounds: null }; }

function pushTri(mesh, a, b, c, n, color) {
  mesh.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  mesh.nrm.push(n[0], n[1], n[2], n[0], n[1], n[2], n[0], n[1], n[2]);
  mesh.col.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
  mesh.tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}
function pushQuad(mesh, a, b, c, d, n, color) {
  pushTri(mesh, a, b, c, n, color);
  pushTri(mesh, a, c, d, n, color);
}
const shade = (color, k) => [color[0] * k, color[1] * k, color[2] * k];

// Eight corners of a box in a world frame, and its six faces.
function pushBox(mesh, f, center, half, color, tint) {
  const at = (sx, sy, sz) => [
    center[0] + f.x[0] * half[0] * sx + f.y[0] * half[1] * sy + f.z[0] * half[2] * sz,
    center[1] + f.x[1] * half[0] * sx + f.y[1] * half[1] * sy + f.z[1] * half[2] * sz,
    center[2] + f.x[2] * half[0] * sx + f.y[2] * half[1] * sy + f.z[2] * half[2] * sz
  ];
  const c000 = at(-1, -1, -1), c100 = at(1, -1, -1), c010 = at(-1, 1, -1), c110 = at(1, 1, -1);
  const c001 = at(-1, -1, 1), c101 = at(1, -1, 1), c011 = at(-1, 1, 1), c111 = at(1, 1, 1);
  const darker = shade(color, 0.86);
  const light = shade(color, 1.06);
  pushQuad(mesh, c100, c110, c111, c101, f.x, light);
  pushQuad(mesh, c000, c001, c011, c010, mul(f.x, -1), color);
  pushQuad(mesh, c010, c011, c111, c110, f.y, light);
  pushQuad(mesh, c000, c100, c101, c001, mul(f.y, -1), darker);
  pushQuad(mesh, c001, c101, c111, c011, f.z, color);
  pushQuad(mesh, c000, c010, c110, c100, mul(f.z, -1), darker);
}

// ── exports
export { GROUND_Y, meshNew, pushBox, pushQuad, pushTri, shade };
