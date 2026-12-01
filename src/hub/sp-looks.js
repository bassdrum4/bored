// SP looks, as one system: every special look a player owns, from wherever it comes from, worn the same way in
// every game that draws their Pokémon.
//
//   Poké Gacha SP skins  owned per line (hatched or bought in Poké TD) or granted outright (cfg:grant:sp:<id>);
//                        their art is games/content/poke-gacha/sp/<id>-<form>.png, one file per form they cover
//   Poké Idle specials   owned in Poké Idle's saves (src/hub/sp-idle.js); look id 'idle-<special id>'
//
// Ownership is only read here, never moved or copied. What a line wears is the one per-line look the player sets,
// cfg:look:<stamp> = { l: line, look } in the wallet ledger (src/hub/gacha.js), which syncs like the buddy does. A line
// wears at most one SP look at a time; a skin dresses the forms it was drawn for, a Poké Idle special its own species.
// Poké Idle reads and writes the same setting through window.__boredSp (main.js): there a special still brings its
// stats, as it always has; everywhere else every SP look is art only.
//
// SP looks are cosmetic and stay with the account: nothing trades, gifts or sells them. Collector trades move the base
// species alone (src/hub/trades.js), so a traded Pokémon never takes its look along.
import { mergeWallet, readWallet, writeWallet } from './rewards.js';
import { gachaState, lineOf, lookFor, skinList, skinById, spArtPath, mon } from './gacha.js';
import { IDLE_SP, IDLE_PREFIX, idleSpOf, isIdleLook } from './sp-idle.js';

const uuid = () => globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36);
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const isSp = look => typeof look === 'string' && look !== 'normal' && look !== 'shiny';

/**
 * Every SP look this player owns: { id, kind ('skin' | 'idle'), name, line, forms (species it dresses), species (the
 * one to show it on), on (worn now), grant }.
 */
export function ownedSpLooks(state) {
  const out = [], seen = new Set();
  const add = look => { if (!seen.has(look.id)) { seen.add(look.id); out.push(look); } };
  const wearing = line => (state.lines[line] && state.lines[line].look) || (state.spLines || {})[line] || 'normal';
  for (const skin of skinList()) {
    const line = lineOf(skin.species);
    const has = (state.lines[line] && state.lines[line].skins.includes(skin.id)) || (state.granted || []).includes(skin.id);
    if (has) add({ id: skin.id, kind: 'skin', name: skin.name, line, forms: skin.forms.slice(), species: skin.forms.includes(skin.species) ? skin.species : skin.forms[0],
      on: wearing(line) === skin.id, grant: !!skin.grant });
  }
  for (const sp of IDLE_SP) {
    if (!(state.idleOwned || []).includes(sp.id)) continue;
    const id = IDLE_PREFIX + sp.id, line = lineOf(sp.species);
    add({ id, kind: 'idle', name: sp.name, line, forms: [sp.species], species: sp.species, on: wearing(line) === id, grant: false });
  }
  return out.sort((a, b) => a.line - b.line || a.species - b.species || (a.id < b.id ? -1 : 1));
}

/** The SP looks this player doesn't have yet, with a hint where there is one. Grant-only skins never show. */
export function lockedSpLooks(state) {
  const owned = new Set(ownedSpLooks(state).map(l => l.id));
  const out = [];
  for (const skin of skinList()) if (!skin.grant && !owned.has(skin.id)) out.push({ id: skin.id, hint: 'An SP skin: hatch it in Poké TD, or buy it in its Shop.' });
  for (const sp of IDLE_SP) if (!owned.has(IDLE_PREFIX + sp.id)) out.push({ id: IDLE_PREFIX + sp.id, hint: sp.hint, gate: sp.gate || null });
  return out;
}

/** A buddy's SP art as a full URL, for games that draw the buddy themselves (null when it wears none). */
export function buddySpArt(buddy) {
  if (!buddy || !buddy.skin) return null;
  const path = spArtPath(buddy.skin, buddy.species);
  try { return path ? new URL(path, location.href).href : null; } catch { return null; }
}

/** The SP look a species wears right now, or null: { id, kind, name, art } (art relative to the hub). */
export function spLookFor(state, num) {
  const look = lookFor(state, num);
  if (!isSp(look)) return null;
  const idle = idleSpOf(look);
  return { id: look, kind: idle ? 'idle' : 'skin', name: idle ? idle.name : skinById(look)?.name || 'SP', art: spArtPath(look, num) };
}

/**
 * Wear `look` (an owned SP look id) on its line, or take the line's SP look off (look null). One per line: putting one
 * on replaces whatever the line wore. Refused for a look the player doesn't own, or one that doesn't belong to the line.
 */
export function setSpLook(wallet, line, look, { now = Date.now() } = {}) {
  const next = mergeWallet(wallet), state = gachaState(next);
  if (!Number.isInteger(line) || !mon(line)) return { wallet: next, ok: false, reason: 'unknown' };
  if (look !== null) {
    const owned = ownedSpLooks(state).find(l => l.id === look);
    if (!owned || owned.line !== line) return { wallet: next, ok: false, reason: 'locked' };
  }
  const wearing = (state.lines[line] && state.lines[line].look) || state.spLines[line] || 'normal';
  const value = look === null ? (isSp(wearing) ? 'normal' : wearing) : look;
  if (value === wearing) return { wallet: next, ok: false, reason: 'same' };
  next.entries['cfg:look:' + Math.floor(now).toString(36).padStart(9, '0') + '-' + uuid()] = { at: Math.floor(now / 1000), x: { l: line, look: value } };
  return { wallet: next, ok: true, look: value };
}

/**
 * The bridge Poké Idle uses (window.__boredSp in main.js): what a species' line wears, and a way to set it. `lineLook`
 * is undefined until the player has ever chosen a look for that line here or there, so Poké Idle keeps its own save's
 * look for lines nobody has set.
 */
export function spBridge({ onChange = () => {} } = {}) {
  // Poké Idle asks for every mon it draws: the state is read once, then kept for a moment (cleared on every write).
  let cached = null, at = 0;
  const state = () => { if (!cached || Date.now() - at > 2000) { cached = gachaState(readWallet()); at = Date.now(); } return cached; };
  const lineLook = num => {
    const entries = readWallet().entries, line = lineOf(Number(num));
    let best = null;
    for (const [id, entry] of Object.entries(entries)) {
      if (!id.startsWith('cfg:look:') || object(entry.x).l !== line) continue;
      if (!best || id > best[0]) best = [id, entry];
    }
    return best ? String(object(best[1].x).look) : undefined;
  };
  return {
    lineLook,
    // The SP look a species wears now (owned and covering it), with a full art URL; null for none.
    lookFor: num => { try { const sp = spLookFor(state(), Number(num)); return sp ? { ...sp, art: new URL(sp.art, location.href).href } : null; } catch { return null; } },
    // Poké Idle's own Look buttons: 'idle-<special>' to wear its special, null to take any SP look off the line.
    set: (num, look) => {
      const result = setSpLook(readWallet(), lineOf(Number(num)), look);
      if (result.ok) { writeWallet(result.wallet); cached = null; try { onChange(); } catch {} }
      return { ok: result.ok, reason: result.reason };
    },
    isIdleLook
  };
}
