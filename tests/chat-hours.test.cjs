'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('chat is closed 7:40 AM to 3:25 PM on weekdays only', async () => {
  const { chatClosed } = await import('../src/hub/chat-hours.js');
  const utc = iso => new Date(iso);
  // Monday 2026-11-30, winter (EST, UTC-5).
  assert.equal(chatClosed(utc('2026-11-30T12:39:00Z')), false, 'Monday 7:39 AM is open');
  assert.equal(chatClosed(utc('2026-11-30T12:40:00Z')), true, 'Monday 7:40 AM is closed');
  assert.equal(chatClosed(utc('2026-11-30T20:24:00Z')), true, 'Monday 3:24 PM is still closed');
  assert.equal(chatClosed(utc('2026-11-30T20:25:00Z')), false, 'Monday 3:25 PM opens');
  assert.equal(chatClosed(utc('2026-11-30T06:00:00Z')), false, 'Monday 1:00 AM is open');
  // Friday 2026-12-04 and the weekend.
  assert.equal(chatClosed(utc('2026-12-04T12:40:00Z')), true, 'Friday 7:40 AM is closed');
  assert.equal(chatClosed(utc('2026-12-04T20:24:00Z')), true, 'Friday 3:24 PM is still closed');
  assert.equal(chatClosed(utc('2026-12-05T17:00:00Z')), false, 'Saturday noon is open');
  assert.equal(chatClosed(utc('2026-12-06T13:00:00Z')), false, 'Sunday 8:00 AM is open');
  assert.equal(chatClosed(utc('2026-12-07T12:40:00Z')), true, 'Monday 7:40 AM is closed again');
  // Summer (EDT, UTC-4) keeps the same local hours.
  assert.equal(chatClosed(utc('2026-07-15T11:39:00Z')), false, '7:39 AM EDT on a Wednesday is open');
  assert.equal(chatClosed(utc('2026-07-15T11:40:00Z')), true, '7:40 AM EDT on a Wednesday is closed');
  assert.equal(chatClosed(utc('2026-07-15T19:25:00Z')), false, '3:25 PM EDT on a Wednesday opens');
});

test('chat hours report when the toggle next changes state', async () => {
  const { chatHoursChangeIn } = await import('../src/hub/chat-hours.js');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T12:39:00Z')), 60000, 'one minute to 7:40 AM');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T20:24:00Z')), 60000, 'one minute to 3:25 PM');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T20:25:00Z')), 975 * 60000, 'Monday 3:25 PM waits for Tuesday 7:40 AM');
  assert.equal(chatHoursChangeIn(new Date('2026-12-04T20:25:00Z')), (2 * 1440 + 975) * 60000, 'Friday 3:25 PM waits for Monday 7:40 AM');
  assert.equal(chatHoursChangeIn(new Date('2026-12-05T17:00:00Z')), ((24 - 12) * 60 + 1440 + 460) * 60000, 'Saturday noon waits for Monday 7:40 AM');
  assert.equal(chatHoursChangeIn(new Date('2026-12-06T13:00:00Z')), ((24 - 8) * 60 + 460) * 60000, 'Sunday 8:00 AM waits for Monday 7:40 AM');
});
