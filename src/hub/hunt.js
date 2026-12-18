// Bo's Lost Christmas — winter scavenger hunt (December 2026).
//
// The database owns progress and validation. This module only draws the event,
// asks for short-lived claim sessions, and reports the proof a game produced.
// Public event state never contains hidden locations or other players' finds.
import { ANON_TOKEN, request, freshSession, hasIdentity, getSession, getHandle, safeHandle, backendReady } from './backend.js';
import { element } from './dom.js';
import { setBo } from './bo.js';
import { addMedal, loadMedals } from './invites.js';
import { readStored, writeStored, removeStored } from './store.js';

export const GIFT_SHAPE_KEY = 'RrRrRrRr:RyRy----:--Ry--Ry';

export const PRESENTS = Object.freeze([
  { id: 'storm', name: 'Lost in the Storm', clue: '', where: 'the homepage', wrap: '#b3261e', wrap2: '#7e1628', ribbon: '#f5d47a', pattern: 'stripes', gw: 54, gh: 42, gx: 9, gy: 8, rot: -8 },
  { id: 'time', name: 'Just in Time', clue: 'I only stopped for five seconds. How did I manage to lose a present?', where: 'Time Test', wrap: '#2b6cb0', wrap2: '#184d86', ribbon: '#e8f4ff', pattern: 'dots', gw: 48, gh: 38, gx: 23, gy: 34, rot: 5 },
  { id: 'skatepark', name: 'Over Your Head', clue: 'I remember flying over a skatepark.', where: 'Skatepark rooftop', wrap: '#2f8f6b', wrap2: '#1d6149', ribbon: '#b3261e', pattern: 'plaid', gw: 52, gh: 40, gx: 39, gy: 4, rot: -4 },
  { id: 'shadow', name: 'Intercepted Delivery', clue: 'Someone intercepted one of my packages. I heard something about a suspicious winter network...', where: 'Shadow.net', wrap: '#1e2433', wrap2: '#0c1220', ribbon: '#62f5c8', pattern: 'snow', gw: 44, gh: 36, gx: 54, gy: 32, rot: 7 },
  { id: 'reversi', name: 'The White Corner', clue: "Sixty-four squares, two colors, and four corners. I'm pretty sure I left it in one of them.", where: 'Reversi', wrap: '#f2f7fa', wrap2: '#c7d8e2', ribbon: '#b3261e', pattern: 'candy', gw: 46, gh: 37, gx: 69, gy: 6, rot: -3 },
  { id: 'f14', name: 'Emergency Airdrop', clue: 'One of my presents fell in the ocean. An aircraft carrier picked it up. Can you land and grab it?', where: 'F-14 carrier deck', wrap: '#5e3c8f', wrap2: '#3a2365', ribbon: '#d8b4fe', pattern: 'sheen', gw: 50, gh: 40, gx: 81, gy: 34, rot: 8 },
  { id: 'shapez', name: 'Shipping Error', clue: 'Apparently, one of my presents got mixed up with a factory shipment. Can you reroute it?', where: 'Shapez hub', wrap: '#d99a2b', wrap2: '#a46412', ribbon: '#b3261e', pattern: 'stripes', gw: 47, gh: 39, gx: 15, gy: 48, rot: 3 },
  { id: 'mancala', name: 'Top Secret', clue: "Everyone keeps looking at first place. Maybe get a closer look at whoever's on top.", where: 'Mancala top players preview', wrap: '#7a4a2b', wrap2: '#4b2b17', ribbon: '#f0c36a', pattern: 'dots', gw: 43, gh: 34, gx: 32, gy: 55, rot: -5 },
  { id: 'hat', name: 'Right Under My Nose', clue: "I've looked everywhere. I even checked my pockets twice!", where: 'Under Bo’s Santa hat', wrap: '#c72e45', wrap2: '#8e1f33', ribbon: '#fffaf4', pattern: 'snow', gw: 45, gh: 36, gx: 49, gy: 51, rot: 6 },
  { id: 'profile', name: 'Specially for You', clue: 'Actually, I think one of those presents had your name on it.', where: 'Your profile picture', wrap: '#4e8fb8', wrap2: '#2a5f82', ribbon: '#f5d47a', pattern: 'plaid', gw: 52, gh: 42, gx: 63, gy: 56, rot: -6 },
  { id: 'search', name: 'Lost and Found', clue: 'If only there were somewhere I could search for missing presents...', where: 'Game library search', wrap: '#34764f', wrap2: '#1b4b2f', ribbon: '#f5f5dc', pattern: 'candy', gw: 46, gh: 36, gx: 78, gy: 54, rot: 4 },
  { id: 'together', name: 'Better Together', clue: "Looking for these alone is getting old. Maybe find someone to play with.", where: 'Bored Together match', wrap: '#b82045', wrap2: '#7b102d', ribbon: '#7ee0d3', pattern: 'sheen', gw: 55, gh: 44, gx: 43, gy: 15, rot: -2 }
]);

const BY_ID = new Map(PRESENTS.map(p => [p.id, p]));
export const BO_LINES = Object.freeze({
  0: 'Well... this is embarrassing.',
  3: "Maybe Christmas isn't ruined after all!",
  6: "Halfway there! I'm never flying in a snowstorm again.",
  9: 'Remind me to hire you next Christmas.',
  11: "Just one more. I could've sworn I packed it...",
  12: 'YOU SAVED CHRISTMAS!'
});

export function boLine(count) {
  const n = Math.max(0, Math.min(12, Math.round(Number(count) || 0)));
  // The line changes at each threshold and then stays until the next one.
  const thresholds = [12, 11, 9, 6, 3, 0];
  return BO_LINES[thresholds.find(t => n >= t) ?? 0];
}

/* ── Retired Game Zero helpers (kept for old saves and cloud compatibility) ── */

export const HUNT_ID = 'game-zero-v1';
export const HUNT_KEY = 'bored.hunt.' + HUNT_ID;
export const HUNT_V2_KEY = 'bored.hunt.game-zero-v2';
export const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII'];
export const STAGES = Object.freeze([
  { game: 'library', event: 'start', fragment: 'G', next: 'Among kings and queens, a knight begins with a taste for salt.' },
  { game: 'chess', event: 'opening', fragment: 'A', next: 'far away', config: { from: 57, to: 40, ply: 0 } },
  { game: 'f-14', event: 'land', fragment: 'M', next: 'The battlefield hides something older than the war. Beneath a glint of gold, the earth remembers.', config: { x: 10000, z: -28000 } },
  { game: 'tank2', event: 'land', fragment: 'E', next: 'Where the road rises above the earth, another path lies beyond its shadow. Only those willing to leave the road behind will find it.', config: { burialDepth: 18 } },
  { game: 'trackbound', event: 'land', fragment: 'Z', next: "In elizabeth's game, you had better be good with words.", config: { track: 'overpass', link: 3, side: 1, offset: 22, drop: 9 } },
  { game: 'crossword', event: 'corner', fragment: 'E', next: 'In a world where everything comes in pairs, one forgotten face waits alone.' },
  { game: 'memory', event: 'orphan', fragment: 'R', next: 'When the quickest hand usually wins, patience may be the only weapon that matters.' },
  { game: 'quickdraw', event: 'hold', fragment: 'O', next: "I've told you everything you need" },
  { game: 'library', event: 'terminal', fragment: '0', next: 'I speak without a mouth and answer without a voice. In the library, seek the name of what comes back to you.' },
  { game: 'library', event: 'echo', fragment: 'X', next: 'The answer has returned, but its reflection is wrong. In the place that remembers your discoveries, find the reversed word RORRIM.' },
  { game: 'library', event: 'mirror', fragment: 'I', next: 'Two to the power of eleven. The creator left a note there, written three letters ahead of the truth.' },
  { game: 'library', event: 'signal', fragment: 'V', next: 'Twelve marks now remain. Read them in Roman-numeral order, then enter the whole key in the recovery terminal.' },
  { game: 'library', event: 'unlock', fragment: null, next: 'You found it. I wondered how long it would take.' }
]);
// Keep the old route and its integer values forever. V2 stores its own
// counter in a tagged number; if two devices start different routes, both
// counters survive cloud merges. Legacy completion codes 10 and 14 remain valid.
const V2_ORDER = [0, 9, 10, 7, 6, 3, 5, 4, 11, 1, 2, 8, 12];
export const V2_STAGES = Object.freeze(V2_ORDER.map((original, i) => Object.freeze({
  ...STAGES[original], fragment: STAGES[i].fragment,
  next: i === V2_ORDER.length - 1 ? STAGES[original].next : STAGES[V2_ORDER[i + 1] - 1].next
})));
export const ACCESS_KEY = STAGES.map(s => s.fragment || '').join('');
export const HUNT_FINISH = STAGES.length + 1;
const TAG = 100, BASE = 16, V2_FINISH = V2_STAGES.length;
const legacyDone = n => n === 10 || n === HUNT_FINISH;
export function normalizeProgress(value) {
  if (!Number.isInteger(value) || value < 0) return 0;
  if (value <= HUNT_FINISH) return value;
  const old = Math.floor((value - TAG) / BASE), v2 = (value - TAG) % BASE;
  return old >= 0 && old <= HUNT_FINISH && v2 >= 1 && v2 <= V2_FINISH ? value : 0;
}
const parts = value => { const n = normalizeProgress(value); return n < TAG ? [n, 0] : [Math.floor((n - TAG) / BASE), (n - TAG) % BASE]; };
const pack = (old, v2) => v2 ? TAG + old * BASE + v2 : old;
export function mergeProgress(a, b) {
  const [x, y] = parts(a), [u, v] = parts(b);
  return pack(x === 14 || u === 14 ? 14 : x === 10 || u === 10 ? 10 : Math.max(x, u), Math.max(y, v));
}
const route = n => { const [old, v2] = parts(n); return legacyDone(old) || old && v2 !== V2_FINISH ? STAGES : V2_STAGES; };
export const huntUnlocked = (n = readHunt()) => { const [old, v2] = parts(n); return legacyDone(old) || v2 === V2_FINISH; };
const count = n => { const [old, v2] = parts(n); return route(n) === STAGES ? (old > 10 ? old - 1 : old === 10 ? 9 : old) : v2; };
const stageAt = n => huntUnlocked(n) ? null : route(n)[count(n)];
export function advanceProgress(progress, game, event) {
  const n = normalizeProgress(progress), stage = stageAt(n);
  if (stage?.game !== game || stage.event !== event) return n;
  const [old, v2] = parts(n);
  return route(n) === STAGES ? pack(old === 9 ? 11 : old + 1, v2) : pack(old, v2 + 1);
}
function readCounter(key) { return readStored(key, 0); }
export function readHunt() {
  const old = normalizeProgress(readCounter(HUNT_KEY)), v2 = readCounter(HUNT_V2_KEY);
  return mergeProgress(old, Number.isInteger(v2) && v2 >= 1 && v2 <= V2_FINISH ? pack(0, v2) : 0);
}
function storeHunt(n) {
  const [old, v2] = parts(n);
  if (old) writeStored(HUNT_KEY, old);
  if (v2) writeStored(HUNT_V2_KEY, v2);
}
export function mergeHunt(n) { const old = readHunt(), next = mergeProgress(old, n); if (next !== old) storeHunt(next); return next !== old; }
export function huntConfig() { return null; }
export function huntNote() { return ''; }

