// Magma Storm's chips and board, hub side. The same shape as src/hub/roulette.js.
//
// The game runs in a sandboxed frame and can only ask, over postMessage
// ("bored:magma" requests, "bored:magma-result" replies). This module is the one
// place that answers: it takes bets, pays wins and talks to the database, and it
// enforces every limit itself (bet range, payout multiplier, the shared daily
// casino cap, one payout per bet, a minimum game length), whatever the frame claims.
//
// Ledger entries (src/hub/rewards.js), one pair per Quick Play game:
//   spend:ms:<day>:<mode>:<token>   the bet: a negative chips grant, x = { m, b }
//   ms:win:<day>:<mode>:<token>     the payout (bet + profit), written once
// A bet with no win entry is a loss. <day> is the Detroit day of the bet.
//   ms:secret:<name>                a Poké Center secret, once, no grant: radio (the Team Thaw ad), bare (Hard, no items)
// The cap is the casino's, shared with Shotgun Roulette: casinoDailyNet (src/hub/casino.js).
import { readWallet, writeWallet, mergeWallet, walletBalance, spendFrom, grantOnce } from './rewards.js';
import { dailyDate } from '../daily.js';
import { request, freshSession, hasIdentity, getHandle, ANON_TOKEN } from './backend.js';
import { recordBest } from './scores.js';
import { casinoDailyNet, CASINO_CAP } from './casino.js';
import { readStored, writeStored } from './store.js';
import { storedBuddy } from './gacha.js';
import { buddySpArt } from './sp-looks.js';

export const MAGMA = Object.freeze({
  min: 10, max: 500, dailyCap: CASINO_CAP,
  pays: Object.freeze({ normal: 1.8, hard: 3 }),
  // A win claimed sooner than this after the bet is refused. A real game is many
  // minutes; the fastest possible one (every card a redraw into your shrine) is still over a minute of animation.
  minGameMs: 60000
});
const MENU_KEY = 'bored.magma-storm.menu';
const BET_ID = /^spend:ms:(\d{4}-\d{2}-\d{2}):(normal|hard):([a-z0-9-]{6,40})$/;
const betUnit = entry => entry && entry.g ? (entry.g.chips < 0 ? 'chips' : entry.g.coins < 0 ? 'coins' : null) : null;

/** Every Magma Storm Quick Play game in the wallet, oldest first. */
export function magmaGames(wallet) {
  const entries = mergeWallet(wallet).entries;
  const games = [];
  for (const [id, entry] of Object.entries(entries)) {
    const match = id.match(BET_ID);
    const unit = betUnit(entry);
    if (!match || !unit) continue;
    const win = entries['ms:win:' + match[1] + ':' + match[2] + ':' + match[3]];
    const bet = -entry.g[unit];
    const payout = win && win.g && win.g[unit] > 0 ? win.g[unit] : 0;
    games.push({ id, day: match[1], mode: match[2], at: entry.at, unit, bet, won: payout > 0, payout, profit: payout - bet });
  }
  return games.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
}

/** Wins in a row in one mode: the current run and the best ever. */
export function magmaStreak(wallet, mode) {
  let current = 0, best = 0;
  for (const game of magmaGames(wallet)) {
    if (game.mode !== mode) continue;
    current = game.won ? current + 1 : 0;
    best = Math.max(best, current);
  }
  return { current, best };
}

/** Take a bet. `token` makes the ledger id unique. Refused once the casino's day is at the cap. */
export function placeMagmaBet(wallet, mode, amount, { today = dailyDate(), now = Date.now(), token } = {}) {
  const next = mergeWallet(wallet);
  const bet = Number(amount);
  if (!Object.hasOwn(MAGMA.pays, mode)) return { wallet: next, ok: false, reason: 'mode' };
  if (!Number.isInteger(bet) || bet < MAGMA.min || bet > MAGMA.max) return { wallet: next, ok: false, reason: 'range' };
  if (!/^[a-z0-9-]{6,40}$/.test(String(token || ''))) return { wallet: next, ok: false, reason: 'token' };
  if (casinoDailyNet(next, today) >= MAGMA.dailyCap) return { wallet: next, ok: false, reason: 'cap' };
  const spent = spendFrom(next, { chips: bet }, { id: 'ms:' + today + ':' + mode + ':' + token, now, x: { m: mode, b: bet } });
  return spent.ok ? { wallet: spent.wallet, ok: true, betId: spent.id } : { wallet: spent.wallet, ok: false, reason: 'chips' };
}

