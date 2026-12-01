const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Iron Tide assembles its original classic script groups from small ordered source fragments', async () => {
  const root = path.resolve(__dirname, '../src/games/content/iron-tide');
  const { groups, startMarker } = await import('../src/games/content/iron-tide/assemble.mjs');
  const { buildIronTide } = await import('../scripts/build-iron-tide.mjs');
  const html = await buildIronTide();
  assert.ok(!html.includes(startMarker));
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 4);
  assert.match(scripts[0][0], /id="terrainsrc" type="text\/plain"/);
  assert.match(scripts[2][1], /const FORGE_MODELS=/);
  assert.match(scripts[3][1], /\(function\(\)\{/);
  assert.match(scripts[3][1], /requestAnimationFrame\(frame\)/);
  for (const [i, script] of scripts.entries()) new vm.Script(script[1], {filename: 'iron-tide-group-' + i + '.js'});
  const game = groups[3].files;
  assert.ok(game.length > 1);
  assert.equal(new Set(game).size, game.length);
  const actual = fs.readdirSync(path.join(root, 'game')).map(file => 'game/' + file).sort();
  assert.deepEqual([...game].sort(), actual);
  for (const file of game) assert.ok(fs.statSync(path.join(root, file)).size < 150000, file + ' is too large; split at a subsystem boundary');
});
