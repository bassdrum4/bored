// Hidden admin previews run in a sandboxed frame on an opaque origin, so
// localStorage throws inside them. The hub keeps the preview's own keys
// instead: it injects the saved values before the game script runs, and takes
// writes for that game's `bored.<slug>.` keys over postMessage. Nothing else
// in the hub's storage can be read or written through this path.
export const PREVIEW_VALUE_LIMIT = 4096;
const KEY_LIMIT = 80;

export function previewStoragePrefix(slug) {
  return typeof slug === 'string' && slug ? 'bored.' + slug + '.' : null;
}

export function previewStorageKey(slug, key) {
  const prefix = previewStoragePrefix(slug);
  return prefix && typeof key === 'string' && key.length <= KEY_LIMIT && key.startsWith(prefix) ? key : null;
}

export function previewStorageValue(value) {
  return typeof value === 'string' && value.length <= PREVIEW_VALUE_LIMIT ? value : null;
}

// Every saved value for one preview, as plain strings. A storage that throws
// (private mode, file://) just starts the preview fresh.
export function readPreviewStorage(slug, storage) {
  const found = {};
  if (!previewStoragePrefix(slug)) return found;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!previewStorageKey(slug, key)) continue;
      const value = previewStorageValue(storage.getItem(key));
      if (value !== null) found[key] = value;
    }
  } catch {}
  return found;
}

// The script injected into the preview document, ahead of the game's own
// script, carrying its saved values. `</script>` in a value cannot end it.
export function previewStorageHead(slug, storage) {
  let saved = {};
  try { saved = readPreviewStorage(slug, storage === undefined ? localStorage : storage); } catch {}
  return '<script>window.__boredPreviewAuthorized=true;window.__boredPreviewStorage=' +
    JSON.stringify(saved).replace(/</g, '\\u003c') + ';</' + 'script>';
}
