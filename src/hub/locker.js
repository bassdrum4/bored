// What the player has equipped across the Pokémon games: one store, the wallet ledger, so it syncs and merges
// across devices exactly like the buddy does (src/hub/gacha.js, cfg:buddy:<stamp>).
//
//   cfg:eq:<stamp>-<uuid>   x = { k: slot, v: value }; for each slot the latest entry counts
//
// Slots:
//   title     a title id from TITLES, or '' for none
//   hat       a hat id from HATS, or '' for none
//   note      Relic Song's note skin: an id from NOTE_SKINS
//   showcase  up to three species for the trainer card, in order
// The buddy and its look keep their own entries (cfg:buddy, gacha.js setBuddy): every game that draws the buddy
// already reads those, and the Locker writes them through setBuddy.
//
// The Poké Center's Locker writes here; Relic Song reads `note` through parent.__boredGacha.relic, and its own
// option writes back through the same door, so the two never disagree. Unlocks are each game's to decide: a
// game draws a locked value as its default (Relic Song's skin() already does), and the Locker only offers what
// the player has.
import { mergeWallet, readWallet, writeWallet } from './rewards.js';

export const TITLES = Object.freeze([
  { id: 'field-researcher', name: 'Field Researcher', game: 'poke-idle' }
]);
export const HATS = Object.freeze([
  { id: 'golden-top-hat', name: 'Golden top hat', game: 'poke-idle' }
]);
// Relic Song's note skins, in its own order (relic-song.html SKINS).
export const NOTE_SKINS = Object.freeze([
  { id: 'classic', name: 'Classic' },
  { id: 'charm', name: 'Shiny Charm' },
  { id: 'crown', name: 'Crown' }
]);
export const SHOWCASE_SIZE = 3;
const SLOTS = {
  title: v => v === '' || TITLES.some(t => t.id === v),
  hat: v => v === '' || HATS.some(h => h.id === v),
  note: v => NOTE_SKINS.some(s => s.id === v),
  showcase: v => Array.isArray(v) && v.length <= SHOWCASE_SIZE && new Set(v).size === v.length && v.every(n => Number.isInteger(n) && n >= 1 && n <= 1025)
};
export const EQUIP_SLOTS = Object.freeze(Object.keys(SLOTS));
const PREFIX = 'cfg:eq:';
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const uuid = () => globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);

/** Each slot's equipped value, or undefined where the player has never chosen one. */
export function readEquipped(wallet) {
  const entries = mergeWallet(wallet).entries, latest = {};
  for (const [id, entry] of Object.entries(entries)) {
    if (!id.startsWith(PREFIX)) continue;
    const x = object(entry.x);
    if (!Object.hasOwn(SLOTS, x.k) || !SLOTS[x.k](x.v)) continue;
    // The id leads with the milliseconds, so ids sort in the order they were written.
    if (!latest[x.k] || id > latest[x.k].id) latest[x.k] = { id, v: x.v };
  }
  return Object.fromEntries(Object.entries(latest).map(([k, { v }]) => [k, Array.isArray(v) ? v.slice() : v]));
}

/** Equip `value` in `slot`. Refused for an unknown slot or value, and when it is already what is equipped. */
export function equip(wallet, slot, value, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet);
  if (!Object.hasOwn(SLOTS, slot) || !SLOTS[slot](value)) return { wallet: next, ok: false, reason: 'unknown' };
  const held = readEquipped(next)[slot];
  if (JSON.stringify(held) === JSON.stringify(value)) return { wallet: next, ok: false, reason: 'same' };
  next.entries[PREFIX + Math.floor(now).toString(36).padStart(9, '0') + '-' + uuid()] = { at: Math.floor(now / 1000), x: { k: slot, v: value } };
  return { wallet: next, ok: true };
}

/** This browser's copy: read, and write through the ledger. `onChange` runs after a write (the hub syncs). */
export function equippedStore({ onChange = () => {} } = {}) {
  return {
    state: () => { try { return readEquipped(readWallet()); } catch { return {}; } },
    equip(slot, value) {
      const result = equip(readWallet(), slot, value);
      if (result.ok) { writeWallet(result.wallet); try { onChange(slot, value); } catch {} }
      return { ok: result.ok, reason: result.reason };
    }
  };
}
