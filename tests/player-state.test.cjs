const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function moduleUnderTest(file, names, injections = {}) {
  const source = fs.readFileSync(path.join(root, file), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, '')
    // Backend tests mock transport; keep its internal implementation from
    // shadowing that injected request function.
    .replace(file === 'src/hub/backend.js' ? /async function request\(/ : /never-match/, 'async function unusedRequest(');
  if (file === 'src/hub/cloud.js') injections = { ...moduleUnderTest('src/hub/hunt.js', ['mergeProgress']), ...injections };
  const keys = Object.keys(injections);
  return new Function(...keys, source + '\nreturn {' + names.join(',') + '};')
    (...keys.map(key => injections[key]));
}

class MemoryStorage {
  constructor() { this.items = new Map(); }
  get length() { return this.items.size; }
  getItem(key) { return this.items.get(key) ?? null; }
  setItem(key, value) { this.items.set(key, String(value)); }
  removeItem(key) { this.items.delete(key); }
  key(index) { return [...this.items.keys()][index] ?? null; }
}

test('cloud merge retains independent bests and favorite removals', () => {
  const { mergeCloudState } = moduleUnderTest('src/hub/cloud.js', ['mergeCloudState']);
  const merged = mergeCloudState({
    library: { favorites: ['snake', 'pong'], recent: ['snake'], favoriteEvents: {
      pong: { saved: false, at: 30 }
    } },
    bests: { snake: 12, wordle: 4, memory: 17 }
  }, {
    library: { favorites: ['pong', 'tetris'], recent: ['tetris'], favoriteEvents: {
      pong: { saved: true, at: 20 }, tetris: { saved: true, at: 40 }
    } },
    bests: { snake: 8, wordle: 3, memory: 21, tetris: 10 }
  });
  assert.deepEqual(merged.library.favorites.sort(), ['snake', 'tetris']);
  assert.deepEqual(merged.library.recent, ['tetris', 'snake']);
  assert.deepEqual(merged.bests, { snake: 12, wordle: 3, memory: 17, tetris: 10 });
  assert.equal('daily' in merged, false, 'the unused daily map is not carried forward');
});

test('speedrun cloud score versions preserve legacy records without restoring their units', () => {
  const { cloudScoreKey, mergeCloudState } =
    moduleUnderTest('src/hub/cloud.js', ['cloudScoreKey', 'mergeCloudState']);
  assert.equal(cloudScoreKey('solitaire'), 'solitaire:wall-v4');
  assert.equal(cloudScoreKey('mahjong'), 'mahjong:time-v4');
  assert.equal(cloudScoreKey('snake'), 'snake');

  const legacy = { bests: { solitaire: 3, mahjong: 72, snake: 15 } };
  const current = { bests: { [cloudScoreKey('solitaire')]: 235,
    [cloudScoreKey('mahjong')]: 400, snake: 16 } };
  const combined = mergeCloudState(legacy, current);
  assert.equal(combined.bests.solitaire, 3, 'old records remain archived in cloud state');
  assert.equal(combined.bests.mahjong, 72);
  assert.equal(combined.bests['solitaire:wall-v4'], 235);
  assert.equal(combined.bests['mahjong:time-v4'], 400);
  // A second device with better times keeps the lower value.
  const improved = mergeCloudState(combined, { bests: {
    'solitaire:wall-v4': 180, 'mahjong:time-v4': 380
  } });
  assert.equal(improved.bests['solitaire:wall-v4'], 180);
  assert.equal(improved.bests['mahjong:time-v4'], 380);

  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  assert.match(main, /\.map\(game => \[cloudScoreKey\(game.id\), bestValue\(game\)\]\)/);
  assert.match(main, /data\.bests\?\.\[cloudScoreKey\(game.id\)\]/);
  // Score bounds and server review receipts are tested behaviorally in backend-safety.test.cjs.
});

test('simultaneous devices retry stale writes rather than overwriting one another', async () => {
  let row = null;
  let version = 0;
  const session = { user: { id: 'account-123' } };
  const request = async (path, options = {}) => {
    const url = new URL(path, 'https://example.invalid');
    const clone = value => JSON.parse(JSON.stringify(value));
    if (options.method === undefined) return row ? [clone(row)] : [];
    if (options.method === 'POST') {
      if (row) throw Object.assign(new Error('duplicate'), { status: 409 });
      row = { data: clone(options.body.data), updated_at: 'version-' + ++version };
      return [{ data: clone(row.data) }];
    }
    if (options.method === 'PATCH') {
      if (!row || url.searchParams.get('updated_at') !== 'eq.' + row.updated_at) return [];
      row = { data: clone(options.body.data), updated_at: 'version-' + ++version };
      return [{ data: clone(row.data) }];
    }
    throw new Error('unexpected request');
  };
  const { pushPlayerState } = moduleUnderTest('src/hub/cloud.js', ['pushPlayerState'], {
    request, getSession: () => session, freshSession: async () => session
  });
  await Promise.all([
    pushPlayerState({ library: { favorites: ['snake'] }, bests: { snake: 8, wordle: 5 } }),
    pushPlayerState({ library: { favorites: ['tetris'] }, bests: { snake: 18, wordle: 3 } })
  ]);
  assert.deepEqual(row.data.library.favorites.sort(), ['snake', 'tetris']);
  assert.equal(row.data.bests.snake, 18);
  assert.equal(row.data.bests.wordle, 3);
});

test('unchanged cloud state avoids duplicate writes but real improvements still save', async () => {
  const session = { user: { id: 'account-noop' } };
  let row = null;
  const operations = [];
  const request = async (path, options = {}) => {
    const method = options.method || 'GET';
    operations.push(method);
    if (method === 'GET') return row ? [structuredClone(row)] : [];
    if (method === 'POST' || method === 'PATCH') {
      if (method === 'PATCH') {
        const version = new URL(path, 'https://example.invalid').searchParams.get('updated_at');
        assert.equal(version, 'eq.' + row.updated_at, 'cloud writes remain version-conditional');
      }
      // PostgreSQL JSONB reorders object keys when it sends the row back.
      const reorder = value => Array.isArray(value) ? value.map(reorder) :
        value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, reorder(value[key])])) : value;
      row = { data: reorder(options.body.data), updated_at: 'v' + operations.length };
      return [structuredClone(row)];
    }
    throw Error('unexpected request: ' + method);
  };
  const { pushPlayerState } = moduleUnderTest('src/hub/cloud.js', ['pushPlayerState'],
    { request, getSession: () => session, freshSession: async () => session });

  const initial = { library: { favorites: ['snake'], recent: ['snake'] }, bests: { snake: 8 } };
  await pushPlayerState(initial);
  await pushPlayerState(initial);
  await pushPlayerState(initial);
  assert.deepEqual(operations, ['GET', 'POST'], 'no-op saves should not PATCH or preflight');

  const improved = { ...initial, bests: { snake: 12 } };
  await pushPlayerState(improved);
  await pushPlayerState(improved);
  assert.deepEqual(operations, ['GET', 'POST', 'PATCH']);
  assert.equal(row.data.bests.snake, 12);
});

