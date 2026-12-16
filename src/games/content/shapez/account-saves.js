import { savesBridge } from '../../../hub/saves-bridge.js';

const DB = 'bored.shapez.v1';
const STORE = 'files';
const MAX_TEXT = 16 * 1024 * 1024;
const AUTO = 'auto';
const isSave = key => typeof key === 'string' && key.startsWith('saves/') && key.length <= 256;

function toBase64(value) {
  const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
  if (!bytes.length || bytes.length > MAX_TEXT) throw new Error('Factory save is too large.');
  let raw = '';
  for (let n = 0; n < bytes.length; n += 32768) raw += String.fromCharCode(...bytes.subarray(n, n + 32768));
  return btoa(raw);
}

export function encodeFiles(entries) {
  if (entries.length > 1000) throw new Error('Too many factory files to sync.');
  let size = 0;
  const files = entries.filter(([key]) => isSave(key)).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => {
      size += key.length + Math.ceil(value.byteLength / 3) * 4;
      if (size > MAX_TEXT) throw new Error('Factory save is too large.');
      return [key, toBase64(value)];
    });
  const text = JSON.stringify({ v: 1, files });
  if (text.length > MAX_TEXT) throw new Error('Factory save is too large.');
  return text;
}

export function decodeFiles(text) {
  if (typeof text !== 'string' || text.length > MAX_TEXT) throw new Error('Invalid factory save.');
  const { v, files } = JSON.parse(text);
  if (v !== 1 || !Array.isArray(files) || files.length > 1000) throw new Error('Invalid factory save.');
  const keys = new Set();
  return files.map(row => {
    if (!Array.isArray(row) || row.length !== 2) throw new Error('Invalid factory save.');
    const [key, value] = row;
    if (!isSave(key) || keys.has(key) || typeof value !== 'string' || !value) throw new Error('Invalid factory save.');
    keys.add(key);
    return [key, Uint8Array.from(atob(value), c => c.charCodeAt(0))];
  });
}

const requestValue = request => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function database(name, nativeOpen) {
  const request = nativeOpen(name, 1);
  request.onupgradeneeded = () => request.result.createObjectStore(STORE);
  return requestValue(request);
}

async function readFiles(db) {
  const store = db.transaction(STORE).objectStore(STORE);
  const range = IDBKeyRange.bound('saves/', 'saves/\uffff');
  const [keys, values] = await Promise.all([requestValue(store.getAllKeys(range)), requestValue(store.getAll(range))]);
  return encodeFiles(keys.map((key, i) => [key, values[i]]));
}

async function restoreFiles(db, state) {
  const files = decodeFiles(state);
  const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || new Error('Factory restore stopped.'));
  });
  store.delete(IDBKeyRange.bound('saves/', 'saves/\uffff'));
  for (const [key, value] of files) store.put(value, key);
  return done;
}

function loadBundle() {
  // The upstream app registers its window-load bootstrap from a lazy chunk.
  // Account hydration can intentionally finish after the original load event.
  const listen = window.addEventListener;
  window.addEventListener = function (type, fn, options) {
    if (type === 'load' && document.readyState === 'complete' && typeof fn === 'function') {
      queueMicrotask(() => fn.call(window, new Event('load')));
      return;
    }
    return listen.call(this, type, fn, options);
  };
  const ready = window.__boredLaunchReady;
  window.__boredLaunchReady = () => { window.addEventListener = listen; ready?.(); };
  const script = document.createElement('script');
  script.src = './bundle.js';
  script.onerror = () => window.__boredLaunchFailed?.();
  document.head.append(script);
}

