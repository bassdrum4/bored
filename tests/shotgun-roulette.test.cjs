// Shotgun Roulette's hub side: the bet/payout ledger rules in src/hub/roulette.js
// and the server checks in sql/shotgun_roulette.sql (run in an in-memory Postgres).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function moduleUnderTest(file, names, injections = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/^import [\s\S]*?;\s*$/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, '');
  const keys = Object.keys(injections);
  return new Function(...keys, source + '\nreturn {' + names.join(',') + '};')
    (...keys.map(key => injections[key]));
}

const daily = moduleUnderTest('src/daily.js', ['dailyDate', 'dailyStreak', 'seedNumber']);
const rewards = moduleUnderTest('src/hub/rewards.js',
  ['mergeWallet', 'walletBalance', 'spendFrom', 'grantOnce', 'readWallet', 'writeWallet'],
  { ...daily, readStored: () => null, writeStored: () => true, readStoredPrefix: () => ({}) });
const casino = moduleUnderTest('src/hub/casino.js', ['casinoDailyNet'], rewards);
const roulette = moduleUnderTest('src/hub/roulette.js',
  ['ROULETTE', 'rouletteGames', 'rouletteWonOn', 'rouletteStreak', 'placeRouletteBet', 'settleRouletteWin',
   'STORY', 'storyPayout', 'cleanStorySave', 'storyState', 'saveStory', 'finishStory', 'placeDonBet', 'cashOutDon', 'donBank', 'createRouletteBridge'],
  { ...daily, ...rewards, ...casino, request: async () => [], freshSession: async () => null, hasIdentity: () => false, ANON_TOKEN: 'anon', recordBest: () => false,
    getHandle: () => 'gira_fan', storedBuddy: () => null, writeStored: () => true });
const { placeRouletteBet, settleRouletteWin, rouletteWonOn, rouletteStreak, rouletteGames } = roulette;
const dailyToday = () => daily.dailyDate();
const { walletBalance, grantOnce } = rewards;

const DAY = '2026-11-21';
const funded = chips => grantOnce({ v: 1, entries: {} }, 'gift:test', { chips }).wallet;
let tokens = 0;
const bet = (wallet, mode, amount) => placeRouletteBet(wallet, mode, amount, { today: DAY, now: 1e12 + tokens * 1000, token: 'token-' + (++tokens) });

test('a bet takes chips once and refuses what the rules do not allow', () => {
  const wallet = funded(1000);
  const placed = bet(wallet, 'normal', 100);
  assert.equal(placed.ok, true);
  assert.equal(walletBalance(placed.wallet).chips, 900);
  assert.equal(walletBalance(placed.wallet).coins, 0, 'coins are never touched');
  assert.equal(bet(wallet, 'normal', 5).reason, 'range');
  assert.equal(bet(wallet, 'normal', 501).reason, 'range');
  assert.equal(bet(wallet, 'normal', 12.5).reason, 'range');
  assert.equal(bet(wallet, 'expert', 100).reason, 'mode');
  assert.equal(bet(funded(50), 'hard', 100).reason, 'chips');
});

test('a win pays the multiplier once; a loss pays nothing', () => {
  const normal = bet(funded(1000), 'normal', 100);
  const paid = settleRouletteWin(normal.wallet, normal.betId);
  assert.deepEqual([paid.ok, paid.payout, paid.profit, paid.capped], [true, 180, 80, false]);
  assert.equal(walletBalance(paid.wallet).chips, 1080);
  assert.equal(settleRouletteWin(paid.wallet, normal.betId).reason, 'settled');

  const hard = bet(funded(1000), 'hard', 500);
  assert.equal(walletBalance(settleRouletteWin(hard.wallet, hard.betId).wallet).chips, 2000);

  assert.equal(settleRouletteWin(funded(1000), 'spend:sr:' + DAY + ':normal:made-up-id').reason, 'bet');
});

test('the daily cap trims the last win and then refuses new bets', () => {
  let wallet = funded(10000);
  for (let i = 0; i < 2; i++) {
    const placed = bet(wallet, 'hard', 500);
    wallet = settleRouletteWin(placed.wallet, placed.betId).wallet;
  }
  assert.equal(rouletteWonOn(wallet, DAY), 2000);
  const third = bet(wallet, 'hard', 400);
  wallet = settleRouletteWin(third.wallet, third.betId).wallet;
  assert.equal(rouletteWonOn(wallet, DAY), 2800);
  const fourth = bet(wallet, 'hard', 500);
  const trimmed = settleRouletteWin(fourth.wallet, fourth.betId);
  assert.deepEqual([trimmed.profit, trimmed.capped], [200, true]);
  assert.equal(trimmed.payout, 700, 'the bet comes back with whatever the cap leaves');
  assert.equal(rouletteWonOn(trimmed.wallet, DAY), 3000);
  assert.equal(bet(trimmed.wallet, 'normal', 10).reason, 'cap');
  assert.equal(placeRouletteBet(trimmed.wallet, 'normal', 10, { today: '2026-11-22', token: 'next-day-1' }).ok, true);
});

