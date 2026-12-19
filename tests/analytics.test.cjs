const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');
const root = path.resolve(__dirname, '..');

test('active time excludes hidden, idle, unfocused, paused, loading and clock sleep', async () => {
  const { timeSlice, cleanSnapshot, prepareAnalyticsRows } = await import('../src/hub/analytics.js');
  const state = { visible: true, focused: true, ready: true, paused: false };
  assert.deepEqual(timeSlice(1000, 2000, 0, state), { activeMs: 1000, visibleMs: 1000 });
  for (const patch of [{ visible: false }, { ready: false }]) assert.deepEqual(timeSlice(1000, 2000, 0, { ...state, ...patch }), { activeMs: 0, visibleMs: 0 });
  for (const patch of [{ focused: false }, { paused: true }]) assert.deepEqual(timeSlice(1000, 2000, 0, { ...state, ...patch }), { activeMs: 0, visibleMs: 1000 });
  assert.deepEqual(timeSlice(60000, 61000, 0, state), { activeMs: 0, visibleMs: 1000 });
  assert.deepEqual(timeSlice(59500, 60500, 0, state), { activeMs: 500, visibleMs: 1000 });
  assert.deepEqual(timeSlice(1000, 100000, 0, state), { activeMs: 2000, visibleMs: 2000 });
  assert.deepEqual(cleanSnapshot({ slug: 'snake', input: 'private words', score: 20, won: true, token: 'secret', infinite: Infinity, nested: { email: 'x' } }), { score: 20, won: true });
  assert.deepEqual(prepareAnalyticsRows([
    { _table:'product_events', id:'1', user_id:'stale-user', kind:'announcement_impression' }
  ], 'current-user'), [{ id:'1', user_id:'current-user', kind:'announcement_impression' }]);
  assert.deepEqual(prepareAnalyticsRows([
    { _table:'product_events', id:'2', user_id:'stale-user', kind:'announcement_impression' }
  ], null), [{ id:'2', user_id:null, kind:'announcement_impression' }]);
});

test('game runtime diagnostics retain type and source coordinates without private text', async () => {
  const { ANALYTICS_BRIDGE, runtimeErrorMetadata } = await import('../src/hub/analytics.js');
  const listeners = {}, received = [];
  assert.ok(ANALYTICS_BRIDGE.startsWith('<script>') && ANALYTICS_BRIDGE.endsWith('</script>'));
  vm.runInNewContext(ANALYTICS_BRIDGE.slice(8, -9), {
    addEventListener: (kind, listener) => { listeners[kind] = listener; },
    parent: { postMessage: message => received.push(message) }
  });
  listeners.error({ error: { name:'TypeError', message:'private text that must not leave the game' }, lineno:1234, colno:29 });
  listeners.unhandledrejection({ reason: { name:'ReferenceError', stack:'private stack' } });
  assert.equal(JSON.stringify(received).includes('private'), false);
  assert.deepEqual(runtimeErrorMetadata(received[0]), {
    code:'runtime', error_kind:'exception', error_name:'TypeError', line:1234, column:29
  });
  assert.deepEqual(runtimeErrorMetadata(received[1]), {
    code:'runtime', error_kind:'rejection', error_name:'ReferenceError', line:0, column:0
  });
  assert.deepEqual(runtimeErrorMetadata({ kind:'rejection', error_name:'private message', line:-5, column:999999 }), {
    code:'runtime', error_kind:'rejection', error_name:'Unknown', line:0, column:0
  });
});

test('frame telemetry bridge reports only readiness and trusted input, including opaque-origin frames', async () => {
  const { ANALYTICS_FRAME_BRIDGE } = await import('../src/hub/analytics.js');
  const messages = [], handlers = {};
  const document = {
    readyState: 'loading',
    addEventListener: (type, callback) => { handlers[type] = callback; }
  };
  assert.ok(ANALYTICS_FRAME_BRIDGE.startsWith('<script>'));
  vm.runInNewContext(ANALYTICS_FRAME_BRIDGE.slice(8, -9), {
    document, parent: { postMessage: message => messages.push(message) }
  });
  assert.deepEqual(messages, [], 'frame must not report loaded before DOM content is ready');
  handlers.DOMContentLoaded();
  handlers.pointerdown({ isTrusted: true, clientX: 42, target: { value: 'private' } });
  handlers.keydown({ isTrusted: true, key: 'private text' });
  handlers.touchstart({ isTrusted: false });
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [
    { type: 'bored:telemetry-ready' },
    { type: 'bored:telemetry-input' },
    { type: 'bored:telemetry-input' }
  ]);
});

test('scoped game analytics readers are omitted only from the games they can read', async () => {
  const { isSuppressedGame, filterGameReaderTelemetry } = await import('../src/hub/analytics-access.js');
  const { VETTEL_GAMES } = await import('../src/games/discovery.js');
  const games = VETTEL_GAMES;
  for (const slug of ['relic-song','shotgun-roulette','magma-storm','poke-center']) assert.equal(isSuppressedGame('game-reader',slug,games),true);
  const rows = [
    { id:'1', game:'ashcrown', _table:'play_events' },
    { id:'2', game:'snake', _table:'play_events' },
    { id:'3', game:'ashcrown', _table:'product_events' },
    { id:'4', game:null, _table:'product_events' },
    { id:'5', game:'risk', _table:'product_events' },
    { id:'6', game:'pokedoku', _table:'play_events' }
  ];
  assert.equal(isSuppressedGame('game-reader','ashcrown',games), true);
  assert.equal(isSuppressedGame('game-reader','poke-gacha',games), true);
  assert.equal(isSuppressedGame('game-reader','snake',games), false);
  assert.equal(isSuppressedGame('admin','ashcrown',games), false);
  assert.equal(isSuppressedGame(null,'ashcrown',games), false);
  assert.equal(isSuppressedGame('game-reader',null,games), false);
  assert.deepEqual(filterGameReaderTelemetry(rows,'game-reader',games).map(row => row.id), ['2','4','5']);
  assert.deepEqual(filterGameReaderTelemetry(rows,'admin',games), []);
  assert.deepEqual(filterGameReaderTelemetry(rows,null,games), rows);
});

