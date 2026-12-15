'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const html = fs.readFileSync(process.env.TERRITORY_TEST_HTML ||
  path.join(__dirname, '../src/games/content/territory.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function play(seed) {
  const el = { getContext: () => ({
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) })
  }), addEventListener() {} };
  const context = vm.createContext({
    window: { __boredSeed: { date: 'test', seed } },
    document: { getElementById: () => el, createElement: () => el },
    requestAnimationFrame() {}, setTimeout: cb => cb(), setInterval: () => 1, clearInterval() {}
  });
  vm.runInContext(script, context);
  return context;
}

test('seeded maps count only conquerable land and full conquest finishes', () => {
  for (const seed of [0, 1, 2, 3, 7, 42, 99]) {
    const game = play(seed);
    const facts = vm.runInContext(`
      (() => {
        const reached = new Set([owner.indexOf(PLAYER)]);
        for (const i of reached) {
          const x = i % COLS, y = Math.floor(i / COLS);
          for (const n of [x ? i-1 : -1, x+1<COLS ? i+1 : -1,
            y ? i-COLS : -1, y+1<ROWS ? i+COLS : -1]) {
            if (n >= 0 && owner[n] !== WATER) reached.add(n);
          }
        }
        // Finish through the game's clock and score snapshot, not by calling finish.
        const last = [...reached].find(i => owner[i] !== PLAYER);
        for (const i of reached) owner[i] = i === last ? EMPTY : PLAYER;
        for (const f of factions.slice(1)) { f.tiles = 0; f.alive = false; }
        const player = factions[PLAYER];
        player.tiles = reached.size - 1;
        player.balance = 100;
        step();
        const premature = window.__boredSnapshot().finished;
        const captured = attack(PLAYER, last, 0.3);
        step();
        return { reached: reached.size, landTotal, premature, captured,
          score: window.__boredSnapshot().taken, finished: window.__boredSnapshot().finished };
      })()
    `, game);
    assert.equal(facts.reached, facts.landTotal, 'all land reachable on seed ' + seed);
    assert.equal(facts.premature, false, 'one unclaimed tile does not finish the run');
    assert.equal(facts.captured, 1, 'normal border attack captures last tile');
    assert.equal(facts.score, 1, 'only captured tiles are scored');
    assert.equal(facts.finished, true, 'normal clock recognizes conquest on seed ' + seed);
  }
});
