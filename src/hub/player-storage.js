// Switch the legacy unprefixed game keys as one profile whenever an account changes.
// Games read/write several of these keys directly inside their srcdoc iframe, so
// changing only the hub's localStorage helper would leave scores shared.
const ACTIVE = 'bored.player.active';
const CACHE = 'bored.player.cache.';
const PENDING = 'bored.player.signup.';

// The keys that follow the player to their other devices. localStorage is still
// what the games read and write; this is the list `src/hub/storage-sync.js`
// copies to the account, so a new browser — or the next domain — starts from
// the same saves, resumes, records and streaks.
//
// Everything a game owns belongs here except the session and the things that
// describe this browser or this visit (analytics, presence, chat seen marks,
// announcement votes, Together dismissals, invites, claim prompts). Those are
// re-earned or re-read on every load, so syncing them would only spread one
// device's incidental state to the others.
export const SYNC_PREFIXES = Object.freeze([
  'bored.resume.',
  // Trackmania: best times, medals, daily times, ghosts and the custom tracks.
  'bored.trackbound.', 'bored.paper-minecraft.', 'bored.territory.warfront.',
  'bored.relic-song.', 'bored.wallbound.', 'bored.iron-tide.', 'bored.risk.',
  'bored.skatepark3d.', 'bored.squaretato.', 'bored.water-sort.', 'bored.duck-life.',
  'bored.photo-puzzle.', 'bored.ballistic-chickens.', 'bored.puzzle-box.',
  'bored.ink-claim.', 'bored.poke-idle.', 'bored.civlite.', 'bored.pokedoku.',
  'bored.shotgun.', 'bored.magma.', 'bored.hunt.', 'bored.cast-net.',
  'bored.thornfjord.', 'bored.lights-out.', 'bored.quickdraw.', 'bored.downhill-mayhem.',
  'bored.block-blast.', 'bored.breakout.', 'bored.scrabble.', 'bored.corner.',
  'bored.sudoku.', 'bored.ticket-to-ride.', 'bored.solitaire.', 'bored.magma-storm.',
  'bored.shotgun-roulette.', 'bored.poke-gacha.', 'bored.poke-center.', 'bored.ui.',
  'bored.library.', 'bored.high.', 'bored.best.', 'bored.daily.', 'bored.weekly.',
  'bored.synced.'
]);

// Never sent to an account, even though their prefix matches: this module's own
// bookkeeping, a storage probe, and Iron Tide's login for its own server. A
// token or a password in the arcade's database would be a leak, not a save.
const NEVER_SYNC = new Set([
  'bored.synced.storage',
  'bored.duck-life.storage-probe',
  'bored.iron-tide.token', 'bored.iron-tide.user', 'bored.iron-tide.guest',
  'bored.iron-tide.relay', 'bored.iron-tide.owner', 'bored.iron-tide.at',
  'bored.iron-tide.sync.v1'
]);
// Audit explicit game keys before adding them. Legacy keys retain their local
// names; only their account-storage row names need the server's "bored." prefix.
const PORTABLE_EXACT = new Set([
  'bored.bored-slots.record.v1', 'bored.bo-kingdom.save.v1', 'bored.vertex.progress.v1', 'bored.pinboard-agency.won', 'bored.pinboard-agency.best.v1',
  'bored.territory.daily', 'bored.lumen-swarm.bestWave', 'pulseRunner.save.v1', 'deep.best',
  'bored.boxhead-bash.best', 'bored.boxhead-bash.level',
  'bored.wordlinker.best.easy', 'bored.wordlinker.best.medium', 'bored.wordlinker.best.hard',
  // Same-origin F-14's mission editor draft, not its login, publisher ID or telemetry.
  'f14.community.draft.v1', 'candy-kart-settings',
  'dungeon-deal.save.v1', 'snake.bestScore', 'pacHi', 'voidrunner_best', 'simonBest',
  'minesweeper_scores', 'scHi', 'breakout_hi_pro', 'tetris-high-score'
]);
const LEGACY_ROW = 'bored.synced.legacy.';
const legacyKey = key => /^(?:gameboy\.save\.[a-z0-9]+(?:-[a-z0-9]+)?)$/.test(key) ||
  (PORTABLE_EXACT.has(key) && !key.startsWith('bored.'));
export const cloudStorageKey = key => legacyKey(key) ? LEGACY_ROW + key : key;
export function localStorageKey(key) {
  if (typeof key !== 'string') return null;
  if (key.startsWith(LEGACY_ROW)) {
    const local = key.slice(LEGACY_ROW.length);
    return legacyKey(local) ? local : null;
  }
  return isSyncableKey(key) && !legacyKey(key) ? key : null;
}

const NEVER_SYNC_PREFIXES = Object.freeze(['bored.relic-song.test.', 'bored.poke-idle.test']);

