import { ORDER, EXTERNS } from './catalog.js';

// Editorial estimates, not telemetry. Controls describe gameplay, not menu buttons.
// Friends means sharing this device unless explicitly marked online.
const info = (minutes, pace, inputs, extra = {}) => ({ minutes, pace, inputs, ...extra });
export const DISCOVERY = {
  "grand-theft-auto": info('10–30 min', 'Action', ['Keyboard', 'Mouse', 'Touch']),
  "color-clues": info('5–10 min', 'Focused', ['Mouse', 'Touch'], { players: '1 vs 2 bots' }),
  "fable-devil": info('5–20 min', 'Focused', ['Keyboard', 'Touch']),
  "snowboarding": info('5–15 min', 'Focused', ['Keyboard', 'Touch'], { quick: true }),
  "flip-runner": info('5–15 min', 'Focused', ['Keyboard', 'Touch'], { quick: true }),
  "hoverboard": info('5–20 min', 'Relaxed', ['Keyboard', 'Touch']),
  "shapez": info('30+ min', 'Relaxed', ['Mouse', 'Keyboard']),
  "paper-minecraft": info('Open-ended', 'Focused', ['Keyboard', 'Mouse']),
  "cast-net": info('1–3 min', 'Competitive', ['Mouse', 'Touch', 'Keyboard'], { quick: true }),
  "story-shelf": info('1–3 min', 'Competitive', ['Mouse', 'Touch'], { quick: true }),
  "wordlinker": info('1–5 min', 'Focused', ['Keyboard', 'Touch'], { quick: true }),
  "boxhead-bash": info('3–10 min', 'Action', ['Mouse', 'Touch'], { quick: true }),
  "zoo-keeper": info('3–10 min', 'Action', ['Keyboard', 'Touch'], { quick: true }),
  "dino-runner": info('1–3 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "bo-kingdom": info('8–20 min', 'Focused', ['Mouse', 'Touch', 'Keyboard']),
  "bored-slots": info('1–3 min', 'Competitive', ['Mouse', 'Touch', 'Keyboard'], { quick: true }),
  "lumen-swarm": info('5–20 min', 'Action', ['Mouse', 'Keyboard'], { players: 'Solo or online with friends' }),
  "time-test": info('1–3 min', 'Competitive', ['Mouse', 'Touch', 'Keyboard'], { quick: true }),
  "checkers": info('5–20 min', 'Turn-based', ['Mouse', 'Touch'], { players: '1 vs CPU or 2 local' }),
  "dungeon-deal": info('10–45 min', 'Turn-based', ['Mouse', 'Touch'], { players: '1 vs CPU or 2–6 local' }),
  "vertex": info("3–10 min", "Relaxing", ["Mouse", "Touch"], { quick: true }),
  "pinboard-agency": info('5–10 min', 'Focused', ['Mouse', 'Touch']),
  "territory": info('5-15 min', 'Competitive', ['Mouse', 'Touch']),
  "candy-kart": info('2–3 min', 'Competitive', ['Keyboard', 'Touch'], { quick: true, players: '1 vs CPU' }),
  "multiverse-chess": info('1–3 min', 'Competitive', ['Mouse', 'Touch'], { quick: true }),
  "skatepark3d": info('2-20 min', 'Focused', ['Keyboard', 'Touch'], { quick: true }),
  "gameboy": info('Open-ended', 'Focused', ['Keyboard', 'Mouse', 'Touch']),
  "pulse-runner": info('1–5 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "water-sort": info('2–8 min', 'Relaxing', ['Mouse', 'Touch'], { quick: true }),
  "paper-io": info('1–4 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "puzzle-box": info('3–20 min', 'Focused', ['Keyboard', 'Mouse', 'Touch']),
  "mancala": info('5–12 min', 'Turn-based', ['Mouse', 'Touch'], { quick: true, players: '1 vs CPU or 2 local' }),
  "reversi": info('5–12 min', 'Turn-based', ['Mouse', 'Touch'], { quick: true, players: '1 vs CPU or 2 local' }),
  "iron-tide": info('10–30 min', 'Focused', ['Mouse', 'Keyboard']),
  "magma-storm": info('5–15 min', 'Competitive', ['Mouse', 'Keyboard']),
  "thornfjord": info("10–30 min", "Focused", ["Keyboard", "Mouse", "Touch"]),
  "duck-life": info("10–30 min", "Focused", ["Keyboard", "Mouse"]),
  "relic-song": info("2–30 min", "Focused", ["Keyboard"]),
  battleship: info("10–20 min", "Turn-based", ["Mouse", "Touch"], { players: "1 vs CPU or asynchronous online" }),
  squaretato: info('10–40 min', 'Focused', ['Keyboard', 'Mouse', 'Touch']),
  "ballistic-chickens": info('1–3 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "getaway-shootout": info('3–8 min', 'Competitive', ['Keyboard'], {quick:true, players:'2 local'}),
  "shotgun-roulette": info('5–10 min', 'Competitive', ['Mouse']),
  "crossword": info('5–20 min', 'Focused', ['Keyboard', 'Mouse', 'Touch']),
  "sudoku": info('3–12 min', 'Focused', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "photo-puzzle": info('2–8 min', 'Relaxing', ['Mouse', 'Touch'], { quick: true }),
  "poke-gacha": info('Open-ended', 'Relaxing', ['Mouse', 'Touch']),
  "poke-idle": info('Open-ended', 'Relaxing', ['Keyboard', 'Mouse', 'Touch']),
  "air-hockey": info('3–7 min', 'Competitive', ['Mouse', 'Touch'], { quick: true, players: '1 vs CPU or 2 local' }),
  "pokedoku": info('5–10 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "krillion": info('5–10 min', 'Focused', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "quickdraw": info("20 sec–2 min", "Competitive", ["Keyboard", "Mouse", "Touch"], { quick: true, players: "2 local" }),
  "clicker": info('Open-ended', 'Relaxing', ['Keyboard', 'Mouse', 'Touch']),
  'downhill-mayhem': info('5–10 min', 'Competitive', ['Keyboard', 'Touch'], { quick: true }),
  "corner": info('10–15 min', 'Focused', ['Mouse', 'Touch']),
  "ticket-to-ride": info('20–40 min', 'Turn-based', ['Mouse', 'Touch'], { players: '1 vs CPU' }),
  wallbound: info("3–10 min", "Focused", ["Mouse", "Touch"], { quick: true }),
  risk: info('20–45 min', 'Turn-based', ['Mouse', 'Touch'], { players: '1 vs CPU' }),
  "scrabble": info('15–30 min', 'Turn-based', ['Mouse', 'Touch'], { players: '1 or 2 local' }),
  "brick-run": info('1–3 min', 'Competitive', ['Keyboard'], { quick: true }),
  trackbound: info('5–15 min', 'Focused', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  "ashcrown": info('30–60 min', 'Turn-based', ['Keyboard', 'Mouse'], { players: '1 vs computer' }),
  "transit-chaos": info("2–8 min", "Focused", ["Mouse", "Touch"]),
  'typing-test': info('1–3 min', 'Focused', ['Keyboard'], { quick: true }),
  circuit: info('2–5 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true, players: '1 or 2 local' }),
  "fluid": info('Open-ended', 'Relaxing', ['Mouse', 'Touch']),
  'prism-duel': info('2–5 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true, players: '1 or 2 local' }),
  'rooftop-snipers': info('2–5 min', 'Competitive', ['Keyboard', 'Touch'], { quick: true, players: '2 local' }),
  'basket-random': info('2–5 min', 'Competitive', ['Keyboard', 'Touch'], { quick: true, players: '2 local' }),
  'block-blast': info('2–5 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  chess: info('5–15 min', 'Competitive', ['Mouse', 'Touch'], { players: '2 local' }),
  mahjong: info('10–25 min', 'Focused', ['Mouse', 'Touch']),
  'minigolf': info('5–10 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch']),
  deep: info('5–15 min', 'Turn-based', ['Keyboard', 'Mouse', 'Touch']),
  '2048': info('3–10 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  memory: info('2–5 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  'connect-four': info('2–5 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true, players: '2 local' }),
  'aim-lab': info('20 sec', 'Competitive', ['Mouse', 'Touch'], { quick: true }),
  '8ball': info('5–15 min', 'Competitive', ['Mouse', 'Touch'], { players: '2 local' }),
  sumo: info('1–3 min', 'Competitive', ['Keyboard'], { quick: true, players: '2 local' }),
  sand: info('Open-ended', 'Relaxing', ['Mouse', 'Touch']),
  poker: info('5–15 min', 'Competitive', ['Mouse', 'Touch']),
  wordle: info('2–5 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  lava: info('1–3 min', 'Competitive', ['Keyboard'], { quick: true, players: '2 local' }),
  volletball: info('3–5 min', 'Competitive', ['Keyboard'], { players: '1 or 2 local' }),
  solitaire: info('5–15 min', 'Relaxing', ['Mouse', 'Touch']),
  commanders: info('5–15 min', 'Competitive', ['Keyboard', 'Touch']),
  eco: info('Open-ended', 'Relaxing', ['Mouse', 'Touch']),
  'void-runner': info('1–5 min', 'Competitive', ['Mouse', 'Touch'], { quick: true }),
  qbert: info('2–5 min', 'Competitive', ['Keyboard', 'Touch'], { quick: true }),
  simon: info('1–3 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  frogger: info('1–5 min', 'Competitive', ['Keyboard'], { quick: true }),
  'pac-man': info('3–10 min', 'Competitive', ['Keyboard']),
  snake: info('1–5 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  tank: info('3–10 min', 'Competitive', ['Keyboard'], { players: '2 local' }),
  'space-invaders': info('3–10 min', 'Competitive', ['Keyboard', 'Touch']),
  pong: info('2–5 min', 'Competitive', ['Keyboard'], { quick: true, players: '2 local' }),
  asteroids: info('2–5 min', 'Competitive', ['Keyboard'], { quick: true }),
  breakout: info('3–10 min', 'Competitive', ['Keyboard', 'Mouse']),
  tetris: info('3–10 min', 'Competitive', ['Keyboard']),
  minesweeper: info('2–10 min', 'Focused', ['Mouse', 'Touch']),
  'lights-out': info('1–5 min', 'Relaxing', ['Keyboard', 'Mouse', 'Touch'], { quick: true }),
  tank2: info('3–8 min', 'Competitive', ['Keyboard'], { players: '2 local' }),
  'gun-mayhem': info('3–10 min', 'Competitive', ['Keyboard'], { players: '2 local' }),
  'shadow-net': info('15–30 min', 'Focused', ['Keyboard']),
  'f-14': info('5–20 min', 'Competitive', ['Keyboard', 'Mouse', 'Touch'], { players: 'Online multiplayer' }),
  klang: info('Open-ended', 'Listening', ['Mouse', 'Touch'])
};

export const COLLECTIONS = [
  { id: 'all', name: 'All games', note: 'The whole arcade, at your own pace.' },
  { id: 'quick', name: 'Quick Break', note: 'Short rounds or easy stopping points. A few minutes is enough.' },
  { id: 'friends', name: 'Play Against Friends', note: 'Pass a turn or share a keyboard. These games have local two-player modes.' },
  { id: 'relax', name: 'Relax & Unwind', note: 'Unhurried puzzles, cards, and worlds to tinker with.' }
];

// Matches the developer's red-hover games, including the Civ Lite collaboration.
// Offline snapshot for first paint and outages; the server is authoritative.
export let VETTEL_GAMES = Object.freeze(['ashcrown', 'pokedoku', 'poke-idle', 'poke-gacha', 'relic-song', 'shotgun-roulette', 'poke-center', 'magma-storm']);
export function applyGameCreators(rows) {
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row.game !== 'string' || typeof row.creator !== 'string')) return false;
  const next = [...new Set(rows.filter(row => row.creator === 'vettel').map(row => row.game))];
  const changed = next.length !== VETTEL_GAMES.length || next.some(game => !VETTEL_GAMES.includes(game));
  if (changed) VETTEL_GAMES = Object.freeze(next);
  return changed;
}

// The Pokémon games: the library's Pokémon filter and the Poké Center (#poke), in the order the page shows them.
export const POKEMON_GAMES = Object.freeze(['poke-idle', 'pokedoku', 'poke-gacha', 'shotgun-roulette', 'relic-song', 'magma-storm']);

export function inCollection(slug, collection) {
  if (collection === 'vettel') return VETTEL_GAMES.includes(slug);
  if (collection === 'pokemon') return POKEMON_GAMES.includes(slug);
  const game = DISCOVERY[slug];
  if (!game) return false;
  switch (collection) {
    case 'quick': return game.quick === true;
    case 'friends': return game.players === '2 local';
    case 'relax': return game.pace === 'Relaxing';
    default: return true;
  }
}

// The locally captured WebP images ship beside this module, one per offline
// game and named after its slug. They are ordinary files the page requests when
// it builds a card, so the site needs no build step to carry them.
// A newly scaffolded game starts with an SVG placeholder and is listed here
// until a real capture replaces it. Klang uses a self-hosted illustrated SVG
// preview; F-14 needs an explicit entry because it is an off-site game.
export const PREVIEW_FALLBACKS = {"color-clues": '.svg', "fable-devil": '.svg', "snowboarding": '.svg', "flip-runner": '.svg', "hoverboard": '.svg',  'f-14': '.webp', klang: '.svg', 'grand-theft-auto': '.webp' };
const previewUrl = slug => new URL('./previews/' + slug + (PREVIEW_FALLBACKS[slug] || '.webp'), import.meta.url).href;
export const PREVIEWS = Object.fromEntries(
  ORDER.filter(([slug]) => !EXTERNS[slug] || PREVIEW_FALLBACKS[slug]).map(([slug]) => [slug, previewUrl(slug)]));
