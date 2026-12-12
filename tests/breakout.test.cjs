const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Breakout releases a ball from the level-three steel-brick corner', () => {
  const game = openBreakout();
  const result = vm.runInContext(`
    currentLevel = 2;
    loadLevel(currentLevel);
    const ball = { x: 93, y: 88, dx: -3, dy: 4, r: 5, trail: [] };
    balls = [ball];
    state = 'playing';
    const seen = new Set();
    let repeated = false, clearFrames = 0, longestClear = 0;
    for (let frame = 0; frame < 90 && balls.includes(ball); frame++) {
      const overlapsSteel = bricks.some(b => b.type === 'I' &&
        ball.x + ball.r > b.x && ball.x - ball.r < b.x + b.w &&
        ball.y + ball.r > b.y && ball.y - ball.r < b.y + b.h);
      clearFrames = overlapsSteel ? 0 : clearFrames + 1;
      longestClear = Math.max(longestClear, clearFrames);
      const key = [ball.x, ball.y, ball.dx, ball.dy, score].join('|');
      if (overlapsSteel && seen.has(key)) repeated = true;
      seen.add(key);
      update();
    }
    ({ repeated, longestClear });
  `, game);
  assert.equal(result.repeated, false, 'do not return to the same state inside steel');
  assert.ok(result.longestClear >= 25, 'the ball gets clear of steel and keeps moving');
});

test('Breakout separates a ball past a brick face without changing brick scoring', () => {
  const game = openBreakout();
  const result = vm.runInContext(`
    currentLevel = 2;
    loadLevel(currentLevel);
    const brick = bricks.find(b => b.type === '1');
    const ball = { x: brick.x + brick.w / 2, y: brick.y + brick.h + 6,
      dx: 0, dy: -5, r: 5, trail: [] };
    balls = [ball];
    state = 'playing';
    update();
    ({ y: ball.y, edge: brick.y + brick.h + ball.r, dy: ball.dy, score,
       alive: brick.alive, steel: bricks.find(b => b.type === 'I').alive });
  `, game);
  assert.equal(result.y, result.edge);
  assert.ok(result.dy > 0);
  assert.equal(result.score, 10);
  assert.equal(result.alive, false);
  assert.equal(result.steel, true);
});

test('Breakout frees a ball that stalls inside a steel brick', () => {
  const game = openBreakout();
  const result = vm.runInContext(`
    currentLevel = 2;
    loadLevel(currentLevel);
    const steel = bricks.find(b => b.type === 'I');
    const ball = { x: steel.x + 5, y: steel.y + 5, dx: 0, dy: 0, r: 5, trail: [] };
    balls = [ball];
    state = 'playing';
    let overlapFrames = 0, movingFrames = 0;
    for (let frame = 0; frame < 40; frame++) {
      update();
      const inside = bricks.some(b => b.type === 'I' &&
        ball.x + ball.r > b.x && ball.x - ball.r < b.x + b.w &&
        ball.y + ball.r > b.y && ball.y - ball.r < b.y + b.h);
      if (inside) overlapFrames++;
      if (Math.hypot(ball.dx, ball.dy) > 1) movingFrames++;
    }
    ({ overlapFrames, movingFrames });
  `, game);
  assert.equal(result.overlapFrames, 0, 'the ball never ends a frame inside steel');
  assert.ok(result.movingFrames >= 20, 'the ball moves again after the stall');
});

function openBreakout() {
  const html = fs.readFileSync(process.env.BREAKOUT_TEST_HTML || path.join(__dirname, '../src/games/content/breakout.html'), 'utf8');
  const start = html.indexOf('const canvas = document.getElementById(\'game\')');
  const end = html.indexOf('        draw(); // Initial draw', start);
  assert.ok(start !== -1 && end > start);
  const game = vm.createContext({
    window: { AudioContext: class {}, addEventListener() {} },
    document: {
      getElementById: () => ({ getContext: () => ({}), addEventListener() {}, style: {} }),
      addEventListener() {}
    },
    localStorage: { getItem: () => null, setItem() {} },
    Math: Object.assign(Object.create(Math), { random: () => 0.5 })
  });
  vm.runInContext(html.slice(start, end) + '\nfor (const key of Object.keys(SFX)) SFX[key] = () => {};', game);
  return game;
}
