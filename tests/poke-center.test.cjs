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
    // The Thaw grunt's hint is its name on purpose: the line itself is the clue, not how to find him. The same
    // for the Small Things: the hint is Prof Penguin's last letter, and the letter is the clue.
    if (!['td-thaw-grunt', 'idle-small-things'].includes(s.id)) assert.ok(!s.hint.toLowerCase().includes(s.name.toLowerCase()), s.id + ': the hint names it');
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
  const late = readSecrets(ctx({ cleared: { 1: true, 2: true, 3: true }, idleAch: { sc_small: 1000 } }));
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
  const after = seven(readSecrets(ctx({ cleared: { 1: true, 2: true, 3: true }, idleAch: { sc_seven: 1000 }, relicHidden: { snakes: 2000 } })));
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

// The secrets added for Pokédoku, Poké TD, Magma Storm and Shotgun Roulette's Story: each found() reads one record.
const findOf = async id => (await load('hub/secrets.js')).SECRETS.find(s => s.id === id).found;
const base = over => ({ cleared: {}, idleAch: {}, penguin: {}, relicBadges: {}, idleTower: 0, entries: {}, dokuDays: [], dokuSecrets: {}, ...over });

test('secrets: Pokédoku\'s Ice board and PENGUIN board come from its own save, dated', async () => {
  for (const [id, key] of [['doku-long-freeze', 'freeze'], ['doku-penguin', 'penguin']]) {
    const found = await findOf(id);
    assert.equal(found(base()), false, id);
    assert.equal(found(base({ dokuSecrets: { [key]: 1700000000000 } })), 1700000000000, id);
  }
});

