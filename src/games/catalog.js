import { isNewGame, launchTime } from '../hub/popularity.js';

// Every game is a complete HTML document in `content/`. They used to be inlined
// into the hub as base64, which made every visitor download every game before
// they could open one. The hub now fetches a document only when its card is
// clicked, so the first paint is the arcade shell alone.
//
// GitHub Pages serves this repository itself, so the committed source documents
// in `src/games/content/` are the payloads: there is nothing extra to publish,
// and editing a game updates it without rebuilding the hub.

// The shelf is the arcade's arrival log, newest first: games:add prepends a new
// game, so the top entry is the most recent arrival and the bottom is the oldest.
// Games that landed in the same commit keep the order they were written in. The
// four native arcade.js games came after the initial documents but before DEEP.
// Keep their original NEW-badge chronology (Aim Lab, Connect Four, Memory,
// 2048) between DEEP and SUMO; NEW_GAMES identifies the implementation type.
export const ORDER = [["grand-theft-auto", "Grand Theft Auto"], ["color-clues", "Color Clues"], ["fable-devil", "Fable Devil"], ["snowboarding", "Snowboarding"], ["flip-runner", "Flip Runner"], ["hoverboard", "Hoverboard"], ["shapez", "Shapez"], ["paper-minecraft", "Paper Minecraft"], ["cast-net", "Cast Net"], ["story-shelf", "Story Shelf"], ["wordlinker", "WordLinker"], ["boxhead-bash", "Boxhead Bash"], ["zoo-keeper", "Zoo Keeper"], ["dino-runner", "Dino"], ["bo-kingdom", "Bo's Kingdom"], ["bored-slots", "Bored Slots"], ["lumen-swarm", "Lumen Swarm"], ["time-test", "Time Test"], ["checkers", "Checkers"], ["dungeon-deal", "Dungeon Deal"], ["vertex", "Vertex"], ["pinboard-agency", "The Pinboard Agency"], ["territory", "Territory"], ["candy-kart", "Kart Clash"], ["multiverse-chess", "Multiverse Chess"], ["skatepark3d", "Skatepark 3D"], ["gameboy", "Game Boy, Advance & SNES"], ["pulse-runner", "Pulse Runner"], ["water-sort", "Water Sort"], ["paper-io", "Ink Claim"], ["puzzle-box", "Puzzle Drawer"], ["mancala", "Mancala"], ["reversi", "Reversi"], ["iron-tide", "Iron Tide"], ["magma-storm", "Magma Storm"], ["thornfjord", "Thornfjord"], ["duck-life", "Duck Life"], ["relic-song", "Relic Song"], ["battleship", "Battleship"], ["squaretato", "Potato"], ["ballistic-chickens", "Ballistic Chickens"], ["getaway-shootout", "Getaway Shootout"], ["shotgun-roulette", "Shotgun Roulette"], ["crossword", "Crossword"], ["sudoku", "Sudoku"], ["photo-puzzle", "Photo Puzzle"], ["poke-gacha", "Poké TD"], ["poke-idle", "Poké Idle"], ["air-hockey", "Air Hockey"], ["pokedoku", "Pokédoku"], ["krillion","Krillion"],["quickdraw","Quickdraw"],["clicker", "Clicker"], ["downhill-mayhem","Downhill Mayhem"],["corner","Corner"],["ticket-to-ride","Ticket to Ride"],["wallbound","Sticky Ninja"],["risk","Risk"],["scrabble","Scrabble"],["basket-random","Basket Random"],["brick-run","Brick Run"],["trackbound","Trackmania"],["ashcrown","Civ Lite"],["typing-test","Typing Test"],["circuit","Circuit"],["transit-chaos","Transit Chaos"],["fluid","Fluid"],["prism-duel","Prism Duel"],["rooftop-snipers","Rooftop Snipers: Boring Edition"],["block-blast","Block Blast"],["chess","Chess"],["mahjong","Mahjong"],["minigolf","Minigolf"],["lights-out","Lights Out"],["deep","DEEP"],["aim-lab","Aim Lab"],["connect-four","Connect Four"],["memory","Memory"],["2048","2048"],["sumo","SUMO"],["sand","Sand"],["poker","Card Table"],["wordle","Wordle"],["lava","Lava"],["volletball","VolletBall"],["solitaire","Solitaire"],["commanders","Commanders"],["eco","Eco"],["void-runner","Void Runner"],["qbert","Q*bert"],["simon","Simon"],["frogger","Frogger"],["pac-man","Pac-man"],["snake","Snake"],["tank","Tank"],["space-invaders","Space Invaders"],["pong","Pong"],["asteroids","Asteroids"],["breakout","Breakout"],["tetris","Tetris"],["minesweeper","Minesweeper"],["tank2","Tank 2"],["gun-mayhem","Gun Mayhem"],["shadow-net","shadow.net"],["f-14","F-14"],["klang","Klang"],["8ball","8 Ball"]];
// Hidden development games are intentionally excluded from every public catalog surface.
// Access is checked through the existing Supabase admin role before launch.
export const ADMIN_PREVIEWS = Object.freeze({ 'candidate-previews': 'Candidate Previews' });
// Public games that still run in a sandboxed frame (opaque origin): they cannot
// read the session or touch the wallet, and reach the hub only by postMessage.
// Shotgun Roulette bets Poké Gacha coins; src/hub/roulette.js answers it.
// Magma Storm bets the same chips; src/hub/magma.js answers it.
export const SANDBOXED_GAMES = Object.freeze(['shotgun-roulette', 'magma-storm']);
export const EXTERNS = {"grand-theft-auto": "https://grandtheftfree.freebuff.site/", "f-14": "https://bassdrum4.github.io/f-14-4/", "klang": "https://site-c34c9896e1dc43759ac9d67d703052cd.freebuff.page/"};
// Offline games with no board of their own: they still play, but the hub keeps
// no best for them. 8 Ball, Sand and Eco are open-ended toys, so a "high score"
// only invited comparing two unrelated afternoons.
// Rooftop Snipers is the compiled original Unity export: it exposes no score API.
// Krillion's dive total proved too easy to game from the client, so it keeps no
// board here even though the game still shows the score it just earned.
export const UNSCORED_GAMES = ["territory", "paper-minecraft", "story-shelf", "pinboard-agency", "checkers", "dungeon-deal", "vertex", "candy-kart", "multiverse-chess", "gameboy", "iron-tide", "duck-life", "battleship", "getaway-shootout", "prism-duel", "fluid", "rooftop-snipers", "basket-random", "8ball", "eco", "sand", "krillion"];
export const NEW_GAMES = ['2048', 'memory', 'connect-four', 'aim-lab'];
// Collection pages participate in release rotation without becoming playable payloads.
export const COLLECTION_HUBS = Object.freeze({ "poke-center": "Poké Center" });
// When each game first arrived. `games:add` stamps each release here.
// New releases use full ISO timestamps; historical date-only records use UTC midnight.
// Temporary editorial pin, expiring at midnight Detroit time November 25.
export const FEATURED_UNTIL = Object.freeze({ crossword: '2026-11-25T05:00:00Z' });
export const LAUNCHED = {
  "grand-theft-auto": "2026-12-17T20:17:22.000Z",
  "color-clues": "2026-12-17T02:05:15.974Z",
  "fable-devil": "2026-12-17T02:05:15.941Z",
  "snowboarding": "2026-12-17T02:05:15.886Z",
  "flip-runner": "2026-12-17T02:05:15.712Z",
  "hoverboard": "2026-12-17T00:16:55.034Z",
  "shapez": "2026-12-16T03:12:38.877Z",
  "paper-minecraft": "2026-12-16T02:58:19.000Z",
  "cast-net": "2026-12-15T15:02:25.000Z",
  "story-shelf": "2026-12-14T15:15:48.946Z",
  "wordlinker": "2026-12-11T21:54:17.714Z",
  "boxhead-bash": "2026-12-11T21:54:17.531Z",
  "zoo-keeper": "2026-12-11T16:29:30.501Z",
  "dino-runner": "2026-12-11T03:00:00.000Z",
  "bo-kingdom": "2026-12-09T23:05:01.540Z",
  "bored-slots": "2026-12-09T22:12:00.847Z",
  "lumen-swarm": "2026-12-09T21:31:25.599Z",
  "time-test": "2026-12-08T23:53:09.291Z",
  "checkers": "2026-12-06T01:21:53.000Z",
  "dungeon-deal": "2026-12-06T01:20:31.000Z",
  "vertex": "2026-12-06T00:48:13.000Z",
  "pinboard-agency": "2026-12-05T20:39:38.000Z",
  "territory": "2026-12-04T15:20:11.000Z",
  "candy-kart": "2026-12-04T02:35:53.000Z",
  "multiverse-chess": "2026-12-04T01:54:27.000Z",
  "skatepark3d": "2026-12-03T04:11:43.000Z",
  "gameboy": "2026-12-01T13:16:36.000Z",
  "pulse-runner": "2026-11-30",
  "water-sort": "2026-11-30",
  "paper-io": "2026-11-30",
  "puzzle-box": "2026-11-30",
  "mancala": "2026-11-30",
  "reversi": "2026-11-30",
  "iron-tide": "2026-11-30",
  "magma-storm": "2026-11-30",
  "thornfjord": "2026-11-29",
  "poke-center": "2026-11-29",
  "duck-life": "2026-11-27",
  "relic-song": "2026-11-27",
  "battleship": "2026-11-25",
  "squaretato": "2026-11-24",
  "ballistic-chickens": "2026-11-22",
  "getaway-shootout": "2026-11-21",
  "shotgun-roulette": "2026-11-21",
  "crossword": "2026-11-20",
  "sudoku": "2026-11-18",
  "photo-puzzle": "2026-11-17",
  "poke-gacha": "2026-11-16",
  "pokedoku": "2026-11-12",
  "poke-idle": "2026-11-12",
  "krillion": "2026-11-12",
  "air-hockey": "2026-11-12",
  "quickdraw": "2026-11-10",
  "corner": "2026-11-10",
  "clicker": "2026-11-10",
  "ticket-to-ride": "2026-11-09",
  "wallbound": "2026-11-03",
  "scrabble": "2026-11-02",
  "risk": "2026-11-02",
  "downhill-mayhem": "2026-11-02",
  "basket-random": "2026-11-02",
  "brick-run": "2026-11-01",
  "trackbound": "2026-10-31",
  "typing-test": "2026-10-30",
  "circuit": "2026-10-30",
  "ashcrown": "2026-10-30",
  "transit-chaos": "2026-10-29",
  "fluid": "2026-10-29",
  "prism-duel": "2026-10-28",
  "rooftop-snipers": "2026-10-26",
  "mahjong": "2026-10-23",
  "chess": "2026-10-23",
  "block-blast": "2026-10-23",
  "minigolf": "2026-10-22",
  "lights-out": "2026-10-20",
  "deep": "2026-10-20"
};
export function freshGames(now = Date.now()) {
  return Object.keys(LAUNCHED).filter(slug => isNewGame(slug, LAUNCHED, now))
    .sort((a,b) => launchTime(b, LAUNCHED) - launchTime(a, LAUNCHED));
}
// Compatibility snapshot; rendering uses live freshGames/isNewGame.
export const FRESH_GAMES = freshGames();

