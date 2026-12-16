// The hub's side of a live game: the session that sits between one game screen and the room (order, retries,
// polling when Realtime is down, presence, the lobby), and the player that carries it into the game's iframe.
// The room is an in-memory stand-in for bt_live_rpc; the real one is tested on Postgres in together-live.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const OWNER = 'user-owner';
// The hub reads its session from localStorage at import, so give it one before it loads.
globalThis.localStorage = {
  data: { 'bored.session': JSON.stringify({ access_token: 'a', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: OWNER, is_anonymous: false } }) },
  getItem(k) { return k in this.data ? this.data[k] : null; }, setItem(k, v) { this.data[k] = String(v); }, removeItem(k) { delete this.data[k]; }
};
const hub = () => import(pathToFileURL(path.join(__dirname, '../src/hub/together-live.js')).href);
const wait = ms => new Promise(done => setTimeout(done, ms));
async function until(check, ms = 3000, label = 'condition') {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (check()) return; await wait(5); }
  throw new Error('Timed out waiting for ' + label);
}
const FAST = { every: { lobby: 15, fallback: 15, heartbeat: 40, presence: 60 } };

// bt_live_rpc, in memory: just enough of the room to drive the session.
function room(extra = {}) {
  const r = Object.assign({
    id: 'room-1', status: 'lobby', head: 0, round: 1, actions: [], snapshot: null, timer: 0, calls: [], requests: new Map(),
    config: { cpus: 1 }, start: null, host: OWNER,
    seats: [{ seat: 0, user: OWNER, handle: 'Me', state: 'joined', civ: null, controller: 'human', online: true, away: 0 },
            { seat: 1, user: 'user-friend', handle: 'Friend', state: 'invited', civ: null, controller: 'human', online: true, away: 3 }],
    fail: [], lose: 0, latency: 0, pings: [], pingHead: 0
  }, extra);
  const game = () => ({ id: r.id, game: 'ashcrown', host: r.host, status: r.status, config: r.config, start: r.start, timer: r.timer, head: r.head,
    round: r.round, round_age: 1, winner: r.winner == null ? null : r.winner, me: 0, seats: r.seats.map(s => Object.assign({}, s)),
    snapshot: r.snapshot ? { round: r.snapshot.round, seq: r.snapshot.seq, hash: r.snapshot.hash } : null, capacity: r.capacity, code: r.code });
  const sync = (after, limit) => ({ id: r.id, status: r.status, head: r.head, round: r.round, round_age: 2, timer: r.timer, winner: null,
    actions: r.actions.filter(a => a.seq > after).slice(0, limit).map(a => Object.assign({}, a)),
    seats: r.seats.map(s => ({ seat: s.seat, controller: s.controller, online: s.online, away: s.away })) });
  r.add = (seat, type, args = {}) => { const a = { seq: ++r.head, seat, type, args }; r.actions.push(a); return a; };
  r.rpc = async (action, args) => {
    r.calls.push({ action, args });
    if (r.latency) await wait(r.latency);
    const failure = r.fail.shift();
    if (failure) { const e = new Error(failure.message || 'Failed to fetch'); if (failure.status) e.status = failure.status; throw e; }
    if (args.id !== r.id) throw Object.assign(new Error('That live game was not found.'), { status: 400 });
    switch (action) {
      case 'game': return game();
      case 'join': r.seats[0].state = 'joined'; return game();
      case 'lobby_set': if (args.config) r.config = args.config; if ('ready' in args) r.seats[0].state = args.ready ? 'ready' : 'joined'; if ('civ' in args) r.seats[0].civ = args.civ; return game();
      case 'start': r.status = 'active'; r.start = { seats: [] }; return game();
      case 'leave_lobby': r.status = 'cancelled'; return game();
      case 'new_code': r.code = 'N' + (r.codes = (r.codes || 0) + 1) + 'XXXX'; return game();
      case 'kick': r.seats = r.seats.filter(s => s.seat !== args.seat); return game();
      case 'sync': case 'heartbeat': return sync(args.after || 0, action === 'heartbeat' ? 0 : args.limit || 500);
      case 'load': return { snapshot: r.snapshot };
      case 'snapshot': r.snapshot = r.snapshot || { round: args.round, seq: args.seq, hash: args.hash, state: args.state }; return { stored: true };
      case 'ping': { const p = { id: ++r.pingHead, seat: 0, x: args.x, y: args.y }; r.pings.push(p); return { id: p.id }; }
      case 'pings': return { pings: r.pings.filter(p => p.id > (args.after || 0)), head: r.pingHead };
      case 'report': return { ok: true, desync: !!r.desync };
      // The server ends a game once enough humans have said so (r.claimsNeeded, 1 unless a test says otherwise).
      case 'finish': r.claims = (r.claims || 0) + 1; if (r.claims >= (r.claimsNeeded || 1)) { r.status = 'completed'; r.winner = args.winner; } return game();
      case 'send': {
        if (r.requests.has(args.request_id)) return { seq: r.requests.get(args.request_id), duplicate: true, head: r.head };
        if (args.type === 'bad') throw Object.assign(new Error('Invalid action.'), { status: 400 });
        const a = r.add(0, args.type, args.args);
        r.requests.set(args.request_id, a.seq);
        if (r.lose > 0) { r.lose -= 1; throw new Error('Failed to fetch'); }   // applied, but the answer never arrived
        return { seq: a.seq, duplicate: false, head: r.head };
      }
      default: throw new Error('Unknown operation.');
    }
  };
  return r;
}

