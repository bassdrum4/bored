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

// A small seeded generator so every test game is the same each run.
const seeded = s => () => (s = s * 16807 % 2147483647) / 2147483647;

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
const hubStubs = { request: async () => [], freshSession: async () => null, hasIdentity: () => false, ANON_TOKEN: 'anon', recordBest: () => false };
const magma = moduleUnderTest('src/hub/magma.js', ['MAGMA', 'magmaGames', 'magmaStreak', 'placeMagmaBet', 'settleMagmaWin'], { ...daily, ...rewards, ...casino, ...hubStubs });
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
  await db.close();
});
