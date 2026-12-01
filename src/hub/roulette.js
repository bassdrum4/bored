// Shotgun Roulette's chips and board, hub side.
//
// The game runs in a sandboxed admin-preview frame and can only ask, over
// postMessage. This module is the one place that answers: it takes bets,
// pays wins and talks to the database, and it enforces every limit itself
// (bet range, payout multiplier, the daily win cap, one payout per bet),
// whatever the frame claims.
//
// Ledger entries (src/hub/rewards.js), one pair per game:
//   spend:sr:<day>:<mode>:<token>   the bet: a negative chips grant, x = { m, b }
//   sr:win:<day>:<mode>:<token>     the payout (bet + profit), written once
// A bet with no win entry is a loss. <day> is the Detroit day of the bet.
// Because both live in the wallet, they sync with the account like any spend.
// Games bet casino chips. Games from before chips existed bet coins; they still
// read back (their payout is in coins) and still count toward that day's cap.
//
// The daily cap is on net profit: every payout that day less every bet that day,
// so a loss makes room again and a run of wins cannot pass the cap by losing in between.
import { readWallet, writeWallet, mergeWallet, walletBalance, spendFrom, grantOnce } from './rewards.js';
import { dailyDate } from '../daily.js';
import { request, freshSession, hasIdentity, getHandle, ANON_TOKEN } from './backend.js';
import { recordBest } from './scores.js';
import { casinoDailyNet } from './casino.js';
import { storedBuddy } from './gacha.js';
import { buddySpArt } from './sp-looks.js';
import { readStored, writeStored } from './store.js';
import { recordBadgeClaim, ALL_IN_MULTIPLIER } from './badge-claims.js';

export const ROULETTE = Object.freeze({
  min: 10, max: 500, dailyCap: 3000,
  pays: Object.freeze({ normal: 1.8, hard: 3 }),
  // A win claimed sooner than this after the bet is refused: no real game is that short.
  minGameMs: 8000
});
const BET_ID = /^spend:sr:(\d{4}-\d{2}-\d{2}):(normal|hard):([a-z0-9-]{6,40})$/;