/* ── Event state ────────────────────────────────────────────────────────── */

let options = {};
let hunt = {
  active: true, closes_at: null, found: {}, found_count: 0, has_badge: false,
  leaderboard: [], total_found: 0, completed_players: 0, completed_at: null, loaded: false
};
let loadFlight = null;
let lastStateAt = 0;
let stateGeneration = 0;
const sessions = new Map();
const sessionFlights = new Map();
let ui = null;
let profileCleared = false;
let boLifted = false;
let authListenerBound = false;
const ENTERED_KEY = 'bored.giftHunt.entered';
export const GUEST_KEY = 'bored.giftHunt.guest';
let huntEntered = false;

// Guest progress lives only in this browser.
export function readGuestHunt() {
  const raw = readStored(GUEST_KEY, null);
  const source = raw && typeof raw === 'object' && raw.found && typeof raw.found === 'object' ? raw.found : {};
  const found = {};
  for (const present of PRESENTS) {
    const when = source[present.id];
    if (typeof when === 'string' && when) found[present.id] = when;
  }
  const ids = Object.keys(found);
  const times = ids.map(id => found[id]).sort();
  const done = ids.length >= PRESENTS.length;
  return { found, found_count: ids.length, completed_at: done ? times[times.length - 1] || null : null, has_badge: done };
}

function applyGuestHunt() {
  const guest = readGuestHunt();
  hunt.found = guest.found;
  hunt.found_count = guest.found_count;
  hunt.completed_at = guest.completed_at;
  hunt.has_badge = guest.has_badge;
}

// Guest finds to claim on the account, in hunt order. Presents the account
// already has are skipped so the merge never touches them.
export function guestMergeIds(guestFound = {}, accountFound = {}) {
  return PRESENTS.filter(p => guestFound?.[p.id] && !accountFound?.[p.id]).map(p => p.id);
}

export function huntState() { return hunt; }
export function huntFound(id) { return Boolean(hunt.found?.[id]); }
export function huntDone(id) { return huntFound(id); }
export function huntActive() { return Boolean(hunt.active); }
export function huntClosesAt() { return hunt.closes_at; }
export function huntFoundCount() { return Object.keys(hunt.found || {}).length; }
export function huntComplete(found = hunt.found) { return Object.keys(found || {}).length >= PRESENTS.length; }

// Presents unlock in order. The first is always open; each later one waits for the present before it.
export function presentUnlocked(indexOrId, found = hunt.found) {
  const index = typeof indexOrId === 'string' ? PRESENTS.findIndex(p => p.id === indexOrId) : indexOrId;
  if (!Number.isInteger(index) || index < 0 || index >= PRESENTS.length) return false;
  return index === 0 || Boolean(found?.[PRESENTS[index - 1].id]);
}

// Clue 1 is hidden. Every later clue unlocks only after the present before it.
export function clueUnlocked(index, found = hunt.found) {
  if (!Number.isInteger(index) || index <= 0 || index >= PRESENTS.length) return false;
  return Boolean(found?.[PRESENTS[index - 1].id]);
}

function paintNav() {
  const show = huntEntered || huntFoundCount() > 0;
  for (const id of ['gift-hunt-nav', 'gift-hunt-more']) {
    const link = document.getElementById(id);
    if (link) link.hidden = !show;
  }
}

function markHuntEntered() {
  if (huntEntered) return;
  huntEntered = true;
  writeStored(ENTERED_KEY, true);
  paintNav();
}

// Read the current access token without forcing a refresh here; request()
// refreshes an almost-expired account token before it sends.
function getSessionToken() {
  try {
    const raw = readStored('bored.session', null);
    return raw?.access_token || ANON_TOKEN;
  } catch { return ANON_TOKEN; }
}

function mergeFoundResponse(result) {
  if (!result || typeof result !== 'object') return;
  if (typeof result.found_count === 'number') hunt.found_count = result.found_count;
  if (Array.isArray(result.found)) {
    const next = {};
    for (const row of result.found) if (row?.present_id) next[row.present_id] = row.found_at || new Date().toISOString();
    hunt.found = next;
    hunt.found_count = Object.keys(next).length;
  }
}

async function fetchState(gen) {
  if (!backendReady()) return null;
  const token = hasIdentity() ? getSessionToken() : ANON_TOKEN;
  let data;
  try {
    data = await request('/rest/v1/rpc/christmas_hunt_state', { method: 'POST', body: {}, token });
  } catch (error) {
    // An old restored session can fail once; try a fresh one before giving up.
    if (hasIdentity() && error?.status === 401) {
      try { await freshSession(); } catch {}
      data = await request('/rest/v1/rpc/christmas_hunt_state', { method: 'POST', body: {}, token: hasIdentity() ? getSessionToken() : ANON_TOKEN });
    } else throw error;
  }
  if (gen !== stateGeneration) return null;
  if (!data || typeof data !== 'object') return null;
  hunt = {
    ...hunt,
    active: data.active !== false,
    closes_at: data.closes_at || null,
    found: {},
    found_count: Number(data.found_count) || 0,
    has_badge: Boolean(data.has_badge),
    completed_at: data.completed_at || null,
    leaderboard: Array.isArray(data.leaderboard) ? data.leaderboard : [],
    total_found: Number(data.total_found) || 0,
    completed_players: Number(data.completed_players) || 0,
    loaded: true
  };
  mergeFoundResponse({ found: Array.isArray(data.found) ? data.found : [] });
  if (!hasIdentity()) applyGuestHunt();
  hunt.found_count = Object.keys(hunt.found).length;
  lastStateAt = Date.now();
  return hunt;
}

export async function refreshHunt({ force = false } = {}) {
  if (loadFlight && !force) return loadFlight;
  // Opening the Gift Hunt page right after boot should not repeat the same read.
  if (!force && hunt.loaded && Date.now() - lastStateAt < 8000) return hunt;
  const gen = ++stateGeneration;
  const flight = fetchState(gen)
    .then(() => { if (gen === stateGeneration) paintUI(); return hunt; })
    .catch(() => { if (gen === stateGeneration && !hunt.loaded) paintUI(); return hunt; })
    .finally(() => { if (loadFlight === flight) loadFlight = null; });
  loadFlight = flight;
  return flight;
}

export async function preparePresent(id, { force = false } = {}) {
  const preset = BY_ID.get(id);
  if (!preset) return null;
  if (!hunt.loaded) await refreshHunt();
  if (!hunt.active || huntFound(id)) return null;
  if (!presentUnlocked(id)) return null;
  if (!hasIdentity()) {
    if (!force) {
      const cached = sessions.get(id);
      if (cached) return cached;
    }
    const session = { token: 'guest', ref: 100000 + Math.floor(Math.random() * 900000), expires_at: new Date(Date.now() + 45 * 60 * 1000).toISOString(), guest: true };
    sessions.set(id, session);
    return session;
  }
  if (!force) {
    const cached = sessions.get(id);
    if (cached && (!cached.expires_at || Date.parse(cached.expires_at) > Date.now() + 5000)) return cached;
    if (cached) sessions.delete(id);
    if (sessionFlights.has(id)) return sessionFlights.get(id);
  }
  const flight = (async () => {
    const start = () => request('/rest/v1/rpc/christmas_hunt_start', {
      method: 'POST', body: { p_present: id }, token: hasIdentity() ? getSessionToken() : ANON_TOKEN
    });
    try {
      let result = await start();
      if (!result?.token) return null;
      const session = { token: result.token, ref: Number(result.ref), expires_at: result.expires_at };
      sessions.set(id, session);
      return session;
    } catch {
      // If the token was stale, refresh and try once more.
      try {
        await freshSession();
        const result = await start();
        if (!result?.token) return null;
        const session = { token: result.token, ref: Number(result.ref), expires_at: result.expires_at };
        sessions.set(id, session);
        return session;
      } catch { return null; }
    } finally {
      if (sessionFlights.get(id) === flight) sessionFlights.delete(id);
    }
  })();
  sessionFlights.set(id, flight);
  return flight;
}