// Realtime, in memory: a handle the test can open, close and push through.
function socket() {
  const s = { opened: 0, closed: 0, onChange: null, onState: null, reconnects: 0 };
  s.subscribe = options => {
    s.options = options; s.onChange = options.onChange; s.onState = options.onState; s.opened += 1;
    return { close() { s.closed += 1; }, reconnect() { s.reconnects += 1; }, isOpen: () => !!s.up };
  };
  s.open = () => { s.up = true; s.onState(true); };
  s.down = () => { s.up = false; s.onState(false, 'down'); };
  return s;
}

async function session(t, r, { sock = null, extra = {} } = {}) {
  const { createLiveSession } = await hub();
  const events = [];
  const s = createLiveSession(Object.assign({
    id: r.id, owner: OWNER, rpc: r.rpc, subscribe: sock ? sock.subscribe : null, emit: e => events.push(e),
    exit: () => events.push({ event: 'exited' }), reload: round => events.push({ event: 'reloaded', round }), notify: text => events.push({ event: 'notice', text }),
    intervals: FAST, uuid: (() => { let n = 0; return () => 'req-' + (++n); })()
  }, extra));
  t.after(() => s.stop());
  s.events = events;
  s.log = () => events.filter(e => e.event === 'actions').flatMap(e => e.actions.map(a => a.seq));
  return s;
}

test('a lobby: an invited seat is joined on opening, the host flag is right, changes arrive, quiet reads do not', async t => {
  const r = room(); r.seats[0].state = 'invited'; r.host = 'user-friend';
  const s = await session(t, r);
  const hello = await s.call('hello', {});
  assert.equal(hello.game.status, 'lobby');
  assert.equal(hello.host, false);
  assert.equal(r.seats[0].state, 'joined', 'opening the game joins the invited seat');
  assert.ok(r.calls.some(c => c.action === 'join'));
  assert.equal(hello.snapshot, null);
  assert.deepEqual(hello.actions, []);
  await wait(80);
  assert.equal(s.events.filter(e => e.event === 'game').length, 0, 'nothing changed, so nothing is announced');
  r.seats[1].state = 'ready'; r.seats[1].civ = 'tide';
  await until(() => s.events.some(e => e.event === 'game'), 2000, 'the lobby change');
  assert.equal(s.events.find(e => e.event === 'game').game.seats[1].civ, 'tide');
  const before = s.events.length;
  r.seats[1].away = 40; r.round = 1;   // seconds and clocks alone are not news
  await wait(80);
  assert.equal(s.events.length, before);
});

test('lobby calls reach the room as the lobby_set, start and leave_lobby actions', async t => {
  const r = room();
  const s = await session(t, r);
  await s.call('hello', {});
  await s.call('lobby', { config: { cpus: 2 }, civ: 'ember', ready: true });
  assert.deepEqual(r.calls.find(c => c.action === 'lobby_set').args, { id: 'room-1', config: { cpus: 2 }, civ: 'ember', ready: true });
  assert.equal(r.seats[0].state, 'ready');
  const started = await s.call('start', {});
  assert.equal(started.status, 'active');
  const l = room(); const s2 = await session(t, l);
  await s2.call('hello', {});
  assert.equal((await s2.call('leave', {})).status, 'cancelled');
  await assert.rejects(s2.call('bogus', {}), /Unknown operation/);
});