export const META = {
  "grand-theft-auto": ["Online", "GUYS I FINALLY MADE IT!!!!! GRAND THEFT AUTO IS HERE!!!!! The actual game, free, in your browser, right now. Vice City, cars, mayhem. Internet required."],
  "color-clues": ["Puzzle", "Read the clue, place your cones, and see how close you were."],
  "fable-devil": ["Arcade", "Jump to the door. The level might have other plans."],
  "snowboarding": ["Arcade", "Ride downhill, land flips and grabs, and chase a high score."],
  "flip-runner": ["Arcade", "Gas, brake, and a parachute. Ten hill-climb levels, three stars each."],
  "hoverboard": ["Arcade", "Ride around on a hoverboard, collect coins, and see how far the map really goes."],
  "shapez": ["Strategy", "Build a factory, automate shapes, and see how far you get."],
  "paper-minecraft": ["Sandbox", "Mine, craft, build and survive in griffpatch's 2D sandbox. Press O to save your world."],
  "cast-net": ["Arcade", "Throw a net into four busy waters. Catch fish, dodge jellyfish, buy better gear."],
  "story-shelf": ["Online", "Post your stories and books (yes, even the really long ones), tag them, and read everyone else's."],
  "wordlinker": ["Puzzle", "Link words against a bot before the timer runs out."],
  "boxhead-bash": ["Arcade", "Launch square-faced birds at towers of blocks and pigs across 30 levels."],
  "zoo-keeper": ["Arcade", "Hold the zoo wall together, jump the escapees and rescue Zelda from the monkey."],
  "dino-runner": ["Arcade", "Jump over cacti, duck under pterodactyls, and survive the desert."],
  "bo-kingdom": ["Strategy", "Build towers, command soldiers, and defend 12 roads."],
  "bored-slots": ["Arcade", "Five reels, twelve spins, heat, a wild Bo, and a bank or gamble call."],
  "lumen-swarm": ["Arcade", "Survive waves of enemies, pick upgrades, and fight alone or with friends."],
  "time-test": ["Arcade", "Click again in exactly five seconds. Easy, right?"],
  "checkers": ["Strategy", "Jump over your friends. Or the computer."],
  "dungeon-deal": ["Strategy", "Fight monsters, collect loot, and make friends you probably shouldn't trust."],
  "vertex": ["Puzzle", "Connect numbered dots to reveal colorful low-poly pictures, one triangle at a time."],
  "pinboard-agency": ["Puzzle", "Connect evidence, interrogate the clues, and solve three detective cases against the clock."],
  "territory": ["Strategy", "Choose a starting point, build your army, and conquer Europe or the world."],
  "candy-kart": ["Arcade", "Battle across castles, city streets and rooftops. Grab weapons and smash rival karts."],
  "multiverse-chess": ["Strategy", "Chess across branching timelines. Explore time travel, play both sides, and analyze moves."],
  "skatepark3d": ["Arcade", "Carston Broderick's 3D skating game: explore the park and town, land tricks, grind rails, and race downhill."],
  "gameboy": ["Arcade", "Bring your own cartridge. Load a .gb, .gbc, .gba, .sfc or .smc file and play; it stays in this browser and is never uploaded."],
  "pulse-runner": ["Arcade", "Jump, fly, and flip through neon obstacle courses, or chase a record in endless mode."],
  "water-sort": ["Puzzle", "Pour the top colour, four to a vial. Every board is solvable, and they get crowded."],
  "paper-io": ["Arcade", "Claim paper by closing loops, and keep anyone from crossing your ink."],
  "puzzle-box": ["Puzzle", "Ten paper puzzles: akari, nonograms, slitherlink, kakuro and the rest."],
  "mancala": ["Strategy", "Sow seeds and chain extra turns. Kalah rules, three AI levels."],
  "reversi": ["Strategy", "Outflank and flip. Three AI levels, or two players."],
  "iron-tide": ["Strategy", "A 3D island campaign: tanks, gunboats and planes, trenches and craters, one war map to take."],
  "magma-storm": ["Arcade", "Keep the fire off your shrine. Bet tokens against Heatran."],
  "thornfjord": ["Strategy", "Grow crops, build a village, and defend it from Viking raids."],
  "duck-life": ["Arcade", "All five Flash Duck Life games, in one launcher."],
  "relic-song": ["Arcade", "Meloetta\'s song split into four verses and Kanto\'s gym leaders each kept one. Win them back in rhythm battles."],
  "battleship": ["Strategy", "Sink the other fleet. Solo or with a friend."],
  "squaretato": ["Arcade", "Survive waves, upgrade weapons, beat the boss."],
  "ballistic-chickens": ["Arcade", "Launch a chicken as far as you can."],
  "getaway-shootout": ["Arcade", "Race to the getaway. Play alone or with a friend."],
  "shotgun-roulette": ["Arcade", "Russian roulette with Giratina. Play for tokens or for free."],
  "crossword": ["Puzzle", "A new crossword every day. Internet required."],
  "sudoku": ["Puzzle", "Sudoku with three difficulties."],
  "photo-puzzle": ["Puzzle", "Make a puzzle out of your own photo."],
  "poke-gacha": ["Arcade", "Hatch a squad and hold off Team Rocket in tower defense."],
  "poke-idle": ["Strategy", "Party of six, 36 gyms, nine regions, and a Pokédex to fill."],
  "air-hockey": ["Arcade", "First to seven wins."],
  "pokedoku": ["Puzzle", "Three daily Pokémon puzzles: Pokédoku, Inverse Doku and Shiny Hunt."],
  "krillion": ["Puzzle", "Seven prompts, twenty-five seconds an answer. Rarer answers sink deeper."],
  "quickdraw": ["Arcade", "Wait for DRAW. Fastest shot wins; fire too soon and lose."],
  "clicker": ["Arcade", "One click, one point. That is the whole game."],
  "downhill-mayhem": ["Arcade", "Race downhill. Do tricks to boost."],
  "corner": ["Strategy", "Run a corner store for 14 days. Start with $120."],
  "ticket-to-ride": ["Strategy", "Trains across North America. Finish your tickets, keep the longest line."],
  "wallbound": ["Arcade", "Sticky ninja. Pull back, let go, hope the wall catches you."],
  "risk": ["Strategy", "Take over the world. Up to five computers would rather you didn't."],
  "scrabble": ["Puzzle", "Play against the computer or a friend."],
  "brick-run": ["Arcade", "Get to the flagpole."],
  "trackbound": ["Arcade", "Time trials with medals, ghosts and a daily track, plus a stunt park full of rings."],
  "ashcrown": ["Strategy", "Civ on a hex map. Cities, tech, up to three rivals. Pass the phone around."],
  "transit-chaos": ["Strategy", "Draw subway lines, move passengers, and keep a growing city from gridlock."],
  "typing-test": ["Puzzle", "How fast can you type in 30 seconds?"],
  "circuit": ["Arcade", "Race three laps, alone or with a friend (WASD)."],
  "fluid": ["Sandbox", "Drag to stir ink through a live fluid."],
  "prism-duel": ["Strategy", "Place mirrors, bend a beam, burn the other core. The CPU plays too."],
  "rooftop-snipers": ["Arcade", "The original two-button rooftop duel. Jump, aim, and knock your rival off the roof."],
  "basket-random": ["Arcade", "Basketball with ridiculous physics."],
  "block-blast": ["Puzzle", "Drop blocks into an 8x8 grid and clear full lines."],
  "chess": ["Strategy", "Play the computer or a friend."],
  "mahjong": ["Puzzle", "Match tiles to clear the board."],
  "minigolf": ["Arcade", "Nine holes. Mind the bank shot."],
  deep: ['Arcade', 'A new dungeon every day.'],
  '2048': ['Puzzle', 'Merge tiles to reach 2048.'],
  memory: ['Puzzle', 'Find all eight matching pairs'],
  'connect-four': ['Strategy', 'Four in a row, against the computer or a friend'],
  'aim-lab': ['Arcade', 'Two 20-second rounds: aim, then memorize and hit invisible targets'],
  '8ball': ['Arcade', 'Break, pot, and clear the table'],
  sumo: ['Arcade', 'Push your rival out of the ring'], sand: ['Sandbox', 'Sand physics simulator.'],
  poker: ['Strategy', "Texas Hold'em, Five Card Draw, Blackjack, and Euchre at the Lucky Spur. Poker hands earn chip scores."],
  wordle: ['Puzzle', 'Guess the five-letter word'], lava: ['Arcade', 'Stay above the heat'],
  volletball: ['Arcade', 'Keep the ball in play'], solitaire: ['Strategy', 'Klondike solitaire.'],
  commanders: ['Arcade', 'Survive waves of enemies.'], eco: ['Sandbox', 'Build an ecosystem.'],
  'void-runner': ['Arcade', 'Dodge obstacles.'], qbert: ['Arcade', 'Hop the pyramid and change every tile'],
  simon: ['Puzzle', 'Remember the sequence'], frogger: ['Arcade', 'Get to the other side'],
  'pac-man': ['Arcade', 'Eat the dots. Avoid the ghosts.'], snake: ['Arcade', 'Eat apples, get longer.'],
  tank: ['Arcade', 'Fight another tank.'], 'space-invaders': ['Arcade', 'Hold off the alien formation'],
  pong: ['Arcade', 'The classic paddle game.'], asteroids: ['Arcade', 'Survive the asteroid field'],
  breakout: ['Arcade', 'Clear every brick'], tetris: ['Puzzle', 'Clear lines.'],
  minesweeper: ['Puzzle', 'Find the mines.'], 'lights-out': ['Puzzle', 'Turn every light off'],
  tank2: ['Arcade', 'Artillery with destructible terrain.'],
  'gun-mayhem': ['Arcade', 'Knock rivals off the platforms'], 'shadow-net': ['Strategy', 'Explore a fictional network through its terminal'],
  'f-14': ['Online', 'Flight simulator · internet required'],
  klang: ['Online', 'Music player · internet required']
};