export async function claimPresent(id, proof = {}, { silent = false } = {}) {
  const notify = message => { if (!silent) options.toast?.(message); };
  const preset = BY_ID.get(id);
  if (!preset) return { ok: false, reason: 'unknown' };
  if (!hunt.loaded) await refreshHunt();
  if (huntFound(id)) return { ok: true, already: true, present_id: id, found_count: huntFoundCount() };
  if (!hunt.active) {
    notify('Bo’s Lost Christmas has ended for this year.');
    return { ok: false, reason: 'closed' };
  }
  if (!presentUnlocked(id)) {
    notify('Find the present before this one first.');
    return { ok: false, reason: 'locked' };
  }
  if (!hasIdentity()) {
    const now = new Date().toISOString();
    hunt.found = { ...(hunt.found || {}), [id]: now };
    hunt.found_count = Object.keys(hunt.found).length;
    const finishedAll = hunt.found_count >= PRESENTS.length;
    hunt.completed_at = finishedAll ? now : null;
    hunt.has_badge = finishedAll;
    writeStored(GUEST_KEY, { found: hunt.found });
    paintUI();
    notify(finishedAll
      ? 'You saved Christmas! Christmas Saver earned.'
      : `Found: ${preset.name}`);
    options.onClaim?.({ present: preset, present_id: id, found_at: now, found_count: hunt.found_count, completed: finishedAll, newly_completed: finishedAll, guest: true });
    return { ok: true, present_id: id, found_at: now, found_count: hunt.found_count, completed: finishedAll, guest: true };
  }

  let session = await preparePresent(id);
  if (!session) {
    notify('Couldn’t save that present. Try again.');
    return { ok: false, reason: 'session' };
  }
  const send = token => request('/rest/v1/rpc/christmas_hunt_claim', {
    method: 'POST', body: { p_token: token, p_present: id, p_proof: proof || {} }, token: getSessionToken()
  });
  let result;
  try {
    result = await send(session.token);
  } catch (error) {
    sessions.delete(id);
    // Expired/used session: ask for one fresh session and retry once.
    const message = String(error?.message || '').toLowerCase();
    if (/before this one|locked/.test(message)) {
      await refreshHunt({ force: true });
      notify('Find the present before this one first.');
      return { ok: false, reason: 'locked' };
    }
    if (/session|token|expired|used|invalid/.test(message)) {
      session = await preparePresent(id, { force: true });
      if (session) {
        try { result = await send(session.token); }
        catch (again) { sessions.delete(id); result = null; if (/already|found|collected/.test(String(again?.message || '').toLowerCase())) {
          await refreshHunt({ force: true });
          notify('That present is already home.');
          return { ok: true, already: true, present_id: id, found_count: huntFoundCount() };
        } }
      }
    }
  }
  if (!result?.present_id && !result?.found_count) {
    notify('Couldn’t save that present. Try again.');
    return { ok: false, reason: 'claim' };
  }
  sessions.delete(id);
  if (!result.already) {
    hunt.found[id] = result.found_at || new Date().toISOString();
    hunt.found_count = Object.keys(hunt.found).length;
    hunt.total_found = Number(result.total_found) || hunt.total_found;
    hunt.completed_players = Number(result.completed_players) || hunt.completed_players;
    if (result.completed) { hunt.completed_at = result.found_at || new Date().toISOString(); if (result.badge_awarded) hunt.has_badge = true; }
  }
  paintUI();
  const finishedAll = Boolean(result.completed) && !result.already;
  notify(result.already
    ? 'That present is already home.'
    : finishedAll
      ? 'You saved Christmas! Christmas Saver is in your badges.'
      : `Found: ${preset.name}`);
  options.onClaim?.({ present: preset, ...result, completed: finishedAll });
  // Refresh totals, timestamps, and the community board from the server. This is
  // one small request per successful claim, never on a timer.
  await refreshHunt({ force: true });
  return { ok: true, ...result };
}

// A guest who signs in keeps the presents they found on this device: claim each
// one on the account in hunt order, then drop the local copy. If a claim cannot
// be saved, the rest stays in localStorage for the next sign-in.
let mergeFlight = null;
export function mergeGuestHunt() {
  if (!hasIdentity()) return Promise.resolve(0);
  if (mergeFlight) return mergeFlight;
  const owner = getSession()?.user?.id || '';
  const gen = stateGeneration;
  const sameOwner = () => hasIdentity() && gen === stateGeneration && (getSession()?.user?.id || '') === owner;
  const flight = (async () => {
    const guest = readGuestHunt();
    if (!guest.found_count) return 0;
    let merged = 0;
    for (const id of guestMergeIds(guest.found, hunt.found)) {
      if (!sameOwner()) return merged;
      if (huntFound(id)) continue;
      const result = await claimPresent(id, { game: 'guest-merge' }, { silent: true });
      if (result?.ok) { merged += 1; continue; }
      if (result?.reason === 'locked') continue;
      break;
    }
    if (!sameOwner()) return merged;
    // A find that the account already had also counts as merged.
    const left = {};
    for (const id of Object.keys(guest.found)) if (!huntFound(id)) left[id] = guest.found[id];
    if (Object.keys(left).length) writeStored(GUEST_KEY, { found: left });
    else removeStored(GUEST_KEY);
    if (merged) {
      paintUI();
      options.toast?.('Your presents are saved to your account now.');
    }
    return merged;
  })();
  mergeFlight = flight;
  void flight.finally(() => { if (mergeFlight === flight) mergeFlight = null; }).catch(() => {});
  return flight;
}

/* ── Dates and rendering helpers ────────────────────────────────────────── */

function formatWhen(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
  } catch { return date.toLocaleString(); }
}

function formatFullWhen(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  } catch { return date.toLocaleString(); }
}

function giftArt(present) {
  const gift = element('span', `hunt-gift-art hunt-pattern-${present.pattern}`);
  gift.style.setProperty('--wrap', present.wrap);
  gift.style.setProperty('--wrap2', present.wrap2);
  gift.style.setProperty('--ribbon', present.ribbon);
  gift.setAttribute('aria-hidden', 'true');
  gift.append(element('span', 'hunt-gift-ribbon-v'), element('span', 'hunt-gift-ribbon-h'), element('span', 'hunt-gift-bow'));
  return gift;
}

function boLineFor(n) { return boLine(n); }

function boMood(n) {
  if (n >= 12) return 'pleased';
  if (n >= 3) return 'pleased';
  if (n === 0) return 'shrug';
  return 'bored';
}

/* ── Gift Hunt page ─────────────────────────────────────────────────────── */

