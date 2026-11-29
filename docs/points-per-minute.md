# Points per minute

How fast each scored game in the arcade actually pays. Every game with a row in
`src/games/score-rules.json` has its own board, and the boards are not
comparable: 2,000 points of Tetris and 2,000 metres of Ballistic Chickens are
both "2,000" and nothing alike. This file measures the *pace* of each one — how
much score a minute of play is worth on that board.

Measured on the 2026-11-29 build by playing each game in Chrome.

The short version: **Relic Song, Squaretato, Ballistic Chickens, 2048 and Brick
Run are the fastest points in the arcade by a wide margin; the strategy and
session games (Chess, Trackmania, Corner, Civ Lite) pay a handful of units a
minute and expect a long sit.**

## How these numbers were taken

- **Measured** rows come from actually playing the game in Chrome: the harness
  (`scripts/ppm-serve.mjs` plus `scripts/ppm-play.mjs`) serves `src/` the way
  Pages does, opens the game document, presses start, then plays with real key
  and mouse input for a fixed window while sampling `window.__boredSnapshot()` —
  the same call the hub reads. Points/minute = (snapshot at the end − snapshot at
  the start) ÷ minutes. Raw runs, including every game the harness could not get
  past its title screen, are in `measurements/ppm.json`.
- **Estimated** rows are worked out from the game's own scoring code: what one
  scoring event is worth, how long that event takes a competent player, and how
  a run ends. They are marked as such and rounded generously.
- **Generous** is the number to use when planning a daily challenge or deciding
  what "a good run" looks like: a decent player at a good pace, not the flailing
  automaton and not a world record.
- Clock boards (times and fewest-moves boards) have no sensible points/minute —
  a faster clear is a *better* score, so more points per minute would be worse
  play. Those are recorded as typical clear times instead.

Two things keep the measured numbers honest and low: the harness is not good at
these games, and several games only post a score when a run *ends* (a won match,
a dead Squaretato run, a finished race). Where a window could not reach the end
of a run the number is marked as a floor, not a rate.

## Measured runs

| Game | Board | Window | Start → end | Points/min |
| --- | --- | --- | --- | --- |
| 2048 | points | 60 s | 0 → 2,284 | **2,278** |
| Void Runner | points | 60 s | 202 → 715 | **513** |
| Clicker | clicks | 20 s | 0 → 117 | **350** |
| Aim Lab | hits | 20 s | 0 → 113 | **334** |
| Pac-Man | points | 50 s | 0 → 170 | **203** |
| Pac-Man | points | 22 s | 0 → 100 | **269** |
| Tetris | points | 50 s | 0 → 104 | **124** |
| Tetris | points | 60 s | 0 → 94 | **94** |
| Breakout | points | 20 s | 0 → 30 | **89** |
| DEEP | points | 20 s | 1 → 16 | **45** (run ended early) |
| Frogger | points | 60 s | 0 → 20 | **20** |
| Pong | points | 24 s | 0 → 2 | **5** |
| Block Blast | points | 30 s | 4 → 4 | **0** (one placement; the drag automation stalls) |

Those runs also say something about the shape of each game: 2048 never stops
paying because every merge is worth the merged tile; Pac-Man pays 10 a dot and
50 a power pellet, so a clean opening minute is worth 200–300; Tetris only pays
on a line (100/300/500/800 × level), so a slow opener is worth almost nothing
until the stack gets going.

## Every scored board

Measured (M) or generous estimate (E). "What pays" is the thing the board
counts; "pace" is what one of those costs a decent player.

### Fast payers — hundreds to thousands a minute

