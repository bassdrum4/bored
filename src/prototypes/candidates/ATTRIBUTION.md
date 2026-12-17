# Candidate previews

This page lets you try open-source games that could be adapted for Bored, without adding any of
them to the catalog yet. It is registered as an admin preview in `src/games/content/candidate-previews.html`
(seen in the Bored footer while signed in as an analytics admin), and the same page can still be
opened directly at `prototypes/candidates/`.

In the sandboxed admin preview, local candidate copies are loaded into a `srcdoc` frame with a small
in-memory `localStorage` / `sessionStorage` shim. Sandboxed frames have an opaque origin, so native
storage throws; the shim lets each game start without keeping saves across reloads.

## Included

| Game | Candidate | Source | License | How it runs here |
| --- | --- | --- | --- | --- |
| Candy Crush | Match Three Game | [Alexandria/match-three-game](https://github.com/Alexandria/match-three-game) | MIT | Built from source into `match-three-game/` |
| Candy Crush | Candy Crush Clone | [TobseF/Candy-Crush-Clone](https://github.com/TobseF/Candy-Crush-Clone) | MIT | Local copy in `candy-crush-clone/` (from the project's `gh-pages` build) |
| Subway Surfers | Subway Surfers Web | [nhut0902/subway-surfers-web](https://github.com/nhut0902/subway-surfers-web) | MIT | Hosted web demo |
| Hill Climb Racing | Planck Racer | [pemmyz/js_climbhill](https://github.com/pemmyz/js_climbhill) | MIT | Local copy in `planck-racer/` |
| Hill Climb Racing | Flip Runner | [markcastle/fliprunner](https://github.com/markcastle/fliprunner) | MIT | Local copy in `flip-runner/` |
| Balatro | Pocket Aces | [achimala/pocket-aces](https://github.com/achimala/pocket-aces) | MIT code, CC BY 4.0 art | Built from source into `pocket-aces/` |
| Balatro | Rogue Joker Cards | [liuhaisi2026212-maker/rogue-joker](https://github.com/liuhaisi2026212-maker/rogue-joker) | MIT code, SIL OFL font | Local copy in `rogue-joker/` |
| Balatro | Not-Balatro | [Kartones/not-balatro](https://github.com/Kartones/not-balatro) | Unlicense | Local copy in `not-balatro/` |
| Rocket League | Wocket Weague | [Aebel-Shajan/Wocket-Weague](https://github.com/Aebel-Shajan/Wocket-Weague) | MIT | Hosted Vercel demo |
| Rocket League | Rocketball | [majicmaj/rocketball](https://github.com/majicmaj/rocketball) | MIT | Local copy in `rocketball/` |
| Cork7 (snow sports) | Snowboarding Game | [zabri/snowboarding-game](https://github.com/zabri/snowboarding-game) | MIT | Built from source into `snowboarding-game/` |
| Cork7 (snow sports) | Snowboarder | [mrbid/Snowboarder](https://github.com/mrbid/Snowboarder) | MIT | Hosted WebGL build |
| Big Tower Tiny Square | FableDevil (Level Devil fan game) | [Leonxlnx/level-devil](https://github.com/Leonxlnx/level-devil) | MIT | Local copy in `level-devil/` |
| Big Tower Tiny Square | Blip's Grove | [r4nd3l/Platformer](https://github.com/r4nd3l/Platformer) | MIT | Local copy in `platformer/` |
| Hues and Cues | Hues and Cues | [furkankoykiran/hues-and-cues](https://github.com/furkankoykiran/hues-and-cues) | MIT | Local copy in `hues-and-cues/` |
| Yahtzee | Yahtzee Dice | [roberttuttle/yahtzee-dice](https://github.com/roberttuttle/yahtzee-dice) | MIT | Local copy in `yahtzee-dice/` |

## Changes made to local copies

- **Pocket Aces:** built from `dist/` and changed the built asset paths from root-absolute
  (`/assets`, `/art`, `/fonts`, `/packs`) to relative paths so the game works in this subfolder.
  The source and notices are unchanged. The original project has no live demo URL in its README.
- **Match Three Game:** built with `npm run build` and `homepage` set to `.` so assets use
  relative paths; the page title was changed from the default "React App" to "Match Three Game".
  The GitHub Pages link in the source README shows the README page, not the game.
- **Rocketball:** copied the game files locally and restored `matter.js` from the repo's
  `node_modules` (GitHub Pages returns 404 for it, so the hosted demo loads blank). The script tag
  now points to the local file. `MATTER-LICENSE` is the MIT license for matter.js. Added a small
  style/script that scales the fixed 1920x850 canvas to fit the preview frame.
- **Yahtzee Dice:** changed the viewport meta tag to `width=device-width, initial-scale=1` and
  added a small media query that scales the fixed-width dice layout down in narrow preview frames.
- **Snowboarding Game:** built with `npm run build`; online Firebase leaderboards are disabled
  because no local `.env` was provided. The in-game Leaderboard button, leaderboard panel,
  rank line, and submit-score form are hidden, leaving the game's own score summary and Bored's
  leaderboard.
- **Candy Crush Clone:** copied the project's `gh-pages` build into `candy-crush-clone/` so it
  loads in the sandboxed admin preview. Added an in-memory storage fallback to `index.html` (the
  game code is unchanged) and load this copy directly rather than through `srcdoc`; the MIT
  license is included.
- **Rocketball:** the original field, ball sprite, second car and goal logic were missing or
  broken. Rebuilt `index.html` and `script.js` as a playable two-player car soccer match with a
  visible field, ball, goals, score and two-minute clock. Physics still uses the restored
  `matter.js`; unused images were left in place.
- **Level Devil:** removed the Vercel analytics import map and `analytics.js` script. The rest of
  the files are unchanged.
- The other local copies keep their original files and license files.

## Left out

These either have no simple open-source version, need a platform/server, or have no license:

- **Papa's Freezeria** — no direct open-source clone found. Cooking Frenzy needs the Rune
  platform; Delixia needs a Colyseus server; Undercooked is a Unity project.
- **Gladihoppers** — no clone found. Stick & Steel uses the Genex platform and its hosted page
  refuses framing.
- **Rocket League Sideswipe** — no licensed open-source clone found.
- **GPL-only projects** (RetroSki, hood-ball, nitroxide, freegemas, openyahtzee) were left out to
  keep this preview simple; review the share-alike terms before adding them.
- **TowerHeist** (Big Tower Tiny Square homage) is unfinished and has no ready web build.
- Projects with no license file (for example Street-Runner content, KofiiDerKoder's Rocket League
  clone, boostball, SlimeSoccerSideswipe, carveline) were not copied.
