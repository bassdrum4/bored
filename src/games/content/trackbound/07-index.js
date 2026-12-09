/* spatial index and the surface ray.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { cross, dot, madd, mul, norm } from './00-core.js';

const CELL = 8;
const CELL_BITS = 32768, CELL_HALF = 16384;
const cellKey = (x, y, z) =>
  (Math.floor(x / CELL) + CELL_HALF) * CELL_BITS * CELL_BITS +
  (Math.floor(y / CELL) + CELL_HALF) * CELL_BITS +
  (Math.floor(z / CELL) + CELL_HALF);
function indexMesh(mesh) {
  const grid = new Map();
  const counts = [];
  const bounds = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  const t = mesh.tris;
  const tris = Math.floor(t.length / 9);
  // Each triangle's cell range is kept for the filling pass, so the bounds are
  // only worked out once.
  const ranges = new Int32Array(tris * 6);
  for (let tri = 0; tri < tris; tri++) {
    const i = tri * 9;
    const x0 = t[i], y0 = t[i + 1], z0 = t[i + 2];
    const x1 = t[i + 3], y1 = t[i + 4], z1 = t[i + 5];
    const x2 = t[i + 6], y2 = t[i + 7], z2 = t[i + 8];
    const loX = x0 < x1 ? (x0 < x2 ? x0 : x2) : (x1 < x2 ? x1 : x2);
    const hiX = x0 > x1 ? (x0 > x2 ? x0 : x2) : (x1 > x2 ? x1 : x2);
    const loY = y0 < y1 ? (y0 < y2 ? y0 : y2) : (y1 < y2 ? y1 : y2);
    const hiY = y0 > y1 ? (y0 > y2 ? y0 : y2) : (y1 > y2 ? y1 : y2);
    const loZ = z0 < z1 ? (z0 < z2 ? z0 : z2) : (z1 < z2 ? z1 : z2);
    const hiZ = z0 > z1 ? (z0 > z2 ? z0 : z2) : (z1 > z2 ? z1 : z2);
    if (loX < bounds.min[0]) bounds.min[0] = loX;
    if (loY < bounds.min[1]) bounds.min[1] = loY;
    if (loZ < bounds.min[2]) bounds.min[2] = loZ;
    if (hiX > bounds.max[0]) bounds.max[0] = hiX;
    if (hiY > bounds.max[1]) bounds.max[1] = hiY;
    if (hiZ > bounds.max[2]) bounds.max[2] = hiZ;
    const to = Math.floor(loZ / CELL), tz = Math.floor(hiZ / CELL);
    const ro = Math.floor(loY / CELL), ry = Math.floor(hiY / CELL);
    const fo = Math.floor(loX / CELL), fx = Math.floor(hiX / CELL);
    const r = tri * 6;
    ranges[r] = fo; ranges[r + 1] = fx;
    ranges[r + 2] = ro; ranges[r + 3] = ry;
    ranges[r + 4] = to; ranges[r + 5] = tz;
    for (let x = fo; x <= fx; x++) {
      const xk = (x + CELL_HALF) * CELL_BITS * CELL_BITS;
      for (let y = ro; y <= ry; y++) {
        const yk = xk + (y + CELL_HALF) * CELL_BITS;
        for (let z = to; z <= tz; z++) {
          const key = yk + z + CELL_HALF;
          let slot = grid.get(key);
          if (slot === undefined) { slot = counts.length; grid.set(key, slot); counts.push(0); }
          counts[slot]++;
        }
      }
    }
  }
  // One flat array per cell would hand the collector a million small arrays on
  // a long course, so the cells are filled once into two typed arrays instead:
  // cell `slot` owns cells from starts[slot] to starts[slot + 1].
  const starts = new Int32Array(counts.length + 1);
  for (let slot = 0; slot < counts.length; slot++) starts[slot + 1] = starts[slot] + counts[slot];
  const cells = new Int32Array(starts[counts.length]);
  const cursor = starts.slice(0, counts.length);
  for (let tri = 0; tri < tris; tri++) {
    const r = tri * 6;
    for (let x = ranges[r]; x <= ranges[r + 1]; x++) {
      const xk = (x + CELL_HALF) * CELL_BITS * CELL_BITS;
      for (let y = ranges[r + 2]; y <= ranges[r + 3]; y++) {
        const yk = xk + (y + CELL_HALF) * CELL_BITS;
        for (let z = ranges[r + 4]; z <= ranges[r + 5]; z++) {
          cells[cursor[grid.get(yk + z + CELL_HALF)]++] = tri;
        }
      }
    }
  }
  mesh.grid = grid;
  mesh.gridStarts = starts;
  mesh.gridCells = cells;
  mesh.bounds = bounds;
  return mesh;
}

// Wall panels in the same spatial hash, padded so a query at the car's
// centre finds every panel its hitbox could reach.
function indexWalls(list) {
  const grid = new Map();
  const reach = 3.5;
  list.forEach((seg, k) => {
    const b = madd(seg.a, seg.t, seg.len);
    const top = madd(seg.a, seg.up, seg.h);
    const lo = [0, 0, 0], hi = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.floor((Math.min(seg.a[i], b[i], top[i]) - reach) / CELL);
      hi[i] = Math.floor((Math.max(seg.a[i], b[i], top[i]) + reach) / CELL);
    }
    for (let x = lo[0]; x <= hi[0]; x++)
      for (let y = lo[1]; y <= hi[1]; y++)
        for (let z = lo[2]; z <= hi[2]; z++) {
          const key = (x + CELL_HALF) * CELL_BITS * CELL_BITS +
            (y + CELL_HALF) * CELL_BITS + z + CELL_HALF;
          let cell = grid.get(key);
          if (!cell) grid.set(key, cell = []);
          cell.push(k);
        }
  });
  return { list, grid };
}

// Möller–Trumbore, double sided: the inside of a loop is a valid surface.
function raycast(mesh, origin, dir, maxT) {
  if (!mesh || !mesh.grid) return null;
  let best = maxT, bestTri = -1;
  let last = NaN;
  for (let s = 0; s <= maxT + 0.0001; s += 1) {
    const key = cellKey(origin[0] + dir[0] * s, origin[1] + dir[1] * s, origin[2] + dir[2] * s);
    if (key === last) continue;
    last = key;
    const slot = mesh.grid.get(key);
    if (slot === undefined) continue;
    const t = mesh.tris, cells = mesh.gridCells, starts = mesh.gridStarts;
    for (let k = starts[slot]; k < starts[slot + 1]; k++) {
      const i = cells[k] * 9;
      const ax = t[i], ay = t[i + 1], az = t[i + 2];
      const e1x = t[i + 3] - ax, e1y = t[i + 4] - ay, e1z = t[i + 5] - az;
      const e2x = t[i + 6] - ax, e2y = t[i + 7] - ay, e2z = t[i + 8] - az;
      const px = dir[1] * e2z - dir[2] * e2y, py = dir[2] * e2x - dir[0] * e2z, pz = dir[0] * e2y - dir[1] * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-8 && det < 1e-8) continue;
      const inv = 1 / det;
      const tx = origin[0] - ax, ty = origin[1] - ay, tz = origin[2] - az;
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (dir[0] * qx + dir[1] * qy + dir[2] * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const dist = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (dist > 0.002 && dist < best) { best = dist; bestTri = cells[k]; }
    }
  }
  if (bestTri < 0) return null;
  const i = bestTri * 9, t = mesh.tris;
  const e1 = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]];
  const e2 = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]];
  let n = norm(cross(e1, e2));
  if (dot(n, dir) > 0) n = mul(n, -1);
  return { t: best, n, p: madd(origin, dir, best), tri: bestTri };
}

const boxOverlap = (a, b, slack) => {
  const s = slack || 0;
  return a.min[0] < b.max[0] - s && a.max[0] > b.min[0] + s &&
         a.min[1] < b.max[1] - s && a.max[1] > b.min[1] + s &&
         a.min[2] < b.max[2] - s && a.max[2] > b.min[2] + s;
};

// ── exports
export { cellKey, indexMesh, indexWalls, raycast };