/** Every Shotgun Roulette game in the wallet, oldest first. */
export function rouletteGames(wallet) {
  const entries = mergeWallet(wallet).entries;
  const games = [];
  for (const [id, entry] of Object.entries(entries)) {
    const match = id.match(BET_ID);
    const unit = betUnit(entry);
    if (!match || !unit) continue;
    const win = entries['sr:win:' + match[1] + ':' + match[2] + ':' + match[3]];
    const bet = -entry.g[unit];
    const payout = win && win.g && win.g[unit] > 0 ? win.g[unit] : 0;
    // profit is the game's net: what came back less the bet (a loss is -bet).
    games.push({ id, day: match[1], mode: match[2], at: entry.at, unit, bet, won: payout > 0, payout, profit: payout - bet });
  }
  return games.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

// What a bet was placed in: chips, or coins for games from before chips.
const betUnit = entry => entry && entry.g ? (entry.g.chips < 0 ? 'chips' : entry.g.coins < 0 ? 'coins' : null) : null;

/** Net profit on one day: payouts less bets, losses included. This is what the daily cap counts. */
export function rouletteWonOn(wallet, day) {
  return casinoDailyNet(wallet, day); // the shared casino cap: Shotgun Roulette + Magma Storm Quick Play (src/hub/casino.js)
}

/** Wins in a row in one mode: the current run and the best ever. */
export function rouletteStreak(wallet, mode) {
  let current = 0, best = 0;
  for (const game of rouletteGames(wallet)) {
    if (game.mode !== mode) continue;
    current = game.won ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { current, best };
}

/** Take a bet. `token` makes the ledger id unique. */
export function placeRouletteBet(wallet, mode, amount, { today = dailyDate(), now = Date.now(), token } = {}) {
  const next = mergeWallet(wallet);
  const bet = Number(amount);
  if (!Object.hasOwn(ROULETTE.pays, mode)) return { wallet: next, ok: false, reason: 'mode' };
  if (!Number.isInteger(bet) || bet < ROULETTE.min || bet > ROULETTE.max) return { wallet: next, ok: false, reason: 'range' };
  if (!/^[a-z0-9-]{6,40}$/.test(String(token || ''))) return { wallet: next, ok: false, reason: 'token' };
  if (rouletteWonOn(next, today) >= ROULETTE.dailyCap) return { wallet: next, ok: false, reason: 'cap' };
  const spent = spendFrom(next, { chips: bet }, { id: 'sr:' + today + ':' + mode + ':' + token, now, x: { m: mode, b: bet } });
  return spent.ok ? { wallet: spent.wallet, ok: true, betId: spent.id } : { wallet: spent.wallet, ok: false, reason: 'chips' };
}

/**
 * Pay a won bet once: the multiplier, trimmed so the day's net stays under the cap.
 * The day's net already holds this bet as a loss, so the payout may fill up to the cap from there.
 */
export function settleRouletteWin(wallet, betId, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet);
  const match = String(betId || '').match(BET_ID);
  const entry = match && next.entries[betId];
  const unit = betUnit(entry);
  if (!unit) return { wallet: next, ok: false, reason: 'bet' };
  const winId = 'sr:win:' + match[1] + ':' + match[2] + ':' + match[3];
  if (next.entries[winId]) return { wallet: next, ok: false, reason: 'settled' };
  const bet = -entry.g[unit];
  const full = Math.floor(bet * ROULETTE.pays[match[2]]);
  const room = Math.max(0, ROULETTE.dailyCap - rouletteWonOn(next, match[1]));
  const payout = Math.min(full, room);
  if (payout <= 0) return { wallet: next, ok: false, reason: 'cap' };
  const paid = grantOnce(next, winId, { [unit]: payout }, { now });
  if (!paid.changed) return { wallet: next, ok: false, reason: 'settled' };
  return { wallet: paid.wallet, ok: true, payout, profit: payout - bet, capped: payout < full };
}

/* ── The database ─────────────────────────────────────────────────────────── */

// Rows only go in through submit_shotgun_roulette (sql/shotgun_roulette.sql),
// which checks the numbers again on the server. Guests never post. Every game posts
// its net, a loss as -bet, so the board and the server's daily cap both count net profit.
export async function submitRouletteScore(mode, coinsWon, bestStreak) {
  if (!hasIdentity()) return { ok: false, reason: 'signin' };
  const session = await freshSession();
  if (!session) return { ok: false, reason: 'signin' };
  await request('/rest/v1/rpc/submit_shotgun_roulette', {
    method: 'POST', token: session.access_token,
    body: { p_mode: mode, p_coins_won: coinsWon, p_best_streak: bestStreak }
  });
  return { ok: true };
}

/** Top 10 players for a mode, by net chips won. */
export async function rouletteBoard(mode) {
  // Multiplayer: total game wins (and games played) from finished live rooms with 2+ players
  // (shotgun_roulette_mp_top, sql/shotgun_roulette_multiplayer.sql). No tokens.
  if (mode === 'multiplayer') {
    const rows = await request('/rest/v1/rpc/shotgun_roulette_mp_top', { method: 'POST', token: ANON_TOKEN, body: {} });
    return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
      handle: String(row.handle || '').slice(0, 40),
      wins: Math.max(0, Math.trunc(Number(row.wins)) || 0),
      games: Math.max(0, Math.trunc(Number(row.games)) || 0)
    }));
  }
  // Story: each player's fastest clear. Double or Nothing: each player's biggest cash-out (sql/shotgun_roulette_story.sql).
  if (mode === 'story') {
    const rows = await request('/rest/v1/rpc/shotgun_roulette_story_top', { method: 'POST', token: ANON_TOKEN, body: {} });
    return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
      handle: String(row.handle || '').slice(0, 40),
      seconds: Math.max(0, Math.trunc(Number(row.seconds)) || 0),
      clears: Math.max(0, Math.trunc(Number(row.clears)) || 0)
    }));
  }
  if (mode === 'don') {
    const rows = await request('/rest/v1/rpc/shotgun_roulette_don_top', { method: 'POST', token: ANON_TOKEN, body: {} });
    return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
      handle: String(row.handle || '').slice(0, 40),
      cashout: Math.max(0, Math.trunc(Number(row.cashout)) || 0),
      rounds: Math.max(0, Math.trunc(Number(row.rounds)) || 0)
    }));
  }
  if (!Object.hasOwn(ROULETTE.pays, mode)) return [];
  const rows = await request('/rest/v1/rpc/shotgun_roulette_top', { method: 'POST', token: ANON_TOKEN, body: { p_mode: mode } });
  return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
    handle: String(row.handle || '').slice(0, 40),
    coins_won: Math.trunc(Number(row.coins_won)) || 0,
    best_streak: Math.max(0, Math.trunc(Number(row.best_streak)) || 0)
  }));
}