test('no-op cloud saves periodically discover progress from another device', async () => {
  let clock = Date.now();
  class TestDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
  }
  const session = { user: { id: 'shared-account' } };
  let row = null;
  const methods = [];
  const request = async (path, options = {}) => {
    const method = options.method || 'GET';
    methods.push(method);
    if (method === 'GET') return row ? [structuredClone(row)] : [];
    row = { data: structuredClone(options.body.data), updated_at: 'v1' };
    return [structuredClone(row)];
  };
  const { pushPlayerState } = moduleUnderTest('src/hub/cloud.js', ['pushPlayerState'],
    { request, getSession: () => session, freshSession: async () => session, Date: TestDate });
  const local = { library: { favorites: ['snake'], recent: ['snake'] }, bests: { snake: 10 } };
  await pushPlayerState(local);
  await pushPlayerState(local);
  assert.deepEqual(methods, ['GET', 'POST']);

  // Another browser writes a better score; our next unchanged save should
  // eventually read it without overwriting the other browser's data.
  row.data.bests.snake = 42;
  row.updated_at = 'v2';
  clock += 120_001;
  const merged = await pushPlayerState(local);
  assert.equal(merged.bests.snake, 42);
  assert.deepEqual(methods, ['GET', 'POST', 'GET']);
});

test('browser score and library keys follow their account, not the next person', () => {
  const localStorage = new MemoryStorage();
  const { activatePlayerStorage, capturePlayerSnapshot, stashPendingSignup, adoptSignupProgress } =
    moduleUnderTest('src/hub/player-storage.js',
      ['activatePlayerStorage', 'capturePlayerSnapshot', 'stashPendingSignup', 'adoptSignupProgress'],
      { localStorage });

  localStorage.setItem('bored.best.2048', '256');
  localStorage.setItem('bored.library', '{"favorites":["snake"]}');
  localStorage.setItem('bored.daily.today', '{"id":"today"}');
  activatePlayerStorage('guest');
  const guest = capturePlayerSnapshot();

  activatePlayerStorage('user:alice');
  assert.equal(localStorage.getItem('bored.best.2048'), null);
  assert.equal(localStorage.getItem('bored.library'), null);
  localStorage.setItem('bored.best.2048', '1024');
  localStorage.setItem('bored.library', '{"favorites":["tetris"]}');

  activatePlayerStorage('user:bob');
  assert.equal(localStorage.getItem('bored.best.2048'), null);
  localStorage.setItem('bored.best.2048', '64');
  activatePlayerStorage('user:alice');
  assert.equal(localStorage.getItem('bored.best.2048'), '1024');
  assert.deepEqual(JSON.parse(localStorage.getItem('bored.library')).favorites, ['tetris']);
  activatePlayerStorage('guest');
  assert.equal(localStorage.getItem('bored.best.2048'), '256');

  stashPendingSignup('a11ce', guest);
  activatePlayerStorage('user:a11ce');
  assert.equal(localStorage.getItem('bored.best.2048'), null);
  assert.equal(adoptSignupProgress('a11ce'), true);
  assert.equal(localStorage.getItem('bored.best.2048'), '256');
  assert.equal(adoptSignupProgress('a11ce'), false);
});