test('the cap counts net profit: losses come off the day, so wins in between cannot pass it', () => {
  let wallet = funded(20000);
  const play = (mode, amount, won) => {
    const placed = bet(wallet, mode, amount);
    wallet = won ? settleRouletteWin(placed.wallet, placed.betId).wallet : placed.wallet;
  };
  // Three Hard wins (+3000 gross) with a 500 loss between them nets +2500.
  play('hard', 500, true); play('hard', 500, false); play('hard', 500, true); play('hard', 500, true);
  assert.equal(rouletteWonOn(wallet, DAY), 2500, 'net, not the 3000 won gross');
  assert.equal(walletBalance(wallet).chips, 22500);
  // The next win fills the day to exactly +3000.
  const placed = bet(wallet, 'hard', 500);
  const paid = settleRouletteWin(placed.wallet, placed.betId);
  assert.deepEqual([paid.payout, paid.profit, paid.capped], [1000, 500, true]);
  assert.equal(rouletteWonOn(paid.wallet, DAY), 3000);
  assert.equal(walletBalance(paid.wallet).chips - 20000, 3000, 'the wallet gained exactly the cap');
  assert.equal(bet(paid.wallet, 'normal', 10).reason, 'cap');
  assert.deepEqual(rouletteGames(paid.wallet).map(g => g.profit), [1000, -500, 1000, 1000, 500]);
});

test('games from before chips still read back in coins and count toward their day', () => {
  const old = grantOnce({ v: 1, entries: {} }, 'gift:test', { coins: 1000, chips: 1000 }).wallet;
  old.entries['spend:sr:' + DAY + ':normal:old-coin-game'] = { at: 1, g: { coins: -100 }, x: { m: 'normal', b: 100 } };
  const paid = settleRouletteWin(old, 'spend:sr:' + DAY + ':normal:old-coin-game');
  assert.equal(paid.ok, true);
  assert.deepEqual([walletBalance(paid.wallet).coins, walletBalance(paid.wallet).chips], [1080, 1000]);
  assert.equal(rouletteWonOn(paid.wallet, DAY), 80);
});

test('streaks count wins in a row per mode', () => {
  let wallet = funded(10000);
  const play = (mode, won) => {
    const placed = bet(wallet, mode, 10);
    wallet = won ? settleRouletteWin(placed.wallet, placed.betId).wallet : placed.wallet;
  };
  play('normal', true); play('normal', true); play('hard', false); play('normal', true);
  play('normal', false); play('normal', true);
  assert.deepEqual(rouletteStreak(wallet, 'normal'), { current: 1, best: 3 });
  assert.deepEqual(rouletteStreak(wallet, 'hard'), { current: 0, best: 0 });
  assert.equal(rouletteGames(wallet).length, 6);
});

