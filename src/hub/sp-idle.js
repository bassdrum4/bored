// Poké Idle's special editions as SP looks (poke-idle.html SPECIALS), for the rest of Bored.
//
// Ownership stays where it is: a box entry in one of Poké Idle's saves wearing `special: <id>` (both saves sync
// through src/hub/saves-bridge.js). Nothing here writes them. Outside Poké Idle a special is a look only: its art in
// place of the species' sprite, never its stats, type, moves or Mega.
//
// Their look id everywhere else in Bored is 'idle-<special id>' (in the per-line look, cfg:look, and as a buddy's
// skin), which never collides with a Poké Gacha skin id and fits set_buddy's skin pattern on the server.
import { readStored } from './store.js';

export const IDLE_SP = Object.freeze([
  { id: 'bday-ceruledge', species: 937, name: 'Birthday Ceruledge', art: 'games/content/poke-idle/937-birthday.png',
    hint: 'A present in Poké Idle\'s mail, for a birthday.' },
  { id: 'prof-empoleon', species: 395, name: 'Prof Penguin\'s Mega Empoleon', art: 'games/content/pokedoku/sprites/prof-empoleon.png', gate: 'story',
    hint: 'Some professors only hand over their partner after a final showdown.' },
  { id: 'griseous-giratina', species: 487, name: 'Griseous Orb Giratina', art: 'games/content/pokedoku/sprites/10007.png', gate: 'story',
    hint: 'Replay an old fight, and answer it in kind.' }
]);
export const IDLE_PREFIX = 'idle-';
export const isIdleLook = look => typeof look === 'string' && look.startsWith(IDLE_PREFIX);
/** The special behind an 'idle-<id>' look, or null. */
export const idleSpOf = look => isIdleLook(look) ? IDLE_SP.find(s => IDLE_PREFIX + s.id === look) || null : null;

const IDLE_SAVES = ['bored.poke-idle.save', 'bored.poke-idle.story'];
/** The special ids this browser's Poké Idle saves hold (any box entry with `special`). */
export function idleSpOwned() {
  const out = new Set();
  for (const key of IDLE_SAVES) {
    const save = readStored(key, null);
    const box = save && typeof save === 'object' && save.box && typeof save.box === 'object' ? save.box : {};
    for (const b of Object.values(box)) if (b && typeof b.special === 'string' && IDLE_SP.some(s => s.id === b.special)) out.add(b.special);
  }
  return out;
}
/** Is the look an Idle special this player owns, for this species? */
export const idleLookOk = (look, species, owned = idleSpOwned()) => { const sp = idleSpOf(look); return !!sp && owned.has(sp.id) && (species == null || sp.species === species); };