async function accountSaves(channel) {
  savesBridge(channel);
  const bridge = window.__boredSaves;
  const nativeOpen = indexedDB.open.bind(indexedDB);
  let stopped = false, inFlight = null, leaveTask = null, blocked = false, timer, last = null, expected = 0, db;
  const notice = text => {
    let note = document.getElementById('factory-sync-status');
    if (!note) {
      note = document.createElement('p');
      note.id = 'factory-sync-status';
      note.style.cssText = 'position:fixed;bottom:0;left:0;z-index:10000;background:#30383b;color:white;padding:6px;font:12px system-ui;max-width:90%;';
      document.body.append(note);
    }
    note.textContent = text;
  };
  bridge.on(event => {
    if (event.event !== 'account') return;
    stopped = true;
    clearInterval(timer);
    db?.close();
    // Keep the old game's database pinned until it closes; do not show it to
    // the new player or let an old in-flight save pick up a new identity.
    document.body.style.visibility = 'hidden';
    window.__boredLaunchFailed?.();
  });
  const timeout = (task, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Account save request timed out.')), ms);
    task.then(value => { clearTimeout(timer); resolve(value); }, error => { clearTimeout(timer); reject(error); });
  });
  const identity = await timeout(bridge.call('status'), 3000);
  if (stopped) return;
  if (!identity.signedIn) { loadBundle(); return; }
  if (!/^a[0-9a-f]{16}$/.test(identity.account)) throw new Error('Could not verify the Bored account.');
  const scoped = DB + '.' + identity.account;
  indexedDB.open = (name, version) => name === DB ? nativeOpen(scoped, version) : nativeOpen(name, version);
  db = await database(scoped, nativeOpen);
  if (stopped) { db.close(); return; }
  const fingerprint = async state => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(state));
    return toBase64(new Uint8Array(digest));
  };
  const marker = scoped + '.synced';
  const readMarker = () => { try { return localStorage.getItem(marker); } catch { return null; } };
  const setMarker = value => { try { localStorage.setItem(marker, value); } catch {} };
  async function hydrate() {
    const listed = await timeout(bridge.call('list'), 5000);
    if (stopped) return;
    const row = listed.saves.find(save => save.slot === AUTO);
    if (!row) return;
    const remote = await timeout(bridge.call('get', { slot: AUTO }), 5000);
    if (stopped) return;
    const local = await readFiles(db);
    const hash = await fingerprint(local);
    if (stopped) return;
    expected = remote.version;
    if (local !== remote.state && decodeFiles(local).length && readMarker() !== hash) {
      blocked = true;
      notice('Shapez has both local and account changes. Your local factory is safe; sync paused.');
      return;
    }
    if (local !== remote.state) await restoreFiles(db, remote.state);
    last = await fingerprint(remote.state);
    setMarker(last);
  }
  async function offerLegacyImport() {
    if (stopped || blocked || expected || decodeFiles(await readFiles(db)).length) return;
    let legacy;
    try {
      legacy = await database(DB, nativeOpen);
      const state = await readFiles(legacy);
      if (stopped || !decodeFiles(state).length) return;
      const use = await new Promise(resolve => {
        const panel = document.createElement('section');
        panel.style.cssText = 'position:fixed;z-index:10000;background:#30383b;color:white;left:50%;top:50%;transform:translate(-50%,-50%);padding:16px;width:min(360px,80%);font:15px system-ui;';
        const text = document.createElement('p');
        text.textContent = 'This browser already has a Shapez factory that isn’t linked to an account. Copy it only if it’s yours. The original stays on this browser.';
        panel.append(text);
        for (const [label, take] of [['Copy to my account', true], ['Start without copying', false]]) {
          const button = document.createElement('button');
          button.style.cssText = 'pointer-events:auto;margin:8px 4px 0 0;padding:7px;background:white;color:#20272a;border:0;cursor:pointer;';
          button.textContent = label;
          button.onclick = () => { panel.remove(); resolve(take); };
          panel.append(button);
        }
        document.body.append(panel);
        panel.querySelector('button').focus();
      });
      if (use && !stopped && !decodeFiles(await readFiles(db)).length) await restoreFiles(db, state);
    } finally { legacy?.close(); }
  }
  let hydrated = false;
  try { await hydrate(); hydrated = true; } catch { notice('Account restore unavailable. Playing your local copy; sync is paused. Reopen to try again.'); }
  if (stopped) return;
  if (!blocked && hydrated) {
    try { await offerLegacyImport(); } catch { notice('Could not copy the browser-only factory. Its original is unchanged.'); }
  }
  if (stopped) return;
  if (!blocked && hydrated) {
    function flush(leaving = false) {
      if (stopped || blocked) return;
      if (inFlight) return inFlight;
      async function write() {
        try {
          const state = await readFiles(db), hash = await fingerprint(state);
          if (stopped || last === hash) return;
          if (!expected && !decodeFiles(state).length) return;
          const row = await timeout(bridge.call('put', { slot: AUTO, expected, state, leaving, header: { v: 1, at: Date.now() } }), 12000);
          if (stopped) return;
          expected = row.version;
          last = hash;
          setMarker(hash);
          document.getElementById('factory-sync-status')?.remove();
        } catch (error) {
          if (!error.retry) blocked = true;
          notice(error.conflict ? 'Shapez changed on another browser. Your local factory is safe; sync paused.' : 'Factory saved in this browser. Account sync did not finish.');
        }
      }
      const pending = write().finally(() => { if (inFlight === pending) inFlight = null; });
      inFlight = pending;
      return pending;
    }
    timer = setInterval(flush, 4000);
    bridge.onLeave(() => {
      if (leaveTask) return leaveTask;
      clearInterval(timer);
      // The active write may contain an earlier snapshot. Always read once
      // more after it settles, then check the updated version before writing.
      leaveTask = Promise.resolve(inFlight).then(() => flush(true));
      return leaveTask;
    });
  }
  loadBundle();
}

if (typeof window !== 'undefined') {
  const channel = new URLSearchParams(location.search).get('boredSaveChannel');
  if (parent !== window && /^[0-9a-f-]{36}$/.test(channel || '')) {
    accountSaves(channel).catch(() => window.__boredLaunchFailed?.());
  } else loadBundle();
}
