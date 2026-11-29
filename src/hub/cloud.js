// Cross-browser player data, written with optimistic concurrency. The previous
// last-writer-wins upsert silently erased progress from another device.
// Conditional updates on updated_at make each merge atomic with respect to
// concurrent clients, without changing the existing Supabase schema.
import { request, getSession, freshSession } from './backend.js';
import { mergeWallet } from './rewards.js';
import { normalizeProgress } from './hunt.js';

const TABLE = '/rest/v1/player_state';
// Score units changed in v3. Never interpret a legacy pair count or
// pauseable Solitaire time as a new verified speedrun.
const SCORE_CLOUD_KEYS = Object.freeze({
  solitaire: 'solitaire:wall-v4',
  mahjong: 'mahjong:time-v4'
});
export function cloudScoreKey(slug) {
  return SCORE_CLOUD_KEYS[slug] || slug;
}
const LOWER_BESTS = new Set(['wordle', 'solitaire', 'memory', 'minesweeper',
  'solitaire:wall-v4', 'mahjong:time-v4']);
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

function eventsFrom(state) {
  const result = {};
  for (const [slug, event] of Object.entries(object(state.library?.favoriteEvents))) {
    if (!event || typeof event.saved !== 'boolean' || !Number.isFinite(event.at) || event.at < 0) continue;
    result[slug] = { saved: event.saved, at: event.at };
  }
  return result;
}

export function mergeCloudState(remote, incoming) {
  const a = object(remote), b = object(incoming);
  const al = object(a.library), bl = object(b.library);
  const events = eventsFrom(a);
  for (const [slug, event] of Object.entries(eventsFrom(b))) {
    if (!events[slug] || event.at >= events[slug].at) events[slug] = event;
  }
  // Existing rows have only favorites arrays. Treat those as historical adds,
  // but honor newer explicit remove events instead of resurrecting favorites.
  const favorites = new Set([
    ...(Array.isArray(al.favorites) ? al.favorites : []),
    ...(Array.isArray(bl.favorites) ? bl.favorites : [])
  ].filter(slug => typeof slug === 'string'));
  for (const [slug, event] of Object.entries(events)) {
    if (event.saved) favorites.add(slug);
    else favorites.delete(slug);
  }
  const recent = [...new Set([
    ...(Array.isArray(bl.recent) ? bl.recent : []),
    ...(Array.isArray(al.recent) ? al.recent : [])
  ])].filter(slug => typeof slug === 'string').slice(0, 4);

  const bests = {};
  for (const source of [object(a.bests), object(b.bests)]) {
    for (const [slug, raw] of Object.entries(source)) {
      const score = Number(raw);
      if (!Number.isFinite(score) || score <= 0) continue;
      if (!(slug in bests) ||
          (LOWER_BESTS.has(slug) ? score < bests[slug] : score > bests[slug])) bests[slug] = score;
    }
  }
  const daily = { ...object(a.daily) };
  for (const [id, result] of Object.entries(object(b.daily))) {
    if (result && result.id === id && !daily[id]) daily[id] = result;
  }
  // The Poké Gacha ledger: a union of entries by id, so neither copy loses or doubles a grant.
  const state = { library: { favorites: [...favorites], recent, favoriteEvents: events }, bests, daily };
  if (a.wallet || b.wallet) state.wallet = mergeWallet(a.wallet, b.wallet);
  const hunt = Math.max(normalizeProgress(a.hunt),normalizeProgress(b.hunt));
  if(hunt)state.hunt=hunt;
  return state;
}

function sameSession(id) {
  return getSession()?.user?.id === id;
}

// The row version this page last read or wrote. A save then needs one
// conditional PATCH instead of a read followed by a write; a PATCH that returns
// no rows is exactly the signal that another device wrote first, and only then
// do we re-read and merge.
let known = null;

function remember(id, row) {
  // A missing row is worth remembering too: the next save can POST directly and
  // fall back to a read only when another device created the row first.
  known = id ? { id, updatedAt: row?.updated_at || null, data: object(row?.data), checkedAt: Date.now() } : null;
}

async function currentRow(id) {
  const rows = await request(TABLE + '?select=data,updated_at&user_id=eq.' + encodeURIComponent(id));
  const row = rows?.[0] || null;
  remember(id, row);
  return row;
}

export async function pullPlayerState() {
  const session = getSession();
  if (!session || !(await freshSession()) || !sameSession(session.user.id)) return null;
  const row = await currentRow(session.user.id);
  return sameSession(session.user.id) ? object(row?.data) : null;
}

export async function pushPlayerState(incoming) {
  const session = getSession();
  if (!session || !(await freshSession()) || !sameSession(session.user.id)) return null;
  const id = session.user.id;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (!sameSession(id)) return null;
    const cached = known?.id === id ? known : null;
    let row = cached
      ? (cached.updatedAt ? { updated_at: cached.updatedAt, data: cached.data } : null)
      : await currentRow(id);
    if (!sameSession(id)) return null;
    let data = mergeCloudState(row?.data, incoming);
    // Repeated UI events can request the same save. Skip redundant PATCHes,
    // but periodically re-read so another device's progress is still merged.
    if (row && JSON.stringify(data) === JSON.stringify(row.data)) {
      if (Date.now() - (known?.id === id ? known.checkedAt : 0) >= 120_000) {
        row = await currentRow(id);
        if (!sameSession(id)) return null;
        data = mergeCloudState(row?.data, incoming);
      }
      if (row && JSON.stringify(data) === JSON.stringify(row.data))
        return sameSession(id) ? data : null;
    }
    const body = { data, updated_at: new Date().toISOString() };
    try {
      let result;
      if (row) {
        // With the existing touch_player_state trigger each update gets a
        // fresh DB timestamp. Zero returned rows means another device won
        // the race, so re-read and merge rather than overwriting it.
        result = await request(TABLE +
          '?user_id=eq.' + encodeURIComponent(id) +
          '&updated_at=eq.' + encodeURIComponent(row.updated_at) +
          '&select=data,updated_at', {
          method: 'PATCH', body, prefer: 'return=representation'
        });
        if (!result?.length) { known = null; continue; }
      } else {
        result = await request(TABLE + '?select=data,updated_at', {
          method: 'POST', body: { ...body, user_id: id },
          prefer: 'return=representation'
        });
      }
      const saved = result?.[0];
      remember(id, { data: saved?.data || data, updated_at: saved?.updated_at || body.updated_at });
      return sameSession(id) ? (saved?.data || data) : null;
    } catch (error) {
      known = null;
      if (!row && error.status === 409) continue; // concurrent first insert
      throw error;
    }
  }
  throw new Error('Player state changed too many times; will retry next save.');
}
