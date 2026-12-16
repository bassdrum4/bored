import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { patchHubGoals, maxLevel } from '../scripts/shapez-score-patch.mjs';

const fixture = `class HubGoals {
    onGoalCompleted() {
        const reward = 'test';
        ++this.level;
        this.root.signals.storyGoalCompleted.dispatch(this.level - 1, reward);
    }
}`;
function boot(debug = false, mode = 'regularMode') {
  const window = {};
  const context = {window, G_IS_DEV: debug};
  const HubGoals = runInNewContext(patchHubGoals(fixture) + '\nHubGoals', context);
  const game = new HubGoals();
  game.root = {gameMode:{getId:()=>mode}, signals:{storyGoalCompleted:{dispatch(){}}}};
  game.level = 1;
  return {game, window};
}
test('only actual normal-mode level completion posts a best', () => {
  const {game, window} = boot();
  assert.equal(window.__boredSnapshot, undefined);
  game.onGoalCompleted();
  assert.equal(window.__boredSnapshot().levelsCompleted, 1);
  assert.equal(window.__boredSnapshot().slug, 'shapez');
  assert.equal(window.__boredSnapshot().finished, true);
  game.level = 5;
  game.onGoalCompleted();
  game.level = 2;
  game.onGoalCompleted();
  assert.equal(window.__boredSnapshot().levelsCompleted, 5);
});
test('debug, puzzle and out-of-range scores are ignored', () => {
  for (const args of [[true], [false, 'puzzlePlayMode']]) {
    const {game, window} = boot(...args);
    game.onGoalCompleted();
    assert.equal(window.__boredSnapshot, undefined);
  }
  const {game, window} = boot();
  game.level = maxLevel + 1;
  game.onGoalCompleted();
  assert.equal(window.__boredSnapshot, undefined);
});
test('unexpected upstream source or repeated patch fails closed', () => {
  assert.throws(() => patchHubGoals('different source'));
  assert.throws(() => patchHubGoals(patchHubGoals(fixture)));
});
