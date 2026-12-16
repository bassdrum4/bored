const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '../src/hub/player-storage.js'), 'utf8')
  .replace(/\bexport\s+(?=(?:function|const)\b)/g, '');

function storage(url) {
  const entries = new Map();
  const local = {
    get length() { return entries.size; },
    key: i => [...entries.keys()][i],
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, String(value)),
    removeItem: key => entries.delete(key)
  };
  const methods = new Function('location', 'localStorage', source +
    '\nreturn {cloudStorageKey, localStorageKey, isSyncableKey, syncableSnapshot, activatePlayerStorage};')(new URL(url), local);
  return { local, ...methods };
}

test('only five Duck Life SharedObjects follow the account, with portable row names', () => {
  const a = storage('https://bassdrum4.github.io/bored/index.html');
  const b = storage('https://arcade.example/games/content/duck-life/index.html');
  const l = storage('http://localhost:3000/');
  const paths = [
    'duck-life/duck-life-1.swf/mydata', 'duck-life/duck-life-2.swf/mydata',
    'duck-life-3/game.swf/mydata', 'duck-life/duck-life-4.swf/mydata',
    'duck-life/duck-life-5.swf/dlthv1.1'
  ];
  for (let i = 0; i < paths.length; i++) {
    const key = 'bassdrum4.github.io/bored/games/content/' + paths[i];
    const row = 'bored.duck-life.flash.' + (i + 1) + '.v1';
    assert.equal(a.isSyncableKey(key), true);
    assert.equal(a.cloudStorageKey(key), row);
    assert.equal(a.localStorageKey(row), key);
    assert.equal(b.localStorageKey(row), 'arcade.example/games/content/' + paths[i]);
    assert.equal(l.localStorageKey(row), 'localhost/games/content/' + paths[i]);
    assert.equal(a.isSyncableKey(row), false);
    assert.equal(a.isSyncableKey(key + '.sol'), false);
    assert.equal(a.isSyncableKey('foreign.example/bored/games/content/' + paths[i]), false);
  }
  assert.equal(a.localStorageKey('bored.duck-life.flash.6.v1'), null);
  assert.equal(a.isSyncableKey('bassdrum4.github.io/bored/games/content/duck-life/duck-life-4.swf/playtomic'), false);
});

test('switching accounts strands neither Duck Life saves nor guests’ progress', () => {
  const a = storage('https://bassdrum4.github.io/bored/');
  const key = a.localStorageKey('bored.duck-life.flash.3.v1');
  a.activatePlayerStorage('guest');
  a.local.setItem(key, 'guest-save');
  a.activatePlayerStorage('user:alice');
  assert.equal(a.local.getItem(key), null);
  a.local.setItem(key, 'alice-save');
  assert.deepEqual(a.syncableSnapshot(), { [key]: 'alice-save' });
  a.activatePlayerStorage('user:bob');
  assert.equal(a.local.getItem(key), null);
  a.activatePlayerStorage('guest');
  assert.equal(a.local.getItem(key), 'guest-save');
  a.activatePlayerStorage('user:alice');
  assert.equal(a.local.getItem(key), 'alice-save');
});