/** Pay a won bet once: the multiplier, trimmed so the casino's day stays under the cap. */
export function settleMagmaWin(wallet, betId, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet);
  const match = String(betId || '').match(BET_ID);
  const entry = match && next.entries[betId];
  const unit = betUnit(entry);
  if (!unit) return { wallet: next, ok: false, reason: 'bet' };
  const winId = 'ms:win:' + match[1] + ':' + match[2] + ':' + match[3];
  if (next.entries[winId]) return { wallet: next, ok: false, reason: 'settled' };
  const bet = -entry.g[unit];
  const full = Math.floor(bet * MAGMA.pays[match[2]]);
  const room = Math.max(0, MAGMA.dailyCap - casinoDailyNet(next, match[1]));
  const payout = Math.min(full, room);
  if (payout <= 0) return { wallet: next, ok: false, reason: 'cap' };
  const paid = grantOnce(next, winId, { [unit]: payout }, { now });
  if (!paid.changed) return { wallet: next, ok: false, reason: 'settled' };
  return { wallet: paid.wallet, ok: true, payout, profit: payout - bet, capped: payout < full };
}

/* ── The database (sql/magma_storm.sql) ───────────────────────────────────── */

export async function submitMagmaScore(mode, coinsWon, bestStreak) {
  if (!hasIdentity()) return { ok: false, reason: 'signin' };
  const session = await freshSession();
  if (!session) return { ok: false, reason: 'signin' };
  await request('/rest/v1/rpc/submit_magma_storm', {
    method: 'POST', token: session.access_token,
    body: { p_mode: mode, p_coins_won: coinsWon, p_best_streak: bestStreak }
  });
  return { ok: true };
}

/** Top 10 players for a mode, by net chips won. */
export async function magmaBoard(mode) {
  // Story: each player's fastest clear. Double-Down: each player's biggest cash-out (sql/magma_storm_story.sql).
  if (mode === 'story') {
    const rows = await request('/rest/v1/rpc/magma_storm_story_top', { method: 'POST', token: ANON_TOKEN, body: {} });
    return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
      handle: String(row.handle || '').slice(0, 40), seconds: Math.max(0, Math.trunc(Number(row.seconds)) || 0),
      clears: Math.max(0, Math.trunc(Number(row.clears)) || 0) }));
  }
  if (mode === 'double') {
    const rows = await request('/rest/v1/rpc/magma_storm_dd_top', { method: 'POST', token: ANON_TOKEN, body: {} });
    return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
      handle: String(row.handle || '').slice(0, 40), cashout: Math.max(0, Math.trunc(Number(row.cashout)) || 0),
      wins: Math.max(0, Math.trunc(Number(row.wins)) || 0) }));
  }
  if (!Object.hasOwn(MAGMA.pays, mode)) return [];
  const rows = await request('/rest/v1/rpc/magma_storm_top', { method: 'POST', token: ANON_TOKEN, body: { p_mode: mode } });
  return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
    handle: String(row.handle || '').slice(0, 40),
    coins_won: Math.trunc(Number(row.coins_won)) || 0,
    best_streak: Math.max(0, Math.trunc(Number(row.best_streak)) || 0)
  }));
}

/* ── Story and Double-Down ────────────────────────────────────────────────────
   Ledger entries, all in the wallet, so they follow the account like any spend:
     mark:ms:story               the Story save (x), the latest one wins (v counts up)
     ms:story:clear              the first clear's payout, once per account (x = { t, e })
     ms:story:end:<ending>       an ending reached, which is also its title: win, stay, refuse, secret
     spend:msd:<day>:<token>     a Double-Down entry bet (x = { b })
     msd:win:<day>:<token>       its cash-out, written once (x = { w: wins })
   None of these match the casino's Quick Play ids, so neither counts toward the shared daily cap.
   The run's time is the hub's own clock (story-stage starts it, the next save or the end stops it),
   never a number the frame sends. */
