// Shared calendar helpers: the Detroit day, the day's shared seed, and streaks.

// The day rolls over at midnight in Detroit (Eastern Time) wherever the player
// is; Intl applies the daylight-saving shifts for free. The formatter is built
// once and cached on the function, which keeps it self-contained.
export function dailyDate(now = new Date()) {
  dailyDate.day ||= new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit'
  });
  return dailyDate.day.format(now);
}

// One shared seed for anything that generates a board, so the first run of a day
// plays out the same for everyone. The hub injects it into every game as
// `window.__boredSeed = { date, seed, code }`; games that seed themselves (DEEP)
// derive exactly this value from the date, so the two always agree.
export function seedNumber(date) {
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < date.length; i++) {
    hash ^= date.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash >>> 0;
}

export function seedCode(seed) {
  return (seed >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 6);
}

/**
 * Consecutive days with a verified activity.
 *
 * `dates` are days (`YYYY-MM-DD`), `today` is the current day. A streak that
 * ran through yesterday is still alive while today is outstanding, so today
 * only has to be complete for the streak to have grown — not for it to survive.
 * Everything is self-contained because the test suite extracts this function
 * body and runs it on its own.
 */
export function dailyStreak(dates, today) {
  const back = (date, days) => {
    const at = new Date(date + 'T00:00:00Z');
    at.setUTCDate(at.getUTCDate() + days);
    return at.toISOString().slice(0, 10);
  };
  const done = new Set(dates);
  const sorted = [...done].sort();
  let best = 0;
  let run = 0;
  for (let i = 0; i < sorted.length; i++) {
    run = i > 0 && sorted[i] === back(sorted[i - 1], 1) ? run + 1 : 1;
    if (run > best) best = run;
  }
  const yesterday = back(today, -1);
  const start = done.has(today) ? today : (done.has(yesterday) ? yesterday : null);
  let current = 0;
  for (let cursor = start; cursor && done.has(cursor); cursor = back(cursor, -1)) current++;
  return { current, best };
}
