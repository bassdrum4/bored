import { readWallet, writeWallet, mergeWallet } from './rewards.js';
import { readStored } from './store.js';


/** Count distinct secret endings using the same ledger keys as badge eligibility. */
export function secretEndingProgress(entries = readWallet().entries) {
  return Number(Object.hasOwn(entries, 'sr:story:end:secret') || Object.hasOwn(entries, 'badge:secret:sr'))
    + Number(Object.hasOwn(entries, 'ms:story:end:secret') || Object.hasOwn(entries, 'badge:secret:ms'));
}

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
  // The secret endings the story games already flag in this browser.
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