test('analytics role requests are shared, cached briefly, and isolated by account and token', async () => {
  const source = fs.readFileSync(path.join(root, 'src/hub/analytics-access.js'), 'utf8')
    .replace(/^import .*;\s*$/gm, '')
    .replace(/\bexport\s+(?=(?:async\s+)?(?:function|const|let|class))/g, '');
  let session = { access_token: 'token-a', user: { id: 'account-a' } };
  const calls = [];
  const request = async (url) => {
    calls.push(url);
    assert.equal(url, '/rest/v1/rpc/my_analytics_access');
    return { admin: session.user.id === 'account-a', games: ['ashcrown'] };
  };
  const { getAnalyticsAccess } = new Function('request', 'getSession', 'freshSession',
    source + '\nreturn { getAnalyticsAccess };')
    (request, () => session, async () => session);

  const both = await Promise.all([getAnalyticsAccess(), getAnalyticsAccess()]);
  assert.equal(both[0].kind, 'admin');
  assert.deepEqual(both[1], both[0]);
  assert.equal(calls.length, 1, 'concurrent role consumers share one RPC');
  await getAnalyticsAccess();
  assert.equal(calls.length, 1, 'recent access uses in-memory cache');

  session = { access_token: 'token-b', user: { id: 'account-b' } };
  const next = await getAnalyticsAccess();
  assert.equal(next.userId, 'account-b');
  assert.equal(next.kind, 'game-reader');
  assert.equal(calls.length, 2, 'new accounts always query their own roles');

  session = { access_token: 'token-b2', user: { id: 'account-b' } };
  await getAnalyticsAccess();
  assert.equal(calls.length, 3, 'new session tokens cannot inherit stale permissions');
});

test('analytics footer routes only authorized accounts to their dashboard', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executablePath, 'Set CHROME_PATH or install Chrome');
  const site = await serve(path.join(root, 'src'));
  let browser;
  t.after(async () => { await browser?.close(); await site.close(); });
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const headers = { 'access-control-allow-origin':'*', 'access-control-allow-headers':'*', 'access-control-allow-methods':'GET, POST, OPTIONS' };
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(site.origin)) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status:204, headers });
    const url = new URL(req.url());
    const id = url.searchParams.get('user_id');
    const response = url.pathname === '/rest/v1/analytics_admins'
      ? (id === 'eq.admin-id' ? [{user_id:'admin-id'}] : [])
      : url.pathname === '/rest/v1/game_analytics_readers'
        ? (id === 'eq.penguin-id' ? [{game:'ashcrown'},{game:'pokedoku'},{game:'poke-idle'},{game:'poke-gacha'}] : [])
        : [];
    return req.respond({status:200,headers,contentType:'application/json',body:JSON.stringify(response)});
  });
  await page.goto(site.url);
  const link = '#admin-analytics-link';
  assert.equal(await page.$eval(link, node => node.hidden), true);
  for (const [userId, expected] of [
    ['admin-id','analytics.html'],
    ['penguin-id','civ-lite-analytics.html'],
    ['player-id',null]
  ]) {
    const session = {access_token:'test',refresh_token:'test',
      expires_at:Math.floor(Date.now()/1000)+3600,
      user:{id:userId,email:userId+'@example.test'}};
    await page.evaluate(data => localStorage.setItem('bored.session',JSON.stringify(data)),session);
    await page.reload();
    await page.waitForFunction(() => !!window.openGame);
    if (expected) {
      await page.waitForFunction(selector => !document.querySelector(selector).hidden,{},link);
      const destination = await page.$eval(link, node => node.getAttribute('href'));
      assert.ok(destination.endsWith(expected), 'Wrong dashboard: ' + destination);
    } else {
      await new Promise(resolve => setTimeout(resolve,250));
      assert.equal(await page.$eval(link,node => node.hidden),true);
    }
  }
});

test('only production Pages tracks, and QA URLs disable an entire session', async () => {
  const { isProductionTelemetryUrl } = await import('../src/hub/analytics.js');
  assert.equal(isProductionTelemetryUrl('https://bassdrum4.github.io/bored/'), true);
  assert.equal(isProductionTelemetryUrl('https://bassdrum4.github.io/bored/index.html'), true);
  assert.equal(isProductionTelemetryUrl('http://bassdrum4.github.io/bored/'), false);
  assert.equal(isProductionTelemetryUrl('https://bassdrum4.github.io/bored-test/'), false);
  assert.equal(isProductionTelemetryUrl('https://preview.example.org/bored/'), false);
  assert.equal(isProductionTelemetryUrl('http://localhost:3000/'), false);
  assert.equal(isProductionTelemetryUrl('http://127.0.0.1:3000/'), false);
  assert.equal(isProductionTelemetryUrl('https://bassdrum4.github.io/bored/?bored_qa=1'), false);
  assert.equal(isProductionTelemetryUrl('https://bassdrum4.github.io/bored/', true), false);
  assert.equal(isProductionTelemetryUrl('not a URL'), false);
});

test('QA browser mode survives navigation and can be explicitly switched off', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executablePath);
  const site = await serve(path.join(root, 'src'));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); await site.close(); });
  const page = await browser.newPage();
  // Exercise only the QA guard on a static, same-origin page. Requiring the
  // entire hub to boot makes this test depend on unrelated backend startup.
  const session = () => page.evaluate(async () => (await import('/hub/analytics.js')).qaSession());
  await page.goto(site.origin + '/changelog.html?bored_qa=1');
  assert.equal(await session(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('bored.analytics.qa-browser')), '1');
  await page.goto(site.origin + '/changelog.html');
  assert.equal(await session(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('bored.analytics.qa-browser')), '1');
  await page.goto(site.origin + '/changelog.html?bored_qa=off');
  assert.equal(await session(), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('bored.analytics.qa-browser')), null);
  assert.equal(await page.evaluate(() => sessionStorage.getItem('bored.analytics.qa-session')), null);
  await page.goto(site.origin + '/changelog.html');
  assert.equal(await session(), false);
});

