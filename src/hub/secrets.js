// Every secret in the Poké Center's five games, in one list. The Secrets tab and the Home count both read it,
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
// `ctx` is what src/hub/poke-center.js reads from the games' own saves (readSecretContext there). Nothing here
// writes a save.
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
// A Poké Idle Story achievement: S.ach[id] is the time it was earned.
const idleAch = id => ctx => Number(object(ctx.idleAch)[id]) || false;

export const SECRETS = Object.freeze([
  /* ── Poké Idle ── */
  { id: 'idle-three-words', game: 'poke-idle', name: 'Three Words',
    about: 'A secret achievement in Story Year 2: Prof Penguin\'s first letter of the year, read.',
    hint: 'Some letters are worth opening the moment they arrive.', found: idleAch('st_three') },
  { id: 'idle-year-3', game: 'poke-idle', name: 'After the credits', gate: 'story',
    about: 'Story Year 3, cleared. Unlocked the Field Researcher title and the golden top hat.',
    hint: 'Finish the story first.', found: ctx => ctx.cleared[3] ? (Number(object(ctx.idleAch).st_fr) || true) : false, go: { game: 'poke-idle', label: 'Go' } },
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

  /* ── Shotgun Roulette ── */
  { id: 'roulette-chair', game: 'shotgun-roulette', name: 'Prof Penguin\'s chair',
    about: 'An empty chair and a hat at the table, after Poké Idle\'s Year 2 camp. Click it to read the note.',
    hint: 'Someone at the table owes a rematch.', found: ctx => !!ctx.penguin.hat, go: { game: 'shotgun-roulette', label: 'Go' } },
  { id: 'roulette-paid', game: 'shotgun-roulette', name: 'The note, paid', gate: 'story',
    about: 'The note under the hat changes once Prof Penguin\'s debt is paid in Poké Idle\'s Year 3.',
    hint: 'Finish the story first.', found: ctx => !!ctx.penguin.paidSeen, go: { game: 'shotgun-roulette', label: 'Go' } },

  /* ── Relic Song: the hidden tracks (relic-song.html hiddenOpen) ── */
  { id: 'relic-the-dealer', game: 'relic-song', name: 'The Dealer', track: 'the-dealer',
    about: 'A hidden Relic Song track. Unlocked by beating Origin Giratina in Shotgun Roulette.',
    hint: 'Some say the house can lose.', found: ctx => ctx.originWin || false, go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-its-started', game: 'relic-song', name: 'It\'s started. Go.', track: 'its-started-go',
    about: 'A hidden Relic Song track. Unlocked by clearing Year 1 of Poké Idle\'s Story.',
    hint: 'Some songs only start once the first chapter is over.', found: ctx => !!ctx.cleared[1], go: { game: 'relic-song', label: 'Play' } },
  { id: 'relic-snakes', game: 'relic-song', name: 'Sssssssnakes', track: 'sssssssnakes',
    about: 'A hidden Relic Song track. Unlocked by clearing Meloetta\'s finale.',
    hint: 'Sing the whole verse back.', found: ctx => !!ctx.relicBadges[4], go: { game: 'relic-song', label: 'Play' } },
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
