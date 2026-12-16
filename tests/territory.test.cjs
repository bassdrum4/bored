'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/games/content/territory.html'), 'utf8');
test('Territory is the self-contained WarFront adaptation with its license', () => {
  assert.match(html, /WarFrontIO\/client at 58eb46b/);
  assert.match(html, /MIT License/);
  assert.match(html, /SIL Open Font License/);
  assert.match(html, /id="?btnStartSingleplayer/);
  assert.match(html, /bored\.territory\.warfront\./);
  assert.doesNotMatch(html, /<script[^>]+src=/i);
  assert.doesNotMatch(html, /id="?btnStartMultiplayer/);
});
test('old Territory scores are not mixed with the replacement game', async () => {
  const {UNSCORED_GAMES, ORDER} = await import('../src/games/catalog.js');
  const {LB_GAMES} = await import('../src/hub/scores.js');
  const {isSyncableKey} = await import('../src/hub/player-storage.js');
  assert.equal(ORDER.filter(([id]) => id === 'territory').length, 1);
  assert.ok(UNSCORED_GAMES.includes('territory'));
  assert.ok(!LB_GAMES.some(game => game.id === 'territory'));
  assert.ok(isSyncableKey('bored.territory.warfront.wf@player-name'));
});