function buildHuntPage() {
  const section = element('section', 'gift-hunt');
  section.id = 'gift-hunt';
  section.hidden = true;
  section.setAttribute('aria-labelledby', 'hunt-title');

  const hero = element('div', 'hunt-hero');
  const copy = element('div', 'hunt-hero-copy');
  copy.append(element('p', 'hunt-eyebrow', 'BORED / WINTER EVENT ’26'));
  const title = element('h2', 'hunt-title');
  title.id = 'hunt-title';
  title.append(document.createTextNode('Bo’s Lost Christmas'));
  title.append(element('span', 'wordmark-dot', '.'));
  copy.append(title);
  copy.append(element('p', 'hunt-lede', 'Bo flew into a snowstorm and lost twelve presents across Bored. Find them before Christmas ends.'));
  const status = element('div', 'hunt-status-row');
  const countWrap = element('div', 'hunt-count');
  const countNum = element('strong', '', '0'); countNum.id = 'hunt-count';
  countWrap.append(countNum, element('span', '', ' / 12 presents found'));
  const progress = element('div', 'hunt-progress');
  progress.id = 'hunt-progress';
  progress.setAttribute('role', 'progressbar');
  progress.setAttribute('aria-valuemin', '0');
  progress.setAttribute('aria-valuemax', '12');
  progress.setAttribute('aria-valuenow', '0');
  progress.setAttribute('aria-label', 'Presents found');
  const fill = element('span', 'hunt-progress-fill'); fill.id = 'hunt-progress-fill';
  progress.append(fill);
  status.append(countWrap, progress);
  copy.append(status);
  const guestNote = element('div', 'hunt-guest-note');
  guestNote.id = 'hunt-guest-note';
  guestNote.hidden = true;
  guestNote.append('Progress saves on this device.');
  copy.append(guestNote);
  const closedNote = element('p', 'hunt-closed-note', 'Bo’s Lost Christmas has ended for this year.');
  closedNote.id = 'hunt-closed-note';
  closedNote.hidden = true;
  copy.append(closedNote);
  const badgeNote = element('p', 'hunt-badge-note');
  badgeNote.id = 'hunt-badge-note';
  badgeNote.hidden = true;
  badgeNote.append(element('span', 'hunt-mini-badge', ''), ' Christmas Saver earned.');
  copy.append(badgeNote);
  hero.append(copy);

  const boWrap = element('div', 'hunt-bo-wrap');
  const bo = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  bo.setAttribute('class', 'bo hunt-bo');
  bo.setAttribute('viewBox', '0 0 48 48');
  bo.setAttribute('aria-hidden', 'true');
  bo.setAttribute('focusable', 'false');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', './bo.svg#shrug');
  bo.append(use);
  const bubble = element('p', 'hunt-bubble');
  bubble.id = 'hunt-bo-line';
  bubble.setAttribute('aria-live', 'polite');
  const thanks = element('p', 'hunt-thanks');
  thanks.id = 'hunt-thanks';
  thanks.hidden = true;
  boWrap.append(bo, bubble, thanks);
  hero.append(boWrap);
  section.append(hero);

  // The tree scene: layered SVG tree, warm bulbs, snow, and twelve places for gifts.
  const scene = element('div', 'hunt-scene');
  scene.id = 'hunt-scene';
  const snow = element('div', 'hunt-snow');
  snow.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 26; i += 1) snow.append(element('i', ''));
  scene.append(snow);
  const glow = element('div', 'hunt-aurora'); glow.setAttribute('aria-hidden', 'true'); scene.append(glow);
  const treeWrap = element('div', 'hunt-tree-wrap');
  const tree = element('div', 'hunt-tree');
  tree.setAttribute('role', 'img');
  tree.setAttribute('aria-label', 'A large Christmas tree with warm lights, waiting for twelve presents');
  tree.innerHTML = `
    <svg viewBox="0 0 460 560" class="hunt-tree-svg" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="huntTreeGlow" cx="50%" cy="42%" r="58%">
          <stop offset="0%" stop-color="#ffe9a8" stop-opacity=".42"/>
          <stop offset="100%" stop-color="#ffe9a8" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="huntTreeGreen" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#1d6b57"/>
          <stop offset="100%" stop-color="#0d3d37"/>
        </linearGradient>
        <linearGradient id="huntTreeSnow" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#f8fcff"/>
          <stop offset="100%" stop-color="#c9e1f3"/>
        </linearGradient>
        <filter id="huntBulbGlow" x="-150%" y="-150%" width="400%" height="400%">
          <feGaussianBlur stdDeviation="4" result="b"/>
          <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
        </filter>
      </defs>
      <circle cx="230" cy="250" r="235" fill="url(#huntTreeGlow)"/>
      <ellipse cx="230" cy="524" rx="190" ry="24" fill="#071e33" opacity=".55"/>
      <rect x="214" y="450" width="32" height="70" rx="6" fill="#5b3722"/>
      <path d="M230 46 L305 160 L266 154 L338 260 L292 253 L372 370 L312 360 L404 468 L56 468 L148 360 L88 370 L168 253 L122 260 L194 154 L155 160 Z" fill="url(#huntTreeGreen)" stroke="#0a302d" stroke-width="3" stroke-linejoin="round"/>
      <path d="M230 46 L305 160 L266 154 L338 260 L292 253 L372 370 L312 360 L404 468 L330 468 L290 392 L312 396 L254 310 L283 316 L233 220 L262 224 L230 128 L198 224 L227 310 L156 396 L178 392 L138 468 L56 468 L88 370 L148 360 L168 253 L122 260 L194 154 L155 160 Z" fill="#174f44" opacity=".55"/>
      <path d="M230 46 L244 76 L221 72 L230 46Z" fill="url(#huntTreeGreen)"/>
      <g class="hunt-tree-garland" fill="none" stroke-linecap="round">
        <path d="M150 170 Q230 214 310 170" stroke="#f5d47a" stroke-width="4" opacity=".75"/>
        <path d="M116 272 Q230 326 344 272" stroke="#f5d47a" stroke-width="4" opacity=".75"/>
        <path d="M92 378 Q230 436 368 378" stroke="#f5d47a" stroke-width="4" opacity=".75"/>
      </g>
      <g class="hunt-tree-bulbs" filter="url(#huntBulbGlow)">
        ${[
          [181, 164, '#ffd66b'], [222, 187, '#ff6b6b'], [263, 180, '#7ee0d3'], [286, 153, '#ffd66b'],
          [158, 258, '#ffd66b'], [205, 286, '#7ee0d3'], [251, 292, '#ff8a8a'], [309, 257, '#ffd66b'],
          [131, 366, '#ffd66b'], [187, 393, '#ff8a8a'], [237, 408, '#7ee0d3'], [293, 384, '#ffd66b'], [342, 353, '#ff8a8a'],
          [109, 448, '#ffd66b'], [178, 448, '#7ee0d3'], [281, 448, '#ffd66b'], [348, 442, '#ff8a8a']
        ].map(([cx, cy, color], i) => `<circle cx="${cx}" cy="${cy}" r="6" fill="${color}" class="hunt-bulb" style="--i:${i}"/>`).join('')}
      </g>
      <path d="M62 468 Q146 444 230 462 Q322 442 398 468 Q332 492 230 488 Q142 496 62 468Z" fill="url(#huntTreeSnow)"/>
      <path d="M30 510 Q130 486 236 504 Q346 486 430 512 Q336 536 228 528 Q122 540 30 510Z" fill="#e8f4fb" opacity=".9"/>
      <g class="hunt-tree-star" transform="translate(230 40)">
        <path d="M0 -34 L9 -10 L35 -8 L15 8 L22 33 L0 18 L-22 33 L-15 8 L-35 -8 L-9 -10 Z" fill="#ffd66b" stroke="#fff3c4" stroke-width="2" stroke-linejoin="round"/>
        <circle r="52" fill="#ffd66b" opacity=".13"/>
      </g>
      <g class="hunt-tree-snowcaps" fill="#f3fbff" opacity=".85">
        <path d="M164 150 Q180 142 196 151 Q180 156 164 150Z"/>
        <path d="M274 150 Q292 140 310 150 Q292 157 274 150Z"/>
        <path d="M132 250 Q150 241 168 252 Q150 258 132 250Z"/>
        <path d="M320 251 Q337 241 355 251 Q338 258 320 251Z"/>
        <path d="M102 361 Q122 351 142 363 Q122 370 102 361Z"/>
        <path d="M322 353 Q346 341 372 355 Q346 364 322 353Z"/>
      </g>
    </svg>`;
  treeWrap.append(tree);
  const presentsLayer = element('div', 'hunt-tree-presents');
  presentsLayer.id = 'hunt-tree-presents';
  treeWrap.append(presentsLayer);
  scene.append(treeWrap);
  const confetti = element('div', 'hunt-confetti');
  confetti.id = 'hunt-confetti';
  confetti.setAttribute('aria-hidden', 'true');
  scene.append(confetti);
  const sceneHint = element('p', 'hunt-scene-hint', 'Tap a present.');
  scene.append(sceneHint);
  section.append(scene);

  const columns = element('div', 'hunt-columns');
  const clues = element('section', 'hunt-clues');
  clues.setAttribute('aria-labelledby', 'hunt-clues-heading');
  const cluesHeading = element('h3', '', 'Clues');
  cluesHeading.id = 'hunt-clues-heading';
  const cluesNote = element('p', 'hunt-section-note', 'Clues unlock in order.');
  cluesNote.id = 'hunt-clues-note';
  clues.append(cluesHeading, cluesNote);
  const clueList = element('div', 'hunt-clue-list'); clueList.id = 'hunt-clue-list';
  clues.append(clueList);
  columns.append(clues);

  const community = element('section', 'hunt-community');
  community.setAttribute('aria-labelledby', 'hunt-community-heading');
  const commHeading = element('h3', '', 'Leaderboard');
  commHeading.id = 'hunt-community-heading';
  community.append(commHeading);
  const totals = element('div', 'hunt-totals');
  const totalFound = element('div'); const tfNum = element('strong', '', '0'); tfNum.id = 'hunt-total-found';
  totalFound.append(tfNum, element('span', '', 'presents found'));
  const totalDone = element('div'); const tdNum = element('strong', '', '0'); tdNum.id = 'hunt-total-completed';
  totalDone.append(tdNum, element('span', '', 'players finished'));
  totals.append(totalFound, totalDone);
  community.append(totals);
  const boardNote = element('p', 'hunt-section-note', 'Only counts are shown.');
  community.append(boardNote);
  const board = element('ol', 'hunt-leaderboard'); board.id = 'hunt-leaderboard';
  community.append(board);
  const boardEmpty = element('p', 'hunt-muted', 'No presents found yet.');
  boardEmpty.id = 'hunt-leaderboard-empty';
  community.append(boardEmpty);
  columns.append(community);
  section.append(columns);

  // One dialog reused for missing/found present details.
  const dialog = element('dialog', 'hunt-dialog');
  dialog.id = 'hunt-present-dialog';
  dialog.setAttribute('aria-labelledby', 'hunt-dialog-title');
  const dialogHead = element('div', 'hunt-dialog-head');
  const dialogTitle = element('h2', '', 'Present'); dialogTitle.id = 'hunt-dialog-title';
  const dialogClose = element('button', 'action', 'Close'); dialogClose.type = 'button';
  dialogClose.addEventListener('click', () => { if (dialog.open) dialog.close(); else dialog.removeAttribute('open'); });
  dialogHead.append(dialogTitle, dialogClose);
  const dialogBody = element('div', 'hunt-dialog-body'); dialogBody.id = 'hunt-dialog-body';
  dialog.append(dialogHead, dialogBody);
  dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
  section.append(dialog);

  return section;
}