test('secrets: Who Wrote the List is Pokédoku\'s own "list" record, not a daily streak', async () => {
  const found = await findOf('doku-the-list');
  const days = Array.from({ length: 9 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
  assert.equal(found(base({ dokuDays: days })), false, 'a streak alone does not count');
  assert.equal(found(base({ dokuSecrets: { list: 1700000000000 } })), 1700000000000);
});

test('secrets: Write Down the Small Things is Story\'s sc_small; clearing Year 3 alone is not enough', async () => {
  const found = await findOf('idle-small-things');
  assert.equal(found(base({ cleared: { 1: true, 2: true, 3: true }, idleAch: { st_fr: 1 } })), false);
  assert.equal(found(base({ cleared: { 1: true, 2: true, 3: true }, idleAch: { sc_small: 1700000000000 } })), 1700000000000);
  const { SECRETS } = await load('hub/secrets.js');
  assert.ok(!SECRETS.some(s => s.id === 'idle-year-3'), 'After the credits is gone');
});

test('secrets: Relic Song\'s Sssssssnakes and It\'s started. Go. use the new unlocks, and old saves keep them', async () => {
  const snakes = await findOf('relic-snakes'), started = await findOf('relic-its-started');
  // New saves (hiddenV set): the finale and Year 1 alone open nothing.
  assert.equal(snakes(base({ relicBadges: { 4: 1 }, relicHidden: {}, relicLegacy: false })), false);
  assert.equal(snakes(base({ relicHidden: { snakes: 1700000000000 } })), 1700000000000);
  assert.equal(snakes(base({ idleSnakes: true })), true);
  assert.equal(snakes(base({ relicSnakesKept: 1 })), true);
  assert.equal(snakes(base({ relicSnakesKept: 0, relicLegacy: true, relicBadges: { 4: 1 } })), false);
  assert.equal(started(base({ cleared: { 1: true }, relicHidden: {}, relicLegacy: false })), false);
  assert.equal(started(base({ cleared: { 1: true }, idleAch: { st_three: 1700000000000 } })), 1700000000000);
  assert.equal(started(base({ idleAch: { st_three: 1 } })), false, 'the letter needs Year 1 cleared');
  // A Relic Song save from before keeps what it had open.
  assert.equal(snakes(base({ relicBadges: { 4: 1 }, relicLegacy: true })), true);
  assert.equal(started(base({ cleared: { 1: true }, relicLegacy: true })), true);
});

test('secrets: Poké TD\'s Meowth and one-type clears are read from its battles; a loss or a short team does not count', async () => {
  const { oneType } = await load('hub/secrets.js');
  const meowth = await findOf('td-blasting-off'), mono = await findOf('td-one-type');
  const run = (s, tm, at = 1700000000) => ({ at, x: { st: '1-1', s, tm, d: '2026-11-01' } });
  const rocket = [52, 24, 110];
  assert.equal(meowth(base({ entries: { 'td:run:a': run(0, [...rocket, 1]) } })), false, 'a loss');
  assert.equal(meowth(base({ entries: { 'td:run:a': run(2, [52, 24, 1]) } })), false, 'Weezing missing');
  assert.equal(meowth(base({ entries: { 'td:run:a': run(2, [...rocket, 1]), 'td:run:b': run(3, rocket, 1600000000) } })), 1600000000 * 1000, 'the earliest clear');
  const water = [7, 8, 9, 54, 55, 60, 61, 62];        // all share Water
  assert.equal(oneType(water), true);
  assert.equal(oneType(water.slice(0, 7)), false, 'eight slots');
  assert.equal(oneType([...water.slice(0, 7), 25]), false, 'Pikachu breaks it');
  assert.equal(mono(base({ entries: { 'td:run:a': run(1, water) } })), 1700000000 * 1000);
  assert.equal(mono(base({ entries: { 'td:run:a': run(0, water) } })), false);
  const thaw = await findOf('td-thaw-grunt');
  assert.equal(thaw(base({ entries: { 'pg:secret:thaw': { at: 1700000000 } } })), 1700000000 * 1000);
});

test('secrets: Shotgun Roulette\'s Story endings and a 16x cash-out are read from the ledger', async () => {
  const at = { at: 1700000000 };
  assert.equal((await findOf('roulette-seat-taken'))(base({ entries: { 'sr:story:end:secret': at } })), 1700000000 * 1000);
  assert.equal((await findOf('roulette-seat-taken'))(base({ entries: { 'sr:story:end:win': at } })), false);
  assert.equal((await findOf('roulette-never-fell'))(base({ entries: { 'sr:story:end:nofall': at } })), 1700000000 * 1000);
  const house = await findOf('roulette-house-loses');
  assert.equal(house(base({ entries: { 'srd:win:2026-11-01:abcdef': { at: 1700000000, x: { r: 3 } } } })), false, '8x is not 16x');
  assert.equal(house(base({ entries: { 'srd:win:2026-11-01:abcdef': { at: 1700000000, x: { r: 4 } } } })), 1700000000 * 1000);
});

test('secrets: Magma Storm\'s endings, radio and Bare Hands are read from the ledger', async () => {
  const at = { at: 1700000000 };
  for (const [id, key] of [['magma-batch-0001', 'ms:story:end:secret'], ['magma-keeper', 'ms:story:end:stay'],
    ['magma-paid-programming', 'ms:secret:radio'], ['magma-bare-hands', 'ms:secret:bare']]) {
    const found = await findOf(id);
    assert.equal(found(base()), false, id);
    assert.equal(found(base({ entries: { [key]: at } })), 1700000000 * 1000, id);
  }
  // The win ending alone is not the secret one.
  assert.equal((await findOf('magma-batch-0001'))(base({ entries: { 'ms:story:end:win': at } })), false);
});

test('secrets: Magma Storm records its two secrets once, only those two names, with no grant', async () => {
  const { markMagmaSecret } = await load('hub/magma.js');
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  const { readWallet, walletBalance } = await load('hub/rewards.js');
  const before = JSON.stringify(walletBalance(readWallet()));
  assert.equal(markMagmaSecret('tokens'), false);
  assert.equal(markMagmaSecret('radio'), true);
  const first = readWallet().entries['ms:secret:radio'];
  assert.equal(markMagmaSecret('radio'), true);
  assert.deepEqual(readWallet().entries['ms:secret:radio'], first, 'kept once');
  assert.equal(JSON.stringify(walletBalance(readWallet())), before, 'no currency moves');
});

test('the Poké Center module never declares the same function twice (a second one silently replaces the first)', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'poke-center.js'), 'utf8');
  const names = [...source.matchAll(/^\s*function\s+([A-Za-z0-9_$]+)\s*\(/gm)].map(m => m[1]);
  const twice = names.filter((n, i) => names.indexOf(n) !== i);
  assert.deepEqual(twice, [], 'declared twice: ' + twice.join(', '));
});

// SP looks (src/hub/sp-looks.js): one system over Poké Gacha skins and Poké Idle specials, read where they're owned.
async function spWorld({ idle = {}, wallet = {} } = {}) {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k),
    key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  store.set('bored.poke-idle.story', JSON.stringify({ v: 1, mode: 'story', box: idle, story: {} }));
  const fs = require('node:fs');
  const gacha = await load('hub/gacha.js');
  gacha.setSkins(JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'games', 'content', 'poke-gacha', 'sp', 'skins.json'), 'utf8')));
  const sp = await load('hub/sp-looks.js');
  return { gacha, sp, wallet: { v: 1, entries: { on: { at: 1 }, ...wallet } } };
}

