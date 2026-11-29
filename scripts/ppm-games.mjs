// How each scored game is played by `scripts/measure-ppm.mjs`.
//
// The table is plain data so the same playbook drives a local Chrome run and a
// Playwright session in the cloud browser. Every action is real input: keys,
// mouse, or a click on a selector the game already renders.
//
//   metric   the snapshot field the shared board ranks (src/hub/scores.js)
//   seconds  how long the measurement window lasts
//   start    actions run once before sampling
//   act      actions repeated on each beat of the window
//   native   the game is one of the arcade.js games, not a content document

export const PLAYBOOK = {
  '2048': { metric: 'score', seconds: 45, native: true, act: { type: 'keys', seq: ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'] } },
  'aim-lab': { metric: 'hits', seconds: 40, native: true, start: [{ clickText: 'start' }], act: { type: 'click', selector: '.target', fallback: { click: 'canvas' } } },
  'air-hockey': { metric: 'margin', seconds: 60, act: { type: 'mouse', selector: 'canvas', path: 'circle' } },
  asteroids: { metric: 'score', seconds: 45, start: [{ key: 'Space' }, { click: 'canvas' }], act: { type: 'keys', seq: ['ArrowLeft', 'ArrowRight', 'ArrowUp'], extras: [{ key: 'Space', every: 3 }] } },
  'ballistic-chickens': { metric: 'meters', seconds: 45, start: [{ key: 'Space' }, { click: 'canvas' }], act: { type: 'keys', seq: ['Space'], hold: 220, extras: [{ key: 'r', every: 20 }] } },
  'block-blast': { metric: 'score', seconds: 60, act: { type: 'drag', from: '.tray button, .piece, canvas', to: '.grid, canvas' } },
  breakout: { metric: 'score', seconds: 45, start: [{ key: 'Space' }, { click: 'canvas' }], act: { type: 'mouse', selector: 'canvas', path: 'sweep', extras: [{ key: 'Space', every: 6 }] } },
  'brick-run': { metric: 'score', seconds: 45, start: [{ clickText: 'start' }], act: { type: 'keys', seq: ['ArrowRight'], hold: 180, extras: [{ key: 'Space', every: 6 }] } },
  circuit: { metric: 'centiseconds', seconds: 45, start: [{ key: 'ArrowUp' }], act: { type: 'keys', seq: ['ArrowUp'], hold: 160, extras: [{ key: 'ArrowLeft', every: 8 }] } },
  clicker: { metric: 'clicks', seconds: 20, act: { type: 'click', selector: '#click, button' } },
  commanders: { metric: 'score', seconds: 45, start: [{ clickText: 'start|play' }], act: { type: 'keys', seq: ['w', 'a', 's', 'd'], extras: [{ key: 'Space', every: 2 }] } },
  'connect-four': { metric: 'wins', seconds: 120, act: { type: 'columnClick', selector: '.cell, canvas' } },
  deep: { metric: 'score', seconds: 45, start: [{ clickText: 'enter the deep' }], act: { type: 'keys', seq: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] } },
  frogger: { metric: 'score', seconds: 45, start: [{ click: 'canvas' }], act: { type: 'keys', seq: ['ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowUp'] } },
  'gun-mayhem': { metric: 'wins', seconds: 90, act: { type: 'keys', seq: ['d', 'd', 'a'], extras: [{ key: 'Space', every: 2 }] } },
  lava: { metric: 'points', seconds: 60, act: { type: 'keys', seq: ['a', 'd', 'a', 'w'], extras: [{ key: 'Space', every: 3 }] } },
  'lights-out': { metric: 'cleared', seconds: 60, act: { type: 'randomClick', selector: '.cell, .light, button[data-i]' } },
  memory: { metric: 'moves', seconds: 45, lower: true, act: { type: 'randomClick', selector: '.card, .tile, button[data-i]', count: 2, gap: 150 } },
  'pac-man': { metric: 'score', seconds: 45, start: [{ click: 'canvas' }], act: { type: 'keys', seq: ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'] } },
  pong: { metric: 'points', seconds: 60, act: { type: 'keys', seq: ['ArrowUp', 'ArrowDown'], hold: 140 } },
  qbert: { metric: 'score', seconds: 45, start: [{ click: 'canvas' }], act: { type: 'keys', seq: ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'] } },
  simon: { metric: 'rounds', seconds: 45, start: [{ clickText: 'start' }], act: { type: 'randomClick', selector: '.pad, .btn' } },
  snake: { metric: 'apples', seconds: 45, start: [{ key: 'ArrowRight' }], act: { type: 'keys', seq: ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'], extras: [{ clickText: 'again', every: 12 }] } },
  'space-invaders': { metric: 'score', seconds: 45, start: [{ key: 'Space' }], act: { type: 'keys', seq: ['Space', 'ArrowLeft', 'Space', 'ArrowRight'] } },
  squaretato: { metric: 'score', seconds: 60, start: [{ clickText: 'start|play' }], act: { type: 'keys', seq: ['w', 'a', 's', 'd'], extras: [{ key: 'Space', every: 4 }] } },
  sumo: { metric: 'wins', seconds: 60, act: { type: 'keys', seq: ['a', 'w', 'd', 'w'], hold: 120 } },
  tank: { metric: 'wins', seconds: 90, act: { type: 'keys', seq: ['ArrowUp', 'ArrowLeft'], extras: [{ key: 'Space', every: 2 }] } },
  tank2: { metric: 'won', seconds: 90, act: { type: 'keys', seq: ['ArrowLeft', 'ArrowUp'], extras: [{ key: 'Space', every: 3, hold: 200 }] } },
  tetris: { metric: 'score', seconds: 45, start: [{ clickText: 'start game' }], act: { type: 'keys', seq: ['ArrowDown', 'ArrowDown', 'ArrowLeft', 'ArrowDown'], extras: [{ key: 'ArrowUp', every: 6 }] } },
  'typing-test': { metric: 'wpm', seconds: 40, act: { type: 'typeVisible' } },
  'void-runner': { metric: 'score', seconds: 45, start: [{ key: 'Space' }, { click: 'canvas' }], act: { type: 'keys', seq: ['ArrowUp', 'ArrowRight', 'ArrowUp', 'ArrowLeft'] } },
  volletball: { metric: 'points', seconds: 60, act: { type: 'keys', seq: ['ArrowLeft', 'ArrowRight'], extras: [{ key: 'Space', every: 3 }] } },
  'shotgun-roulette': { metric: 'profit', seconds: 90, start: [{ clickText: 'shoot giratina' }], act: { type: 'click', selector: 'button' } }
};

// Games whose board is a clock or a one-off result rather than an accruing
// score. Points per minute is not the right question, so the report records how
// long the unit takes instead. `unit` is what one successful run is worth.
export const COMPLETION_GAMES = {
  circuit: 'three-lap race (centiseconds)',
  crossword: 'one daily grid (seconds)',
  'downhill-mayhem': 'one Classic/Mayhem descent (seconds)',
  mahjong: 'one 144-tile clear (seconds)',
  memory: 'one board (moves, lower is better)',
  minesweeper: 'one board (seconds)',
  minigolf: 'nine holes (strokes)',
  'photo-puzzle': 'one 4x4 solve (seconds)',
  quickdraw: 'one duel (milliseconds)',
  risk: 'one won world conquest (turns)',
  solitaire: 'one deal cleared (seconds)',
  sudoku: 'one board (seconds)',
  'typing-test': 'one 30-second run (wpm)',
  wordle: 'one solve (guesses)',
  wallbound: 'twenty stages (stars)'
};
