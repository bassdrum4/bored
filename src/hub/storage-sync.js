// The player's game data on their Bored account: the saves, resumes, records
// and streaks that used to exist only in this browser. localStorage stays the
// copy the games read and write synchronously; this keeps a second copy on the
// account, so a new browser — or the arcade's next domain, which is a new
// origin with empty storage — picks up where the old one left off.
//
// One row per key. Deciding which copy wins needs no timestamps in the games:
// `bored.synced.storage` remembers a fingerprint and the server time of the
// copy this device last saw. A key whose fingerprint no longer matches is a key
// this device changed and has not sent yet, so it is never overwritten; a key
// this device left alone takes the other device's newer copy.
import { request, getSession, freshSession, hasIdentity } from './backend.js';
import { readStored, writeStored } from './store.js';
import { encodeSave, decodeSave } from './saves-bridge.js';
import { isSyncableKey, syncableSnapshot } from './player-storage.js';

const TABLE = '/rest/v1/player_storage';
const META_KEY = 'bored.synced.storage';
const MAX_TEXT = 8 * 1024 * 1024;   // one key's text, before compression
const PACK_OVER = 512;              // short values are stored exactly as written

// Bumped when the account changes, so a save that started for the previous
// player can never land on the next one's rows.
let generation = 0;
export function resetStorageSync() { generation++; }

// A cheap content fingerprint: equal values compare equal without keeping a
// second copy of a Trackmania ghost in localStorage.
export function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash.toString(16) + ':' + text.length;
}

// A ghost is most of what a Trackmania best weighs, and it compresses well. The
// `gz:`/`plain:` prefixes are the saves bridge's own, so the same decoder reads
// them; a short value is stored as it is and needs no prefix at all.
async function pack(value) {
  return value.length > PACK_OVER ? encodeSave(value) : value;
}

async function unpack(value) {
  if (!value.startsWith('gz:') && !value.startsWith('plain:')) return value;
  return decodeSave(value);
}

function readMeta() {
  const meta = readStored(META_KEY, {});
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
}

function localGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function localSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function stamp(iso, fallback) {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? at : fallback;
}

/**
 * Adopt what another device saved. Never overwrites a key this browser changed
 * since its last save, and never touches a key that is not the player's.
 * Returns whether anything in localStorage changed.
 */
export async function pullStorage() {
  const session = getSession();
  if (!session || !hasIdentity()) return false;
  const id = session.user.id;
  const mine = generation;
  if (!(await freshSession()) || generation !== mine || getSession()?.user?.id !== id) return false;

  // Only the keys and times first: a Trackmania best carries its ghost, and a
  // boot that is already up to date should not download a megabyte to find out.
  const rows = await request(TABLE + '?select=key,updated_at');
  if (!Array.isArray(rows) || generation !== mine || getSession()?.user?.id !== id) return false;

  const meta = readMeta();
  const wanted = [];
  for (const row of rows) {
    if (!row || !isSyncableKey(row.key) || typeof row.key !== 'string') continue;
    const local = localGet(row.key);
    const known = meta[row.key];
    const at = stamp(row.updated_at, 0);
    // Play that has not gone out yet belongs to this browser, whatever the
    // other device saved in the meantime.
    if (local !== null && (!known || known.h !== fingerprint(local))) continue;
    if (local !== null && !(at > (known?.at || 0))) continue;
    wanted.push({ key: row.key, at });
  }
  if (!wanted.length) { writeStored(META_KEY, meta); return false; }

  // One request for the values that are actually missing or newer here.
  const list = wanted.map(row => '"' + row.key.replace(/"/g, '') + '"').join(',');
  const values = await request(TABLE + '?select=key,value&key=in.(' + list + ')');
  if (!Array.isArray(values) || generation !== mine || getSession()?.user?.id !== id) return false;
  const byKey = new Map(values.filter(row => row && typeof row.key === 'string')
    .map(row => [row.key, row.value]));

  let changed = false;
  for (const row of wanted) {
    const packed = byKey.get(row.key);
    if (typeof packed !== 'string') continue;
    let value;
    try { value = await unpack(packed); } catch { continue; }
    if (typeof value !== 'string' || !value || value.length > MAX_TEXT) continue;
    if (generation !== mine) return false;
    const local = localGet(row.key);
    if (local === value) {
      meta[row.key] = { h: fingerprint(value), at: row.at };
      continue;
    }
    if (local !== null && !(row.at > (meta[row.key]?.at || 0))) continue;
    if (!localSet(row.key, value)) continue;
    meta[row.key] = { h: fingerprint(value), at: row.at };
    changed = true;
  }
  writeStored(META_KEY, meta);
  return changed;
}

/**
 * Send the keys this browser changed since the last save, and clear the ones it
 * has since removed (a finished run's resume, a deleted save). Returns whether
 * anything was sent.
 */
export async function pushStorage() {
  const session = getSession();
  if (!session || !hasIdentity()) return false;
  const id = session.user.id;
  const mine = generation;
  if (!(await freshSession()) || generation !== mine || getSession()?.user?.id !== id) return false;

  const local = syncableSnapshot();
  const meta = readMeta();
  const rows = [];
  for (const [key, value] of Object.entries(local)) {
    if (typeof value !== 'string' || !value || value.length > MAX_TEXT) continue;
    const h = fingerprint(value);
    if (meta[key]?.h === h) continue;
    rows.push({ key, value: await pack(value), h });
  }
  // Only keys this browser synced before can be cleared: a meta entry is proof
  // that a row exists, so a first visit never deletes anything.
  const gone = Object.keys(meta).filter(key => !(key in local));
  if (!rows.length && !gone.length) return false;

  let sent = false;
  if (rows.length) {
    const saved = await request(TABLE + '?on_conflict=user_id,key&select=key,updated_at', {
      method: 'POST',
      body: rows.map(row => ({ user_id: id, key: row.key, value: row.value })),
      prefer: 'resolution=merge-duplicates,return=representation'
    });
    if (generation !== mine || getSession()?.user?.id !== id) return false;
    const at = new Map((Array.isArray(saved) ? saved : [])
      .filter(row => row && typeof row.key === 'string')
      .map(row => [row.key, stamp(row.updated_at, 0)]));
    for (const row of rows) meta[row.key] = { h: row.h, at: at.get(row.key) || Date.now() };
    sent = true;
  }

  if (gone.length) {
    const list = gone.map(key => '"' + key.replace(/"/g, '') + '"').join(',');
    await request(TABLE + '?key=in.(' + list + ')', { method: 'DELETE' });
    if (generation !== mine || getSession()?.user?.id !== id) return false;
    for (const key of gone) delete meta[key];
    sent = true;
  }

  writeStored(META_KEY, meta);
  return sent;
}