test('the SQL creates the board and refuses impossible scores', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create role anon; create role authenticated;
    create table public.profiles (id uuid primary key, handle text);
    insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
    insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'gira_fan');
  `);
  await db.exec(fs.readFileSync(path.join(root, 'sql/casino_cap.sql'), 'utf8')); // the shared cap the submit calls
  await db.exec(fs.readFileSync(path.join(root, 'sql/shotgun_roulette.sql'), 'utf8'));
  await db.exec(fs.readFileSync(path.join(root, 'sql/shotgun_roulette.sql'), 'utf8')); // safe to run twice
  const as = uid => db.exec(`select set_config('test.uid', '${uid}', false)`);
  const submit = (mode, coins, streak) => db.query('select public.submit_shotgun_roulette($1, $2, $3)', [mode, coins, streak]);

  await as('');
  await assert.rejects(submit('normal', 10, 1), /sign in/);
  await as('00000000-0000-0000-0000-000000000001');
  await submit('normal', 400, 1);
  await submit('normal', 0, 1);
  await submit('hard', 1000, 1);
  await assert.rejects(submit('normal', 401, 1), /out of range/);
  await assert.rejects(submit('hard', 1001, 1), /out of range/);
  await assert.rejects(submit('normal', 10, 9), /best_streak/);
  await assert.rejects(submit('easy', 10, 0), /unknown mode/);
  await submit('hard', 1000, 2);
  await assert.rejects(submit('hard', 1000, 3), /daily win cap/);
  await submit('hard', 600, 3);
  // A loss posts as -bet and makes room under the net cap.
  await assert.rejects(submit('normal', -501, 1), /out of range/);
  await submit('hard', -500, 3);
  await submit('hard', 500, 3);
  await assert.rejects(submit('hard', 1, 3), /daily win cap/);

  await as('00000000-0000-0000-0000-000000000002');
  await submit('normal', 120, 1);

  const top = (await db.query('select * from public.shotgun_roulette_top($1)', ['normal'])).rows;
  assert.deepEqual(top.map(row => [row.handle, Number(row.coins_won), row.best_streak]), [['gira_fan', 400, 1], ['unnamed', 120, 1]]);
  const hard = (await db.query('select * from public.shotgun_roulette_top($1)', ['hard'])).rows;
  assert.deepEqual(hard.map(row => Number(row.coins_won)), [2600], 'net: 1000 + 1000 + 600 - 500 + 500');
  await db.close();
});

/* ── Story Mode and Double or Nothing ─────────────────────────────────────── */
const { storyPayout, storyState, saveStory, finishStory, placeDonBet, cashOutDon, donBank, cleanStorySave } = roulette;
const run = 'run' + 'abc123';
const save = (stage, extra = {}) => ({ r: run, s: stage, rv: 0, n: 'LEVAS', sec: 0, tg: 0, sd: 1, st: { f: 3, e: 1, p: 0, w: 0, b: 0 }, ...extra });

test('the first clear pays 1,500 down a straight line to 500 by time', () => {
  assert.equal(storyPayout(5 * 60), 1500);
  assert.equal(storyPayout(12 * 60), 1500);
  assert.equal(storyPayout(35 * 60), 500);
  assert.equal(storyPayout(90 * 60), 500);
  const mid = storyPayout((12 + 35) / 2 * 60);
  assert.equal(mid, 1000);
  assert.ok(storyPayout(20 * 60) < storyPayout(15 * 60));
});

test('a story save keeps only what the frame may set, and the hub keeps the time', () => {
  assert.equal(cleanStorySave({ r: 'x' }), null, 'a run id is required');
  const clean = cleanStorySave({ ...save(9, { n: 'bad name!', t: 99999, st: { f: -4, e: 'x' } }) });
  assert.equal(clean.s, 3);
  assert.equal(clean.n, '');
  assert.equal(clean.t, undefined, 'the frame never sets the time');
  assert.equal(clean.st.f, 0);
  let wallet = saveStory(funded(0), save(0), { add: 60 }).wallet;
  wallet = saveStory(wallet, { ...save(1), t: 5 }, { add: 90 }).wallet;
  assert.equal(storyState(wallet).save.t, 150);
  assert.equal(storyState(wallet).save.s, 1);
  // A new run starts its time from zero.
  const other = saveStory(wallet, { ...save(0), r: 'otherrun1' }, { add: 10 }).wallet;
  assert.equal(storyState(other).save.t, 10);
});

test('the first clear pays once, endings become titles, and Story never touches the daily cap', () => {
  let wallet = saveStory(funded(0), save(3), { add: 600 }).wallet;
  const early = finishStory(funded(0), save(3), 'win', { add: 20 });
  assert.equal(early.payout, 0, 'too fast to be real');
  assert.equal(finishStory(wallet, save(2), 'win').reason, 'stage', 'only the last stage ends a run');
  const done = finishStory(wallet, save(3), 'secret', { add: 0 });
  assert.equal(done.ok, true);
  assert.equal(done.payout, 1500);
  assert.deepEqual(done.fresh.sort(), ['nofall', 'secret', 'win']);
  wallet = done.wallet;
  assert.equal(walletBalance(wallet).chips, 1500);
  assert.equal(rouletteWonOn(wallet, dailyToday()), 0, 'not counted toward the cap');
  const state = storyState(wallet);
  assert.equal(state.cleared, true);
  assert.equal(state.save, null, 'the run is closed');
  assert.equal(state.name, 'LEVAS', 'the signed name is kept for Double or Nothing');
  assert.equal(state.taught, true, 'teaching is off after the first run');
  // A replay pays nothing and adds only new endings.
  wallet = saveStory(wallet, { ...save(3, { rv: 2 }), r: 'replay01' }, { add: 900 }).wallet;
  const again = finishStory(wallet, { ...save(3, { rv: 2 }), r: 'replay01' }, 'win');
  assert.equal(again.payout, 0);
  assert.deepEqual(again.fresh, []);
  assert.equal(saveStory(again.wallet, { ...save(0), r: 'third001' }).save.tg, 1);
  const lost = finishStory(again.wallet, { ...save(3), r: 'replay02' }, 'stay');
  assert.deepEqual(lost.fresh, ['stay']);
  assert.equal(lost.payout, 0);
});

test('Double or Nothing doubles once a round up to 16x, pays once, and stays out of the daily cap', () => {
  assert.equal(donBank(100, 0), 0);
  assert.equal(donBank(100, 1), 200);
  assert.equal(donBank(100, 4), 1600);
  assert.equal(donBank(100, 9), 1600, 'the soft cap');
  const wallet = funded(1000);
  assert.equal(placeDonBet(wallet, 5, { token: 'don-token-1' }).reason, 'range');
  assert.equal(placeDonBet(wallet, 501, { token: 'don-token-1' }).reason, 'range');
  const placed = placeDonBet(wallet, 100, { today: DAY, token: 'don-token-1' });
  assert.equal(placed.ok, true);
  assert.equal(walletBalance(placed.wallet).chips, 900);
  assert.equal(rouletteGames(placed.wallet).length, 0, 'not a Quick Play game');
  assert.equal(cashOutDon(placed.wallet, placed.betId, 0).reason, 'rounds');
  const paid = cashOutDon(placed.wallet, placed.betId, 3);
  assert.equal(paid.payout, 800);
  assert.equal(walletBalance(paid.wallet).chips, 1700);
  assert.equal(cashOutDon(paid.wallet, placed.betId, 3).reason, 'settled');
  assert.equal(rouletteWonOn(paid.wallet, DAY), 0);
});

test('the bridge counts Double or Nothing rounds itself and only after a Story clear', async () => {
  let stored = funded(1000);
  const bridge = moduleUnderTest('src/hub/roulette.js', ['createRouletteBridge'], {
    ...daily, ...rewards, ...casino, readWallet: () => stored, writeWallet: w => { stored = w; },
    request: async () => [], freshSession: async () => null, hasIdentity: () => false, ANON_TOKEN: 'anon', recordBest: () => false,
    getHandle: () => 'gira_fan', storedBuddy: () => null, writeStored: () => true, readStored: () => null
  }).createRouletteBridge({ log: () => {} });
  assert.equal((await bridge({ op: 'don-bet', bet: 100 })).reason, 'locked');
  stored = saveStory(stored, save(3), { add: 700 }).wallet;
  stored = finishStory(stored, save(3), 'win').wallet;
  const bet = await bridge({ op: 'don-bet', bet: 100 });
  assert.equal(bet.ok, true);
  const early = await bridge({ op: 'don-round', betId: bet.betId, won: true });
  assert.equal(early.reason, 'early', 'a round takes real time');
  assert.equal((await bridge({ op: 'don-cashout', betId: bet.betId })).reason, 'rounds');
  const story = await bridge({ op: 'story' });
  assert.equal(story.cleared, true);
  assert.deepEqual(story.titles.sort(), ['Distortion Survivor', 'Never Fell']);
});

test('the bridge remembers the lobby pick and nothing else', async () => {
  const kept = {};
  const bridge = moduleUnderTest('src/hub/roulette.js', ['createRouletteBridge'], {
    ...daily, ...rewards, ...casino, readWallet: () => funded(0), writeWallet: () => {},
    request: async () => [], freshSession: async () => null, hasIdentity: () => false, ANON_TOKEN: 'anon', recordBest: () => false,
    getHandle: () => '', storedBuddy: () => null, writeStored: (key, value) => { kept[key] = value; return true; }, readStored: (key, fallback) => key in kept ? kept[key] : fallback
  }).createRouletteBridge({ log: () => {} });
  assert.deepEqual(await bridge({ op: 'menu' }), { ok: true, pick: null });
  assert.deepEqual(await bridge({ op: 'menu', pick: 'story' }), { ok: true, pick: 'story' });
  assert.deepEqual(await bridge({ op: 'menu', pick: 'anything' }), { ok: true, pick: 'story' }, 'only quick or story is kept');
  assert.deepEqual(kept, { 'bored.shotgun-roulette.menu': 'story' });
});

test('the story SQL keeps both boards honest', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create role anon; create role authenticated;
    create table public.profiles (id uuid primary key, handle text);
    insert into auth.users values ('00000000-0000-0000-0000-000000000001'), ('00000000-0000-0000-0000-000000000002');
    insert into public.profiles values ('00000000-0000-0000-0000-000000000001', 'gira_fan');
  `);
  const sql = fs.readFileSync(path.join(root, 'sql/shotgun_roulette_story.sql'), 'utf8');
  await db.exec(sql);
  await db.exec(sql); // safe to run twice
  const as = uid => db.exec(`select set_config('test.uid', '${uid}', false)`);
  const clear = (secs, rv) => db.query('select public.submit_shotgun_roulette_story($1, $2)', [secs, rv]);
  const cash = (bet, out, rounds) => db.query('select public.submit_shotgun_roulette_don($1, $2, $3)', [bet, out, rounds]);
  await as('');
  await assert.rejects(clear(600, 0), /sign in/);
  await as('00000000-0000-0000-0000-000000000001');
  await assert.rejects(clear(100, 0), /out of range/);
  await clear(900, 1);
  await clear(700, 0);
  await cash(100, 200, 1);
  await cash(500, 8000, 6);
  await assert.rejects(cash(100, 1600, 2), /does not match/);
  await assert.rejects(cash(100, 3200, 5), /does not match/, '16x is the most');
  await assert.rejects(cash(600, 1200, 1), /bet is out of range/);
  await as('00000000-0000-0000-0000-000000000002');
  await clear(650, 3);
  await cash(50, 400, 3);
  const story = (await db.query('select * from public.shotgun_roulette_story_top()')).rows;
  assert.deepEqual(story.map(r => [r.handle, r.seconds]), [['unnamed', 650], ['gira_fan', 700]]);
  const don = (await db.query('select * from public.shotgun_roulette_don_top()')).rows;
  assert.deepEqual(don.map(r => [r.handle, r.cashout, r.rounds]), [['gira_fan', 8000, 6], ['unnamed', 400, 3]]);
  await db.close();
});

