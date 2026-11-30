# Points per minute

Every game with a row in `src/games/score-rules.json` has its own board, and the
boards are not comparable: 2,000 points of Tetris and 2,000 metres of Ballistic
Chickens are both "2,000" and nothing alike. This file measures the *pace* of
each one — how much a minute of play is worth on that board — **by playing the
game**, not by reading its scoring code.

Played on the 2026-11-30 build through `scripts/ppm-bench.js`, which opens each
game in a same-origin frame and drives it with real keyboard and pointer events,
sampling `window.__boredSnapshot()` — the exact call the hub uses for its boards.

## What "playing" means here

- Every run is real input into the running game: keys held long enough for a
  frame to see them, clicks on the game's own buttons, drags on its canvas. No
  score is ever computed from source; nothing is simulated.
- Points/minute = (board value at the end − board value at the start) ÷ minutes.
  The raw runs, including every game that produced nothing, are in
  `measurements/ppm-bench.json` and `measurements/ppm.json`.
- The player is a **bot with a playbook** (`scripts/ppm-drivers.mjs`). It reads
  the game's own state where the game publishes it — snake's board description,
  lights-out's cells, mahjong's free tiles, Simon's flashing pads — and otherwise
  plays the way a person would: move, shoot, jump, click through menus.
- **A bot is not a person.** Where the bot plays badly the number is a *floor*,
  not a ceiling. Where the bot cannot score at all the row says so with the
  seconds it actually spent playing; those boards need a human, and the honest
  number for them is "not measured by this bench".
- Clock boards (seconds, moves, guesses) rank a *faster* result, so a rate would
  be backwards. Those are reported as the value the run produced.

## Boards that scored

| Game | Board | Played | Start → end | Rate |
| --- | --- | --- | --- | --- |
| Asteroids | score | 30 s | 0 → 1,880 | **3,760 / min** |
| 2048 | score | 60 s | 0 → 2,284 | **2,276 / min** |
| Clicker | clicks | 35 s | 0 → 1,231 | **2,110 / min** |
| Aim Lab | hits | 35 s | 0 → 414 | **710 / min** |
| Brick Run | score | 20 s | 0 → 200 | **600 / min** |
| Void Runner | score | 60 s | 202 → 715 | **511 / min** |
| Space Invaders | score | 30 s | 0 → 220 | **440 / min** |
| Pac-Man | score | 30 s | 0 → 200 | **400 / min** |
| Frogger | score | 20 s | 0 → 90 | **270 / min** |
| Tetris | score | 35 s | 0 → 145 | **249 / min** |
| Breakout | score | 30 s | 0 → 50 | **100 / min** |
| Q*bert | score | 35 s | 0 → 50 | **86 / min** |
| DEEP | score | 20 s | 1 → 16 | **45 / min** |
| Lights Out | boards cleared | 60 s | 0 → 25 | **25 / min** |
| Snake | apples | 30 s | 0 → 1 | **2 / min** |
| Simon | rounds | 60 s | 0 → 1 | **1 / min** |
| Poker | chips above start | 60 s | 0 → **−65** | **−65 / min** |

Reading those runs:

- **Arcade scoring pays by the event.** Asteroids is 20/50/100 a rock and the bot
  spent a 30-second window rotating and firing; 1,880 is what a competent
  flail earns. 2048 pays the merged tile, so a fast keyboard earns thousands a
  minute. Clicker is literally one point per click.
- **Poker really did lose money.** The bot calls every bet and deals the next
  hand, which is a losing strategy; the board counts chips above the start
  stack, so the measured rate is negative. That is the honest answer for
  "playing like this".
- **Lights Out is solved, not guessed.** The driver reads the lit cells and
  computes the press pattern, so 25 boards in a minute is a real clear rate.
- **Mahjong clears 47 pairs in 30 seconds** — only free tiles are clicked and
  they are matched by kind, which is what a person does with the board in front
  of them — but the board ranks the time to clear all 144, and the bot never got
  there.

## Clock boards — a smaller value is the better score

Only one of these boards produced a complete result by playing it.

| Game | Board | What the run produced |
| --- | --- | --- |
| Typing Test | words per minute | **207 wpm** over a full 30-second run — the driver reads the words on screen and types them |
| Minigolf | strokes over nine holes | 7 strokes in 30 s, still on hole 1: a partial round, not a nine-hole score |

Sudoku, Wordle, Crossword and the rest of the clock boards need a solver the bot
does not have: the runs recorded their clocks and moves, not a finished board.
A human finishes an Easy Sudoku in five minutes, a Wordle in four guesses, and
nine holes of minigolf in about forty strokes — those are the numbers to plan a
challenge around, and they are *not* measured here.

## Boards the bot played without scoring

These rows are measurements too: the bot spent the stated time in the game,
playing, and the board never moved. They are the boards where a human is needed.