test('room codes: new code and remove reach the room, a changed code or capacity is lobby news, and being removed is told once', async t => {
  const r = room({ code: 'ABC234', capacity: 3 });
  const s = await session(t, r);
  const hello = await s.call('hello', {});
  assert.equal(hello.game.code, 'ABC234', 'the code is the room’s, as the server sent it');
  const fresh = await s.call('new-code', {});
  assert.deepEqual(r.calls.find(c => c.action === 'new_code').args, { id: 'room-1' });
  assert.equal(fresh.code, 'N1XXXX');
  // The poll sees a code or a capacity change (another screen of the host) as news.
  await wait(60);
  const before = s.events.filter(e => e.event === 'game').length;
  r.code = 'ZZZ999';
  await until(() => s.events.filter(e => e.event === 'game').length > before, 2000, 'the new code');
  assert.equal(s.events.filter(e => e.event === 'game').at(-1).game.code, 'ZZZ999');
  r.capacity = 4;
  await until(() => s.events.filter(e => e.event === 'game').at(-1).game.capacity === 4, 2000, 'the new capacity');
  // Remove: a seat number, checked here, and the room's answer comes back.
  const out = await s.call('kick', { seat: 1 });
  assert.deepEqual(r.calls.find(c => c.action === 'kick').args, { id: 'room-1', seat: 1 });
  assert.deepEqual(out.seats.map(x => x.seat), [0]);
  const calls = r.calls.length;
  for (const seat of [-1, 8, 1.5, 'x', undefined, null]) await assert.rejects(s.call('kick', { seat }), /Nobody to remove/);
  assert.equal(r.calls.length, calls, 'nothing was sent for those');
  // When the host removes this screen's player, the poll is refused and the page is told, once.
  const r2 = room({ code: 'ABC234' });
  const s2 = await session(t, r2);
  await s2.call('hello', {});
  r2.fail.push({ message: 'You are not in this game.', status: 403 });
  await until(() => s2.events.some(e => e.event === 'removed'), 2000, 'the removal');
  const polls = r2.calls.filter(c => c.action === 'game').length;
  await wait(80);
  assert.equal(s2.events.filter(e => e.event === 'removed').length, 1);
  assert.equal(r2.calls.filter(c => c.action === 'game').length, polls, 'and it stops asking');
  // Any other failure is just a missed look: the lobby keeps trying and says nothing.
  const r3 = room();
  const s3 = await session(t, r3);
  await s3.call('hello', {});
  r3.fail.push({ message: 'Failed to fetch' }, { message: 'Server error', status: 500 }, { message: 'Too many requests. Please try again later.', status: 400 });
  await wait(120);
  assert.ok(!s3.events.some(e => e.event === 'removed'));
});

test('opening a running game gives the newest snapshot and exactly the actions after it, then the rest in order', async t => {
  const r = room({ status: 'active' });
  for (let i = 0; i < 7; i++) r.add(i % 2, 'end-turn');
  r.snapshot = { round: 3, seq: 4, hash: 'abc12345', state: { turn: 3 } };
  const s = await session(t, r);
  const hello = await s.call('hello', {});
  assert.deepEqual(hello.snapshot, r.snapshot);
  assert.deepEqual(hello.actions.map(a => a.seq), [5, 6, 7]);
  assert.equal(hello.host, true);
  assert.deepEqual(hello.presence.seats.map(x => x.seat), [0, 1]);
  assert.ok(s.state().active);
  r.add(1, 'move', { a: 1 });
  await until(() => s.log().length === 1, 2000, 'the next action by polling');
  assert.deepEqual(s.log(), [8]);
});

test('with no snapshot the whole log is replayed; a long log is read in pages', async t => {
  const r = room({ status: 'active' });
  for (let i = 0; i < 2300; i++) r.add(0, 'tick');
  const s = await session(t, r);
  const hello = await s.call('hello', {});
  assert.equal(hello.snapshot, null);
  assert.equal(hello.actions.length, 2300);
  assert.ok(hello.actions.every((a, i) => a.seq === i + 1));
  assert.ok(r.calls.filter(c => c.action === 'sync').length >= 3, 'read in pages of 1000');
});