/* ── Loading a game document on demand ────────────────────────────────────── */

// The site root is `src/` both in development and on GitHub Pages, so a game
// document sits beside the hub at the same relative address in both.
const PAYLOAD_DIR = 'games/content/';

/** Offline games that are plain documents rather than games built into arcade.js. */
export const PAYLOAD_SLUGS = ORDER.map(([slug]) => slug)
  .filter(slug => !EXTERNS[slug] && !NEW_GAMES.includes(slug));

if (!PAYLOAD_SLUGS.length) throw new Error('No game documents found in src/games/content/.');

const payloads = new Map();

/**
 * The deploy workflow writes `version.json`: the commit, one stamp for the hub's
 * modules and a short hash per game document. A game is fetched from a URL that
 * changes only when its own document changes, so a returning visitor keeps every
 * game they already downloaded and refetches only the ones that moved. Pages
 * caches files for ten minutes; without the stamp a visitor can open yesterday's
 * game. Locally the file is missing, which simply means no stamp.
 */
let versionTag = null;
// Bound stalled network requests, including body downloads, so a retry can
// recover instead of reusing a permanently pending promise.
async function fetchGameResource(url, options, timeout, read) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try { return await read(await fetch(url, { ...options, signal: controller.signal })); }
  finally { clearTimeout(timer); }
}
const NO_VERSION = Object.freeze({ commit: '', stamp: '', docs: {} });
function deployVersion() {
  if (!versionTag) {
    versionTag = fetchGameResource(new URL('version.json', document.baseURI), { cache: 'no-store' }, 5000,
      response => response.ok ? response.json() : null)
      .then(version => (version && typeof version === 'object' ? {
        commit: typeof version.commit === 'string' ? version.commit : '',
        stamp: typeof version.stamp === 'string' ? version.stamp : '',
        docs: version.docs && typeof version.docs === 'object' ? version.docs : {}
      } : NO_VERSION))
      // A deploy stamp from before the per-document hashes carried only a commit.
      .catch(() => NO_VERSION);
  }
  return versionTag;
}