function openPresentDialog(present) {
  const dialog = document.getElementById('hunt-present-dialog');
  const dialogBody = document.getElementById('hunt-dialog-body');
  const dialogTitle = document.getElementById('hunt-dialog-title');
  if (!dialog || !dialogBody) return;
  const index = PRESENTS.indexOf(present);
  const unlocked = clueUnlocked(index);
  const foundAt = hunt.found?.[present.id];
  dialogTitle.textContent = foundAt ? present.name : (index === 0 ? 'Hidden present' : unlocked ? present.name : 'Locked present');
  dialogBody.replaceChildren();
  const artRow = element('div', 'hunt-dialog-art');
  artRow.append(giftArt(present));
  dialogBody.append(artRow);
  const label = element('p', 'hunt-dialog-state', foundAt ? 'Found' : 'Missing');
  label.classList.toggle('is-found', Boolean(foundAt));
  dialogBody.append(label);
  if (unlocked) {
    const clue = element('blockquote', 'hunt-dialog-clue');
    clue.append('“', element('span', '', present.clue), '”');
    dialogBody.append(clue, element('p', 'hunt-dialog-attrib', '— Bo'));
  }
  if (foundAt) {
    const where = element('p', 'hunt-dialog-where');
    where.append('Found in ', element('strong', '', present.where), ` on ${formatFullWhen(foundAt)}.`);
    dialogBody.append(where);
  }
  if (!unlocked) {
    dialogBody.append(element('p', 'hunt-dialog-hint', index === 0 ? 'No clue for this one.' : 'Find the previous present to unlock this clue.'));
  }
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else dialog.setAttribute('open', '');
}

function buildTreePresents() {
  const layer = document.getElementById('hunt-tree-presents');
  if (!layer) return;
  layer.replaceChildren();
  PRESENTS.forEach((present, index) => {
    const found = huntFound(present.id);
    const unlocked = presentUnlocked(index);
    if (!found && !unlocked) return;
    const button = element('button', `hunt-under-tree hunt-gift-${present.id}${found ? ' is-found' : ' is-missing'}`);
    button.type = 'button';
    button.dataset.present = present.id;
    button.style.setProperty('--gx', `${present.gx}%`);
    button.style.setProperty('--gy', `${present.gy}px`);
    button.style.setProperty('--rot', `${present.rot}deg`);
    button.style.setProperty('--gw', `${present.gw}px`);
    button.style.setProperty('--gh', `${present.gh}px`);
    if (found) {
      button.append(giftArt(present));
      button.setAttribute('aria-label', `${present.name} — found. Open details`);
    } else {
      button.append(element('span', 'hunt-gift-silhouette'));
      const state = index === 0 ? 'hidden' : 'open clue';
      button.setAttribute('aria-label', `Missing present ${index + 1} of 12 — ${state}`);
    }
    button.addEventListener('click', () => openPresentDialog(present));
    layer.append(button);
  });
}

function buildClueList() {
  const list = document.getElementById('hunt-clue-list');
  if (!list) return;
  list.replaceChildren();
  let shown = 0;
  PRESENTS.forEach((present, index) => {
    if (!clueUnlocked(index)) return;
    shown += 1;
    const foundAt = hunt.found?.[present.id];
    const card = element('button', `hunt-clue${foundAt ? ' is-found' : ''}`);
    card.type = 'button';
    card.dataset.present = present.id;
    card.addEventListener('click', () => openPresentDialog(present));
    const badge = element('span', 'hunt-clue-badge');
    if (foundAt) badge.append(giftArt(present));
    else badge.textContent = String(index + 1).padStart(2, '0');
    const body = element('span', 'hunt-clue-body');
    const top = element('span', 'hunt-clue-top');
    top.append(element('strong', 'hunt-clue-name', present.name));
    top.append(element('em', 'hunt-clue-state', foundAt ? 'Found' : 'Missing'));
    body.append(top);
    body.append(element('span', 'hunt-clue-text', `“${present.clue}”`));
    if (foundAt) {
      body.append(element('span', 'hunt-clue-where', `Found in ${present.where} · ${formatWhen(foundAt)}`));
    }
    card.append(badge, body);
    list.append(card);
  });
  if (!shown) {
    const empty = element('p', 'hunt-muted', 'No clues yet.');
    empty.id = 'hunt-clues-empty';
    list.append(empty);
  }
}

