/* A small GLB reader.
   Trackbound has no 3D library, and its meshes are untextured triangle soups
   with a colour per vertex, so all it needs from a Blender export is the
   POSITION, NORMAL and COLOR_0 of each triangle. This reads those straight out
   of the file and ignores materials, textures, skins and animation. */

const GLB_MAGIC = 0x46546C67;
const JSON_CHUNK = 0x4E4F534A;
const BIN_CHUNK = 0x004E4942;

const COMPONENTS = {
  5120: { size: 1, read: (view, at) => view.getInt8(at) },
  5121: { size: 1, read: (view, at) => view.getUint8(at) },
  5122: { size: 2, read: (view, at) => view.getInt16(at, true) },
  5123: { size: 2, read: (view, at) => view.getUint16(at, true) },
  5125: { size: 4, read: (view, at) => view.getUint32(at, true) },
  5126: { size: 4, read: (view, at) => view.getFloat32(at, true) }
};
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(gltf, bin, index) {
  const accessor = gltf.accessors[index];
  const type = COMPONENTS[accessor.componentType];
  const width = WIDTH[accessor.type];
  if (!type || !width) return null;
  const view = gltf.bufferViews[accessor.bufferView];
  const elementSize = type.size * width;
  const stride = view.byteStride || elementSize;
  const base = (view.byteOffset || 0) + (accessor.byteOffset || 0);
  const data = new DataView(bin);
  const out = new Float32Array(accessor.count * width);
  for (let i = 0; i < accessor.count; i++) {
    const start = base + i * stride;
    for (let c = 0; c < width; c++) {
      let value = type.read(data, start + c * type.size);
      if (accessor.normalized) {
        value /= accessor.componentType === 5121 ? 255 : accessor.componentType === 5123 ? 65535 : 1;
      }
      out[i * width + c] = value;
    }
  }
  return out;
}

// The node that holds the mesh may carry a transform (the exporter's axis
// conversion is usually baked into the vertices, but not always).
function nodeTransform(gltf) {
  const holder = (gltf.nodes || []).find(node => node.mesh !== undefined);
  if (!holder) return null;
  const m = holder.matrix;
  const translate = holder.translation || [0, 0, 0];
  const scale = holder.scale || [1, 1, 1];
  const [qx, qy, qz, qw] = holder.rotation || [0, 0, 0, 1];
  const origin = m ? [m[12], m[13], m[14]] : translate;
  const rotate = (x, y, z) => {
    if (m) {
      return [
        m[0] * x + m[4] * y + m[8] * z,
        m[1] * x + m[5] * y + m[9] * z,
        m[2] * x + m[6] * y + m[10] * z
      ];
    }
    // q * v * q^-1, the usual quaternion rotation
    const ix = qw * x + qy * z - qz * y;
    const iy = qw * y + qz * x - qx * z;
    const iz = qw * z + qx * y - qy * x;
    const iw = -qx * x - qy * y - qz * z;
    return [
      ix * qw + iw * -qx + iy * -qz - iz * -qy,
      iy * qw + iw * -qy + iz * -qx - ix * -qz,
      iz * qw + iw * -qz + ix * -qy - iy * -qx
    ];
  };
  return (positions, normals) => {
    for (let v = 0; v < positions.length; v += 3) {
      const r = rotate(positions[v] * scale[0], positions[v + 1] * scale[1], positions[v + 2] * scale[2]);
      positions[v] = r[0] + origin[0];
      positions[v + 1] = r[1] + origin[1];
      positions[v + 2] = r[2] + origin[2];
    }
    if (!normals) return;
    for (let v = 0; v < normals.length; v += 3) {
      const r = rotate(normals[v], normals[v + 1], normals[v + 2]);
      const length = Math.hypot(r[0], r[1], r[2]) || 1;
      normals[v] = r[0] / length;
      normals[v + 1] = r[1] / length;
      normals[v + 2] = r[2] / length;
    }
  };
}

export function readGlb(buffer) {
  const bytes = new Uint8Array(buffer);
  const header = new DataView(buffer);
  if (header.getUint32(0, true) !== GLB_MAGIC) throw new Error('not a GLB');
  const total = header.getUint32(8, true);
  let gltf = null, bin = null, at = 12;
  while (at < total) {
    const length = header.getUint32(at, true);
    const kind = header.getUint32(at + 4, true);
    const start = at + 8;
    if (kind === JSON_CHUNK) gltf = JSON.parse(new TextDecoder().decode(bytes.subarray(start, start + length)));
    else if (kind === BIN_CHUNK) bin = buffer.slice(start, start + length);
    at = start + length;
  }
  if (!gltf || !bin) throw new Error('GLB without geometry');

  const pos = [], nrm = [], col = [];
  const transform = nodeTransform(gltf);
  for (const mesh of gltf.meshes || []) {
    for (const primitive of mesh.primitives || []) {
      const attributes = primitive.attributes || {};
      if (attributes.POSITION === undefined) continue;
      const position = readAccessor(gltf, bin, attributes.POSITION);
      const normal = attributes.NORMAL !== undefined ? readAccessor(gltf, bin, attributes.NORMAL) : null;
      const colour = attributes.COLOR_0 !== undefined ? readAccessor(gltf, bin, attributes.COLOR_0) : null;
      if (transform) transform(position, normal);
      const index = primitive.indices !== undefined ? readAccessor(gltf, bin, primitive.indices) : null;
      const count = index ? index.length : position.length / 3;
      for (let i = 0; i < count; i++) {
        const v = index ? index[i] : i;
        pos.push(position[v * 3], position[v * 3 + 1], position[v * 3 + 2]);
        if (normal) nrm.push(normal[v * 3], normal[v * 3 + 1], normal[v * 3 + 2]);
        else nrm.push(0, 1, 0);
        if (colour) {
          const c = v * (colour.length / (position.length / 3));
          col.push(colour[c], colour[c + 1], colour[c + 2]);
        } else {
          col.push(0.7, 0.7, 0.7);
        }
      }
    }
  }
  return { pos, nrm, col };
}
