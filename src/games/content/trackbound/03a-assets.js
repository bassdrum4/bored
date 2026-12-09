/* Blender assets, fetched only when a race has started.
   The GLB files in ../trackbound-assets are built by tools/trackbound_assets.py.
   Every one of them is optional: if the folder is missing or the fetch fails,
   the game keeps drawing the geometry it builds in code. */

import { readGlb } from './00-glb.js';

// The document runs on its own at .../games/content/trackbound.html and is
// injected into the hub at the site root, so the folder is worked out from the
// page rather than from this module's URL.
export function assetFolder() {
  const direct = location.pathname.endsWith('/trackbound.html');
  return new URL(direct ? './trackbound-assets/' : './games/content/trackbound-assets/', document.baseURI);
}

const cache = new Map();

export function loadAsset(name) {
  if (typeof fetch !== 'function') return Promise.resolve(null);
  if (!cache.has(name)) {
    const url = new URL(name, assetFolder()).href;
    cache.set(name, fetch(url)
      .then(response => {
        if (!response.ok) throw new Error('asset ' + name + ' unavailable');
        return response.arrayBuffer();
      })
      .then(readGlb)
      .catch(() => null));
  }
  return cache.get(name);
}

// Car and wheels in one go: the body is what the chase camera looks at, so it
// arrives as a unit with its wheels.
export function loadCarModel() {
  return Promise.all([loadAsset('car.glb'), loadAsset('wheel.glb')]).then(([body, wheel]) => {
    if (!body) return null;
    return { body, wheel };
  });
}