function buildLeaderboard() {
  const board = document.getElementById('hunt-leaderboard');
  const empty = document.getElementById('hunt-leaderboard-empty');
  if (!board) return;
  board.replaceChildren();
  const rows = Array.isArray(hunt.leaderboard) ? [...hunt.leaderboard] : [];
  const total = Math.max(Number(hunt.total_found) || 0, rows.reduce((sum, row) => sum + (Number(row.found_count) || 0), 0));
  const tf = document.getElementById('hunt-total-found');
  const td = document.getElementById('hunt-total-completed');
  if (tf) tf.textContent = String(total);
  if (td) td.textContent = String(Number(hunt.completed_players) || rows.filter(row => Number(row.found_count) >= 12).length || 0);
  if (empty) empty.hidden = rows.length > 0;
  board.hidden = rows.length === 0;
  const me = hasIdentity() ? String(getHandle() || '').toLowerCase() : '';
  rows.forEach((row, index) => {
    const rawName = String(row.handle || '');
    const name = safeHandle(rawName);
    const foundCount = Math.max(0, Math.min(12, Number(row.found_count) || 0));
    const completed = foundCount >= 12 || Boolean(row.completed_at);
    const isYou = Boolean(row.is_you) || (me && rawName.toLowerCase() === me);
    const li = element('li', `hunt-lb-row${completed ? ' is-complete' : ''}${isYou ? ' is-you' : ''}`);
    li.dataset.participant = rawName;
    const rank = element('span', 'hunt-lb-rank', `#${Number(row.rank) || index + 1}`);
    const main = element('div', 'hunt-lb-main');
    const top = element('div', 'hunt-lb-top');
    const nameWrap = element('span', 'hunt-lb-name');
    nameWrap.append(document.createTextNode(name));
    try { addMedal(nameWrap, rawName); } catch {}
    if (completed) {
      const icon = element('span', 'hunt-lb-present', '');
      icon.setAttribute('aria-label', 'Completed the hunt');
      icon.title = 'Found all 12 presents';
      nameWrap.append(icon);
    }
    if (isYou) nameWrap.append(element('span', 'hunt-lb-you', 'you'));
    top.append(nameWrap, element('span', 'hunt-lb-count', `${foundCount} / 12`));
    const track = element('div', 'hunt-lb-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '12');
    track.setAttribute('aria-valuenow', String(foundCount));
    track.setAttribute('aria-label', `${name}: ${foundCount} of 12 presents`);
    const bar = element('span', 'hunt-lb-bar');
    bar.style.width = `${Math.round((foundCount / 12) * 100)}%`;
    track.append(bar);
    main.append(top, track);
    if (completed) {
      const when = element('span', 'hunt-lb-date', row.completed_at ? `Finished ${formatFullWhen(row.completed_at)}` : 'Finished');
      main.append(when);
    }
    li.append(rank, main);
    board.append(li);
  });
}

let lastCompleteSignature = '';
function paintUI() {
  const count = Object.keys(hunt.found || {}).length;
  hunt.found_count = count;
  const active = hunt.active;
  const closed = !active;
  const complete = huntComplete();
  if (ui?.section) {
    ui.section.classList.toggle('is-complete', complete);
    ui.section.classList.toggle('is-closed', closed);
    const countNum = document.getElementById('hunt-count');
    if (countNum) countNum.textContent = String(count);
    const fill = document.getElementById('hunt-progress-fill');
    if (fill) fill.style.width = `${Math.round((count / 12) * 100)}%`;
    const progress = document.getElementById('hunt-progress');
    if (progress) progress.setAttribute('aria-valuenow', String(count));
    const line = document.getElementById('hunt-bo-line');
    if (line) line.textContent = boLineFor(count);
    const cluesNote = document.getElementById('hunt-clues-note');
    if (cluesNote) cluesNote.textContent = count >= 12 ? 'All presents found.' : 'Clues unlock in order.';
    const mood = boMood(count);
    const boSvg = ui.section.querySelector('.hunt-bo');
    try { setBo(boSvg, mood); } catch {}
    if (boSvg) {
      const use = boSvg.querySelector('use');
      if (use) use.setAttribute('href', `./bo.svg#${mood}`);
    }
    const thanks = document.getElementById('hunt-thanks');
    if (thanks) thanks.hidden = count < 12;
    if (thanks && count >= 12) thanks.textContent = 'Thanks. Christmas is back on.';
    const guest = document.getElementById('hunt-guest-note');
    if (guest) guest.hidden = complete || hasIdentity() || closed;
    const closedNote = document.getElementById('hunt-closed-note');
    if (closedNote) closedNote.hidden = !closed || complete;
    const badgeNote = document.getElementById('hunt-badge-note');
    if (badgeNote) {
      badgeNote.hidden = !complete;
      if (badgeNote.lastChild) badgeNote.lastChild.textContent = hasIdentity() ? ' Christmas Saver earned.' : ' Christmas Saver earned on this device.';
    }
    if (complete) {
      // The finished hunt leaves only the 12 / 12 count and the badge.
      clearTreeCelebration();
      for (const id of ['hunt-tree-presents', 'hunt-clue-list', 'hunt-leaderboard']) document.getElementById(id)?.replaceChildren();
    } else {
      buildTreePresents();
      buildClueList();
      buildLeaderboard();
      clearTreeCelebration();
    }
  }
  paintNav();
  renderHomeFootprints();
  renderBoHat();
  renderProfileFrost();
  renderSearchCardIfOpen();
  renderMancalaPreviewPresent();
  paintTogetherPresent();
  options.onUpdate?.(hunt);
}

function celebrateTree() {
  const confetti = document.getElementById('hunt-confetti');
  const scene = document.getElementById('hunt-scene');
  if (!scene) return;
  scene.classList.add('is-lit');
  if (!confetti) return;
  const sig = `${hunt.completed_at || ''}:${Object.keys(hunt.found).length}`;
  if (lastCompleteSignature === sig && confetti.children.length) return;
  lastCompleteSignature = sig;
  confetti.replaceChildren();
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#ffd66b', '#ff6b6b', '#7ee0d3', '#fffaf4', '#f5d47a'];
  for (let i = 0; i < 34; i += 1) {
    const bit = element('i', '');
    bit.style.setProperty('--x', `${Math.random() * 100}%`);
    bit.style.setProperty('--delay', `${(Math.random() * 2.4).toFixed(2)}s`);
    bit.style.setProperty('--dur', `${(3.2 + Math.random() * 2.8).toFixed(2)}s`);
    bit.style.setProperty('--drift', `${Math.round(Math.random() * 120 - 60)}px`);
    bit.style.setProperty('--c', colors[i % colors.length]);
    bit.style.setProperty('--r', `${Math.round(Math.random() * 360)}deg`);
    confetti.append(bit);
  }
}

function clearTreeCelebration() {
  const scene = document.getElementById('hunt-scene');
  scene?.classList.remove('is-lit');
  const confetti = document.getElementById('hunt-confetti');
  confetti?.replaceChildren();
  lastCompleteSignature = '';
}

/* ── Homepage footprints (Lost in the Storm) ───────────────────────────── */

async function followFootprints() {
  markHuntEntered();
  window.dispatchEvent(new CustomEvent('bored:hunt-open'));
  if (huntFound('storm') || !hunt.active) return;
  const result = await claimPresent('storm', { game: 'home' });
  if (result?.ok) paintUI();
}

function renderHomeFootprints() {
  const anchor = document.getElementById('home-shelves') || document.getElementById('winter-banner');
  if (!anchor) return;
  if (huntComplete()) {
    const done = document.getElementById('hunt-home-footprints');
    if (done) done.hidden = true;
    return;
  }
  let btn = document.getElementById('hunt-home-footprints');
  if (!btn) {
    btn = element('button', 'hunt-home-footprints');
    btn.id = 'hunt-home-footprints';
    btn.type = 'button';
    btn.setAttribute('aria-label', 'Follow the footprints');
    btn.innerHTML = `<svg viewBox="0 0 260 54" aria-hidden="true" focusable="false">
      <g fill="currentColor">
        <ellipse cx="22" cy="32" rx="7" ry="4.2" transform="rotate(-18 22 32)"/><ellipse cx="38" cy="39" rx="6.5" ry="3.8" transform="rotate(-8 38 39)"/>
        <ellipse cx="68" cy="29" rx="6.5" ry="4" transform="rotate(-22 68 29)"/><ellipse cx="83" cy="38" rx="6" ry="3.6" transform="rotate(-12 83 38)"/>
        <ellipse cx="112" cy="32" rx="6" ry="3.7" transform="rotate(-15 112 32)"/><ellipse cx="126" cy="41" rx="5.5" ry="3.3" transform="rotate(-5 126 41)"/>
        <ellipse cx="154" cy="33" rx="5.5" ry="3.4" transform="rotate(-14 154 33)"/><ellipse cx="167" cy="42" rx="5" ry="3" transform="rotate(-6 167 42)"/>
        <ellipse cx="194" cy="34" rx="5" ry="3.1" transform="rotate(-10 194 34)"/><ellipse cx="206" cy="42" rx="4.6" ry="2.8" transform="rotate(-2 206 42)"/>
        <ellipse cx="232" cy="34" rx="4.6" ry="2.8" transform="rotate(-8 232 34)"/><ellipse cx="243" cy="41" rx="4.2" ry="2.5" transform="rotate(0 243 41)"/>
      </g>
    </svg>`;
    btn.addEventListener('click', followFootprints);
    anchor.insertAdjacentElement('afterend', btn);
  }
  btn.hidden = false;
}

/* ── Bo’s Santa hat (Right Under My Nose) ──────────────────────────────── */

function renderBoHat() {
  const bo = document.getElementById('bo-intro');
  if (!bo) return;
  const row = bo.closest('.intro-row');
  if (!row) return;
  const found = huntFound('hat');
  const unlocked = presentUnlocked('hat');
  const inactive = !hunt.active && !found;
  if (huntComplete()) {
    // Put Bo's hat back and remove the hunt's leftovers from the homepage.
    const oldPresent = document.getElementById('hunt-bo-present');
    const oldBubble = document.getElementById('hunt-bo-reaction');
    if (oldPresent) { oldPresent.hidden = true; oldPresent.classList.remove('is-visible', 'is-found'); }
    if (oldBubble) oldBubble.hidden = true;
    bo.classList.remove('is-hat-lifted');
    bo.style.removeProperty('--winter-hat');
    bo.removeAttribute('role');
    bo.removeAttribute('tabindex');
    bo.removeAttribute('aria-label');
    boLifted = false;
    try { setBo(bo, 'pleased'); bo.querySelector('use')?.setAttribute('href', './bo.svg#pleased'); } catch {}
    return;
  }
  let bubble = document.getElementById('hunt-bo-reaction');
  if (!bubble) {
    row.style.position = 'relative';
    bubble = element('div', 'hunt-bo-reaction');
    bubble.id = 'hunt-bo-reaction';
    bubble.hidden = true;
    row.append(bubble);
  }
  let present = document.getElementById('hunt-bo-present');
  if (!present) {
    present = element('button', 'hunt-bo-present');
    present.id = 'hunt-bo-present';
    present.type = 'button';
    present.innerHTML = `<span class="hunt-gift-art hunt-pattern-stripes" style="--wrap:#c72e45;--wrap2:#8e1f33;--ribbon:#fffaf4" aria-hidden="true"><span class="hunt-gift-ribbon-v"></span><span class="hunt-gift-ribbon-h"></span><span class="hunt-gift-bow"></span></span><span class="hunt-bo-present-label">Take it?</span>`;
    row.append(present);
  }
  const canOpen = found || (hunt.active && unlocked);
  if (canOpen) {
    bo.setAttribute('role', 'button');
    bo.setAttribute('tabindex', '0');
    bo.setAttribute('aria-label', bo.classList.contains('is-hat-lifted') ? 'Bo with his Santa hat lifted' : 'Lift Bo’s Santa hat');
  } else {
    bo.removeAttribute('role');
    bo.removeAttribute('tabindex');
    bo.removeAttribute('aria-label');
  }
  if (!bo.dataset.huntBound) {
    bo.dataset.huntBound = '1';
    const lift = () => {
      if (huntComplete()) return;
      if (!hunt.active && !huntFound('hat')) return;
      if (!huntFound('hat') && !presentUnlocked('hat')) return;
      boLifted = true;
      bo.classList.add('is-hat-lifted');
      bo.style.setProperty('--winter-hat', 'none');
      const b = document.getElementById('hunt-bo-reaction');
      if (b) {
        b.hidden = false;
        b.textContent = huntFound('hat')
          ? 'You already found that one. Can I have my hat back?'
          : 'Oh. There it is. Right under my hat. Don’t tell anyone.';
      }
      const p = document.getElementById('hunt-bo-present');
      if (p) {
        p.classList.add('is-visible');
        p.hidden = false;
        p.setAttribute('aria-label', huntFound('hat') ? 'Miniature present already found' : 'Take the miniature present from under Bo’s hat');
      }
      try { setBo(bo, 'surprised'); bo.querySelector('use')?.setAttribute('href', './bo.svg#surprised'); } catch {}
      if (huntFound('hat')) p?.classList.add('is-found');
    };
    bo.addEventListener('click', lift);
    bo.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); lift(); }
    });
    present.hidden = true;
    present.addEventListener('click', async event => {
      event.stopPropagation();
      if (huntFound('hat')) { window.dispatchEvent(new CustomEvent('bored:hunt-open')); return; }
      present.disabled = true;
      const result = await claimPresent('hat', { game: 'bo' });
      present.disabled = false;
      if (result?.ok) {
        present.classList.add('is-found');
        const b = document.getElementById('hunt-bo-reaction');
        if (b) b.textContent = 'Right under my hat the whole time. Embarrassing.';
        const label = present.querySelector('.hunt-bo-present-label');
        if (label) label.textContent = 'Found';
        paintUI();
      }
    });
    if (found || boLifted) lift();
  }
  // Refresh when state changes after the initial bind.
  if (found) {
    bo.classList.add('is-hat-lifted');
    bo.style.setProperty('--winter-hat', 'none');
    if (present) { present.hidden = false; present.classList.add('is-visible', 'is-found'); }
    const label = present?.querySelector('.hunt-bo-present-label');
    if (label) label.textContent = 'Found';
    if (bubble) bubble.hidden = false;
  } else if (!boLifted) {
    bo.classList.remove('is-hat-lifted');
    bo.style.removeProperty('--winter-hat');
    present?.classList.remove('is-visible', 'is-found');
    if (present) present.hidden = true;
    if (bubble) bubble.hidden = true;
    try { setBo(bo, 'bored'); bo.querySelector('use')?.setAttribute('href', './bo.svg#bored'); } catch {}
  }
  if (inactive) {
    // Leave the hat resting if the event is closed and this present was never found.
    bo.style.setProperty('--winter-hat', 'inline');
  }
}

/* ── Profile frost (Specially for You) ─────────────────────────────────── */

let frostCellsCleared = new Set();
let frostLastCell = -1;
let frostBound = false;