// The stamp is only a cache-buster, but every game document used to wait for its
// own read of version.json before the download could start. Reading it once while
// the page boots takes that wait off the first game a player opens.
if (typeof document !== 'undefined') void deployVersion();

/**
 * Fetch a game document once and remember it for the rest of the visit. The
 * cache stores the promise, so opening two games at once still downloads each
 * document exactly once, and a failed download is forgotten so a retry works.
 */
export function loadGameDocument(slug) {
  // Callers may start this while something else is still being read; the cached
  // promise makes the second call free.

  if (!PAYLOAD_SLUGS.includes(slug) && !Object.hasOwn(ADMIN_PREVIEWS, slug)) {
    return Promise.reject(new Error(slug + ' has no game document.'));
  }
  // Bored Together always opens the same document the library opens, so a game
  // update reaches both. A per-mode copy is how players ended up on an old build.
  const payload = slug;
  if (!payloads.has(payload)) {
    payloads.set(payload, deployVersion()
      .then(version => {
        const url = new URL(PAYLOAD_DIR + payload + '.html', document.baseURI);
        const doc = version.docs[payload] || version.stamp || version.commit;
        if (doc) url.searchParams.set('v', doc);
        return fetchGameResource(url, {}, 120000, async response => {
          if (!response.ok) throw new Error(slug + ' returned HTTP ' + response.status);
          return response.text();
        });
      })
      .then(text => {
        if (!/<html[\s>]/i.test(text)) throw new Error(slug + ' is not a complete document.');
        return text;
      })
      .catch(error => { payloads.delete(payload); throw error; }));
  }
  return payloads.get(payload);
}

