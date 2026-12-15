# Relic Song: writing songs and regions

This is the template every new Relic Song song is written to, so that the nine regions (about 117
songs) stay playable and don't all sound the same. All of it lives in
`src/games/content/relic-song.html`. Tokens go through `src/hub/relic-song.js`.

To review a song, use **Options → Help → Sound test**. It plays every open song (all of them in
test mode) and the 18 type styles' demos, music only. To check a song, run:

```bash
CHROME_PATH=/path/to/chrome node scripts/relic-song-table.mjs          # the table, the flags, the token totals
CHROME_PATH=/path/to/chrome node scripts/relic-song-table.mjs --strict # exits 1 if a recipe song, a demo or a pay rule fails
```

The script prints one row per song: type, key, BPM, bars, length, hook repeats, the level of each
difficulty, the clear pay and the most its ranks pay. Each row lists what's off the recipe. After
the songs come each region's variety, the demos (held to the recipe and to the moving line's
readability rules), the pay rules run through the hub's ledger, and the token totals (the script still labels them
"COINS"; the amounts are tokens).

**Kanto follows the recipe too** (the Kanto remaster, save v2). All 12 gym songs, Champion Blue,
the final, The Dealer and Sssssssnakes were rewritten to it; each kept its old tune as its hook.
`--strict` holds every song with a `region` to the recipe. Two things are exempt:
- **"It's started. Go."** is an 11-second joke (`exempt: true`, no region): listed, never failed.
- **Meloetta's Lesson** isn't a song (its practices are written by hand in `LESSON_STEPS`).

The gym songs use the type styles (`"Rock"`, `"Water"`, `"Electric"`, `"Grass"`). The finale and
the hidden tracks keep their own bands (`STYLES`: relic, plain, snake, dealer).

## 1. The 18 type styles

`TYPE_STYLES` in the game. A song picks one with `style: "Fire"`. Each style sets the band (lead,
bass and its run, arp and its run, stabs, drums, and the layer IN and AT add) and what a song in
it should be: its scale or mode (the first is the usual one), its BPM range, its swing, and the
gimmicks its boss's moving line is made from.

| Type | Band | Scale | BPM | Swing | Line gimmicks |
|---|---|---|---|---|---|
| Normal | bouncy square lead, root-fifth bass, eighth arps, four-on-the-floor | major | 110-130 | | hops |
| Fire | driving detuned saw lead, rock eighth bass, fast sixteenth arps | mixolydian, minor | 140-170 | | flickers (a new spot each bar), jumps up |
| Water | flowing triangle lead, sixteenth arps | dorian, major | 90-120 | 16ths, 0.5 | tide waves |
| Grass | soft flute (triangle), off-beat arps, light shaker | pentatonic | 85-105 | | sway, drift across |
| Electric | buzzy saw lead, sixteenth bass, sixteenth hats | minor, dorian | 150-175 | | zaps (a snap, a flash on chords), teleports |
| Ice | high bell lead (12.5% pulse + triangle, rings and dies), sparse high chimes, sparkles | lydian | 100-120 | | long frictionless glides, sudden freezes |
| Fighting | punchy pulse lead, stabs on every beat, punch drums | minor | 130-150 | | quick jabs out and back |
| Poison | wobbly-vibrato lead | phrygian, chromatic | 110-125 | | wobble, drips lower bar by bar |
| Ground | heavy sub bass, half-time drums | minor, minor pentatonic | 95-115 | | slams with a screen shake |
| Flying | airy detuned triangle lead, wide two-octave arps | major | 120-140 | | swooping arcs |
| Psychic | dreamy lead and arps with echo/delay | whole-tone, lydian | 100-120 | | teleports, a mirrored twin line |
| Bug | staccato buzzy saw, sixteenth bass and arps | minor, dorian | 150-170 | | skittering zig-zags |
| Rock | Brock's band: deep drums, stabs, rock bass | major, minor | 105-125 | | stomps |
| Ghost | eerie tremolo lead, low plucks, sparse | minor, harmonic minor | 90-110 | | fades in and out of the dark |
| Dragon | big detuned lead, brass chords, octave bass | harmonic minor | 130-150 | | twisters (a whole turn a bar, back the next) |
| Dark | low plucks, a walking blues bass | blues, minor | 95-115 | 8ths, 0.6 | off-beat snaps, notes from both sides |
| Steel | metallic clangs (noise + square), mechanical sixteenths | minor, dorian | 115-135 | | precise 90-degree turns |
| Fairy | sparkly music-box lead and two-octave arps, sparkles | major | 120-140 | | twirls, soft bounces |

**Dual types.** `style: "Fire/Flying"` takes Fire's band and drums, with Flying's line gimmicks.

**Swing** is `{ grid: 8 or 16, amt: 0 to 1 }`: every off-beat eighth (or sixteenth) lands late, a
third of a step late at 1, and the notes on it move with it. A song can set its own `swing`, and
`swing: 0` turns it off.

**Line gimmicks** are in `GIMMICKS`. A boss song with `line: "auto"` gets its whole moving-line
script from its style (`autoLine`):
- The line settles in on the first bar after the break; the gimmicks take turns from the second.
- Gimmicks that turn the line all the way round (twisters, twirls, quarter turns, notes from both
  sides) move it to the middle of the screen and slow its notes, so they stay on screen.
- On a champion's flip back to the highway, the line lands flat a beat and a half early.
- EZ tames it the way it tames a hand-written script (`lineFor`).

A hand-written `line: [...]` still works for anything special. Either way, the readability rules
(every note on screen and its line solid 0.6 s before it, no turn faster than 180°/beat, no jump
just before a note, the line up a bar early) are checked by `tests/relic-song.test.cjs` for
songs, and by the script for the demos.

Each type has a demo (`DEMOS()`, "Fire style" and so on in the sound test). It's a short boss
song generated from the style alone, in the recipe's shape, so a style can be heard before
anything is written in it.

## 2. The song recipe

Every new song follows this. `RECIPE` in the game holds the numbers, and `recipeCheck()` says
where a song doesn't follow it.

**Length** (seconds of music):

| Role | Length |
|---|---|
| song | 1:15-1:45 |
| gym boss | 1:30-2:00 |
| champion | 1:45-2:15 |
| final | 2:30+ |

Hidden tracks keep their own lengths, but follow the rest of the recipe.

**Structure.** Parts are named in `parts`; `form` is their order.
- `I`: the intro, 2 bars, first.
- `H`: the hook, 4 bars, comes back at least 3 times.
- `A`, `B` (and `C` for bosses, champions and the final): the sections.
- `O`: the outro, last.

(`intro: true`, `hook: true` and `outro: true` on a part give the same role to another name.)

Bosses have the Relic Song break (`relic` in the form). Champions also have 2 flips (`flip`, each
one bar, highway ↔ line) and a key change into the last hook: `H^2` in the form plays `H` two
semitones up.

**Variety, per region:**
- No two songs share key + BPM.
- At least 3 different keys.
- A spread of tempos: at least 30 BPM between the slowest and the fastest.
- No bar (its melody and chord) played more than 4 times in a row.

**Melody.**
- About an octave and a half: 19 semitones at most.
- Call and response between lead and arp in B sections: give `B` an `answer` line (same token
  format as `lead`, played by the style's arp in the lead's gaps), or use a style with arps.

**Original music only.** Nothing copied from real Pokémon tracks.

A song object:

```js
{ id: "ember-run", region: "johto", gym: 4, key: "Gm", title: "Ember Run", bpm: 152, bar: 4, style: "Fire",
  heat: { ez: 0.3, hd: 0.2 },
  parts: { I: { lead: "...", chords: "Gm D" },
           H: { lead: "... 4 bars ...", chords: "Gm Eb F D" },
           A: { lead: "...", chords: "...", hint: "arp" },           // the region's verse, quietly
           B: { lead: "...", answer: "...", chords: "..." },          // call and response
           O: { lead: "...", chords: "Gm Gm" } },
  form: "I H A H B H A H O" }
// a boss adds:    boss: true, form: "... relic C ...", line: "auto"
// a champion:     champion: true, two "flip"s, "H^2" for the last hook, and a part with motif: true
```

Two more knobs:
- **`style` on a part** plays that part in another style's band. Champion Blue's sections are
  each a Kanto gym's: `A: { style: "Rock" }`, `B: { style: "Water" }` and so on. The song's own
  style still sets the line.
- **`tune: { ez: { step, jack, chords, fillChords } }`** changes a difficulty's chart rules for
  one song. Use it when `heat` alone can't reach a level target. EZ still never has more than two
  keys at once. Champion Blue's EZ uses it to sit at Lv.5, and the Grass bosses' EZ to reach Lv.4.

`key` is the song's key: a root, plus `m` for minor (`"Em"`, `"C"`, `"F#m"`, `"Bb"`). The recipe
check reads it, and it moves the region's verse into the song's key.

## 3. The verses (story)

