// Per-game play policies for the points-per-minute bench.
//
// Each driver gets the game's own document and drives it with real keyboard and
// pointer events. `metric` is the snapshot field the shared board ranks; `secs`
// is how long one measurement may take; `stop` ends the window early when the
// game's own run is over.
//
// Where a game publishes readable state (lights-out's cells, snake's board
// description, mahjong's tiles) the driver reads it and plays properly. Where the
// game only paints a canvas, the driver plays the way a person would: it moves,
// shoots, and reacts to what the game itself tells it.

const NATIVE_ARROWS = ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp'];

function rand(list) {
  return list[Math.floor(Math.random() * list.length)];
}

// Canvas games put their title card on the canvas itself, so the start is a
// click on the board.
async function startCanvas(h) {
  const c = h.canvas();
  if (c) {
    const box = c.getBoundingClientRect();
    h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
  }
  await h.sleep(600);
}

// Some menus are a chain of panels (pick a character, pick a weapon, go). Press
// whatever each panel calls its way forward until the panel closes.
async function pressThrough(h, pattern = /^(new run|select|choose|start wave 1|start|begin|play|continue|next wave|take upgrade|take item)$/i, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const button = h.byText(pattern, 'button, [role="button"], .card button, .card, a');
    if (!button) return false;
    h.clickNode(button);
    await h.sleep(450);
  }
  return true;
}

async function pressRepeated(h, key, times = 1, gap = 60) {
  for (let i = 0; i < times; i++) {
    h.tap(key);
    await h.sleep(gap);
  }
}

// Stops as soon as a canvas game reports a finished run so a short game is not
// measured as if it were idle for the whole window.
const finished = state => !!state && (state.finished === true || state.won === true || state.over === true);