| Game | Board | What pays | Pace | Points/min |
| --- | --- | --- | --- | --- |
| Relic Song | points | up to 1,000,000 a song (900,000 accuracy + 100,000 combo), summed as your best on each song | ~2 min a song, so a first clear adds ~900,000 | **~400,000** while clearing new songs, then only on improvements (E) |
| Squaretato | score, encoded waves · danger · kills | 100,000 a wave + 10,000 × danger + kills | a run is 10–20 min and only lands at the end; a wave-12 run is ~1.2M | **~100,000** (E) |
| Ballistic Chickens | metres in a finished run | distance per launch | a good launch 1,000–2,000 m in ~15 s | **~5,000** (E) |
| 2048 | points | the value of every merge | constant; a merge every second or two | **2,278** (M) |
| Brick Run | points | 50 an enemy, 100 a coin, 1,000 + bonuses at the flag | a level in 60–90 s | **~2,000** (E) |
| Q*bert | points | 25 a tile, multiplied on repeat hops | a hop a second early on | **~1,500** (E) |
| Space Invaders | points | 30/20/10 an alien by row | about an alien a second | **~900** (E) |
| Asteroids | points | 20/50/100 a rock, more for the saucer | a rock every few seconds once warmed up | **~800** (E) |
| Void Runner | points | 50 × combo an obstacle, 10 × combo otherwise | constant while alive | **~700** (M floor), generous 900 |
| Shadow.net | points | credits kept + (100 − trace) × 10 + (par − time) × 2 | one finished contract | **~600** (E) |
| Tetris | points | 100/300/500/800 × level a line | a line every 8–10 s | **~600** (E), measured 94–124 |
| Breakout | points | 10 a brick × a chain multiplier up to ×4 | a brick a second for a good paddle | **~500** (E), measured floor 89 |
| Pokedoku | points | 50 a square plus a rarity bonus | nine squares in a ~6-minute daily | **~450** (E) |
| Commanders | points | each enemy's point value | 10–25 a kill, a few kills a second | **~400** (E) |
| Block Blast | points | 4–5 a piece placed, bonuses and 300 for a clear | ~15 pieces a minute plus clears | **~350** (E) |
| Aim Lab | hits | one hit a click on a 40-second two-round run | ~3 hits a second | **334** (M), generous 240 |
| Pac-Man | points | 10 a dot, 50 a pellet, 200–1,600 a ghost | constant | **269** (M), generous 350 |

### Steady but modest — ones to tens a minute

| Game | Board | What pays | Pace | Points/min |
| --- | --- | --- | --- | --- |
| Clicker | clicks | one click, one point | a fast human ~5 clicks a second | **350** (M), generous 420 |
| Frogger | points | 10 a hop, 50 + time bonus a home slot | a home every 15–20 s | **~250** (E), measured 20 |
| DEEP | points | kills, depth and a clear bonus at the end | a floor in 40–60 s | **~200** (E), measured 45 in a short run |
| Shotgun Roulette | tokens won | the profit on a won game (up to 1,000) | a game in ~90 s | **~150** (E) |
| Ashcrown | renown (Civ Lite) | cities, tech and the finished campaign's score | 60–90 min a campaign | **~40** (E) |
| Poker | chips above the start stack | profit a hand | a hand every 2–3 min | **~25** (E) |
| Transit Chaos | passengers delivered | one a delivered passenger | 3–5 s a passenger in a worked city | **~20** (E) |
| Scrabble | points | tiles placed, a finished CPU game | 20–25 min a game for ~350 | **~15** (E) |
| Simon | rounds | one a completed sequence | a round every 3–4 s | **~15** (E) |
| Ticket to Ride | points | routes, tickets and the longest line in a finished CPU game | ~120 points in 20 min | **~6** (E) |
| Corner | cash after 14 days | the till, start $120 | 40–45 min for 14 days | **~10** (E) |
| Snake | apples | one an apple | an apple every 10–15 s | **~5** (E) |
| Pokemon Gacha | species + stage stars | one per new species and per star | a pull or a stage every 20–30 s | **~5 a minute while pulling; ~2 long-run** (E) |
| Pong | points | one a point against the CPU | a rally every 15 s | **5** (M), generous 12 |
| Signal Tower | waves cleared | one a cleared wave | 45–90 s a wave | **~1.3** (E) |
| Pokemon Idle: Battle Tower | floors | one a floor cleared | 30–60 s a floor | **~1.5** (E) |
| Pokemon Idle | Pokedex + shinies | a new species | early game fills fast, then crawls | **~1 a minute early** (E) |
| Trackmania | career medals | 4/3/2/1 a track, 5 for the park sweep | a track a minute or two, 65 in total | **~1** (E) |

### Win counters — one point at a time

The board counts *wins*, or a margin of victory, so the rate is one match length.