test('Realtime rows are delivered once and in order: duplicates dropped, early ones held, gaps filled from the server', async t => {
  const r = room({ status: 'active' });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  sock.open();
  const a1 = r.add(1, 'x'), a2 = r.add(1, 'y'), a3 = r.add(0, 'z');
  // Seq 3 arrives before 1 and 2, then 2 twice, then 1: delivered 1, 2, 3 once each.
  sock.onChange(Object.assign({ game_id: r.id, request_id: 'q' }, a3));
  await wait(30);
  assert.equal(s.log().length === 0 || s.log().join() === '1,2,3', true);
  sock.onChange(a2); sock.onChange(a2); sock.onChange(a1);
  await until(() => s.log().length >= 3, 2000, 'all three');
  assert.deepEqual(s.log(), [1, 2, 3]);
  // A row Realtime never sends: the next one shows the hole and the session fetches the missing one itself.
  const a4 = r.add(0, 'lost'), a5 = r.add(1, 'seen');
  sock.onChange(a5);
  await until(() => s.log().length === 5, 2000, 'the gap to be filled');
  assert.deepEqual(s.log(), [1, 2, 3, 4, 5]);
  assert.equal(a4.seq, 4);
  // Strings from the wire are normalised.
  const a6 = r.add(0, 'wire');
  sock.onChange({ seq: String(a6.seq), seat: '0', type: 'wire', args: '{"k":2}' });
  await until(() => s.log().length === 6);
  assert.deepEqual(s.events.filter(e => e.event === 'actions').flatMap(e => e.actions).pop(), { seq: 6, seat: 0, type: 'wire', args: { k: 2 } });
});

test('with the socket up the log is not polled; down, it is read every tick; coming back reads it once', async t => {
  const r = room({ status: 'active' });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  sock.open();
  await wait(30);
  const syncs = () => r.calls.filter(c => c.action === 'sync').length;
  const base = syncs();
  await wait(100);
  assert.equal(syncs(), base, 'a healthy socket means no polling');
  sock.down();
  r.add(1, 'while-down');
  await until(() => s.log().length === 1, 2000, 'polling to pick it up');
  r.add(1, 'again');
  sock.open();
  await until(() => s.log().length === 2, 2000, 'a catch-up on reconnect');
  const idle = syncs();
  await wait(100);
  assert.equal(syncs(), idle, 'polling stops once the socket is back');
});

test('the heartbeat notices an action Realtime dropped even while the socket looks fine', async t => {
  const r = room({ status: 'active' });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  sock.open();
  r.add(1, 'silent');   // no push for it
  await until(() => s.log().length === 1, 2000, 'the heartbeat to see the head move');
  assert.ok(r.calls.some(c => c.action === 'heartbeat'));
});

test('sending: an answer that never arrives is retried with the same request and lands once', async t => {
  const r = room({ status: 'active' });
  const s = await session(t, r, { extra: { timers: { setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 5)) } } });
  await s.call('hello', {});
  r.fail.push({});   // the first try never reaches the room
  r.lose = 1;        // the second lands, but its answer is lost
  const out = await s.call('send', { type: 'move', args: { to: [1, 2] } });
  assert.equal(out.seq, 1);
  assert.equal(out.duplicate, true, 'a retry is answered with the number it already has');
  assert.equal(r.actions.length, 1, 'one action, not three');
  const sends = r.calls.filter(c => c.action === 'send');
  assert.equal(sends.length, 3);
  assert.equal(new Set(sends.map(c => c.args.request_id)).size, 1);
  // Each separate action gets its own request id.
  await s.call('send', { type: 'move', args: {} });
  assert.equal(new Set(r.calls.filter(c => c.action === 'send').map(c => c.args.request_id)).size, 2);
  // And it comes back through the log, in order, once.
  await until(() => s.log().length === 2, 2000, 'both actions back');
  assert.deepEqual(s.log(), [1, 2]);
});

test('a refusal is not retried and reaches the page as an error', async t => {
  const r = room({ status: 'active' });
  const s = await session(t, r);
  await s.call('hello', {});
  await assert.rejects(s.call('send', { type: 'bad', args: {} }), /Invalid action/);
  assert.equal(r.calls.filter(c => c.action === 'send').length, 1);
  await assert.rejects(s.call('send', {}), /Nothing to send/);
});

test('presence: seats, the round clock and the timer reach the page, on change and on every heartbeat', async t => {
  const r = room({ status: 'active', timer: 60 });
  const s = await session(t, r);
  await s.call('hello', {});
  await until(() => s.events.some(e => e.event === 'presence'), 2000, 'a heartbeat');
  const first = s.events.find(e => e.event === 'presence');
  assert.equal(first.timer, 60);
  assert.equal(first.round, 1);
  assert.deepEqual(first.seats.map(x => [x.seat, x.online, x.controller]), [[0, true, 'human'], [1, true, 'human']]);
  const count = () => s.events.filter(e => e.event === 'presence').length;
  const n = count();
  r.seats[1].online = false; r.seats[1].away = 30;
  await until(() => count() > n, 2000, 'the change');
  assert.equal(s.events.filter(e => e.event === 'presence').pop().seats[1].online, false);
});

