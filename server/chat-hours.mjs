// Chat is closed during the school day: 7:40 AM to 3:25 PM Detroit time on weekdays.
// The page applies the same rule; the server repeats it so a wrong browser clock or a
// cached bundle cannot hold a peer slot outside those hours.
const ZONE = 'America/Detroit';
const CLOSED_FROM = 7 * 60 + 40;
const CLOSED_UNTIL = 15 * 60 + 25;
const WEEKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

export function chatClosed(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date).map(p => [p.type, p.value]));
  const minute = Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60;
  return WEEKDAYS.has(parts.weekday) && minute >= CLOSED_FROM && minute < CLOSED_UNTIL;
}