/* ── Story Mode and Double or Nothing ─────────────────────────────────────────
   Ledger entries, all in the wallet, so they follow the account like any spend:
     mark:sr:story               the Story save (x), the latest one wins (v counts up)
     sr:story:clear              the first clear's payout, once per account (x = { t, e })
     sr:story:end:<ending>       an ending reached, which is also its title: win, nofall, stay, secret
     spend:srd:<day>:<token>     a Double or Nothing entry bet (x = { b })
     srd:win:<day>:<token>       its cash-out, written once (x = { r: rounds })
   None of these match BET_ID, so neither Story nor Double or Nothing counts toward the daily cap.
   The run's time is the hub's own clock (story-stage starts it, the next save or the end stops it),
   never a number the frame sends. */
export const STORY = Object.freeze({
  // First clear: 1,500 tokens at 12 minutes or less, down a straight line to 500 at 35 minutes or more.
  pay: Object.freeze({ most: 1500, least: 500, fast: 12 * 60, slow: 35 * 60 }),
  // A clear faster than this is not a real run: no payout and no board.
  minSeconds: 150,
  // One stage's clock stops counting after this, so a tab left open does not add hours.
  stageMaxSeconds: 30 * 60,
  endings: Object.freeze({ win: 'Distortion Survivor', nofall: 'Never Fell', stay: 'Stays Forever', secret: 'Seat Taken' }),
  // The flag Poké Idle reads (its easter egg chain); same storage helper and format as bored.poke-idle.roulette.v1.
  secretKey: 'bored.shotgun.secretEnding'
});
export const DON_RULES = Object.freeze({ min: 10, max: 500, doubles: 4, minRoundMs: 8000 });
const DON_ID = /^spend:srd:(\d{4}-\d{2}-\d{2}):([a-z0-9-]{6,40})$/;
const RUN_ID = /^[a-z0-9]{6,40}$/;
const NAME = /^[A-Z0-9]{1,12}$/;
const STAT_KEYS = ['f', 'e', 'p', 'w', 'b'];

/** Tokens for a first clear in `seconds`, in steps of 10. */
export function storyPayout(seconds) {
  const { most, least, fast, slow } = STORY.pay;
  const t = Math.max(fast, Math.min(slow, Number(seconds) || 0));
  return Math.round((most - (most - least) * (t - fast) / (slow - fast)) / 10) * 10;
}

/** A save as the frame may set it: anything else is dropped. Time (t) is the hub's and is kept apart. */
export function cleanStorySave(raw) {
  const x = raw && typeof raw === 'object' ? raw : {};
  const int = (v, hi) => Math.max(0, Math.min(hi, Math.trunc(Number(v)) || 0));
  const run = String(x.r || '');
  if (!RUN_ID.test(run)) return null;
  const stats = {};
  for (const key of STAT_KEYS) stats[key] = int(x.st && x.st[key], 99999);
  return { r: run, s: int(x.s, 3), rv: int(x.rv, 999), n: NAME.test(String(x.n || '')) ? String(x.n) : '', sec: x.sec ? 1 : 0,
           tg: x.tg ? 1 : 0, sd: x.sd ? 1 : 0, st: stats };
}

/** What Story knows from the wallet: the save, the endings reached, and whether it was ever cleared. */
export function storyState(wallet) {
  const entries = mergeWallet(wallet).entries;
  const mark = entries['mark:sr:story'];
  const endings = Object.keys(STORY.endings).filter(key => entries['sr:story:end:' + key]);
  const saved = mark && mark.x ? mark.x : null;
  return { save: saved && !saved.done ? saved : null, name: saved && NAME.test(String(saved.n || '')) ? saved.n : '', taught: !!(saved && saved.tg), seq: mark ? mark.v || 0 : 0,
           endings, cleared: !!entries['sr:story:clear'] || endings.includes('win') };
}

