/* bests, medals and the ghost flag.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $ } from './00-core.js';

/* ── persistence: IndexedDB first, localStorage as the mirror ────────────────
   Bests, medals and the ghost flag live in IndexedDB and are mirrored in
   `saved`, so the game can read them synchronously. If IndexedDB is blocked
   (some embeds do) the same values are kept through localStorage; if both are
   blocked the game plays without saved data and never complains. */
const DATA = 'bored.trackbound';
const saved = { best: {}, medals: {}, ghost: true, mute: false, freeplay: null, parkSwept: false, daily: {}, custom: [] };
// The hub rotates trackbound.* local mirrors when an account changes. IndexedDB
// remains a fast cache, but must not reassign the previous player's trophies.
const PROFILE_DATA = new Set(['best', 'medals', 'freeplay', 'parkSwept', 'daily', 'custom']);
let playerScope = null;
let db = null;

function persist(name) {
  if (db) {
    try { db.transaction('kv', 'readwrite').objectStore('kv').put({ key: name, value: saved[name] }, name); }
    catch (error) { /* the localStorage mirror below keeps the copy */ }
  }
  try { localStorage.setItem(DATA + '.' + name, JSON.stringify(saved[name])); } catch (error) {}
}

function startSaved(onLoaded) {
  // An authenticated Bored account already has its own localStorage mirror.
  // Never restore personal records from the browser-wide IndexedDB cache over
  // that mirror: another signed-in player may have used this browser.
  try { playerScope = localStorage.getItem('bored.player.active') || null; } catch {}
  try {
    for (const name of ['best', 'medals', 'ghost', 'freeplay', 'parkSwept', 'daily', 'custom']) {
      const raw = localStorage.getItem(DATA + '.' + name);
      if (raw) { const parsed = JSON.parse(raw); if (parsed) saved[name] = parsed; }
    }
    localStorage.removeItem(DATA + '.tracks');
  } catch (error) { /* storage is blocked in this frame */ }

  const settle = () => { if (onLoaded) onLoaded(); };
  const useLocal = () => { db = null; settle(); };
  let factory = null;
  try { factory = window.indexedDB; } catch (error) { factory = null; }
  let request = null;
  if (factory) {
    try { request = factory.open(DATA, 1); } catch (error) { request = null; }
  }
  if (!request) { useLocal(); return; }
  request.onupgradeneeded = () => { try { request.result.createObjectStore('kv'); } catch (error) {} };
  request.onerror = useLocal;
  request.onblocked = useLocal;
  request.onsuccess = () => {
    db = request.result;
    db.onversionchange = () => { db = null; };
    try {
      const all = db.transaction('kv').objectStore('kv').getAll();
      all.onsuccess = () => {
        for (const record of all.result || []) {
          if (record && typeof record.key === 'string' && record.key in saved &&
              record.value !== undefined && record.value !== null &&
              !(playerScope && PROFILE_DATA.has(record.key))) {
            saved[record.key] = record.value;
          }
        }
        settle();
      };
      all.onerror = () => settle();
    } catch (error) { db = null; settle(); }
  };
}

/* The daily ribbon is a new road every morning, so its record is filed under the
   day. Keeping it in `saved.best` under the single id "daily" meant a slow run
   on a hard layout was compared against yesterday's fast one on a different
   road, and the older ghost was never replaced. Fourteen days are kept: enough
   for a streak to be read off them, small enough to stay a tiny record. */
const DAILY_KEEP = 14;
const pad2 = value => String(value).padStart(2, '0');

// The hub injects the Detroit day every game document shares; a document opened
// on its own still gets a date so the daily works in isolation.
function seedDate() {
  const injected = window.__boredSeed && window.__boredSeed.date;
  if (typeof injected === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(injected)) return injected;
  const now = new Date();
  return now.getFullYear() + '-' + pad2(now.getMonth() + 1) + '-' + pad2(now.getDate());
}
function dailyRecord(day) {
  return (saved.daily && saved.daily[day]) || null;
}
// Day arithmetic on the date string, so a timezone shift mid-streak cannot
// invent or lose a day.
const shiftDay = (day, step) => {
  const at = new Date(day + 'T00:00:00Z');
  at.setUTCDate(at.getUTCDate() + step);
  return at.toISOString().slice(0, 10);
};
function dailyStreak() {
  const days = new Set(Object.keys(saved.daily || {}));
  const today = seedDate();
  const yesterday = shiftDay(today, -1);
  // An unplayed today does not break a streak that ran through yesterday.
  const start = days.has(today) ? today : days.has(yesterday) ? yesterday : null;
  let current = 0;
  for (let cursor = start; cursor && days.has(cursor); cursor = shiftDay(cursor, -1)) current++;
  let best = 0;
  for (const day of days) {
    let run = 1;
    for (let cursor = day; days.has(shiftDay(cursor, -1)); cursor = shiftDay(cursor, -1)) run++;
    if (run > best) best = run;
  }
  return { current, best, played: days.size };
}
function saveDaily(day, record) {
  if (!saved.daily) saved.daily = {};
  saved.daily[day] = record;
  const days = Object.keys(saved.daily).sort();
  for (const old of days.slice(0, Math.max(0, days.length - DAILY_KEEP))) delete saved.daily[old];
  persist('daily');
}

// ── exports
export { dailyRecord, dailyStreak, persist, playerScope, saveDaily, saved, seedDate, startSaved };
