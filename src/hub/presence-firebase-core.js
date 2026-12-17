export function initialPreference(existing, legacy) {
  return typeof existing === 'boolean' ? existing : legacy === true;
}
export function presencePaths(uid, sid, handle) {
  const account = typeof handle === 'string';
  const entries = { ['presence/' + (account ? 'accounts' : 'guests') + '/' + uid + '/' + sid]: true };
  if (account) entries['presence/names/' + uid + '/' + sid] = handle;
  return { entries, removals: Object.fromEntries(Object.keys(entries).map(path => [path, null])) };
}
// A tab that becomes visible publishes a new session id. Its own previous marker
// moves in the same multi-path update, so one browser never leaves a second
// entry behind. Nothing outside this tab's own paths is ever touched: the rules
// only let a client delete its own nodes, so another browser's marker can never
// be cleared from here.
export function replacePresence(previous, next) {
  const write = { ...next.entries };
  for (const path of Object.keys(previous?.entries || {})) if (!(path in write)) write[path] = null;
  return write;
}
export function hideAccount(uid) {
  return {
    ['presence/preferences/' + uid]: false,
    ['presence/accounts/' + uid]: null,
    ['presence/names/' + uid]: null
  };
}
const sessions = value => value && typeof value === 'object' ?
  Object.keys(value).filter(sid => value[sid] === true) : [];
export function rosterView(accounts, guests, names) {
  const active = Object.entries(accounts || {}).filter(([,value]) => sessions(value).length);
  const guestCount = Object.values(guests || {}).filter(value => sessions(value).length).length;
  const handles = active.flatMap(([uid,value]) => {
    const name = sessions(value).map(sid => names?.[uid]?.[sid])
      .find(n => typeof n === 'string' && n.length > 0 && n.length <= 160);
    return name ? [name] : [];
  }).sort((a,b) => a.localeCompare(b));
  return { accounts: active.length, guests: guestCount, names: handles };
}

 // Time-bearing session IDs permit safe manual cleanup without adding a second
 // public presence listener or changing the Firebase rules. Legacy UUIDs remain valid.
export const PRESENCE_REFRESH_MS = 15 * 60_000;
export function presenceSessionId(now, uuid) {
  return Number.isSafeInteger(now) && now > 0 ? 't_' + now.toString(36) + '_' + uuid : uuid;
}
