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

test('cloud merge retains independent bests, days, and favorite removals', () => {
  const { mergeCloudState } = moduleUnderTest('src/hub/cloud.js', ['mergeCloudState']);
  const merged = mergeCloudState({
    library: { favorites: ['snake', 'pong'], recent: ['snake'], favoriteEvents: {
      pong: { saved: false, at: 30 }
    } },
    bests: { snake: 12, wordle: 4, memory: 17 },
    daily: { 'a': { id: 'a' } }
  }, {
    library: { favorites: ['pong', 'tetris'], recent: ['tetris'], favoriteEvents: {
      pong: { saved: true, at: 20 }, tetris: { saved: true, at: 40 }
    } },
    bests: { snake: 8, wordle: 3, memory: 21, tetris: 10 },
    daily: { 'b': { id: 'b' } }
  });
  assert.deepEqual(merged.library.favorites.sort(), ['snake', 'tetris']);
  assert.deepEqual(merged.library.recent, ['tetris', 'snake']);
  assert.deepEqual(merged.bests, { snake: 12, wordle: 3, memory: 17, tetris: 10 });
  assert.deepEqual(Object.keys(merged.daily).sort(), ['a', 'b']);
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
  const scores = fs.readFileSync(path.join(root, 'src/hub/scores.js'), 'utf8');
  // The floor is the game's own minimum, or the board's when the game keeps
  // none itself (the native games have no snapshot to read it from).
  assert.match(scores, /Number\.isFinite\(game\.min\) \? game\.min : rule\?\.min_value/,
    'sync reads the board floor for games without one of their own');
  assert.match(scores, /score < floor/, 'sync enforces the score floor');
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
    pushPlayerState({ library: { favorites: ['snake'] }, bests: { snake: 8, wordle: 5 },
      daily: { 'one': { id: 'one' } } }),
    pushPlayerState({ library: { favorites: ['tetris'] }, bests: { snake: 18, wordle: 3 },
      daily: { 'two': { id: 'two' } } })
  ]);
  assert.deepEqual(row.data.library.favorites.sort(), ['snake', 'tetris']);
  assert.equal(row.data.bests.snake, 18);
  assert.equal(row.data.bests.wordle, 3);
  assert.deepEqual(Object.keys(row.data.daily).sort(), ['one', 'two']);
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
      row = { data: structuredClone(options.body.data), updated_at: 'v' + operations.length };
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
