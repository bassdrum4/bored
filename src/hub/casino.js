// The casino's shared daily cap: one 3,000-chip limit on net winnings a day,
// across every Quick Play casino game. Shotgun Roulette (src/hub/roulette.js)
// and Magma Storm (src/hub/magma.js) both ask casinoDailyNet() before they take
// a bet or pay a win, so a day's winnings at one table leave less room at the other.
// The server keeps the same count: casino_daily_net() in sql/casino_cap.sql.
//
// Only Quick Play counts: a game's ledger pair is
//   spend:<prefix>:<day>:<normal|hard>:<token>   the bet (negative chips or coins)
//   <prefix>:win:<day>:<normal|hard>:<token>     the payout, once
// Story payouts, Double or Nothing / Double-Down and anything else use other ids
// and never match, so they stay outside the cap.
import { mergeWallet } from './rewards.js';

export const CASINO_CAP = 3000;
// One prefix per Quick Play game. Add a table here and it shares the cap.
export const CASINO_GAMES = Object.freeze({ sr: 'shotgun-roulette', ms: 'magma-storm' });

const QUICK_BET = /^spend:([a-z]+):(\d{4}-\d{2}-\d{2}):(normal|hard):([a-z0-9-]{6,40})$/;
const unitOf = entry => entry && entry.g ? (entry.g.chips < 0 ? 'chips' : entry.g.coins < 0 ? 'coins' : null) : null;

/** Net profit across every casino game's Quick Play on one Detroit day: payouts less bets, losses included. */
export function casinoDailyNet(wallet, day) {
  const entries = mergeWallet(wallet).entries;
  let net = 0;
  for (const [id, entry] of Object.entries(entries)) {
    const m = id.match(QUICK_BET);
    if (!m || m[2] !== day || !Object.hasOwn(CASINO_GAMES, m[1])) continue;
    const unit = unitOf(entry);
    if (!unit) continue;
    const win = entries[m[1] + ':win:' + m[2] + ':' + m[3] + ':' + m[4]];
    const payout = win && win.g && win.g[unit] > 0 ? win.g[unit] : 0;
    net += payout + entry.g[unit];
  }
  return net;
}
