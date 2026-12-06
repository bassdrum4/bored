// Pure ranking helpers. The RPC exposes only ranked game slugs, not identities,
// session data or precise audience sizes. Equal ranks keep newest-first order.
//
// New releases share one 96-hour window for the badge and library pin.
export const NEW_GAME_BOOST_DAYS = 4;

export function isFeatured(slug, featuredUntil, now = Date.now()) {
  const expiry = Date.parse(featuredUntil?.[slug] || '');
  return Number.isFinite(expiry) && now < expiry;
}
const DAY = 86400000;

// Check the cached public snapshot at most once a day, after 07:07 UTC.
// Its ranking changes only on Monday; daily checks allow recovery from a failed refresh.
export function popularityCacheDay(now = Date.now()) {
  return new Date(now - (7 * 60 + 7) * 60000).toISOString().slice(0, 10);
}

export function popularityRanks(rows) {
  const ranks = new Map();
  if (!Array.isArray(rows)) return ranks;
  for (const row of rows) {
    const rank = Number(row?.ranking);
    if (typeof row?.game !== 'string' || !row.game ||
        !Number.isSafeInteger(rank) || rank < 1) continue;
    ranks.set(row.game, Math.min(ranks.get(row.game) ?? Infinity, rank));
  }
  return ranks;
}

/** A game's launch as epoch milliseconds, or 0 when it has no recorded arrival. */
export function launchTime(slug, launches) {
  const date = launches?.[slug];
  if (typeof date !== 'string') return 0;
  const at = Date.parse(date);
  return Number.isFinite(at) ? at : 0;
}

/** True while a game is still inside its post-launch boost window. */
export function isNewGame(slug, launches, now = Date.now()) {
  const at = launchTime(slug, launches);
  const age = now - at;
  return at > 0 && age >= 0 && age < NEW_GAME_BOOST_DAYS * DAY;
}

function compareLaunches(a, b, launches, now) {
  const first = isNewGame(a[0], launches, now);
  const second = isNewGame(b[0], launches, now);
  if (first !== second) return first ? -1 : 1;
  return first ? launchTime(b[0], launches) - launchTime(a[0], launches) : 0;
}

// Stable sort: only move active launches; preserve the selected sort for the rest.
export function pinNewGames(games, launches, now = Date.now()) {
  return games.sort((a,b) => compareLaunches(a,b,launches,now));
}

export function nextLaunchExpiry(launches, now = Date.now()) {
  let next = Infinity;
  for (const slug of Object.keys(launches || {})) {
    if (isNewGame(slug, launches, now)) next = Math.min(next, launchTime(slug, launches) + NEW_GAME_BOOST_DAYS * DAY);
  }
  return next;
}

// Popular: editorial pins, active launches newest first, then weekly rank.
export function sortPopularGames(games, ranks, options = {}) {
  const { launches, featuredUntil, now = Date.now() } = options;
  return games.sort((a, b) => {
    const featuredA = isFeatured(a[0], featuredUntil, now);
    const featuredB = isFeatured(b[0], featuredUntil, now);
    if (featuredA !== featuredB) return featuredA ? -1 : 1;
    const launchOrder = compareLaunches(a,b,launches,now);
    if (launchOrder) return launchOrder;
    if (isNewGame(a[0], launches, now) && isNewGame(b[0], launches, now)) return 0;
    const first = ranks?.get(a[0]) ?? Infinity;
    const second = ranks?.get(b[0]) ?? Infinity;
    return first === second ? 0 : first < second ? -1 : 1;
  });
}