test('the connection: two failures in a row say offline, one success says online again, and nothing is lost', async t => {
  const r = room({ status: 'active' });
  const s = await session(t, r);
  await s.call('hello', {});
  r.fail.push({}, {}, {});
  await until(() => s.events.some(e => e.event === 'net' && e.online === false), 2000, 'offline');
  await until(() => s.events.some(e => e.event === 'net' && e.online === true), 2000, 'online');
  r.add(1, 'after');
  await until(() => s.log().length === 1, 2000);
  assert.deepEqual(s.log(), [1]);
});

test('report, snapshot and finish go to the room; finishing stops the timers', async t => {
  const r = room({ status: 'active' });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  assert.deepEqual(await s.call('report', { round: 2, hash: 'deadbeef' }), { ok: true, desync: false });
  r.desync = true;
  assert.equal((await s.call('report', { round: 2, hash: 'cafe0001' })).desync, true);
  await s.call('snapshot', { round: 2, seq: 0, hash: 'deadbeef', state: { turn: 2 } });
  assert.equal(r.snapshot.round, 2);
  await s.call('finish', { winner: 1, why: 'conquest' });
  assert.equal(r.status, 'completed');
  assert.equal(sock.closed, 1, 'the socket is let go');
  const beats = () => r.calls.filter(c => c.action === 'heartbeat').length;
  const n = beats();
  await wait(120);
  assert.equal(beats(), n, 'no more heartbeats once it is over');
});

test('a finish claim that does not end the game leaves the room open; the claim that does stops the timers', async t => {
  const r = room({ status: 'active', claimsNeeded: 2 });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  assert.equal((await s.call('finish', { winner: 1, why: 'conquest' })).status, 'active');
  await wait(100);
  assert.equal(sock.closed, 0, 'one claim: the socket stays');
  const beats = () => r.calls.filter(c => c.action === 'heartbeat').length;
  const n = beats();
  await wait(120);
  assert.ok(beats() > n, 'and the heartbeat goes on');
  assert.equal((await s.call('finish', { winner: 1, why: 'conquest' })).status, 'completed');
  assert.equal(sock.closed, 1);
});

test('reload is limited to three a couple of minutes; resync rewinds to what the page has; exit closes the screen', async t => {
  let now = 1000000;
  const r = room({ status: 'active' });
  for (let i = 0; i < 5; i++) r.add(0, 'a');
  const s = await session(t, r, { extra: { clock: () => now } });
  await s.call('hello', {});
  for (let i = 0; i < 4; i++) await s.call('reload', { round: i + 2 });
  await wait(100);
  assert.equal(s.events.filter(e => e.event === 'reloaded').length, 3);
  assert.equal(s.events.filter(e => e.event === 'notice').length, 1);
  now += 130000;
  await s.call('reload', { round: 9 });
  await wait(100);
  assert.equal(s.events.filter(e => e.event === 'reloaded').length, 4, 'allowed again later');
  // The page says it only has up to action 2: everything after it is sent again.
  await s.call('resync', { after: 2 });
  await until(() => s.log().join() === '3,4,5', 2000, 'the resend');
  await s.call('exit', {});
  await until(() => s.events.some(e => e.event === 'exited'));
});

test('a stopped session answers nothing and polls nothing', async t => {
  const r = room({ status: 'active' });
  const s = await session(t, r);
  await s.call('hello', {});
  s.stop();
  await assert.rejects(s.call('game', {}), /closed/);
  const n = r.calls.length;
  await wait(100);
  assert.equal(r.calls.length, n);
});