test('retention cohorts, meaningful play, and returning visitor calculations', async () => {
  const { summarizeEngagement, excludeAdmins } = await import('../src/hub/analytics-data.js');
  const make = (day, session, kind, active=0, details={}) => ({
    session_id:session, user_id:'u1', visitor_id:'11111111-1111-4111-8111-111111111111',
    game:'snake', kind, received_at:day+'T14:00:00Z', active_ms:active, details
  });
  const events = [
    make('2026-10-05','s1','start'),
    make('2026-10-05','s1','end',65000),
    make('2026-10-12','s2','start'),make('2026-10-12','s2','end',62000)
  ];
  const visits=['2026-10-05','2026-10-12'].map((day,i)=>({
    user_id:'u1',visitor_id:'11111111-1111-4111-8111-111111111111',
    kind:'announcement_impression',received_at:day+'T13:00:00Z'
  }));
  const result=summarizeEngagement(events,visits,[{rating:5}],new Date('2026-10-21T14:00:00Z'));
  assert.equal(result.meaningful,2);
  assert.deepEqual(result.retention,{eligible:1,returned:1});
  assert.deepEqual(result.repeatGame,{eligible:1,returned:1});
  assert.equal(result.uniqueVisitors,1);
  assert.equal(result.visitorsByDay[1].returning,1);
  assert.equal(result.survey.average,5);
  const immature=summarizeEngagement(events,visits,[],new Date('2026-10-13T14:00:00Z'));
  assert.equal(immature.retention.eligible,0);
  const adminGuest={...events[0],session_id:'sx',user_id:null};
  const adminSigned={...events[1],user_id:'admin'};
  assert.deepEqual(excludeAdmins([adminGuest,adminSigned],['admin']),[]);
});

test('player growth compares a range with the previous period and avoids fake infinite growth', async () => {
  const { growthSummary } = await import('../src/hub/analytics-data.js');
  assert.deepEqual(growthSummary(120, 100), { pct: 20, text: '+20%', detail: '120 vs 100 in the previous period' });
  assert.deepEqual(growthSummary(80, 100), { pct: -20, text: '-20%', detail: '80 vs 100 in the previous period' });
  assert.deepEqual(growthSummary(100, 100), { pct: 0, text: '0%', detail: '100 vs 100 in the previous period' });
  assert.deepEqual(growthSummary(20, 0), { pct: null, text: '—', detail: 'No earlier data' });
  assert.deepEqual(growthSummary(0, 0), { pct: null, text: '—', detail: 'No players yet' });
});

test('analytics admin accounts are dropped from reported events and time', async () => {
  const { excludeAdmins } = await import('../src/hub/analytics-data.js');
  const events = [{ user_id:'admin-a' }, { user_id:'u1' }, { user_id:null }];
  assert.deepEqual(excludeAdmins(events, ['admin-a', 'admin-b']), [{ user_id:'u1' }, { user_id:null }]);
  assert.equal(excludeAdmins(events, []), events);
  assert.equal(excludeAdmins(events, undefined), events);
});

test('aggregation preserves identity, session counts, mixed games, repeat days and CSV safety', async () => {
  const { summarizeEvents, eventsCSV } = await import('../src/hub/analytics-data.js');
  const event = (id, session, user, game, kind, time, active = 0, visible = active) => ({ id, session_id: session, user_id: user, game, kind, received_at: time, active_ms: active, visible_ms: visible, details: {} });
  const events = [
    event('1','s1','u1','snake','start','2026-10-20T15:00:00Z'),
    event('2','s1','u1','snake','end','2026-10-20T15:01:00Z',30000,60000),
    event('3','s2','u1','memory','daily_complete','2026-10-21T15:01:00Z',10000),
    event('4','s3',null,'snake','error','2026-10-21T15:01:00Z',5000),
    event('5','s4',null,'snake','end','2026-10-21T15:01:00Z',2000)
  ];
  const r = summarizeEvents(events, { u1: '=malicious()' });
  assert.deepEqual(r.totals, { active: 47000, visible: 77000, sessions: 4, accounts: 1, repeatAccounts: 1, guests: 2, errors: 1, completed: 1 });
  assert.equal(r.games.find(g => g.id === 'snake').users.size, 1);
  assert.equal(r.sessions.find(s => s.id === 's2').hasStart, false);
  assert.equal(r.days.reduce((n, d) => n + d.active, 0), r.totals.active);
  assert.equal(r.hours.reduce((n, h) => n + h.active, 0), r.totals.active);
  assert.match(eventsCSV(events, { u1: '=malicious()' }), /"'=malicious\(\)"/);
});