function ensureProfileOverlay() {
  const summary = document.querySelector('#profile-menu > summary');
  if (!summary) return null;
  let overlay = document.getElementById('hunt-profile-overlay');
  if (!overlay) {
    summary.style.position = 'relative';
    let fallback = document.getElementById('hunt-profile-fallback');
    if (!fallback) {
      fallback = element('span', 'hunt-profile-fallback');
      fallback.id = 'hunt-profile-fallback';
      fallback.setAttribute('aria-hidden', 'true');
      summary.prepend(fallback);
    }
    overlay = element('span', 'hunt-profile-overlay');
    overlay.id = 'hunt-profile-overlay';
    const canvas = document.createElement('canvas');
    canvas.id = 'hunt-profile-frost';
    canvas.className = 'hunt-profile-frost';
    canvas.width = 84; canvas.height = 84;
    canvas.setAttribute('aria-label', 'Frost on your profile picture. Swipe to clear it.');
    canvas.setAttribute('role', 'img');
    const present = element('button', 'hunt-profile-present');
    present.id = 'hunt-profile-present';
    present.type = 'button';
    present.hidden = true;
    const art = element('span', 'hunt-profile-gift');
    art.innerHTML = `<span class="hunt-gift-art hunt-pattern-snow" style="--wrap:#4e8fb8;--wrap2:#2a5f82;--ribbon:#f5d47a" aria-hidden="true"><span class="hunt-gift-ribbon-v"></span><span class="hunt-gift-ribbon-h"></span><span class="hunt-gift-bow"></span></span>`;
    const tag = element('span', 'hunt-profile-tag', '');
    tag.id = 'hunt-profile-tag';
    present.append(art, tag);
    present.addEventListener('click', async event => {
      event.preventDefault();
      event.stopPropagation();
      if (huntFound('profile')) return;
      present.disabled = true;
      const result = await claimPresent('profile', { game: 'profile', name: getHandle() });
      present.disabled = false;
      if (result?.ok) paintUI();
    });
    overlay.append(canvas, present);
    // The frost canvas and the found present let clicks reach the summary,
    // so the avatar still opens the account menu. Only the unclaimed present
    // button stops propagation while it is waiting to be collected.
    summary.append(overlay);
  }
  return overlay;
}

function paintFrostCanvas(canvas) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width, h = canvas.height;
  ctx.globalCompositeOperation = 'source-over';
  ctx.clearRect(0, 0, w, h);
  const grad = ctx.createRadialGradient(w * .35, h * .3, 4, w * .5, h * .5, w * .7);
  grad.addColorStop(0, 'rgba(244,252,255,.94)');
  grad.addColorStop(.55, 'rgba(200,230,248,.9)');
  grad.addColorStop(1, 'rgba(150,198,226,.88)');
  ctx.fillStyle = grad;
  ctx.beginPath(); ctx.arc(w / 2, h / 2, w / 2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.65)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 7; i += 1) {
    ctx.beginPath();
    const x = (i * 17 + 8) % w, y = (i * 29 + 12) % h;
    ctx.moveTo(x - 10, y - 4); ctx.lineTo(x + 12, y + 6);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,255,255,.7)';
  for (let i = 0; i < 26; i += 1) {
    const x = (i * 47 + 13) % w, y = (i * 31 + 7) % h;
    ctx.beginPath(); ctx.arc(x, y, 1.4 + (i % 3), 0, Math.PI * 2); ctx.fill();
  }
}

function frostCellAt(event, canvas) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / Math.max(1, rect.width)));
  const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / Math.max(1, rect.height)));
  return { x, y, cell: Math.min(3, Math.floor(y * 4)) * 4 + Math.min(3, Math.floor(x * 4)) };
}

