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
import { readStored, writeStored, readRaw, writeRaw } from './store.js';
import { encodeSave, decodeSave } from './saves-bridge.js';
import { isSyncableKey, syncableSnapshot, cloudStorageKey, localStorageKey, activePlayerScope } from './player-storage.js';

const TABLE = '/rest/v1/player_storage';
const META_KEY = 'bored.synced.storage';
const KINGDOM = 'bored.bo-kingdom.save.v1';
const boxheadRecord = key => key === 'bored.boxhead-bash.best' || key === 'bored.boxhead-bash.level';
const wordlinkerRecord = key => /^bored\.wordlinker\.best\.(?:easy|medium|hard)$/.test(key);
const spriteMonkeyRecord = key => boxheadRecord(key) || wordlinkerRecord(key);
const validRecord = value => Number.isSafeInteger(value) && value >= 0;

// A quick first run on another browser must not reduce an existing best.
// WordLinker's longest chain and highest score can come from different runs.
function mergeSpriteMonkeyRecord(key, local, remote) {
  try {
    if (boxheadRecord(key)) {
      const a = Number(local), b = Number(remote);
      return validRecord(a) && validRecord(b) ? String(Math.max(a, b)) : null;
    }
    const a = JSON.parse(local), b = JSON.parse(remote);
    if (![a?.s, a?.c, b?.s, b?.c].every(validRecord)) return null;
    return JSON.stringify({ s: Math.max(a.s, b.s), c: Math.max(a.c, b.c) });
  } catch { return null; }
}


// Kingdom writes sparse settings on a fresh browser. Rebase those edits onto
// the campaign once it arrives, without treating a preference as a fresh run.
// Other game formats (or two independently played campaigns) have no safe
// generic merge: keep both copies rather than replace an unseen save.
function rebaseKingdomSettings(local, remote) {
  try {
    const changes = JSON.parse(local), campaign = JSON.parse(remote);
    if (!changes || !campaign || Array.isArray(changes) || Array.isArray(campaign) ||
        typeof changes !== 'object' || typeof campaign !== 'object' ||
        Object.keys(changes).some(key => !['difficulty', 'hero', 'muted'].includes(key))) return null;
    return JSON.stringify({ ...campaign, ...changes });
  } catch { return null; }
}
const storageLimit = key => cloudStorageKey(key).startsWith('bored.duck-life.flash.') ? 512 * 1024 : MAX_TEXT;
const MAX_TEXT = 8 * 1024 * 1024;   // one key's text, before compression
const PACK_OVER = 512;              // short values are stored exactly as written

// Bumped when the account changes, so a save that started for the previous
// player can never land on the next one's rows.
let generation = 0;
export function resetStorageSync() { generation++; }
const stillOwner = (id, mine) => generation === mine && getSession()?.user?.id === id &&
  activePlayerScope() === 'user:' + id;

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