test('browser collects real iframe sessions; opt-out, admin denial, filtering, export and mobile layout', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executablePath, 'Set CHROME_PATH or install Chrome');
  const site = await serve(path.join(root, 'src'));
  let browser;
  t.after(async () => { await browser?.close(); await site.close(); });
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(), writes = [], errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  let admin = false, flightAvailable = false, creatorAssignments = [{game:'ashcrown',creator:'vettel'}], creatorWrites = [], scopedGames = [], isCreator = false, noteAssignments = [], assignmentWrites = [];
  const fixture = [
    { id:'a', session_id:'s1', user_id:'admin-id', visitor_id:'v-admin', game:'snake', kind:'start', received_at:new Date().toISOString(), active_ms:0, visible_ms:0, details:{} },
    { id:'b', session_id:'s1', user_id:'admin-id', visitor_id:'v-admin', game:'snake', kind:'end', received_at:new Date().toISOString(), active_ms:30000, visible_ms:45000, details:{score:10,reason:'close',snapshot:{score:10}} },
    { id:'c', session_id:'s2', user_id:null, visitor_id:'v-guest', game:'memory', kind:'error', received_at:new Date().toISOString(), active_ms:5000, visible_ms:5000, details:{code:'runtime'} },
    { id:'d', session_id:'s3', user_id:'player-id', visitor_id:'v-player', game:'snake', kind:'start', received_at:new Date().toISOString(), active_ms:0, visible_ms:0, details:{} },
    { id:'e', session_id:'s3', user_id:'player-id', visitor_id:'v-player', game:'snake', kind:'end', received_at:new Date().toISOString(), active_ms:20000, visible_ms:20000, details:{score:20,reason:'close',snapshot:{score:20}} }
  ];
  // Native F-14 flights are stored in a different table and must be read
  // through the admin-only RPC, not the Bored play_events endpoint.
  const flightFixture = [
    { id:'f1', session_id:'flight-1', user_id:null, visitor_id:'00000000-0000-4000-8000-000000000001', game:'f-14',
      kind:'start', received_at:new Date().toISOString(), active_ms:0, visible_ms:0, details:{mode:'cruise',aircraft:'tomcat'} },
    { id:'f2', session_id:'flight-1', user_id:null, visitor_id:'00000000-0000-4000-8000-000000000001', game:'f-14',
      kind:'interaction', received_at:new Date().toISOString(), active_ms:0, visible_ms:0, details:{mode:'cruise',aircraft:'tomcat'} },
    { id:'f3', session_id:'flight-1', user_id:null, visitor_id:'00000000-0000-4000-8000-000000000001', game:'f-14',
      kind:'end', received_at:new Date().toISOString(), active_ms:32000, visible_ms:42000, details:{mode:'cruise',aircraft:'tomcat',outcome:'recovered'} }
  ];
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  page.on('request', req => {
    if (req.url().startsWith(site.origin)) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status:204, headers });
    if (req.url().includes('/play_events') && req.method() === 'POST') { writes.push(...[].concat(JSON.parse(req.postData()))); return req.respond({ status:201, headers, body:'' }); }
    const aggregateFixture = {
      totals: { launches:3,meaningful:1,browsers:2,active_ms:25000,error_sessions:1 },
      games: [{ game:'snake',launches:2,sessions:2,meaningful:1,browsers:1,active_ms:20000,median_active_ms:10000,errors:0 }],
      sources: [{ source:'library',launches:2,meaningful:1,active_ms:20000 }],
      ui_events: [{ kind:'favorite_change',game:'snake',surface:'library',action_name:'add',events:7,browsers:2 },
        { kind:'announcement_impression',game:null,events:12,browsers:4 },
        { kind:'library_action',game:'snake',events:100,browsers:2 },
        { kind:'game_result',game:'snake',events:101,browsers:2 },
        { kind:'bt_move',game:'chess',events:102,browsers:2 }],
      site: { visits:5,browsers:2 }
    };
    const popularityFixture = { games: [
      {game:'snake',standalone_launches:1,standalone_browsers:1,together_opens:11,matches_started:2,turns_played:35},
      {game:'memory',standalone_launches:0,standalone_browsers:0,together_opens:3,matches_started:1,turns_played:4}
    ] };
    const cohortFixture = [{ first_day:'2026-10-29',cohort:2,d1_returned:1,d7_returned:null,
      next_school:'2026-10-30',school_returned:1 }];
    // The Users tab is a separate all-time roster; staff never appear in it.
    const usersFixture = {
      totals: { users:1,new_today:1,new_7d:1,new_30d:1,active_7d:1,tracked_browsers:3,name_change_pending:0 },
      users: [{ id:'player-id',handle:'Player Two',email:'player@example.com',created_at:'2026-10-01T12:00:00Z',
        last_seen:'2026-10-02T12:00:00Z',last_sign_in_at:'2026-10-02T11:00:00Z',sessions:1,active_ms:20000,games:1,
        name_change_required:false,name_change_requested_at:null }]
    };
    if (req.url().includes('/feedback_entries') && req.url().includes('kind=eq.note')) {
      const note = {id:'note-1',created_at:'2026-11-01T12:00:00Z',user_id:'player-id',handle:'Player Two',game:'snake',
        body:'A long feedback message. '.repeat(40) + 'x'.repeat(150),status:'under_consideration',status_note:'A long private reply. '.repeat(20)};
      return req.respond({status:200, headers, contentType:'application/json', body:JSON.stringify([note])});
    }
    if (req.url().includes('/rpc/set_game_creator_v1')) {
      const assignment = JSON.parse(req.postData()); creatorWrites.push(assignment);
      creatorAssignments = creatorAssignments.filter(row => row.game !== assignment.p_game);
      if (assignment.p_creator) creatorAssignments.push({game:assignment.p_game,creator:assignment.p_creator});
      return req.respond({status:204,headers});
    }
    if (req.url().includes('/rpc/set_feedback_assignee_v1')) {
      const change = JSON.parse(req.postData()); assignmentWrites.push(change);
      noteAssignments = noteAssignments.filter(row => row.feedback_id !== change.p_id || row.creator !== change.p_creator);
      if (change.p_assigned) noteAssignments.push({feedback_id:change.p_id,creator:change.p_creator});
      return req.respond({status:204,headers});
    }
    const body = req.url().includes('/rpc/admin_feedback_assignments_v1') ? noteAssignments :
      req.url().includes('/rpc/assigned_feedback_v1') ? [{id:'manual-1',created_at:'2026-11-01T12:00:00Z',game:null,body:'Manually assigned note',status:'planned',matched_by:'assigned'}] :
      req.url().includes('/rpc/game_creators_v1') ? creatorAssignments :
      req.url().includes('/rpc/game_analytics_v1') ? {totals:{}} :
      req.url().includes('/rpc/game_feedback_v1') ? [{id:'scoped-1',created_at:'2026-11-01T12:00:00Z',body:'Feedback for '+JSON.parse(req.postData()).p_game,status:'planned',matched_by:'mention'}] :
      req.url().includes('/rpc/analytics_users_v1') ? usersFixture :
      req.url().includes('/rpc/analytics_game_popularity_v1') ? popularityFixture :
      req.url().includes('/rpc/analytics_rollup_v1') ? aggregateFixture :
      req.url().includes('/rpc/analytics_together_summary') ? {all_matches:12,organic_matches:9,organic_both_played:6,organic_completed:4,organic_moves:55,organic_turn_delay_minutes:3} :
      req.url().includes('/rpc/analytics_retention_cohorts_v1') ? cohortFixture :
      req.url().includes('/rpc/my_analytics_access') ? {admin,games:scopedGames,creator:isCreator} :
      req.url().includes('/analytics_admins') ? admin ? [{user_id:'admin-id'}] : [] : req.url().includes('/rpc/analytics_f14_events') ? flightAvailable ? flightFixture : [] : req.url().includes('/play_events') ? req.url().includes('game=eq.f-14') ? [] : fixture : req.url().includes('/profiles') ? [{id:'admin-id',handle:'Daniel'},{id:'player-id',handle:'Player Two'}] : [];
    return req.respond({status:200, headers, contentType:'application/json', body:JSON.stringify(body)});
  });
  await page.goto(site.url);
  await page.waitForFunction(() => !!window.openGame);
  await page.evaluate(() => openGame('snake'));
  await page.waitForFunction(() => document.querySelector('#frame').contentWindow.__boredSnapshot?.().slug === 'snake');
  await page.evaluate(() => { document.querySelector('#frame').contentDocument.dispatchEvent(new Event('pointerdown')); });
  await new Promise(r => setTimeout(r, 1200));
  await page.evaluate(() => closeGame());
  await page.waitForFunction(() => document.querySelector('#player').hidden);
  await new Promise(r => setTimeout(r, 200));
  // This local browser suite must not record starts, results or
  // game errors in production, even with the user's preference initially on.
  assert.equal(writes.length, 0);
  if (await page.$eval('#claim-dialog', n => n.open)) await page.click('#claim-cancel');
  await page.click('#profile-menu summary');
  await page.click('#settings-nav');
  assert.equal(await page.$eval('#analytics-enabled', n => n.checked), false);
  assert.equal(await page.$eval('#analytics-enabled', n => n.disabled), true);
  await page.evaluate(() => { openGame('memory'); closeGame(); });
  await new Promise(r => setTimeout(r,100));
  assert.equal(writes.length, 0);
  await page.goto(site.origin + '/analytics.html');
  await page.waitForFunction(() => !document.querySelector('#access').hidden);
  assert.equal(await page.$eval('#dashboard', n => n.hidden),true);
  await page.evaluate(() => localStorage.setItem('bored.session',JSON.stringify({access_token:'test',refresh_token:'test',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'admin-id'}})));
  admin = true;
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll('#totals strong').length === 10);
  await page.waitForFunction(() => [...document.querySelectorAll('#totals .analytics-stat')].some(n => n.querySelector('span')?.textContent === 'New users today' && n.querySelector('strong')?.textContent === '1'));
  // Admin play is staff activity: its two snake events never reach the report.
  assert.match(await page.$eval('#status',n=>n.textContent), /2 staff\/admin events recorded and excluded/);
  assert.equal(await page.$$eval('#person option', options => options.some(o => o.value === 'admin-id')), false);
  assert.equal(await page.$eval('#totals strong',n=>n.textContent), '25 s');
  const totals = await page.$$eval('#totals .analytics-stat', nodes => Object.fromEntries(nodes.map(n => [n.querySelector('span').textContent, n.querySelector('strong').textContent])));
  assert.equal(totals['Active time'], '25 s');
  assert.equal(totals['Visible time'], '25 s');
  assert.equal(totals['Tracked browsers today'], '2');
  assert.equal(totals['New users today'], '1');
  assert.equal(totals['Users today'], '1');
  assert.equal(totals['Sessions'], undefined);
  // Long messages and private replies fit the feedback inbox on every screen.
  await page.click('[data-view="feedback"]');
  await page.waitForSelector('#admin-feedback-list tbody tr');
  assert.match(await page.$eval('#admin-feedback-list tbody tr', n => n.textContent), /A long feedback message/);
  await page.click('#admin-feedback-list input[value="vettel"]');
  await page.waitForFunction(()=>document.querySelector('#admin-feedback-status').textContent.includes('Assigned to Vettel'));
  await page.click('#admin-feedback-list input[value="carston"]');
  await page.waitForFunction(()=>document.querySelector('#admin-feedback-status').textContent.includes('Assigned to Carston'));
  assert.deepEqual(assignmentWrites,[{p_id:'note-1',p_creator:'vettel',p_assigned:true},{p_id:'note-1',p_creator:'carston',p_assigned:true}]);
  await page.click('#admin-feedback-refresh');
  await page.waitForFunction(()=>document.querySelector('#admin-feedback-list input[value="vettel"]')?.checked && document.querySelector('#admin-feedback-list input[value="carston"]')?.checked);
  await page.select('#admin-feedback-assignee','uracar');
  assert.match(await page.$eval('#admin-feedback-list',n=>n.textContent),/No matching feedback/);
  await page.select('#admin-feedback-assignee','vettel');
  assert.match(await page.$eval('#admin-feedback-list',n=>n.textContent),/A long feedback message/);
  await page.select('#admin-feedback-assignee','');
  await page.click('#admin-feedback-list input[value="vettel"]');
  await page.waitForFunction(()=>document.querySelector('#admin-feedback-status').textContent.includes('removed'));
  assert.equal(assignmentWrites.at(-1).p_assigned,false);
  assert.equal(await page.$eval('#admin-feedback-list input[value="carston"]',n=>n.checked),true);
  assert.equal(await page.$eval('#admin-feedback-list input[value="marcus"]',n=>n.checked),false);
  await page.click('#admin-feedback-list input[value="marcus"]');
  await page.waitForFunction(()=>document.querySelector('#admin-feedback-status').textContent.includes('Assigned to Marcus'));
  assert.deepEqual(assignmentWrites.at(-1),{p_id:'note-1',p_creator:'marcus',p_assigned:true});
  await page.select('#admin-feedback-assignee','marcus');
  assert.match(await page.$eval('#admin-feedback-list',n=>n.textContent),/A long feedback message/);
  await page.select('#admin-feedback-assignee','');
  const originalViewport = page.viewport();
  for (const width of [1280, 900, 761, 390, 320]) {
    await page.setViewport({width,height:900});
    const fit = await page.$eval('#admin-feedback-list', n => {
      const wrapper = n.querySelector('.analytics-table-wrap');
      const table = n.querySelector('table');
      const reply = n.querySelector('textarea');
      const right = n.getBoundingClientRect().right;
      return wrapper.scrollWidth <= wrapper.clientWidth + 1 &&
        table.getBoundingClientRect().right <= right + 1 &&
        [...n.querySelectorAll('td,select,textarea,button')].every(e => e.getBoundingClientRect().right <= right + 1) &&
        reply.scrollHeight <= reply.clientHeight + 1;
    });
    assert.equal(fit, true, 'Feedback must fit without sideways scrolling at ' + width + 'px');
  }
  await page.setViewport(originalViewport);
  await page.click('[data-view="creators"]');
  await page.waitForSelector('#creator-list tbody tr');
  assert.equal(await page.$eval('#creator-list select[aria-label="Owner of Civ Lite"]', n=>n.value),'vettel');
  await page.type('#creator-search','Civ Lite');
  assert.equal(await page.$$eval('#creator-list tbody tr', nodes=>nodes.length),1);
  await page.select('#creator-list select','carston');
  await page.waitForFunction(()=>document.querySelector('#creator-status').textContent.includes('assigned to Carston'));
  assert.deepEqual(creatorWrites,[{p_game:'ashcrown',p_creator:'carston',p_title:'Civ Lite'}]);
  // The new admin-only tab renders from the same protected endpoint set.
  await page.click('[data-view="engagement"]');
  assert.equal(await page.$$eval('#engagement-kpis .analytics-stat', nodes => nodes.length), 7);
  assert.match(await page.$eval('#engagement-together', n => n.textContent), /Organic matches/);
  assert.match(await page.$eval('#engagement-together-chart', n => n.textContent), /Matches completed/);
  assert.doesNotMatch(await page.$eval('#engagement-together', n => n.textContent), /Client-reported completions|Successful client move submissions/);
  assert.match(await page.$eval('#engagement-feedback', n => n.textContent), /Responses/);
  assert.equal(await page.$('#engagement-comments'), null, 'duplicate feedback list stays out of engagement');
  await page.click('[data-view="history"]');
  assert.match(await page.$eval('#history-totals', n => n.textContent), /Standalone launches/);
  assert.match(await page.$eval('#history-games', n => n.textContent), /snake/i);
  assert.equal(await page.$eval('#history-games tbody tr:first-child td:nth-child(2)',n=>n.textContent), '1');
  assert.equal(await page.$eval('#history-games tbody tr:first-child td:nth-child(4)',n=>n.textContent), '11');
  assert.equal(await page.$eval('#history-games tbody tr:first-child td:nth-child(5)',n=>n.textContent), '2');
  assert.equal(await page.$eval('#history-games tbody tr:first-child td:nth-child(6)',n=>n.textContent), '35');
  const usage = await page.$$eval('#history-ui tbody tr', rows => rows.map(row => [...row.cells].map(c => c.textContent)));
  assert.equal(usage.find(row => row[0] === 'Favorite changes')[4], '7');
  assert.equal(usage.find(row => row[0] === 'Announcement impressions')[4], '12');
  assert.equal(usage.length, 2);
  assert.match(await page.$eval('#history-cohorts', n => n.textContent), /2026-10-30/);
  await page.click('[data-view="overview"]');
  assert.equal(await page.$eval('#games-table tbody',n=>n.children.length),2);
  assert.equal(await page.$('#game-popularity'), null, 'overview keeps only the top game chart');
  await page.click('[data-view="users"]');
  await page.waitForFunction(() => document.querySelectorAll('#user-totals strong').length === 7);
  assert.match(await page.$eval('#users-table', n => n.textContent), /Player Two/);
  assert.match(await page.$eval('#users-table', n => n.textContent), /player@example\.com/);
  assert.doesNotMatch(await page.$eval('#users-table', n => n.textContent), /Daniel/);
  await page.type('#user-search','nobody-matches');
  assert.match(await page.$eval('#users-table', n => n.textContent), /No accounts match/);
  await page.$eval('#user-search', n => { n.value = ''; n.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.select('#user-filter','name_hold');
  assert.match(await page.$eval('#users-table', n => n.textContent), /No accounts match/);
  await page.select('#user-filter','');
  assert.match(await page.$eval('#users-table', n => n.textContent), /Player Two/);
  await page.click('[data-view="overview"]');
  fs.mkdirSync(path.join(root, '_build/shots'), { recursive:true });
  await page.setViewport({width:1100,height:900});
  await page.screenshot({path:path.join(root,'_build/shots/analytics-desktop.png'),fullPage:true});
  await page.select('#person','player-id');
  assert.equal(await page.$eval('#games-table tbody',n=>n.children.length),1);
  await page.click('[data-view="sessions"]');
  assert.match(await page.$eval('#session-note', n => n.textContent), /with errors \(\d+%\)/);
  await page.click('#sessions-table button');
  assert.match(await page.$eval('#session-json',n=>n.textContent), /"score": 20/);
  assert.match(await page.$eval('#session-timeline', n => n.textContent), /score 20/);
  await page.select('#person','guest');
  await page.click('#errors-only');
  assert.equal(await page.$eval('#sessions-table tbody',n=>n.children.length),1);
  assert.match(await page.$eval('#sessions-table',n=>n.textContent), /Guest/);
  assert.match(await page.$eval('#errors-table', n => n.textContent), /Memory[\s\S]*runtime/);
  assert.match(await page.$eval('#errors-table', n => n.textContent), /Affected sessions/);
  for (const width of [1100,375,320]) {
    await page.setViewport({width,height:900});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'layout at ' + width);
  }
  await page.screenshot({path:path.join(root,'_build/shots/analytics-mobile.png'),fullPage:true});
  flightAvailable = true;
  await page.select('#game', 'f-14');
  await page.click('#refresh');
  await page.waitForFunction(() => document.querySelector('#f14-totals')?.textContent?.includes('32 s'));
  assert.equal(await page.$eval('#f14-totals strong',n=>n.textContent), '1');
  assert.match(await page.$eval('#f14-aircraft',n=>n.textContent), /tomcat/);
  assert.match(await page.$eval('#f14-outcomes',n=>n.textContent), /Recovered/);
  assert.equal(await page.$eval('#games-table tbody',n=>n.children.length), 1);
  assert.deepEqual(errors,[]);
  admin = false; scopedGames = ['ashcrown','thornfjord']; isCreator = true;
  await page.evaluate(() => localStorage.setItem('bored.session',JSON.stringify({access_token:'scoped',refresh_token:'scoped',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'creator-id'}})));
  await page.goto(site.origin+'/civ-lite-analytics.html');
  await page.waitForFunction(()=>!document.querySelector('#dashboard').hidden);
  await page.click('[data-scoped-view="feedback"]');
  await page.waitForFunction(()=>document.querySelector('#scoped-feedback-list').textContent.includes('Manually assigned note'));
  assert.match(await page.$eval('#scoped-feedback-list',n=>n.textContent),/Assigned to you/);
  await page.select('#scoped-feedback-scope','game');
  await page.waitForFunction(()=>document.querySelector('#scoped-feedback-list').textContent.includes('Feedback for ashcrown'));
  assert.match(await page.$eval('#scoped-feedback-list',n=>n.textContent),/Game mention/);
  await page.select('#scoped-feedback-filter','released');
  assert.match(await page.$eval('#scoped-feedback-list',n=>n.textContent),/No matching feedback/);
  await page.select('#scoped-feedback-filter','');
  await page.select('#scoped-feedback-game','thornfjord');
  await page.waitForFunction(()=>document.querySelector('#scoped-feedback-list').textContent.includes('Feedback for thornfjord'));
  assert.doesNotMatch(await page.$eval('#scoped-feedback-list',n=>n.textContent),/Feedback for ashcrown/);
  scopedGames = [];
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#scoped-feedback-list').textContent.includes('Manually assigned note'));
  assert.equal(await page.$eval('[data-scoped-view="activity"]',n=>n.hidden),true);
  assert.deepEqual(errors,[]);
});