function wipeFrost(event) {
  const canvas = document.getElementById('hunt-profile-frost');
  if (!canvas || canvas.hidden) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (event.cancelable && event.pointerType !== 'mouse') event.preventDefault();
  const { x, y, cell } = frostCellAt(event, canvas);
  const scaleX = canvas.width, scaleY = canvas.height;
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  const r = Math.max(18, canvas.width * .23);
  const g = ctx.createRadialGradient(x * scaleX, y * scaleY, 2, x * scaleX, y * scaleY, r);
  g.addColorStop(0, 'rgba(0,0,0,.96)');
  g.addColorStop(.65, 'rgba(0,0,0,.7)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x * scaleX, y * scaleY, r, 0, Math.PI * 2); ctx.fill();
  // Erase between the previous point and this one so quick swipes clear a clean path.
  if (frostLastCell >= 0 && frostLastCell !== cell) {
    const px = event.movementX ? x * scaleX - event.movementX * 2 : x * scaleX;
    const py = event.movementY ? y * scaleY - event.movementY * 2 : y * scaleY;
    ctx.beginPath(); ctx.arc(px, py, r * .85, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
  frostCellsCleared.add(cell);
  frostLastCell = cell;
  if (frostCellsCleared.size >= 7) {
    profileCleared = true;
    paintOverlayState();
  }
}

function ensureFrostBinding() {
  if (frostBound) return;
  frostBound = true;
  const canvas = document.getElementById('hunt-profile-frost');
  if (!canvas) return;
  let down = false;
  canvas.addEventListener('pointerdown', event => {
    if (canvas.hidden) return;
    down = true;
    try { canvas.setPointerCapture?.(event.pointerId); } catch {}
    wipeFrost(event);
  });
  canvas.addEventListener('pointermove', event => {
    if (canvas.hidden) return;
    if (event.pointerType === 'mouse' || down) wipeFrost(event);
  });
  const stop = () => { down = false; frostLastCell = -1; };
  canvas.addEventListener('pointerup', stop);
  canvas.addEventListener('pointercancel', stop);
  canvas.addEventListener('pointerleave', () => { if (!down) frostLastCell = -1; });
  canvas.addEventListener('touchmove', event => {
    // Touch devices that do not provide pointer events still clear the frost.
    if (canvas.hidden) return;
    const touch = event.touches[0];
    if (!touch) return;
    wipeFrost({ clientX: touch.clientX, clientY: touch.clientY, pointerType: 'touch', cancelable: true, preventDefault() {} });
  }, { passive: false });
}

function paintOverlayState() {
  const overlay = document.getElementById('hunt-profile-overlay');
  if (!overlay) return;
  if (huntComplete()) { overlay.hidden = true; return; }
  const canvas = document.getElementById('hunt-profile-frost');
  const present = document.getElementById('hunt-profile-present');
  const fallback = document.getElementById('hunt-profile-fallback');
  const buddy = document.getElementById('account-buddy');
  const signedIn = hasIdentity();
  const found = huntFound('profile');
  const active = hunt.active;
  const show = found || (active && presentUnlocked('profile'));
  overlay.hidden = !show;
  if (fallback) {
    const narrow = Boolean(window.matchMedia?.('(max-width: 380px)').matches);
    const buddyShown = !narrow && buddy && !buddy.hidden && buddy.childNodes.length > 0;
    fallback.hidden = !signedIn || Boolean(buddyShown);
    fallback.textContent = signedIn ? (Array.from(getHandle() || '?')[0] || '?').toUpperCase() : '?';
  }
  if (!show) return;
  const tag = document.getElementById('hunt-profile-tag');
  if (tag) tag.textContent = getHandle() || 'You';
  if (found) {
    profileCleared = true;
    canvas.hidden = true;
    present.hidden = false;
    present.classList.add('is-visible', 'is-found');
    present.style.pointerEvents = 'none';
    present.tabIndex = -1;
    present.setAttribute('aria-hidden', 'true');
    present.setAttribute('aria-label', `Found — ${getHandle() || 'yours'} on the gift tag`);
  } else if (profileCleared) {
    canvas.hidden = true;
    present.hidden = false;
    present.classList.add('is-visible');
    present.classList.remove('is-found');
    present.style.pointerEvents = '';
    present.tabIndex = 0;
    present.removeAttribute('aria-hidden');
    present.setAttribute('aria-label', `A present for ${getHandle() || 'you'} — click to collect`);
  } else {
    canvas.hidden = false;
    present.hidden = true;
    present.classList.remove('is-visible');
    present.style.pointerEvents = '';
    present.tabIndex = 0;
    present.removeAttribute('aria-hidden');
    // Keep erased frost when returning to the page, but repaint if the canvas was reset.
    if (!canvas.dataset.painted || canvas.dataset.owner !== ownerStamp()) {
      paintFrostCanvas(canvas);
      canvas.dataset.painted = '1';
      canvas.dataset.owner = String(ownerStamp());
    }
  }
}

function ownerStamp() {
  try { return getHandle() || 'guest'; } catch { return 'guest'; }
}

function renderProfileFrost() {
  const overlay = ensureProfileOverlay();
  if (!overlay) return;
  ensureFrostBinding();
  // Rebind canvas listeners if paintUI rebuilt the header (it does not normally).
  paintOverlayState();
}

/* ── Lost and Found search card ────────────────────────────────────────── */

export function huntSearchMatch(query) {
  const q = String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return false;
  return /\b(presents?|gifts?)\b/.test(q) || /lost\s*(?:and|&)?\s*found/.test(q);
}

export function huntSearchCard(filter, category) {
  if (huntComplete()) return null;
  if (!huntSearchMatch(filter)) return null;
  if (!huntFound('search') && !presentUnlocked('search')) return null;
  // The hidden card belongs to the public library search; even a category filter
  // keeps it visible so "present" always finds the surprise.
  const card = element('button', 'card hunt-search-card');
  card.type = 'button';
  card.id = 'hunt-search-present';
  card.dataset.huntSearch = 'present';
  const found = huntFound('search');
  card.classList.toggle('is-found', found);
  const preview = element('span', 'game-preview hunt-search-preview');
  const art = element('span', 'hunt-search-art');
  art.innerHTML = `<span class="hunt-gift-art hunt-pattern-candy" style="--wrap:#34764f;--wrap2:#1b4b2f;--ribbon:#f5f5dc" aria-hidden="true"><span class="hunt-gift-ribbon-v"></span><span class="hunt-gift-ribbon-h"></span><span class="hunt-gift-bow"></span></span>`;
  preview.append(art);
  const text = element('span', 'text');
  text.append(element('span', 'name', found ? 'Present — found' : 'Present'));
  text.append(element('span', 'detail', found
    ? 'Found in Lost and Found.'
    : 'A wrapped present. Click to open it.'));
  card.append(preview, text);
  card.addEventListener('click', async () => {
    if (huntFound('search')) {
      options.toast?.('That present is already home.');
      window.dispatchEvent(new CustomEvent('bored:hunt-open'));
      return;
    }
    card.disabled = true;
    const result = await claimPresent('search', { game: 'library' });
    card.disabled = false;
    if (result?.ok) {
      card.classList.add('is-found');
      const nameEl = card.querySelector('.name');
      const detailEl = card.querySelector('.detail');
      if (nameEl) nameEl.textContent = 'Present — found';
      if (detailEl) detailEl.textContent = 'Found in Lost and Found.';
    }
  });
  return card;
}

function renderSearchCardIfOpen() {
  // If the library is currently showing search results, let the view rebuild the
  // card's found state without forcing any navigation.
  const q = document.getElementById('q');
  const grid = document.getElementById('grid');
  if (!q || !grid) return;
  const card = document.getElementById('hunt-search-present');
  if (!card) return;
  if (huntComplete()) { card.remove(); return; }
  if (!huntSearchMatch(q.value)) return;
  const found = huntFound('search');
  card.classList.toggle('is-found', found);
  const nameEl = card.querySelector('.name');
  const detailEl = card.querySelector('.detail');
  if (nameEl) nameEl.textContent = found ? 'Present — found' : 'Present';
  if (detailEl) detailEl.textContent = found ? 'Found in Lost and Found.' : 'A wrapped present. Click to open it.';
}

/* ── Mancala present in the card leaderboard preview ─────────────────── */

// The present hides inside the preview leaderboard that opens when a player
// hovers (or focuses) the top player on the Mancala library card.
export function mancalaPreviewPresent() {
  if (huntComplete()) return null;
  const found = huntFound('mancala');
  const unlocked = presentUnlocked('mancala');
  if (!found && !(hunt.active && unlocked)) return null;
  const btn = element('button', `hunt-mancala-present${found ? ' is-found' : ''}`);
  btn.type = 'button';
  btn.id = 'hunt-mancala-present';
  btn.title = found ? 'Present found' : 'What is this?';
  btn.setAttribute('aria-label', found
    ? 'Mancala present — found'
    : 'A small present in the Mancala top players list — click to collect');
  btn.innerHTML = `<span class="hunt-mancala-gift hunt-gift-art hunt-pattern-dots" style="--wrap:#7a4a2b;--wrap2:#4b2b17;--ribbon:#f0c36a" aria-hidden="true"><span class="hunt-gift-ribbon-v"></span><span class="hunt-gift-ribbon-h"></span><span class="hunt-gift-bow"></span></span><span class="hunt-mancala-label">${found ? 'Present found' : 'A small present'}</span>`;
  if (found) { btn.disabled = true; return btn; }
  btn.addEventListener('click', async event => {
    event.preventDefault();
    event.stopPropagation();
    if (btn.disabled) return;
    btn.disabled = true;
    const result = await claimPresent('mancala', { game: 'mancala', entry: 'last' });
    if (!result?.ok) btn.disabled = false;
  });
  return btn;
}

function renderMancalaPreviewPresent() {
  for (const slot of document.querySelectorAll('[data-hunt-mancala-slot]')) {
    slot.replaceChildren();
    const present = mancalaPreviewPresent();
    if (present) slot.append(present);
    slot.hidden = !present;
  }
}

/* ── Together present overlay ──────────────────────────────────────────── */

let togetherMatch = null;

export function setTogetherMatch(match) {
  // Called when a Bored Together match starts/loads and when it closes.
  const id = match?.id || match?.match?.id || match?.matchId || null;
  togetherMatch = id ? String(id) : null;
  paintTogetherPresent();
}

function paintTogetherPresent() {
  const host = document.getElementById('player');
  if (!host) return;
  let btn = document.getElementById('hunt-together-present');
  const show = Boolean(togetherMatch) && hunt.active && !huntComplete() && presentUnlocked('together') && !huntFound('together');
  if (!show) {
    if (btn) btn.remove();
    return;
  }
  if (!btn) {
    btn = element('button', 'hunt-together-present');
    btn.id = 'hunt-together-present';
    btn.type = 'button';
    btn.innerHTML = `<span class="hunt-gift-art hunt-pattern-sheen" style="--wrap:#b82045;--wrap2:#7b102d;--ribbon:#7ee0d3" aria-hidden="true"><span class="hunt-gift-ribbon-v"></span><span class="hunt-gift-ribbon-h"></span><span class="hunt-gift-bow"></span></span><span class="hunt-together-label">A present beside the board</span>`;
    btn.addEventListener('click', async event => {
      event.stopPropagation();
      if (!togetherMatch) return;
      btn.disabled = true;
      const result = await claimPresent('together', { game: 'together', match_id: togetherMatch });
      btn.disabled = false;
      if (result?.ok) { togetherMatch = null; paintUI(); }
    });
    host.append(btn);
  }
  btn.hidden = false;
}

function clearTogetherPresent() {
  togetherMatch = null;
  document.getElementById('hunt-together-present')?.remove();
}

/* ── Initialization and API ────────────────────────────────────────────── */

export function initHunt(opts = {}) {
  options = opts || {};
  huntEntered = Boolean(readStored(ENTERED_KEY, false));
  if (!ui) {
    ui = { section: buildHuntPage() };
    const loc = document.getElementById('leaderboard');
    if (loc?.parentNode) loc.parentNode.insertBefore(ui.section, loc);
    else document.getElementById('hub')?.append(ui.section);
  }
  if (!authListenerBound) {
    authListenerBound = true;
    window.addEventListener('bored:identity', () => {
      const enteredBefore = huntEntered;
      if (hasIdentity()) huntEntered = Boolean(readStored(ENTERED_KEY, false));
      else { huntEntered = false; removeStored(ENTERED_KEY); }
      sessions.clear();
      sessionFlights.clear();
      profileCleared = false;
      boLifted = false;
      frostCellsCleared = new Set();
      frostLastCell = -1;
      // Drop the previous account's private progress before repainting, and
      // invalidate any state read that was already in flight.
      stateGeneration += 1;
      loadFlight = null;
      lastStateAt = 0;
      hunt = { ...hunt, found: {}, found_count: 0, has_badge: false, completed_at: null, leaderboard: [], total_found: 0, completed_players: 0, loaded: false };
      if (!hasIdentity()) applyGuestHunt();
      paintUI();
      void refreshHunt({ force: true }).then(async () => {
        if (!hasIdentity()) return;
        // Presents found as a guest move to the account that signs in here.
        await mergeGuestHunt();
        if (!hasIdentity()) return;
        // A guest who entered through the footprints keeps that first present
        // when they sign in from the Gift Hunt page.
        if (enteredBefore && hunt.active && !huntFound('storm')) {
          const result = await claimPresent('storm', { game: 'home' }, { silent: true });
          if (result?.ok) paintUI();
        }
      });
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && ui?.section && !ui.section.hidden) void refreshHunt();
    });
    window.addEventListener('resize', () => { if (ui?.section && !ui.section.hidden) paintOverlayState(); });
    window.addEventListener('bored:buddy-rendered', () => paintOverlayState());
    window.addEventListener('bored:hunt-open', () => {
      markHuntEntered();
      window.dispatchEvent(new CustomEvent('bored:navigate', { detail: { page: 'gift-hunt' } }));
    });
  }
  if (!hasIdentity()) applyGuestHunt();
  paintUI();
  void refreshHunt();
  try { loadMedals?.(); } catch {}
  return {
    open() {
      // A direct #gift-hunt link cannot skip the footprints on a fresh visit.
      if (!huntEntered && huntFoundCount() === 0) {
        const goHome = () => window.dispatchEvent(new CustomEvent('bored:navigate', { detail: { page: 'home' } }));
        if (typeof queueMicrotask === 'function') queueMicrotask(goHome);
        else setTimeout(goHome, 0);
        return;
      }
      if (ui?.section) { ui.section.hidden = false; paintUI(); void refreshHunt(); }
    },
    close() { if (ui?.section) ui.section.hidden = true; },
    refresh: refreshHunt,
    claimPresent, preparePresent, setTogetherMatch, clearTogetherPresent, paintTogetherPresent
  };
}

export function getHuntUI() { return ui?.section || null; }

/* ── F-14 helper for main.js ───────────────────────────────────────────── */

export function renderF14Marker(visible) {
  const player = document.getElementById('player');
  if (!player) return;
  let marker = document.getElementById('hunt-f14-marker');
  if (!visible || huntComplete()) { marker?.remove(); return; }
  if (!marker) {
    marker = element('div', 'hunt-f14-marker');
    marker.id = 'hunt-f14-marker';
    marker.setAttribute('aria-hidden', 'true');
    marker.innerHTML = '<span class="hunt-f14-pip"></span><span class="hunt-f14-label">Present carrier</span>';
    player.append(marker);
  }
  marker.hidden = false;
}