export const DRIVERS = {
  clicker: {
    metric: 'clicks',
    secs: 20,
    play: async (v, h) => {
      const button = h.byText(/^click$/i) || h.byText(/click/i);
      if (button) h.clickNode(button);
      await h.sleep(28);
    }
  },
  // ---------------------------------------------------------------- arcade.js
  '2048': {
    metric: 'score',
    secs: 45,
    play: async (v, h) => {
      // Left and down keep the board open longest, with a sweep that keeps the
      // stack from locking into one corner.
      const move = ['ArrowLeft', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'][h.frame % 6];
      h.tap(move);
      await h.sleep(55);
    }
  },
  'aim-lab': {
    metric: 'hits',
    secs: 40,
    start: async (v, h) => {
      h.clickText(/start challenge/i);
      await h.sleep(400);
    },
    play: async (v, h) => {
      const targets = h.all('.target, .bullseye, [data-target]');
      if (targets.length) h.clickNode(targets[Math.floor(Math.random() * targets.length)]);
      else {
        const box = h.canvas()?.getBoundingClientRect();
        if (box) h.clickAt(box.left + Math.random() * box.width, box.top + Math.random() * box.height);
      }
      await h.sleep(45);
    }
  },
  memory: {
    metric: 'moves',
    secs: 120,
    unit: 'moves',
    stop: (state) => !!state && state.pairs >= 8,
    start: async (v, h) => {
      h.clickText(/shuffle/i);
      await h.sleep(300);
    },
    play: async (v, h) => {
      const cards = h.all('.card, .tile, button[data-i]');
      if (!cards.length) return;
      const shown = h.state || {};
      const pairKey = node => ((node.dataset && node.dataset.i) || cards.indexOf(node));
      const textOf = node => (node.textContent || '').trim();
      // Second card: close a pair we already know, else open an unknown card.
      const known = new Map();
      const cache = (v.__memory ||= {});
      for (const node of cards) {
        const label = textOf(node);
        if (label && label !== '?' && label !== '') cache[pairKey(node)] = label;
      }
      const groups = {};
      for (const [id, label] of Object.entries(cache)) (groups[label] ||= []).push(id);
      const ready = Object.values(groups).find(ids => ids.length >= 2 && ids.every(id => cards.some(c => pairKey(c) === id && c.dataset.seenOpen !== '1')));
      const pick = ready ? cards.find(c => pairKey(c) === ready[0]) : cards[Math.floor(Math.random() * cards.length)];
      h.clickNode(pick);
      await h.sleep(260);
      const second = ready ? cards.find(c => pairKey(c) === ready[1]) : cards[Math.floor(Math.random() * cards.length)];
      h.clickNode(second);
      await h.sleep(320);
    }
  },
  'connect-four': {
    metric: 'wins',
    secs: 150,
    start: async (v, h) => {
      const select = h.all('select')[0];
      if (select) {
        select.value = [...select.options].find(o => /cpu|computer|1 player/i.test(o.textContent))?.value || select.options[1]?.value;
        select.dispatchEvent(new v.win.Event('change', { bubbles: true }));
      }
      h.clickText(/new game/i);
      await h.sleep(400);
    },
    play: async (v, h) => {
      const columns = h.all('button, [role="button"]').filter(node => /↓/.test(node.textContent || ''));
      if (!columns.length) return;
      // Prefer the middle: it is the strongest opening and the least bad blunder.
      const order = [3, 2, 4, 1, 5, 0, 6];
      const open = columns.filter(node => !node.disabled);
      const pick = open.find((_, i) => i === order[h.frame % 7]) || rand(open);
      h.clickNode(pick);
      await h.sleep(700);
    }
  },

  // -------------------------------------------------------------- arcade canvas
  asteroids: {
    metric: 'score',
    secs: 45,
    start: async (v, h) => startCanvas(h),
    play: async (v, h) => {
      const beat = h.frame % 12;
      if (beat < 4) await h.hold('ArrowLeft', 120);
      else if (beat < 8) await h.hold('ArrowRight', 120);
      else await h.hold('ArrowUp', 130);
      h.tap('Space');
      await h.sleep(45);
    }
  },
  'space-invaders': {
    metric: 'score',
    secs: 45,
    start: async (v, h) => startCanvas(h),
    play: async (v, h) => {
      const beat = h.frame % 16;
      if (beat < 4) await h.hold('ArrowLeft', 90);
      else if (beat < 8) await h.hold('ArrowRight', 90);
      h.tap('Space');
      await h.sleep(50);
    }
  },
  'pac-man': {
    metric: 'score',
    secs: 45,
    start: async (v, h) => {
      h.tap('Enter');
      await h.sleep(500);
    },
    play: async (v, h) => {
      // Hold a corridor for a beat, then turn: four long presses per lap of the
      // maze beats a jitter that never leaves the start.
      const dirs = ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'];
      await h.hold(dirs[Math.floor(h.frame / 6) % 4], 260);
      await h.sleep(60);
    }
  },
  frogger: {
    metric: 'score',
    secs: 50,
    play: async (v, h) => {
      const beat = h.frame % 10;
      if (beat < 6) await h.hold('ArrowUp', 80);
      else if (beat === 6) await h.hold('ArrowLeft', 80);
      else await h.hold('ArrowRight', 80);
      await h.sleep(60);
    }
  },
  qbert: {
    metric: 'score',
    secs: 40,
    start: async (v, h) => {
      h.tap('ArrowUp');
      await h.sleep(900);
    },
    play: async (v, h) => {
      const hop = ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'ArrowUp'][h.frame % 6];
      h.tap(hop);
      await h.sleep(260);
    }
  },
  breakout: {
    metric: 'score',
    secs: 45,
    start: async (v, h) => {
      // The title card lives on the canvas: a click dismisses it, a second one
      // serves the ball.
      h.clickText(/start game/i);
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height * 0.9);
      await h.sleep(500);
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height * 0.9);
      h.tap('Space');
      await h.sleep(400);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) {
        const t = Date.now() / 500;
        h.moveTo(box.left + box.width * (0.5 + 0.42 * Math.sin(t)), box.top + box.height * 0.9);
      }
      if (h.frame % 10 === 0) h.tap('Space');
      await h.sleep(35);
    }
  },
  'brick-run': {
    metric: 'score',
    secs: 50,
    start: async (v, h) => {
      h.clickText(/^start$/i);
      await h.sleep(400);
    },
    play: async (v, h) => {
      await h.hold('ArrowRight', 220);
      if (h.frame % 5 === 0) await h.hold('Space', 70);
      await h.sleep(40);
    }
  },
  tetris: {
    metric: 'score',
    secs: 60,
    start: async (v, h) => {
      h.clickText(/start game/i);
      await h.sleep(500);
    },
    play: async (v, h) => {
      // Fall fast, then shuffle sideways: a low stack clears far more lines than
      // a tidy column.
      if (h.frame % 3 === 0) h.tap('ArrowDown');
      else h.tap(rand(['ArrowLeft', 'ArrowRight', 'ArrowDown']));
      if (h.frame % 9 === 0) h.tap('ArrowUp');
      if (h.frame % 22 === 0) h.tap('Space');
      await h.sleep(55);
    }
  },
  'void-runner': {
    metric: 'score',
    secs: 45,
    start: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
      await h.sleep(400);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) {
        const t = Date.now() / 900;
        h.moveTo(box.left + box.width * (0.5 + 0.35 * Math.sin(t)), box.top + box.height * (0.55 + 0.25 * Math.cos(t * 1.3)));
      }
      if (h.frame % 7 === 0) h.tap('Space');
      await h.sleep(45);
    }
  },
  'ballistic-chickens': {
    metric: 'meters',
    secs: 60,
    unit: 'metres',
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      // A launch is a held jump; the run ends when the chicken lands.
      if (h.frame % 10 === 0) await h.hold('Space', 260);
      await h.sleep(120);
      if (h.frame % 30 === 0) h.tap('r');
    }
  },
  'squaretato': {
    metric: 'score',
    secs: 120,
    unit: 'points',
    stop: (state) => !!state && (state.finished === true || state.won === true),
    start: async (v, h) => {
      // Menu → character → weapon → wave 1.
      await pressThrough(h, /^(new run|select|choose|start wave 1)$/i);
      await h.sleep(600);
    },
    play: async (v, h) => {
      if (h.snap()?.playing === false && h.frame % 4 === 0) {
        await pressThrough(h, /^(select|take upgrade|take item|next wave|start wave|continue)$/i, 2);
      }
      const dir = ['d', 'w', 'a', 's'][h.frame % 4];
      await h.hold(dir, 220);
      await h.sleep(60);
    }
  },

  // ------------------------------------------------------------------ shooting
  asteroids2: null,
  commanders: {
    metric: 'score',
    secs: 50,
    start: async (v, h) => startCanvas(h),
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.moveTo(box.left + box.width / 2, box.top + box.height / 2);
      await h.hold(rand(['w', 'a', 's', 'd']), 200);
      if (h.frame % 3 === 0) {
        const spot = h.canvasPoint(0.5 + 0.3 * Math.sin(h.frame / 4), 0.5);
        h.clickAt(spot.x, spot.y);
      }
      await h.sleep(45);
    }
  },
  'gun-mayhem': {
    metric: 'wins',
    secs: 90,
    start: async (v, h) => {
      h.clickText(/1 player/i);
      await h.sleep(600);
    },
    play: async (v, h) => {
      await h.hold(h.frame % 4 < 2 ? 'a' : 'd', 180);
      if (h.frame % 2 === 0) h.tap('Space');
      if (h.frame % 6 === 0) await h.hold('w', 120);
      await h.sleep(50);
    }
  },
  'air-hockey': {
    metric: 'margin',
    secs: 120,
    start: async (v, h) => {
      // Computer asks for a difficulty before it will drop the puck.
      h.clickText(/play the computer/i);
      await h.sleep(400);
      h.clickText(/easy|normal|medium|hard/i);
      await h.sleep(600);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      // Sit in the middle of the half and sweep: the mallet is the only thing
      // that hits the puck, so covering the goal mouth is the whole game.
      const t = Date.now() / 420;
      h.moveTo(box.left + box.width * (0.5 + 0.3 * Math.sin(t)), box.top + box.height * (0.72 + 0.12 * Math.cos(t)));
      await h.sleep(35);
    }
  },
  pong: {
    metric: 'points',
    secs: 120,
    start: async (v, h) => {
      h.clickText(/1 player/i);
      await h.sleep(600);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.moveTo(box.left + box.width / 2, box.top + box.height * (0.5 + 0.34 * Math.sin(Date.now() / 500)));
      await h.sleep(35);
    }
  },
  'volletball': {
    metric: 'points',
    secs: 120,
    // The match already starts against the CPU; its "1 player" button is the
    // toggle back to two players, so the driver leaves it alone.
    start: async (v, h) => {
      await h.sleep(400);
    },
    play: async (v, h) => {
      await h.hold(h.frame % 4 < 2 ? 'a' : 'd', 160);
      if (h.frame % 3 === 0) await h.hold('w', 90);
      await h.sleep(45);
    }
  },
  lava: {
    metric: 'points',
    secs: 120,
    // Already CPU: its "vs CPU" button turns the CPU off.
    play: async (v, h) => {
      await h.hold(['a', 'd', 'w', 's'][h.frame % 4], 170);
      if (h.frame % 2 === 0) h.tap('Space');
      await h.sleep(45);
    }
  },
  sumo: {
    metric: 'wins',
    secs: 120,
    start: async (v, h) => {
      h.clickText(/1 player/i);
      await h.sleep(500);
    },
    play: async (v, h) => {
      await h.hold(h.frame % 8 < 4 ? 'a' : 'd', 150);
      if (h.frame % 5 === 0) await h.hold('w', 110);
      if (h.frame % 3 === 0) h.tap('c');
      await h.sleep(45);
    }
  },
  tank: {
    metric: 'wins',
    secs: 150,
    start: async (v, h) => {
      h.clickText(/one player/i);
      await h.sleep(500);
    },
    play: async (v, h) => {
      await h.hold(h.frame % 6 < 3 ? 'w' : 's', 170);
      if (h.frame % 3 === 0) h.tap('c');
      if (h.frame % 9 === 0) await h.hold('a', 130);
      await h.sleep(45);
    }
  },
  tank2: {
    metric: 'won',
    secs: 150,
    start: async (v, h) => {
      h.clickText(/^solo$/i);
      await h.sleep(500);
    },
    play: async (v, h) => {
      // Angle and power are the whole game: sweep the aim and take the shot.
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.moveTo(box.left + box.width * (0.5 + 0.35 * Math.sin(h.frame / 6)), box.top + box.height * 0.7);
      if (h.frame % 12 === 0) await h.hold('Space', 400);
      await h.sleep(80);
    }
  },

  // ------------------------------------------------------------------- puzzles
  'block-blast': {
    metric: 'score',
    secs: 60,
    play: async (v, h) => {
      const pieces = h.all('[class*="piece"], .tray button, .tray > *');
      const grid = h.all('[class*="grid"], .board, .cells')[0];
      if (!pieces.length || !grid) return;
      const piece = pieces[Math.floor(Math.random() * pieces.length)];
      h.clickNode(piece);
      await h.sleep(150);
      const box = grid.getBoundingClientRect();
      h.clickAt(box.left + box.width * (0.2 + 0.6 * Math.random()), box.top + box.height * (0.2 + 0.6 * Math.random()));
      await h.sleep(220);
    }
  },
  'lights-out': {
    metric: 'cleared',
    secs: 90,
    play: async (v, h) => {
      const cells = h.all('.cell, .light, .square, [data-i]');
      if (!cells.length) return;
      const lit = node => /on|lit|active|true/.test(node.className + ' ' + node.getAttribute('aria-pressed'));
      const state = v.__lights ||= { plan: [], index: 0, size: 0 };
      if (!state.plan.length) {
        state.size = Math.round(Math.sqrt(cells.length));
        state.plan = state.size * state.size === cells.length ? solveLights(cells, lit, state.size) : [];
        state.index = 0;
      }
      if (state.plan.length) {
        const target = state.plan.shift();
        h.clickNode(cells[target]);
        await h.sleep(160);
      } else {
        h.clickNode(cells[Math.floor(Math.random() * cells.length)]);
        await h.sleep(160);
        if (h.snap()?.cleared > 0) v.__lights = null;
      }
      if (h.snap()?.cleared !== undefined && h.frame % 20 === 19) v.__lights = null;
    }
  },
  simon: {
    metric: 'rounds',
    secs: 120,
    start: async (v, h) => {
      h.clickText(/start|retry/i);
      await h.sleep(700);
    },
    play: async (v, h) => {
      const pads = h.all('.quad, .pad, [data-i]');
      if (!pads.length) return;
      const on = node => /on|lit|active|lit|show|flash/.test(node.className);
      // Watch for the next flash, remembering the order they light in.
      const seen = v.__simon ||= { seq: [], watching: true, at: 0 };
      if (seen.watching) {
        const started = Date.now();
        seen.seq = [];
        while (Date.now() - started < 2200) {
          pads.forEach((pad, i) => {
            if (on(pad) && seen.seq[seen.seq.length - 1] !== i) seen.seq.push(i);
          });
          await h.sleep(30);
        }
        seen.watching = false;
        seen.at = 0;
        return;
      }
      const next = seen.seq[seen.at];
      if (next !== undefined) {
        h.clickNode(pads[next]);
        seen.at++;
        await h.sleep(260);
        if (seen.at >= seen.seq.length) Object.assign(seen, { watching: true, at: 0 });
      } else {
        Object.assign(seen, { watching: true, at: 0 });
      }
    }
  },
  mahjong: {
    metric: 'pairs',
    secs: 120,
    play: async (v, h) => {
      // Only free tiles are playable, and a tile matches by its kind, not by how
      // it is drawn.
      const free = h.all('[data-free="true"]');
      const tiles = free.length ? free : h.all('.tile');
      if (tiles.length < 2) return;
      const groups = {};
      for (const tile of tiles) (groups[tile.dataset.kind] ||= []).push(tile);
      const pair = Object.values(groups).find(list => list.length >= 2);
      if (!pair) return;
      h.clickNode(pair[0]);
      await h.sleep(140);
      h.clickNode(pair[1]);
      await h.sleep(260);
    }
  },
  minesweeper: {
    metric: 'seconds',
    secs: 150,
    unit: 'seconds',
    stop: (state) => !!state && state.won === true,
    start: async (v, h) => {
      h.clickText(/^new$/i);
      await h.sleep(300);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      if (h.frame % 12 === 0) h.clickText(/hint/i);
      h.clickAt(box.left + box.width * (0.1 + 0.8 * Math.random()), box.top + box.height * (0.15 + 0.7 * Math.random()));
      await h.sleep(240);
    }
  },
  'photo-puzzle': {
    metric: 'seconds',
    secs: 180,
    unit: 'seconds',
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      const col = Math.floor(Math.random() * 4), row = Math.floor(Math.random() * 4);
      h.clickAt(box.left + box.width * ((col + 0.5) / 4), box.top + box.height * ((row + 0.5) / 4));
      await h.sleep(140);
    }
  },
  sudoku: {
    metric: 'seconds',
    secs: 240,
    unit: 'seconds',
    stop: (state) => !!state && state.won === true,
    start: async (v, h) => {
      h.clickText(/^easy$/i);
      await h.sleep(200);
      h.clickText(/^start$/i);
      await h.sleep(500);
    },
    play: async (v, h) => {
      // Fill the empty cells with a latin-square guess per row: any wrong digit is
      // rejected, so this is a real (if slow) attempt at the grid.
      const inputs = h.all('input, [data-r][data-c], .cell');
      if (!inputs.length) return;
      const target = inputs[h.frame % inputs.length];
      const digit = String(((Math.floor(target.dataset?.r || h.frame) + Math.floor(target.dataset?.c || 0)) % 9) + 1);
      h.clickNode(target);
      h.tap(digit);
      await h.sleep(90);
    }
  },
  wordle: {
    metric: 'guesses',
    secs: 180,
    unit: 'guesses',
    stop: (state) => !!state && state.solved === true,
    play: async (v, h) => {
      const words = ['crane', 'slate', 'pious', 'doily', 'fudge', 'minty', 'whelp', 'bravo', 'jumpy', 'zesty'];
      const word = words[(v.__wordle ||= 0)] || 'crane';
      for (const ch of word) {
        h.tap(ch);
        await h.sleep(45);
      }
      h.tap('Enter');
      v.__wordle = (v.__wordle || 0) + 1;
      await h.sleep(900);
    }
  },
  quickdraw: {
    metric: 'milliseconds',
    secs: 90,
    unit: 'ms',
    start: async (v, h) => {
      h.clickText(/^solo$/i);
      await h.sleep(300);
      h.clickText(/start duel/i);
      await h.sleep(400);
    },
    play: async (v, h) => {
      const arena = v.doc.querySelector('.arena');
      const state = arena ? arena.dataset.state : '';
      const screen = h.text();
      if (state === 'draw' || /\bDRAW\b/.test(screen)) {
        h.tap('Space');
        h.tap('a');
        await h.sleep(600);
        h.clickText(/start duel|again/i);
      }
      await h.sleep(40);
    }
  },

  // ------------------------------------------------------------------- tables
  chess: {
    metric: 'wins',
    secs: 180,
    start: async (v, h) => {
      const select = h.all('select')[0];
      if (select) {
        const option = [...select.options].find(o => /1 player|computer|cpu/i.test(o.textContent)) || select.options[1];
        if (option) {
          select.value = option.value;
          select.dispatchEvent(new v.win.Event('change', { bubbles: true }));
        }
      }
      h.clickText(/new game/i);
      await h.sleep(600);
    },
    play: async (v, h) => {
      const squares = h.all('[data-square], .square, .sq, button');
      if (squares.length < 8) return;
      const from = squares[Math.floor(Math.random() * squares.length)];
      h.clickNode(from);
      await h.sleep(160);
      const to = squares[Math.floor(Math.random() * squares.length)];
      h.clickNode(to);
      await h.sleep(420);
    }
  },
  'connect-four2': null,
  solitaire: {
    metric: 'seconds',
    secs: 180,
    unit: 'seconds',
    stop: (state) => !!state && state.won === true,
    play: async (v, h) => {
      const cards = h.all('.card').filter(node => !/down/.test(node.className));
      const deck = h.all('.card.down, .deck, .stock');
      if (deck.length && h.frame % 3 === 0) h.clickNode(deck[0]);
      else if (cards.length) h.clickNode(rand(cards));
      await h.sleep(150);
    }
  },
  poker: {
    metric: 'profit',
    secs: 240,
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      const call = v.doc.querySelector('#ctrl-call');
      const next = v.doc.querySelector('#btn-newhand');
      if (call && call.offsetParent !== null && !call.disabled) h.clickNode(call);
      else if (next) h.clickNode(next);
      await h.sleep(700);
    }
  },
  'shotgun-roulette': {
    metric: 'profit',
    secs: 180,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/test game/i, '#test-start, button, [role="button"]');
      await h.sleep(900);
    },
    play: async (v, h) => {
      // Point the gun at the opponent and pull; the game deals the shells.
      const target = h.byText(/^(shoot (him|giratina|opponent)|opponent|them|self|me|pull)/i);
      const gun = v.doc.querySelector('#gun') || h.all('.gun')[0];
      if (target) h.clickNode(target);
      else if (gun) h.clickNode(gun);
      await h.sleep(1000);
    }
  },
  'shadow-net': {
    metric: 'score',
    secs: 180,
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      const input = h.all('input')[0];
      if (!input) return;
      input.focus();
      const screen = h.text().toLowerCase();
      const command = /mission|contract|accept/.test(screen) ? 'accept'
        : /scan|recon/.test(screen) ? 'scan'
        : /connect|relay/.test(screen) ? 'connect'
        : /hack/.test(screen) ? 'hack'
        : /done|exit|upload/.test(screen) ? 'upload'
        : 'help';
      await h.typeText(command);
      h.tap('Enter');
      await h.sleep(1200);
    }
  },
  trackbound: {
    metric: 'points',
    secs: 180,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      // Campaign, first track, then the drive button the panel offers.
      const track = h.byText(/^01/) || h.all('button')[0];
      if (track) h.clickNode(track);
      await h.sleep(700);
      await pressThrough(h, /^(drive|start|race|go)$/i, 2);
      await h.sleep(900);
    },
    play: async (v, h) => {
      await h.hold('ArrowUp', 260);
      if (h.frame % 6 === 0) await h.hold(rand(['ArrowLeft', 'ArrowRight']), 200);
      await h.sleep(40);
    }
  },
  scrabble: {
    metric: 'points',
    secs: 240,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      const select = h.all('select')[0];
      if (select) {
        const option = [...select.options].find(o => /1 player|computer|cpu/i.test(o.textContent)) || select.options[1];
        if (option) {
          select.value = option.value;
          select.dispatchEvent(new v.win.Event('change', { bubbles: true }));
        }
      }
      await h.sleep(400);
    },
    play: async (v, h) => {
      const rack = h.all('.rack button, .rack .tile, .hand button');
      const cells = h.all('.cell');
      if (!rack.length || !cells.length) return;
      h.clickNode(rand(rack));
      await h.sleep(90);
      const cell = cells.find(node => !/down|filled|placed/.test(node.className)) || cells[Math.floor(cells.length / 2)];
      h.clickNode(cell);
      await h.sleep(120);
      if (h.frame % 4 === 3) h.clickText(/play word|play/i);
      await h.sleep(500);
    }
  },
  'ticket-to-ride': {
    metric: 'points',
    secs: 240,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/start game/i);
      await h.sleep(800);
    },
    play: async (v, h) => {
      const deck = h.byText(/deck/i) || h.all('.card')[0];
      if (deck) h.clickNode(deck);
      else {
        const route = h.all('[class*="route"], .city, .edge')[Math.floor(Math.random() * 6)];
        if (route) h.clickNode(route);
      }
      await h.sleep(700);
    }
  },
  'risk': {
    metric: 'turns',
    secs: 240,
    unit: 'turns',
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/start conquest/i);
      await h.sleep(900);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width * Math.random(), box.top + box.height * Math.random());
      const advance = h.byText(/end turn|next|attack|confirm|ok|auto/i);
      if (advance) h.clickNode(advance);
      await h.sleep(600);
    }
  },
  'crossword': {
    metric: 'seconds',
    secs: 240,
    unit: 'seconds',
    stop: (state) => !!state && state.solved === true,
    play: async (v, h) => {
      const input = h.all('input')[0];
      if (!input) return;
      input.focus();
      // Fill each cell with a letter and check: wrong letters are rejected, so
      // this is real (if hopeless) crossword solving.
      await h.typeText(rand(['e', 't', 'a', 'o', 'i', 'n', 's', 'r']), 40);
      await h.sleep(400);
      if (h.frame % 6 === 5) h.clickText(/check/i);
    }
  },
  ashcrown: {
    metric: 'renown',
    secs: 240,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      // The front menu offers Continue or New game; either way the campaign
      // starts from the setup panel's own start button.
      const cont = v.doc.querySelector('#btn-continue') || v.doc.querySelector('#btn-new');
      if (cont) h.clickNode(cont);
      await h.sleep(700);
      await pressThrough(h, /^(start|begin|play|continue|confirm|go)$/i, 3);
      await h.sleep(800);
    },
    play: async (v, h) => {
      const end = v.doc.querySelector('#btn-end');
      if (end && !end.disabled) h.clickNode(end);
      else await pressThrough(h, /^(confirm|ok|continue|next|close|done)$/i, 1);
      await h.sleep(700);
    }
  },
  corner: {
    metric: 'cash',
    secs: 240,
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      // Open the shop, close it, take the day's report, repeat — the loop the
      // game is built around.
      for (const id of ['#begin', '#openButton', '#nextButton']) {
        const button = v.doc.querySelector(id);
        if (button && button.offsetParent !== null && !button.disabled) {
          h.clickNode(button);
          await h.sleep(900);
          return;
        }
      }
      const any = h.byText(/open day|open shop|close shop|next day|next morning|continue/i);
      if (any) h.clickNode(any);
      await h.sleep(800);
    }
  },
  'transit-chaos': {
    metric: 'delivered',
    secs: 180,
    start: async (v, h) => {
      h.clickText(/start city/i);
      await h.sleep(700);
    },
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      const a = { x: box.left + box.width * (0.15 + 0.7 * Math.random()), y: box.top + box.height * (0.15 + 0.7 * Math.random()) };
      const b = { x: box.left + box.width * (0.15 + 0.7 * Math.random()), y: box.top + box.height * (0.15 + 0.7 * Math.random()) };
      h.drag(a, b, 10);
      await h.sleep(900);
    }
  },
  'signal-tower': {
    metric: 'waves',
    secs: 150,
    play: async (v, h) => {
      const tower = h.byText(/^(pulse|arc|mortar|frost)/i);
      if (h.frame % 6 === 0 && tower) {
        h.clickNode(tower);
        const box = h.canvas()?.getBoundingClientRect();
        if (box) h.clickAt(box.left + box.width * (0.2 + 0.6 * Math.random()), box.top + box.height * (0.2 + 0.6 * Math.random()));
        await h.sleep(200);
      }
      const send = h.byText(/send wave/i);
      if (send && h.frame % 14 === 0) h.clickNode(send);
      await h.sleep(400);
    }
  },
  'deep': {
    metric: 'score',
    secs: 150,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/enter the deep/i);
      await h.sleep(700);
    },
    play: async (v, h) => {
      const move = h.byText(/^(▲|▶|◀|▼|wait)$/);
      if (move) h.clickNode(move);
      else {
        const attack = h.byText(/attack|strike|fight/i);
        if (attack) h.clickNode(attack);
      }
      await h.sleep(320);
    }
  },
  'downhill-mayhem': {
    metric: 'seconds',
    secs: 180,
    unit: 'seconds',
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/start race/i);
      await h.sleep(1200);
    },
    play: async (v, h) => {
      await h.hold('ArrowUp', 240);
      if (h.frame % 7 === 0) await h.hold(rand(['ArrowLeft', 'ArrowRight']), 180);
      if (h.frame % 11 === 0) h.tap('Shift');
      await h.sleep(45);
    }
  },
  circuit: {
    metric: 'centiseconds',
    secs: 180,
    unit: 'cs',
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      await h.hold('ArrowUp', 260);
      if (h.frame % 5 === 0) await h.hold(rand(['ArrowLeft', 'ArrowRight']), 120);
      await h.sleep(40);
    }
  },
  'minigolf': {
    metric: 'strokes',
    secs: 180,
    unit: 'strokes',
    stop: (state) => !!state && (state.finished === true || state.holes >= 9),
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      const from = { x: box.left + box.width * 0.5, y: box.top + box.height * 0.7 };
      const to = { x: from.x + (Math.random() - 0.5) * box.width * 0.5, y: from.y - box.height * 0.35 };
      h.drag(from, to, 6);
      await h.sleep(1600);
    }
  },
  wallbound: {
    metric: 'medals',
    secs: 180,
    unit: 'stars',
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (!box) return;
      const from = { x: box.left + box.width * 0.25, y: box.top + box.height * 0.6 };
      h.drag(from, { x: from.x - 70, y: from.y + 40 }, 8);
      await h.sleep(2200);
      const next = h.byText(/next|again|retry/i);
      if (next) h.clickNode(next);
    }
  },
  'poke-gacha': {
    metric: 'score',
    secs: 120,
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
      const open = h.byText(/open|hatch|pull|egg|gacha/i);
      if (open) h.clickNode(open);
      await h.sleep(900);
    }
  },
  // Two boards are fed by another game's page: the weekly challenge lives inside
  // Poké Gacha, and the Battle Tower inside Poké Idle.
  'poke-gacha-weekly': {
    metric: 'weeklyRisk',
    page: 'poke-gacha',
    secs: 120,
    play: async (v, h) => {
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
      const weekly = h.byText(/weekly|challenge/i);
      if (weekly) h.clickNode(weekly);
      await h.sleep(900);
    }
  },
  'poke-idle-tower': {
    metric: 'tower',
    page: 'poke-idle',
    secs: 120,
    start: async (v, h) => {
      h.clickText(/new game/i);
      await h.sleep(700);
      const partner = h.byText(/charmander|bulbasaur|squirtle|eevee|pikachu/i);
      if (partner) h.clickNode(partner);
      await h.sleep(800);
    },
    play: async (v, h) => {
      const tower = h.byText(/tower/i);
      if (tower) h.clickNode(tower);
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
      await h.sleep(600);
    }
  },
  'poke-idle': {
    metric: 'score',
    secs: 120,
    start: async (v, h) => {
      h.clickText(/new game/i);
      await h.sleep(700);
      // Three partners are offered; take the first one.
      const partner = h.byText(/charmander|bulbasaur|squirtle|eevee|pikachu/i) || h.byText(/choose|start/i);
      if (partner) h.clickNode(partner);
      await h.sleep(900);
    },
    play: async (v, h) => {
      // The battle runs itself; tapping the field helps it along.
      const box = h.canvas()?.getBoundingClientRect();
      if (box) h.clickAt(box.left + box.width / 2, box.top + box.height / 2);
      else {
        const field = h.byText(/tap|battle|fight/i);
        if (field) h.clickNode(field);
      }
      await h.sleep(400);
    }
  },
  pokedoku: {
    metric: 'points',
    secs: 180,
    unit: 'points',
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/^play$/i);
      await h.sleep(800);
    },
    play: async (v, h) => {
      const cell = h.all('[class*="cell"], input')[h.frame % 9];
      if (cell) h.clickNode(cell);
      const option = h.all('[class*="option"], [class*="pick"], li')[0];
      if (option) h.clickNode(option);
      await h.sleep(500);
    }
  },
  'relic-song': {
    metric: 'total',
    secs: 180,
    stop: (state) => !!state && state.finished === true,
    start: async (v, h) => {
      h.clickText(/with sound|muted/i);
      await h.sleep(200);
      // Pick the first unlocked song rather than the tutorial card.
      const song = v.doc.querySelector('button.on') || h.byText(/^EZ 1$/i) || h.byText(/lesson/i);
      if (song) h.clickNode(song);
      await h.sleep(1600);
    },
    play: async (v, h) => {
      // Four-lane note chart: hit every lane in turn so the notes that line up
      // with a lane are struck.
      const keys = ['ArrowLeft', 'ArrowDown', 'ArrowUp', 'ArrowRight'];
      h.tap(keys[h.frame % 4]);
      await h.sleep(70);
    }
  },
  'typing-test': {
    metric: 'wpm',
    secs: 60,
    unit: 'wpm',
    stop: (state) => !!state && state.finished === true,
    play: async (v, h) => {
      const input = h.all('input, textarea')[0];
      if (!input) return;
      input.focus();
      const screen = h.text();
      // The words are on the page, in order; type the first unfinished one.
      const words = screen.replace(/^.*?·\s*/, '').replace(/Click or tap here.*$/, '').trim().split(/\s+/).filter(word => /^[a-z',.?!-]+$/i.test(word));
      const word = words[0] || 'the';
      await h.typeText(word + ' ', 12);
    }
  },
  snake: {
    metric: 'apples',
    secs: 90,
    play: async (v, h) => {
      // The game describes its own board in a live region, so the driver can read
      // the head and the apple and walk there like a player would.
      const screen = h.text();
      const head = screen.match(/head row (\d+) column (\d+)/i);
      const apple = screen.match(/Apple row (\d+) column (\d+)/i);
      const last = v.__snakeDir || null;
      if (!head || !apple) {
        h.tap(last && last !== 'ArrowLeft' ? 'ArrowRight' : 'ArrowDown');
        await h.sleep(140);
        return;
      }
      const [hr, hc] = [+head[1], +head[2]];
      const [ar, ac] = [+apple[1], +apple[2]];
      const dr = ar - hr, dc = ac - hc;
      const wants = [];
      if (Math.abs(dr) >= Math.abs(dc)) {
        if (dr) wants.push(dr > 0 ? 'ArrowDown' : 'ArrowUp');
        if (dc) wants.push(dc > 0 ? 'ArrowRight' : 'ArrowLeft');
      } else {
        if (dc) wants.push(dc > 0 ? 'ArrowRight' : 'ArrowLeft');
        if (dr) wants.push(dr > 0 ? 'ArrowDown' : 'ArrowUp');
      }
      const opposite = { ArrowUp: 'ArrowDown', ArrowDown: 'ArrowUp', ArrowLeft: 'ArrowRight', ArrowRight: 'ArrowLeft' };
      const key = wants.find(candidate => candidate !== opposite[last]) || wants[0] || 'ArrowRight';
      h.tap(key);
      v.__snakeDir = key;
      await h.sleep(140);
    }
  },
  'air-hockey2': null
};

// Turn out every light: the classic 5x5 "chase the lights" solves with a
// press-pattern derived from the lit cells themselves, so the board is read the
// way a player reads it and then pressed.
function solveLights(cells, lit, size) {
  const grid = [];
  for (let r = 0; r < size; r++) {
    grid.push([]);
    for (let c = 0; c < size; c++) grid[r].push(lit(cells[r * size + c]) ? 1 : 0);
  }
  const press = grid.map(row => row.slice().fill(0));
  // First row's presses are forced by the lit cells above nothing: try each
  // first-row pattern and keep the one that leaves the board dark.
  for (let mask = 0; mask < (1 << size); mask++) {
    const trial = grid.map(row => row.slice());
    const presses = grid.map(row => row.slice().fill(0));
    for (let c = 0; c < size; c++) {
      if (mask & (1 << c)) {
        presses[0][c] = 1;
        toggle(trial, 0, c, size);
      }
    }
    for (let r = 1; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (trial[r - 1][c]) {
          presses[r][c] = 1;
          toggle(trial, r, c, size);
        }
      }
    }
    if (trial[size - 1].every(value => value === 0)) {
      const plan = [];
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (presses[r][c]) plan.push(r * size + c);
      return plan;
    }
  }
  return press.flatMap((row, r) => row.map((value, c) => (value ? r * size + c : -1))).filter(index => index >= 0);
}

function toggle(grid, r, c, size) {
  const flip = (rr, cc) => {
    if (rr >= 0 && rr < size && cc >= 0 && cc < size) grid[rr][cc] ^= 1;
  };
  flip(r, c);
  flip(r - 1, c);
  flip(r + 1, c);
  flip(r, c - 1);
  flip(r, c + 1);
}

for (const key of Object.keys(DRIVERS)) {
  if (!DRIVERS[key]) delete DRIVERS[key];
}
