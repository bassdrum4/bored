// Every secret in the Poké Center's games, in one list. The Secrets tab and the Home count both read it,
// so they always agree. To add one, add an entry:
//
//   id       stable id; the Center remembers the day it first saw each one found (bored.poke-center.seen.v1)
//   game     the slug of the game the secret lives in (its group on the page)
//   name     what it is called once found
//   about    one line, once found: what it is and what it unlocked
//   hint     a short cryptic nudge for the unfound row. Never the solution.
//   found    ctx => false, true, or the time it happened (ms since the epoch) when a save records it
//   gate     'story': tied to Poké Idle Story Year 3. Until Year 3 is cleared an unfound row shows only
//            "??? · Finish the story first." with no hint.
//   track    the id of a Relic Song hidden track the row would name; until that track is open, the row is
//            treated like an unfound one (name and about stay hidden).
//   go       { game, label } for a found row that opens something
//
// `ctx` is what src/hub/poke-center.js reads from the games' own saves (secretContext there). Nothing here
// writes a save. ctx.entries is the wallet ledger (src/hub/rewards.js), where Poké TD, Shotgun Roulette and
// Magma Storm record what they need; ctx.dokuSecrets is Pokédoku's own save, ctx.relicHidden Relic Song's.
import { DEX } from './gacha-dex.js';