test('SP looks: Poké Idle specials and granted skins are both listed, read from where they are owned', async () => {
  const { gacha, sp, wallet } = await spWorld({ idle: { 395: { xp: 1, special: 'prof-empoleon', look: 'special' } },
    wallet: { 'cfg:grant:sp:prof-penguin': { at: 2, x: { sp: 'prof-penguin' } } } });
  const owned = sp.ownedSpLooks(gacha.gachaState(wallet)).map(l => l.id);
  assert.ok(owned.includes('prof-penguin'));
  assert.ok(owned.includes('idle-prof-empoleon'));
  assert.ok(!owned.includes('idle-bday-ceruledge'), 'not in the Idle save, so not owned');
  // Grant-only skins never show as locked for anyone.
  assert.ok(!sp.lockedSpLooks(gacha.gachaState({ v: 1, entries: {} })).some(l => l.id === 'prof-penguin'));
});

test('SP looks: one per line, a skin dresses the forms it covers and an Idle special only its species', async () => {
  const { gacha, sp, wallet } = await spWorld({ idle: { 395: { xp: 1, special: 'prof-empoleon' } },
    wallet: { 'cfg:grant:sp:prof-penguin': { at: 2, x: { sp: 'prof-penguin' } } } });
  const line = gacha.lineOf(395);
  let w = sp.setSpLook(wallet, line, 'prof-penguin', { now: 1000 }).wallet;
  let st = gacha.gachaState(w);
  assert.equal(sp.spLookFor(st, 394)?.id, 'prof-penguin');
  assert.equal(sp.spLookFor(st, 395)?.id, 'prof-penguin');
  assert.equal(sp.spLookFor(st, 393), null, 'Piplup is not drawn in that skin');
  w = sp.setSpLook(w, line, 'idle-prof-empoleon', { now: 2000 }).wallet;
  st = gacha.gachaState(w);
  assert.equal(sp.spLookFor(st, 395)?.id, 'idle-prof-empoleon', 'the new one replaces the old');
  assert.equal(sp.spLookFor(st, 394), null, 'and Prinplup goes back to normal');
  assert.match(sp.spLookFor(st, 395).art, /prof-empoleon\.png$/);
  w = sp.setSpLook(w, line, null, { now: 3000 }).wallet;
  assert.equal(sp.spLookFor(gacha.gachaState(w), 395), null, 'off');
});

test('SP looks: a look the player does not own, or one from another line, is refused; nothing costs anything', async () => {
  const { gacha, sp, wallet } = await spWorld();
  const { walletBalance } = await load('hub/rewards.js');
  assert.equal(sp.setSpLook(wallet, gacha.lineOf(395), 'idle-prof-empoleon').ok, false, 'not in the Idle save');
  assert.equal(sp.setSpLook(wallet, gacha.lineOf(395), 'prof-penguin').ok, false, 'not granted');
  const owned = (await spWorld({ idle: { 937: { xp: 1, special: 'bday-ceruledge' } } }));
  assert.equal(owned.sp.setSpLook(owned.wallet, owned.gacha.lineOf(395), 'idle-bday-ceruledge').ok, false, 'Ceruledge is not on the Empoleon line');
  const on = owned.sp.setSpLook(owned.wallet, owned.gacha.lineOf(937), 'idle-bday-ceruledge');
  assert.equal(on.ok, true);
  assert.deepEqual(walletBalance(on.wallet), walletBalance(owned.wallet), 'a look moves no currency');
});

test('SP looks: the buddy can wear an Idle special on its own species only, and its art comes from Poké Idle', async () => {
  const { gacha, wallet } = await spWorld({ idle: { 395: { xp: 1, special: 'prof-empoleon' } },
    wallet: { 'spend:cbuy:395': { at: 2, g: { dust: -10 }, x: { cb: 395 } }, 'spend:cbuy:394': { at: 3, g: { dust: -10 }, x: { cb: 394 } } } });
  assert.equal(gacha.setBuddy(wallet, 394, { skin: 'idle-prof-empoleon' }).ok, false, 'Prinplup cannot wear it');
  const set = gacha.setBuddy(wallet, 395, { skin: 'idle-prof-empoleon' });
  assert.equal(set.ok, true);
  assert.equal(gacha.gachaState(set.wallet).buddy.skin, 'idle-prof-empoleon');
  assert.equal(gacha.spArtPath('idle-prof-empoleon', 395), 'games/content/pokedoku/sprites/prof-empoleon.png');
  assert.match(gacha.spArtPath('prof-penguin', 395), /sp\/prof-penguin-395\.png$/);
});
