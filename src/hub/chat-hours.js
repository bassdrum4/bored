// Chat opens outside school hours: closed 7:40 AM to 3:25 PM Detroit time, every day.
const ZONE = 'America/Detroit';
const CLOSED_FROM = 7 * 60 + 40;
const CLOSED_UNTIL = 15 * 60 + 25;

export const CHAT_HOURS = { closedFrom: '7:40 AM', opensAt: '3:25 PM' };

function minuteOfDay(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(date);
  const get = type => Number(parts.find(p => p.type === type)?.value || 0);
  return get('hour') * 60 + get('minute') + get('second') / 60;
}

export function chatClosed(date = new Date()) {
  const minute = minuteOfDay(date);
  return minute >= CLOSED_FROM && minute < CLOSED_UNTIL;
}

// How long until the schedule next changes state, so the toggle can flip by itself.
export function chatHoursChangeIn(date = new Date()) {
  const minute = minuteOfDay(date);
  const next = chatClosed(date) ? CLOSED_UNTIL : minute < CLOSED_FROM ? CLOSED_FROM : CLOSED_FROM + 1440;
  return Math.max(1000, Math.round((next - minute) * 60000));
}
