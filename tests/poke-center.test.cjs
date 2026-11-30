// The Poké Center's two data modules: the equipped store (src/hub/locker.js) and the secrets list
// (src/hub/secrets.js). Both are plain ES modules, so they run in node without a browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = file => import(pathToFileURL(path.join(__dirname, '..', 'src', ...file.split('/'))).href);

test('equipped store: the latest entry per slot wins, unknown values are refused, and two devices merge', async () => {
  const { readEquipped, equip, NOTE_SKINS } = await load('hub/locker.js');
  const { mergeWallet, walletBalance } = await load('hub/rewards.js');
  let w = { v: 1, entries: { on: { at: 1 }, 'chips:login:2026-11-01': { at: 2, g: { chips: 300 } } } };
  assert.deepEqual(readEquipped(w), {});
  w = equip(w, 'note', NOTE_SKINS[1].id, { now: 1000 }).wallet;
  w = equip(w, 'note', NOTE_SKINS[2].id, { now: 2000 }).wallet;
  assert.equal(readEquipped(w).note, NOTE_SKINS[2].id);
  assert.equal(equip(w, 'note', NOTE_SKINS[2].id, { now: 3000 }).ok, false, 'the same value is not written twice');
  assert.equal(equip(w, 'note', 'neon', { now: 3000 }).ok, false);
  assert.equal(equip(w, 'spaceship', 'x', { now: 3000 }).ok, false);
  assert.equal(equip(w, 'showcase', [1, 1], { now: 3000 }).ok, false, 'no repeats in the showcase');
  assert.equal(equip(w, 'showcase', [1, 2, 3, 4], { now: 3000 }).ok, false, 'three at most');
  // Another device equips later: after a merge, either way round, its choice holds.
  const other = equip({ v: 1, entries: {} }, 'note', NOTE_SKINS[0].id, { now: 5000 }).wallet;
  assert.equal(readEquipped(mergeWallet(w, other)).note, NOTE_SKINS[0].id);
  assert.equal(readEquipped(mergeWallet(other, w)).note, NOTE_SKINS[0].id);
  // Equipping never moves a currency.
  assert.deepEqual(walletBalance(mergeWallet(w, other)), walletBalance(w));
});

test('secrets: one list, ids unique, every game a Poké Center game, and hints never give the name away', async () => {
  const { SECRETS } = await load('hub/secrets.js');
  const { POKEMON_GAMES } = await load('games/discovery.js');
  assert.equal(new Set(SECRETS.map(s => s.id)).size, SECRETS.length);
  for (const s of SECRETS) {
    assert.ok(POKEMON_GAMES.includes(s.game), s.id);
    assert.ok(s.name && s.about && s.hint && typeof s.found === 'function', s.id);
    assert.ok(!s.hint.toLowerCase().includes(s.name.toLowerCase()), s.id + ': the hint names it');
  }
});

const ctx = over => ({ cleared: {}, idleAch: {}, penguin: {}, relicBadges: {}, idleTower: 0, ...over });

test('secrets: Year 3 rows stay "Finish the story first." until Year 3 is cleared; the count matches the list', async () => {
  const { SECRETS, readSecrets } = await load('hub/secrets.js');
  const early = readSecrets(ctx({ cleared: { 1: true } }));
  assert.equal(early.length, SECRETS.length);
  for (const s of early.filter(r => SECRETS.find(x => x.id === r.id).gate === 'story')) {
    assert.equal(s.shown, 'gated');
    assert.equal(s.name, '???');
    assert.equal(s.hint, 'Finish the story first.');
  }
  // Unfound rows never show their name or description.
  for (const s of early.filter(r => !r.found)) { assert.equal(s.name, '???'); assert.equal(s.about, ''); }
  const late = readSecrets(ctx({ cleared: { 1: true, 2: true, 3: true } }));
  assert.ok(late.some(s => s.found && s.game === 'poke-idle'));
  assert.ok(late.filter(s => !s.found).every(s => s.shown === 'hint'));
});

test('secrets: a found secret that would name a hidden track stays folded until that track is open', async () => {
  const { readSecrets } = await load('hub/secrets.js');
  const seven = list => list.find(s => s.id === 'idle-seven');
  const before = seven(readSecrets(ctx({ cleared: { 1: true, 2: true, 3: true }, idleAch: { sc_seven: 1000 } })));
  assert.equal(before.found, true);
  assert.equal(before.name, '???');
  assert.ok(!/snake/i.test(before.about));
  const after = seven(readSecrets(ctx({ cleared: { 1: true, 2: true, 3: true }, idleAch: { sc_seven: 1000 }, relicBadges: { 4: 1 } })));
  assert.equal(after.name, 'Seven');
  assert.equal(after.at, 1000, 'a date the save recorded is kept');
});