| Game | Board | Time played | Why it stayed at zero |
| --- | --- | --- | --- |
| Ballistic Chickens | metres in a finished run | 22 s | launches did not finish a run, and metres only land at the end |
| Commanders | score | 22–35 s | kills need aim; the bot fires into empty space |
| Circuit | three-lap time | 31 s | never completed a lap |
| Squaretato | waves · danger · kills | 24 s | menu chain reached, run never survived to a scored end |
| Quickdraw | reaction ms | 30 s | fired outside the DRAW window every duel |
| Block Blast | score | 30 s | pieces are dragged onto a grid the driver cannot target cell by cell |
| Memory | moves | 60 s | native board's cards did not register the synthetic flips |
| Minesweeper | seconds | 60 s | canvas board, no readable cells; blind clicks |
| Mahjong | seconds to clear 144 tiles | 30 s | 47 pairs cleared, no full clear — the board waits for the last tile |
| Wordle | guesses to solve | 60 s | six guesses submitted, no solve |
| Sudoku | seconds | 60 s | Easy board started, clock ran out of window unsolved |
| Solitaire | seconds | 60 s | card drags never completed a legal move |
| Chess | wins | 60 s | random legal-ish moves lose; a win needs real play |
| Connect Four | wins | 60 s | the CPU answered every column |
| Risk | turns | 60 s | canvas map, no territory clicks landed |
| Scrabble | points | 60 s | random letters never formed a word |
| Ticket to Ride | points | 60 s | routes need a legal pair of cities |
| Corner | cash after 14 days | 118 s | the shop loop opened days but never stocked or priced |
| Ashcrown | renown | 84 s | turns ended but the campaign is 60+ minutes |
| Shadow.net | credits + trace + time | 60 s | typed commands did not enter the contract |
| Pokédoku | three dailies | 60 s | needs Pokémon knowledge to fill a grid |
| Pokémon Gacha | species + stars | 60 s | pulls need the hub wallet |
| Pokémon Idle | Pokédex + shinies | 60 s | new game never picked a partner |
| Relic Song | sum of best scores | 60 s | notes need timing, not four-lane mashing |
| Trackbound | career points | 34 s | track never loaded into a drive |
| Shotgun Roulette | profit on a won game | 46 s | test game never resolved a round |
| Signal Tower | waves cleared | 30 s | towers placed, waves never sent correctly |
| Transit Chaos | passengers delivered | 30 s | lines were dragged but no train ran |
| Sticky Ninja (wallbound) | stars | 44 s | launches never landed on a rival |
| Downhill Mayhem | seconds, Classic/Mayhem | 31 s | never crossed a finish line |
| Photo Puzzle | seconds, 4×4 | 60 s | canvas tiles, random slides |
| Tank | rounds won | 100 s | CPU won every exchange |
| Tank 2 | AI wins | 100 s | never landed a decisive shell |
| Air Hockey | goal margin | 75 s | mallet swept, puck never beat the CPU |
| Lava | points vs CPU | 60 s | rounds lost |
| Sumo | rounds won | 60 s | rounds lost |
| VolletBall | points vs CPU | 60 s | points lost |
| Pong | points | 60 s | 2 points in the first harness's 24 s run; nothing in later windows |
| Gun Mayhem | matches won | 35 s | matches lost |
| Crossword | seconds for the daily grid | 45 s | letters went in, the grid stayed unsolved (clock reached 0:46) |
| Poké Gacha: Weekly | highest risk won | 45 s | no challenge entered; the weekly tab needs a signed-in wallet |
| Poké Idle: Battle Tower | highest floor cleared | 45 s | no tower run started |

## Reading the numbers

- A "point" is the board's own unit, not a coin. Asteroids' 3,760 and Poker's
  −65 are both "points a minute" on their own board.
- The fast boards are the ones that pay per event (Asteroids, 2048, Clicker,
  Aim Lab, Brick Run). The slow boards count a *result* — a win, a finished
  campaign, a solved grid — so a minute of play is worth a fraction of a point
  and only a win moves them.
- For daily-challenge sizing use the measured rows above and treat every zero as
  "unknown, needs a human", not as "this game pays nothing".

## Re-running the bench

```bash
node scripts/ppm-serve.mjs          # src/ on http://0.0.0.0:3020 with the hub's seed
```

Then open `/bench` on that server in a browser:

```text
/bench?games=all&force=1&secs=30&lanes=1     every driver, 30-second window
/bench?only=tetris,snake&force=1&secs=45     a subset
```

`lanes` is how many games play at once (1 is the honest setting: several games
pause when their window loses focus). Results are appended to
`measurements/ppm-bench.json` as each game finishes, and
`node scripts/ppm-summary.mjs` prints the best run per board.

`scripts/ppm-drivers.mjs` holds one play policy per game: what to press to start,
and what to do each beat. All of it is real input, so improving a driver
improves a real measurement — the next things worth teaching it are chess, the
card games, and the canvas board games whose state is not readable.