test('portable game saves are synced and stay with the active player', () => {
  const localStorage = new MemoryStorage();
  const { activatePlayerStorage, syncableSnapshot } = moduleUnderTest(
    'src/hub/player-storage.js', ['activatePlayerStorage', 'syncableSnapshot'], { localStorage });
  const keys = ['f14.community.draft.v1', 'candy-kart-settings', 'bored.paper-minecraft.save.v1', 'bored.vertex.progress.v1', 'dungeon-deal.save.v1', 'bored.pinboard-agency.won', 'bored.bo-kingdom.save.v1',
    'bored.boxhead-bash.best', 'bored.boxhead-bash.level', 'bored.wordlinker.best.easy',
    'bored.wordlinker.best.medium', 'bored.wordlinker.best.hard'];
  activatePlayerStorage('user:alice');
  // Treat existing unscoped values as belonging to the currently active player.
  keys.forEach(key => localStorage.setItem(key, 'alice:' + key));
  assert.deepEqual(syncableSnapshot(), Object.fromEntries(keys.map(k => [k, 'alice:' + k])));
  assert.equal(activatePlayerStorage('user:bob'), true);
  keys.forEach(key => assert.equal(localStorage.getItem(key), null, key));
  keys.forEach(key => localStorage.setItem(key, 'bob:' + key));
  assert.deepEqual(syncableSnapshot(), Object.fromEntries(keys.map(k => [k, 'bob:' + k])));
  activatePlayerStorage('guest');
  keys.forEach(key => assert.equal(localStorage.getItem(key), null, key));
  activatePlayerStorage('user:alice');
  keys.forEach(key => assert.equal(localStorage.getItem(key), 'alice:' + key));
  activatePlayerStorage('user:bob');
  keys.forEach(key => assert.equal(localStorage.getItem(key), 'bob:' + key));
});

test('creating an account adopts the guest profile as it is at the switch', () => {
  const localStorage = new MemoryStorage();
  const { activatePlayerStorage, capturePlayerSnapshot, stashPendingSignup, adoptSignupProgress,
    parkedPlayerSnapshot } = moduleUnderTest('src/hub/player-storage.js',
    ['activatePlayerStorage', 'capturePlayerSnapshot', 'stashPendingSignup', 'adoptSignupProgress',
      'parkedPlayerSnapshot'], { localStorage });

  localStorage.setItem('bored.high.trackbound', '100');
  localStorage.setItem('bored.best.2048', '256');
  activatePlayerStorage('guest');
  const guest = capturePlayerSnapshot();
  stashPendingSignup('a11ce', guest);
  // The signup request is in flight and the guest sweeps the park: five more
  // career points arrive after the form captured its snapshot.
  localStorage.setItem('bored.high.trackbound', '105');

  activatePlayerStorage('user:a11ce');
  assert.equal(localStorage.getItem('bored.high.trackbound'), null, 'the guest keys are parked, not live');
  assert.equal(adoptSignupProgress('a11ce', null, parkedPlayerSnapshot('guest')), true);
  assert.equal(localStorage.getItem('bored.high.trackbound'), '105',
    'the five points earned during the request are adopted');
  assert.equal(localStorage.getItem('bored.best.2048'), '256', 'the rest of the guest profile comes across');
  assert.equal(adoptSignupProgress('a11ce'), false, 'a signup adopts its guest profile once');
});

test('an unconfirmed signup adopts what it stashed when this browser has no guest copy', () => {
  const localStorage = new MemoryStorage();
  const { activePlayerScope, activatePlayerStorage, stashPendingSignup, adoptSignupProgress,
    parkedPlayerSnapshot } = moduleUnderTest('src/hub/player-storage.js',
    ['activePlayerScope', 'activatePlayerStorage', 'stashPendingSignup', 'adoptSignupProgress',
      'parkedPlayerSnapshot'], { localStorage });
  // Confirmed on another browser, so this browser's guest profile is empty.
  localStorage.setItem('bored.player.active', 'guest');
  assert.equal(activePlayerScope(), 'guest');
  stashPendingSignup('b0b', { 'bored.best.2048': '256' });
  activatePlayerStorage('user:b0b');
  assert.deepEqual(parkedPlayerSnapshot('guest'), {});
  assert.equal(adoptSignupProgress('b0b', null, parkedPlayerSnapshot('guest')), true);
  assert.equal(localStorage.getItem('bored.best.2048'), '256', 'the stashed signup progress still arrives');
});