test('creator analytics combines all games, shows site overview growth and peaks, and accepts 180 days', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(file => fs.existsSync(file));
  assert.ok(executablePath, 'Set CHROME_PATH or install Chrome');
  const site = await serve(path.join(root, 'src'));
  let browser;
  t.after(async () => { await browser?.close(); await site.close(); });
  browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage(), errors = [], gameRequests = [], siteRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS' };
  await page.setRequestInterception(true);
  page.on('request', req => {
    if (req.url().startsWith(site.origin)) return req.continue();
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers });
    const url = req.url();
    let body = [];
    if (url.includes('/rpc/my_analytics_access')) {
      body = { admin: false, games: ['ashcrown', 'magma-storm'], creator: true };
    } else if (url.includes('/rpc/game_analytics_v1')) {
      const request = JSON.parse(req.postData());
      gameRequests.push(request);
      body = {
        game: request.p_game, from: request.p_from, through: request.p_through,
        totals: { sessions: 12, estimatedPlayers: 5, signedInAccounts: 3, guestSessions: 4, activeMs: 3600000,
          visibleMs: 4200000, engagedSessions: 6, completedSessions: 3, endedSessions: 10, errors: 1 },
        games: [
          { game: 'ashcrown', sessions: 7, estimatedPlayers: 3, signedInAccounts: 2, activeMs: 2000000,
            engagedSessions: 4, completedSessions: 2, errors: 0 },
          { game: 'magma-storm', sessions: 5, estimatedPlayers: 2, signedInAccounts: 1, activeMs: 1600000,
            engagedSessions: 2, completedSessions: 1, errors: 1 }
        ],
        daily: [{ date: '2026-12-01', sessions: 4, players: 3, activeMs: 600000, errors: 0 }],
        sources: [{ label: 'library', count: 8 }], actions: [{ label: 'start', count: 12 }],
        discovery: [{ label: 'favorite_change', count: 2 }]
      };
    } else if (url.includes('/rpc/site_analytics_v1')) {
      const request = JSON.parse(req.postData());
      siteRequests.push(request);
      body = {
        from: request.p_from, through: request.p_through,
        totals: { sessions: 500, estimatedPlayers: 100, newPlayers: 70, returningPlayers: 30,
          signedInAccounts: 60, guestSessions: 200, launches: 450, gamesPlayed: 9, activeMs: 72000000,
          visibleMs: 90000000, engagedSessions: 200, completedSessions: 80, errors: 4 },
        previous: { from: '2026-09-01', through: '2026-09-30', estimatedPlayers: 80, sessions: 400, launches: 350, activeMs: 50000000 },
        peaks: { day: { date: '2026-12-02', players: 24, sessions: 80 },
          hour: { date: '2026-12-02', hour: '15', players: 18, sessions: 40 }, concurrentSessions: 9 },
        daily: [
          { date: '2026-12-01', players: 20, newPlayers: 15, returningPlayers: 5, sessions: 40, activeMs: 600000, errors: 0 },
          { date: '2026-12-02', players: 30, newPlayers: 20, returningPlayers: 10, sessions: 50, activeMs: 700000, errors: 1 }
        ]
      };
    }
    return req.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto(site.url);
  await page.evaluate(() => localStorage.setItem('bored.session', JSON.stringify({ access_token: 'scoped', refresh_token: 'scoped',
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: 'creator-id' } })));
  await page.goto(site.origin + '/civ-lite-analytics.html');
  await page.waitForFunction(() => document.querySelectorAll('#site-totals strong').length === 10);
  assert.equal(siteRequests.length, 1);
  assert.equal(await page.$eval('#scoped-site', node => node.hidden), false);
  assert.equal(await page.$eval('#game-filter-label', node => node.hidden), true);
  const siteStats = await page.$$eval('#site-totals .analytics-stat', nodes => Object.fromEntries(nodes.map(node => [node.querySelector('span').textContent, node.querySelector('strong').textContent])));
  assert.equal(siteStats['Estimated players'], '100');
  assert.equal(siteStats['New players in range'], '70');
  assert.equal(siteStats['Returning players'], '30');
  assert.equal(siteStats['Growth vs previous period'], '+25%');
  const sitePeaks = await page.$$eval('#site-peaks .analytics-stat', nodes => Object.fromEntries(nodes.map(node => [node.querySelector('span').textContent, node.querySelector('strong').textContent])));
  assert.equal(sitePeaks['Peak concurrent sessions'], '9');
  assert.equal(sitePeaks['Sessions on peak day'], '80');
  assert.equal(sitePeaks['Peak daily players · 2026-12-02'], '24');
  assert.equal(sitePeaks['Peak hour players · 2026-12-02 15:00'], '18');
  assert.equal(await page.$$eval('#site-daily-chart .analytics-bar-row', rows => rows.length), 2);
  assert.match(await page.$eval('#site-daily', node => node.textContent), /2026-12-01/);
  await page.click('[data-scoped-view="activity"]');
  await page.waitForFunction(() => document.querySelectorAll('#totals strong').length === 10);
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('All my games'));
  assert.equal(gameRequests.length, 1);
  assert.equal(gameRequests[0].p_game, 'all');
  assert.equal(await page.$eval('#game', node => node.value), 'all');
  assert.equal(await page.$eval('#game-filter-label', node => node.hidden), false);
  assert.equal(await page.$eval('#games-breakdown', node => node.hidden), false);
  assert.equal(await page.$$eval('#games-table tbody tr', rows => rows.length), 2);
  assert.equal(await page.$$eval('#games-chart .analytics-bar-row', rows => rows.length), 2);
  const [rangeRequest] = await Promise.all([
    page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/rpc/game_analytics_v1')),
    page.click('[data-range-days="180"]')
  ]);
  const rangeBody = JSON.parse(rangeRequest.postData());
  assert.equal(rangeBody.p_game, 'all');
  assert.equal(Math.round((Date.parse(rangeBody.p_through + 'T00:00:00Z') - Date.parse(rangeBody.p_from + 'T00:00:00Z')) / 86400000) + 1, 180);
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('All my games'));
  const siteRequest = page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/rpc/site_analytics_v1'));
  await page.click('[data-scoped-view="site"]');
  assert.deepEqual(JSON.parse((await siteRequest).postData()), { p_from: rangeBody.p_from, p_through: rangeBody.p_through });
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Bored site overview'));
  assert.equal(await page.$eval('#scoped-site', node => node.hidden), false);
  await page.click('[data-scoped-view="activity"]');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('All my games'));
  const specificRequest = page.waitForRequest(request => request.method() === 'POST' && request.url().includes('/rpc/game_analytics_v1'));
  await page.select('#game', 'ashcrown');
  assert.equal(JSON.parse((await specificRequest).postData()).p_game, 'ashcrown');
  await page.waitForFunction(() => document.querySelector('#status').textContent.startsWith('Civ Lite'));
  assert.equal(await page.$eval('#games-breakdown', node => node.hidden), true);
  const beforeInvalid = gameRequests.length + siteRequests.length;
  await page.evaluate(() => {
    const input = document.querySelector('#from');
    const previous = new Date(); previous.setDate(previous.getDate() - 200);
    input.value = previous.toISOString().slice(0, 10);
    document.querySelector('#filters').requestSubmit();
  });
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('1 to 180 days'));
  assert.equal(gameRequests.length + siteRequests.length, beforeInvalid);
  assert.deepEqual(errors, []);
});

