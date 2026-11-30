'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const wrapper = fs.readFileSync(path.join(root, 'src/games/content/basket-random.html'), 'utf8');
test('Basket Random remains an unscored local two-player catalog entry', async () => {
  const { ORDER, EXTERNS, UNSCORED_GAMES, PAYLOAD_SLUGS } = await import('../src/games/catalog.js');
  const { DISCOVERY, PREVIEWS } = await import('../src/games/discovery.js');
  const { CHALLENGES } = await import('../src/daily.js');
  const { LB_GAMES } = await import('../src/hub/scores.js');
  assert.deepEqual(ORDER.filter(([slug]) => slug === 'basket-random'), [['basket-random', 'Basket Random']]);
  assert.equal(EXTERNS['basket-random'], undefined);
  assert.equal(DISCOVERY['basket-random'].players, '2 local');
  assert.ok(UNSCORED_GAMES.includes('basket-random'));
  assert.ok(PAYLOAD_SLUGS.includes('basket-random'));
  assert.ok(!LB_GAMES.some(game => game.id === 'basket-random'));
  assert.ok(!CHALLENGES.some(game => game.slug === 'basket-random'));
  assert.ok(fs.existsSync(new URL(PREVIEWS['basket-random'])));
});
function boot(href, parentHref) {
  const frame = { src:'', listeners:{}, addEventListener(type, fn) { this.listeners[type] = fn; } };
  const status = {};
  const document = { baseURI:parentHref || href, getElementById(id) { return id === 'game' ? frame : status; } };
  const sandbox = { document, location:{href}, parent:{location:{href:parentHref}}, URL, setTimeout:()=>1, clearTimeout:()=>{} };
  sandbox.window = sandbox;
  vm.runInNewContext(wrapper.match(/<script>([\s\S]*?)<\/script>/)[1], sandbox);
  return { frame, status, snapshot: sandbox.__boredSnapshot };
}
test('official GameDistribution iframe uses real page referrer in hub and standalone', () => {
  for (const [href,parent] of [
    ['about:srcdoc','https://example.test/bored/#basket-random'],
    ['https://example.test/bored/games/content/basket-random.html',undefined]
  ]) {
    const { frame, snapshot, status } = boot(href,parent);
    const url = new URL(frame.src);
    assert.equal(url.origin,'https://html5.gamedistribution.com');
    assert.equal(url.pathname,'/bf1268dccb5d43e7970bb3edaa54afc8/');
    assert.equal(url.searchParams.get('gd_sdk_referrer_url'),parent || href);
    assert.equal(snapshot().slug,'basket-random');
    assert.equal(snapshot().loaded,false);
    frame.listeners.load();
    assert.equal(snapshot().loaded,true);
    assert.equal(snapshot().finished,false);
    frame.listeners.error();
    assert.ok(status.textContent.length);
  }
});
test('attribution and no vendored or recovered game code', () => {
  assert.match(wrapper,/RHM Interactive/);
  assert.match(wrapper,/https:\/\/gamedistribution\.com\/games\/basket-random\//);
  assert.match(wrapper,/allowfullscreen/);
  assert.ok(!fs.existsSync(path.join(root,'src/games/content/basket-random')));
  assert.ok(!fs.existsSync(path.join(root,'src/prototypes/basket-random')));
});
