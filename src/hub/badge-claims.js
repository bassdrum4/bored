// Collectible-badge claims: wallet entries the server's my_badge_collection() reads
// from player_state (supabase/migrations/20261202000000_legendary_story_badges.sql).
// Each is written once, carries no currency (no `g`), and is not a reserved id, so it
// pays nothing and merges across devices like any other ledger entry.
//   badge:all-in:sr | badge:all-in:ms   a Double or Nothing / Double-Down bank reached 16x
//   badge:secret:sr | badge:secret:ms   a secret ending, from the flag Poké Idle also reads
//   badge:graduate                      Prof Penguin's final showdown beaten (Poké Idle Classic)
import { readWallet, writeWallet, mergeWallet } from './rewards.js';
import { readStored } from './store.js';

export const ALL_IN_MULTIPLIER = 16;

/** Record a claim once. True when the wallet gained it. */
export function recordBadgeClaim(id, x = null, { now = Date.now() } = {}) {
  const wallet = readWallet();
  if (wallet.entries[id]) return false;
  const next = mergeWallet(wallet);
  next.entries[id] = { at: Math.floor(now / 1000), ...(x ? { x } : {}) };
  writeWallet(next);
  return true;
}

/**
 * Feats this browser already shows in local flags and saves: written as claims on the
 * badge picker's next check, so players who found them before the badges existed get them.
 */
export function claimStoredBadgeFeats({ now = Date.now() } = {}) {
  let changed = false;
  if (readStored('bored.shotgun.secretEnding', false) === true) changed = recordBadgeClaim('badge:secret:sr', null, { now }) || changed;
  if (readStored('bored.magma.secretEnding', false) === true) changed = recordBadgeClaim('badge:secret:ms', null, { now }) || changed;
  // Poké Idle Classic: finalWin() sets S.beat (the day) and files the graduation letter.
  const save = readStored('bored.poke-idle.save', null);
  const beat = save && typeof save === 'object' ? save.beat : null;
  const letter = !!(save && save.mail && save.mail.got && save.mail.got['prof-graduation']);
  if ((typeof beat === 'string' && beat) || letter)
    changed = recordBadgeClaim('badge:graduate', typeof beat === 'string' ? { d: beat.slice(0, 20) } : null, { now }) || changed;
  return changed;
}