export const STORY = Object.freeze({
  // First clear: 1,500 tokens at 40 minutes or less, down a straight line to 500 at 115 minutes or more.
  // Shotgun Roulette's window (12 to 35 minutes) scaled by the two Storys' measured average lengths
  // (simMagmaStory ~27 minutes a run against simStory ~8.1).
  pay: Object.freeze({ most: 1500, least: 500, fast: 40 * 60, slow: 115 * 60 }),
  // A clear faster than this is not a real run (four boards, two of them 7x7): no payout and no board.
  minSeconds: 360,
  stageMaxSeconds: 30 * 60,
  endings: Object.freeze({ win: 'Out by Sunrise', stay: 'Keeper of the Flame', refuse: 'Rejected', secret: 'Batch 0001' }),
  // The flag Poké Idle reads; the same key format and helper as Shotgun Roulette's bored.shotgun.secretEnding.
  secretKey: 'bored.magma.secretEnding'
});
// Double-Down: every game won doubles the bank, at most 4 times (16x), like Shotgun Roulette's Double or Nothing.
export const DD_RULES = Object.freeze({ min: 10, max: 500, every: 1, doubles: 4, minGameMs: 60000 });
const DD_ID = /^spend:msd:(\d{4}-\d{2}-\d{2}):([a-z0-9-]{6,40})$/;
const RUN_ID = /^[a-z0-9]{6,40}$/;
const ITEM_KINDS = ['cut', 'water', 'scope', 'wisp'];
const STAT_KEYS = ['f', 'd', 'u'];

/** Tokens for a first clear in `seconds`, in steps of 10. */
export function storyPayout(seconds) {
  const { most, least, fast, slow } = STORY.pay;
  const t = Math.max(fast, Math.min(slow, Number(seconds) || 0));
  return Math.round((most - (most - least) * (t - fast) / (slow - fast)) / 10) * 10;
}

/** A save as the frame may set it: anything else is dropped. Time (t) is the hub's and is kept apart.
    r run id, s stage (0-3), rv revives, it your lockers, vb the valve turns (a bit per stage), tg teaching done,
    st stats: f cards flipped, d redraws suffered, u items used. */
export function cleanStorySave(raw) {
  const x = raw && typeof raw === 'object' ? raw : {};
  const int = (v, hi) => Math.max(0, Math.min(hi, Math.trunc(Number(v)) || 0));
  const run = String(x.r || '');
  if (!RUN_ID.test(run)) return null;
  const stats = {};
  for (const key of STAT_KEYS) stats[key] = int(x.st && x.st[key], 99999);
  const items = (Array.isArray(x.it) ? x.it : []).filter(k => ITEM_KINDS.includes(k)).slice(0, 6);
  return { r: run, s: int(x.s, 3), rv: int(x.rv, 999), it: items, vb: int(x.vb, 15), tg: x.tg ? 1 : 0, st: stats };
}

/** What Story knows from the wallet: the save, the endings reached, and whether it was ever cleared. */
export function storyState(wallet) {
  const entries = mergeWallet(wallet).entries;
  const mark = entries['mark:ms:story'];
  const endings = Object.keys(STORY.endings).filter(key => entries['ms:story:end:' + key]);
  const saved = mark && mark.x ? mark.x : null;
  return { save: saved && !saved.done ? saved : null, taught: !!(saved && saved.tg), seq: mark ? mark.v || 0 : 0,
           endings, cleared: !!entries['ms:story:clear'] || endings.includes('win') };
}

function writeSave(wallet, x, now) {
  const next = mergeWallet(wallet);
  const held = next.entries['mark:ms:story'];
  next.entries['mark:ms:story'] = { at: Math.floor(now / 1000), v: ((held && held.v) || 0) + 1, x };
  return next;
}

/** Keep the frame's save, with the hub's time for the run: `add` seconds on top of what that run had. */
export function saveStory(wallet, raw, { add = 0, now = Date.now() } = {}) {
  const save = cleanStorySave(raw);
  if (!save) return { wallet: mergeWallet(wallet), ok: false, reason: 'save' };
  const held = storyState(wallet);
  const before = held.save && held.save.r === save.r ? Number(held.save.t) || 0 : 0;
  save.t = Math.min(36000, before + Math.max(0, Math.round(add)));
  if (held.taught) save.tg = 1;
  return { wallet: writeSave(wallet, save, now), ok: true, save };
}