// Tell the hub whether the next storage batch has small progress, a large save,
// or both. Large saves can wait for a longer batch without delaying progress.
export function pendingStorageSummary() {
  const local = syncableSnapshot();
  const meta = readMeta();
  let small = false, large = false;
  for (const [key, value] of Object.entries(local)) {
    if (typeof value !== 'string' || !value || value.length > storageLimit(key)) continue;
    if (meta[key]?.h === fingerprint(value)) continue;
    if (value.length > 64 * 1024) large = true; else small = true;
    if (small) break;
  }
  if (!small && Object.keys(meta).some(key => isSyncableKey(key) && !(key in local))) small = true;
  return { small, large };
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
  if (!stillOwner(id, mine) || !(await freshSession()) || !stillOwner(id, mine)) return false;

  // Only the keys and times first: a Trackmania best carries its ghost, and a
  // boot that is already up to date should not download a megabyte to find out.
  const rows = await request(TABLE + '?select=key,updated_at');
  if (!Array.isArray(rows) || !stillOwner(id, mine)) return false;

  const meta = readMeta();
  const wanted = [];
  for (const row of rows) {
    const key = localStorageKey(row?.key);
    if (!key) continue;
    const local = readRaw(key);
    const known = meta[key];
    const at = stamp(row.updated_at, 0);
    // Play that has not gone out yet belongs to this browser. A first-time
    // collision still needs its value to check whether both copies agree.
    if (local !== null && known && known.h !== fingerprint(local) && !spriteMonkeyRecord(key)) continue;
    if (local !== null && !(at > (known?.at || 0))) continue;
    wanted.push({ key, remote: row.key, at, local });
  }
  if (!wanted.length) return false;

  // One request for the values that are actually missing or newer here.
  const list = wanted.map(row => '"' + row.remote.replace(/"/g, '') + '"').join(',');
  const values = await request(TABLE + '?select=key,value&key=in.(' + list + ')');
  if (!Array.isArray(values) || !stillOwner(id, mine)) return false;
  const byKey = new Map(values.filter(row => row && typeof row.key === 'string')
    .map(row => [row.key, row.value]));

  let changed = false;
  const adopted = {};
  for (const row of wanted) {
    const packed = byKey.get(row.remote);
    if (typeof packed !== 'string') continue;
    let value;
    try { value = await unpack(packed); } catch { continue; }
    if (typeof value !== 'string' || !value || value.length > storageLimit(row.key)) continue;
    if (!stillOwner(id, mine)) return false;
    const local = readRaw(row.key);
    if (local === value) {
      adopted[row.key] = { h: fingerprint(value), at: row.at };
      continue;
    }
    if (local !== null && spriteMonkeyRecord(row.key)) {
      const merged = mergeSpriteMonkeyRecord(row.key, local, value);
      if (merged === null || (local !== merged && !writeRaw(row.key, merged))) continue;
      // Remember what the server has, not the merged value. A device with
      // a better record still needs to send the difference back.
      adopted[row.key] = { h: fingerprint(value), at: row.at };
      changed = changed || local !== merged || value !== merged;
      continue;
    }
    const unseen = local !== null && !readMeta()[row.key];
    const restored = unseen
      ? row.key === KINGDOM ? rebaseKingdomSettings(local, value) : null
      : local === row.local ? value : null;
    if (restored === null || !writeRaw(row.key, restored)) continue;
    adopted[row.key] = { h: fingerprint(value), at: row.at };
    changed = true;
  }
  if (Object.keys(adopted).length) writeStored(META_KEY, { ...readMeta(), ...adopted });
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
  if (!stillOwner(id, mine) || !(await freshSession()) || !stillOwner(id, mine)) return false;

  const local = syncableSnapshot();
  const meta = readMeta();
  const rows = [];
  for (const [key, value] of Object.entries(local)) {
    if (typeof value !== 'string' || !value || value.length > storageLimit(key)) continue;
    const h = fingerprint(value);
    if (meta[key]?.h === h) continue;
    rows.push({ key, value: await pack(value), h, known: !!meta[key] });
  }
  // Only keys this browser synced before can be cleared: a meta entry is proof
  // that a row exists, so a first visit never deletes anything.
  const gone = Object.keys(meta).filter(key => isSyncableKey(key) && !(key in local));
  if (!rows.length && !gone.length) return false;

  let sent = false;
  // First writes must be inserts, not upserts. An offline or slow first launch
  // cannot know what already exists. The unique key protects the account at
  // write time without a separate, racy check for an existing row.
  for (const known of [true, false]) {
    const batch = rows.filter(row => row.known === known);
    if (!batch.length) continue;
    if (!stillOwner(id, mine)) return false;
    const saved = await request(TABLE + '?on_conflict=user_id,key&select=key,updated_at', {
      method: 'POST',
      body: batch.map(row => ({ user_id: id, key: cloudStorageKey(row.key), value: row.value })),
      prefer: 'resolution=' + (known ? 'merge-duplicates' : 'ignore-duplicates') + ',return=representation'
    });
    if (!stillOwner(id, mine)) return false;
    const at = new Map((Array.isArray(saved) ? saved : [])
      .filter(row => row && typeof row.key === 'string')
      .map(row => [row.key, stamp(row.updated_at, 0)]));
    const confirmed = {};
    const unconfirmed = [];
    for (const row of batch) {
      const savedAt = at.get(cloudStorageKey(row.key));
      if (!savedAt) { if (!known) unconfirmed.push(row); continue; }
      confirmed[row.key] = { h: row.h, at: savedAt };
      sent = true;
    }
    if (unconfirmed.length) {
      // An ignore-duplicates insert returns nothing when the account already
      // holds the key, even if the value is identical. Check those rows once:
      // an identical copy is already saved, so record it and stop sending it
      // again; a different copy stays unconfirmed for the next pull to merge.
      const list = unconfirmed.map(row => '"' + cloudStorageKey(row.key).replace(/"/g, '') + '"').join(',');
      const existing = await request(TABLE + '?select=key,value,updated_at&key=in.(' + list + ')');
      if (!stillOwner(id, mine)) return false;
      const held = new Map((Array.isArray(existing) ? existing : [])
        .filter(row => row && typeof row.key === 'string')
        .map(row => [row.key, row]));
      for (const row of unconfirmed) {
        const remote = held.get(cloudStorageKey(row.key));
        if (!remote || typeof remote.value !== 'string') continue;
        let text;
        try { text = await unpack(remote.value); } catch { continue; }
        if (text !== local[row.key]) continue;
        confirmed[row.key] = { h: row.h, at: stamp(remote.updated_at, 0) };
      }
    }
    if (Object.keys(confirmed).length) writeStored(META_KEY, { ...readMeta(), ...confirmed });
  }

  if (gone.length) {
    const list = gone.map(key => '"' + cloudStorageKey(key).replace(/"/g, '') + '"').join(',');
    await request(TABLE + '?key=in.(' + list + ')', { method: 'DELETE' });
    if (!stillOwner(id, mine)) return false;
    const current = readMeta();
    for (const key of gone) delete current[key];
    writeStored(META_KEY, current);
    sent = true;
  }
  return sent;
}
