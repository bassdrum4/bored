'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('chat is closed from 7:40 AM to 3:25 PM Detroit time', async () => {
  const { chatClosed } = await import('../src/hub/chat-hours.js');
  const utc = iso => new Date(iso);
  // Winter (EST, UTC-5).
  assert.equal(chatClosed(utc('2026-11-30T12:39:00Z')), false, '7:39 AM is open');
  assert.equal(chatClosed(utc('2026-11-30T12:40:00Z')), true, '7:40 AM is closed');
  assert.equal(chatClosed(utc('2026-11-30T20:24:00Z')), true, '3:24 PM is still closed');
  assert.equal(chatClosed(utc('2026-11-30T20:25:00Z')), false, '3:25 PM opens');
  assert.equal(chatClosed(utc('2026-11-30T06:00:00Z')), false, '1:00 AM is open');
  // Summer (EDT, UTC-4) keeps the same local hours.
  assert.equal(chatClosed(utc('2026-07-15T11:39:00Z')), false, '7:39 AM EDT is open');
  assert.equal(chatClosed(utc('2026-07-15T11:40:00Z')), true, '7:40 AM EDT is closed');
  assert.equal(chatClosed(utc('2026-07-15T19:25:00Z')), false, '3:25 PM EDT opens');
});

test('chat hours report when the toggle next changes state', async () => {
  const { chatHoursChangeIn } = await import('../src/hub/chat-hours.js');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T12:39:00Z')), 60000, 'one minute to 7:40 AM');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T20:24:00Z')), 60000, 'one minute to 3:25 PM');
  assert.equal(chatHoursChangeIn(new Date('2026-11-30T20:25:00Z')), 975 * 60000, '3:25 PM waits for 7:40 AM tomorrow');
});