test('the player: the bridge is put in the document once, and only the right sender on the right channel is heard', async t => {
  const { createLivePlayer, createLiveSession } = await hub();
  globalThis.window = { addEventListener() {}, removeEventListener() {} };
  globalThis.document = { hidden: false, addEventListener() {}, removeEventListener() {} };
  const r = room({ status: 'active' });
  const posts = [];
  const frame = { contentWindow: { postMessage: (m, to) => posts.push([m, to]) } };
  const state = { exited: 0, closed: 0 };
  const player = createLivePlayer({ game: { id: r.id, game: 'ashcrown' }, owner: OWNER, frame, close: () => state.closed++, onExit: () => state.exited++, reload() {}, notify() {},
    deps: { rpc: r.rpc, subscribe: () => ({ close() {}, reconnect() {}, isOpen: () => false }) } });
  t.after(() => { try { player.dispose(); } catch (e) { /* already */ } });
  assert.equal(player.mode, 'live');
  assert.equal(player.isOwner(), true);
  const html = player.document('<!doctype html><html><head><title>x</title></head><body></body></html>');
  assert.equal((html.match(/__boredLive/g) || []).length, 1);
  assert.ok(html.indexOf('__boredLive') < html.indexOf('<title>'), 'in the head, before the game script');
  const channel = /\(\.\.\.\["([0-9a-f-]{36})"\]\)/.exec(html)[1];
  // The game's side: run the injected script in a bare context with a fake parent and listener list.
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const outbox = [], listeners = [];
  const parent = { postMessage: (m, to) => outbox.push(m) };
  const context = vm.createContext({ parent, window: {}, addEventListener: (type, fn) => listeners.push(fn), Promise, Map, Error });
  vm.runInContext(script, context);
  const bridge = context.window.__boredLive;
  const answer = bridge.call('game', {});
  assert.equal(outbox[0].type, 'bored:live-call');
  assert.equal(outbox[0].channel, channel);
  assert.equal(outbox[0].op, 'game');
  // The hub side answers the call it received.
  await player.message({ source: frame.contentWindow, data: outbox[0] });
  const reply = posts.find(p => p[0].type === 'bored:live-result');
  assert.equal(reply[0].channel, channel);
  assert.equal(reply[0].result.id, r.id);
  // The page hears it only from its parent and on its channel.
  listeners[0]({ source: {}, data: reply[0] });
  listeners[0]({ source: parent, data: Object.assign({}, reply[0], { channel: 'other' }) });
  let settled = false; answer.then(() => { settled = true; });
  await wait(10);
  assert.equal(settled, false, 'a stranger or a wrong channel cannot answer');
  listeners[0]({ source: parent, data: reply[0] });
  assert.equal((await answer).id, r.id);
  // Events pushed before the game calls on() are kept for it.
  listeners[0]({ source: parent, data: { type: 'bored:live-event', channel, event: { event: 'net', online: false } } });
  const heard = [];
  bridge.on(e => heard.push(e));
  assert.deepEqual(heard, [{ event: 'net', online: false }]);
  listeners[0]({ source: parent, data: { type: 'bored:live-event', channel, event: { event: 'net', online: true } } });
  assert.equal(heard.length, 2);
  // The hub ignores a message from another window or on another channel, and a failure comes back as an error.
  const before = posts.length;
  await player.message({ source: {}, data: { type: 'bored:live-call', channel, id: 9, op: 'game', payload: {} } });
  await player.message({ source: frame.contentWindow, data: { type: 'bored:live-call', channel: 'x', id: 9, op: 'game', payload: {} } });
  assert.equal(posts.length, before);
  await player.message({ source: frame.contentWindow, data: { type: 'bored:live-call', channel, id: 10, op: 'nope', payload: {} } });
  assert.match(posts.pop()[0].error, /Unknown operation/);
  // exit closes the screen through the hub; disposing tells the list.
  await player.message({ source: frame.contentWindow, data: { type: 'bored:live-call', channel, id: 11, op: 'exit', payload: {} } });
  await until(() => state.closed === 1);
  player.dispose();
  assert.equal(state.exited, 1);
  assert.equal(player.isOwner(), false);
  await player.message({ source: frame.contentWindow, data: { type: 'bored:live-call', channel, id: 12, op: 'game', payload: {} } });
  assert.ok(!posts.some(p => p[0].id === 12), 'a disposed player answers nothing');
  void createLiveSession;
});

test('only a live game can be opened live', async () => {
  const { createLivePlayer, TOGETHER_LIVE, LIVE_DEFAULTS } = await hub();
  assert.deepEqual(Object.keys(TOGETHER_LIVE), ['ashcrown', 'shotgun-roulette', 'magma-storm', 'pokedoku']);
  assert.deepEqual(TOGETHER_LIVE['shotgun-roulette'], { min: 2, max: 4 });
  assert.throws(() => createLivePlayer({ game: { id: 'x', game: 'chess' }, owner: OWNER, frame: {}, close() {}, onExit() {}, reload() {}, notify() {} }), /not available live/);
  assert.equal(LIVE_DEFAULTS.timer, 0);
  assert.equal(LIVE_DEFAULTS.unjoined, 'cpu');
});

