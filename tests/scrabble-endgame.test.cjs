'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');

const html = readFileSync(resolve(__dirname, '../src/games/content/scrabble.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function element() {
  return {
    children: [], dataset: {}, classList: { add() {} },
    hidden: false, disabled: false, value: '', textContent: '',
    replaceChildren(...children) { this.children = children; },
    appendChild(child) { this.children.push(child); return child; },
    setAttribute() {},
    addEventListener(type, fn) { this['on_' + type] = fn; },
    closest() { return null; }
  };
}

function boot(saved = null, online = null) {
  const nodes = {};
  const document = {
    querySelector(selector) {
      const id = selector.slice(1);
      return nodes[id] || (nodes[id] = element());
    },
    createElement: element,
    createDocumentFragment: element
  };
  const win = online ? { __boredTogether: online } : {};
  if (saved) {
    win.__boredResume = {
      read: () => saved,
      ask: (_label, accept) => accept(),
      arm() {}, clear() {}, flush() {}
    };
  }
  const timers = [];
  // Use the real game, including its serialization and finish logic, with a
  // tiny DOM and controlled timers. No network or browser required.
  const game = new Function('document', 'window', 'setTimeout', 'clearTimeout',
    script + '\nreturn { state: () => window.__test.state(), run: source => eval(source) };'
  )(document, win, fn => { timers.push(fn); return timers.length; }, () => {});
  return { nodes, win, timers, ...game };
}

function startTwoPlayer(game) {
  game.nodes.mode.value = 'friend';
  game.nodes.begin.onclick();
}

test('Scrabble: six scoreless turns finish and charge each rack to its owner', () => {
  const game = boot();
  startTwoPlayer(game);
  for (let i = 0; i < 5; i++) {
    game.nodes.pass.onclick();
    assert.equal(game.state().over, false);
    assert.equal(game.state().passStreak, i + 1);
  }
  game.nodes.pass.onclick();
  assert.equal(game.state().turns, 6);
  assert.equal(game.state().passStreak, 6);
  assert.equal(game.state().over, true);
  assert.equal(game.win.__boredSnapshot().finished, true);
  assert.equal(game.nodes.pass.disabled, true);
  assert.match(game.nodes.status.textContent, /Final:/);
  assert.ok(game.state().scores[0] < 0 && game.state().scores[1] < 0);
});

test('Scrabble: exchanges count as scoreless turns, need seven tiles in the bag, and draw before returning old tiles', () => {
  const game = boot();
  startTwoPlayer(game);
  game.nodes.swap.onclick();
  game.run('marked.add(racks[turn][0].id)');
  game.nodes.swap.onclick();
  assert.equal(game.state().passStreak, 1);
  assert.equal(game.state().over, false);
  game.win.__test.load({
    mode: 'friend', turn: 0, board: {},
    racks: [['z', 'a', 'b', 'c', 'd', 'e', 'f'], ['g']],
    bag: ['h', 'i', 'j', 'k', 'l', 'm', 'n'], scores: [0, 0]
  });
  const random = Math.random;
  Math.random = () => 0.99;
  try {
    game.nodes.swap.onclick();
    game.run('marked.add(racks[turn].find(tile => tile.letter === "z").id)');
    game.nodes.swap.onclick();
  } finally {
    Math.random = random;
  }
  assert.equal(game.state().racks[0].includes('z'), false, 'a swapped tile cannot come straight back');
  assert.equal(game.state().racks[0].length, 7);
  assert.equal(game.state().bag, 7);
  assert.match(game.run("bag.map(tile => tile.letter).join('')"), /z/);
  const short = boot();
  short.win.__test.load({
    mode: 'friend', turn: 0, board: {},
    racks: [['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['h']],
    bag: ['i', 'j', 'k', 'l', 'm', 'n'], scores: [0, 0]
  });
  short.nodes.swap.onclick();
  assert.match(short.nodes.status.textContent, /at least 7 tiles/);
  assert.equal(short.state().turns, 0);
  assert.equal(short.state().racks[0].length, 7);
  assert.equal(short.state().bag, 6);
});

test('Scrabble: swap is blocked while a tile is waiting on the board', () => {
  const game = boot();
  game.win.__test.load({
    mode: 'friend', turn: 0, board: {},
    racks: [['a', 'b', 'c', 'd', 'e', 'f', 'g'], ['h']],
    bag: ['i', 'j', 'k', 'l', 'm', 'n', 'o'], scores: [0, 0]
  });
  game.run("place(racks[turn][0], 112, 'a');");
  game.nodes.swap.onclick();
  assert.match(game.nodes.status.textContent, /Play or recall/);
  assert.equal(game.state().pending.length, 1);
  assert.equal(game.state().turns, 0);
});

test('Scrabble: scoring a word clears both counters', () => {
  const game = boot();
  game.win.__test.load({
    mode: 'friend', turn: 0,
    board: { 112: 'a', 113: 't' },
    racks: [['s'], ['e']], bag: ['x', 'y'], scores: [10, 20]
  });
  game.nodes.pass.onclick();
  game.run("place(racks[turn][0], 114, 'e'); commit();");
  assert.equal(game.state().passes, 0);
  assert.equal(game.state().passStreak, 0);
  assert.equal(game.state().over, false);
  game.nodes.pass.onclick();
  assert.equal(game.state().passStreak, 1);
  assert.equal(game.state().over, false);
});

test('Scrabble: pre-update saves derive the scoreless streak from passes; new saves keep it', () => {
  const oldSave = { state: {
    board: new Array(225).fill(0),
    racks: [[['e', 1, 0]], [['t', 1, 0]]],
    bag: ['x'], scores: [10, 20], turn: 0, passes: 1, turns: 6,
    mode: 'friend', level: 'medium'
  } };
  const game = boot(oldSave);
  assert.equal(game.state().started, true);
  assert.equal(game.state().passes, 1);
  assert.equal(game.state().passStreak, 1);
  game.nodes.pass.onclick();
  assert.equal(game.state().over, false);
  assert.equal(game.state().passStreak, 2);
  assert.equal(game.run('onlinePack().passStreak'), 2);
  const localPosition = game.run('savedRun().state');
  assert.equal(localPosition.passStreak, 2);
  game.run('restoreRun({ state: savedRun().state })');
  assert.equal(game.state().passStreak, 2);
  for (let i = 0; i < 4; i++) game.nodes.pass.onclick();
  assert.equal(game.state().passStreak, 6);
  assert.equal(game.state().over, true);
});

test('Scrabble: CPU passes count toward the six-scoreless-turn finish', () => {
  const game = boot();
  game.win.__test.load({
    mode: 'computer', turn: 0,
    board: { 112: 'a', 113: 't' },
    racks: [['s'], []], bag: ['x'], scores: [7, 3]
  });
  for (let i = 0; i < 2; i++) {
    game.nodes.pass.onclick();
    assert.equal(game.state().passStreak, i * 2 + 1);
    assert.equal(game.timers.length, 1);
    game.timers.shift()();
    assert.equal(game.state().passStreak, i * 2 + 2);
    assert.equal(game.state().over, false);
  }
  game.nodes.pass.onclick();
  assert.equal(game.state().passStreak, 5);
  assert.equal(game.timers.length, 1);
  game.timers.shift()();
  assert.equal(game.state().passStreak, 6);
  assert.equal(game.state().over, true);
});

test('Scrabble: going out adds the opponent rack value to the player who went out', () => {
  const game = boot();
  game.win.__test.load({
    mode: 'friend', turn: 0,
    board: { 112: 'a', 113: 't' }, racks: [['e'], ['q']], bag: [], scores: [10, 20]
  });
  game.run("place(racks[turn][0], 114, 'e'); commit();");
  assert.equal(game.state().over, true);
  assert.deepEqual(game.state().scores, [23, 10]);
  assert.match(game.nodes.status.textContent, /P1 wins/);
});

test('Scrabble: a tied final score goes to the higher score before rack adjustments', () => {
  const game = boot();
  game.win.__test.load({
    mode: 'friend', turn: 0,
    board: { 112: 'a', 113: 't' }, racks: [['e'], ['q']], bag: ['x'], scores: [11, 20]
  });
  for (let i = 0; i < 6; i++) game.nodes.pass.onclick();
  assert.equal(game.state().over, true);
  assert.deepEqual(game.state().scores, [10, 10]);
  assert.match(game.nodes.status.textContent, /P2 wins/);
});

test('Scrabble: both Together seats share the six-scoreless-turn finish and rack adjustments', async () => {
  const sent = [], finished = [];
  const bridge = (seat, state) => ({
    context: { seat, state, canPlay: true, players: ['One', 'Two'] },
    submit(move) { sent.push(move); return Promise.resolve(); },
    finishTurn() { finished.push(seat); },
    error(error) { throw error; }
  });
  let state = { seed: 123 };
  let last = null;
  for (let turn = 0; turn < 6; turn++) {
    const seat = turn % 2 === 0 ? 1 : 2;
    const game = boot(null, bridge(seat, state));
    game.nodes.pass.onclick();
    await Promise.resolve();
    last = game;
    state = sent.at(-1);
    assert.equal(state.game.passStreak, turn + 1);
    assert.equal(state.game.over, turn === 5);
  }
  assert.equal(sent.length, 6);
  assert.equal(last.nodes.pass.disabled, true);
  assert.deepEqual(finished, [1, 2, 1, 2, 1, 2]);
  assert.ok(state.game.scores[0] < 0 && state.game.scores[1] < 0, 'unplayed tiles come off both scores');
  assert.equal(state.draw, state.game.scores[0] === state.game.scores[1]);
  assert.ok(state.game.rackValues.every(value => Number.isFinite(value) && value > 0));
});
test('Scrabble: a Together seat never receives or shows the other hand', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { store.set(key, String(value)); },
    removeItem: key => { store.delete(key); }
  };
  try {
    const sent = [];
    const bridge = (seat, state, matchId = 'match-1') => ({
      context: { matchId, seat, state, canPlay: true, players: ['One', 'Two'] },
      submit(move) { sent.push(move.game); return Promise.resolve(); },
      finishTurn() {}, error(error) { throw error; }
    });
    // Seat 1 opens the match and holds its own seven tiles and none of seat 2's.
    const seat1 = boot(null, bridge(1, { seed: 987654 }));
    assert.equal(seat1.state().racks[0].length, 7, 'the seat has its own tiles');
    assert.equal(seat1.nodes.rack.children.length, 7, 'the first mover sees seven tiles before the first word');
    assert.deepEqual(seat1.state().racks[1], [], "the other seat's tiles never exist on this device");
    seat1.nodes.pass.onclick();
    await Promise.resolve();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].racks, [[], []], 'the shared position stores no rack at all');
    assert.equal(sent[0].rackFormat, 2, 'new matches identify the scoped storage format');
    assert.deepEqual(sent[0].counts, [7, 7], 'each hand travels as a count only');
    const bagAfterFirst = sent[0].bag.length;

    // Seat 2 opens on a device with no saved rack. The position has no hands,
    // so the seat draws its seven tiles from the shared bag and still sees
    // exactly its own seven tiles, never the opponent's.
    const reopened = boot(null, bridge(2, { game: sent[0] }));
    assert.equal(reopened.state().racks[1].length, 7, 'the seat draws its own seven tiles from the bag');
    assert.equal(reopened.nodes.rack.children.length, 7, 'the seat sees its own seven tiles');
    assert.deepEqual(reopened.state().racks[0], [], "the waiting seat never receives the opponent's rack");
    assert.equal(reopened.state().bag, bagAfterFirst - 7, 'the stored bag and the drawn rack stay in sync');
    assert.match(reopened.nodes.status.textContent, /Your turn|Their turn/);
    reopened.nodes.pass.onclick();
    await Promise.resolve();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1].racks, [[], []], 'a later move also stores no rack');
    assert.deepEqual(sent[1].counts, [7, 7], 'both counts stay in sync after the draw');
    assert.equal(sent[1].bag.length, bagAfterFirst - 7, 'the drawn tiles stay out of the bag');

    // The seat's own tiles come back from this device when the turn returns.
    const own = [['a', 1, 0], ['b', 3, 0], ['c', 3, 0], ['d', 2, 0], ['e', 1, 0], ['f', 4, 0], ['g', 2, 0]];
    store.set('bored.scrabble.rack.v2.match-1.2', JSON.stringify({ seat: 2, tiles: own }));
    const otherTiles = Array.from({ length: 7 }, () => ['z', 10, 0]);
    store.set('bored.scrabble.rack.v2.match-2.2', JSON.stringify({ seat: 2, tiles: otherTiles }));
    const other = boot(null, bridge(2, { game: { ...sent[0], turn: 1 } }, 'match-2'));
    assert.deepEqual(other.nodes.rack.children.map(tile => tile.textContent), Array(7).fill('Z'));
    store.set('bored.scrabble.rack', JSON.stringify({ seat: 2, tiles: otherTiles }));
    const fresh = boot(null, bridge(2, { game: { ...sent[0], turn: 1 } }, 'match-3'));
    assert.notDeepEqual(fresh.nodes.rack.children.map(tile => tile.textContent), Array(7).fill('Z'),
      'a new match never reads the old unscoped rack');
    const { rackFormat, ...legacyPosition } = sent[0];
    const legacy = boot(null, bridge(2, { game: { ...legacyPosition, turn: 1 } }, 'legacy-match'));
    assert.deepEqual(legacy.nodes.rack.children.map(tile => tile.textContent), Array(7).fill('Z'),
      'an active pre-rollout match can still reopen with its old rack');
    legacy.nodes.pass.onclick();
    await Promise.resolve();
    assert.equal(sent.at(-1).rackFormat, undefined, 'pre-rollout matches retain their storage format');
    const back = boot(null, bridge(2, { game: { ...sent[0], turn: 1 } }));
    assert.equal(back.state().racks[1].length, 7, 'its own seven tiles are restored');
    assert.deepEqual(back.nodes.rack.children.map(tile => tile.textContent), ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
      'the rack draws the seat\'s own tiles');
    assert.deepEqual(back.state().racks[0], [], 'and still none of the opponent\'s');
    assert.match(back.nodes.status.textContent, /Your turn/);
  } finally {
    delete globalThis.localStorage;
  }
});

test('Scrabble: each Together player’s displayed rack stays theirs across turns', () => {
  const racks = [[['a', 1, 0], ['b', 3, 0]], [['x', 8, 0], ['y', 4, 0]]];
  for (const seat of [1, 2]) {
    for (const turn of [0, 1]) {
      const online = { context: { seat, players: ['One', 'Two'], canPlay: turn === seat - 1,
        state: { game: { board: new Array(225).fill(0), racks, bag: [], scores: [0, 0],
          turn, passes: 0, turns: 2, mode: 'friend', level: 'medium' } } } };
      const game = boot(null, online);
      const own = racks[seat - 1].map(([letter]) => letter.toUpperCase());
      assert.deepEqual(game.nodes.rack.children.map(tile => tile.textContent), own);
      assert.equal(game.nodes.pass.disabled, turn !== seat - 1);
    }
  }
});