// The next save over the last: the latest v wins when two devices merge.
function writeSave(wallet, x, now) {
  const next = mergeWallet(wallet);
  const held = next.entries['mark:sr:story'];
  next.entries['mark:sr:story'] = { at: Math.floor(now / 1000), v: ((held && held.v) || 0) + 1, x };
  return next;
}

/** Keep the frame's save, with the hub's time for the run: `add` seconds on top of what that run had. */
export function saveStory(wallet, raw, { add = 0, now = Date.now() } = {}) {
  const save = cleanStorySave(raw);
  if (!save) return { wallet: mergeWallet(wallet), ok: false, reason: 'save' };
  const held = storyState(wallet);
  const before = held.save && held.save.r === save.r ? Number(held.save.t) || 0 : 0;
  save.t = Math.min(36000, before + Math.max(0, Math.round(add)));
  // Teaching is only for the first run: once any run has ended, it stays off.
  if (held.taught) save.tg = 1;
  return { wallet: writeSave(wallet, save, now), ok: true, save };
}

/**
 * The end of a run. win/secret pay the first clear once (by the hub's time) and every ending is
 * recorded once. The save closes, so Story starts a new run next time, with teaching off.
 */
export function finishStory(wallet, raw, ending, { add = 0, now = Date.now() } = {}) {
  if (!['win', 'secret', 'stay'].includes(ending)) return { wallet: mergeWallet(wallet), ok: false, reason: 'ending' };
  const kept = saveStory(wallet, raw, { add, now });
  if (!kept.ok) return kept;
  const { save } = kept;
  if (save.s !== 3) return { wallet: mergeWallet(wallet), ok: false, reason: 'stage' };
  let next = kept.wallet;
  const won = ending !== 'stay', seconds = save.t;
  const early = won && seconds < STORY.minSeconds;
  const reached = won ? ['win', ...(save.rv === 0 ? ['nofall'] : []), ...(ending === 'secret' ? ['secret'] : [])] : ['stay'];
  const fresh = [];
  for (const key of reached) {
    const id = 'sr:story:end:' + key;
    if (next.entries[id]) continue;
    next.entries[id] = { at: Math.floor(now / 1000), x: { t: seconds } };
    fresh.push(key);
  }
  let payout = 0;
  if (won && !early && !next.entries['sr:story:clear']) {
    payout = storyPayout(seconds);
    next = grantOnce(next, 'sr:story:clear', { chips: payout }, { now }).wallet;
    next.entries['sr:story:clear'].x = { t: seconds, e: ending };
  }
  next = writeSave(next, { done: 1, tg: 1, r: save.r, n: save.n }, now);
  return { wallet: next, ok: true, payout, seconds, revives: save.rv, fresh, early, ending };
}

/** Take a Double or Nothing entry bet (the bank). Not checked against, and never counted toward, the daily cap. */
export function placeDonBet(wallet, amount, { today = dailyDate(), now = Date.now(), token } = {}) {
  const next = mergeWallet(wallet), bet = Number(amount);
  if (!Number.isInteger(bet) || bet < DON_RULES.min || bet > DON_RULES.max) return { wallet: next, ok: false, reason: 'range' };
  if (!/^[a-z0-9-]{6,40}$/.test(String(token || ''))) return { wallet: next, ok: false, reason: 'token' };
  const spent = spendFrom(next, { chips: bet }, { id: 'srd:' + today + ':' + token, now, x: { b: bet } });
  return spent.ok ? { wallet: spent.wallet, ok: true, betId: spent.id } : { wallet: spent.wallet, ok: false, reason: 'chips' };
}

/** The bank after `rounds` survived: it doubles each round, at most DON_RULES.doubles times. */
export const donBank = (bet, rounds) => rounds >= 1 ? bet * 2 ** Math.min(rounds, DON_RULES.doubles) : 0;

