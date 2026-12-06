export function initialPreference(existing, legacy) {
  return typeof existing === 'boolean' ? existing : legacy === true;
}
export function presencePaths(uid, sid, handle) {
  const account = typeof handle === 'string';
  const entries = { ['presence/' + (account ? 'accounts' : 'guests') + '/' + uid + '/' + sid]: true };
  if (account) entries['presence/names/' + uid + '/' + sid] = handle;
  return { entries, removals: Object.fromEntries(Object.keys(entries).map(path => [path, null])) };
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