// Async rules are server-owned; the existing catalog slug stays the game identity.
export const TOGETHER_GAMES = Object.freeze({
  'multiverse-chess': Object.freeze({ name: 'Multiverse Chess', rulesVersion: 1, mode: 'turns', preview: 'multiverse-chess', blurb: 'Challenge a friend across time and timelines.' }),
  'dungeon-deal': Object.freeze({ name: 'Dungeon Deal', rulesVersion: 1, mode: 'turns', preview: 'dungeon-deal', blurb: 'Battle, bargain and betray a friend. Quick or Classic.' }),
  checkers: Object.freeze({ name: 'Checkers', rulesVersion: 1, mode: 'turns', preview: 'checkers', blurb: 'Required jumps, kings, and one turn at a time.' }),
  battleship: Object.freeze({ name: "Battleship", rulesVersion: 1, mode: "turns", preview: "battleship", blurb: "Deploy your fleet, then pick official, shoot-until-miss or salvo rules." }),
  chess: Object.freeze({ name: 'Chess', rulesVersion: 1, mode: 'turns', preview: 'chess', blurb: 'Chess, one move each. No clock.' }),
  scrabble: Object.freeze({ name: 'Scrabble', rulesVersion: 1, mode: 'turns', preview: 'scrabble', blurb: 'Scrabble, one word each. The bag is shared.' }),
  risk: Object.freeze({ name: 'Risk', rulesVersion: 1, mode: 'turns', preview: 'risk', blurb: 'Risk, one turn each. The board waits for you.' }),
  'shotgun-roulette': Object.freeze({ name: 'Shotgun Roulette', rulesVersion: 1, mode: 'turns', preview: 'shotgun-roulette', blurb: 'Shotgun Roulette, one turn each. The table waits for you.' }),
  '8ball': Object.freeze({ name: '8 Ball Pool', rulesVersion: 1, mode: 'turns', preview: '8ball', blurb: 'Eight ball, one shot each.' }),
  tank2: Object.freeze({ name: 'Tank 2', rulesVersion: 3, mode: 'turns', preview: 'tank2', blurb: 'Tank 2, one shot each. The ground breaks.' }),
  ashcrown: Object.freeze({ name: 'Civ Lite', rulesVersion: 1, mode: 'turns', preview: 'ashcrown', blurb: 'Civ Lite, one turn each. Your CPU keeps playing while you are gone.' })
});
