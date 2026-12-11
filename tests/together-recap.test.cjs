// The hub draws a finished match's recap from the move log alone. These are the
// pure parts: the turn lines, the 14-turn cap and the checkers board replay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../src/hub/together-recap.js');

test('the recap keeps the last fourteen turns and names the shooter', async () => {
  const { recapTurns, RECAP_LINES } = await load();
  const moves = Array.from({ length: RECAP_LINES + 6 }, (_, i) => ({ actor: 'u1', move: { fire: i } }));
  const match = {
    game: 'battleship', p1: 'u1', p2: 'u2', p1_handle: 'Ada', p2_handle: 'Bo',
    state: { outgoing: [{ cell: 12, hit: true }, { cell: 13, hit: false }], incoming: [], sunk: [] },
    moves
  };
  const turns = recapTurns(match, 'u1');
  assert.equal(turns.length, RECAP_LINES);
  assert.equal(turns[0].index, moves.length - RECAP_LINES);
  assert.equal(turns[0].step, 1);
  assert.equal(turns[turns.length - 1].step, RECAP_LINES);
  const hit = turns.find(turn => turn.shot?.cell === 12);
  assert.equal(hit.who, 'Ada');
  assert.equal(hit.what, 'fired at B3 \u00b7 hit', 'the grid is named the way battleship names it');
  assert.equal(hit.shot.hit, true);
});

test('a shot by the other player is read from the incoming board', async () => {
  const { recapTurns } = await load();
  const match = {
    game: 'battleship', p1: 'u1', p2: 'u2', p1_handle: 'Ada', p2_handle: 'Bo',
    state: { outgoing: [], incoming: [{ cell: 4, hit: true }], sunk: [] },
    moves: [{ actor: 'u2', move: { fire: 4 } }]
  };
  const [turn] = recapTurns(match, 'u1');
  assert.equal(turn.who, 'Bo');
  assert.equal(turn.shot.hit, true);
  assert.equal(turn.what, 'fired at A5 \u00b7 hit');
});

test('the 8-ball recap replays the saved shot through the pool engine', async () => {
  const { poolFrames } = await load();
  const frames = poolFrames({ p1: 'u1', p2: 'u2', moves: [{ actor: 'u1', move: { angle: 1800, power: 100 } }] });
  assert.ok(Array.isArray(frames[0].frames) && frames[0].frames.length > 0, 'the shot has positions to play');
  assert.ok(Array.isArray(frames[0].after) && frames[0].after.length > 0, 'the table is left with balls');
});

test('the Tank 2 recap replays the stored shots for a shell trail', async () => {
  const { tankShots } = await load();
  const shots = tankShots({ state: { seed: 7, shots: [{ seat: 1, drive: 0, angle: 45, power: 10, weapon: 'standard' }] } });
  assert.equal(shots.length, 1);
  assert.ok(shots[0].trail.length > 1, 'the shell leaves a path to draw');
  assert.equal(shots[0].tanks.length, 2);
});

test('the checkers board follows the saved path', async () => {
  const { checkersBoardAt } = await load();
  assert.equal(checkersBoardAt([], 0)[17], -1, 'the opening rows are Black');
  assert.equal(checkersBoardAt([], 0)[40], 1, 'the far rows are Red');
  // 17 is row 2, col 1 (Black). 26 is row 3, col 2 and empty in the opening.
  const board = checkersBoardAt([{ move: { path: [17, 26] } }], 1);
  assert.equal(board[17], 0);
  assert.equal(board[26], -1);
  assert.equal(board.filter(Boolean).length, 24, 'a plain move takes no piece');
});

test('Battleship recap keeps matching coordinates on the correct fleet', async t => {
  const { createRecapStage, recapTurns } = await load();
  const originalDocument = global.document;
  t.after(() => { if (originalDocument) global.document = originalDocument; else delete global.document; });
  global.document = { createElement() {
    const classes = new Set();
    return { children: [], dataset: {}, style: {},
      append(...nodes) { this.children.push(...nodes); },
      classList: { add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name) }
    };
  } };
  const match = {
    game: 'battleship', p1: 'u1', p2: 'u2',
    state: {
      outgoing: [{ cell: 12, hit: true }, { cell: 13, hit: true }],
      incoming: [{ cell: 12, hit: false }, { cell: 13, hit: true }],
      fleet: [[13, 14]], sunk: [{ cells: [12, 13] }]
    },
    moves: [{ actor: 'u2', move: { fire: 12 } },
      { actor: 'u1', move: { fire: 12 } }, { actor: 'u2', move: { fire: 13 } },
      { actor: 'u1', move: { fire: 13 } }, { actor: 'u1', move: { fire: 14 } }]
  };
  const stage = createRecapStage(match, 'u2', false);
  const [own, opponent] = stage.el.children.map(group => group.children[1]);
  const [first, ...rest] = recapTurns(match, 'u2');
  stage.apply(first, false);
  assert.equal(opponent.children[100].hidden, false, 'the shell starts over the target fleet');
  for (const turn of rest) stage.apply(turn, true);
  assert.equal(opponent.children[100].hidden, true, 'Next turn settles the old shell');
  assert.ok(own.children[12].classList.contains('miss'));
  assert.ok(!own.children[12].classList.contains('hit'));
  assert.ok(opponent.children[12].classList.contains('hit'));
  assert.ok(!opponent.children[12].classList.contains('miss'));
  assert.ok(opponent.children[13].classList.contains('sunk'));
  assert.ok(!own.children[13].classList.contains('sunk'));
  assert.ok(!own.children[14].classList.contains('miss'), 'missing shot data is not a miss');
  stage.reset();
  assert.ok(!opponent.children[12].classList.contains('hit'));
});
