// Chat opens outside school hours: closed 7:40 AM to 3:25 PM Detroit time on weekdays.
const ZONE = 'America/Detroit';
const CLOSED_FROM = 7 * 60 + 40;
const CLOSED_UNTIL = 15 * 60 + 25;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
const DAY_ORDER = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const CHAT_HOURS = { closedFrom: '7:40 AM', opensAt: '3:25 PM' };

function detroitNow(date) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, weekday: 'short', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date).map(p => [p.type, p.value]));
  return { weekday: parts.weekday, minute: Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60 };
}

export function chatClosed(date = new Date()) {
  const { weekday, minute } = detroitNow(date);
  return WEEKDAYS.includes(weekday) && minute >= CLOSED_FROM && minute < CLOSED_UNTIL;
}

function nextOpenDelay(weekday, minute) {
  for (let day = 0; day < 8; day++) {
    if (!WEEKDAYS.includes(DAY_ORDER[(DAY_ORDER.indexOf(weekday) + day) % 7])) continue;
    const target = day === 0 ? CLOSED_FROM : CLOSED_FROM + day * 1440;
    if (target > minute) return (target - minute) * 60000;
  }
  return 7 * 1440 * 60000;
}

// How long until the schedule next changes state, so the toggle can flip by itself.
export function chatHoursChangeIn(date = new Date()) {
  const { weekday, minute } = detroitNow(date);
  const minutes = chatClosed(date) ? CLOSED_UNTIL - minute : nextOpenDelay(weekday, minute) / 60000;
  return Math.max(1000, Math.round(minutes * 60000));
}
