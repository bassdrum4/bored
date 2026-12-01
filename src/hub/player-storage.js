// Switch the legacy unprefixed game keys as one profile whenever an account changes.
// Games read/write several of these keys directly inside their srcdoc iframe, so
// changing only the hub's localStorage helper would leave scores shared.
const ACTIVE = 'bored.player.active';
const CACHE = 'bored.player.cache.';
const PENDING = 'bored.player.signup.';
const EXACT = new Set([
  'bored.library', 'bored.favoriteEvents',
  'snake.bestScore', 'pacHi', 'voidrunner_best', 'simonBest', 'minesweeper_scores',
  'bored.best.2048', 'bored.best.aim-lab.64', 'bored.best.memory',
  // The Poké Gacha wallet belongs to whoever earned it, like a best score.
  'bored.wallet'
]);
// `bored.resume.` is a game in progress, so it belongs to the player who left it:
// switching accounts must not hand the next player a half-finished board.
const isPlayerKey = key => EXACT.has(key) ||
  ['bored.daily.', 'bored.weekly.', 'bored.high.', 'bored.best.', 'bored.synced.', 'bored.resume.', 'bored.trackbound.', 'bored.invite.', 'bored.hunt.'].some(prefix => key.startsWith(prefix));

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