Each region has a **verse**: a 4-bar motif, that region's piece of the Relic Song (`REGIONS[..].verse`).
- **Gym songs** carry it quietly: `hint: "arp"` (or `"bass"`) on a part plays the motif under
  the band on a soft voice, moved into the song's key.
- **The region's boss break** sings it.
- **The champion song's last section** plays it in full: a part with `motif: true` takes the
  motif as its lead and chords.
- **The true final Relic Song** is built from all nine motifs in order (`finalVerses()`).

Moving a motif between keys goes through the relative major or minor when the modes differ, so a
minor motif in a major song stays a minor tune on the song's own chords (`keyShift`).

**Kanto's verse**, from the opening hook of the current Relic Song (so it fits the song it came from):

```
lead:   e5 - - g5 a5 - b5 - | a5 - g5 - e5 - - - | d5 - e5 - g5 - - a5 | b5 - a5 - g5 - - -
chords: Em C G D            key: Em
```

**In Kanto:**
- **The gym leaders** each keep a bar of the verse (the map's strip: "Bar 1 · Brock" … "The
  verse · Blue").
- **Every gym song** carries it as a `hint`.
- **Every boss** sings it at the break.
- **Champion Blue** plays it whole as his last section.
- **The final** sings `finalVerses()`: only Kanto's for now, with the other eight added there as
  their regions come.

**Johto's verse** (Lance has guarded it since the night the song shattered over the Indigo Plateau).
It ends on the dominant, so it hands on to the next region's:

```
lead:   a4 - d5 - e5 - f#5 - | e5 - d5 - b4 - - - | g4 - b4 - d5 - e5 - | f#5 - e5 - - - . .
chords: D Bm G A            key: D
```

**In Johto:** the same as Kanto. The strip reads "Bar 1 · Bugsy" … "The verse · Lance"; every gym
song hints it, every boss sings it at the break, and Lance plays it whole as his last section.

**Hoenn's verse** (Steven found it humming inside a meteorite he was studying). It ends on the
dominant too:

```
lead:   d5 - g5 - a5 - b5 - | a5 - g5 - e5 - - - | c5 - e5 - g5 - a5 - | b5 - a5 - - - . .
chords: G Em C D            key: G
```

**Sinnoh's verse** (the old myth Cynthia knows, of a song older than Sinnoh):

```
lead:   e5 - a5 - b5 - c6 - | b5 - a5 - e5 - - - | f5 - a5 - c6 - b5 - | a5 - g#5 - - - . .
chords: Am Em F E           key: Am
```

For now, the final is the ending. It opens after Champion Blue, and Sssssssnakes opens after it.
It stays there until all nine regions are in.

## Band songs (every chart)

Charts used to come from the melody plus filler. Each difficulty then added its own layers to the
music, and sounds were patched in under the filler. So many notes didn't land on anything you
could hear.

**Every chart is now a band song** (`band: true`): all of Kanto, Champion Blue, the final, The Dealer
and Sssssssnakes. Only **"It's started. Go."** keeps its old chart (it's a joke, exempt from the
recipe). `heat` no longer does anything on a band song. A band song works like Phigros. The song is one full arrangement, identical on every difficulty: melody, bass, drums
(kick, snare, hats) and an arp or chord part. The chart is taken from what that arrangement
already plays (`bandChart` in `build()`; the parts per difficulty are `BAND_ROLES`):

| Difficulty | Charted from |
|---|---|
| EZ | the melody's onsets (on a busy melody: the ones on the beat, and the long ones) |
| HD | + kick and snare |
| IN | + arp (and B's answer line) and bass |
| AT | + chord stabs and toms |

- **Never charted:** hats, ticks, pads, the break's verse, and the middle of a held note.
- **Playability:** the parts go in by role (melody first). Each note must pass the difficulty's
  rules (spacing, jacks, chord size, two keys per hand). One that doesn't fit is left out, and
  nothing is ever added to fill a gap.
- **Holds:** a held melody note is a hold, and its sound holds with it.
- **Bosses' EZ:** a boss's (and a few songs') EZ plays the kick with the melody, `roles: { ez:
  ["lead", "kick"] }`. Line notes count less on EZ (any key), and the melody alone can't reach a
  boss's EZ target. A song can name any difficulty's parts this way: The Dealer's snare is a tom,
  so its HD and IN take the tom.
- **Mixed so every charted note is heard** (`BAND_LEADS`, and the voices after `attack`):
  - a lead that swells in or shivers (water's legato, the flute, the voice, Ghost's tremolo) gets a
    short soft attack an octave up on each note (`attack`);
  - the water lead, the flute and the voice have a shorter tail and less sustain, the flute less
    breath (`flowband`, `fluteband`, `voiceband`);
  - stabs don't sustain (`stabband`); the arp is louder with a sharp front (`bandarp`);
  - each bass note gets a soft pluck on top (`thump`);
  - every kick has a beater click, and every tom a stick click.
- **Tuning a level:** write the arrangement for it, never filler. Busier drums, bass or arp raise
  HD, IN and AT. Set them for the whole song (`drums`, `bassRun`, `arpRun`, `arp`, `stab` on the
  song) or on one part (a part in another style keeps that style's band). EZ is tuned with
  `ezBusy` and `tune.ez.step`; IN and AT with `tune.in.step`, `tune.at.step` and `tune.at.chord`.
  A sixteenth arp raises IN by about four levels, so put it in one section (Vileplume's `C2`)
  rather than the whole song. AT's toms come from a `t` in the drums.
- **No moved break:** on IN and AT a band song doesn't move its break earlier, since the song
  stays the same song.

**Meloetta's Lesson** is written note by note, but on the same rules: every note is the melody's
own (a drag is the arp's), and a hold's sound holds with it. Every practice is 100% heard.

**Can you hear every note?** `onsetCheck(song, diff)`, a test hook:
- **The render:** a chart's music is rendered offline, and onsets are found from jumps in the
  energy of the signal's slope.
- **By data:** whether a part that difficulty charts starts on each moment of the chart.
- **By render:** whether an onset is detected within 30 ms.
- **Targets for band songs:** 100% by data, 95%+ by render.

## The chart editor and hand charts

**Opening it:** turn on test mode, then go to Options → Help → **Chart editor**. Pick a song and
difficulty. It opens with the song's hand chart if there is one, otherwise the built chart.

**The timeline:**
- **Rows:** the highway's lanes. On the moving line (shaded) a note's lane picks its zone, and the
  dot shows the zone it got.
- **Grid:** beat and bar lines.
- **The music strip:** the song's level, with its onsets in gold. A note with no onset within
  30 ms has a red outline.
- **Info line:** note count, measured level, % on onsets, playability problems, and line notes
  left out of the zones.

**Controls:**

| Action | How |
|---|---|
| Play / pause | Space, at 0.25x, 0.5x, 0.75x or 1x, with an optional metronome |
| Scrub | click or drag the ruler |
| Scroll / zoom | the wheel / Ctrl+wheel |
| Snap | 1/4, 1/8, 1/12, 1/16 or off |
| Add a tap / a hold | click a lane / drag right |
| Select | click a note (Shift adds); Shift-drag box-selects |
| Move | drag the selection |
| Delete | Del |
| Copy / paste at the cursor | Ctrl+C / Ctrl+V |
| Undo / redo | Ctrl+Z / Ctrl+Y |
| Change kind | 1 tap, 2 hold, 3 drag |
| Change lane | ↑ / ↓ |
| Nudge by the snap | ← / → |

- **Record:** while playing, tap the lane keys to place notes; hold a key for a hold.
- **Regenerate from music:** a fresh built chart.
- **Test from cursor:** plays it in the game from that bar. Results and quitting come back to the
  editor.
- **Export JSON:** downloads `<song>-<diff>.json` and copies it to the clipboard.
- **Not edited yet:** the line's movement (v1 is notes only).

**Getting a hand chart into the game:**
1. Export it from the editor.
2. Give the file to OC (or add it yourself) as
   `src/games/content/relic-song-charts/<song>-<diff>.json`.
3. Add its name (`"<song>-<diff>"`) to `relic-song-charts/index.json`.

The game reads the index at start. A chart that checks out (the right song and difficulty,
lanes in range, kinds tap/hold/drag) takes the place of the built one, and its level is still
measured from it.

**Levels after the rebuild.** Every chart was tuned to its old level. Most landed on it; these are
one off, to be judged in play:

| Chart | Was | Now |
|---|---|---|
| Boulder March | 2 / 3 | 2 / 4 |
| Onix Rising | 2 / 4 / 9 | 1 / 3 / 9 (still the gentlest boss) |
| Lightning Rod | 3 / 6 | 3 / 5 |
| Vileplume Drift | 4 / 8 / 12 | 5 / 8 / 11 |
| Relic Song | 4 / 10 / 13 / 15 | 3 / 10 / 13 / 15 |
| The Dealer | 4 / 9 / 13 / 14 | 3 / 8 / 13 / 14 |
| Sssssssnakes | 1 / 9 / 12 / 14 | 1 / 9 / 13 / 14 |

## Scoring (like Phigros)

**Judgments** (windows: Perfect ±70 ms, Great ±110, Good ±150):

| Judgment | Worth |
|---|---|
| Perfect | 100% of a note |
| Great | 75% |
| Good | 40% |
| Miss | 0 |

**Score** = 900,000 × accuracy + 100,000 × (max combo / notes).

**Ranks:**

| Rank | Score |
|---|---|
| V | 960,000 |
| S | 920,000 |
| A | 880,000 |
| B | 820,000 |
| C | 700,000 |

Under C isn't a clear, though a boss still clears on HP. **FC** (no Miss) and **AP** (all
Perfect) show on the results and the song row, and are kept with the best.

- **Rank tokens:** still on A and S, IN/AT only. V pays like an S, so it's bragging only.
- **Unlock chain:** IN at an A on HD, AT at an S on IN (V counts as S).
- **Bests:** keep their judgment counts. On the first load after this change, each stored best is
  re-ranked: from its counts if it has them, else its score under the new cutoffs (never below C
  for a clear). Tokens are never taken back.

**Timing on the results.** Under the judgments:
- **Timing:** the average offset of every pressed hit and its spread (one standard deviation),
  e.g. "Avg 38ms late · ±45ms". A steady average far from 0 with a small spread is an offset to
  calibrate (Options); a big spread is the chart.
- **Early · Late:** how many of the Greats and Goods were early and how many late.
- Drags, auto-play and misses aren't counted.

## Anti-spam

Mashing never beats a chart, and tapping along between notes never costs you. With the keyboard
zones a whole hand covers a zone, so three rules keep presses honest (`press()`; tune them in `WIN`
and `SPAM`):

- **Early miss (`WIN.earlyMiss`, 0.25 s):** a press 150-250 ms before a note, earlier than Good,
  misses that note and uses it up. Only the earliest waiting note the key can take (its lane, or its
  zone) can miss this way. A press earlier than 250 ms does nothing. This applies to highway lanes
  and line zones alike.
- **Hand smash (`SPAM.smash`, 40 ms):** if more separate keys go down within 40 ms than the notes
  due in the Good window + 1, none of those presses count. Anything they had already hit is taken
  back (count, combo, boss damage) and missed, along with the notes the rest go for. It works the
  same for the 4 keyboard regions, Wide lanes and exact keybinds. A real chord always passes: a
  4-key chord has 4 notes due, so it can take 5 keys. A hold is never part of a smash: one the
  burst started and that is still held is never taken back, and keys pressed while it is held don't
  count toward the burst (on the line a whole hand covers a zone while the other hand keeps playing).
- **Ghost taps (`SPAM.ghosts`, `SPAM.span`):** one press with no note in reach does nothing. Four
  empty presses within 0.5 s break the combo (no Miss is added); in a boss fight your side also
  takes one Miss worth of damage. "Too many taps" shows in the battle text, bottom left, at most
  once every 4 s (`SPAM.say`).

**Unchanged:** one press hits one note, a hold needs its key down to the end, and a drag still
auto-hits while a key is held in its zone (any key on EZ), like Phigros. A press with a drag in
reach is for that drag: it never early-misses the tap after it and never counts as empty. A press
within Good of a note it could have taken that's already judged (a double tap, or a late press for a
note another key took) never early-misses either; it only counts as empty. Nothing but its own key
coming up (or the song's end, or the window losing focus) ends a hold: ghost taps, smashes, line
moves (teleport, flip, spin, speed) and the switch between highway and line all leave it attached.

**Hold log (test mode only):** every line hold's life goes to `__relicSong.holdLog`: its beat, key,
start time and mode, then what ended it (`end`, `keyup`, `blur`, `song end`), when, how early, the
mode then, and the line moves during it. One that ends more than Good early is also printed in the
console.

## Key zones on the moving line

The moving line's zones are **regions of the keyboard**, matched by physical key (`e.code`), like
a tablet: where your hand sits on the keyboard is where the note is on screen. The player's lane
binds don't matter on the line. Any key in a region plays that region's zone.

| Zone | Keys (the keyboard's columns, left to right) |
|---|---|
| 1 | 1 2 3 Q W E A S D Z X C |
| 2 | 4 5 R T F G V B |
| 3 | 6 7 Y U H J N M |
| 4 | 8 9 0 - I O P [ K L ; ' , . / |

**Zones per difficulty:**

| Difficulty | Zones | Keys |
|---|---|---|
| EZ | 1 | any region key, Space, or a bound key |
| HD | 2 | left half (columns 1-5: zones 1+2) and right half (columns 6 on: zones 3+4) |
| IN, AT | 4 | the four regions above |

- **Columns, or two halves on a steep line:** zones split the screen into columns. While the line is
  steeper than 45°, every difficulty above EZ has two zones instead: the top half is the left
  hand's, the bottom half the right hand's (on IN and AT either of that hand's regions counts). The
  zone grid flashes when the line turns steep or flat, and faint tints along the line show its zones.
- **More than one line:** each line with notes is one hand's and keeps its colour: two lines left |
  right, three left | middle | right (the middle takes either), four one zone each. Line 0 is the
  leftmost hand, then line 1, and so on.
- **The line on screen:** only the stretch of a line that's on the stage is drawn, and notes are
  only placed on it.
- **Several keys per zone:** every key in a region counts, so two fingers can share a zone. One key
  still plays one note: a chord across zones needs a key in each.
- **Never a zone key:** Esc, Tab, Caps Lock, Enter, Shift, Ctrl, Alt, the OS keys and the arrows.
- **R:** it sits in zone 2, so in play it's a note key. Retry (R) works only on the pause and
  results screens.
- **Options → Keyboard:** pick **Default (4 columns)** or **Mirrored**. The keyboard diagram shows
  the regions in their zone colours and doubles as the key test: held keys light up.
- **Wide lanes** (off by default): the highway uses the same regions instead of the exact
  keybinds. Four-lane charts take the 4 regions. Six-lane charts split the keyboard into 6, with
  the outer columns going to the outer lanes.

### The line's readability rules

- **On the beat:** every move (fly, spin, flip, snap, swing) starts and lands on a whole beat, never
  later than written. A big one (a spin, flip, teleport or snap) lands on an accent (a kick, a snare
  or a melody note) when one is the beat before. `onBeat()` does it, before and after `fair()`.
- **On screen long enough:** every note is at its real place on screen for 0.6 s or one beat
  (whichever is longer) before its hit, through any move. A note that can't be is moved along its
  line or left out.
- **Few spins:** a chart keeps one big spin (half a turn or more), its biggest, at the climax. Every
  other spin keeps only what it adds to where the line ends up: a flip, a smaller turn or a tilt.
- **EZ's line:** any key hits a line note on EZ, so its line charts the melody fuller (a shorter
  step, `lineStep`) and adds kick and snare onsets until it has about the highway's notes a second.
  Every note is still on an audible onset.

### Where a note sits

The chart builder (`zones()`) slides each line note along its line until its hit point lands in a
zone: its lane's zone first, then the nearest one that works.

- **Free position:** inside its zone a note goes by the music. Higher pitches sit further right; a
  note with no pitch goes by its lane. A little spread keeps repeats from stacking.
- **Margin (`ZONE_MARGIN`):** every note stays at least 8% of a zone's width away from its borders.
  That holds at the hit and 0.15 s before it, so no note crosses a border as it lands.
- **On screen:** the note stays inside the play area for the whole 0.6 s it falls in.
- **Chords:** no two notes of one moment share a zone, so chords spread across zones.
- **Jacks:** a zone isn't hit again sooner than the highway lets a lane be, and a hold keeps its
  zone until it ends.
- **Left out:** a note that fits nowhere drops from the chart; the music under it still plays.
  Drags take the zone they land in, and any key held in that zone catches them.

### Spacing: line notes never overlap

Two line notes on screen at the same time never touch (`spacing()`, on every difficulty, EZ
included). A note is a bar 10 px tall (a hold runs head to tail) and as wide as its line layout
(`noteW`), at its place along its line and its distance to it. Any two stay `NOTE_GAP` (6 px)
apart at every moment both are up: from `SEEN` (760 px) out until they're hit, sampled every
1/60 s at 1.0x scroll. Notes on one line are checked in the line's own frame. Notes on different
lines are checked as boxes on screen where the lines cross or pass each other.

When a note would touch one already placed, the builder tries, in order:

1. **Move it within its zone:** the nearest spot to its music position that keeps the zone, the 8%
   margin, the 0.15 s border check and the on-screen rule. On EZ it steps along the line in 20 px
   steps.
2. **The other side of the line:** the same places, with the note coming from the other side.
3. **Leave out the less important note** (`noteRank`): the filler goes first (fill, then tom, chord,
   bass, arp, kick, snare), and the melody never does. A moment's notes are placed melody first.
   When a melody note would touch another melody note, the one already placed moves instead (in
   its own zone, or to its other side, or a hold becomes a tap). A melody hold that fits nowhere
   becomes a tap, as on the highway.

- **Chords:** a chord on one line and side stays spread across its zones, with a faint 1 px link
  between neighbouring heads (like Phigros' chord highlight). It shows only in the line layout.
- **Jacks:** a note that would land within 5% of a zone's width of the last note in that zone on
  that line (within 2 beats) steps 10% aside, toward the zone's middle. On EZ it steps 30 px.
- **Check:** `overlaps(B)` lists every touching pair in a built chart. `recipeCheck()` flags any
  overlap on any difficulty, so `scripts/relic-song-table.mjs --strict` fails on one.
  `B.spaced` lists the notes the rule left out.

### Leniency bands

A note near a border also takes the neighbouring zone's keys (`lenientZone`):

- **Outer borders (`LENIENT`):** within 15% of the zone's width from the border.
- **Middle border (`MIDDLE`):** within 20%. That's the left hand | right hand split, where a
  player is most likely to reach across.
- **Judged at the hit:** the band uses the note's place at its hit time, not while it falls.
- **Chords:** leniency never lets one key take two notes.

With the 8% margin, a lenient note always sits between 8% and 15% (20% at the middle) of its zone
from a border. Everything closer to the middle of a zone takes only its own keys.

### What the player sees

- **Zone hint (`ZONE_HINT`):** a soft pastel glow, about 5 px, just above the bar (`pip`, the
  default) or a tint on the bar's two end caps (`caps`). The colours are muted pastels at 80%,
  with no outline, and the note keeps its own colour. A lenient note blends its two zones'
  colours half and half. `__relicSong.setHint('caps')` switches it in the console.
- **Grid:** the zones' faint borders and region labels show for a bar as the line takes over.
- **Tips:** a one-time tip explains zones. Tips and the first-flip cue are small banners under the
  combo, and battle text sits bottom left, so nothing covers the playfield.

**Levels:** line notes count by their zones (`LINE_WEIGHT`): any key 0.6, 2 zones 0.8, 4 zones
like a highway note. Jacks on the line count per zone.

## Levels (1 to 16)

Levels run 1 to 16. `rate()` scores every 4-bar window of the chart, counts line windows 3 times, adds 0.6 of the hardest bar (the spike rule), and fits that to the anchors below. Anchors are shown exactly. Levels round to halves. EZ < HD < IN < AT always.

| Anchor | Level |
|---|---|
| Pewter Steps HD | 2 |
| Starmie Undertow HD / IN | 8 / 12.5 |
| Blue AT | 14 |
| Lance AT / Steven AT / Cynthia AT | 13.5 / 12.5 / 13.5 |
| Sssssssnakes AT | 15 |
| Relic Song AT, The Dealer AT | 16 (top) |

Bands: EZ 1-6, HD 1-11, IN 8-15, AT 11-16. IN and AT kept their charts and only changed numbers. EZ and HD labels in the recipe are targets: tune the chart, not the label. Changed levels pay `2 × level²` once; nothing is repaid or taken back.

| Song | Diff | Old | New | Why |
|---|---|---|---|---|
| Pewter Steps | EZ | 1 | 1.5 | denser than old scale said |
| Pewter Steps | HD | 2 | 2 | anchor |
| Boulder March | EZ | 2 | 3 | denser than old scale said |
| Boulder March | HD | 4 | 4.5 | denser than old scale said |
| Onix Rising | EZ | 1 | 2.5 | spike in bar 1 |
| Onix Rising | HD | 3 | 4.5 | denser than old scale said |
| Onix Rising | IN | 9 | 10.5 | line-heavy windows |
| Cerulean Current | EZ | 2 | 3 | denser than old scale said |
| Cerulean Current | HD | 4 | 5.5 | denser than old scale said |
| Cerulean Current | IN | 10 | 10.5 | spike in bar 5 |
| Cerulean Current | AT | 13 | 11 | lighter than old scale said |
| Tidepool Waltz | EZ | 3 | 4 | denser than old scale said |
| Tidepool Waltz | HD | 5 | 6 | denser than old scale said |
| Starmie Undertow | EZ | 3 | 4 | spike in bar 5 |
| Starmie Undertow | HD | 6 | 8 | anchor |
| Starmie Undertow | IN | 10 | 12.5 | anchor |
| Vermilion Voltage | EZ | 3 | 4 | denser than old scale said |
| Vermilion Voltage | HD | 5 | 5 | same |
| Lightning Rod | EZ | 3 | 4.5 | denser than old scale said |
| Lightning Rod | HD | 5 | 5 | same |
| Raichu Overload | EZ | 4 | 4.5 | spike in bar 5 |
| Raichu Overload | HD | 7 | 8.5 | line-heavy windows |
| Raichu Overload | IN | 11 | 10.5 | lighter than old scale said |
| Raichu Overload | AT | 13 | 11 | lighter than old scale said |
| Celadon Petals | EZ | 3 | 4 | denser than old scale said |
| Celadon Petals | HD | 6 | 6.5 | denser than old scale said |
| Gloom Garden Sway | EZ | 4 | 5.5 | denser than old scale said |
| Gloom Garden Sway | HD | 7 | 8 | denser than old scale said |
| Vileplume Drift | EZ | 5 | 6 | spike in bar 1 |
| Vileplume Drift | HD | 8 | 9 | spike in bar 1 |
| Vileplume Drift | IN | 11 | 12 | line-heavy windows |
| Sky Over Indigo | EZ | 5 | 5.5 | spike in bar 1 |
| Sky Over Indigo | HD | 9 | 9.5 | spike in bar 53 |
| Sky Over Indigo | IN | 12 | 13.5 | line-heavy windows |
| Sky Over Indigo | AT | 13 | 14 | anchor |
| Relic Song | EZ | 3 | 4.5 | spike in bar 81 |
| Relic Song | HD | 9 | 10 | spike in bar 21 |
| Relic Song | IN | 12 | 13 | line-heavy windows |
| Relic Song | AT | 13 | 16 | anchor |
| The Dealer | EZ | 3 | 4.5 | spike in bar 5 |
| The Dealer | HD | 8 | 8 | same |
| The Dealer | IN | 13 | 13.5 | spike in bar 17 |
| The Dealer | AT | 14 | 16 | anchor |
| It's started. Go. | HD | 1 | 1 | same |
| Sssssssnakes | EZ | 1 | 1 | same |
| Sssssssnakes | HD | 9 | 9.5 | spike in bar 21 |
| Sssssssnakes | IN | 12 | 13.5 | line-heavy windows |
| Sssssssnakes | AT | 14 | 15 | anchor |
| Azalea Hive | EZ | 1 | 2 | denser than old scale said |
| Azalea Hive | HD | 3 | 4.5 | denser than old scale said |
| Ilex Forest Buzz | EZ | 2 | 3 | denser than old scale said |
| Ilex Forest Buzz | HD | 4 | 5 | denser than old scale said |
| Scyther Slash | EZ | 3 | 4 | spike in bar 5 |
| Scyther Slash | HD | 4 | 5 | spike in bar 5 |
| Scyther Slash | IN | 9 | 8 | lighter than old scale said |
| Goldenrod Radio | EZ | 2 | 3.5 | denser than old scale said |
| Goldenrod Radio | HD | 5 | 6 | denser than old scale said |
| Department Store Rush | EZ | 3 | 4.5 | denser than old scale said |
| Department Store Rush | HD | 6 | 7 | denser than old scale said |
| Miltank Rollout | EZ | 3 | 4.5 | spike in bar 5 |
| Miltank Rollout | HD | 7 | 8 | spike in bar 29 |
| Miltank Rollout | IN | 11 | 11.5 | line-heavy windows |
| Ecruteak Lanterns | EZ | 3 | 4 | denser than old scale said |
| Ecruteak Lanterns | HD | 6 | 6.5 | denser than old scale said |
| Burned Tower | EZ | 3 | 4.5 | denser than old scale said |
| Burned Tower | HD | 6 | 7 | denser than old scale said |
| Gengar Nightshade | EZ | 4 | 5 | spike in bar 9 |
| Gengar Nightshade | HD | 7 | 8 | spike in bar 9 |
| Gengar Nightshade | IN | 10 | 11 | line-heavy windows |
| Blackthorn Peaks | EZ | 3 | 4 | denser than old scale said |
| Blackthorn Peaks | HD | 7 | 8 | denser than old scale said |
| Dragon's Den | EZ | 3 | 4 | denser than old scale said |
| Dragon's Den | HD | 8 | 8.5 | denser than old scale said |
| Kingdra Twister | EZ | 4 | 5 | spike in bar 5 |
| Kingdra Twister | HD | 7 | 8 | spike in bar 5 |
| Kingdra Twister | IN | 10 | 9.5 | lighter than old scale said |
| Dragonite over the Plateau | EZ | 5 | 6 | spike in bar 17 |
| Dragonite over the Plateau | HD | 9 | 9.5 | spike in bar 45 |
| Dragonite over the Plateau | IN | 12 | 12 | same |
| Dragonite over the Plateau | AT | 14 | 13.5 | anchor |
| Silent Summit | EZ | 2 | 3 | denser than old scale said |
| Silent Summit | HD | 6 | 6.5 | denser than old scale said |
| Silent Summit | IN | 10 | 11 | spike in bar 17 |
| Silent Summit | AT | 15 | 15 | same |
| Shiny Hunt | EZ | 3 | 4.5 | denser than old scale said |
| Shiny Hunt | HD | 7 | 8 | denser than old scale said |
| Shiny Hunt | IN | 11 | 11 | same |
| Dewford Swell | EZ | 1 | 2.5 | denser than old scale said |
| Dewford Swell | HD | 3 | 4 | denser than old scale said |
| Granite Cave Drill | EZ | 1 | 2.5 | denser than old scale said |
| Granite Cave Drill | HD | 3 | 4.5 | denser than old scale said |
| Hariyama Shove | EZ | 3 | 3.5 | spike in bar 1 |
| Hariyama Shove | HD | 5 | 5.5 | spike in bar 5 |
| Hariyama Shove | IN | 9 | 8.5 | lighter than old scale said |
| Lavaridge Steam | EZ | 3 | 4.5 | denser than old scale said |
| Lavaridge Steam | HD | 5 | 6 | denser than old scale said |
| Fallarbor Ash | EZ | 3 | 4.5 | denser than old scale said |
| Fallarbor Ash | HD | 6 | 6.5 | denser than old scale said |
| Torkoal Eruption | EZ | 3 | 4 | spike in bar 5 |
| Torkoal Eruption | HD | 7 | 7 | same |
| Torkoal Eruption | IN | 10 | 11 | line-heavy windows |
| Fortree Canopy | EZ | 2 | 3.5 | denser than old scale said |
| Fortree Canopy | HD | 6 | 7 | denser than old scale said |
| Route 119 Rain | EZ | 3 | 4.5 | denser than old scale said |
| Route 119 Rain | HD | 7 | 7.5 | denser than old scale said |
| Altaria Cloudsong | EZ | 3 | 4 | spike in bar 9 |
| Altaria Cloudsong | HD | 7 | 7.5 | spike in bar 9 |
| Altaria Cloudsong | IN | 11 | 12 | line-heavy windows |
| Mossdeep Mirror | EZ | 4 | 5 | denser than old scale said |
| Mossdeep Mirror | HD | 7 | 8 | denser than old scale said |
| Space Center Countdown | EZ | 4 | 5 | denser than old scale said |
| Space Center Countdown | HD | 8 | 8.5 | denser than old scale said |
| Solrock & Lunatone Eclipse | EZ | 3 | 4 | spike in bar 9 |
| Solrock & Lunatone Eclipse | HD | 8 | 9 | spike in bar 1 |
| Solrock & Lunatone Eclipse | IN | 9 | 10 | spike in bar 5 |
| Meteor over Ever Grande | EZ | 5 | 6 | spike in bar 1 |
| Meteor over Ever Grande | HD | 9 | 9.5 | spike in bar 1 |
| Meteor over Ever Grande | IN | 13 | 12 | lighter than old scale said |
| Meteor over Ever Grande | AT | 14 | 12.5 | anchor |
| Floor 50 | EZ | 2 | 4.5 | spike in bar 41 |
| Floor 50 | HD | 10 | 11 | spike in bar 41 |
| Floor 50 | IN | 13 | 14.5 | spike in bar 41 |
| Floor 50 | AT | 15 | 16 | spike in bar 41 |
| Ten Pull | EZ | 3 | 5 | spike in bar 33 |
| Ten Pull | HD | 9 | 11 | spike in bar 33 |
| Ten Pull | IN | 11 | 13 | spike in bar 33 |
| Hearthome Waltz | EZ | 1 | 3 | denser than old scale said |
| Hearthome Waltz | HD | 3 | 4 | denser than old scale said |
| Old Chateau | EZ | 1 | 2 | denser than old scale said |
| Old Chateau | HD | 4 | 5 | denser than old scale said |
| Mismagius Seance | EZ | 3 | 4 | spike in bar 5 |
| Mismagius Seance | HD | 6 | 6.5 | spike in bar 9 |
| Mismagius Seance | IN | 11 | 12 | line-heavy windows |
| Canalave Iron Bridge | EZ | 1 | 3 | denser than old scale said |
| Canalave Iron Bridge | HD | 5 | 6 | denser than old scale said |
| Iron Island Shift | EZ | 3 | 3.5 | denser than old scale said |
| Iron Island Shift | HD | 6 | 6.5 | denser than old scale said |
| Bastiodon Bulwark | EZ | 3 | 4.5 | spike in bar 1 |
| Bastiodon Bulwark | HD | 8 | 8.5 | denser than old scale said |
| Bastiodon Bulwark | IN | 10 | 11 | line-heavy windows |
| Snowpoint Flurry | EZ | 3 | 4 | denser than old scale said |
| Snowpoint Flurry | HD | 6 | 7 | denser than old scale said |
| Lake Acuity | EZ | 4 | 5.5 | denser than old scale said |
| Lake Acuity | HD | 7 | 8 | denser than old scale said |
| Froslass Whiteout | EZ | 4 | 4.5 | spike in bar 9 |
| Froslass Whiteout | HD | 7 | 8 | spike in bar 1 |
| Froslass Whiteout | IN | 11 | 11.5 | line-heavy windows |
| Sunyshore Solar | EZ | 3 | 4.5 | denser than old scale said |
| Sunyshore Solar | HD | 7 | 8 | denser than old scale said |
| Vista Lighthouse | EZ | 4 | 5 | denser than old scale said |
| Vista Lighthouse | HD | 9 | 9.5 | denser than old scale said |
| Electivire Overcharge | EZ | 3 | 4.5 | spike in bar 1 |
| Electivire Overcharge | HD | 10 | 9.5 | lighter than old scale said |
| Electivire Overcharge | IN | 12 | 12.5 | line-heavy windows |
| Garchomp's Descent | EZ | 5 | 6 | spike in bar 41 |
| Garchomp's Descent | HD | 10 | 11 | spike in bar 1 |
| Garchomp's Descent | IN | 13 | 13 | same |
| Garchomp's Descent | AT | 13 | 13.5 | anchor |
| Grid | EZ | 3 | 4.5 | spike in bar 1 |
| Grid | HD | 7 | 7 | same |
| Grid | IN | 11 | 11.5 | line-heavy windows |
| The Thaw | EZ | 4 | 5.5 | spike in bar 21 |
| The Thaw | HD | 7 | 8 | spike in bar 21 |
| The Thaw | IN | 10 | 10.5 | spike in bar 21 |
| The Thaw | AT | 15 | 16 | spike in bar 25 |
| Meloetta's Advanced Lessons | HD | 4 | 5 | denser than old scale said |

### Shown levels and order

Players see whole levels only: `shown(level)` is `Math.round()`, used on every chip, the HUD, the editor and the leaderboard. The half steps above stay inside, like a Phigros chart constant, for sorting and this table. Pay uses the shown level: `2 × shown²`. Old clears keep their tokens; nothing re-pays or is taken back (`topUp: false`).

Order rules, per difficulty, on shown levels (tested):
- In each gym, both highway songs are under the gym's boss (they can tie each other).
- A region's champion is at or over every gym boss in that region.
- The final and The Dealer stay at 16.

A highway song that breaks the first rule is thinned (`fitGym`): its moments and jacks are spaced out ×1.15 at a time until it fits. The boss's number never moves.

| Song | Diff | Old shown | New shown | What changed |
|---|---|---|---|---|
| song | diff | old shown | new shown | what changed |
| boulder-march | ez | 3 | 2 | thinned x2.01: 200 -> 131 notes |
| boulder-march | hd | 5 | 4 | thinned x2.31: 244 -> 229 notes |
| tidepool-waltz | ez | 4 | 3 | thinned x2.01: 199 -> 177 notes |
| lightning-rod | ez | 5 | 3 | thinned x1.52: 263 -> 180 notes |
| gloom-garden | ez | 6 | 4 | thinned x1.32: 307 -> 227 notes |
| azalea-hive | hd | 5 | 3 | thinned x4.05: 226 -> 155 notes |
| ilex-forest-buzz | hd | 5 | 4 | thinned x3.52: 250 -> 201 notes |
| department-store-rush | ez | 5 | 4 | thinned x1.15: 255 -> 222 notes |
| burned-tower | ez | 5 | 4 | thinned x1.32: 244 -> 221 notes |
| blackthorn-peaks | hd | 8 | 6 | thinned x2.01: 342 -> 298 notes |
| dragons-den | hd | 9 | 7 | thinned x2.01: 372 -> 327 notes |
| lavaridge-steam | ez | 5 | 2 | thinned x1.75: 241 -> 155 notes |
| fallarbor-ash | ez | 5 | 3 | thinned x1.75: 235 -> 155 notes |
| fallarbor-ash | hd | 7 | 6 | thinned x2.01: 299 -> 284 notes |
| fortree-canopy | ez | 4 | 3 | thinned x1.15: 225 -> 213 notes |
| route-119-rain | ez | 5 | 3 | thinned x1.15: 279 -> 220 notes |
| route-119-rain | hd | 8 | 6 | thinned x2.01: 388 -> 315 notes |
| mossdeep-mirror | ez | 5 | 3 | thinned x2.31: 256 -> 159 notes |
| space-center-countdown | ez | 5 | 3 | thinned x2.31: 258 -> 159 notes |
| space-center-countdown | hd | 9 | 8 | thinned x1.32: 360 -> 349 notes |
| lake-acuity | ez | 6 | 4 | thinned x1.32: 301 -> 222 notes |
| lake-acuity | hd | 8 | 6 | thinned x2.01: 385 -> 301 notes |
| sunyshore-solar | ez | 5 | 3 | thinned x1.52: 235 -> 155 notes |
| vista-lighthouse | ez | 5 | 3 | thinned x1.52: 254 -> 167 notes |
| vista-lighthouse | hd | 10 | 8 | thinned x1.75: 393 -> 328 notes |

### AT philosophy

AT is the extreme tier, like hard ADOFAI or Geometry Dash levels: dense, fast and full of gimmicks. It must still be fair. No single mistake ends a run, and every note is readable for at least 0.6 s.

### Boss HP

Every difficulty can faint. Damage: EZ 50%, HD 70%, IN and AT 100%. The first bar after the highway flips to the line takes half damage. On a faint the results show **Practice this part**, which opens Practice at that section.

### Tips and Advanced Lessons

One-time tips (saved as seen, click to dismiss): line flip, zones, steep lines (2 zones), more lines, holds.
**Meloetta's Advanced Lessons** opens after the Kanto lesson once a champion is beaten: a mini boss vs Wild Pidgeotto that teaches line moves, steep zones and two lines. It pays 50 tokens once (`rt:lesson2`).

### Signature gimmicks

Visual and motion only: the music never changes. Each one is on the beat, and every note stays readable for 0.6 s or more. Art steps (`kind: "art"`) live in the line script or in `lineAdd` (steps added to a written or auto line).

| Song | Gimmick |
|---|---|
| Blue (Pidgeot) | Side-to-side flight, Hurricane gusts (`gust`) push the line sideways and back, Brave Bird (`dive`) at the climax |
| Lance (Dragonite) | Carousel, Hyper Beam: one long hold under a beam and flashes |
| Steven (Metagross) | Magnet lock: snaps to exact quarter turns on the beat, then Meteor Mash slams |
| Cynthia (Garchomp) | Slash streaks: that side's line notes vanish, back 0.6 s before they're due |
| The Dealer | Revolver cylinder: clicks round a chamber a bar |
| Sssssssnakes | Serperior S-wave, Arbok strikes, Milotic second line, Sandaconda sandstorm spin, Mega Hydrapple apple drops |
| The Thaw | Frost on the sides, melting as you hit |
| Silent Summit | Whiteout over the top of the screen |
| Floor 50 | Floor counter; the room changes every 10 floors |
| Magma Storm | The line trapped in a spinning fire vortex; Torkoal's smoke trail once Torkoal Eruption is cleared on AT |

Unlocks: Sssssssnakes opens when Poké Idle's Story has Sssssssnakes beaten in the Hall of Fame (`ch["y3-hof"]`) or the Year 2 Crown Shrine finale (`ch["y2-crown"]`); anyone who had it from the old rule keeps it. Magma Storm opens with Magma Storm's secret ending (ledger `ms:story:end:secret`). The final stays locked until `REGIONS_TOTAL` (9) regions exist and every champion is beaten ("Find all 9 verses."). A final already cleared stays open.

### Hidden track tiers

- AT majors: The Dealer, Sssssssnakes, Magma Storm, The Thaw, Paid in Full (hardest), Silent Summit, Floor 50.
- IN max: Shiny Hunt, Ten Pull, Grid, Tower Defense, Duet, Gotta Catch, Hot Streak, Perfect Pitch.
- EZ/HD only: It's started. Go., House Always Wins, Struggle, Sing, Metronome, Encore.
- Not built yet: Paid in Full, Tower Defense, Duet, Gotta Catch, Hot Streak, Perfect Pitch, House Always Wins, Struggle, Sing, Metronome, Encore.

## Hitsounds

Options picks one: **Auto (match the song)**, the default, or Tick, Wood or Clap. Preview plays
the current pick (Auto plays the Normal one).
- **Auto:** plays the song's type's hitsound (`AUTO_HITS`; a dual type uses its first). Champions
  clap, and the final plays Meloetta's soft bell.
- **What they are:** every hitsound is under 40 ms, at a fixed pitch (nothing sweeps).
- **Rules:** one click a chord, quieter on Good, softest on drags, their own volume, none in muted
  mode or during the calibration.
- **Sound test:** hold Shift to hear a song's Auto hitsound on every beat.

| Type | Auto hitsound | Type | Auto hitsound |
|---|---|---|---|
| Normal | tick | Psychic | tick with a short echo |
| Fire | crackle | Bug | clicky tick |
| Water | droplet | Rock | stone tock |
| Grass | shaker | Ghost | quiet tick, short tail |
| Electric | zap tick | Dragon | low punchy tock |
| Ice | glass ping | Dark | dull snap |
| Fighting | low thump | Steel | metallic clink |
| Poison | muted wobble | Fairy | music-box ping |
| Ground | low tock | Flying | air puff |

## 4. Tokens

Relic Song pays **tokens**: `chips`, the arcade's collection tokens that Shotgun Roulette bets and
the Collector uses, shown to players as "tokens". The map's header shows the balance the way
Shotgun Roulette does ("Tokens N"). It paid Poké Gacha TD coins until the token switch. Those stay
with the players who earned them, and nothing converts them: coins never turn into chips.

Tokens follow the chart's real level, not its difficulty's name. `PAY` at the top of the game is
the one place to tune it.

- **First clear of a chart:** 2 × level², to the nearest 5, from the measured level, and never
  less than 5. Lv.1 5, Lv.2 10, Lv.6 70, Lv.10 200, Lv.15 450.
- **Rank tokens, IN and AT only:**
  - First A: +25% of that chart's clear pay.
  - First S: +50%.
  - An S that skips A pays both.
  - EZ and HD pay no rank tokens.
- **Bonuses:** badge +100, a champion's first clear +250, the final boss's first clear +500.
- **Meloetta's Lesson:** 50, once.
- **Hidden tracks** use the same formula, by level.
- **Test mode** pays nothing.
- **Practice** pays nothing and saves nothing: no score, no rank, no tokens, and nobody faints (the boss
  included). Any open song and difficulty, from any section of its form (I, H, A, B, C, O), looped or not,
  at 0.5x, 0.75x or 1x. Each row's Practice button opens it.

**How hard did that feel?** After a real run (not Autoplay, Practice or the chart editor) the results
show Too easy / About right / Too hard and a short note. One answer a run goes through the hub
(`feedback` in `src/hub/relic-song.js`) into `relic_song_feedback`: song, difficulty, listed level,
score, accuracy, rating, note, and the account (none for a guest). The table is insert-only from the
page; `sql/relic_song_feedback.sql` creates it, by hand. Without it the page logs a line and moves on.

**Payment.** Every amount is paid once, through the hub's ledger (`grantOnce`); replays pay
nothing. The page sends a table that names every chart's amounts (`payTable()`) and says
`topUp: false`. Anything the ledger already paid, under this table or an older one, stays paid
and pays nothing more, so nobody loses anything and nothing is paid twice. Only new entries pay, at
today's amounts.

**Tokens and coins are separate entries.** The table says `unit: "chips"` (`UNIT` in the game), and
the hub pays it in chips under `rt:` entries. A table without a unit pays coins under `rs:`
entries, the way it did before tokens. A coin entry never stops a token entry, so every chart,
rank, badge, champion, the finale and the lesson paid tokens once, fresh, when the switch came in.
Every coin paid before stays where it is.

Ledger entries (tokens; `rs:` in place of `rt:` for the coins paid before):

| Entry | For |
|---|---|
| `rt:r2:clear:<song>:<diff>` | a chart's first clear |
| `rt:r2:rank:<song>:<diff>:<a\|s>` | a chart's first A or S |
| `rt:badge:<gym>` | a gym badge |
| `rt:champion:<region>` | a champion's first clear |
| `rt:finale` | the final boss's first clear |
| `rt:lesson` | Meloetta's Lesson |

**Ledger versions.** A chart's entries can carry a version: `rt:r2:clear:<song>:<diff>`. The game
sends `ledger: LEDGER` (now `"r2"`, the Kanto remaster). A rewritten chart then pays again once
under its new entry, while the old entries stay paid. Bump `LEDGER` only when charts are rewritten
and the save is reset with them. Badges, champions, the finale and the lesson have no version.

**The remaster reset (v2).**
- **The save** moved to `bored.relic-song.save.v2`. On the first load, a v1 save is deleted
  (bests, ranks, clears, badges, and with them the difficulty chain). The map then says
  "Relic Song got remastered! Your progress was reset so everyone starts fresh." once.
- **Kept:** the options save (keybinds, note skin, offset, the lesson, the tips).
- **Coins and tokens:** none are taken back.
- **The board:** the arcade lets go of its cached Relic Song best once per browser
  (`resetBoard` in `src/hub/relic-song.js`). `sql/relic-song-reset.sql` empties the board and
  each account's cloud copy of the best. Run it by hand, before the deploy.

## 5. Adding a region

Fill in:

1. **`REGIONS`:** `{ id, name, gyms: [gym indexes], verse: { lead, chords, key }, champ, after,
   champLine, done }`.
   - The verse is 4 bars and original, and should hand on to the next region's, since all nine
     are sung in a row at the end.
   - `champ` is the champion's name; `after` is the region whose champion opens this one (Johto's
     is `"kanto"`).
   - `champLine` is Meloetta's line once the four badges are in; `done` is hers once the champion
     hands the verse back.
2. **`GYMS`:** one entry per gym: `name`, `place`, `type`, `badge`, `ace` (dex number), `aceName`
   (and `aceTypes` if the ace isn't the gym's type alone), `style`, `hello` and `leader`.
   - `hello` is Meloetta's line on the map while that gym is next. For every gym after the first,
     it opens by reacting to the badge just won, so each badge has a line.
   - `leader: { before, after }` holds the leader's lines: before the boss fight (battle text) and
     after a win (the results). Keep them short and in character.
   - **Gym numbers:** a gym's index is its badge's number (`save.badges[i]`, and the ledger's
     `rt:badge:<i>`). Kanto is 0-3; 4 is the finale's flag, never a gym (a `null` in `GYMS`); Johto
     is 5-8, Hoenn 9-12, Sinnoh 13-16; the next region continues from 17. The hub pays badges 0-39.
3. **`SONGS`:** per gym, two songs and a boss (`boss: true`), then a champion.
   - The champion has `champion: true`, `place`, `foe` (the boss sprite and its types), and
     `before`/`after` lines (see Champion Blue and Lance).
   - Every song sets `region`, `gym`, `key`, `bpm` and `style`, is a band song (`band: true`), and
     follows the recipe.
   - Gym songs carry the verse as a `hint`.
   - The boss has `relic` and its own `line` (or `line: "auto"`).
   - The champion has 2 flips, `H^2` into its last hook, and its last section is `motif: true`.
   - **Hidden tracks:** `region`, `hidden` (the unlock's name in `hiddenOpen()`) and `clue` (the
     cryptic hint the map's ??? row shows on hover). Check that the other game really saves what
     the unlock reads before writing it.
4. **Level targets.** Tune the arrangement (see Band songs) until the measured levels sit near
   `RECIPE.levels`:

   | Role | EZ | HD | IN | AT |
   |---|---|---|---|---|
   | song | 2 | 6 | | |
   | boss | 3 | 7 | 11 | |
   | champion | 4 | 9 | 12 | 14 |
   | final | 4 | 10 | 13 | 15 |

   Levels always stay inside their bands: EZ 1-5, HD 4-10, IN 9-13, AT 13-15.
5. **Check it:** run the script with `--strict` (every new song passes the recipe and the region's
   variety), run `tests/relic-song.test.cjs` (charts playable, lines readable, levels in their
   bands), and listen to it in the sound test.

**The map** shows one region at a time.
- **The switcher** sits by the title (Kanto / Johto / …). A locked region still opens: its cards are
  frosted, and Meloetta says "Beat Champion X to unlock" (it's also the button's tooltip).
- **Each region** shows its verse strip, its four gyms, its champion and its hidden tracks. Kanto
  also shows the final.
- **The header's badges** count every region ("BADGES 5/8").
- **Story** (by Meloetta's line) rereads the shown region's story so far: her lines up to where you
  are, what each beaten leader said, and the champion's before and after.

**Kanto's level path (the remaster).**

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) |
|---|---|---|
| Brock | 1 / 2, 2 / 3 | 2 / 4 / 9 |
| Misty | 2 / 4, 3 / 5 | 3 / 6 / 10 |
| Lt. Surge | 3 / 5, 3 / 6 | 4 / 7 / 11 |
| Erika | 3 / 6, 4 / 7 | 4 / 8 / 12 |

Champion Blue is 5 / 9 / 12 / 14, and the final 4 / 10 / 13 / 15.

**Johto** (opens after Champion Blue). Each gym's songs are in its type's style; Lance's sections are
each a Johto gym's band (Bug, Normal, Ghost, Dragon).

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Bugsy (Bug) | 1 / 3, 2 / 4 | Scyther Slash 3 / 4 / 9 | slashes; slow on EZ/HD with no flips, fast with zig-zags on IN |
| Whitney (Normal) | 2 / 5, 3 / 6 | Miltank Rollout 3 / 7 / 10 | rolls round, a little faster every bar (the spike) |
| Morty (Ghost) | 3 / 6, 3 / 6 | Gengar Nightshade 3 / 7 / 10 | fades into the dark and teleports back; notes from both sides |
| Clair (Dragon) | 3 / 7, 3 / 8 | Kingdra Twister 4 / 8 / 11 | spins, crawl and rush, then a second and a third line |

Champion Lance, "Dragonite over the Plateau", is 5 / 9 / 12 / 14. His line has swooping arcs, a flip
to the highway and back, and Hyper Beam: one long hold while the screen flashes. Then he spins.

**Johto's hidden tracks:**
- **Silent Summit:** beat Red on Mt. Silver in Poké Idle's Story (the Year 1 epilogue). No melody,
  only deep drums and the wind (`W`, never charted). It's charted from its drums (`roles`).
  EZ 2, HD 6, IN 10.
- **Shiny Hunt:** own any shiny in Poké Idle (a shiny in the box, or a lifetime shiny). Every play,
  one random note is shiny (white with a rose rim). Hitting it adds a bonus on top of the score
  (`SHINY`: Perfect +10,000, Great +7,500, Good +4,000), and the results say whether you got it.
  EZ 3, HD 7, IN 11.

Johto pays 915 tokens for its story on EZ, and 5,540 for 100% of it.

**Hoenn** (opens after Champion Lance). Gyms 9-12.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Brawly (Fighting) | 1 / 3, 1 / 3 | Hariyama Shove 3 / 5 / 9 | jabs out and back; slow on EZ/HD with no flips, Arm Thrust bursts of rapid shoves on IN |
| Flannery (Fire) | 3 / 5, 3 / 6 | Torkoal Eruption 3 / 7 / 10 | a heat shimmer, flickers, and the Eruption: upward jumps every other bar |
| Winona (Flying) | 2 / 6, 3 / 7 | Altaria Cloudsong 3 / 7 / 11 | soft swooping arcs and slow glides; Altaria sings (its lead is a voice, `voice: "voice"`) |
| Tate & Liza (Psychic) | 4 / 7, 4 / 8 | Solrock & Lunatone Eclipse 3 / 8 / 11 | two mirrored lines orbiting the middle, the notes taking turns |

- **Tate & Liza** are a double battle: their gym has two aces (`ace2`), and both sprites show on
  the card and in the fight. Eclipse's EZ charts the snare with the melody (`roles`): with the kick
  it jumped from Lv.2 to Lv.5.
- **Champion Steven**, "Meteor over Ever Grande", is 5 / 9 / 12 / 14. His sections are each a Hoenn
  gym's band. His line has precise quarter turns, two flips, teleports, and Meteor Mash: heavy slams
  with a small shake.
- **The Psychic voices and the Fire lead** have band versions (`dreamband`, `dreamarpband`,
  `driveband`): the dream without its echo, whose repeats hid the next note, and the drive with a
  little less sustain.

**Hoenn's hidden tracks:**
- **Floor 50:** reach floor 50 of Poké Idle's Battle Tower (its best floor, in any save). Fifty
  bars, five floors of ten. Every floor the notes get faster (quarters, eighths, syncopation,
  sixteenth pickups, then sixteenth runs) and the drums with them, with the hook between floors.
  The tempo itself stays the same: a song has one BPM. EZ 2, HD 10, IN 13.
- **Ten Pull:** do a 10-pull in Poké Gacha (ten eggs at once in the wallet's ledger). The drumroll
  builds (quarters, eighths, then sixteenths), and the reveal bar lands every note together with the
  kick and snare, all gold. EZ 3, HD 9, IN 11.

Hoenn pays 920 tokens for its story on EZ, and 6,090 for 100% of it.

**Sinnoh** (opens after Champion Steven). Gyms 13-16.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Fantina (Ghost) | 1 / 3, 1 / 4 | Mismagius Seance 3 / 6 / 11 | fades in and out of the dark; slow sways on EZ/HD with no flips, notes from both sides on IN |
| Byron (Steel) | 1 / 5, 3 / 6 | Bastiodon Bulwark 3 / 7 / 10 | a wall that barely moves: exact quarter turns, notes slamming in from both sides |
| Candice (Ice) | 3 / 6, 4 / 7 | Froslass Whiteout 4 / 7 / 11 | long frictionless glides, sudden freezes, a brief vanishing |
| Volkner (Electric) | 3 / 7, 4 / 9 | Electivire Overcharge 3 / 10 / 12 | zaps and teleports, then the lighthouse: one slow sweep all the way round |

- **Hearthome Waltz** is in 3/4: Fantina is a dancer, a nod to Meloetta's Pirouette.
- **Champion Cynthia**, "Garchomp's Descent", is 5 / 10 / 13 / 14. Her sections are each a Sinnoh gym's
  band. Her line has spins with Dragon Rush (the notes crawl, then surge in), two flips, ground slams
  that shake, and a second line.
- **The Ice voices** have band versions (`bellband`, `chimeband`) that ring and die sooner, so the arp
  and bass between them are heard.

**Sinnoh's hidden tracks:**
- **Grid:** finish a daily Pokédoku (its own day's summary, `bored.pokedoku.sum-<date>-doku`). Nine
  beats a bar (`bar: 9`), its drums in threes, and its own break verse in 9. On the line it teleports
  every three beats from square to square of a 3x3 grid. EZ 3, HD 7, IN 11.
- **The Thaw:** clear Year 3 of Poké Idle's Story. It starts frozen and slow, half notes on Ice's
  bells, and thaws as it goes (Water, then Fire), its notes getting faster. Frost covers the playfield
  (`#frost`) and melts as you hit: it's gone after half the song's judgments and comes back a little
  on a miss. The tempo itself stays the same. EZ 4, HD 7, IN 10.

Sinnoh pays 925 tokens for its story on EZ, and 6,195 for 100% of it.

**Unova** (opens after Champion Cynthia). Gyms 17-20. Its verse is in C, Sinnoh's relative major, and ends on
the dominant.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Burgh (Bug) | 2 / 4, 2 / 4 | Leavanny Silkweave 3.5 / 6.5 / 10 | weaves side to side; slow on EZ/HD with no flips, quick stitches and notes from both sides on IN |
| Elesa (Electric) | 2.5 / 4.5, 2 / 4 | Zebstrika Stampede 4 / 7 / 10.5 | jumps from spot to spot like flashbulbs, then gallops: the snaps double on IN |
| Clay (Ground) | 2.5 / 5, 2.5 / 5 | Excadrill Drill Run 4 / 7 / 11 | the ground shakes on the beat; on IN it drills round in slow turns, then slams |
| Skyla (Flying) | 3.5 / 8, 3.5 / 8 | Swanna Tailwind 4.5 / 8.5 / 12 | long banking glides on a swell, gusts as the wind picks up, Hurricane: one slow turn on IN |

- **Champion Iris**, "Haxorus Outrage", is 6 / 9 / 12 / 13.5. Her sections are each a Unova gym's band. Her line
  has Dragon Dance spins that get faster, two flips, Outrage snaps that shake, and a second line.
- **Unova has no hidden tracks yet.** The map's box says "Nothing hidden here yet."

**Kalos** (opens after Champion Iris). Gyms 21-24. Its verse is in F, a fifth under Unova's, and ends on the
dominant.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Grant (Rock) | 2 / 4, 1.5 / 3.5 | Tyrunt Head Smash 3 / 5 / 8 | stomps down on the beat with a shake and climbs back; on IN it lunges side to side, notes from both sides |
| Korrina (Fighting) | 3.5 / 6, 3 / 6 | Lucario Aura Sphere 4.5 / 7.5 / 10 | jabs out and back; halfway it Mega Evolves (a flash and a turn); the jabs come in twos on IN |
| Valerie (Fairy) | 3 / 7.5, 1.5 / 7.5 | Sylveon Moonblast 4 / 9 / 10.5 | twirls in half turns and bounces on the offbeat; ties a second line in a bow on IN; Moonblast flashes |
| Olympia (Psychic) | 3 / 5.5, 2.5 / 5 | Meowstic Mirror 4 / 7 / 10.5 | a second line hangs upside down over the first (HD and up) and the notes take turns; Psyshock teleports both |

- **Champion Diantha**, "Gardevoir's Encore", is 5.5 / 10.5 / 13.5 / 14. Her sections are each a Kalos gym's band.
  Her line Mega Evolves on the first hook, glides, teleports, has two flips, and a second line on AT.
- **Kalos has no hidden tracks yet.**

**Alola** (opens after Champion Diantha). No gyms: four island trials, kept in the save as gyms 25-28, each
"badge" a Z-Crystal. Its verse is in Bb and ends on the dominant.

| Trial | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Lana (Water) | 2 / 4.5, 1.5 / 4.5 | Wishiwashi School 3 / 5.5 / 9 | swims small and narrow, then the school forms: the line widens and rolls; on IN the school splits, notes from both sides |
| Kiawe (Fire) | 2 / 3.5, 2 / 4.5 | Salazzle Toxic 3.5 / 5.5 / 10 | flickers in a heat haze and lunges forward like a flame jet; thicker haze and drift on IN |
| Mallow (Grass) | 2.5 / 5, 3 / 5.5 | Lurantis Solar Blade 3.5 / 6.5 / 8.5 | sways like a stalk, cuts on the fourth beat; cuts every two beats on IN |
| Nanu (Dark) | 3 / 6, 3 / 4.5 | Krookodile Crunch 3.5 / 6.5 / 8.5 | sinks into the dark, Crunch snaps twice; notes from both sides and offbeat snaps on IN |

- **Champion Kukui**, "Lycanroc at Mount Lanakila", is 4.5 / 10 / 11.5 / 12. His sections are each a trial's band.
  His line howls (a slow turn), sprints in bursts, has two flips, slams that shake, and a second line.
- **Alola has no hidden tracks yet.**

**Galar** (opens after Champion Kukui). Gyms 29-32, each a stadium with a crowd. Its verse is in Eb, a fifth under
Alola's, and ends on the dominant.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Allister (Ghost) | 2 / 4, 2 / 4 | Gengar Hex 2.5 / 5 / 8 | fades into the dark and jumps somewhere else between phrases; every bar on IN, notes from both sides |
| Opal (Fairy) | 3 / 7.5, 3 / 8 | Alcremie Swirl 4 / 9 / 11 | spins slowly round and bobs on the offbeat; the swirl turns the other way and a second line sits on top on IN |
| Melony (Ice) | 3 / 7, 3 / 5 | Lapras Sheer Cold 4 / 7.5 / 9.5 | glides wide and slow, then freezes for a bar and cracks free; twice as many freezes on IN, notes from both sides |
| Raihan (Dragon) | 4 / 7, 4 / 4.5 | Duraludon Sandstorm 4.5 / 7.5 / 11 | stands tall and narrow, shaken by the storm, notes from the sides; Dynamax makes it huge for the last hook |

- **Champion Leon**, "Charizard's Wildfire", is 6 / 10.5 / 13 / 13.5. His sections are each a Galar gym's band.
  His line Dynamaxes, dives in swoops, has two flips, G-Max Wildfire's flickers, and a second line on AT.
- **Galar has no hidden tracks yet.**

**Paldea** (opens after Champion Leon). Gyms 33-36, the last region. Its verse starts in Ab and turns through C to
B, the dominant of Kanto's E minor, so the finale comes home after the ninth verse.

| Gym | Songs (EZ / HD) | Boss (EZ / HD / IN) | Its line |
|---|---|---|---|
| Brassius (Grass) | 2.5 / 5, 2.5 / 5 | Arboliva Grove 3.5 / 5.5 / 8 | grows wider branch by branch and sways; a branch (second line) grows off it on IN, notes from both sides |
| Iono (Electric) | 2 / 4, 2 / 4.5 | Bellibolt Hop 4 / 6.5 / 9.5 | hops on the offbeat and sparks sideways every two bars; sparks every bar on IN, notes from both sides |
| Larry (Normal) | 3 / 7, 3 / 8 | Dudunsparce Coil 4 / 8.5 / 11 | long and low, crawls side to side and coils round every four bars; a trailing second line on IN |
| Tulip (Psychic) | 2.5 / 5.5, 3 / 5.5 | Espathra Lumina Crash 4 / 6.5 / 9 | stares (stops dead), then dashes with a flash; a mirrored line hangs above it (HD up), notes take turns on IN |

- **Champion Geeta**, "Glimmora's Tera Blast", is 5 / 10 / 12 / 15. Her sections are each a Paldea gym's band.
  Her line Terastallizes (a glittering spin), Mortal Spins into two flips, scatters Toxic Debris from both sides, and
  gets a second line.
- **Paldea has no hidden tracks yet.**
- **The final Relic Song** now opens once all nine champions are beaten (a song you've already cleared stays open).
  Its break sings all nine verses.

**Tokens a region adds.** Projected by the script from the level targets: about 840 for its story
on EZ and about 4,835 for 100% of it, against the remastered Kanto's 1,505 and 9,570 (the lesson,
Blue and the finale included).