// 5.1 co-op map pings: not actions, so they never enter the log, and a room that is not co-op has none.
const pingsHeard = s => s.events.filter(e => e.event === 'ping').map(e => [e.seat, e.x, e.y]);

test('co-op pings, polled: a late screen does not replay old ones, new ones arrive once, and the log is left alone', async t => {
  const r = room({ status: 'active', config: { cpus: 1, mode: 'coop' } });
  r.pings.push({ id: 1, seat: 1, x: 2, y: 2 }); r.pingHead = 1;   // from before this screen opened
  const s = await session(t, r);
  await s.call('hello', {});
  await until(() => r.calls.some(c => c.action === 'pings'), 2000, 'the first poll');
  await wait(60);
  assert.deepEqual(pingsHeard(s), [], 'a ping from before the screen opened is not shown late');
  assert.deepEqual(r.calls.find(c => c.action === 'pings').args, { id: 'room-1' }, 'the first read only learns where the pings stand');
  r.pings.push({ id: 2, seat: 1, x: 5, y: 6 }, { id: 3, seat: 1, x: 7, y: 1 }); r.pingHead = 3;
  await until(() => pingsHeard(s).length === 2, 2000, 'the new pings');
  assert.deepEqual(pingsHeard(s), [[1, 5, 6], [1, 7, 1]], 'in order');
  await wait(80);
  assert.deepEqual(r.calls.filter(c => c.action === 'pings').pop().args, { id: 'room-1', after: 3 }, 'and each poll asks only for what is after the last one');
  assert.equal(pingsHeard(s).length, 2, 'not twice');
  assert.deepEqual(s.log(), [], 'the action log saw nothing');
  assert.equal(r.head, 0);
  // A failed poll is only tried again.
  r.fail.push({ message: 'Failed to fetch' });
  r.pings.push({ id: 4, seat: 1, x: 9, y: 9 }); r.pingHead = 4;
  await until(() => pingsHeard(s).length === 3, 2000, 'a ping after a failed poll');
});

test('co-op pings, by Realtime: the pings table is asked for, rows route by table, duplicates drop, and a healthy socket means no polling', async t => {
  const r = room({ status: 'active', config: { cpus: 1, mode: 'coop' } });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  assert.deepEqual(sock.options.changes.map(c => c.table), ['actions', 'pings']);
  assert.ok(sock.options.changes.every(c => c.schema === 'bored_live' && c.filter === 'game_id=eq.room-1'));
  sock.open();
  await wait(30);
  const polls = () => r.calls.filter(c => c.action === 'pings').length;
  const base = polls();
  const a = r.add(1, 'x');
  sock.onChange(Object.assign({ game_id: r.id, request_id: 'q' }, a), { table: 'actions' });
  sock.onChange({ id: 10, game_id: r.id, seat: 1, x: 3, y: 4, at: 'now' }, { table: 'pings' });
  sock.onChange({ id: 10, game_id: r.id, seat: 1, x: 3, y: 4, at: 'now' }, { table: 'pings' });
  sock.onChange({ id: '11', game_id: r.id, seat: '1', x: '8', y: '2' }, { table: 'pings' });
  sock.onChange({ id: 9, seat: 1, x: 1, y: 1 }, { table: 'pings' });
  await until(() => pingsHeard(s).length === 2, 2000, 'both pings');
  assert.deepEqual(pingsHeard(s), [[1, 3, 4], [1, 8, 2]], 'once each, in order, strings from the wire made numbers, an older id ignored');
  await until(() => s.log().length === 1, 2000, 'the action');
  assert.deepEqual(s.log(), [1], 'a row of the actions table still goes to the log, and a ping row never does');
  await wait(80);
  assert.equal(polls(), base, 'no polling while the socket is up');
  for (const bad of [null, {}, { id: 'x' }, { id: 12, seat: 'a', x: 1, y: 1 }, { id: 13, seat: 1, x: 1.5, y: 1 }]) sock.onChange(bad, { table: 'pings' });
  assert.equal(pingsHeard(s).length, 2, 'rows that are not pings are dropped');
  sock.down();
  r.pings.push({ id: 14, seat: 1, x: 6, y: 6 }); r.pingHead = 14;
  await until(() => pingsHeard(s).length === 3, 2000, 'polling takes over when the socket is down');
});

