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

test('quests: the board keeps Poké TD\'s missions and rewards, adds Pokédoku\'s dailies, and only the login is claimed', async () => {
  const { questRows, QUEST_TABS } = await load('hub/poke-center-collection.js');
  const { DOKU, DOKU_MODES } = await load('hub/rewards.js');
  const { DAILY_REWARD, WEEKLY_REWARD } = await load('hub/td.js');
  const { STARTER_MISSIONS } = await load('hub/gacha.js');
  const p = {
    active: true, doku: { done: { doku: true, inverse: false, shiny: false } },
    gachaState: { login: false, missions: { pull: true } },
    td: { daily: [{ id: 'clear', label: 'Clear any stage', done: true }, { id: 'star3', label: '3-star a stage', done: false }], dailyAll: false,
      weekly: [{ id: 'boss5', label: 'Beat the boss', done: false, have: 2, need: 5 }], weeklyAll: false },
    trophyList: [{ id: 'doku-first', game: 'pokedoku', name: 'Pokédoku: first daily', tier: 'S', have: 1, need: 1, done: true }]
  };
  const rows = questRows(p);
  for (const r of rows) assert.ok(QUEST_TABS.some(([id]) => id === r.group), r.id);
  const doku = rows.filter(r => r.game === 'pokedoku' && r.group === 'daily');
  assert.equal(doku.length, DOKU_MODES.length);
  assert.ok(doku.every(r => JSON.stringify(r.reward) === JSON.stringify(DOKU.daily)), 'no new rewards for Pokédoku rows');
  assert.deepEqual(rows.find(r => r.id === 'td-clear').reward, DAILY_REWARD);
  assert.deepEqual(rows.find(r => r.id === 'wk-boss5').reward, WEEKLY_REWARD);
  assert.equal(rows.find(r => r.id === 'wk-boss5').game, 'poke-idle', 'the boss mission goes to Poké Idle');
  assert.equal(rows.filter(r => r.group === 'starter').length, STARTER_MISSIONS.length);
  assert.deepEqual(rows.filter(r => r.claim).map(r => r.id), ['login']);
  // Every row that isn't done has a game to go to.
  assert.ok(rows.every(r => r.game));
  assert.ok(!questRows({ ...p, gachaState: { ...p.gachaState, login: true } }).some(r => r.claim));
});
