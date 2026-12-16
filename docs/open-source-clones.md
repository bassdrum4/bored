# Open-source clone research

Checked on December 16, 2026. Repository details (license, stars, last push) come from the GitHub
API on that date. "No license" means the code is still under the author's copyright, so it is not
safe to copy into Bored without permission.

Open-source code does not give you the rights to the original game's name, artwork, music, or
trade dress. Use original names and art, and keep the original studio's branding out of any
adaptation.

## Quick answers

| Asked about | Open-source clone? | Best browser-ready pick |
| --- | --- | --- |
| Candy Crush | Yes, several | [Alexandria/match-three-game](https://github.com/Alexandria/match-three-game) (MIT, JS) or [TobseF/Candy-Crush-Clone](https://github.com/TobseF/Candy-Crush-Clone) (MIT, Kotlin/KorGE with web build) |
| Subway Surfers | Yes, small projects | [nhut0902/subway-surfers-web](https://github.com/nhut0902/subway-surfers-web) (MIT, WebGL) |
| Hill Climb Racing | Yes | [pemmyz/js_climbhill](https://github.com/pemmyz/js_climbhill) (MIT, no build step) |
| Papa's Freezeria | No direct clone found | Similar games: [propcat/cooking-frenzy](https://github.com/propcat/cooking-frenzy) (MIT) or [TriForMine/Delixia](https://github.com/TriForMine/Delixia) (Apache-2.0) |
| Balatro | No official source; fan clones only | [achimala/pocket-aces](https://github.com/achimala/pocket-aces) (MIT code, CC BY 4.0 art) |
| Rocket League | Partial | [Aebel-Shajan/Wocket-Weague](https://github.com/Aebel-Shajan/Wocket-Weague) (MIT, browser 3D) or [NetickNetworking/NetickRocketCars](https://github.com/NetickNetworking/NetickRocketCars) (MIT, Unity) |
| Rocket League Sideswipe | No licensed clone found | — |
| Cork7 ("cork 720?") | No | [zabri/snowboarding-game](https://github.com/zabri/snowboarding-game) (MIT, browser tricks) |
| Big Tower Tiny Square | One direct homage, unfinished | [jaeheonshim/TowerHeist](https://github.com/jaeheonshim/TowerHeist) (MIT) or [Leonxlnx/level-devil](https://github.com/Leonxlnx/level-devil) (MIT) |
| Gladihoppers | No | [Rabneba/stick-steel](https://github.com/Rabneba/stick-steel) (MIT, physics dueling base) |
| Hues and Cues | Yes | [furkankoykiran/hues-and-cues](https://github.com/furkankoykiran/hues-and-cues) (MIT, plain HTML/CSS/JS) |
| Yahtzee | Yes, many | [jeeshofone/yahtzee](https://github.com/jeeshofone/yahtzee) (MIT code, Flask backend) or [roberttuttle/yahtzee-dice](https://github.com/roberttuttle/yahtzee-dice) (MIT, one file) |

## Candy Crush

Yes. Several real match-3 clones exist.

- [Alexandria/match-three-game](https://github.com/Alexandria/match-three-game) — MIT. Vanilla
  JavaScript, HTML and CSS; 60-second drag-and-drop match-3 in the browser. 15 stars, last push
  November 27, 2024. The simplest one to drop into an iframe.
- [TobseF/Candy-Crush-Clone](https://github.com/TobseF/Candy-Crush-Clone) — MIT. Kotlin with
  KorGE; desktop, web, Android and iOS from one codebase, with a web demo. 165 stars, last push
  October 15, 2025. The README calls it a work in progress. Good if you want a more complete
  example of match-3 structure.
- [remarkablegames/match3](https://github.com/remarkablegames/match3) — MIT. JavaScript canvas
  match-3 with three game modes, made for js13kGames 2026. Active December 16, 2026. Very fresh,
  small and browser-first.
- [JoseTomasTocino/freegemas](https://github.com/JoseTomasTocino/freegemas) — GPL-2.0. Long-running
  C++/SDL2 Bejeweled-style game. 86 stars, active November 18, 2026. Desktop only, and GPL
  matters if the code is merged into Bored.

Candy Crush is a King trademark, so use an original name, candies and art.

## Subway Surfers

Partial. There are code clones, but they are small projects.

- [nhut0902/subway-surfers-web](https://github.com/nhut0902/subway-surfers-web) — MIT. Browser
  WebGL 2.0 endless runner with three lanes, police chase, trains, coins, boosts, music and touch
  plus keyboard controls. No build tools. It is based on RohanChacko's project. 0 stars, 3
  commits, last push July 18, 2026.
- [RohanChacko/Subway-Surfers](https://github.com/RohanChacko/Subway-Surfers) — MIT. The larger
  base project the web version is built on. 52 stars, last push May 24, 2019.
- [iammodev/Street-Runner](https://github.com/iammodev/Street-Runner) — Godot 4.4 clone. The
  README says MIT, but GitHub reports no license file. 2 stars, last push May 2025. Needs a Godot
  web export.

Subway Surfers belongs to SYBO and Kiloo. Avoid the name, characters, trains and art.

## Hill Climb Racing

Yes. Two browser-first options and a few desktop projects.

- [pemmyz/js_climbhill](https://github.com/pemmyz/js_climbhill) ("Planck Racer") — MIT. Vanilla
  JavaScript with Canvas 2D and Planck.js (Box2D for JS), 120 Hz physics, springy suspension,
  procedural terrain, fuel, checkpoints, keyboard, gamepad and touch. No build step. 0 stars,
  active May 11, 2026. Best fit for Bored.
- [markcastle/fliprunner](https://github.com/markcastle/fliprunner) — MIT. One self-contained
  `index.html`, no dependencies, no network requests. Ten levels, hills, jumps, collapsible
  bridges, ice, ravines, gas/brake/parachute. 3 stars, June 2026.
- [pyoneerC/Hill-Climb-Racing](https://github.com/pyoneerC/Hill-Climb-Racing) — Unity
  reimplementation, MIT according to search results, but the GitHub API returned 404 for the
  repository now. Do not rely on that link without finding its current location.

Hill Climb Racing is a Fingersoft trademark.

## Papa's Freezeria

No open-source clone of Papa's Freezeria found. Flipline Studios owns the series, and fan mirrors
or ports are not a license to reuse its art or code.

- The papasgamesfree GitHub Pages mirror that appears in search results is not available through
  the GitHub API now, and a mirror would not make Flipline's games open source.
- [zylonity/PapasPizzeria-n3DS](https://github.com/zylonity/PapasPizzeria-n3DS) — GPL-3.0 code for
  a 3DS homebrew port of Papa's Pizzeria. 25 stars, active August 2026. It ships the original
  `papaspizzeria_v2.swf`; the GPL covers the port's code, not Flipline's game or assets.

Similar open-source cooking games:

- [propcat/cooking-frenzy](https://github.com/propcat/cooking-frenzy) — MIT. React/Vite browser
  game made for React Jam Winter 2023; teams cook dishes for a hungry panda. 2 stars, last push
  March 2024. The README calls the code "a wild jungle".
- [TriForMine/Delixia](https://github.com/TriForMine/Delixia) — Apache-2.0. 3D browser co-op
  cooking game inspired by Overcooked, using Babylon.js, Colyseus, React and TypeScript. 14
  stars, active August 2026. Multiplayer needs a Colyseus server.
- [daltonbr/Undercooked](https://github.com/daltonbr/Undercooked) — MIT. Unity fan-made
  Overcooked-style cooking game. 164 stars, active September 2026. Desktop Unity build.

If Bored wants Papa's Freezeria itself, it needs an original station-based order game rather than
a clone.

## Balatro

No official open-source release from LocalThunk. Fan clones exist, but check what assets they
ship.

- [achimala/pocket-aces](https://github.com/achimala/pocket-aces) — MIT code, CC BY 4.0 art.
  Browser creature-collecting poker roguelike inspired by Balatro; eight regions, poker hands,
  Pit Bosses. 62 stars, active October 2026. Best permissive browser pick.
- [liuhaisi2026212-maker/rogue-joker](https://github.com/liuhaisi2026212-maker/rogue-joker) — MIT.
  Single-file browser poker roguelike with Chinese UI, 37 jokers, blinds, boss rules, card
  enhancements and 20 tarot cards. All code, CSS/emoji art and synth audio are original. 0 stars,
  August 2026. Closest mechanical clone with clean assets.
- [Kartones/not-balatro](https://github.com/Kartones/not-balatro) — Unlicense (public-domain
  style). Vanilla JS browser poker game with hackable rules and a Balatro-like look. Work in
  progress. 1 star, active April 2026.
- [YannickHerrero/Balatrust](https://github.com/YannickHerrero/Balatrust) — MIT. Terminal Rust
  clone with 20 jokers, blinds, shop, planets and tarot cards. 2 stars, February 2026. Not a
  browser game.
- [idkhan/Balatro3DS](https://github.com/idkhan/Balatro3DS) — GPL-3.0. Fan remake for the 3DS,
  241 stars, active December 2026. It uses Balatro's original art and sound effects, so it is not
  suitable for a web copy.
- [swen128/balatro](https://github.com/swen128/balatro) (TypeScript + React) and
  [imisaacwu/webatro](https://github.com/imisaacwu/webatro) have no license file. View only;
  copying needs permission.
- [amphaaaaa/Balatro-WebClone](https://github.com/amphaaaaa/Balatro-WebClone) — AGPL-3.0,
  single JSX file, AI-assisted, 4 commits. Probably more trouble than it is worth.

Balatro is a LocalThunk/Playstack trademark. Do not use its name or art.

## Rocket League and Rocket League Sideswipe

No official open-source version. For full Rocket League, there are useful browser and engine
bases. For Sideswipe, nothing with a usable open-source license turned up.

### Full 3D car soccer

- [Aebel-Shajan/Wocket-Weague](https://github.com/Aebel-Shajan/Wocket-Weague) — MIT. Browser
  3D car soccer made with Three.js, Rapier and TypeScript. 5 stars, last push September 2024.
  Playable at wocket-weague.vercel.app.
- [NetickNetworking/NetickRocketCars](https://github.com/NetickNetworking/NetickRocketCars) —
  MIT. Unity server-authoritative multiplayer sample inspired by Rocket League, with predicted
  physics, custom car physics and goal replays. 119 stars, active January 2026. Educational
  sample; needs a Unity web export.
- [MiguelRipoll23/hood-ball](https://github.com/MiguelRipoll23/hood-ball) — GPL-3.0. Browser
  3D car soccer battle with multiplayer over WebSocket/WebRTC, 672 commits, active November 2026.
  2 stars. GPL-3.0 is a real constraint if merged into Bored.
- [EBonura/nitroxide](https://github.com/EBonura/nitroxide) — GPL-2.0. Rocket League-style car
  soccer for the original PlayStation, written in Rust. Active December 2026. Playable in a
  browser through PSoXide on itch.io; experimental.
- [majicmaj/rocketball](https://github.com/majicmaj/rocketball) — MIT. Old 2D browser car soccer
  with matter.js, two players, jumping and boost. 1 star, last push 2020. Tiny and easy to read.
- [KofiiDerKoder/rocket-league-clone](https://github.com/KofiiDerKoder/rocket-league-clone) —
  browser Three.js/Rapier clone with AI and full car mechanics, but GitHub reports no license
  file even though the README says MIT. Treat as unlicensed for now.
- [n3try/boostball](https://github.com/n3try/boostball) — browser Three.js P2P car soccer with
  Rocket League constants, but no license file. Reference only.

### Sideswipe-style 2D

- [nagatesz/SlimeSoccerSideswipe](https://github.com/nagatesz/SlimeSoccerSideswipe) — React and
  Vite browser 2D car-soccer game inspired by Sideswipe, with AI, local multiplayer and
  achievements. GitHub reports no license, so ask the author before reusing it.
- No other licensed 2D Sideswipe clone was found. The MIT 2D base above
  ([majicmaj/rocketball](https://github.com/majicmaj/rocketball)) is the closest safe starting
  point.

Rocket League and Sideswipe are Psyonix/Epic Games properties.

## Cork7 ("cork 720?")

I read "cork 720" as [Cork7](https://cork7.com/), the free browser freeski game (a cork is a
trick, and 720 is a spin). Cork7 is an independent game by Robin at dimora.no. It is free to play
in a browser, but it is not open source; no source repository was found.

Open-source skiing and snowboarding options:

- [zabri/snowboarding-game](https://github.com/zabri/snowboarding-game) — MIT. Browser
  snowboarding game built with Phaser 3, Box2D and TypeScript, with flips, spins, grab tricks and
  combo scoring. 0 stars, last push December 2023. Closest browser tricks base.
- [FreshBakedCode/AlpineShred](https://github.com/FreshBakedCode/AlpineShred) — MIT. Unity 3D
  arcade snowboarding endless runner, original project by Nanoparty. 1 star, last push July 2023.
  Desktop builds.
- [mathieuher/RetroSki](https://github.com/mathieuher/RetroSki) — GPL-3.0. Browser Angular 2D ski
  racing on randomly generated tracks, with online races and leaderboards. 35 stars, active
  December 2026. Racing, not freestyle; GPL-3.0.
- [mrbid/Snowboarder](https://github.com/mrbid/Snowboarder) — MIT. Simple 3D snowboarding game in
  C/OpenGL with a web build. 40 stars, 2024.
- [Jonek2208/Open-Ski-Jumping](https://github.com/Jonek2208/Open-Ski-Jumping) — MIT. Unity ski
  jumping game. 45 stars, 2023.
- [jbrr/ski-free](https://github.com/jbrr/ski-free) — MIT. SkiFree in JavaScript on canvas. 2016,
  classic downhill rather than tricks.
- [TetrisSQC/carveline](https://github.com/TetrisSQC/carveline) — single-file browser snowboard
  downhill game with spins, flips and grabs, but no license file. Reference only.

No open-source clone of Cork7 was found.

## Big Tower Tiny Square

No official source. One direct homage exists, plus a few open-source precision or rage
platformers.

- [jaeheonshim/TowerHeist](https://github.com/jaeheonshim/TowerHeist) — MIT. Explicitly inspired
  by Big Tower Tiny Square. Java with LibGDX and Box2D; works on desktop and HTML5 browser.
  Unfinished and paused since December 2021. 0 stars.
- [Leonxlnx/level-devil](https://github.com/Leonxlnx/level-devil) — MIT. Pure HTML/CSS/JS browser
  rage-platformer fan recreation of Level Devil, with traps, themes and touch controls. 31 stars,
  June 2026. Different game, similar quick-death precision feel.
- [jakesgordon/javascript-tower-platformer](https://github.com/jakesgordon/javascript-tower-platformer)
  — MIT. HTML5 canvas rotating-tower platformer prototype inspired by Nebulus. 105 stars, last
  push June 2025. Very old and small.
- [jakubtomsu/raylib-jump-prince](https://github.com/jakubtomsu/raylib-jump-prince) — Zlib. C/C++
  raylib Jump King-style precision platformer. 17 stars, 2024. Desktop learning project.
- [r4nd3l/Platformer](https://github.com/r4nd3l/Platformer) — MIT. Vanilla JS canvas platformer
  with wall jumps, dash, double jump and a level editor. 0 stars, June 2026. More general
  platformer than precision/rage.

Big Tower Tiny Square is by EvilObjective. Building an original one-screen precision platformer is
probably easier than adapting one of the small projects above.

## Gladihoppers

No open-source clone found. Gladihoppers is proprietary to Dreamon Studios AB; it is free on Poki
and mobile with ads/IAP, and sold on itch.io. GitHub mirrors of the compiled web build that show
up in search results are not source code releases; the `ubg44/Gladihoppers` repo returned 404
through the GitHub API on the check date, and a mirror would not grant a license anyway.

Open-source pieces that are close to its mechanics:

- [Rabneba/stick-steel](https://github.com/Rabneba/stick-steel) — MIT. Browser Three.js + Rapier
  physics dueling prototype with active ragdoll rig, mobile controls, hand-drawn arena and online
  multiplayer. 3 stars, last push September 2026. Closest physics-duel base.
- [dcrdro/Ragdoll-Shooting](https://github.com/dcrdro/Ragdoll-Shooting) — MIT. Unity 2D side-view
  ragdoll fighting sample with health/damage and bots. 206 commits, 2020. Not a web game.
- [humbertodias/openmugen](https://github.com/humbertodias/openmugen) — MIT. Free 2D fighting
  engine inspired by M.U.G.E.N, in C/SDL2 with a browser WASM build. 17 stars, 2025.
- [nicross/bladius](https://github.com/nicross/bladius) — Unlicense. Gladiatorial arena game
  with deckbuilding, playable in a browser on itch.io. 1 star, October 2025. Different genre.

No direct 2D ragdoll gladiator clone with an open-source license was found.

## Hues and Cues ("hue and cue?")

I read this as [Hues and Cues](https://theop.games/products/hues-and-cues), the color-clue party
board game by Scott Brady published by The Op.

- [furkankoykiran/hues-and-cues](https://github.com/furkankoykiran/hues-and-cues) — MIT. Plain
  HTML, CSS and JavaScript browser version: one player gives a one-word clue, others guess the
  color on the board; supports 1–8 teams, English and Turkish, hosted on GitHub Pages. 1 star,
  active November 30, 2026. Best and only clearly MIT pick.
- [ktomasik24/hues-and-cues-game](https://github.com/ktomasik24/hues-and-cues-game) — browser
  10×10 color-guessing version, but GitHub reports no license. Reference only.
- [chicomcastro/cores-com-dicas](https://github.com/chicomcastro/cores-com-dicas) — Node.js +
  Socket.IO multiplayer room version in Portuguese, no license reported.

Other browser versions such as Hue Hunt, Color Clues and Hues & Cues Online are commercial or
fan sites, not open source. Hues and Cues is The Op's trademark, so rename it and use your own
color palette if adapting the MIT version.

## Yahtzee

Yes, several open-source implementations.

- [jeeshofone/yahtzee](https://github.com/jeeshofone/yahtzee) — MIT for the code (bundled
  three.js and fonts have their own licenses). Browser ES modules plus a small Flask backend; it
  has a provably optimal AI (expected score 254.59) and a human-like opponent, WebGL dice and a
  batch simulator. 0 stars, active July 2026. Needs Python. Best if you want a strong AI.
- [Lukazovic/yahtzee-react-app](https://github.com/Lukazovic/yahtzee-react-app) — MIT. React
  browser Yahtzee, 14 commits, 2020. 0 stars.
- [roberttuttle/yahtzee-dice](https://github.com/roberttuttle/yahtzee-dice) — MIT. Single
  293-line HTML file, works offline on desktop and mobile. 4 stars, 2015. Simplest to embed.
- [Timurtek/Yahtzee-Scorecard](https://github.com/Timurtek/Yahtzee-Scorecard) — MIT. Next.js
  multi-player scorecard with auto totals, upper-section bonus and stacked Yahtzee bonuses,
  saved in localStorage. 0 stars, active December 2026. Scorecard only, no dice.
- [guyru/openyahtzee](https://github.com/guyru/openyahtzee) — GPL-2.0. Full cross-platform
  Yahtzee in C++17 with wxWidgets, maintained since 2006. 2 stars, active September 2026.
  Desktop only.

Yahtzee is a Hasbro trademark; use a different name and your own dice art.

## License notes

- **MIT / Apache-2.0 / Unlicense / Zlib** are permissive. Keep the copyright notice and license
  text with the code.
- **GPL-2.0 / GPL-3.0 / AGPL-3.0** require source availability and carry share-alike terms.
  Bored serves the source directly, but check how a merged game document would be distributed
  before using GPL code.
- **No license file** means all rights reserved, even if the README claims a license. Ask the
  author or use the project only as a reference.
- **No clone found** for Papa's Freezeria, Gladihoppers, Rocket League Sideswipe (licensed), and
  Cork7. Those need an original game or a licensed base.