test('co-op pings: a room that is not co-op has no pings and asks for none; a ping call is checked before it leaves', async t => {
  const r = room({ status: 'active', config: { cpus: 1 } });
  const sock = socket();
  const s = await session(t, r, { sock });
  await s.call('hello', {});
  assert.deepEqual(sock.options.changes.map(c => c.table), ['actions'], 'only the log');
  sock.open(); sock.down();
  await wait(80);
  assert.equal(r.calls.filter(c => c.action === 'pings').length, 0, 'no polling for pings');
  await assert.rejects(s.call('ping', { x: 3, y: 3 }), /co-op games/);
  assert.equal(r.calls.filter(c => c.action === 'ping').length, 0);
  sock.onChange({ id: 5, seat: 1, x: 3, y: 3 }, { table: 'pings' });
  assert.deepEqual(pingsHeard(s), []);
  // In a co-op room: the call goes through, with whole numbers on the map only.
  const c = room({ status: 'active', config: { cpus: 1, mode: 'coop' } });
  const t2 = await session(t, c);
  await t2.call('hello', {});
  assert.deepEqual(await t2.call('ping', { x: 4, y: 9 }), { id: 1 });
  assert.deepEqual(c.calls.find(x => x.action === 'ping').args, { id: 'room-1', x: 4, y: 9 });
  for (const bad of [{ x: -1, y: 1 }, { x: 1, y: 300 }, { x: 1.5, y: 1 }, { x: 'a', y: 1 }, {}]) await assert.rejects(t2.call('ping', bad), /Nothing to ping/);
  assert.equal(c.calls.filter(x => x.action === 'ping').length, 1, 'bad ones never reached the server');
});

test('inviting into an open lobby: members come as references, never account ids, and an invite sends the real id', async t => {
  const r = room();
  const sent = [];
  const base = r.rpc;
  r.rpc = async (action, args) => {
    if (action === 'invite') { sent.push(args); r.seats.push({ seat: 1, user: args.user, handle: 'Friend', state: 'invited', controller: 'human' }); return base('game', args); }
    return base(action, args);
  };
  const people = [{ id: OWNER, handle: 'Me' }, { id: 'user-friend', handle: 'Friend' }, { id: 'user-other', handle: 'Other' }];
  const s = await session(t, r, { extra: { together: async op => { assert.equal(op, 'people'); return people; } } });
  await s.call('hello', {});
  const members = await s.call('members', {});
  assert.deepEqual(members.map(m => m.name), ['Friend', 'Other'], 'not yourself');
  assert.ok(members.every(m => Object.keys(m).join() === 'ref,name' && !/user-/.test(m.ref)), 'only a reference and a name');
  const g = await s.call('invite', { ref: members[0].ref });
  assert.deepEqual(sent.map(a => a.user), ['user-friend']);
  assert.equal(g.seats[1].state, 'invited');
  await assert.rejects(s.call('invite', { ref: 'made-up' }), /Pick the member again/);
});

test('a timed room carries the shared start, server clock and replay action time to a new frame', async t => {
  const r = room({ status: 'active', start: { seats: [] } });
  const started = '2026-12-15T10:40:00Z', server = '2026-12-15T10:41:00Z', at = '2026-12-15T10:40:39Z';
  r.add(0, 'flip', { i: 1 }).at = at;
  const rpc = r.rpc;
  r.rpc = async (op, args) => {
    const response = await rpc(op, args);
    if (op === 'game') return { ...response, game: 'magma-storm', started_at: started };
    if (op === 'sync') return { ...response, server_now: server };
    return response;
  };
  const s = await session(t, r);
  const hello = await s.call('hello', {});
  assert.equal(hello.game.started_at, started);
  assert.equal(hello.server_now, server);
  assert.equal(hello.actions[0].at, at);
});


test('fallback synchronization backs off during server failures and recovers', async t => {
  const r = room({ status: 'active' });
  let now = 10000, failing = false, attempts = 0;
  const original = r.rpc;
  r.rpc = async (action, args) => {
    if (action === 'sync' && failing) {
      attempts++;
      throw Object.assign(new Error('backend busy'), { status: 503 });
    }
    return original(action, args);
  };
  const s = await session(t, r, { extra: { clock: () => now } });
  await s.call('hello', {});
  failing = true;
  await until(() => attempts === 1);
  await wait(100);
  assert.equal(attempts, 1, 'repeated timer ticks respect the retry deadline');
  failing = false; now += 1000;
  r.add(1, 'move');
  await until(() => s.log().includes(1));
});