/* ── Story in a real browser (the page on its own, no arcade) ─────────────── */
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');
const chrome = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(p => fs.existsSync(p));
async function openStory(t) {
  assert.ok(chrome, 'Set CHROME_PATH to run browser verification');
  const site = await serve(path.join(root, 'src'));
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  t.after(async () => { await browser.close(); await site.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site.origin + '/games/content/shotgun-roulette.html');
  await page.waitForFunction(() => window.__shotgunStory && document.querySelector('#story-level').textContent.length > 0);
  return { page, errors };
}

test('Story: the lobby, a stage table with its pieces, and leaving it', async t => {
  const { page, errors } = await openStory(t);
  const shown = () => page.evaluate(() => {
    const ids = sel => [...document.querySelectorAll(sel)].filter(node => node.getClientRects().length > 0).map(node => node.id);
    return { views: ids('.view'), tabs: ids('.tab'), board: !document.querySelector('#board-panel').hidden };
  });
  // The first screen: two picks and no leaderboard.
  assert.deepEqual(await shown(), { views: ['view-home'], tabs: [], board: false });
  await page.click('#pick-quick');
  assert.deepEqual(await shown(), { views: ['view-quick'], tabs: ['tab-normal', 'tab-hard', 'tab-multiplayer'], board: true });
  await page.click('#view-quick .view-back');
  assert.equal(await page.evaluate(() => document.querySelector('#pick-quick').classList.contains('last')), true, 'the last pick is marked');
  await page.click('#pick-story');
  assert.deepEqual(await shown(), { views: ['view-story'], tabs: ['tab-story', 'tab-don'], board: true });
  const lobby = await page.evaluate(() => ({
    don: document.querySelector('#don-start').disabled, selected: document.querySelector('.tab[aria-selected="true"]').id,
    bottom: document.querySelector('#don-start').getBoundingClientRect().bottom
  }));
  assert.equal(lobby.don, true, 'Double or Nothing waits for a clear');
  assert.equal(lobby.selected, 'tab-story', 'the Story view opens on its own board');
  assert.ok(lobby.bottom <= 720, 'the Story cards fit in the frame');
  await page.evaluate(() => { window.__shotgunStory.stage(2); });
  await page.waitForFunction(() => window.__shotgunStory.state().stage === 2);
  // The 3D room when WebGL is up (the multiplayer room's renderer), the flat table when it isn't: the same pieces either way.
  const gl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  if (gl) await page.waitForFunction(() => window.__shotgunStory.state().r3);
  const table = await page.evaluate(() => {
    const r3 = document.body.classList.contains('r3sp'), d = r3 ? window.__r3dbg() : null;
    return {
      body: document.body.classList.contains('story'), tracker: !document.querySelector('#tracker').hidden,
      now: document.querySelector('#tracker .stop.now') && [...document.querySelectorAll('#tracker .stop')].indexOf(document.querySelector('#tracker .stop.now')),
      chair: !document.querySelector('#schair').hidden, hat: !document.querySelector('#pchair').hidden,
      foe: document.querySelector('#dealer-img').src, watcher: !document.querySelector('#watcher').hidden, label: document.querySelector('#foe-label').textContent,
      shoot: document.querySelector('#shoot-foe').textContent,
      giratina: [...document.querySelectorAll('#hud button, #info, #log, #round-label, #sp-status')].some(node => /Giratina/.test(node.textContent)),
      // Giratina watches from the dark behind the opponent; the chair, the rules, the tracker and the Revive machine stand in the room.
      seen: r3 ? d.host === 'watch' && d.watcher && !d.giratina : (() => { const w = document.querySelector('#watcher').getBoundingClientRect(), f = document.querySelector('#dealer').getBoundingClientRect();
        return w.width > f.width * 2 && getComputedStyle(document.querySelector('#watcher img')).opacity > 0.3; })(),
      props: r3 ? d.chair && !d.hat && d.rules && d.tracker && d.revive : getComputedStyle(document.querySelector('#schair')).visibility === 'visible',
      // The web shoot buttons are gone in the 3D room: the gun and the seats are clicked instead.
      buttons: r3 ? getComputedStyle(document.querySelector('#choices')).display : 'none',
      items: [...document.querySelectorAll('#log p')].some(p => /^(You|Dusknoir): [A-Z][^:]*\.$/.test(p.textContent)),
      r3
    };
  });
  assert.deepEqual(table, { body: true, tracker: true, now: 2, chair: true, hat: false, foe: table.foe, watcher: true, label: 'Dusknoir',
    shoot: 'Shoot Dusknoir', giratina: false, seen: true, props: true, buttons: 'none', items: true, r3: gl });
  assert.match(table.foe, /477\.png$/);
  // The chair's hitbox is the 3D chair: click it and the story chair answers.
  if (gl) {
    const at = await page.evaluate(() => window.__r3points());
    await page.mouse.click(at.chair[0], at.chair[1]);
    assert.match(await page.$eval('#caption', n => n.hidden ? '' : n.textContent), /SEAT IS TAKEN/);
    await page.mouse.click(at.rules[0], at.rules[1]);
    assert.equal(await page.$eval('#rules-sheet', n => !n.hidden), true, 'the rules paper opens the rules');
    await page.evaluate(() => { document.querySelector('#rules-sheet').hidden = true; });
  }
  await page.click(gl ? '#sp-leave' : '#leave');
  const back = await page.evaluate(() => ({ lobby: !document.querySelector('#lobby').hidden, story: document.body.classList.contains('story'), tracker: !document.querySelector('#tracker').hidden }));
  assert.deepEqual(back, { lobby: true, story: false, tracker: false });
  assert.deepEqual((await shown()).views, ['view-story'], 'leaving a stage comes back to the Story view');
  assert.deepEqual(errors, []);
});

test('Story: the contract keeps the gamertag, refuses Giratina, and the chair counts', async t => {
  const { page, errors } = await openStory(t);
  await page.evaluate(() => { window.__signed = window.__shotgunStory.scene('contract', { name: 'LEVAS' }); });
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__signed), 'LEVAS');
  await page.evaluate(() => { window.__chair = 0; window.__signed = window.__shotgunStory.scene('contract', { name: 'LEVAS', onChair: n => { window.__chair = n; } }); });
  for (let k = 0; k < 3; k++) { await page.mouse.click(80, 453); await new Promise(done => setTimeout(done, 80)); }
  assert.equal(await page.evaluate(() => window.__chair), 3);
  await page.keyboard.type('giratina');
  await page.keyboard.press('Enter');
  await new Promise(done => setTimeout(done, 300));
  assert.equal(await page.evaluate(() => typeof window.__signed.then), 'function');
  const pending = await page.evaluate(() => Promise.race([window.__signed, new Promise(done => setTimeout(() => done('still open'), 200))]));
  assert.equal(pending, 'still open', 'the contract stays open after NO.');
  await page.keyboard.type('ash7');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => window.__signed), 'ASH7');
  assert.deepEqual(errors, []);
});