test('browser test telemetry is answered locally instead of reaching live analytics', async () => {
  const { respondToAnalytics, isolateAnalytics } = require('./telemetry-isolation.cjs');
  let replied = 0, continued = 0, handler;
  const request = url => ({ url: () => url, respond: async response => { assert.equal(response.status, 204); replied++; }, continue: () => continued++ });
  assert.equal(respondToAnalytics(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/play_events')), true);
  assert.equal(respondToAnalytics(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/play_events?select=*')), true);
  assert.equal(respondToAnalytics(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/product_events')), true);
  assert.equal(respondToAnalytics(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/feedback_entries')), true);
  assert.equal(respondToAnalytics(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/score_rules')), false);
  await isolateAnalytics({ setRequestInterception: async enabled => assert.equal(enabled, true), on: (name, fn) => { assert.equal(name, 'request'); handler = fn; } });
  handler(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/play_events'));
  handler(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/product_events'));
  handler(request('https://djdpttltfmwkofdrvkem.supabase.co/rest/v1/feedback_entries'));
  handler(request('http://127.0.0.1/index.html'));
  assert.equal(replied, 7);
  assert.equal(continued, 1);
});


test('creator assignment updates Vettel filter membership from server data, including removals', async () => {
  const discovery = await import('../src/games/discovery.js');
  const original = discovery.VETTEL_GAMES.map(game => ({game,creator:'vettel'}));
  try {
    assert.equal(discovery.applyGameCreators([{game:'thornfjord',creator:'vettel'},{game:'ashcrown',creator:'carston'}]),true);
    assert.equal(discovery.inCollection('thornfjord','vettel'),true);
    assert.equal(discovery.inCollection('ashcrown','vettel'),false);
    assert.equal(discovery.applyGameCreators(null),false);
    assert.equal(discovery.inCollection('thornfjord','vettel'),true);
    assert.equal(discovery.applyGameCreators([]),true);
    assert.equal(discovery.inCollection('thornfjord','vettel'),false);
  } finally { discovery.applyGameCreators(original); }
});