const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
// A Poké Idle Story achievement: S.ach[id] is the time it was earned.
const idleAch = id => ctx => Number(object(ctx.idleAch)[id]) || false;
// A ledger entry's time (its `at` is in seconds), or false when it isn't there.
const at = entry => entry ? (Number(entry.at) || 0) * 1000 || true : false;
const ledger = id => ctx => at(object(ctx.entries)[id]);
// The earliest ledger entry whose id matches and passes `test`, as its time.
const firstEntry = (pattern, test = () => true) => ctx => {
  let best = false;
  for (const [id, entry] of Object.entries(object(ctx.entries))) {
    if (!pattern.test(id) || !test(object(entry), id)) continue;
    const when = at(entry);
    if (best === false || (when !== true && (best === true || when < best))) best = when;
  }
  return best;
};
// A Relic Song hidden track an event opened (save.hidden, its time). A save from before those were kept still
// counts what was open then: Sssssssnakes after Meloetta's finale, It's started. Go. after Story Year 1.
const relicHidden = id => ctx => {
  const when = Number(object(ctx.relicHidden)[id]);
  if (when) return when;
  if (id === 'snakes' && (ctx.idleSnakes || ctx.relicSnakesKept)) return true;
  if (!ctx.relicLegacy) return false;
  return id === 'snakes' ? (ctx.relicSnakesKept == null && !!object(ctx.relicBadges)[4]) : id === 'started' ? !!object(ctx.cleared)[1] : false;
};
// Pokédoku's own secrets: bored.pokedoku.secrets = { <id>: ms }, written by the game.
const dokuSecret = id => ctx => Number(object(ctx.dokuSecrets)[id]) || false;
// Poké TD's finished battles: td:run:<uuid>, x = { st stage, s stars (0 = lost), tm species deployed }.
const RUN = /^td:run:/;
const won = entry => Number(object(entry.x).s) > 0 && Array.isArray(object(entry.x).tm);
// Team Rocket's trio: Meowth, Arbok, Weezing.
const ROCKET = [52, 24, 110];
const typesOf = n => String((DEX[n - 1] || [])[1] || '').split('/').filter(Boolean);
/** A team of `size` or more that all share one type. */
export function oneType(team, size = 8) {
  if (!Array.isArray(team) || team.length < size) return false;
  return typesOf(team[0]).some(type => team.every(n => typesOf(n).includes(type)));
}
export const SECRETS = Object.freeze([
  /* ── Poké Idle ── */
  { id: 'idle-three-words', game: 'poke-idle', name: 'Three Words',
    about: 'A secret achievement in Story Year 2: Prof Penguin\'s first letter of the year, read.',
    hint: 'Some letters are worth opening the moment they arrive.', found: idleAch('st_three') },
  { id: 'idle-small-things', game: 'poke-idle', name: 'Write Down the Small Things', gate: 'story',
    about: 'After the credits, you wrote one of the story\'s secrets on the notebook\'s last page.',
    hint: 'Write down the small things.', found: idleAch('sc_small'), go: { game: 'poke-idle', label: 'Go' } },
  { id: 'idle-own-table', game: 'poke-idle', name: 'You Beat It at Its Own Table?', gate: 'story',
    about: 'A secret achievement: Prof Penguin\'s finale, reached after beating the dealer at its own table on Hard.',
    hint: 'Finish the story first.', found: idleAch('sc_table') },
  { id: 'idle-reflection', game: 'poke-idle', name: 'You Went There Too', gate: 'story',
    about: 'A secret achievement from a finale replay. Unlocked the Griseous Orb Giratina look in Poké Idle.',
    hint: 'Finish the story first.', found: idleAch('sc_reflection'), go: { game: 'poke-idle', label: 'Go' } },
  { id: 'idle-paid', game: 'poke-idle', name: 'Paid in Full', gate: 'story',
    about: 'A secret achievement: the note under the hat at the Shotgun Roulette table, read after the credits.',
    hint: 'Finish the story first.', found: idleAch('sc_paid') },
  { id: 'idle-seven', game: 'poke-idle', name: 'Seven', gate: 'story', track: 'sssssssnakes',
    about: 'A secret achievement: Sssssssnakes\' letter, the night before.',
    hint: 'Finish the story first.', found: idleAch('sc_seven') },
  { id: 'idle-bonded', game: 'poke-idle', name: 'Nobody Left Behind', gate: 'story',
    about: 'A secret achievement: Year 3 cleared with everyone.',
    hint: 'Finish the story first.', found: idleAch('sc_bonded') },

  /* ── Pokédoku ── */
  { id: 'doku-long-freeze', game: 'pokedoku', name: 'The Long Freeze',
    about: 'A whole grid answered with Ice types, on a board where every square allows one.',
    hint: 'Nine squares, all of them cold.', found: dokuSecret('freeze'), go: { game: 'pokedoku', label: 'Go' } },
  { id: 'doku-penguin', game: 'pokedoku', name: 'Penguin\'s Board',
    about: 'A hand-made board behind the code PENGUIN: Piplup\'s line and the legends that woke in the Long Freeze. Solved.',
    hint: 'Some codes aren\'t random.', found: dokuSecret('penguin'), go: { game: 'pokedoku', label: 'Go' } },
  { id: 'doku-the-list', game: 'pokedoku', name: 'Who Wrote the List',
    about: 'A grid filled with one Pokémon from each region, Gen 1 to Gen 9, in reading order.',
    hint: 'The list goes in order.', found: dokuSecret('list'), go: { game: 'pokedoku', label: 'Go' } },

  /* ── Poké TD ── */
  { id: 'td-thaw-grunt', game: 'poke-gacha', name: 'Not Every Grunt Wears an R',
    about: 'A Team Thaw grunt in a white coat, with a melting-snowflake pin, stood in for a Rocket grunt before a stage. You caught him at it.',
    hint: 'Not every grunt wears an R.', found: ledger('pg:secret:thaw') },
  { id: 'td-blasting-off', game: 'poke-gacha', name: 'Blasting Off Again',
    about: 'A stage cleared with Meowth, Arbok and Weezing all in the squad. Jessie and James had something to say about it.',
    hint: 'Prepare for trouble.', found: firstEntry(RUN, entry => won(entry) && ROCKET.every(n => entry.x.tm.includes(n))), go: { game: 'poke-gacha', label: 'Go' } },
  { id: 'td-one-type', game: 'poke-gacha', name: 'One Type Only',
    about: 'A stage cleared with all eight squad slots sharing one type.',
    hint: 'Eight of a kind.', found: firstEntry(RUN, entry => won(entry) && oneType(entry.x.tm)), go: { game: 'poke-gacha', label: 'Go' } },

  /* ── Shotgun Roulette ── */
  { id: 'roulette-chair', game: 'shotgun-roulette', name: 'Prof Penguin\'s chair',
    about: 'An empty chair and a hat at the table, after Poké Idle\'s Year 2 camp. Click it to read the note.',
    hint: 'Someone at the table owes a rematch.', found: ctx => !!ctx.penguin.hat, go: { game: 'shotgun-roulette', label: 'Go' } },
  { id: 'roulette-paid', game: 'shotgun-roulette', name: 'The note, paid', gate: 'story',
    about: 'The note under the hat changes once Prof Penguin\'s debt is paid in Poké Idle\'s Year 3.',
    hint: 'Finish the story first.', found: ctx => !!ctx.penguin.paidSeen, go: { game: 'shotgun-roulette', label: 'Go' } },
  { id: 'roulette-seat-taken', game: 'shotgun-roulette', name: 'Seat Taken',
    about: 'Story\'s secret ending: the chair at the table, and who it was kept for.',
    hint: 'That seat is taken.', found: ledger('sr:story:end:secret'), go: { game: 'shotgun-roulette', label: 'Go' } },
  { id: 'roulette-never-fell', game: 'shotgun-roulette', name: 'Never Fell',
    about: 'Story cleared without a single Revive.',
    hint: 'He never died at this table either.', found: ledger('sr:story:end:nofall') },
  { id: 'roulette-house-loses', game: 'shotgun-roulette', name: 'The House Can Lose',
    about: 'A Double or Nothing run ridden all the way to 16x, and cashed out.',
    hint: 'Ride it all the way up.', found: firstEntry(/^srd:win:/, entry => Number(object(entry.x).r) >= 4) },

  /* ── Magma Storm ── */
  { id: 'magma-batch-0001', game: 'magma-storm', name: 'Batch 0001',
    about: 'Story\'s secret ending.',
    hint: 'Some valves are worth turning.', found: ledger('ms:story:end:secret'), go: { game: 'magma-storm', label: 'Go' } },
  { id: 'magma-keeper', game: 'magma-storm', name: 'Keeper of the Flame',
    about: 'Story\'s other ending: you took Heatran\'s deal and stayed.',
    hint: 'Do you fear the fire?', found: ledger('ms:story:end:stay') },
  { id: 'magma-paid-programming', game: 'magma-storm', name: 'Paid Programming',
    about: 'The old radio on the table, tuned three times in one game: a Team Thaw ad. THAW PACKS. AVAILABLE NOW.',
    hint: 'Someone left the radio on.', found: ledger('ms:secret:radio'), go: { game: 'magma-storm', label: 'Go' } },
  { id: 'magma-bare-hands', game: 'magma-storm', name: 'Bare Hands',
    about: 'Quick Play on Hard, won without using a single item.',
    hint: 'Heatran never expected you to fight fair.', found: ledger('ms:secret:bare') },

  /* ── Relic Song: the hidden tracks (relic-song.html hiddenOpen) ── */
  { id: 'relic-the-dealer', game: 'relic-song', name: 'The Dealer', track: 'the-dealer',
    about: 'A hidden Relic Song track. Unlocked by beating Origin Giratina in Shotgun Roulette.',
    hint: 'Some say the house can lose.', found: ctx => ctx.originWin || false, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-its-started', game: 'relic-song', name: 'It\'s started. Go.', track: 'its-started-go',
    about: 'A hidden Relic Song track. Unlocked by clearing Year 1 of Poké Idle\'s Story and opening Prof Penguin\'s first letter of Year 2.',
    hint: 'Three words, not two. Open the letter.', found: ctx => (ctx.cleared[1] && idleAch('st_three')(ctx)) || relicHidden('started')(ctx), go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-snakes', game: 'relic-song', name: 'Sssssssnakes', track: 'sssssssnakes',
    about: 'A hidden Relic Song track. Unlocked by beating the rival in Pok? Idle?s Story, clearing a song with a serpent buddy, or finishing with a score or combo ending in 555 or 777.',
    hint: 'Count the s\'s, or bring a serpent along.', found: relicHidden('snakes'), go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-summit', game: 'relic-song', name: 'Silent Summit', track: 'silent-summit',
    about: 'A hidden Relic Song track (Johto). Unlocked by beating Red on Mt. Silver in Poké Idle\'s Story.',
    hint: 'Someone has been waiting at the top of a mountain.', found: ctx => !!ctx.idleRed, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-shiny-hunt', game: 'relic-song', name: 'Shiny Hunt', track: 'shiny-hunt',
    about: 'A hidden Relic Song track (Johto). Unlocked by owning a shiny in Poké Idle.',
    hint: 'Something in the tall grass is the wrong colour.', found: ctx => !!ctx.idleShiny, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-floor-50', game: 'relic-song', name: 'Floor 50', track: 'floor-50',
    about: 'A hidden Relic Song track (Hoenn). Unlocked by clearing floor 50 of Poké Idle\'s Battle Tower.',
    hint: 'Climb higher than anyone needs to.', found: ctx => ctx.idleTower >= 50, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-ten-pull', game: 'relic-song', name: 'Ten Pull', track: 'ten-pull',
    about: 'A hidden Relic Song track (Hoenn). Unlocked by pulling ten eggs at once in Poké TD.',
    hint: 'Why stop at one?', found: ctx => ctx.tenPull || false, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-grid', game: 'relic-song', name: 'Grid', track: 'grid',
    about: 'A hidden Relic Song track (Sinnoh). Unlocked by finishing a daily Pokédoku.',
    hint: 'Nine squares, every morning.', found: ctx => ctx.dokuSolved || false, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-the-thaw', game: 'relic-song', name: 'The Thaw', gate: 'story', track: 'the-thaw',
    about: 'A hidden Relic Song track (Sinnoh). Unlocked by clearing Year 3 of Poké Idle\'s Story.',
    hint: 'Finish the story first.', found: ctx => !!ctx.cleared[3], go: { game: 'relic-song', label: 'Play' } }
]);