/** Cash out once: the bank for the rounds the hub counted. */
export function cashOutDon(wallet, betId, rounds, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet);
  const match = String(betId || '').match(DON_ID), entry = match && next.entries[betId];
  if (!entry || !entry.g || !(entry.g.chips < 0)) return { wallet: next, ok: false, reason: 'bet' };
  if (!(rounds >= 1)) return { wallet: next, ok: false, reason: 'rounds' };
  const bet = -entry.g.chips, payout = donBank(bet, rounds);
  const winId = 'srd:win:' + match[1] + ':' + match[2];
  const paid = grantOnce(next, winId, { chips: payout }, { now });
  if (!paid.changed) return { wallet: next, ok: false, reason: 'settled' };
  paid.wallet.entries[winId].x = { r: rounds };
  return { wallet: paid.wallet, ok: true, bet, payout, profit: payout - bet };
}

async function postRpc(fn, body) {
  if (!hasIdentity()) return { ok: false, reason: 'signin' };
  const session = await freshSession();
  if (!session) return { ok: false, reason: 'signin' };
  await request('/rest/v1/rpc/' + fn, { method: 'POST', token: session.access_token, body });
  return { ok: true };
}

/* ── The bridge the hub's message handler calls ───────────────────────────── */

/**
 * Returns `handle(request) → Promise<reply>`. A win is only paid for a bet this
 * bridge placed in this page session, once, and no sooner than minGameMs after it.
 */
