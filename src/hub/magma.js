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
import { request, freshSession, hasIdentity, ANON_TOKEN } from './backend.js';
import { recordBest } from './scores.js';
import { casinoDailyNet, CASINO_CAP } from './casino.js';
import { readStored, writeStored } from './store.js';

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
  if (!Object.hasOwn(MAGMA.pays, mode)) return [];
  const rows = await request('/rest/v1/rpc/magma_storm_top', { method: 'POST', token: ANON_TOKEN, body: { p_mode: mode } });
  return (Array.isArray(rows) ? rows : []).slice(0, 10).map(row => ({
    handle: String(row.handle || '').slice(0, 40),
    coins_won: Math.trunc(Number(row.coins_won)) || 0,
    best_streak: Math.max(0, Math.trunc(Number(row.best_streak)) || 0)
  }));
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