// The Relic Song tracks each secret above opens, by track id: a track is open when its own secret is found.
const TRACK_OF = Object.fromEntries(SECRETS.filter(s => s.game === 'relic-song' && s.track).map(s => [s.track, s.id]));

/**
 * Each secret as the page shows it: { id, game, found, at, shown, name, about, hint, go }.
 * `seen` is the Center's own first-seen record (id -> ms); a found secret with no recorded time uses it.
 * `shown` is 'found', 'hint' (unfound, hint allowed) or 'gated' (unfound and behind the story).
 */
export function readSecrets(ctx, seen = {}) {
  const state = SECRETS.map(s => {
    let value = false;
    try { value = s.found(ctx); } catch {}
    return { s, found: !!value, at: typeof value === 'number' && value > 0 ? value : Number(seen[s.id]) || null };
  });
  const open = Object.fromEntries(state.map(r => [r.s.id, r.found]));
  return state.map(({ s, found, at }) => {
    const story = s.gate === 'story' && !ctx.cleared[3];
    // A row that names a hidden track stays quiet while that track is still hidden.
    const trackHidden = s.track && TRACK_OF[s.track] && TRACK_OF[s.track] !== s.id && !open[TRACK_OF[s.track]];
    const shown = found ? 'found' : story ? 'gated' : 'hint';
    // Found, but it would name a track the player hasn't opened: counted and dated, its words folded away.
    const folded = found && trackHidden;
    return { id: s.id, game: s.game, found, at: found ? at : null, shown, folded,
      name: shown === 'found' && !folded ? s.name : '???',
      about: folded ? 'Found. It names a hidden Relic Song track, so it stays folded until that track is open.' : shown === 'found' ? s.about : '',
      hint: shown === 'hint' ? s.hint : shown === 'gated' ? 'Finish the story first.' : '',
      go: shown === 'found' && !folded ? s.go || null : null };
  });
}