test('Story: every scene plays and a click skips it', async t => {
  const { page, errors } = await openStory(t);
  for (const name of ['revive', 'cord', 'card', 'rift', 'gate', 'transform', 'stats']) {
    const ended = await page.evaluate(name => {
      const opts = { name: 'LEVAS', rows: [['TIME', '1:00']] };
      const done = window.__shotgunStory.scene(name, opts);
      return new Promise(resolve => setTimeout(() => {
        const canvas = document.querySelector('#cine'), r = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 10, clientY: r.top + 10, bubbles: true }));
        canvas.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 10, clientY: r.top + 10, bubbles: true }));
        Promise.race([done.then(() => 'ended'), new Promise(ok => setTimeout(() => ok('stuck'), 4000))]).then(resolve);
      }, 1700));
    }, name);
    assert.equal(ended, 'ended', name + ' ends on a click');
  }
  assert.deepEqual(errors, []);
});

/* ── Single player in the 3D room (R3, the multiplayer room's renderer) ──────── */
// `init` runs before the page's own scripts: no WebGL, a Poké Idle flag, a stand-in for the live room.
async function openRoom(t, init, arg) {
  assert.ok(chrome, 'Set CHROME_PATH to run browser verification');
  const site = await serve(path.join(root, 'src'));
  const browser = await puppeteer.launch({ executablePath: chrome, headless: true });
  t.after(async () => { await browser.close(); await site.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (init) await page.evaluateOnNewDocument(init, arg);
  await page.goto(site.origin + '/games/content/shotgun-roulette.html');
  await page.waitForFunction(() => window.__shotgunStory);
  const gl = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl'));
  return { page, errors, gl };
}
const startTest = async (page, mode = 'normal') => {
  await page.click('#pick-quick');
  await page.click('input[name="test-mode"][value="' + mode + '"]');
  await page.click('#test-start');
};
const myTurn = page => page.waitForFunction(() => window.__shotgunStory.state().mine || !document.querySelector('#result').hidden);

test('3D room: a test game is played by clicking the gun, the items and the seats', async t => {
  const { page, errors, gl } = await openRoom(t);
  if (!gl) return t.skip('no WebGL in this browser');
  await startTest(page);
  await page.waitForFunction(() => window.__shotgunStory.state().r3);
  await myTurn(page);
  // The web buttons are gone; the room's top bar and the terminal log are up; one item line a side a load.
  const ui = await page.evaluate(() => ({ choices: getComputedStyle(document.querySelector('#choices')).display, top: !document.querySelector('#sp-top').hidden,
    lines: [...document.querySelectorAll('#log p')].filter(p => /^(You|Giratina): [A-Z]/.test(p.textContent)).length }));
  assert.equal(ui.choices, 'none');
  assert.equal(ui.top, true);
  assert.ok(ui.lines >= 1 && ui.lines <= 2, 'one line per side per load');
  let at = await page.evaluate(() => window.__r3points());
  const box = at.items.findIndex(Boolean);
  if (box >= 0) {
    await page.mouse.move(...at.items[box]);
    await page.waitForFunction(() => !document.querySelector('#tip').hidden);
    await page.mouse.click(...at.items[box]);
    await myTurn(page);
    at = await page.evaluate(() => window.__r3points());
  }
  await page.mouse.click(...at.gun);
  assert.equal(await page.evaluate(() => window.__shotgunStory.state().holding), true, 'clicking the gun picks it up');
  await page.mouse.click(at.gun[0], at.gun[1], { button: 'right' });
  assert.equal(await page.evaluate(() => window.__shotgunStory.state().holding), false, 'a right-click puts it down');
  await page.mouse.click(...at.gun);
  await page.mouse.move(...at.foe);
  assert.equal(await page.$eval('#say', n => n.textContent), 'Shoot Giratina.');
  await page.mouse.click(...at.foe);
  await page.waitForFunction(() => [...document.querySelectorAll('#log p')].some(p => p.textContent === 'You aim at Giratina...'));
  await myTurn(page);
  if (await page.$eval('#result', n => n.hidden)) {
    at = await page.evaluate(() => window.__r3points());
    await page.mouse.click(...at.gun);
    await page.mouse.click(...at.me);
    await page.waitForFunction(() => [...document.querySelectorAll('#log p')].some(p => p.textContent === 'You point the gun at yourself...'));
  }
  assert.deepEqual(errors, []);
});

test('3D room: Hard brings the Griseous Orbs; Penguin\'s hat sits on the chair and its note opens', async t => {
  const { page, errors, gl } = await openRoom(t, () => localStorage.setItem('bored.poke-idle.roulette.v1', JSON.stringify({ hat: 1 })));
  if (!gl) return t.skip('no WebGL in this browser');
  await startTest(page, 'hard');
  await page.waitForFunction(() => window.__shotgunStory.state().r3);
  await myTurn(page);
  const d = await page.evaluate(() => window.__r3dbg());
  assert.ok(d.orbs >= 1, 'an orb orbits Origin Giratina');
  assert.equal(d.chair && d.hat, true, 'the chair, with the hat on it');
  assert.equal(d.host, null, 'nobody hosts behind the opponent in Quick Play');
  // The hat hangs on the chair's far post and is its own hitbox: the chair below it doesn't open the note, the hat does.
  const at = await page.evaluate(() => window.__r3points());
  // Its centre sits a little above and beside the post's top (the post comes up through the space under the brim).
  assert.ok(Math.abs(at.hat[0] - at.post[0]) <= 16 && at.hat[1] <= at.post[1] && at.post[1] - at.hat[1] <= 20, 'the hat hangs on the post');
  await page.mouse.click(...at.chair);
  assert.equal(await page.$eval('#pnote', n => n.hidden), true);
  await page.mouse.click(...at.hat);
  assert.match(await page.$eval('#pnote', n => n.hidden ? '' : n.textContent), /rematch/);
  assert.deepEqual(errors, []);
});

test('3D room: stage IV cuts the Revive cord, then Giratina comes forward into the seat', async t => {
  const { page, errors, gl } = await openRoom(t);
  if (!gl) return t.skip('no WebGL in this browser');
  await page.evaluate(() => { window.__shotgunStory.ladder(3); });
  await page.waitForFunction(() => window.__r3dbg() && window.__r3dbg().revive);
  assert.match(await page.$eval('#caption', n => n.textContent), /NO MORE REVIVES/);
  await page.waitForFunction(() => window.__r3dbg().host === 'forward');
  await page.waitForFunction(() => window.__shotgunStory.state().stage === 3 && window.__shotgunStory.state().r3);
  const d = await page.evaluate(() => window.__r3dbg());
  assert.equal(d.host, null, 'Giratina left the dark');
  assert.equal(d.revive, true, 'the machine stands, its cord cut');
  assert.deepEqual(await page.evaluate(() => window.__shotgunStory.state().hp), [5, 6]);
  assert.deepEqual(errors, []);
});

test('3D room: a Double or Nothing round against Origin Giratina', async t => {
  const { page, errors, gl } = await openRoom(t);
  if (!gl) return t.skip('no WebGL in this browser');
  await page.evaluate(() => { window.__shotgunStory.don(); });
  await page.waitForFunction(() => window.__shotgunStory.state().r3);
  await myTurn(page);
  const d = await page.evaluate(() => window.__r3dbg());
  assert.ok(d.orbs >= 1);
  assert.equal(d.revive || d.tracker || d.host !== null, false, 'no story props at the Double or Nothing table');
  assert.equal(await page.$eval('#don-bank', n => !n.hidden), true);
  assert.deepEqual(errors, []);
});

test('no WebGL: the flat table and its buttons, as before', async t => {
  const { page, errors } = await openRoom(t, () => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, opts) { return /webgl/.test(type) ? null : get.call(this, type, opts); };
  });
  await startTest(page);
  await myTurn(page);
  assert.equal(await page.evaluate(() => document.body.classList.contains('r3sp') || !document.querySelector('#sp-3d').hidden), false);
  await page.click('#gun');
  assert.equal(await page.$eval('#choices', n => !n.hidden), true, 'Shoot buttons on the flat table');
  await page.click('#shoot-foe');
  await page.waitForFunction(() => [...document.querySelectorAll('#log p')].some(p => p.textContent === 'You aim at Giratina...'));
  assert.deepEqual(errors, []);
});

test('multiplayer keeps its room: 4 boxes a side, Origin Giratina hosting', async t => {
  const { page, errors, gl } = await openRoom(t, () => {
    const seats = [{ handle: 'LEVAS' }, { handle: 'Mira' }];
    window.__boredLive = { call: async op => op === 'hello' ? { host: true, game: { status: 'active', me: 0, start: { seats, options: { seed: 4242, map: 'r1-h3-t30' } } }, actions: [] } : {}, on: () => {} };
  });
  if (!gl) return t.skip('no WebGL in this browser');
  await page.waitForFunction(() => document.body.classList.contains('r3') && window.__r3dbg());
  const d = await page.evaluate(() => window.__r3dbg());
  assert.equal(d.host, 'host');
  assert.equal(d.chair || d.tracker || d.revive || d.rules, false);
  assert.equal(await page.evaluate(() => document.querySelector('#sp-3d').hidden), true);
  assert.deepEqual(errors, []);
});