// `claims` (src/hub/claims.js) answers the table's claim buttons: the daily tokens,
// the bailout and the Beginner's Package, the same claims the Collector shows.
export function createRouletteBridge({ onChange = () => {}, claims = null, log = (...args) => console.log(...args) } = {}) {
  const open = new Map();
  // Story's clock for the stage being played ({ run, at }), and the open Double or Nothing runs.
  let storyClock = null;
  const donOpen = new Map();
  const clockSeconds = run => {
    if (!storyClock || storyClock.run !== run) return 0;
    const secs = Math.min(STORY.stageMaxSeconds, (Date.now() - storyClock.at) / 1000);
    storyClock = null;
    return secs;
  };
  const changed = () => { try { onChange(); } catch {} };
  const chips = () => walletBalance(readWallet()).chips || 0;
  // `coins` repeats the chip balance for a page from before chips; it is the same number.
  const status = () => {
    const today = dailyDate();
    const won = rouletteWonOn(readWallet(), today);
    return { chips: chips(), coins: chips(), wonToday: won, capLeft: Math.max(0, ROULETTE.dailyCap - won) };
  };
  const betSize = id => { const e = readWallet().entries[id]; const u = betUnit(e); return u ? -e.g[u] : 0; };
  const token = () => (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)).toLowerCase();

  return async function handle(data = {}) {
    switch (data.op) {
      case 'status':
        return { ok: true, ...status() };

      // The lobby's last pick (Quick Play or Story), kept for the next visit. Just a preference.
      case 'menu': {
        const key = 'bored.shotgun-roulette.menu';
        if (data.pick === 'quick' || data.pick === 'story') writeStored(key, data.pick);
        const pick = readStored(key, null);
        return { ok: true, pick: pick === 'quick' || pick === 'story' ? pick : null };
      }

      // What the table can claim right now, and a claim. The daily tokens are a
      // button now, never granted just for opening the table.
      case 'rewards': {
        if (!claims) return { ok: false, reason: 'op', ...status() };
        const s = claims.state();
        return { ok: true, signedIn: s.signedIn, daily: s.daily, bailout: s.bailout, beginner: { claimed: s.beginner.claimed }, ...status() };
      }
      case 'claim': {
        if (!claims) return { ok: false, reason: 'op', ...status() };
        const result = await claims.claim(data.kind, { species: data.species });
        return { ...result, ...status() };
      }

      case 'bet': {
        const placed = placeRouletteBet(readWallet(), data.mode, data.bet, { token: token() });
        if (!placed.ok) return { ok: false, reason: placed.reason, ...status() };
        writeWallet(placed.wallet);
        try { onChange(); } catch {}
        open.set(placed.betId, { mode: data.mode, at: Date.now() });
        return { ok: true, betId: placed.betId, ...status() };
      }

      case 'settle': {
        const bet = open.get(data.betId);
        if (!bet) return { ok: false, reason: 'bet', ...status() };
        open.delete(data.betId);
        let payout = 0, profit = -(betSize(data.betId)), capped = false, reason;
        if (data.won === true && !data.forfeit) {
          if (Date.now() - bet.at < ROULETTE.minGameMs) reason = 'early';
          else {
            const paid = settleRouletteWin(readWallet(), data.betId);
            if (paid.ok) {
              writeWallet(paid.wallet);
              try { onChange(); } catch {}
              ({ payout, profit, capped } = paid);
              // The arcade's shared board, the same way every game posts a best:
              // recordBest keeps it locally and syncs it to the scores table. The
              // game frame is sandboxed, so its snapshot can't be read; the hub
              // builds the snapshot from the profit it just paid, which only a
              // real, won game produces. Test games never reach settle.
              if (profit > 0) {
                try {
                  const improved = recordBest('shotgun-roulette', { slug: 'shotgun-roulette', profit, won: true, real: true, finished: true });
                  console.log('Shotgun Roulette: real win, +' + profit + ' profit. ' +
                    (improved ? 'New best; ' + (hasIdentity() ? 'posting it to the main leaderboard.' : 'kept in this browser until you sign in.')
                              : 'Not above your best, so nothing new to post.'));
                }
                catch (error) { log('Shotgun Roulette: best not recorded.', error.message); }
              }
            } else reason = paid.reason;
          }
        }
        const streak = rouletteStreak(readWallet(), bet.mode);
        // The board is a bonus: a missing table or a refused row never blocks the result.
        submitRouletteScore(bet.mode, profit, streak.best)
          .then(result => { if (!result.ok) log('Shotgun Roulette: score not posted (' + result.reason + ').'); })
          .catch(error => log('Shotgun Roulette: score not posted.', error.message));
        return { ok: !reason, reason, payout, profit, capped, streak: streak.current, best: streak.best, ...status() };
      }

      // Story: the save, the endings (titles), the gamertag and buddy for the contract and the scenes.
      case 'story': {
        const state = storyState(readWallet());
        let buddy = null;
        try { const b = storedBuddy(); if (b && Number.isInteger(b.species)) buddy = { species: b.species, shiny: !!b.shiny, art: buddySpArt(b) }; } catch {}
        return { ok: true, ...state, titles: state.endings.map(key => STORY.endings[key]), handle: String(getHandle() || '').slice(0, 40),
                 buddy, signedIn: hasIdentity(), ...status() };
      }
      // A stage starts: the hub's clock for the run runs until the next save.
      case 'story-stage': {
        const run = String(data.run || '');
        if (!RUN_ID.test(run)) return { ok: false, reason: 'save' };
        storyClock = { run, at: Date.now() };
        return { ok: true };
      }
      case 'story-save': {
        const run = data.save && String(data.save.r || '');
        const kept = saveStory(readWallet(), data.save, { add: clockSeconds(run) });
        if (!kept.ok) return { ok: false, reason: kept.reason };
        writeWallet(kept.wallet);
        changed();
        return { ok: true, save: kept.save };
      }
      case 'story-end': {
        const run = data.save && String(data.save.r || '');
        const done = finishStory(readWallet(), data.save, data.ending, { add: clockSeconds(run) });
        if (!done.ok) return { ok: false, reason: done.reason, ...status() };
        writeWallet(done.wallet);
        changed();
        // The secret ending is shared with Poké Idle, the same way as its own Shotgun Roulette flags. Never cleared.
        if (data.ending === 'secret') writeStored(STORY.secretKey, true);
        if (data.ending !== 'stay' && !done.early) {
          postRpc('submit_shotgun_roulette_story', { p_seconds: Math.round(done.seconds), p_revives: done.revives })
            .then(result => { if (!result.ok) log('Shotgun Roulette: story time not posted (' + result.reason + ').'); })
            .catch(error => log('Shotgun Roulette: story time not posted.', error.message));
        }
        const state = storyState(readWallet());
        return { ok: true, payout: done.payout, seconds: Math.round(done.seconds), early: done.early, fresh: done.fresh.map(key => STORY.endings[key]),
                 titles: state.endings.map(key => STORY.endings[key]), ...status() };
      }

      // Double or Nothing: the entry bet, each round as it ends, and the cash-out. Only Story's clear opens it.
      case 'don-bet': {
        if (!storyState(readWallet()).cleared) return { ok: false, reason: 'locked', ...status() };
        const placed = placeDonBet(readWallet(), data.bet, { token: token() });
        if (!placed.ok) return { ok: false, reason: placed.reason, ...status() };
        writeWallet(placed.wallet);
        changed();
        donOpen.set(placed.betId, { bet: Number(data.bet), rounds: 0, last: Date.now() });
        return { ok: true, betId: placed.betId, bank: Number(data.bet), ...status() };
      }
      case 'don-round': {
        const run = donOpen.get(data.betId);
        if (!run) return { ok: false, reason: 'bet' };
        if (data.won !== true) { donOpen.delete(data.betId); return { ok: true, lost: true, rounds: run.rounds, bank: 0 }; }
        if (Date.now() - run.last < DON_RULES.minRoundMs) return { ok: false, reason: 'early', rounds: run.rounds, bank: donBank(run.bet, run.rounds) };
        run.rounds++;
        run.last = Date.now();
        // The All In badge: the bank reached 16x, whatever happens next (src/hub/badge-claims.js).
        if (donBank(run.bet, run.rounds) >= run.bet * ALL_IN_MULTIPLIER && recordBadgeClaim('badge:all-in:sr', { b: run.bet })) changed();
        return { ok: true, rounds: run.rounds, bank: donBank(run.bet, run.rounds) };
      }
      case 'don-cashout': {
        const run = donOpen.get(data.betId);
        if (!run) return { ok: false, reason: 'bet', ...status() };
        const paid = cashOutDon(readWallet(), data.betId, run.rounds);
        if (!paid.ok) return { ok: false, reason: paid.reason, ...status() };
        donOpen.delete(data.betId);
        writeWallet(paid.wallet);
        changed();
        postRpc('submit_shotgun_roulette_don', { p_bet: paid.bet, p_cashout: paid.payout, p_rounds: run.rounds })
          .then(result => { if (!result.ok) log('Shotgun Roulette: cash-out not posted (' + result.reason + ').'); })
          .catch(error => log('Shotgun Roulette: cash-out not posted.', error.message));
        return { ok: true, payout: paid.payout, rounds: run.rounds, ...status() };
      }

      // The buddies of the players at a multiplayer table, by display name, from the public
      // buddy board. The sandboxed table can't read it itself. Unknown names have no buddy.
      case 'buddies': {
        const names = (Array.isArray(data.handles) ? data.handles : []).filter(h => typeof h === 'string' && h.length <= 40).slice(0, 4);
        if (!names.length) return { ok: true, buddies: {} };
        try {
          const list = names.map(h => '"' + h.replace(/["\\]/g, '') + '"').join(',');
          const rows = await request('/rest/v1/buddy_board?select=handle,species,shiny&handle=in.(' + encodeURIComponent(list) + ')', { token: ANON_TOKEN });
          const buddies = {};
          for (const row of Array.isArray(rows) ? rows : []) {
            const species = Math.trunc(Number(row.species));
            if (names.includes(row.handle) && species >= 1 && species <= 1025) buddies[row.handle] = { species, shiny: row.shiny === true };
          }
          return { ok: true, buddies };
        } catch (error) {
          log('Shotgun Roulette: buddies unavailable.', error.message);
          return { ok: true, buddies: {} };
        }
      }

      // The multiplayer lobby's room code, copied for the player: a sandboxed frame usually may not write
      // to the clipboard itself. Only something shaped like a room code is ever written.
      case 'copy': {
        const text = typeof data.text === 'string' ? data.text : '';
        if (!/^[A-Z0-9]{4,8}$/.test(text)) return { ok: false, reason: 'text' };
        try {
          await navigator.clipboard.writeText(text);
          return { ok: true };
        } catch (error) {
          return { ok: false, reason: 'clipboard' };
        }
      }

      case 'board':
        try {
          return { ok: true, rows: await rouletteBoard(data.mode) };
        } catch (error) {
          log('Shotgun Roulette: leaderboard unavailable.', error.message);
          return { ok: false, reason: 'board', rows: [] };
        }

      default:
        return { ok: false, reason: 'op' };
    }
  };
}