/** Whether one key is part of the player's cross-device profile. */
export function isSyncableKey(key) {
  if (typeof key !== 'string' || !key) return false;
  if (NEVER_SYNC.has(key) || key.startsWith(LEGACY_ROW)) return false;
  if (NEVER_SYNC_PREFIXES.some(prefix => key.startsWith(prefix))) return false;
  return legacyKey(key) || PORTABLE_EXACT.has(key) || SYNC_PREFIXES.some(prefix => key.startsWith(prefix));
}

// Keys that belong to the player on this browser even though they do not travel:
// the hub already keeps the library and the wallet on `player_state`.
const PLAYER_ONLY_EXACT = new Set([
  'bored.library', 'bored.favoriteEvents', 'bored.wallet', 'bored.hunt', 'bored.invite'
]);
const PLAYER_ONLY_PREFIXES = Object.freeze(['bored.invite.']);

// `bored.resume.` is a game in progress, so it belongs to the player who left it:
// switching accounts must not hand the next player a half-finished board.
function isPlayerKey(key) {
  return isSyncableKey(key) || PLAYER_ONLY_EXACT.has(key) ||
    PLAYER_ONLY_PREFIXES.some(prefix => key.startsWith(prefix));
}

/** Every value the account keeps: what storage-sync uploads. */
export function syncableSnapshot() {
  const snapshot = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isSyncableKey(key)) continue;
      const value = localStorage.getItem(key);
      if (typeof value === 'string') snapshot[key] = value;
    }
  } catch {}
  return snapshot;
}

export function capturePlayerSnapshot() {
  const snapshot = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && isPlayerKey(key)) snapshot[key] = localStorage.getItem(key);
    }
  } catch {}
  return snapshot;
}

/** The scope whose keys are live, or null before the first switch. */
export function activePlayerScope() {
  try { return localStorage.getItem(ACTIVE); } catch { return null; }
}

/** The profile this browser last parked for a scope, or null when it has none. */
export function parkedPlayerSnapshot(scope) {
  try {
    const saved = localStorage.getItem(CACHE + scope);
    return saved ? JSON.parse(saved) : null;
  } catch { return null; }
}

function put(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

function restoreSnapshot(snapshot, onlyMissing = false) {
  if (!snapshot || typeof snapshot !== 'object') return;
  for (const [key, value] of Object.entries(snapshot)) {
    if (!isPlayerKey(key) || typeof value !== 'string') continue;
    try {
      if (!onlyMissing || localStorage.getItem(key) === null) localStorage.setItem(key, value);
    } catch {}
  }
}

export function activatePlayerStorage(scope) {
  if (!scope || !/^(guest|user:[A-Za-z0-9_-]{1,128})$/.test(scope)) throw new Error('Invalid player scope.');
  let old;
  try { old = localStorage.getItem(ACTIVE); } catch { return false; }
  // First run after upgrading Bored: claim existing legacy data for the identity
  // that is *already authenticated*, or for guest if nobody is signed in.
  if (!old) return put(ACTIVE, scope);
  if (old === scope) return false;
  const snapshot = capturePlayerSnapshot();
  // Never delete scores if saving the previous account's copy failed.
  if (!put(CACHE + old, JSON.stringify(snapshot))) return false;
  try {
    for (const key of Object.keys(snapshot)) localStorage.removeItem(key);
    const saved = localStorage.getItem(CACHE + scope);
    if (saved) restoreSnapshot(JSON.parse(saved));
    localStorage.setItem(ACTIVE, scope);
  } catch {
    // Restore the previous visible state if storage is unavailable midway.
    restoreSnapshot(snapshot);
    return false;
  }
  return true;
}

export function stashPendingSignup(userId, snapshot) {
  if (userId && /^[a-f0-9-]+$/i.test(userId))
    put(PENDING + userId, JSON.stringify(snapshot));
}

/**
 * Adopt the pending signup of the account a stored session just activated at
 * boot. A signup confirmed by email can come back as a stored session rather
 * than in the confirmation link, and the switch into the account parks this
 * browser's guest profile, so that copy is adopted too when the page was on
 * guest. Signing out and back in does not lose the signup it left behind.
 */
export function adoptBootSignup(userId, previousScope) {
  if (!userId) return false;
  return adoptSignupProgress(userId, null,
    previousScope === 'guest' ? parkedPlayerSnapshot('guest') : null);
}

export function adoptSignupProgress(userId, snapshot = null, latest = null) {
  if (!userId) return false;
  try {
    const key = PENDING + userId;
    const saved = snapshot || JSON.parse(localStorage.getItem(key) || 'null');
    if (!saved) return false;
    // A guest goes on playing while the signup request is out, so the copy
    // this browser parked when the account switched in can be newer than the
    // one the form stashed. Both only fill keys the account does not have, so
    // an account's own best is never overwritten by a browser's guest play.
    restoreSnapshot(latest, true);
    restoreSnapshot(saved, true);
    localStorage.removeItem(key);
    return true;
  } catch { return false; }
}