| Game | Board | What pays | Match length | Wins or margin/min |
| --- | --- | --- | --- | --- |
| Sumo | rounds | push the CPU out | ~10–15 s | **~5** (E) |
| Lava | CPU points | one a round won | ~15–20 s | **~3.5** (E) |
| VolletBall | CPU points | one a point won | ~20 s | **~3** (E) |
| Tank | rounds | one a won round | ~25 s | **~2.5** (E) |
| Air Hockey | goal margin | first to seven; the margin is the score | ~2.5 min | **~2.5 margin** (E) |
| Gun Mayhem | CPU rounds | one a won round | ~40 s | **~1.5** (E) |
| Lights Out | boards cleared | one a solved board | ~40 s | **~1.5** (E) |
| Connect Four | wins | beating the AI | ~45–60 s | **~1.2** (E) |
| Tank 2 | wins | winning a solo match | ~75 s | **~0.8** (E) |
| Chess | wins | one a win against the computer | 10–15 min | **~0.1** (E) |
| Pokemon Gacha: Weekly | risk total won | 13 risk is every modifier at once | one challenge a week | **~0.02 a minute at best** (E) |

### Clock boards — points per minute is the wrong question

A better time is a better score here, so these are recorded as a clear time.

| Game | Board | What the score is | Typical clear |
| --- | --- | --- | --- |
| Typing Test | words per minute | your typing speed | a 30-second run, 60–80 wpm generous |
| Quickdraw | milliseconds | your reaction to DRAW | one duel in ~6 s, 180–260 ms |
| Memory | moves | fewest moves to clear eight pairs | ~60–90 s, 22–30 moves |
| Minesweeper | seconds | beginner board clear | ~35–50 s |
| Circuit | centiseconds | three laps from first keypress | ~40–60 s |
| Downhill Mayhem | seconds | one Classic/Mayhem descent | ~60–90 s |
| Photo Puzzle | seconds | a 4x4 solve | ~60–120 s |
| Minigolf | strokes | nine holes | ~35–45 strokes in ~6 min |
| Sudoku | seconds | one board, any difficulty | Easy ~5 min, Expert ~15 min |
| Crossword | seconds | the daily grid | ~6–10 min |
| Wordle | guesses | submitted rows on a solved word | ~4 guesses in ~2 min |
| Mahjong | seconds | all 144 tiles | ~6–10 min |
| Solitaire | seconds | a draw-three clear | ~6–8 min per win |
| Sticky Ninja | stars | 1–3 a stage across 20 stages | ~2 min a stage; 60 is the ceiling |
| Risk | turns | turns taken in a won world conquest | ~60–90 turns over ~25 min |

## Reading the table

- **A "point" is the board's unit, not a coin.** `score-rules.json` gives each
  board its own label and ceiling. Squaretato's ~100,000 a minute and Chess's
  0.1 a minute are both "one point a minute" problems: a board with a big
  ceiling pays big numbers.
- **The fast boards are the arcade games.** Any game whose score is a running
  sum of small events (2048, Q*bert, Asteroids, Space Invaders) pays in the
  hundreds or thousands a minute, because that is how arcade scoring works.
- **The slow boards are the ones that rank a result.** A won Chess game, a
  finished campaign, a career medal — the board counts the achievement, not the
  effort, so a minute of play is worth a small fraction of a point.
- **Three boards pay almost nothing while playing and everything at the end:**
  Ballistic Chickens (metres only count on a finished run), Squaretato (the
  encoded run score lands when you die or win) and Tank 2 (wins only).
- **Daily-challenge sizing should come from this table.** A goal of "reach 20"
  is eight minutes of Frogger and about forty seconds of 2048; the same target
  has to be picked per board.

## Re-running the measurement

```bash
node scripts/ppm-serve.mjs        # src/ on http://0.0.0.0:3020 with the hub's seed
```

Then, from any Playwright page (`page`, `context` in scope — the browser suites
and the cloud browser both provide one):

```js
const { runBatch } = await import('./scripts/ppm-batch.mjs');
await runBatch(context, ['tetris', '2048'], 'http://127.0.0.1:3020', { seconds: 45 });
```

`scripts/ppm-games.mjs` holds the playbook (what to click to start, what to
press while playing, which snapshot field to read). Adding a game there is a few
lines. A game the harness cannot get past its title screen measures zero — that
is a limit of the automation, not evidence that the game pays nothing, and those
rows above are estimated from the game's scoring code instead.