test('a stored session at boot adopts the pending signup it left behind', () => {
  const localStorage = new MemoryStorage();
  const { activePlayerScope, activatePlayerStorage, capturePlayerSnapshot, stashPendingSignup,
    adoptBootSignup } = moduleUnderTest('src/hub/player-storage.js',
    ['activePlayerScope', 'activatePlayerStorage', 'capturePlayerSnapshot', 'stashPendingSignup',
      'adoptBootSignup'], { localStorage });

  // The guest signs up, confirms by email and comes back with a stored
  // session: the page boots on guest and switches straight to the account.
  localStorage.setItem('bored.high.trackbound', '100');
  activatePlayerStorage('guest');
  stashPendingSignup('a11ce', capturePlayerSnapshot());
  // The guest swept the park while waiting for the confirmation email.
  localStorage.setItem('bored.high.trackbound', '105');

  const previous = activePlayerScope();
  assert.equal(previous, 'guest');
  activatePlayerStorage('user:a11ce');
  assert.equal(adoptBootSignup('a11ce', previous), true);
  assert.equal(localStorage.getItem('bored.high.trackbound'), '105', 'the boot adopts the guest career');
  assert.equal(adoptBootSignup('a11ce', previous), false, 'the pending signup is adopted once');
  // No pending signup, so an existing account takes nothing from this browser.
  assert.equal(adoptBootSignup('b0b', previous), false, 'an existing account takes nothing at boot');
});

test('a session saved by the old anonymous sign-in does not come back', () => {
  const storage = new MemoryStorage();
  storage.setItem('bored.session', JSON.stringify({
    access_token: 'anon-token', refresh_token: 'anon-refresh', expires_at: 9999999999,
    user: { id: 'anon-1', email: null, is_anonymous: true }
  }));
  const auth = moduleUnderTest('src/hub/backend.js', ['getSession', 'hasIdentity'], {
    readStored: (key, fallback) => JSON.parse(storage.getItem(key) || 'null') || fallback,
    writeStored: (key, value) => { storage.setItem(key, JSON.stringify(value)); return true; },
    removeStored: key => storage.removeItem(key)
  });
  assert.equal(auth.getSession(), null);
  assert.equal(auth.hasIdentity(), false);
  assert.equal(storage.getItem('bored.session'), null);
});

test('the account copy carries game saves and never a credential', () => {
  const { isSyncableKey } = moduleUnderTest('src/hub/player-storage.js', ['isSyncableKey'], {
    localStorage: new MemoryStorage()
  });
  for (const key of ['bored.trackbound.best', 'bored.trackbound.daily', 'bored.resume.chess',
    'bored.relic-song.save.v2', 'bored.iron-tide.career.v1', 'bored.pokedoku.secrets',
    'bored.pokedoku.sum-doku', 'bored.hunt.game-zero.campaign-v3', 'bored.scrabble.daily',
    'bored.daily.v6:2026-12-04:chess', 'bored.block-blast.best', 'bored.civlite.save.v2'])
    assert.equal(isSyncableKey(key), true, key + ' follows the account');
  for (const key of ['bored.session', 'bored.analytics.visitor', 'bored.presence.guest.key',
    'bored.chat.messages.seen', 'bored.announcements.guestVotes', 'bored.together.results',
    'bored.invite.code', 'bored.player.active', 'bored.synced.storage',
    'bored.iron-tide.token', 'bored.iron-tide.user', 'bored.iron-tide.guest',
    'bored.relic-song.test.v1', 'bored.score-receipts.user-1'])
    assert.equal(isSyncableKey(key), false, key + ' stays on this browser');
});