/**
 * The end of a run, after stage IV. win/secret pay the first clear once (by the hub's time); every ending
 * is recorded once (secret also counts as a win). The save closes, so Story starts a new run next time.
 */
export function finishStory(wallet, raw, ending, { add = 0, now = Date.now() } = {}) {
  if (!Object.hasOwn(STORY.endings, ending)) return { wallet: mergeWallet(wallet), ok: false, reason: 'ending' };
  const kept = saveStory(wallet, raw, { add, now });
  if (!kept.ok) return kept;
  const { save } = kept;
  if (save.s !== 3) return { wallet: mergeWallet(wallet), ok: false, reason: 'stage' };
  let next = kept.wallet;
  const won = ending === 'win' || ending === 'secret', seconds = save.t;
  const early = won && seconds < STORY.minSeconds;
  const reached = ending === 'secret' ? ['win', 'secret'] : [ending];
  const fresh = [];
  for (const key of reached) {
    const id = 'ms:story:end:' + key;
    if (next.entries[id]) continue;
    next.entries[id] = { at: Math.floor(now / 1000), x: { t: seconds } };
    fresh.push(key);
  }
  let payout = 0;
  if (won && !early && !next.entries['ms:story:clear']) {
    payout = storyPayout(seconds);
    next = grantOnce(next, 'ms:story:clear', { chips: payout }, { now }).wallet;
    next.entries['ms:story:clear'].x = { t: seconds, e: ending };
  }
  next = writeSave(next, { done: 1, tg: 1, r: save.r }, now);
  return { wallet: next, ok: true, payout, seconds, revives: save.rv, fresh, early, ending, won };
}

/** Take a Double-Down entry bet (the bank). Not checked against, and never counted toward, the daily cap. */
export function placeDdBet(wallet, amount, { today = dailyDate(), now = Date.now(), token } = {}) {
  const next = mergeWallet(wallet), bet = Number(amount);
  if (!Number.isInteger(bet) || bet < DD_RULES.min || bet > DD_RULES.max) return { wallet: next, ok: false, reason: 'range' };
  if (!/^[a-z0-9-]{6,40}$/.test(String(token || ''))) return { wallet: next, ok: false, reason: 'token' };
  const spent = spendFrom(next, { chips: bet }, { id: 'msd:' + today + ':' + token, now, x: { b: bet } });
  return spent.ok ? { wallet: spent.wallet, ok: true, betId: spent.id } : { wallet: spent.wallet, ok: false, reason: 'chips' };
}

/** The bank after `wins` games won: it doubles every DD_RULES.every wins, at most DD_RULES.doubles times. 0 before the first double. */
export const ddDoubles = wins => Math.min(DD_RULES.doubles, Math.floor((Number(wins) || 0) / DD_RULES.every));
export const ddBank = (bet, wins) => ddDoubles(wins) >= 1 ? bet * 2 ** ddDoubles(wins) : 0;

/** Cash out once: the bank for the wins the hub counted. */
export function cashOutDd(wallet, betId, wins, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet);
  const match = String(betId || '').match(DD_ID), entry = match && next.entries[betId];
  if (!entry || !entry.g || !(entry.g.chips < 0)) return { wallet: next, ok: false, reason: 'bet' };
  if (ddDoubles(wins) < 1) return { wallet: next, ok: false, reason: 'wins' };
  const bet = -entry.g.chips, payout = ddBank(bet, wins);
  const winId = 'msd:win:' + match[1] + ':' + match[2];
  const paid = grantOnce(next, winId, { chips: payout }, { now });
  if (!paid.changed) return { wallet: next, ok: false, reason: 'settled' };
  paid.wallet.entries[winId].x = { w: wins };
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

// A win is only paid for a bet this bridge placed in this page session, once,
// and no sooner than minGameMs after it. `claims` answers the table's claim buttons.
/**
 * Magma Storm's Poké Center secrets: ms:secret:<name>, written once with its time and no grant (cosmetic).
 * 'radio' is the Team Thaw ad on the old radio; 'bare' a Quick Play Hard win with no item used.
 */
