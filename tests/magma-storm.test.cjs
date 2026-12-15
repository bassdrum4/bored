// Magma Storm: the rules engine the page and simMagma share (sliced out of the page
// itself), the hub's ledger in src/hub/magma.js, the casino's shared daily cap
// (src/hub/casino.js), and the server checks in sql/casino_cap.sql + sql/magma_storm.sql.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

const page = fs.readFileSync(path.join(root, 'src/games/content/magma-storm.html'), 'utf8');
const start = page.indexOf('const MagmaRules = (function () {');
const end = page.indexOf('\n})();', start);
assert.ok(start > 0 && end > start, 'the page carries the MagmaRules block');
const Rules = new Function(page.slice(start, end + 6) + '\nreturn MagmaRules;')();
const html = text => page.includes(text);

// A seeded generator (mulberry32) so every test game is the same each run. Nearby seeds still give
// unrelated sequences, which a plain Lehmer generator does not for small seeds.
const seeded = seed => () => {
  seed = (seed + 0x6D2B79F5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('the deck and board are laid out as the rules say', () => {
  const g = Rules.newGame({ rng: seeded(3) });
  const count = t => g.cells.filter(c => c.t === t).length + g.grave.filter(c => c.t === t).length;
  assert.equal(g.cells.length, 49);
  assert.equal(g.grave.length, 3, '52 cards: 49 on the board, 3 in the graveyard');
  assert.deepEqual([count('item'), count('redraw'), count('plain'), count('shrine')], [25, 11, 14, 2]);
  assert.equal(g.cells[g.shrine[0]].t, 'shrine');
  assert.equal(g.shrine[0], 6 * 7 + 3, 'your shrine: the middle of your back row');
  assert.equal(g.shrine[1], 3, "Heatran's: the middle of its back row");
  assert.deepEqual(Rules.legal(g, 0), [24], 'the first flip is the center card');
  assert.equal(g.s[1].items.length, 1, 'Heatran starts with 1 item (balance option A)');
});

test('legal flips touch fire, stay on your side or the shared row, and never go diagonal', () => {
  const g = Rules.newGame({ rng: seeded(5) });
  g.cells[24].burned = true;
  assert.deepEqual(Rules.legal(g, 0).sort((a, b) => a - b), [23, 25, 31], 'up is Heatran\'s side; left, right (shared) and down');
  assert.deepEqual(Rules.legal(g, 1).sort((a, b) => a - b), [17, 23, 25]);
});

test('your shrine is only flippable when it is the last legal card, and flipping it loses', () => {
  const g = Rules.newGame({ rng: seeded(7) });
  for (let i = 0; i < 49; i++) if (Rules.owner(g, i) !== 1 && i !== g.shrine[0]) g.cells[i].burned = true;
  Rules.startTurn(g, 0);
  assert.deepEqual(Rules.legal(g, 0), [g.shrine[0]]);
  assert.ok(Rules.flip(g, 0, g.shrine[0], false));
  assert.equal(g.over, true);
  assert.equal(g.winner, 1);
});

test('a Cut cancels the card, a redraw forces another flip, items never end a turn', () => {
  const g = Rules.newGame({ rng: seeded(11) });
  g.cells[24].t = 'redraw';
  Rules.startTurn(g, 0);
  assert.ok(Rules.flip(g, 0, 24, false));
  assert.equal(g.pending, 1, 'a redraw: flip again');
  assert.equal(g.phase, 'flips');
  g.s[0].items.push('scope');
  assert.equal(Rules.use(g, 0, 0, 31), false, 'no items after the first flip');
  g.cells[31].t = 'item'; g.cells[31].cut = true;
  const before = g.s[0].items.length;
  assert.ok(Rules.flip(g, 0, 31, false));
  assert.equal(g.s[0].items.length, before, 'the axe cancelled the item');
  assert.ok(Rules.turnDone(g));
});

test('fair limits: at most 2 Cuts and 2 Silph Scopes drawn per player per game', () => {
  for (let k = 0; k < 300; k++) {
    const g = Rules.playOut(Rules.newGame({ rng: seeded(100 + k), hard: k % 2 === 1 }));
    for (const s of g.s) { assert.ok(s.drawn.cut <= 2); assert.ok(s.drawn.scope <= 2); }
  }
});

test('Will-O-Wisp burns without its effect; Water Gun swaps with the graveyard; Flash Fire only on Hard', () => {
  const g = Rules.newGame({ rng: seeded(13) });
  Rules.startTurn(g, 0);
  g.cells[10].t = 'item';
  g.s[0].items = ['wisp', 'water'];
  assert.equal(Rules.use(g, 0, 0, g.shrine[1]), false, 'never a shrine');
  assert.ok(Rules.use(g, 0, 0, 10));
  assert.equal(g.cells[10].burned, true);
  assert.equal(g.s[0].items.length, 1, 'no item for anyone from that card');
  const graveBefore = g.grave.length;
  assert.ok(Rules.use(g, 0, 0, 10));
  assert.equal(g.cells[10].burned, false, 'back face down');
  assert.equal(g.grave.length, graveBefore);
  assert.ok(g.grave.some(c => c.known && c.t === 'item'), 'the burned card went to the graveyard, face up');

  let fizzled = 0;
  for (let k = 0; k < 400; k++) {
    const h = Rules.newGame({ rng: seeded(500 + k), hard: true });
    Rules.startTurn(h, 0);
    h.cells[30].burned = true; h.s[0].items = ['water'];
    Rules.use(h, 0, 0, 30);
    if (h.cells[30].burned) fizzled++;
  }
  assert.ok(fizzled > 60 && fizzled < 140, 'about 25% of Water Guns fizzle on Hard (' + fizzled + ' of 400)');
});

test('Magma Storm happens at most once a game, on your turn, on Hard only', () => {
  const n = Rules.newGame({ rng: seeded(17) });
  Rules.startTurn(n, 0);
  assert.equal(Rules.magmaStorm(n), false);
  const h = Rules.newGame({ rng: seeded(17), hard: true });
  Rules.startTurn(h, 0);
  assert.equal(Rules.magmaStorm(h), true);
  assert.equal(h.pending, 2);
  assert.equal(Rules.magmaStorm(h), false);
});

test('every simulated game ends with a winner, and the win rates sit in their target bands', () => {
  const rate = (hard, games) => {
    let won = 0;
    for (let k = 0; k < games; k++) {
      const g = Rules.playOut(Rules.newGame({ rng: seeded(9000 + k * 7), hard }));
      assert.equal(g.over, true);
      if (g.winner === 0) won++;
    }
    return won / games * 100;
  };
  // 4,000 seeded games: the bands are the targets widened by ~2 standard errors.
  const normal = rate(false, 4000), hard = rate(true, 4000);
  assert.ok(normal > 40.5 && normal < 48.5, 'Normal ' + normal.toFixed(1) + '%');
  assert.ok(hard > 23.5 && hard < 31.5, 'Hard ' + hard.toFixed(1) + '%');
});

/* ── Story's rules ── */
test('a 5x5 Story board: shrines two rows from the center, the rest of the deck in the graveyard', () => {
  const g = Rules.newGame({ rng: seeded(21), deck: { n: 5, item: 12, redraw: 6, plain: 7 } });
  assert.equal(g.cells.length, 25);
  assert.deepEqual(g.shrine, [4 * 5 + 2, 2]);
  assert.equal(g.grave.length, 2, '25 cards + 2 shrines: 23 on the board, 2 in the graveyard');
  assert.deepEqual(Rules.legal(g, 0), [12], 'the opening flip is still the center');
});

test('Slugma never uses an item, and Story I has no item cards at all', () => {
  for (let k = 0; k < 200; k++) {
    const g = Rules.playOut(Rules.newGame({ rng: seeded(300 + k), deck: { n: 5, item: 0, redraw: 6, plain: 19 }, ai: 'dumb', foeItems: 0 }));
    assert.equal(g.over, true);
    assert.equal(g.s[1].used, 0);
    assert.equal(g.s[0].gained + g.s[1].gained, 0);
  }
});

test('Flame Body runs the fire one card along the middle row after Magcargo burns there', () => {
  const g = Rules.newGame({ rng: seeded(23), deck: { n: 5, item: 0, redraw: 0, plain: 25 }, gimmick: 'flamebody', foeItems: 0 });
  g.cells[12].burned = true;
  Rules.startTurn(g, 1);
  assert.ok(Rules.flip(g, 1, 11, false));
  const spread = g.events.find(e => e.k === 'flamebody');
  assert.ok(spread, 'a Flame Body event');
  assert.equal(spread.i, 10, 'the only unburned neighbour in the row');
  assert.equal(g.cells[10].burned, true);
  // Off the middle row: nothing extra.
  const before = g.cells.filter(c => c.burned).length;
  g.events.length = 0; g.pending = 1; g.phase = 'items';
  assert.ok(Rules.flip(g, 1, 7, false));
  assert.equal(g.cells.filter(c => c.burned).length, before + 1);
});

test('Thief takes one item from your lockers, once a game', () => {
  const g = Rules.newGame({ rng: seeded(29), gimmick: 'thief', foeItems: 0, youItems: ['wisp', 'cut', 'scope'] });
  assert.deepEqual(g.s[0].items, ['wisp', 'cut', 'scope'], 'Story carries your lockers in');
  assert.equal(Rules.thiefWants(g), true);
  assert.equal(Rules.steal(g), true);
  assert.equal(g.s[0].items.length, 2);
  assert.equal(g.s[1].items.length, 1);
  assert.equal(Rules.thiefWants(g), false);
  assert.equal(Rules.steal(g), false);
});

test('Story IV: no Water Gun is ever drawn, and carried ones are gone', () => {
  for (let k = 0; k < 150; k++) {
    const g = Rules.newGame({ rng: seeded(700 + k), noWater: true, foeItems: 2, youItems: ['water', 'cut', 'water'] });
    assert.deepEqual(g.s[0].items, ['cut']);
    Rules.playOut(g);
    for (const s of g.s) assert.ok(!s.items.includes('water'));
  }
});

// Each stage alone, with empty lockers. A real run carries items in, which lifts III and IV to ~59% and ~42%
// (simMagmaStory); alone they sit at ~85%, ~66%, ~51%, ~38%.
test('the Story stages, each played alone, sit near their measured rates', () => {
  const page = { STAGES: [
    { deck: { n: 5, item: 0, redraw: 6, plain: 19 }, ai: 'dumb', waste: 0.4, foeItems: 0 },
    { deck: { n: 5, item: 12, redraw: 6, plain: 7 }, gimmick: 'flamebody', slip: 0.7, foeItems: 0 },
    { gimmick: 'thief', slip: 0.5, foeItems: 0 },
    { noWater: true, foeItems: 2, slip: 0.1 }] };
  // The page's own STAGES must say the same.
  assert.ok(page.STAGES.every(st => html(JSON.stringify(st.deck || {}).slice(1, -1).replace(/"/g, '').replace(/:/g, ': ').replace(/,/g, ', ')) || !st.deck));
  const bands = [[81, 90], [61, 71], [46, 57], [33, 43]], rate = [];
  page.STAGES.forEach((st, k) => {
    let won = 0; const games = 1500;
    for (let n = 0; n < games; n++) if (Rules.playOut(Rules.newGame({ ...st, rng: seeded(5000 + k * 7919 + n * 13) })).winner === 0) won++;
    rate.push(won / games * 100);
    assert.ok(rate[k] > bands[k][0] && rate[k] < bands[k][1], 'stage ' + (k + 1) + ': ' + rate[k].toFixed(1) + '%');
  });
});

/* ── The hub: the ledger and the shared cap ── */
function moduleUnderTest(file, names, injections = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/^import [\s\S]*?;\s*$/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, '');
  const keys = Object.keys(injections);
  return new Function(...keys, source + '\nreturn {' + names.join(',') + '};')(...keys.map(key => injections[key]));
}
const daily = moduleUnderTest('src/daily.js', ['dailyDate', 'dailyStreak', 'seedNumber']);
const rewards = moduleUnderTest('src/hub/rewards.js',
  ['mergeWallet', 'walletBalance', 'spendFrom', 'grantOnce', 'readWallet', 'writeWallet'],
  { ...daily, readStored: () => null, writeStored: () => true, readStoredPrefix: () => ({}) });
const casino = moduleUnderTest('src/hub/casino.js', ['casinoDailyNet', 'CASINO_CAP', 'CASINO_GAMES'], rewards);
const hubStubs = { request: async () => [], freshSession: async () => null, hasIdentity: () => false, getHandle: () => '', ANON_TOKEN: 'anon', recordBest: () => false,
  readStored: () => null, writeStored: () => true, storedBuddy: () => null };
const magma = moduleUnderTest('src/hub/magma.js', ['MAGMA', 'magmaGames', 'magmaStreak', 'placeMagmaBet', 'settleMagmaWin',
  'STORY', 'DD_RULES', 'storyPayout', 'cleanStorySave', 'storyState', 'saveStory', 'finishStory', 'placeDdBet', 'ddBank', 'cashOutDd'],
  { ...daily, ...rewards, ...casino, ...hubStubs });
const roulette = moduleUnderTest('src/hub/roulette.js', ['placeRouletteBet', 'settleRouletteWin', 'rouletteWonOn'], { ...daily, ...rewards, ...casino, ...hubStubs });

const DAY = '2026-11-30';
const funded = chips => rewards.grantOnce({ v: 1, entries: {} }, 'gift:test', { chips }).wallet;
let tokens = 0;
const token = () => 'tok-' + (++tokens).toString().padStart(4, '0');

test('Magma Storm pays 1.8x and 3x once, and a loss is -bet', () => {
  let wallet = funded(5000);
  const bet = magma.placeMagmaBet(wallet, 'normal', 100, { today: DAY, token: token() });
  assert.ok(bet.ok);
  const paid = magma.settleMagmaWin(bet.wallet, bet.betId);
  assert.deepEqual([paid.payout, paid.profit], [180, 80]);
  assert.equal(magma.settleMagmaWin(paid.wallet, bet.betId).reason, 'settled');
  const hard = magma.placeMagmaBet(paid.wallet, 'hard', 500, { today: DAY, token: token() });
  const won = magma.settleMagmaWin(hard.wallet, hard.betId);
  assert.equal(won.profit, 1000);
  const lost = magma.placeMagmaBet(won.wallet, 'normal', 50, { today: DAY, token: token() });
  assert.deepEqual(magma.magmaGames(lost.wallet).map(g => g.profit).sort((a, b) => a - b), [-50, 80, 1000]);
  assert.equal(magma.placeMagmaBet(wallet, 'normal', 501, { today: DAY, token: token() }).reason, 'range');
  assert.equal(magma.placeMagmaBet(wallet, 'story', 50, { today: DAY, token: token() }).reason, 'mode');
});

test('one 3,000 cap for both tables: Roulette wins leave less room at Magma Storm and back', () => {
  let wallet = funded(20000);
  // Two Hard Roulette wins: +2,000 for the casino today.
  for (let k = 0; k < 2; k++) {
    const b = roulette.placeRouletteBet(wallet, 'hard', 500, { today: DAY, token: token() });
    wallet = roulette.settleRouletteWin(b.wallet, b.betId).wallet;
  }
  assert.equal(casino.casinoDailyNet(wallet, DAY), 2000);
  // A Hard Magma win would be +1,000; it fits exactly.
  let b = magma.placeMagmaBet(wallet, 'hard', 500, { today: DAY, token: token() });
  let paid = magma.settleMagmaWin(b.wallet, b.betId);
  assert.equal(paid.profit, 1000);
  wallet = paid.wallet;
  assert.equal(casino.casinoDailyNet(wallet, DAY), 3000);
  assert.equal(roulette.rouletteWonOn(wallet, DAY), 3000, 'Roulette sees the same shared net');
  // Now neither table takes a bet.
  assert.equal(magma.placeMagmaBet(wallet, 'normal', 10, { today: DAY, token: token() }).reason, 'cap');
  assert.equal(roulette.placeRouletteBet(wallet, 'normal', 10, { today: DAY, token: token() }).reason, 'cap');
  // Another day is a fresh cap.
  assert.ok(magma.placeMagmaBet(wallet, 'normal', 10, { today: '2026-12-01', token: token() }).ok);
});

test('a win is trimmed to the shared room left, and other ledger ids never count toward the cap', () => {
  let wallet = funded(20000);
  const b1 = roulette.placeRouletteBet(wallet, 'hard', 500, { today: DAY, token: token() });
  wallet = roulette.settleRouletteWin(b1.wallet, b1.betId).wallet;          // +1,000
  const b2 = roulette.placeRouletteBet(wallet, 'hard', 500, { today: DAY, token: token() });
  wallet = roulette.settleRouletteWin(b2.wallet, b2.betId).wallet;          // +2,000
  const b3 = roulette.placeRouletteBet(wallet, 'normal', 500, { today: DAY, token: token() });
  wallet = roulette.settleRouletteWin(b3.wallet, b3.betId).wallet;          // +2,400
  const m = magma.placeMagmaBet(wallet, 'hard', 500, { today: DAY, token: token() });
  const paid = magma.settleMagmaWin(m.wallet, m.betId);
  assert.equal(paid.capped, true);
  assert.equal(paid.profit, 600, 'only 600 of room was left');
  // A Story or Double-Down payout (any other id) is outside the cap.
  const story = rewards.grantOnce(paid.wallet, 'sr:story:first:' + DAY, { chips: 1500 }).wallet;
  const dd = rewards.spendFrom(story, { chips: 100 }, { id: 'ms:dd:' + DAY + ':abcdefgh' }).wallet;
  assert.equal(casino.casinoDailyNet(dd, DAY), 3000);
});

test('Story pays its first clear once, by the hub\'s clock, and records every ending', () => {
  const { storyPayout, saveStory, finishStory, storyState, STORY } = magma;
  assert.equal(storyPayout(30 * 60), 1500);
  assert.equal(storyPayout(STORY.pay.slow + 600), 500);
  assert.ok(storyPayout((STORY.pay.fast + STORY.pay.slow) / 2) === 1000);
  let wallet = funded(0);
  const save = { r: 'run000001', s: 0, rv: 0, it: ['cut', 'bogus'], vb: 0, st: { f: 3, d: 1, u: 0 } };
  const kept = saveStory(wallet, save, { add: 300 });
  assert.deepEqual(kept.save.it, ['cut'], 'only real items survive');
  wallet = kept.wallet;
  assert.equal(storyState(wallet).save.s, 0);
  assert.equal(finishStory(wallet, save, 'win', { add: 10 }).reason, 'stage', 'only after stage IV');
  const done = finishStory(wallet, { ...save, s: 3 }, 'secret', { add: 1800 });
  assert.ok(done.ok);
  assert.equal(done.seconds, 2100);
  assert.equal(done.payout, 1500);
  assert.deepEqual(done.fresh.sort(), ['secret', 'win'], 'the secret is also a win');
  wallet = done.wallet;
  assert.equal(storyState(wallet).cleared, true);
  assert.equal(storyState(wallet).save, null, 'the run is closed');
  const again = finishStory(wallet, { ...save, r: 'run000002', s: 3 }, 'win', { add: 4000 });
  assert.equal(again.payout, 0, 'replays pay nothing');
  const stay = finishStory(again.wallet, { ...save, r: 'run000003', s: 3 }, 'stay', { add: 4000 });
  assert.deepEqual(stay.fresh, ['stay']);
  assert.equal(stay.payout, 0);
  assert.equal(casino.casinoDailyNet(stay.wallet, daily.dailyDate()), 0, 'Story never counts toward the cap');
  const fast = finishStory(funded(0), { ...save, r: 'run000004', s: 3 }, 'win', { add: 200 });
  assert.equal(fast.early, true);
  assert.equal(fast.payout, 0, 'a clear under the minimum pays nothing');
});

test('Double-Down doubles every win up to 16x, cashes out once, and stays outside the cap', () => {
  const { ddBank, placeDdBet, cashOutDd } = magma;
  assert.deepEqual([0, 1, 2, 3, 4, 7].map(w => ddBank(100, w)), [0, 200, 400, 800, 1600, 1600]);
  let wallet = funded(1000);
  const bet = placeDdBet(wallet, 100, { today: DAY, token: token() });
  assert.ok(bet.ok);
  assert.equal(cashOutDd(bet.wallet, bet.betId, 0).reason, 'wins', 'nothing to cash before a win');
  const paid = cashOutDd(bet.wallet, bet.betId, 3);
  assert.deepEqual([paid.payout, paid.profit], [800, 700]);
  assert.equal(cashOutDd(paid.wallet, bet.betId, 3).reason, 'settled');
  assert.equal(casino.casinoDailyNet(paid.wallet, DAY), 0, 'Double-Down never counts toward the cap');
  assert.equal(placeDdBet(wallet, 501, { today: DAY, token: token() }).reason, 'range');
});

/* ── The server ── */
test('the SQL shares one cap across both tables and refuses impossible scores', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create role anon; create role authenticated;
    create table public.profiles (id uuid primary key, handle text);
    insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
    insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'heat_fan');
  `);
  const sql = file => fs.readFileSync(path.join(root, 'sql', file), 'utf8');
  // The cap first (it tolerates a missing table), then both games, each safe to run twice.
  await db.exec(sql('casino_cap.sql'));
  await db.exec(sql('magma_storm.sql'));
  await db.exec(sql('shotgun_roulette.sql'));
  await db.exec(sql('casino_cap.sql'));
  await db.exec(sql('magma_storm.sql'));
  const as = uid => db.exec(`select set_config('test.uid', '${uid}', false)`);
  const magmaSubmit = (mode, coins, streak) => db.query('select public.submit_magma_storm($1, $2, $3)', [mode, coins, streak]);
  const rouletteSubmit = (mode, coins, streak) => db.query('select public.submit_shotgun_roulette($1, $2, $3)', [mode, coins, streak]);

  await as('');
  await assert.rejects(magmaSubmit('normal', 10, 1), /sign in/);
  await as('00000000-0000-0000-0000-000000000001');
  await assert.rejects(magmaSubmit('normal', 401, 1), /out of range/);
  await assert.rejects(magmaSubmit('hard', 1001, 1), /out of range/);
  await assert.rejects(magmaSubmit('story', 10, 1), /unknown mode/);
  await magmaSubmit('hard', 1000, 1);
  await rouletteSubmit('hard', 1000, 1);
  await magmaSubmit('hard', 1000, 2);
  // 3,000 for the day across both tables: either one now refuses a win.
  await assert.rejects(magmaSubmit('normal', 1, 2), /daily win cap/);
  await assert.rejects(rouletteSubmit('normal', 1, 1), /daily win cap/);
  // A loss at either table makes room at both.
  await rouletteSubmit('normal', -400, 0);
  await magmaSubmit('normal', 400, 1);
  await assert.rejects(rouletteSubmit('normal', 1, 1), /daily win cap/);

  const top = (await db.query('select * from public.magma_storm_top($1)', ['hard'])).rows;
  assert.deepEqual(top.map(row => [row.handle, Number(row.coins_won)]), [['heat_fan', 2000]]);

  // Story and Double-Down boards (sql/magma_storm_story.sql), outside the cap.
  await db.exec(sql('magma_storm_story.sql'));
  await db.exec(sql('magma_storm_story.sql'));
  const story = (s, r) => db.query('select public.submit_magma_storm_story($1, $2)', [s, r]);
  const dd = (b, c, w) => db.query('select public.submit_magma_storm_dd($1, $2, $3)', [b, c, w]);
  await assert.rejects(story(200, 0), /seconds/);
  await story(1900, 1);
  await story(1500, 0);
  await assert.rejects(dd(100, 300, 2), /cashout/);
  await assert.rejects(dd(100, 100, 0), /wins/);
  await dd(100, 200, 1);
  await dd(100, 1600, 6);
  const stop = (await db.query('select * from public.magma_storm_story_top()')).rows;
  assert.deepEqual(stop.map(row => [row.handle, row.seconds, Number(row.clears)]), [['heat_fan', 1500, 2]]);
  const dtop = (await db.query('select * from public.magma_storm_dd_top()')).rows;
  assert.deepEqual(dtop.map(row => [row.handle, row.cashout, row.wins]), [['heat_fan', 1600, 6]]);
  // The day's cap is untouched by Story and Double-Down: Quick Play is still at its 3,000 line.
  await assert.rejects(magmaSubmit('normal', 1, 2), /daily win cap/);
  await db.close();
});

/* ── Multiplayer: the room's action log, replayed on both screens ── */
const mpStart = page.indexOf('const MagmaMP = (function () {');
const mpEnd = page.indexOf('\n})();', mpStart);
const mpScreen = () => new Function(page.slice(start, end + 6) + '\n' + page.slice(mpStart, mpEnd + 6) + '\nreturn { R: MagmaRules, MP: MagmaMP };')();
// The guest's board is the host's turned around, its sides swapped: the same game seen from the other chair.
const turned = i => (6 - Math.floor(i / 7)) * 7 + (i % 7);
function sameGame(h, gst) {
  const flip = h.cells.map((c, i) => h.cells[turned(i)]);
  assert.deepEqual(gst.cells.map(c => [c.t, c.burned, c.cut, c.wisp, c.seen[0], c.seen[1]]), flip.map(c => [c.t, c.burned, c.cut, c.wisp, c.seen[1], c.seen[0]]));
  assert.deepEqual([gst.s[0].items, gst.s[1].items], [h.s[1].items, h.s[0].items]);
  assert.deepEqual([gst.turn, gst.turns, gst.pending, gst.phase, gst.over, gst.over ? gst.winner : null], [1 - h.turn, h.turns, h.pending, h.phase, h.over, h.over ? 1 - h.winner : null]);
  assert.deepEqual(gst.grave, h.grave);
}
function playMP(seed, random) {
  const A = mpScreen(), B = mpScreen();
  const screens = [A.MP.game(seed, 0), B.MP.game(seed, 1)], mods = [A, B], log = [];
  const send = (seat, type, args) => { const a = { seq: log.length + 1, seat, type, args }; log.push(a); screens.forEach((g, me) => mods[me].MP.apply(g, me, JSON.parse(JSON.stringify(a)))); };
  for (let step = 0; step < 4000 && !screens[0].over; step++) {
    const seat = screens[0].turn === 0 ? 0 : 1, g = screens[seat], { R, MP } = mods[seat], roll = random();
    if (roll < 0.03) send(seat, 'expire', { turn: g.turns });
    else if (roll < 0.05) send(1 - seat, 'flip', { turn: g.turns, i: 24 });                       // not their turn
    else if (roll < 0.06) send(seat, 'flip', { turn: g.turns - 1, i: 24 });                       // a stale turn
    else if (roll < 0.062) send(Math.floor(random() * 2), 'leave', {});
    else if (g.choice) send(seat, 'trash', { turn: g.turns, slot: Math.floor(random() * 5) - 1 });
    else {
      const slot = g.phase === 'items' && g.s[0].items.length && roll < 0.4 ? Math.floor(random() * g.s[0].items.length) : -1;
      const aim = slot >= 0 ? R.targets(g, 0, g.s[0].items[slot]) : [];
      if (aim.length) send(seat, 'use', { turn: g.turns, slot, i: MP.wire(seat, aim[Math.floor(random() * aim.length)]) });
      else { const list = R.legal(g, 0); send(seat, 'flip', { turn: g.turns, i: MP.wire(seat, list[Math.floor(random() * list.length)]) }); }
    }
    sameGame(screens[0], screens[1]);
  }
  return { host: screens[0], guest: screens[1], log };
}

test('multiplayer: both screens fed the same log hold the same game, and every game ends', () => {
  let ended = 0, longest = 0;
  for (let k = 0; k < 400; k++) {
    const { host, guest } = playMP(9000 + k, seeded(k));
    assert.equal(host.over, true, 'game ' + k + ' ended');
    assert.equal(guest.winner, 1 - host.winner);
    ended++; longest = Math.max(longest, host.turns);
  }
  assert.equal(ended, 400);
  assert.ok(longest < 400, 'longest game ' + longest + ' turns');
});

test('multiplayer: Normal rules, 4 lockers, one item each, the host first, no caps, no Magma Storm', () => {
  const { MP } = mpScreen();
  const host = MP.game(77, 0), guest = MP.game(77, 1);
  assert.deepEqual([host.slots, host.hard, host.storm.ready, host.noCaps], [4, false, false, true]);
  assert.deepEqual([host.s[0].items.length, host.s[1].items.length], [1, 1]);
  assert.equal(host.turn, 0, "the host's turn on the host's screen");
  assert.equal(guest.turn, 1, "and the opponent's on the guest's");
  assert.equal(guest.cells[guest.shrine[0]].t, 'shrine', "the guest's own shrine sits at the bottom of the guest's board");
  sameGame(host, guest);
});

test('multiplayer: leaving hands the other player the win; a run-out clock still flips', () => {
  const { MP } = mpScreen();
  const g = MP.game(5, 1);
  assert.equal(MP.apply(g, 1, { seat: 0, type: 'expire', args: { turn: 1 } }), true);
  assert.ok(g.cells[24].burned && g.turn === 0 && g.turns === 2, "the host's opening flip was made, now it is the guest's turn");
  assert.equal(MP.apply(g, 1, { seat: 0, type: 'flip', args: { turn: 2, i: 17 } }), false, 'not the host\'s turn');
  assert.equal(MP.apply(g, 1, { seat: 1, type: 'leave', args: {} }), true);
  assert.deepEqual([g.over, MP.winnerSeat(g, 1)], [true, 0]);
  assert.equal(MP.apply(g, 1, { seat: 0, type: 'leave', args: {} }), false, 'nothing counts once it is over');
});

test('multiplayer: past turn 120 a Water Gun has nothing to aim at', () => {
  const { R, MP } = mpScreen();
  const g = MP.game(3, 0);
  g.cells[24].burned = true; g.s[0].items = ['water']; g.phase = 'items';
  assert.ok(R.targets(g, 0, 'water').length > 0);
  g.turns = MP.WATER_UNTIL + 1;
  assert.deepEqual(R.targets(g, 0, 'water'), []);
});

test('multiplayer: a present player can advance an unattended turn after the shared deadline', () => {
  const { MP } = mpScreen();
  const host = MP.game(5, 0), guest = MP.game(5, 1);
  const at = '2026-12-15T10:40:49Z';
  const startedAt = Date.parse('2026-12-15T10:40:00Z');
  const action = { seat: 1, type: 'expire', at, args: { turn: 1 } };
  assert.equal(MP.apply(host, 0, action, startedAt), true);
  assert.equal(MP.apply(guest, 1, action, startedAt), true);
  assert.equal(host.turns, 2);
  sameGame(host, guest);
});