test('game saves follow the account, and unsent play is never overwritten', async () => {
  const localStorage = new MemoryStorage();
  const session = { user: { id: 'u1' } };
  const rows = new Map();
  let clock = 1_700_000_000_000;
  const request = async (path, options = {}) => {
    const url = new URL(path, 'https://example.invalid');
    const method = options.method || 'GET';
    if (method === 'GET') {
      const select = url.searchParams.get('select') || '';
      if (select.includes('value')) {
        const listed = (url.searchParams.get('key') || '').slice(4, -1)
          .split(',').map(name => name.replace(/"/g, ''));
        return listed.filter(key => rows.has(key)).map(key => ({ key, value: rows.get(key).value }));
      }
      return [...rows.values()].map(row => ({ key: row.key, updated_at: row.updated_at }));
    }
    if (method === 'POST') {
      const written = options.body.filter(row => !options.prefer.includes('ignore-duplicates') || !rows.has(row.key));
      for (const row of written) rows.set(row.key, { ...row, updated_at: new Date(++clock).toISOString() });
      return written.map(row => ({ key: row.key, updated_at: rows.get(row.key).updated_at }));
    }
    if (method === 'DELETE') {
      const listed = (url.searchParams.get('key') || '').slice(4, -1)
        .split(',').map(name => name.replace(/"/g, ''));
      for (const key of listed) rows.delete(key);
      return null;
    }
    throw new Error('unexpected request');
  };
  const helpers = moduleUnderTest('src/hub/player-storage.js', [
    'isSyncableKey', 'syncableSnapshot', 'cloudStorageKey', 'localStorageKey', 'activePlayerScope'
  ], { localStorage, location: new URL('https://bassdrum4.github.io/bored/') });
  const sync = moduleUnderTest('src/hub/storage-sync.js', ['pullStorage', 'pushStorage'], {
    request, localStorage, getSession: () => session, freshSession: async () => session,
    hasIdentity: () => true,
    readStored: (key, fallback) => JSON.parse(localStorage.getItem(key) || 'null') ?? fallback,
    writeStored: (key, value) => { localStorage.setItem(key, JSON.stringify(value)); return true; },
    readRaw: (key, fallback = null) => localStorage.getItem(key) ?? fallback,
    writeRaw: (key, value) => { localStorage.setItem(key, value); return true; },
    encodeSave: async text => 'plain:' + text,
    decodeSave: async text => text.slice(6),
    ...helpers
  });

  const selectAccount = () => localStorage.setItem('bored.player.active', 'user:u1');
  const clearLocal = () => { localStorage.items.clear(); selectAccount(); };
  selectAccount();
  const portable = {
    'f14.community.draft.v1': '{"v":1,"n":"Practice draft","e":[]}',
    'candy-kart-settings': '{"kart":"vanilla"}',
    'bassdrum4.github.io/bored/games/content/duck-life/duck-life-1.swf/mydata': 'duck-life-1-flash',
    'bassdrum4.github.io/bored/games/content/duck-life/duck-life-2.swf/mydata': 'duck-life-2-flash',
    'bassdrum4.github.io/bored/games/content/duck-life-3/game.swf/mydata': 'duck-life-3-flash',
    'bassdrum4.github.io/bored/games/content/duck-life/duck-life-4.swf/mydata': 'duck-life-4-flash',
    'bassdrum4.github.io/bored/games/content/duck-life/duck-life-5.swf/dlthv1.1': 'duck-life-5-flash',
    'bored.bored-slots.record.v1': '{"best":80,"streak":2}',
    'bored.bo-kingdom.save.v1': '{"stars":{"0":3},"upgrades":{"bow":1}}',
    'bored.vertex.progress.v1': '{"solved":true}',
    'dungeon-deal.save.v1': '{"round":2}',
    'bored.pinboard-agency.won': 'true',
    'bored.territory.daily': '{"streak":3}',
    'bored.lumen-swarm.bestWave': '19',
    'bored.boxhead-bash.best': '25000',
    'bored.boxhead-bash.level': '4',
    'bored.wordlinker.best.easy': '{"s":23,"c":6}',
    'bored.wordlinker.best.medium': '{"s":41,"c":9}',
    'bored.wordlinker.best.hard': '{"s":10,"c":4}',
    'pulseRunner.save.v1': '{"stage":4}',
    'deep.best': '{"score":20}',
    'gameboy.save.abc-xy': '{"at":10,"bytes":"AEI="}'
  };
  for (const [key, value] of Object.entries(portable)) localStorage.setItem(key, value);
  localStorage.setItem('bored.iron-tide.token', 'private-token');
  localStorage.setItem('gameboy.save.not/a/rom', 'private-file');
  for (const key of ['f14sim.accounts.v1', 'f14sim.settings.v1', 'f14.community.publisher', 'f14sim.feedback.v1']) {
    localStorage.setItem(key, 'private-or-already-synced');
    assert.equal(helpers.isSyncableKey(key), false);
    assert.equal(helpers.localStorageKey('bored.synced.legacy.' + key), null);
  }
  assert.equal(helpers.localStorageKey('bored.synced.legacy.bored.session'), null);
  assert.equal(helpers.localStorageKey('bored.synced.legacy.gameboy.save.abc-xy'), 'gameboy.save.abc-xy');
  // A signs in and sends its Trackmania best, ghost and all.
  localStorage.setItem('bored.trackbound.best', '{"ghost":[[1,2]]}');
  await sync.pushStorage();
  assert.equal(rows.has('bored.trackbound.best'), true);
  assert.equal(rows.has('bored.iron-tide.token'), false);
  assert.equal(rows.size, Object.keys(portable).length+1);
  for (const [key, value] of Object.entries(portable)) assert.equal(rows.get(helpers.cloudStorageKey(key))?.value, value);
  for (let index = 1; index <= 5; index++) {
    assert.equal(rows.get('bored.duck-life.flash.' + index + '.v1')?.value, 'duck-life-' + index + '-flash');
  }
  const aMeta = localStorage.getItem('bored.synced.storage');

  // A first visit must not overwrite an account save, even without a successful
  // restore. Opaque conflicting local data is still kept in the browser.
  clearLocal();
  localStorage.setItem('bored.vertex.progress.v1', '{"offline":true}');
  assert.equal(await sync.pushStorage(), false);
  assert.equal(rows.get('bored.vertex.progress.v1').value, portable['bored.vertex.progress.v1']);
  await sync.pullStorage();
  assert.equal(localStorage.getItem('bored.vertex.progress.v1'), '{"offline":true}');

  // A device may finish a run before the account restore arrives. Keep each
  // best independently, then send an improvement back to the account.
  clearLocal();
  localStorage.setItem('bored.boxhead-bash.best', '1000');
  localStorage.setItem('bored.boxhead-bash.level', '2');
  localStorage.setItem('bored.wordlinker.best.medium', '{"s":37,"c":12}');
  assert.equal(await sync.pullStorage(), true);
  assert.equal(localStorage.getItem('bored.boxhead-bash.best'), '25000');
  assert.equal(localStorage.getItem('bored.boxhead-bash.level'), '4');
  assert.equal(localStorage.getItem('bored.wordlinker.best.medium'), '{"s":41,"c":12}');
  assert.equal(await sync.pushStorage(), true);
  assert.equal(rows.get('bored.wordlinker.best.medium').value, '{"s":41,"c":12}');
  portable['bored.wordlinker.best.medium'] = '{"s":41,"c":12}';

  // B is a new browser with nothing in it: the pull brings the save across.
  clearLocal();
  await sync.pullStorage();
  assert.equal(localStorage.getItem('bored.trackbound.best'), '{"ghost":[[1,2]]}',
    'a new browser picks up the account save');

  for (const [key, value] of Object.entries(portable)) assert.equal(localStorage.getItem(key), value);
  localStorage.setItem('bored.player.active', 'user:other');
  localStorage.setItem('bored.bo-kingdom.save.v1', 'not-u1');
  assert.equal(await sync.pushStorage(), false);
  assert.equal(await sync.pullStorage(), false);
  selectAccount();
  localStorage.setItem('bored.bo-kingdom.save.v1', portable['bored.bo-kingdom.save.v1']);

  // B drives a faster run, so the new ghost goes up.
  localStorage.setItem('bored.trackbound.best', '{"ghost":[[9,9]]}');
  await sync.pushStorage();

  // A still holds the old copy and has changed nothing, so it takes B's newer one.
  clearLocal();
  localStorage.setItem('bored.trackbound.best', '{"ghost":[[1,2]]}');
  for (const [key, value] of Object.entries(portable)) localStorage.setItem(key, value);
  localStorage.setItem('bored.synced.storage', aMeta);
  await sync.pullStorage();
  assert.equal(localStorage.getItem('bored.trackbound.best'), '{"ghost":[[9,9]]}',
    'a newer save from another device is adopted');

  // Play that has not gone out yet wins over the account's older copy.
  localStorage.setItem('bored.trackbound.best', '{"ghost":[[5,5]],"unsent":true}');
  await sync.pullStorage();
  assert.equal(localStorage.getItem('bored.trackbound.best'), '{"ghost":[[5,5]],"unsent":true}',
    'unsent play is not overwritten');

  // Clearing a save on this device clears it on the account too.
  localStorage.removeItem('bored.trackbound.best');
  await sync.pushStorage();
  assert.equal(rows.has('bored.trackbound.best'), false, 'a removed save is removed from the account');
});

test('an unconfirmed email signup does not touch the account already signed in', async () => {
  const storage = new MemoryStorage();
  const readStored = (key, fallback) => JSON.parse(storage.getItem(key) || 'null') || fallback;
  const writeStored = (key, value) => { storage.setItem(key, JSON.stringify(value)); return true; };
  const removeStored = key => storage.removeItem(key);
  const request = async (url) => {
    if (url.startsWith('/auth/v1/token?grant_type=password'))
      return { access_token: 'old-token', refresh_token: 'old-refresh',
        user: { id: 'old-1', is_anonymous: false, email: 'old@test.invalid' } };
    // An unconfirmed signup returns a user but no session.
    if (url.startsWith('/auth/v1/signup')) return { user: { id: 'new-1', is_anonymous: false } };
    throw Error('unexpected endpoint ' + url);
  };
  const auth = moduleUnderTest('src/hub/backend.js', [
    'signUp', 'signIn', 'getSession', 'getHandle', 'setHandle', 'hasIdentity'
  ], { readStored, writeStored, removeStored, request,
    location: { protocol: 'https:', origin: 'https://example.com', pathname: '/bored/' } });
  await auth.signIn('old@test.invalid', 'secretpass');
  auth.setHandle('old-player');
  const status = await auth.signUp('player@test.invalid', 'secretpass', 'player');
  assert.deepEqual(status, { confirmed: false, userId: 'new-1' });
  assert.equal(auth.getSession().user.id, 'old-1');
  assert.equal(auth.getHandle(), 'old-player');
  assert.equal(auth.hasIdentity(), true);
});

test('the name picker explains short, long and spaced names', () => {
  const { handleNameError } = moduleUnderTest('src/hub/backend.js', ['handleNameError'], {
    readStored: () => null, writeStored: () => true, removeStored: () => {}
  });
  assert.equal(handleNameError(''), 'Choose a display name.');
  assert.equal(handleNameError('EM'), 'Names need at least 3 characters.');
  assert.equal(handleNameError('abc'), '');
  assert.equal(handleNameError('a'.repeat(16)), '');
  assert.equal(handleNameError('a'.repeat(17)), 'Names can be 16 characters at most.');
  assert.equal(handleNameError('John Doe'), "Names can't have spaces.");
  assert.equal(handleNameError('bad!name'), 'Names can only use letters, numbers, emoji, _ and -.');
  assert.equal(handleNameError('🙂🙂🙂'), '');
  assert.equal(handleNameError('🙂🙂'), 'Names need at least 3 characters.');
});

test('the name picker rejects slurs, leetspeak and censored spellings, and old ones display safely', () => {
  const { handleNameError, safeHandle } = moduleUnderTest('src/hub/backend.js',
    ['handleNameError', 'safeHandle'], {
      readStored: () => null, writeStored: () => true, removeStored: () => {}
    });
  for (const bad of ['n*gga', 'N1gga', 'n!gger', 'faggot', 'F4ggot', 'r3tard', 'b1tch', 'Hitler', 'wh0re', 'tranny', 'kkk'])
    assert.notEqual(handleNameError(bad), '', 'rejects ' + bad);
  for (const fine of ['abc', 'BoredPlayer', 'Classic', 'Nigeria', 'Spice', 'assassin', 'Scunthorpe'])
    assert.equal(handleNameError(fine), '', 'keeps ' + fine);
  assert.equal(safeHandle('n*gga'), 'Bored player');
  assert.equal(safeHandle('n1gger'), 'Bored player');
  assert.equal(safeHandle('{nul}'), 'Bored player');
  assert.equal(safeHandle(''), 'Bored player');
  assert.equal(safeHandle('Ada'), 'Ada');
});

test('a short ASCII signup name still gets a profile with a valid handle', async () => {
  const storage = new MemoryStorage();
  storage.setItem('bored.session', JSON.stringify({
    access_token: 'tok', refresh_token: 'ref', expires_at: 9999999999,
    user: { id: 'short-1', is_anonymous: false, email: 'em@test.invalid',
      user_metadata: { display_name: 'EM' } }
  }));
  const readStored = (key, fallback) => JSON.parse(storage.getItem(key) || 'null') || fallback;
  const writeStored = (key, value) => { storage.setItem(key, JSON.stringify(value)); return true; };
  const removeStored = key => storage.removeItem(key);
  const saved = [];
  const request = async (url, options) => {
    if (url.startsWith('/rest/v1/profiles?select=handle&id=eq.')) return [];
    if (url === '/rest/v1/rpc/set_handle') {
      saved.push(options.body.p_handle);
      return options.body.p_handle;
    }
    throw Error('unexpected endpoint ' + url);
  };
  const auth = moduleUnderTest('src/hub/backend.js', ['ensureProfile', 'getHandle'], {
    readStored, writeStored, removeStored, request
  });
  assert.equal(await auth.ensureProfile(), 'EM_');
  assert.equal(auth.getHandle(), 'EM_');
  assert.deepEqual(saved, ['EM_']);
});

test('Paper Minecraft world bridge accepts only its player and current Bored account', () => {
  const source = fs.readFileSync(path.join(root, 'src/games/content/paper-minecraft.html'), 'utf8')
    .match(/<script>([\s\S]*?)<\/script>/)[1];
  const localStorage = new MemoryStorage();
  localStorage.setItem('bored.player.active', 'user:alice');
  const sent = [], handlers = {};
  const child = { postMessage: (message, origin) => sent.push({ message, origin }) };
  const frame = { contentWindow: child }, status = {};
  const window = {}, parent = {};
  const document = { baseURI: 'https://example.com/bored/', getElementById: id => id === 'game' ? frame : status };
  new Function('localStorage','document','window','parent','addEventListener','URL',source)
    (localStorage,document,window,parent,(name,handler)=>handlers[name]=handler,URL);
  assert.equal(frame.src, 'https://example.com/bored/games/content/paper-minecraft/player.html');
  const origin='https://example.com', key='bored.paper-minecraft.save.v1';
  const post=(data,from=child,site=origin)=>handlers.message({source:from,origin:site,data});
  post({type:'pm:save',code:'wrong'}, {});
  post({type:'pm:save',code:'wrong'}, child, 'https://other.example');
  assert.equal(localStorage.getItem(key),null);
  post({type:'pm:save',code:'world-one'});
  assert.equal(localStorage.getItem(key),'world-one');
  assert.equal(sent.at(-1).message.ok,true);
  post({type:'pm:ready'});
  assert.equal(sent.at(-1).message.code,'world-one');
  post({type:'pm:save',code:' '.repeat(10)});
  assert.equal(localStorage.getItem(key),'world-one');
  localStorage.setItem('bored.player.active','user:bob');
  localStorage.setItem(key,'world-two');
  handlers.storage({key:'bored.player.active'});
  post({type:'pm:save',code:'world-one-overwrite'});
  assert.equal(localStorage.getItem(key),'world-two');
  post({type:'pm:ready'});
  assert.equal(sent.at(-1).message.type,'pm:account-changed');
});

test('Paper Minecraft preserves the finished code before the original encoder clears its list', () => {
  const source=fs.readFileSync(path.join(root,'src/games/content/paper-minecraft/player.html'),'utf8');
  const id='bored-paper-minecraft-completed-code-v1';
  const original={opcode:'data_addtolist',next:'clear',parent:'prev',
    fields:{LIST:['_SAVE_LIST','list']},inputs:{ITEM:[3,[13,'FULL_HACK','full'],[10,'']]}};
  const target={name:'Save Game',variables:{},blocks:{original,clear:{opcode:'data_deleteoflist',parent:'original'}}};
  const install=new Function('CAPTURE_ID',source.slice(source.indexOf('function installCapture('),source.indexOf('// Fetch original assets'))+'\nreturn installCapture')(id);
  install({targets:[target]});
  assert.equal(original.next,id);
  assert.equal(target.blocks[id].next,'clear');
  assert.equal(target.blocks.clear.parent,id);
  assert.deepEqual(target.blocks[id].inputs.VALUE,original.inputs.ITEM);
  assert.deepEqual(target.variables[id],['Bored completed save code','']);
  assert.throws(()=>install({targets:[target]}),/Unexpected save encoder/);
});

test('Paper Minecraft manual world recovery uses account storage and confirms replacement', () => {
  const source=fs.readFileSync(path.join(root,'src/games/content/paper-minecraft.html'),'utf8').match(/<script>([\s\S]*?)<\/script>/)[1];
  const localStorage=new MemoryStorage();
  localStorage.setItem('bored.player.active','user:alice');
  let approved=false;
  const window={confirm:()=>approved},parent={};
  const handlers={},sent=[];
  const elements=Object.fromEntries(['game','save-status','world-code','world-tools','store-code','copy-code','show-code'].map(id=>[id,{}]));
  elements.game.contentWindow={postMessage:message=>sent.push(message)};
  const document={baseURI:'https://example.com/bored/',getElementById:id=>elements[id]};
  new Function('localStorage','document','window','parent','addEventListener','URL',source)
    (localStorage,document,window,parent,(name,handler)=>handlers[name]=handler,URL);
  const key='bored.paper-minecraft.save.v1';
  elements['world-code'].value='world-one';
  elements['store-code'].onclick();
  assert.equal(localStorage.getItem(key),'world-one');
  assert.equal(sent.at(-1).code,'world-one');
  elements['world-code'].value='world-two';
  elements['store-code'].onclick();
  assert.equal(localStorage.getItem(key),'world-one');
  approved=true;
  elements['store-code'].onclick();
  assert.equal(localStorage.getItem(key),'world-two');
  elements['world-code'].value='';
  elements['show-code'].onclick();
  assert.equal(elements['world-code'].value,'world-two');
  localStorage.setItem('bored.player.active','user:bob');
  handlers.storage({key:'bored.player.active'});
  assert.equal(elements['world-code'].value,'');
  elements['show-code'].onclick();
  assert.equal(elements['world-code'].value,'');
});

test('leaving a game drains a save queued during another cloud push without a new delay', async () => {
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  const source = main.slice(main.indexOf('let cloudTimer = 0;'), main.indexOf('// Game frames write their own storage'));
  let account = 'first', save = 'earlier', release;
  const sent = [], timers = new Map();
  let next = 0;
  const clock = (fn, delay) => { timers.set(++next, { fn, delay }); return next; };
  const { requestGameStoragePush, flushCloudPush } = new Function(
    'activePlayerId', 'activePlayerScope', 'backendReady', 'getSession', 'setTimeout', 'clearTimeout', 'pushStorage',
    source + '\nreturn { requestGameStoragePush, flushCloudPush };'
  )(() => account, () => 'user:' + account, () => true, () => ({ user: { id: account } }),
    clock, id => timers.delete(id), async () => {
      sent.push([account, save]);
      if (sent.length === 1) await new Promise(resolve => { release = resolve; });
    });
  requestGameStoragePush();
  const first = flushCloudPush();
  save = 'latest';
  requestGameStoragePush();
  const closeSave = flushCloudPush();
  release();
  await Promise.all([first, closeSave]);
  assert.deepEqual(sent, [['first', 'earlier'], ['first', 'latest']]);
  assert.equal(timers.size, 0);
});
require('./duck-life-storage.test.cjs');