export function markMagmaSecret(name, onChange = () => {}) {
  if (name !== 'radio' && name !== 'bare') return false;
  const wallet = readWallet(), id = 'ms:secret:' + name;
  if (wallet.entries[id]) return true;
  wallet.entries[id] = { at: Math.floor(Date.now() / 1000) };
  writeWallet(wallet);
  try { onChange(); } catch {}
  return true;
}

export function createMagmaBridge({ onChange = () => {}, claims = null, log = (...args) => console.log(...args) } = {}) {
  const open = new Map();
  // Story's clock for the stage being played ({ run, at }), and the open Double-Down runs.
  let storyClock = null;
  const ddOpen = new Map();
  const clockSeconds = run => {
    if (!storyClock || storyClock.run !== run) return 0;
    const secs = Math.min(STORY.stageMaxSeconds, (Date.now() - storyClock.at) / 1000);
    storyClock = null;
    return secs;
  };
  const changed = () => { try { onChange(); } catch {} };
  const chips = () => walletBalance(readWallet()).chips || 0;
  const status = () => {
    const won = casinoDailyNet(readWallet(), dailyDate());
    return { chips: chips(), wonToday: won, capLeft: Math.max(0, MAGMA.dailyCap - won) };
  };
  const betSize = id => { const e = readWallet().entries[id]; const u = betUnit(e); return u ? -e.g[u] : 0; };
  const token = () => (globalThis.crypto?.randomUUID?.() || Date.now().toString(36) + Math.random().toString(36).slice(2)).toLowerCase();

  return async function handle(data = {}) {
    switch (data.op) {
      case 'status':
        return { ok: true, ...status() };

      case 'rewards': {
        if (!claims) return { ok: false, reason: 'op', ...status() };
        const s = claims.state();
        return { ok: true, signedIn: s.signedIn, daily: s.daily, bailout: s.bailout, ...status() };
      }
      case 'claim': {
        if (!claims) return { ok: false, reason: 'op', ...status() };
        const result = await claims.claim(data.kind, {});
        return { ...result, ...status() };
      }

      case 'bet': {
        const placed = placeMagmaBet(readWallet(), data.mode, data.bet, { token: token() });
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
          if (Date.now() - bet.at < MAGMA.minGameMs) reason = 'early';
          else {
            const paid = settleMagmaWin(readWallet(), data.betId);
            if (paid.ok) {
              writeWallet(paid.wallet);
              try { onChange(); } catch {}
              ({ payout, profit, capped } = paid);
              // A Hard win with no item used: Bare Hands, a Poké Center secret (src/hub/secrets.js). Cosmetic.
              if (bet.mode === 'hard' && data.items === 0) markMagmaSecret('bare', onChange);
              // The main board, built from the profit just paid (the frame's snapshot can't be read).
              if (profit > 0) {
                try { recordBest('magma-storm', { slug: 'magma-storm', profit, won: true, real: true, finished: true }); }
                catch (error) { log('Magma Storm: best not recorded.', error.message); }
              }
            } else reason = paid.reason;
          }
        }
        const streak = magmaStreak(readWallet(), bet.mode);
        submitMagmaScore(bet.mode, profit, streak.best)
          .then(result => { if (!result.ok) log('Magma Storm: score not posted (' + result.reason + ').'); })
          .catch(error => log('Magma Storm: score not posted.', error.message));
        return { ok: !reason, reason, payout, profit, capped, streak: streak.current, best: streak.best, ...status() };
      }

      // A secret the Poké Center lists (src/hub/secrets.js). The frame can only name the radio; Bare Hands is
      // recorded above, by the hub, when it pays a Hard win.
      case 'secret':
        return data.name === 'radio' ? { ok: markMagmaSecret('radio', onChange) } : { ok: false, reason: 'op' };
      // Story: the save, the endings (titles), and the buddy for the scenes.
      case 'story': {
        const state = storyState(readWallet());
        let buddy = null;
        try { const b = storedBuddy(); if (b && Number.isInteger(b.species)) buddy = { species: b.species, shiny: !!b.shiny, art: buddySpArt(b) }; } catch {}
        return { ok: true, ...state, titles: state.endings.map(key => STORY.endings[key]), handle: String(getHandle() || '').slice(0, 40),
                 buddy, signedIn: hasIdentity(), pay: STORY.pay, ...status() };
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
        // The secret ending is shared with Poké Idle, written exactly as Shotgun Roulette writes its own. Never cleared.
        if (data.ending === 'secret') writeStored(STORY.secretKey, true);
        if (done.won && !done.early) {
          postRpc('submit_magma_storm_story', { p_seconds: Math.round(done.seconds), p_revives: done.revives })
            .then(result => { if (!result.ok) log('Magma Storm: story time not posted (' + result.reason + ').'); })
            .catch(error => log('Magma Storm: story time not posted.', error.message));
        }
        const state = storyState(readWallet());
        return { ok: true, payout: done.payout, seconds: Math.round(done.seconds), early: done.early, fresh: done.fresh.map(key => STORY.endings[key]),
                 titles: state.endings.map(key => STORY.endings[key]), ...status() };
      }

      // Double-Down: the entry bet, each game as it ends, and the cash-out. Only Story's clear opens it.
      case 'dd-bet': {
        if (!storyState(readWallet()).cleared) return { ok: false, reason: 'locked', ...status() };
        const placed = placeDdBet(readWallet(), data.bet, { token: token() });
        if (!placed.ok) return { ok: false, reason: placed.reason, ...status() };
        writeWallet(placed.wallet);
        changed();
        ddOpen.set(placed.betId, { bet: Number(data.bet), wins: 0, last: Date.now() });
        return { ok: true, betId: placed.betId, bank: 0, ...status() };
      }
      case 'dd-game': {
        const run = ddOpen.get(data.betId);
        if (!run) return { ok: false, reason: 'bet' };
        if (data.won !== true) { ddOpen.delete(data.betId); return { ok: true, lost: true, wins: run.wins, bank: 0 }; }
        if (Date.now() - run.last < DD_RULES.minGameMs) return { ok: false, reason: 'early', wins: run.wins, bank: ddBank(run.bet, run.wins) };
        run.wins++;
        run.last = Date.now();
        return { ok: true, wins: run.wins, bank: ddBank(run.bet, run.wins) };
      }
      case 'dd-cashout': {
        const run = ddOpen.get(data.betId);
        if (!run) return { ok: false, reason: 'bet', ...status() };
        const paid = cashOutDd(readWallet(), data.betId, run.wins);
        if (!paid.ok) return { ok: false, reason: paid.reason, ...status() };
        ddOpen.delete(data.betId);
        writeWallet(paid.wallet);
        changed();
        postRpc('submit_magma_storm_dd', { p_bet: paid.bet, p_cashout: paid.payout, p_wins: run.wins })
          .then(result => { if (!result.ok) log('Magma Storm: cash-out not posted (' + result.reason + ').'); })
          .catch(error => log('Magma Storm: cash-out not posted.', error.message));
        return { ok: true, payout: paid.payout, wins: run.wins, ...status() };
      }

      // Multiplayer: the buddies of the two players, by display name, from the public buddy board
      // (the sandboxed table can't read it itself). Unknown names have no buddy.
      case 'buddies': {
        const names = (Array.isArray(data.handles) ? data.handles : []).filter(h => typeof h === 'string' && h.length <= 40).slice(0, 2);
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
          log('Magma Storm: buddies unavailable.', error.message);
          return { ok: true, buddies: {} };
        }
      }

      // The room code, copied for the player: a sandboxed frame usually may not write to the clipboard.
      case 'copy': {
        const text = typeof data.text === 'string' ? data.text : '';
        if (!/^[A-Z0-9]{4,8}$/.test(text)) return { ok: false, reason: 'text' };
        try { await navigator.clipboard.writeText(text); return { ok: true }; } catch (error) { return { ok: false, reason: 'clipboard' }; }
      }

      // The menu's last door (Quick Play or Story), kept here because the sandboxed frame has no storage.
      case 'menu': {
        if (data.last === 'quick' || data.last === 'story') writeStored(MENU_KEY, data.last);
        const last = readStored(MENU_KEY, null);
        return { ok: true, last: last === 'quick' || last === 'story' ? last : null };
      }

      case 'board':
        try {
          return { ok: true, rows: await magmaBoard(data.mode) };
        } catch (error) {
          log('Magma Storm: leaderboard unavailable.', error.message);
          return { ok: false, reason: 'board', rows: [] };
        }

      default:
        return { ok: false, reason: 'op' };
    }
  };
}
