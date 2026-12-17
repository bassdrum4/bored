const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Trackbound keeps its markup in one HTML document and its engine in the
// trackbound/ module folder beside it. This loads the real document into a stub
// page, joins the modules in the order they load in the browser (the numeric
// file names) and drives the real functions: the track builder, the surface
// rays, the car, the race clock, the save layer and the snapshot.
const MODULE_DIR = path.join(__dirname, '..', 'src/games/content/trackbound');

function moduleBundle() {
  return fs.readdirSync(MODULE_DIR)
    .filter(file => file.endsWith('.js'))
    .sort()
    .map(file => fs.readFileSync(path.join(MODULE_DIR, file), 'utf8')
      .split('\n')
      .filter(line => !/^import\s/.test(line) && !/^export\s*\{/.test(line) && !/^\/\/ ── (imports|exports)$/.test(line))
      // a module may also export at the declaration: "export function x()"
      .map(line => line.replace(/^export (async function|function|class|const|let|var) /, '$1 '))
      .join('\n'))
    .join('\n\n');
}

function load(options) {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/games/content/trackbound.html'), 'utf8');
  // The entry script only imports the module graph, which the bundle below does
  // by hand, so classic inline scripts are what a stub page can run.
  const scripts = [...html.matchAll(/<script(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]);
  const noop = () => {};
  const nodes = new Map();
  const storage = new Map((options && options.storage) || []);
  const glCalls = [];
  const previewCalls = [];
  const previewContext = new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key];
      target[key] = (...args) => {
        previewCalls.push(String(key));
        return undefined;
      };
      return target[key];
    },
    set(target, key, value) { target[key] = value; return true; }
  });
  let ids = 0;

  // A recording stand-in for WebGL: every call is counted, creations return
  // objects, and the queries the renderer depends on return usable answers.
  // This is not a rasteriser; it proves the frame path runs end to end.
  function makeGl() {
    const store = {};
    return new Proxy(store, {
      get(target, key) {
        if (key in target) return target[key];
        const name = String(key);
        if (/^[A-Z0-9_]+$/.test(name)) { target[key] = ++ids; return target[key]; }
        target[key] = (...args) => {
          glCalls.push(name + '(' + args.length + ')');
          if (name.startsWith('create')) return { id: ++ids };
          if (name === 'getShaderParameter' || name === 'getProgramParameter') return true;
          if (name === 'getShaderInfoLog' || name === 'getProgramInfoLog') return '';
          if (name === 'getAttribLocation') return ++ids;
          if (name === 'getUniformLocation') return { id: ++ids, name: String(args[1]) };
          return undefined;
        };
        return target[key];
      }
    });
  }
  const gl = options && options.webgl ? makeGl() : null;

  // An in-memory IndexedDB stand-in. Pass a Map through options.idb to share
  // records between two pages, and options.idbFail to make it report blocked.
  // Events fire on microtasks, like the real thing.
  const idbRecords = options && options.idb;
  function makeIdb() {
    const fire = (request, event) => {
      const fn = request['on' + event];
      if (typeof fn === 'function') fn.call(request, { target: request });
    };
    const fakeDb = {
      createObjectStore: () => ({}),
      transaction: () => ({
        objectStore: () => ({
          getAll: () => {
            const request = { onsuccess: null, onerror: null, result: null };
            queueMicrotask(() => {
              // put stored the whole { key, value } record verbatim.
              request.result = [...idbRecords.values()];
              fire(request, 'success');
            });
            return request;
          },
          put: (value, key) => { idbRecords.set(key, value); return {}; }
        })
      })
    };
    return {
      open: () => {
        const request = { onupgradeneeded: null, onerror: null, onblocked: null, onsuccess: null, result: null };
        queueMicrotask(() => {
          if (options.idbFail) { fire(request, 'error'); return; }
          request.result = fakeDb;
          fire(request, 'upgradeneeded');
          fire(request, 'success');
        });
        return request;
      }
    };
  }

  function node(id) {
    if (nodes.has(id)) return nodes.get(id);
    const element = {
      id, textContent: '', className: '', hidden: false, value: '', dataset: {}, style: {},
      width: id === 'editorPreview' ? 660 : 440, height: id === 'editorPreview' ? 420 : 220,
      listeners: {}, clientWidth: 960, clientHeight: 600,
      classList: { add: noop, remove: noop, contains: () => false, toggle: noop },
      addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
      removeEventListener: noop,
      appendChild: noop, append: noop, replaceChildren: noop,
      setAttribute: noop, removeAttribute: noop, focus: noop,
      getContext: type => (gl && /webgl/i.test(String(type)) ? gl :
        (options && options.preview2d && type === '2d' ? previewContext : null)),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 960, height: 600 }),
      querySelectorAll: () => [],
      setPointerCapture: noop
    };
    nodes.set(id, element);
    return element;
  }

  const sandbox = {
    console,
    document: {
      getElementById: node,
      createElement: () => node('created-' + nodes.size),
      querySelector: () => node('query'),
      querySelectorAll: () => [],
      addEventListener: noop,
      body: { classList: { add: noop, remove: noop, contains: () => false } }
    },
    localStorage: {
      getItem: key => (storage.has(key) ? storage.get(key) : null),
      setItem: (key, value) => { storage.set(key, String(value)); },
      removeItem: key => { storage.delete(key); }
    },
    indexedDB: idbRecords ? makeIdb() : undefined,
    addEventListener: noop,
    removeEventListener: noop,
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    setTimeout: () => 0,
    clearTimeout: noop,
    setInterval: () => 0,
    clearInterval: noop,
    __boredSeed: { date: '2026-10-30', seed: 24680, code: 'ABCDEF' }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  for (const script of scripts) vm.runInContext(script, sandbox, { filename: 'trackbound.html' });
  vm.runInContext(moduleBundle(), sandbox, { filename: 'trackbound/' });

  return {
    sandbox,
    element: id => nodes.get(id),
    storage,
    glCalls,
    previewCalls,
    flush: () => new Promise(resolve => queueMicrotask(resolve)),
    advance: noop
  };
}

// A crude driver that follows the centre line: enough to prove a track can be
// completed and that the clock, checkpoints and finish line agree.
function autopilot(page, index, options = {}) {
  const lookahead = options.lookahead || 12;
  const brakeSpeed = options.brakeSpeed || 30;
  const brakeAngle = options.brakeAngle || 0.4;
  const liftAngle = options.liftAngle || 0;
  const T = page.sandbox.__test;
  if (options.track) T.useTrack(options.track);
  else T.startCampaign(index);
  const car = T.car();
  const points = T.centerline(T.world());
  let nearest = 0;
  for (let step = 0; step < 120 * 60; step++) {
    let best = nearest, bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
      const distance = Math.hypot(points[i].p[0] - car.p[0], points[i].p[1] - car.p[1], points[i].p[2] - car.p[2]);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    nearest = best;
    let ahead = best, travelled = 0;
    while (ahead < points.length - 1 && travelled < lookahead) {
      travelled += Math.hypot(points[ahead + 1].p[0] - points[ahead].p[0],
        points[ahead + 1].p[1] - points[ahead].p[1], points[ahead + 1].p[2] - points[ahead].p[2]);
      ahead++;
    }
    const target = points[ahead];
    const u = car.u, f = car.f;
    const right = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
    const toTarget = [target.p[0] - car.p[0], target.p[1] - car.p[1], target.p[2] - car.p[2]];
    const lateral = toTarget[0] * right[0] + toTarget[1] * right[1] + toTarget[2] * right[2];
    const forward = toTarget[0] * f[0] + toTarget[1] * f[1] + toTarget[2] * f[2];
    const angle = Math.atan2(lateral, forward);
    const speed = Math.hypot(car.v[0], car.v[1], car.v[2]);
    const braking = speed > brakeSpeed && Math.abs(angle) > brakeAngle;
    const lifting = liftAngle > 0 && Math.abs(angle) > liftAngle;
    T.stepRace(1 / 120, {
      gas: !braking && !lifting,
      brake: braking,
      steer: -Math.max(-1, Math.min(1, angle * 2.6)),
      handbrake: false
    });
    if (T.race.state === 'finished') break;
  }
  return T;
}

test('Trackbound builds every campaign track as a solid, unfolded ribbon', () => {
  const page = load();
  const T = page.sandbox.__test;
  assert.ok(T.CAMPAIGN.length >= 8, 'the original campaign tracks are still there');
  assert.equal(new Set(T.CAMPAIGN.map(entry => entry.id)).size, T.CAMPAIGN.length,
    'every campaign track has its own id');
  for (const entry of T.CAMPAIGN) {
    const track = T.buildTrack(entry.blocks, entry);
    assert.ok(track.mesh.tris.length > 0, entry.id + ' has road triangles');
    assert.ok(track.mesh.grid.size > 0, entry.id + ' is indexed for raycasts');
    assert.ok(track.spawn, entry.id + ' has a start frame');
    assert.ok(track.finish, entry.id + ' has a finish gate');
    assert.equal(track.checkpoints.length, entry.blocks.filter(id => id === 'checkpoint').length,
      entry.id + ' counts its checkpoints');
    assert.equal(T.trackFolds(track), false, entry.id + ' does not fold back into itself');
    for (const link of track.chain) {
      assert.ok(link.exit.p.every(Number.isFinite), entry.id + ': a connector is not a number');
    }
    // The surface under the spawn must be a real, upward facing road.
    const spawn = track.spawn.p;
    const floor = T.raycast(track.mesh, [spawn[0], spawn[1] + 4, spawn[2]], [0, -1, 0], 12);
    assert.ok(floor, entry.id + ' has no road under its spawn');
    assert.ok(floor.n[1] > 0.9, entry.id + ' spawns on a surface that is not flat');
  }
});

test('Trackbound drives: throttle accelerates and the car stays on the road', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.useTrack(T.buildTrack(['start', 'sprint', 'straight', 'finish'], { id: 'probe', name: 'Probe', author: 32000 }));
  const car = T.car();
  const start = car.p.slice();
  for (let step = 0; step < 180; step++) T.stepRace(1 / 120, { gas: true });
  const speed = Math.hypot(car.v[0], car.v[1], car.v[2]);
  assert.ok(speed > 20, 'the car accelerates (' + speed.toFixed(1) + ' u/s)');
  assert.equal(car.grounded, true, 'it is still on the road');
  assert.ok(Math.abs(car.p[1] - 0.62) < 0.25, 'it sits at ride height: y=' + car.p[1].toFixed(2));
  assert.ok(Math.hypot(car.p[0] - start[0], car.p[2] - start[2]) > 15, 'it covered ground');
  assert.equal(T.race.state, 'running', 'the clock started on the first input');
  assert.ok(T.race.t > 1.4 && T.race.t < 1.6, 'the clock is real time');
});

test('Trackbound finishes a campaign track and scores it once', () => {
  const page = load();
  const T = autopilot(page, 0);
  assert.equal(T.race.state, 'finished', 'the finish line was crossed');
  assert.ok(T.race.finishedAt > 3, 'a real race time');
  assert.equal(T.race.cp, T.race.cpTotal, 'every checkpoint was collected');
  const snapshot = page.sandbox.__boredSnapshot();
  assert.equal(snapshot.slug, 'trackbound');
  assert.equal(snapshot.finished, true);
  assert.ok(Number.isInteger(snapshot.timeMs) && snapshot.timeMs > 0);
  assert.ok(Number.isInteger(snapshot.seconds) && snapshot.seconds > 0);
  assert.ok(Number.isInteger(snapshot.medals), 'medals is an integer');
  // The autopilot brakes through every bend, so its lap sits inside the bronze
  // rung rather than the author's: the top medal is meant to need a tidier line
  // than the bot drives. What matters here is that the time is reachable.
  const bronze = T.medalTimes(T.world().author).find(medal => medal.id === 'bronze').ms;
  assert.ok(snapshot.timeMs <= bronze, 'a completed lap is inside the bronze rung');
  assert.equal(snapshot.track, 'paddock');
  const stored = JSON.parse(page.storage.get('bored.trackbound.best'));
  assert.ok(stored.paddock.ms > 0, 'the best time is kept');
  assert.ok(Array.isArray(stored.paddock.ghost) && stored.paddock.ghost.length > 4, 'a ghost is kept');
  assert.equal(stored.paddock.layout, T.layoutOf(T.CAMPAIGN[0].blocks), 'the layout is stamped');
  assert.ok(Array.isArray(stored.paddock.splits) && stored.paddock.splits.length === T.race.cpTotal,
    'checkpoints splits are saved');
  assert.ok(stored.paddock.splits.every(value => value > 0), 'splits are positive ms');
});

test('Trackbound medals are ordered and earned against the author time', () => {
  const page = load();
  const T = page.sandbox.__test;
  const times = T.medalTimes(20000);
  assert.equal(times.map(medal => medal.id).join(','), 'author,gold,silver,bronze');
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i].ms > times[i - 1].ms, times[i].id + ' is slower than ' + times[i - 1].id);
  }
  assert.equal(T.medalFor(20000, 19999), 'author');
  assert.equal(T.medalFor(20000, 20001), 'gold');
  assert.equal(T.medalFor(20000, 40000), null, 'outside bronze there is no medal');
  for (const entry of T.CAMPAIGN) {
    assert.ok(entry.author > 5000, entry.id + ' has a sane author time');
  }
});

test('Trackbound long campaign laps reach bronze with a clean line', () => {
  const page = load();
  const T = page.sandbox.__test;
  // These five were published with author times 23-45% faster than a clean lap,
  // so even bronze was out of reach. Drive them the way a careful player would:
  // look further ahead, brake earlier through the bend, lift on the tightest.
  for (const id of ['kicker', 'serpentine', 'highline', 'foundry', 'longway']) {
    const index = T.CAMPAIGN.findIndex(entry => entry.id === id);
    assert.ok(index >= 0, id + ' is still in the campaign');
    const lap = autopilot(page, index, { lookahead: 20, brakeSpeed: 42, brakeAngle: 0.32, liftAngle: 0.22 });
    assert.equal(lap.race.state, 'finished', id + ' can be finished');
    const bronze = lap.medalTimes(lap.world().author).find(medal => medal.id === 'bronze').ms;
    assert.ok(lap.snapshot().timeMs <= bronze,
      id + ' medals at ' + lap.snapshot().timeMs + 'ms (bronze ' + bronze + 'ms)');
  }
});

test('Trackbound career ceiling follows the campaign the game ships', async () => {
  const page = load();
  const T = page.sandbox.__test;
  const { HIGH_SCORE_GAMES } = await import('../src/hub/scores.js');
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src/games/score-rules.json'), 'utf8'));
  const spec = HIGH_SCORE_GAMES.find(game => game.id === 'trackbound');
  // Four points a course (author 4 down to bronze 1) plus five for one sweep of
  // the park's rings. A campaign that grows has to raise both ceilings with it.
  const ceiling = T.CAMPAIGN.length * 4 + 5;
  assert.equal(spec.max, ceiling, 'the board allows four points a course plus the park sweep');
  assert.equal(rules.trackbound.max_value, ceiling, 'the published rule agrees with the spec');
  assert.equal(T.snapshot().campaign, T.CAMPAIGN.length, 'the game reports its own course count');
});

test('Trackbound career points post outside a finished race', async () => {
  const { scoreValue, HIGH_SCORE_GAMES } = await import('../src/hub/scores.js');
  // The ceiling follows the campaign, so the stale total is one above whatever
  // the board allows today rather than a number copied from a past campaign.
  const ceiling = HIGH_SCORE_GAMES.find(game => game.id === 'trackbound').max;
  // The park is freeplay: sweeping its sixteen rings pays the last five career
  // points without crossing a finish line, so the board cannot wait for one.
  assert.equal(scoreValue('trackbound', { slug: 'trackbound', points: 105, finished: false }), 105,
    'a swept park posts the career total');
  assert.equal(scoreValue('trackbound', { slug: 'trackbound', points: 104, finished: false }), 104,
    'an unfinished race still posts the career banked so far');
  assert.equal(scoreValue('trackbound', { slug: 'trackbound', points: ceiling, finished: false }), ceiling,
    'a complete career posts at the ceiling');
  assert.equal(scoreValue('trackbound', { slug: 'trackbound', points: ceiling + 1, finished: false }), 0,
    'a trick total above the ceiling is stale and is skipped');
});

test('Trackbound campaign is chaptered, and each chapter has its own light', () => {
  const page = load();
  const T = page.sandbox.__test;
  const numbers = T.CAMPAIGN.map(entry => entry.chapter);
  assert.ok(numbers.every(n => Number.isInteger(n) && n >= 0), 'every course names its chapter');
  assert.equal(numbers[0], 0, 'the campaign opens on the first chapter');
  for (let i = 1; i < numbers.length; i++) {
    assert.ok(numbers[i] === numbers[i - 1] || numbers[i] === numbers[i - 1] + 1,
      'chapters are listed one after another, never interleaved');
  }
  const first = numbers.filter(n => n === 0).length;
  for (const chapter of new Set(numbers)) {
    assert.equal(numbers.filter(n => n === chapter).length, first,
      'chapter ' + chapter + ' holds the same number of courses as the first');
  }
  assert.equal(new Set(numbers).size, T.CHAPTERS.length, 'one chapter name for every chapter in the list');
  const skies = new Set(T.CAMPAIGN.map((entry, index) => T.skyFor({ kind: 'campaign', index })));
  assert.equal(skies.size, T.CHAPTERS.length, 'a new chapter does not reuse the light of an old one');
});

test('Trackbound Squall chapter is the hail showcase', () => {
  const page = load();
  const T = page.sandbox.__test;
  const squall = T.CAMPAIGN.filter(entry => T.CHAPTERS[entry.chapter] && T.CHAPTERS[entry.chapter].name === 'Squall');
  assert.ok(squall.length >= 1, 'the hail chapter is in the campaign');
  for (const entry of squall) {
    assert.equal(entry.weather, 'hail', entry.id + ' races in hail');
    assert.equal(entry.chapter, T.CHAPTERS.length - 1, entry.id + ' closes the campaign');
  }
  const last = T.CAMPAIGN[T.CAMPAIGN.length - 1];
  assert.equal(T.skyFor({ kind: 'campaign', index: T.CAMPAIGN.length - 1 }), last.chapter,
    'the chapter still chooses its own light');
});

test('Trackbound hail never turns the car while waiting at the start', () => {
  const T = load().sandbox.__test;
  for (const [index, entry] of T.CAMPAIGN.entries()) {
    if (entry.weather !== 'hail') continue;
    T.loadRace('campaign', index);
    const car = T.car();
    const heading = car.f.slice();
    for (let i = 0; i < 240; i++) T.stepRace(1 / 120, {});
    assert.equal(T.race.state, 'ready', entry.id + ' waits for input');
    assert.equal(T.race.t, 0, entry.id + ' does not start the timer');
    assert.ok(Math.abs(T.signedAngle(heading, car.f, car.u)) < 0.001,
      entry.id + ' still faces down the road after two seconds');
    T.stepRace(1 / 120, { gas: true });
    assert.equal(T.race.state, 'running', entry.id + ' starts on input');
  }
});

test('Trackbound Shelter shields both corners without removing hail on open road', () => {
  const T = load().sandbox.__test;
  T.loadRace('campaign', T.CAMPAIGN.findIndex(entry => entry.id === 'shelter'));
  const track = T.world();
  const turns = track.line.filter(frame => frame.turn);
  assert.equal(track.chain.filter(piece => piece.def.arcSweep).length, 2);
  assert.ok(turns.length && turns.every(frame => frame.covered), 'every turn is roofed');
  assert.ok(turns.every(frame => T.weatherDrive(track, frame.p, 0.05).nudge === 0));
  const open = track.line.find(frame => !frame.covered);
  assert.notEqual(T.weatherDrive(track, open.p, 0.05).nudge, 0, 'hail remains on open road');
});

test('Trackbound newer campaign courses finish and medal at bronze', () => {
  const page = load();
  const T = page.sandbox.__test;
  // Courses added with the chapters: banked turns, a roofed narrow bore, the
  // park's wave pieces, a second loop, a frozen lap and a long mixed one.
  for (const id of ['chicane', 'banked', 'causeway', 'tailings', 'skydrop', 'loophole',
    'aqueduct', 'tower', 'whiteout', 'meridian',
    'graupel', 'shelter', 'hailstone', 'churn', 'squallline']) {
    const index = T.CAMPAIGN.findIndex(entry => entry.id === id);
    assert.ok(index >= 0, id + ' is still in the campaign');
    const lap = autopilot(page, index, { lookahead: 20, brakeSpeed: 42, brakeAngle: 0.32, liftAngle: 0.22 });
    assert.equal(lap.race.state, 'finished', id + ' can be finished');
    assert.ok(lap.world().author >= 8000, id + ' has a sane author time');
    const bronze = lap.medalTimes(lap.world().author).find(medal => medal.id === 'bronze').ms;
    assert.ok(lap.snapshot().timeMs <= bronze,
      id + ' medals at ' + lap.snapshot().timeMs + 'ms (bronze ' + bronze + 'ms)');
  }
});

test('Trackbound daily medals come from the ribbon, not a flat 32 seconds', () => {
  const page = load();
  const T = page.sandbox.__test;
  const track = T.dailyTrack(24680);
  assert.equal(track.author, Math.round((track.length / 40) * 1000));
  T.startDaily();
  assert.equal(T.world().author, track.author, 'loadRace keeps the computed pace');
  const bronze = T.medalTimes(T.world().author).find(medal => medal.id === 'bronze').ms;
  assert.ok(bronze > 8000 && bronze < 40000, 'the rung follows the ribbon: ' + bronze + 'ms');
});

test('Trackbound reports a quiet snapshot before the lights go out', () => {
  const page = load();
  const snapshot = page.sandbox.__boredSnapshot();
  assert.equal(snapshot.slug, 'trackbound');
  assert.equal(snapshot.finished, false);
  assert.equal(snapshot.timeMs, 0);
  assert.equal(snapshot.seconds, 0);
  assert.equal(snapshot.medals, 0);
  assert.equal(snapshot.checkpoints, 0);
  assert.equal(snapshot.daily, false);
});

test('Trackbound wall rides bank the surface without rolling the exit', () => {
  const page = load();
  const T = page.sandbox.__test;
  const track = T.buildTrack(['start', 'sprint', 'wallR', 'straight', 'finish'], { id: 'bank', name: 'Bank' });
  const link = track.chain[2];
  assert.equal(link.id, 'wallR');
  const apex = T.compose(link.entry, T.localCurveFrame(T.BLOCKS.wallR, 0.5));
  assert.ok(apex.y[1] < 0.99, 'the apex is not flat any more');
  assert.ok(Math.abs(apex.y[2]) > 0.05, 'the bank leans across the road');
  const exit = link.exit;
  assert.ok(Math.abs(exit.y[1] - 1) < 0.001, 'the exit connector is level again');
  assert.ok(Math.abs(exit.y[0]) < 1e-9 && Math.abs(exit.y[2]) < 1e-9);
  assert.equal(T.trackFolds(track), false);
});

test('Trackbound shares only current official campaign records, never ghosts', async () => {
  const probe = load();
  const entries = probe.sandbox.__test.CAMPAIGN;
  assert.ok(entries.length >= 8, 'pace compares the whole official campaign, however long it is');
  const bests = Object.fromEntries(entries.map((entry, i) => [entry.id, {
    ms: 12000 + i * 100, layout: probe.sandbox.__test.layoutOf(entry.blocks),
    ghost: [[0, 0, 0], [1, 1, 1]]
  }]));
  bests[entries[1].id].layout = 'old|road'; // Changes to a course invalidate its record.
  bests['community-track'] = { ms: 1234, layout: 'start|finish' };
  const storage = new Map([['best', { key: 'best', value: bests }]]);
  const page = load({ idb: storage });
  await page.flush(); await page.flush();
  const records = page.sandbox.__boredCareerRecords();
  assert.equal(records.length, entries.length - 1, 'only current official layouts qualify');
  assert.equal(records.some(record => record.track === entries[1].id), false);
  assert.equal(records.some(record => record.track === 'community-track'), false);
  assert.equal(records[0].ms, 12000);
  assert.equal(records[0].layout, probe.sandbox.__test.layoutOf(entries[0].blocks));
  assert.equal(Object.keys(records[0]).sort().join(','), 'layout,ms,track',
    'snapshots do not disclose ghosts or custom tracks');
  assert.equal('careerRecords' in page.sandbox.__boredSnapshot(), false,
    'ordinary analytics and daily snapshots stay small');
});

test('Trackbound never attributes an IndexedDB best to a different signed-in player', async () => {
  const probe = load(), entry = probe.sandbox.__test.CAMPAIGN[0];
  const layout = probe.sandbox.__test.layoutOf(entry.blocks);
  const oldBests = { [entry.id]: { ms: 10300, layout } };
  const idb = new Map([['best', { key: 'best', value: oldBests }]]);
  const other = load({ idb, storage: new Map([['bored.player.active', 'user:other']]) });
  await other.flush(); await other.flush();
  assert.equal(other.sandbox.__boredCareerRecords().length, 0,
    'another account does not inherit the previous browser user\'s time');
  const mine = load({ idb, storage: new Map([
    ['bored.player.active', 'user:mine'],
    ['bored.trackbound.best', JSON.stringify({ [entry.id]: { ms: 14400, layout } })]
  ]) });
  await mine.flush(); await mine.flush();
  assert.equal(mine.sandbox.__boredCareerRecords()[0].ms, 14400,
    'the account-specific local mirror overrides the global IndexedDB record');
  mine.storage.set('bored.player.active', 'user:someone-else');
  assert.equal(mine.sandbox.__boredCareerRecords().length, 0,
    'switching identity while a race is open disables its old records');
});

test('Trackmania ranks completed campaigns by pace ahead of medal points everywhere', async () => {
  const { accountStandings, TRACKBOUND_PACE_ID, LB_GAMES, boardTop, boardLeaders, formatBoardScore } =
    await import('../src/hub/scores.js');
  const spec = LB_GAMES.find(game => game.id === 'trackbound');
  assert.ok(!LB_GAMES.some(game => game.id === TRACKBOUND_PACE_ID));
  const points = [
    { game: 'trackbound', handle: 'Siv', value: 105 },
    { game: 'trackbound', handle: 'Yo-Yo', value: 105 },
    { game: 'trackbound', handle: 'Evan', value: 105 },
    { game: 'trackbound', handle: 'Penguin', value: 100 },
    { game: 'trackbound', handle: 'Dnaiel', value: 99 }
  ];
  const old = accountStandings(points);
  assert.equal(old.find(r => r.handle === 'Siv').points, 5);
  assert.equal(old.find(r => r.handle === 'Yo-Yo').points, 5);
  const rows = [...points,
    { game: TRACKBOUND_PACE_ID, handle: 'Siv', value: 8925 },
    { game: TRACKBOUND_PACE_ID, handle: 'Yo-Yo', value: 9003 },
    { game: TRACKBOUND_PACE_ID, handle: 'Penguin', value: 8738 },
    { game: TRACKBOUND_PACE_ID, handle: 'Dnaiel', value: 9003 }];
  const ranked = accountStandings(rows);
  assert.equal(ranked.find(r => r.handle === 'Penguin').points, 5);
  assert.equal(ranked.find(r => r.handle === 'Siv').points, 4);
  assert.equal(ranked.find(r => r.handle === 'Yo-Yo').points, 3);
  assert.equal(ranked.find(r => r.handle === 'Dnaiel').points, 3);
  assert.equal(ranked.find(r => r.handle === 'Evan').points, 1);
  assert.equal(ranked.find(r => r.handle === 'Penguin').gamesPlayed, 1);
  assert.equal(boardLeaders(rows).get('trackbound').handle, 'Penguin');
  const top = boardTop(rows, 'trackbound');
  assert.deepEqual(top.map(r => r.handle), ['Penguin', 'Siv', 'Dnaiel']);
  assert.equal(formatBoardScore(top[0], spec), '87.38%');
  assert.equal(formatBoardScore(boardTop(rows, 'trackbound', 5)[4], spec), '105 points');
  const partial = [...points, { game: TRACKBOUND_PACE_ID, handle: 'Siv', value: 9800 }];
  assert.deepEqual(boardLeaders(partial).get('trackbound').handles, ['Siv']);
});

test('leaderboard ties rank the score recorded first', async () => {
  const { accountStandings, boardTop, boardLeaders } =
    await import('../src/hub/scores.js');
  const rows = [
    { game: '2048', handle: 'Ada', value: 300, updated_at: '2026-12-10T12:00:00Z' },
    { game: '2048', handle: 'Ben', value: 300, updated_at: '2026-12-10T09:00:00Z' },
    { game: 'snake', handle: 'Ada', value: 12, updated_at: '2026-12-09T08:00:00Z' },
    { game: 'snake', handle: 'Ben', value: 12, updated_at: '2026-12-09T10:00:00Z' }
  ];
  // Ben reached both tied scores first, so he is ahead in the overall tie.
  assert.deepEqual(accountStandings(rows).map(row => row.handle), ['Ben', 'Ada']);
  assert.deepEqual(boardTop(rows, '2048').map(row => row.handle), ['Ben', 'Ada']);
  assert.deepEqual(boardTop(rows, 'snake').map(row => row.handle), ['Ada', 'Ben']);
  assert.deepEqual(boardLeaders(rows).get('2048').handles, ['Ben', 'Ada']);
  assert.deepEqual(boardLeaders(rows).get('snake').handles, ['Ada', 'Ben']);
  // Rows without timestamps still keep the deterministic alphabetical tie.
  const undated = rows.map(({ updated_at, ...row }) => row);
  assert.deepEqual(boardTop(undated, '2048').map(row => row.handle), ['Ada', 'Ben']);
});

test('Trackbound keeps bests, ghosts and medals in IndexedDB', async () => {
  const store = new Map();
  const page = load({ idb: store });
  await page.flush(); await page.flush();
  const T = autopilot(page, 0);
  assert.equal(T.race.state, 'finished');
  const mirror = JSON.parse(page.storage.get('bored.trackbound.best'));
  assert.ok(mirror.paddock && mirror.paddock.ms > 0, 'the localStorage mirror holds the best');
  const bestRecord = store.get('best');
  assert.ok(bestRecord && bestRecord.value.paddock && bestRecord.value.paddock.ms === mirror.paddock.ms,
    'the best record went into the database');
  assert.ok(Array.isArray(bestRecord.value.paddock.ghost) && bestRecord.value.paddock.ghost.length > 4,
    'the ghost is inside the saved record');
  const medalRecord = store.get('medals');
  assert.ok(medalRecord && medalRecord.value.paddock, 'the medal is saved too');

  // Opening the document again restores the best and ghost out of the database.
  const again = load({ idb: store });
  await again.flush(); await again.flush();
  again.sandbox.__test.startCampaign(0);
  const race = again.sandbox.__test.race;
  assert.ok(race.best && race.best.ms === mirror.paddock.ms, 'the best came back from the database');
  assert.ok(Array.isArray(race.ghost) && race.ghost.length > 4, 'the ghost came back too');
  assert.ok(race.best.layout === again.sandbox.__test.layoutOf(again.sandbox.__test.CAMPAIGN[0].blocks),
    'the layout stamp came back');
  assert.ok(Array.isArray(race.best.splits) && race.best.splits.length === race.cpTotal,
    'the splits came back too');
  const golds = Object.values(medalRecord.value).filter(id => id === 'gold' || id === 'author').length;
  assert.equal(again.sandbox.__test.snapshot().medals, golds, 'the medal count loaded');
});

test('Trackbound drops bests made on an older track shape, and the mute sticks', async () => {
  const probe = load();
  const entry = probe.sandbox.__test.CAMPAIGN[0];
  const layout = probe.sandbox.__test.layoutOf(entry.blocks);

  // A best stamped with a layout that is not this campaign's layout is dead
  // weight: it has to load without providing a ghost.
  const staleStore = new Map([['best', { key: 'best', value: { [entry.id]: { ms: 8000, layout: 'start|finish' } } }]]);
  const stale = load({ idb: staleStore });
  await stale.flush(); await stale.flush();
  stale.sandbox.__test.loadRace('campaign', 0);
  assert.equal(stale.sandbox.__test.race.best, null, 'an out-of-date layout provides no best');
  // And the loader pruned it from the mirror as well.
  const staleMirror = JSON.parse(stale.storage.get('bored.trackbound.best') || '{}');
  assert.equal(staleMirror[entry.id], undefined, 'the stale best was pruned');

  // The same best, stamped for the real layout, drives again.
  const ghost = [[0, 0, 0, 0, 0, 0, 1, 0, 1, 0], [0.5, 1, 0, 1, 0, 0, 1, 0, 1, 0]];
  const liveStore = new Map([['best', { key: 'best', value: { [entry.id]: { ms: 12345, layout, ghost } } }]]);
  const live = load({ idb: liveStore });
  await live.flush(); await live.flush();
  live.sandbox.__test.loadRace('campaign', 0);
  const after = live.sandbox.__test.race;
  assert.ok(after.best && after.best.ms === 12345, 'a matching layout keeps its best');
  assert.ok(Array.isArray(after.ghost) && after.ghost.length === ghost.length, 'the ghost rides again');

  // Mute is a preference: toggling it flips the label and the mirror.
  assert.ok(live.element('pauseMute').textContent, 'Sound: on', 'sound is on by default');
  live.sandbox.__test.toggleMute();
  assert.equal(live.element('pauseMute').textContent, 'Sound: off', 'the pause button says so');
  assert.equal(live.storage.get('bored.trackbound.mute'), 'true', 'the mute mirrors to storage');
});

test('Trackbound falls back to localStorage when the database is blocked', async () => {
  const page = load({ idb: new Map(), idbFail: true });
  await page.flush(); await page.flush();
  const T = autopilot(page, 0);
  assert.equal(T.race.state, 'finished', 'the race still runs without a database');
  const mirror = JSON.parse(page.storage.get('bored.trackbound.best'));
  assert.ok(mirror.paddock && mirror.paddock.ms > 0, 'the best is kept through localStorage');
});

test('Trackbound daily track is the same track for the same seed', () => {
  const page = load();
  const T = page.sandbox.__test;
  const first = T.dailyTrack(123456789);
  const again = T.dailyTrack(123456789);
  const other = T.dailyTrack(555);
  assert.equal(first.blocks.join(','), again.blocks.join(','), 'same seed, same track');
  assert.notEqual(first.blocks.join(','), other.blocks.join(','), 'a different day is a different track');
  assert.equal(first.blocks[0], 'start');
  assert.equal(first.blocks[first.blocks.length - 1], 'finish');
  assert.ok(first.checkpoints.length >= 1, 'the daily track has at least one checkpoint');
  assert.equal(T.trackFolds(first), false, 'it does not fold into itself');
  assert.ok(first.mesh.tris.length > 0);
});

test('Trackbound files a daily run under its day, not under one shared id', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.useTrack(T.buildTrack(['start', 'sprint', 'straight', 'finish'], { id: 'daily', name: 'Daily', author: 32000 }));
  for (let step = 0; step < 120 * 30; step++) {
    T.stepRace(1 / 120, { gas: true });
    if (T.race.state === 'finished') break;
  }
  assert.equal(T.race.state, 'finished', 'the short daily was completed');
  const day = T.seedDate();
  assert.equal(day, '2026-10-30', 'the day comes from the injected seed');
  const record = T.dailyRecord(day);
  assert.ok(record && record.ms > 0, 'the daily record is filed under its day');
  assert.ok(Array.isArray(record.ghost) && record.ghost.length > 1, 'with its ghost');
  assert.equal(record.layout, T.layoutOf(['start', 'sprint', 'straight', 'finish']), 'and its layout');
  const mirror = JSON.parse(page.storage.get('bored.trackbound.daily'));
  assert.ok(mirror[day] && mirror[day].ms === record.ms, 'the day is mirrored to storage');
  const bests = page.storage.get('bored.trackbound.best');
  assert.equal(bests && JSON.parse(bests).daily, undefined, 'nothing is filed under the shared daily id');
  assert.equal(T.dailyStreak().current, 1, 'today counts as a one-day streak');
  assert.equal(page.sandbox.__boredSnapshot().dailyMs, record.ms, 'the snapshot reports the daily time');
});

test('Trackbound daily rank total counts the other times plus your own', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.useTrack(T.buildTrack(['start', 'straight', 'finish'], { id: 'daily', name: 'Daily' }));
  T.race.state = 'finished';
  vm.runInContext("paintCrowd({ population: 7, betterThan: 86, yourRank: 2 }, 18000)", page.sandbox);
  const crowd = page.element('resCrowd');
  assert.equal(crowd.hidden, false);
  assert.equal(crowd.textContent, 'TODAY · faster than 86% of 7 · #2 of 8');
  vm.runInContext("paintCrowd({ population: 0, yourRank: 1 }, 18000)", page.sandbox);
  assert.equal(crowd.textContent, 'TODAY · 0 other times today · #1 of 1');
  vm.runInContext("paintCrowd({ population: 1, yourRank: null }, 18000)", page.sandbox);
  assert.equal(crowd.textContent, 'TODAY · 1 other time today');
});

test('Trackbound packs a ghost to half the rate without moving the line', () => {
  const page = load();
  const T = page.sandbox.__test;
  const record = [];
  for (let i = 0; i < 40; i++) record.push([i * 0.05, i * 0.1, 0.62, -i * 0.2, 0, 0, 1, 0, 1, 0]);
  const packed = T.packGhost(record);
  assert.equal(packed.length, 20, 'every second sample is kept');
  // join, not deepEqual: an array built inside the game's context has that
  // context's Array prototype, which strict deep equality refuses to match.
  assert.equal(packed[0].join(','), '0,0,0.62,0,0,0,1,0,1,0', 'the first sample survives');
  assert.equal(packed[3][0], 0.3, 'time is carried at a hundredth');
  assert.equal(T.packGhost([[0, 0, 0]]), null, 'a short sample list is not a ghost');
  assert.equal(T.packGhost('nope'), null);
  assert.equal(T.unpackGhost(packed).length, 20, 'the packed ghost reads back');
  assert.equal(T.unpackGhost([[1, 2, 3]]), null, 'a malformed ghost is dropped');
  assert.equal(page.sandbox.__boredSnapshot().dailyGold, 0, 'no daily medal before a daily finish');
});

test('Trackbound renders a full frame without throwing', () => {
  const page = load({ webgl: true });
  const T = page.sandbox.__test;
  assert.ok(page.glCalls.some(call => call.startsWith('createProgram')), 'the renderer initialised rather than falling back');
  assert.ok(page.glCalls.some(call => call.startsWith('getAttribLocation')), 'the shader attributes were bound');
  const draws = () => page.glCalls.filter(call => call.startsWith('drawArrays')).length;
  const before = draws();
  T.render();
  assert.ok(draws() > before, 'a frame drew geometry');
  T.startCampaign(0);
  T.render();
  assert.ok(page.glCalls.some(call => call.startsWith('uniformMatrix4fv')), 'matrices reached the shader');
  assert.ok(page.glCalls.some(call => call.startsWith('bufferData')), 'meshes were uploaded');
});

test('Trackbound respawn puts the car back on the last checkpoint', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.useTrack(T.buildTrack(['start', 'sprint', 'checkpoint', 'straight', 'finish'], { id: 'probe', name: 'Probe', author: 32000 }));
  const car = T.car();
  for (let step = 0; step < 60 * 6; step++) T.stepRace(1 / 120, { gas: true });
  const checkpoint = T.world().checkpoints[0];
  assert.ok(checkpoint, 'the track has a checkpoint');
  // Knock the car off the world and let the race put it back.
  car.p = [car.p[0], -40, car.p[2]];
  T.stepRace(1 / 120, {});
  assert.ok(car.p[1] > -2, 'the car is back on the track, not under it');
  const toCheckpoint = Math.hypot(car.p[0] - checkpoint.frame.p[0], car.p[1] - checkpoint.frame.p[1], car.p[2] - checkpoint.frame.p[2]);
  const toSpawn = Math.hypot(car.p[0] - T.world().spawn.p[0], car.p[1] - T.world().spawn.p[1], car.p[2] - T.world().spawn.p[2]);
  assert.ok(toCheckpoint < 30 || toSpawn < 30, 'it respawned at a checkpoint or the start');
});

test('Trackbound freeplay is an open procedural world, not a ribbon', () => {
  const page = load();
  const T = page.sandbox.__test;
  const world = T.freeplayWorld(4242);
  assert.equal(world.finish, null, 'no finish line out here');
  assert.equal(world.checkpoints.length, 0, 'no checkpoints');
  assert.equal(world.chain.length, 0, 'no road ribbon');
  assert.equal(world.blocks.length, 0, 'no blocks');
  assert.ok(world.mesh.tris.length > 6000, 'the ground is a real surface');
  assert.ok(world.ramps >= 16, 'the world has a kicker for every gate (' + world.ramps + ')');
  assert.equal(world.rings.length, 16, 'sixteen gold rings');
  assert.equal(world.gates, 16, 'sixteen gates on the road');
  assert.ok(world.rings.every(ring => ring.p.every(Number.isFinite) && ring.r > 4),
    'every ring is a real hoop');
  // The gates are spaced evenly along one closed road, all the way round.
  const road = T.parkRoad(4242);
  assert.ok(T.PARK_GATES === 16, 'the park holds sixteen gates');
  const step = road.length / T.PARK_GATES;
  for (let i = 0; i < T.PARK_GATES; i++) {
    const a = road.at(i * step), b = road.at((i + 1) * step);
    assert.ok(road.distance(a.x, a.z) < 1, 'every gate stands on the road');
    assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 40,
      'gates are spaced far enough apart to land between (' + Math.hypot(a.x - b.x, a.z - b.z).toFixed(1) + ')');
  }
  assert.ok(road.distance(0, 0) > 60, 'the road leaves the infield open');
  assert.equal(T.freeplayWorld(4242).mesh.tris.length, world.mesh.tris.length, 'the seed decides the world');
  assert.notEqual(T.parkHeight(40, 40, 4242), T.parkHeight(40, 40, 99), 'another seed is another landscape');

  const spawn = world.spawn.p;
  const floor = T.raycast(world.mesh, [spawn[0], spawn[1] + 6, spawn[2]], [0, -1, 0], 14);
  assert.ok(floor, 'there is ground under the spawn');
  assert.ok(floor.n[1] > 0.7, 'the spawn is on drivable ground');

  T.startFreeplay(4242);
  const start = T.car().p.slice();
  for (let step = 0; step < 120 * 6; step++) T.stepRace(1 / 120, { gas: true });
  assert.equal(T.race.state, 'running', 'freeplay keeps running');
  assert.equal(page.sandbox.__boredSnapshot().freeplay, true);
  assert.equal(page.sandbox.__boredSnapshot().finished, false);
  assert.ok(Math.hypot(T.car().p[0] - start[0], T.car().p[2] - start[2]) > 20, 'the car drove away');
  assert.ok(T.car().p[1] > -20, 'it stayed in the world');
});

test('Trackbound lets the car leave the ground when the road drops away', () => {
  const page = load();
  const T = page.sandbox.__test;
  // Flat, then a 24 degree drop: the crest has to be a launch, not glue.
  T.useTrack(T.buildTrack(['start', 'sprint', 'straight', 'straight', 'down', 'straight', 'finish'],
    { id: 'crest', name: 'Crest', author: 9000 }));
  let air = 0;
  for (let step = 0; step < 120 * 6; step++) {
    T.stepRace(1 / 120, { gas: true });
    air = Math.max(air, T.car().airTime);
  }
  assert.ok(air > 0.08, 'the crest threw the car (' + air.toFixed(2) + 's)');
});


test('Trackbound editor codes round-trip road blocks and reject corrupt or unknown pieces', () => {
  const page = load();
  const T = page.sandbox.__test;
  const pieces = ['sprint', 'curveR', 'checkpoint', 'straight', 'curveL', 'boost'];
  const code = T.encodeTrackCode(pieces);
  assert.match(code, /^TB2-[0-9a-z]{6,72}-[0-9a-z]{4}$/);
  assert.deepEqual(Array.from(T.decodeTrackCode(code)), pieces);
  // A course shared before extras existed still decodes to the same road.
  assert.deepEqual(Array.from(T.decodeTrackCode('TB1-136-416e')), ['sprint', 'curveR', 'checkpoint']);
  assert.deepEqual(Array.from(T.decodeTrackCode(T.encodeTrackCode(['curveR+ice', 'straight+narrow+tunnel', 'sprint+boost']))),
    ['curveR+ice', 'straight+narrow+tunnel', 'sprint+boost'], 'extras survive a shared code');
  assert.equal(T.encodeTrackCode(['straight+lava', 'straight', 'straight']), '', 'unknown extras are not written');
  assert.equal(T.customTrackId(pieces), T.customTrackId(Array.from(T.decodeTrackCode(code))),
    'the same shared layout has the same local best-time key');
  assert.throws(() => T.decodeTrackCode(code.slice(0, -1) + (code.endsWith('x') ? 'y' : 'x')), /checksum/);
  assert.throws(() => T.decodeTrackCode('TB1-zzz-0000'), /checksum|support/);
  assert.equal(T.encodeTrackCode(['start', 'finish']), '', 'structural pieces cannot be forged');
});

test('Trackbound combined extras fit one code across every mask and weather', () => {
  const page = load();
  const T = page.sandbox.__test;
  const maskRe = /^TB4-[0-9a-z]{3,109}-[0-9a-z]{4}$/;
  const serverRe = /^TB[1234]-[0-9a-z]{3,109}-[0-9a-z]{4}$/;
  // Every six-bit mask round-trips, including masks 36 and up (boost + puddle is 48).
  for (let mask = 0; mask < (1 << T.EXTRA_KEYS.length); mask++) {
    const extras = T.EXTRA_KEYS.filter((key, index) => mask & (1 << index));
    const blocks = [T.joinPiece('straight', extras), 'checkpoint', 'sprint'];
    const code = T.encodeTrackCode(blocks, 'clear');
    assert.match(code, mask >= 36 ? maskRe : /^TB2-/, 'mask ' + mask + ' uses the right version');
    assert.equal(serverRe.test(code), true, 'mask ' + mask + ' matches the server check');
    const decoded = Array.from(T.decodeTrackCode(code));
    assert.deepEqual(decoded, blocks, 'mask ' + mask + ' round-trips');
    assert.equal(T.encodeTrackCode(decoded), code, 'mask ' + mask + ' re-encodes identically');
  }
  // Combined extras keep the road and the weather together.
  for (const weather of ['clear', 'overcast', 'rain', 'fog', 'snow', 'storm', 'hail']) {
    const blocks = ['up+ice+boost', 'curveL+boost+puddle', 'down+boost+puddle', 'checkpoint'];
    const code = T.encodeTrackCode(blocks, weather);
    assert.match(code, maskRe);
    assert.equal(serverRe.test(code), true);
    const decoded = T.decodeTrackCode(code);
    assert.equal(decoded.join('|'), blocks.join('|'));
    assert.equal(decoded.weather, weather, 'weather survives ' + weather);
    assert.equal(T.encodeTrackCode(decoded), code);
  }
  // The longest course with weather and combined extras stays inside the limit.
  const longest = Array(36).fill('straight');
  longest[0] = 'straight+boost+puddle';
  const code = T.encodeTrackCode(longest, 'storm');
  assert.match(code, maskRe);
  assert.equal(serverRe.test(code), true);
  assert.deepEqual(Array.from(T.decodeTrackCode(code)), longest);
  // A saved draft that failed before now encodes to a postable TB4 code.
  const reported = ['up+ice+boost', 'curveL+boost+puddle', 'up+ice+boost', 'up+ice+boost',
    'curveL+boost+puddle', 'up+ice+boost', 'up+ice+boost', 'up+ice+boost', 'curveL+boost+puddle',
    'up+ice+boost', 'up+ice+boost', 'up+ice+boost', 'curveL+boost+puddle', 'up+ice+boost',
    'up+ice+boost', 'curveL+boost+puddle', 'up+boost+puddle', 'down+boost+puddle',
    'down+boost+puddle', 'curveL+boost+puddle', 'down+boost+puddle', 'down+boost+puddle',
    'down+boost+puddle', 'curveL+boost+puddle', 'down+boost+puddle', 'curveL+boost+puddle',
    'down+boost+puddle', 'down+boost+puddle', 'curveL+boost+puddle', 'down+boost+puddle',
    'curveL+boost+puddle', 'down+boost+puddle', 'down+boost+puddle', 'down+boost+puddle'];
  const reportedCode = T.encodeTrackCode(reported, 'hail');
  assert.match(reportedCode, maskRe);
  assert.equal(serverRe.test(reportedCode), true);
  const reportedBack = T.decodeTrackCode(reportedCode);
  assert.equal(reportedBack.join('|'), reported.join('|'));
  assert.equal(reportedBack.weather, 'hail');
});

test('Trackbound public list keeps a full TB4 code so newer tracks can be driven', async () => {
  const page = load();
  const T = page.sandbox.__test;
  // A real 36-piece TB4 course with weather and combined extras: 118 characters.
  const code = 'TB4-610030000060020010gg0gg0gg0gg00g00g00g00g00g00g00g00g0gg0gd1fd00d00d0051fc1fc1fc1fc00c00c00c00c00c00c00c00400-s6se';
  assert.equal(code.length, 118);
  assert.equal(T.validateCustom(T.decodeTrackCode(code)).ok, true, 'the full code is drivable');
  const { listTracks } = await import('../src/hub/tracks-bridge.js');
  const original = globalThis.fetch;
  globalThis.fetch = async url => ({
    ok: true, status: 200,
    text: async () => JSON.stringify(String(url).includes('trackbound_tracks_list')
      ? [{ id: '11111111-1111-4111-8111-111111111111', name: 'bumpy', handle: 'Pilot', code, at: 1, best: [], mine: false }]
      : [])
  });
  try {
    const result = await listTracks();
    assert.equal(result.tracks.length, 1);
    assert.equal(result.tracks[0].code, code, 'the list does not cut the code before its checksum');
    assert.equal(T.decodeTrackCode(result.tracks[0].code).length, 36, 'a listed newer track decodes');
  } finally { globalThis.fetch = original; }
});

test('Trackbound editor builds valid courses and rejects incomplete or unsupported roads', () => {
  const page = load();
  const T = page.sandbox.__test;
  const draft = ['sprint', 'curveR', 'straight', 'checkpoint', 'curveL', 'sprint'];
  const result = T.validateCustom(draft);
  assert.equal(result.ok, true, result.error);
  assert.equal(result.track.checkpoints.length, 1);
  assert.equal(result.track.blocks[0], 'start');
  assert.equal(result.track.blocks[result.track.blocks.length - 1], 'finish');
  assert.equal(T.trackFolds(result.track), false);
  assert.equal(T.validateCustom(['straight']).ok, false);
  assert.equal(T.validateCustom(['straight', 'bogus', 'straight']).ok, false);
  assert.equal(T.validateCustom(Array(37).fill('straight')).ok, false);
});

test('Trackbound editor saves drafts and keeps custom races out of campaign medals', () => {
  const page = load();
  const T = page.sandbox.__test;
  const draft = { name: 'Straight dash', blocks: ['sprint', 'checkpoint', 'sprint'] };
  T.openEditor(draft);
  assert.equal(T.mode(), 'editor');
  assert.equal(T.saveCustomTrack(), true);
  assert.equal(T.customTracks().length, 1);
  assert.equal(page.storage.get('bored.trackbound.custom').includes('Straight dash'), true);
  assert.equal(T.startCustomTrack(draft), true);
  assert.equal(T.current().kind, 'custom');
  assert.equal(T.world().id, T.customTrackId(draft.blocks));
  T.restartRace();
  assert.equal(T.current().kind, 'custom', 'restart uses the same custom layout');
  for (let i = 0; i < 120 * 14 && T.race.state !== 'finished'; i++) {
    T.stepRace(1 / 120, { gas: true, brake: false, steer: 0, handbrake: false });
  }
  assert.equal(T.race.state, 'finished', 'straight custom course can be driven to its finish');
  assert.equal(T.race.medal, null, 'custom tracks do not create campaign medals');
  assert.equal(T.snapshot().finished, false, 'custom race cannot trigger the hub campaign score');
  assert.equal(T.snapshot().points, 0, 'custom race does not award career points');
  assert.ok(page.storage.get('bored.trackbound.best').includes('custom-'), 'best time is still saved');
});


test('Trackbound editor renders physical road faces, walls, tunnels and loops in an orbitable 3D preview', () => {
  const page = load({ preview2d: true });
  const T = page.sandbox.__test;
  const draft = { name: 'Sky road', blocks: ['sprint', 'curveR', 'tunnel', 'loop', 'checkpoint', 'sprint'] };
  T.openEditor(draft);
  const geometry = T.editorPreviewGeometry(T.editorView.track);
  assert.ok(geometry.faces.length > 100, 'the preview contains actual 3D surface faces');
  assert.ok(geometry.faces.some(f => f.kind === 'wall'), 'walls have geometry');
  assert.ok(geometry.faces.some(f => f.kind === 'roof'), 'tunnels have visible roofs');
  assert.ok(geometry.faces.some(f => f.kind === 'gate'), 'start, checkpoint and finish have visible gates');
  assert.ok(new Set(geometry.faces.flatMap(f => f.corners.map(p => p[1].toFixed(1)))).size > 6,
    'the preview includes 3D height, not merely projected map lines');
  assert.ok(page.previewCalls.includes('fill'), 'faces were drawn in a 2D canvas');
  T.selectEditorPiece(2);
  assert.equal(T.editorView.selected, 2);
  assert.ok(geometry.faces.some(f => f.index === 2 && f.kind === 'road'), 'selection maps to the right block');
  const canvas = page.element('editorPreview');
  const event = (clientX, clientY, type) => ({
    clientX, clientY, pointerId: 1, type, button: 0, preventDefault() {}
  });
  const yaw = T.editorView.yaw;
  canvas.listeners.pointerdown[0](event(310, 190, 'pointerdown'));
  canvas.listeners.pointermove[0](event(480, 215, 'pointermove'));
  canvas.listeners.pointerup[0](event(480, 215, 'pointerup'));
  assert.notEqual(T.editorView.yaw, yaw, 'dragging rotates the camera');
  const zoom = T.editorView.zoom;
  canvas.listeners.wheel[0]({ deltaY: -100, preventDefault() {} });
  assert.ok(T.editorView.zoom > zoom, 'wheel zooms the preview');
  T.resetEditorCamera();
  assert.equal(T.editorView.zoom, 1);
  assert.ok(Number.isFinite(T.previewPick(300,200)), 'selecting by projected position is available');
});

test('Trackbound home screen gives campaign and saved courses separate, persistent tabs', () => {
  const page = load();
  const T = page.sandbox.__test;
  assert.equal(page.element('menuCampaignPanel').hidden, false);
  assert.equal(page.element('menuCustomPanel').hidden, true);
  T.showMenuLibrary('custom');
  assert.equal(page.element('menuCampaignPanel').hidden, true);
  assert.equal(page.element('menuCustomPanel').hidden, false);
  T.openEditor({ name: 'My circuit', blocks: ['sprint', 'straight', 'checkpoint', 'sprint'] });
  assert.equal(T.saveCustomTrack(), true);
  T.openMenu();
  assert.equal(page.element('menuCustomPanel').hidden, false, 'the chosen tab persists through editing');
  assert.match(page.element('menuCustomTab').textContent, /1$/, 'my tracks count is shown');
  T.showMenuLibrary('campaign');
  assert.equal(page.element('menuCampaignPanel').hidden, false);
});

test('Trackbound needs a name of its own and a change before a track can be posted', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.openEditor({ name: 'My track', blocks: ['sprint', 'checkpoint', 'sprint'] });
  assert.equal(T.postState().named, false);
  assert.equal(T.postState().blocked, true, 'the placeholder name cannot be posted');
  page.element('editorName').value = 'Sky road';
  assert.equal(T.postState().named, true);
  assert.equal(T.postState().blocked, false, 'a named, never-posted track can be posted');
  T.editorDraft().posted = { id: null, code: T.encodeTrackCode(T.editorDraft().blocks) };
  assert.equal(T.postState().changed, false);
  assert.equal(T.postState().blocked, true, 'an unchanged posted track cannot be posted again');
  T.editorDraft().blocks.push('sprint');
  assert.equal(T.postState().changed, true);
  assert.equal(T.postState().blocked, false, 'editing a posted track offers a repost');
});

test('Trackbound road pieces can be dragged into a new place', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.openEditor({ name: 'Drag road', blocks: ['sprint', 'straight', 'checkpoint', 'curveL'] });
  T.moveBlockTo(3, 0);
  assert.deepEqual(Array.from(T.editorDraft().blocks), ['curveL', 'sprint', 'straight', 'checkpoint']);
  T.moveBlockTo(0, 2);
  assert.deepEqual(Array.from(T.editorDraft().blocks), ['sprint', 'straight', 'curveL', 'checkpoint']);
  T.moveBlockTo(9, 0);
  assert.deepEqual(Array.from(T.editorDraft().blocks), ['sprint', 'straight', 'curveL', 'checkpoint'],
    'a drop outside the list changes nothing');
  assert.equal(T.editorView.selected, 2, 'the moved piece stays selected');
});

test('Trackbound offers the editor only for a test drive and drops next track on a custom course', () => {
  const page = load();
  const T = page.sandbox.__test;
  const draft = { name: 'Straight dash', blocks: ['sprint', 'checkpoint', 'sprint'] };
  assert.equal(T.startCustomTrack(draft, null, true), true);
  assert.equal(T.current().testDrive, true, 'the editor says where the drive came from');
  assert.equal(page.element('resEdit').hidden, false, 'a test drive can go back to the editor');
  assert.equal(page.element('pauseEdit').hidden, false, 'and from the pause screen');
  assert.equal(page.element('resNext').hidden, true, 'a custom course has no next track');
  assert.equal(T.startCustomTrack(draft), true);
  assert.equal(T.current().testDrive, false);
  assert.equal(page.element('resEdit').hidden, true, 'a course from the list is not an edit session');
  assert.equal(page.element('pauseEdit').hidden, true);
  assert.equal(page.element('resNext').hidden, true);
});

test('Trackbound reports a finished public course to its board', async () => {
  const page = load();
  const T = page.sandbox.__test;
  const calls = [];
  page.sandbox.__boredTracks = { call: (op, payload) => { calls.push({ op, payload }); return Promise.resolve({ ok: true }); } };
  const track = '11111111-1111-4111-8111-111111111111';
  assert.equal(T.startCustomTrack({ name: 'Sky road', blocks: ['sprint', 'checkpoint', 'sprint'] }, track), true);
  for (let i = 0; i < 120 * 14 && T.race.state !== 'finished'; i++) {
    T.stepRace(1 / 120, { gas: true, brake: false, steer: 0, handbrake: false });
  }
  assert.equal(T.race.state, 'finished');
  for (let i = 0; i < 3; i++) await page.flush();
  assert.equal(calls.filter(call => call.op === 'run').length, 1, 'one report per finished run');
  assert.equal(calls[0].op, 'run');
  assert.equal(calls[0].payload.track, track);
  assert.ok(calls[0].payload.ms > 0, 'the run clock is reported');
  assert.ok(calls.some(call => call.op === 'list'), 'the course board is read back for the result screen');
});

test('Trackbound keeps the lap on a course board the server has no times for', async () => {
  const page = load();
  const T = page.sandbox.__test;
  const track = '55555555-5555-4555-8555-555555555555';
  const blocks = ['sprint', 'checkpoint', 'sprint'];
  // The newest public course: it exists, but nobody's run has landed yet.
  page.sandbox.__boredTracks = {
    call: op => op === 'list'
      ? Promise.resolve({ tracks: [{ id: track, name: 'Max Speed', handle: 'Ohio21',
          code: T.encodeTrackCode(blocks), at: 1, best: [], mine: false }] })
      : Promise.resolve({ ok: true })
  };
  assert.equal(T.startCustomTrack({ name: 'Max Speed', blocks }, track), true);
  for (let i = 0; i < 120 * 14 && T.race.state !== 'finished'; i++) {
    T.stepRace(1 / 120, { gas: true, brake: false, steer: 0, handbrake: false });
  }
  assert.equal(T.race.state, 'finished');
  for (let i = 0; i < 5; i++) await page.flush();
  assert.equal(page.element('resBoard').hidden, false,
    'the empty list does not erase the lap just driven');
});

test('Trackbound reports times from My tracks when the saved copy is the posted version', async () => {
  const page = load();
  const T = page.sandbox.__test;
  const calls = [];
  page.sandbox.__boredTracks = { call: (op, payload) => { calls.push({ op, payload }); return Promise.resolve({ ok: true }); } };
  const trackId = '33333333-3333-4333-8333-333333333333';
  const blocks = ['sprint', 'checkpoint', 'sprint'];
  T.openEditor({ name: 'Sky road', blocks });
  assert.equal(T.saveCustomTrack(), true);
  const record = T.customTracks()[0];
  record.posted = { id: trackId, code: T.encodeTrackCode(blocks) };
  assert.equal(T.publishedId(record), trackId);
  assert.equal(T.startCustomTrack(record, T.publishedId(record)), true);
  for (let i = 0; i < 120 * 14 && T.race.state !== 'finished'; i++) {
    T.stepRace(1 / 120, { gas: true, brake: false, steer: 0, handbrake: false });
  }
  assert.equal(T.race.state, 'finished');
  for (let i = 0; i < 3; i++) await page.flush();
  assert.equal(calls.filter(call => call.op === 'run').length, 1, 'a saved copy of the posted course reports its run');
  assert.equal(calls[0].op, 'run');
  assert.equal(calls[0].payload.track, trackId);
  record.blocks.push('sprint');
  assert.equal(T.publishedId(record), null, 'an edited course is no longer the posted one');
});

test('Trackbound lets an author remove a posted track and forgets it locally', async () => {
  const page = load();
  const T = page.sandbox.__test;
  const calls = [];
  const trackId = '44444444-4444-4444-8444-444444444444';
  page.sandbox.__boredTracks = {
    call: (op, payload) => {
      calls.push({ op, payload });
      if (op === 'list') {
        return Promise.resolve({ tracks: [{ id: trackId, name: 'Sky road', handle: 'Ash',
          code: T.encodeTrackCode(['sprint', 'checkpoint', 'sprint']), at: 1, best: [], mine: true }] });
      }
      return Promise.resolve({ ok: true });
    }
  };
  T.openEditor({ name: 'Sky road', blocks: ['sprint', 'checkpoint', 'sprint'] });
  assert.equal(T.saveCustomTrack(), true);
  T.customTracks()[0].posted = { id: trackId, code: T.encodeTrackCode(T.customTracks()[0].blocks) };
  await T.refreshPublicList();
  assert.equal(T.publicTracks().length, 1);
  assert.equal(await T.deletePublicTrack(T.publicTracks()[0]), true);
  assert.equal(calls.some(call => call.op === 'remove' && call.payload.id === trackId), true);
  assert.equal(T.publicTracks().length, 0, 'the row leaves the list');
  assert.equal(T.customTracks()[0].posted, undefined, 'the saved copy can be posted again');
});

test('Trackbound extras ride on any road piece, not only the ones named after them', () => {
  const page = load();
  const T = page.sandbox.__test;
  const icyBend = T.pieceDef('curveL+ice+narrow');
  assert.equal(icyBend.name, 'Right · Ice + Narrow', 'the label says what was added');
  assert.equal(icyBend.hw, 3.9, 'narrow pinches a bend');
  assert.equal(icyBend.grip, T.BLOCKS.ice.grip, 'ice gives the bend its grip');
  assert.equal(icyBend.paint, T.BLOCKS.ice.paint);
  assert.equal(T.pieceDef('curveL').hw, 6, 'the plain bend is untouched');
  assert.equal(T.pieceDef('curveL').grip, undefined, 'and keeps the road grip');
  const roofed = T.pieceDef('hairpinR+tunnel');
  assert.equal(roofed.ceiling, true, 'a tunnel can roof a hairpin');
  assert.ok(roofed.wall >= 4.5, 'with walls tall enough to carry the roof');
  assert.equal(T.BLOCKS.hairpinR.ceiling, undefined, 'the catalogue entry never takes an extra');
  assert.equal(T.pieceDef('sprint+boost').boost, true, 'boost can be laid on a sprint');
  assert.equal(T.joinPiece('curveR', ['narrow', 'ice']), 'curveR+ice+narrow', 'extras are written in one order');
  assert.deepEqual(Array.from(T.pieceExtras('curveR+ice+narrow')), ['ice', 'narrow']);
  assert.equal(T.pieceLabel('curveR+ice'), 'Left · Ice');
  assert.equal(T.validPiece('curveR+ice'), true);
  assert.equal(T.validPiece('curveR+lava'), false, 'an unknown extra is refused');
  assert.equal(T.validPiece('start+ice'), false, 'structural pieces are not editor pieces');
});

test('Trackbound offers a puddle instead of dirt in its own editor', () => {
  const page = load();
  const T = page.sandbox.__test;
  const wet = T.pieceDef('sprint+puddle');
  assert.equal(wet.name, 'Sprint · Puddle', 'the label says what was added');
  assert.ok(wet.slow > 0 && wet.slow < 1, 'a puddle lays a slower surface');
  assert.equal(T.validPiece('sprint+puddle'), true);
  assert.equal(T.EDITOR_EXTRA_KEYS.includes('puddle'), true, 'the editor can offer a puddle');
  assert.equal(T.EDITOR_EXTRA_KEYS.includes('dirt'), false, 'and no longer offers dirt');
  assert.equal(T.validPiece('curveR+dirt'), true, 'the built-in courses keep their dirt');
  assert.deepEqual(Array.from(T.decodeTrackCode(T.encodeTrackCode(['straight+puddle', 'straight', 'straight']))),
    ['straight+puddle', 'straight', 'straight'], 'a shared code carries a puddle');
});

test('Trackbound puddles pull the car down to a wade instead of letting it fly', () => {
  const page = load();
  const T = page.sandbox.__test;
  const topSpeed = blocks => {
    T.useTrack(T.buildTrack(blocks, { id: 'wet', name: 'Wet', author: 30000 }));
    let top = 0;
    for (let step = 0; step < 120 * 3; step++) {
      T.stepRace(1 / 120, { gas: true });
      top = Math.max(top, Math.hypot(T.car().v[0], T.car().v[1], T.car().v[2]));
    }
    return top;
  };
  const dry = topSpeed(['start', 'sprint', 'straight', 'straight', 'sprint', 'finish']);
  const wet = topSpeed(['start', 'sprint+puddle', 'straight+puddle', 'straight+puddle',
    'sprint+puddle', 'finish']);
  assert.ok(T.car().slow < 1, 'the car reports the surface it is on');
  assert.ok(wet < dry * 0.8, 'water held the car down (' + wet.toFixed(1) + ' against ' + dry.toFixed(1) + ')');
});

test('Trackbound editor puts extras on the chosen piece and on the selected one', () => {
  const page = load();
  const T = page.sandbox.__test;
  T.openEditor({ name: 'Ice road', blocks: ['sprint', 'curveR', 'straight'] });
  T.selectEditorPiece(1);
  assert.equal(T.editorExtras.size, 0, 'a plain piece starts with no extras');
  T.toggleEditorExtra('ice');
  assert.equal(T.editorDraft().blocks[1], 'curveR+ice', 'the selected piece takes the extra');
  assert.equal(T.editorDraft().blocks[0], 'sprint', 'and the others do not');
  assert.equal(T.editorExtras.has('ice'), true);
  T.toggleEditorExtra('ice');
  assert.equal(T.editorDraft().blocks[1], 'curveR', 'the same chip takes it away');
  // With nothing selected the chips are the brush for the next piece.
  T.selectEditorPiece(null);
  T.toggleEditorExtra('tunnel');
  page.element('editorPiece').value = 'sprint';
  page.element('editorAdd').listeners.click[0]({});
  const blocks = Array.from(T.editorDraft().blocks);
  assert.equal(blocks[blocks.length - 1], 'sprint+tunnel', 'Add at end uses the chosen extras');
  T.selectEditorPiece(null);
  assert.equal(T.editorExtras.size, 1, 'the brush survives a fresh selection');
  T.selectEditorPiece(3);
  assert.deepEqual(Array.from(T.editorExtras), ['tunnel'], 'selecting a piece shows its own extras');
  assert.equal(T.validateCustom(blocks).ok, true, 'a course built with extras is drivable');
});

test('Trackbound flares a narrow piece into its wide neighbours instead of a wall at the seam', () => {
  const page = load();
  const T = page.sandbox.__test;
  const track = T.buildTrack(['start', 'straight', 'narrow', 'straight', 'finish'],
    { id: 'join', name: 'Join', author: 30000 });
  const link = track.chain[2];
  assert.equal(link.def.hw, 3.9);
  const probe = (t, out) => {
    const at = T.compose(link.entry, T.localCurveFrame(link.def, t));
    return [at.p[0] + at.x[0] * out, at.p[1] + 6, at.p[2] + at.x[2] * out];
  };
  // A car riding the kerb of the wide straight arrives here at a little over
  // five units out. On the first metre of the narrow piece that is still road.
  assert.ok(T.raycast(track.mesh, probe(0.06, 5.2), [0, -1, 0], 40),
    'the road flares out to meet the wider neighbour');
  // Halfway along it has pinched back in to its own width.
  assert.equal(T.raycast(track.mesh, probe(0.5, 5.2), [0, -1, 0], 40), null,
    'and narrows to its own width once inside');
});

test('Trackbound lifts the start of a long descent so no road reaches the ground', () => {
  const page = load();
  const T = page.sandbox.__test;
  const result = T.validateCustom(['sprint', 'down', 'down', 'down', 'down', 'down', 'down']);
  assert.equal(result.ok, true, result.error);
  const track = result.track;
  let lowest = Infinity;
  for (let i = 1; i < track.mesh.pos.length; i += 3) lowest = Math.min(lowest, track.mesh.pos[i]);
  assert.ok(lowest > T.GROUND_Y + 1,
    'the lowest tarmac sits above the ground (' + lowest.toFixed(1) + ')');
  assert.ok(track.spawn.p[1] > 40, 'the start is high enough to clear the whole descent');
  // It is the start that moves, not the ground: a level course still starts at 0.
  const flat = T.buildTrack(['start', 'sprint', 'straight', 'finish'], { id: 'flat', name: 'Flat' });
  assert.equal(flat.spawn.p[1], 0);
});

test('Trackbound bridges a course that crosses itself instead of refusing it', () => {
  const page = load();
  const T = page.sandbox.__test;
  // Out, a hairpin back, and a second hairpin, so the return leg runs over the
  // outbound one. This used to come back as 'the road crosses itself'.
  const result = T.validateCustom(['sprint', 'hairpinR', 'sprint', 'hairpinR']);
  assert.equal(result.ok, true, result.error);
  const track = result.track;
  assert.equal(T.trackFolds(track), false, 'the bridge is clear of the road under it');
  // The two legs meet in plan; the later one is a deck with air and road under it.
  const chain = track.chain;
  let closest = null;
  for (let i = 0; i < chain.length; i++) {
    for (let j = i + 2; j < chain.length; j++) {
      for (const a of chain[i].samples) {
        for (const b of chain[j].samples) {
          const plan = Math.hypot(a[0] - b[0], a[2] - b[2]);
          if (plan < 5 && (!closest || plan < closest.plan)) closest = { plan, a, b };
        }
      }
    }
  }
  assert.ok(closest, 'the legs run over each other somewhere');
  assert.ok(Math.abs(closest.a[1] - closest.b[1]) >= 6,
    'one leg passes clear above the other (' + Math.abs(closest.a[1] - closest.b[1]).toFixed(1) + ')');
  const high = closest.a[1] > closest.b[1] ? closest.a : closest.b;
  const low = high === closest.a ? closest.b : closest.a;
  assert.ok(T.raycast(track.mesh, [high[0], high[1] + 4, high[2]], [0, -1, 0], 12), 'there is road on the deck');
  assert.ok(T.raycast(track.mesh, [low[0], low[1] + 3, low[2]], [0, -1, 0], 8), 'and road underneath it');
  // A bridged crossing is a road someone can actually drive.
  const driven = autopilot(page, 0, { track, lookahead: 16, brakeSpeed: 30 });
  assert.equal(driven.race.state, 'finished', 'the bridged course can be completed');
});

test('Trackbound mirrored bends have opposite geometry', () => {
  const T = load().sandbox.__test;
  // The chase camera shows the car's own +x axis on its left (see stepCar), so
  // a bend that swings towards +x is a left-hander, not a right one.
  assert.ok(T.pieceDef('curveR').curve(1).p[0] > 0, 'the Left bend swings towards +x');
  assert.ok(T.pieceDef('curveL').curve(1).p[0] < 0, 'the Right bend swings the other way');
});


test('Weather is fixed on campaign courses and round-trips through community codes', () => {
  const T = load().sandbox.__test;
  const elements = T.CAMPAIGN.filter(entry => entry.chapter === 5);
  assert.equal(elements.length, 5);
  assert.equal(new Set(elements.map(entry => entry.weather)).size, 5);
  const blocks = ['sprint','curveR','straight','checkpoint','curveL','sprint'];
  for (const weather of ['overcast','rain','fog','snow','storm','hail']) {
    const code = T.encodeTrackCode(blocks, weather);
    assert.match(code, /^TB3-/);
    const decoded = T.decodeTrackCode(code);
    assert.equal(decoded.join('|'), blocks.join('|'));
    assert.equal(decoded.weather, weather);
    assert.equal(T.encodeTrackCode(decoded), code);
    assert.equal(T.validateCustom(decoded).track.weather, weather);
  }
  assert.match(T.encodeTrackCode(blocks), /^TB2-/);
  T.startCampaign(T.CAMPAIGN.findIndex(entry => entry.weather === 'snow'));
  T.stepRace(1/120, {gas:true});
  assert.ok(T.car().grip < T.CAR.gripRoad * 0.6);
});

test('Trackbound weather changes the drive, not just the view', () => {
  const page = load();
  const T = page.sandbox.__test;
  const meta = (id, weather) => ({ id, name: id, weather, author: 30000 });
  const onRoad = (track, point) => [point[0], point[1] + 0.62, point[2]];
  // Overcast: mist banks sit over the corner approaches, and nowhere else.
  const mist = T.buildTrack(['start', 'sprint', 'straight', 'straight', 'curveR', 'straight', 'finish'], meta('mist', 'overcast'));
  assert.ok(mist.weatherMarks.mist.length >= 1, 'an overcast course lays mist banks');
  const bank = mist.weatherMarks.mist[0];
  const inBank = mist.line.find(frame => frame.distance > bank.from + 2 && frame.distance < bank.to - 2);
  assert.equal(T.weatherDrive(mist, inBank.p, 0).mist, 1, 'the car is in the bank');
  assert.equal(T.weatherDrive(mist, mist.line[0].p, 0).mist, 0, 'the start is clear');
  const lead = mist.line.find(frame => frame.distance > bank.from - 30 && frame.distance < bank.from - 6);
  assert.ok(T.weatherDrive(mist, lead.p, 0).haze > 0.1,
    'the road ahead fades into the bank before the car reaches it');
  // Rain: standing water sits on the inside of the bend and the dry line is
  // outside it. On the wet line the wheels let go and the car wades.
  const rain = T.buildTrack(['start', 'sprint', 'bowlR', 'straight', 'finish'], meta('rain', 'rain'));
  const pool = rain.weatherMarks.puddles.find(entry => entry.side > 0);
  const wetFrame = rain.line.find(frame => frame.turn && frame.distance > pool.from + 3 && frame.distance < pool.to - 3);
  const wet = T.weatherDrive(rain, [wetFrame.p[0] + wetFrame.x[0] * 2.5, wetFrame.p[1] + 0.62, wetFrame.p[2] + wetFrame.x[2] * 2.5], 0);
  const drySide = T.weatherDrive(rain, [wetFrame.p[0] - wetFrame.x[0] * (wetFrame.hw - 0.4), wetFrame.p[1] + 0.62, wetFrame.p[2] - wetFrame.x[2] * (wetFrame.hw - 0.4)], 0);
  assert.ok(wet.grip < 0.6 && wet.slow < 1, 'a puddle lets the wheels go (grip ' + wet.grip.toFixed(2) + ')');
  assert.equal(wet.cue, 'standing water');
  assert.ok(drySide.grip > 0.9 && drySide.slow === 1, 'the outside of the same bend stays dry');
  T.useTrack(rain);
  const car = T.car();
  car.p = onRoad(rain, [wetFrame.p[0] + wetFrame.x[0] * 2.5, wetFrame.p[1], wetFrame.p[2] + wetFrame.x[2] * 2.5]);
  T.race.state = 'running';
  T.stepRace(1 / 120, { gas: true });
  assert.ok(car.grip < T.CAR.gripRoad * 0.4, 'the race applies the wet grip (' + car.grip.toFixed(2) + ')');
  // Snow: the packed line carries more grip than the loose snow, the kerb less.
  const snow = T.buildTrack(['start', 'sprint', 'curveL', 'straight', 'finish'], meta('snow', 'snow'));
  // A frame in the middle of the bend, not at its seam with the straight.
  const turn = snow.line.find((frame, i) => frame.turn && snow.line[i - 1] && snow.line[i - 1].turn);
  const packed = T.weatherDrive(snow, [turn.p[0] + turn.x[0] * turn.pack * 1.5, turn.p[1] + 0.62, turn.p[2] + turn.x[2] * turn.pack * 1.5], 0);
  const snowBank = T.weatherDrive(snow, [turn.p[0] + turn.x[0] * (turn.hw - 0.4), turn.p[1] + 0.62, turn.p[2] + turn.x[2] * (turn.hw - 0.4)], 0);
  assert.ok(packed.grip > 1 && packed.cue === 'packed snow', 'the packed line holds the car');
  assert.ok(snowBank.grip < 1 && snowBank.slow < 1 && snowBank.cue === 'snow bank', 'the snow bank drags');
  assert.ok(packed.grip > snowBank.grip * 3, 'the packed line is decisively the fast one');
  // Storm: a gust only on open road, and the flash lights the road.
  const storm = T.buildTrack(['start', 'sprint', 'straight', 'bowlL', 'straight', 'tunnel', 'straight', 'finish'], meta('storm', 'storm'));
  const open = storm.line.find(frame => !frame.covered && frame.turn);
  const shelter = storm.line.find(frame => frame.covered);
  assert.ok(storm.line.some(frame => frame.covered), 'the storm course has a sheltered tunnel');
  assert.notEqual(T.weatherDrive(storm, open.p, 4.3).wind, 0, 'a gust pushes on the open bowl');
  assert.equal(T.weatherDrive(storm, shelter.p, 4.3).wind, 0, 'the tunnel is shelter');
  assert.ok(storm.weatherMarks.puddles.length > 0, 'the storm lays water in its bowls');
  const soaked = storm.weatherMarks.puddles.find(pool => pool.side);
  const soakedFrame = storm.line.find(frame => frame.distance > soaked.from + 3 && frame.distance < soaked.to - 3);
  const deep = soaked.side * 2.5;
  const both = T.weatherDrive(storm, [soakedFrame.p[0] + soakedFrame.x[0] * deep, soakedFrame.p[1] + 0.62, soakedFrame.p[2] + soakedFrame.x[2] * deep], 4.3);
  assert.ok(both.wind !== 0 && both.grip < 0.7, 'a gust over standing water pushes a sliding car');
  assert.ok(T.weatherDrive(storm, open.p, 8.4).flash > 0, 'lightning lights the road for a moment');
  assert.equal(T.weatherDrive(storm, open.p, 2).flash, 0, 'and the road is not strobing');
  // Fog: reflectors and a marshal lamp stand before every bend, and the race
  // reports the danger so the marker can brighten.
  const fog = T.buildTrack(['start', 'sprint', 'curveR', 'straight', 'hairpinL', 'straight', 'finish'], meta('fog', 'fog'));
  assert.equal(fog.weatherMarks.hazards.length, fog.chain.filter(link => link.def.arcSweep).length,
    'every bend in the fog has markers and a marshal');
  const hazard = fog.weatherMarks.hazards[0];
  const before = fog.line.find(frame => frame.distance > hazard.from - 20 && frame.distance < hazard.from - 5);
  assert.equal(T.weatherDrive(fog, before.p, 0).danger, 1, 'the marshal is seen before the bend');
  // The crosswind really moves the car: the same straight, with and without a
  // gust, ends in a different place.
  const drift = (clock) => {
    T.useTrack(storm);
    const drive = T.car();
    const spot = storm.line.find(frame => !frame.covered && frame.turn);
    drive.p = onRoad(storm, spot.p);
    drive.f = spot.z.slice();
    drive.u = spot.y.slice();
    T.race.state = 'running';
    for (let i = 0; i < 60; i++) { T.race.t = clock; T.stepRace(1 / 120, { gas: true }); }
    return { car: drive, frame: spot };
  };
  const calm = drift(0.4);
  const gust = drift(4.3);
  const side = (frame, point) => (point[0] - frame.p[0]) * frame.x[0] + (point[1] - frame.p[1]) * frame.x[1] + (point[2] - frame.p[2]) * frame.x[2];
  const calmSide = side(calm.frame, calm.car.p);
  const gustSide = side(gust.frame, gust.car.p);
  assert.ok(Math.abs(gustSide - calmSide) > 0.6, 'the gust moved the car across the road (' +
    Math.abs(gustSide - calmSide).toFixed(2) + ')')
  // Hail: stones on the view, and a strike that turns the car instead of
  // pushing it. The tunnel is shelter, so the strike is tested on open road.
  const hail = T.buildTrack(['start', 'sprint', 'straight', 'bowlR', 'straight', 'tunnel', 'straight', 'finish'], meta('hail', 'hail'));
  const hailOpen = hail.line.find(frame => !frame.covered && frame.turn);
  const hailShelter = hail.line.find(frame => frame.covered);
  assert.ok(T.weatherDrive(hail, hailOpen.p, 0.05).splat > 0.9, 'hail stones sit on the view');
  assert.notEqual(T.weatherDrive(hail, hailOpen.p, 0.05).nudge, 0, 'a strike pulls the wheel');
  assert.equal(T.weatherDrive(hail, hailOpen.p, 1.2).nudge, 0, 'between strikes the car runs straight');
  assert.equal(T.weatherDrive(hail, hailShelter.p, 0.05).nudge, 0, 'the tunnel is shelter');
  const hailYaw = clock => {
    T.useTrack(hail);
    const drive = T.car();
    drive.p = onRoad(hail, hailOpen.p);
    drive.f = hailOpen.z.slice();
    drive.u = hailOpen.y.slice();
    T.race.state = 'running';
    for (let i = 0; i < 12; i++) { T.race.t = clock; T.stepRace(1 / 120, { gas: true }); }
    return Math.abs(T.signedAngle(hailOpen.z, drive.f, drive.u));
  };
  const struck = hailYaw(0.05), straight = hailYaw(1.2);
  assert.ok(struck > 0.05, 'the strike turns the car (' + struck.toFixed(3) + ' rad)');
  assert.ok(struck > straight * 4, 'and it is a jolt, not a slow drift');
});

test('Trackbound Elements courses are distinct, fair and winnable', () => {
  const page = load({ webgl: true });
  const T = page.sandbox.__test;
  const draws = () => page.glCalls.filter(call => call.startsWith('drawArrays')).length;
  const elements = T.CAMPAIGN.filter(entry => entry.chapter === 5);
  assert.equal(elements.length, 5);
  assert.equal(new Set(elements.map(entry => entry.weather)).size, 5, 'one course for each weather');
  assert.equal(new Set(elements.map(entry => T.layoutOf(entry.blocks))).size, 5,
    'no two weather courses share a shape');
  for (const entry of elements) {
    assert.ok(entry.blocks.length >= 18 && entry.blocks.length <= 24,
      entry.id + ' has ' + entry.blocks.length + ' blocks, inside the 18-24 brief');
    const lap = autopilot(page, T.CAMPAIGN.indexOf(entry), { lookahead: 20, brakeSpeed: 42, brakeAngle: 0.32, liftAngle: 0.22 });
    assert.equal(lap.race.state, 'finished', entry.id + ' can be finished');
    const before = draws();
    T.render();
    assert.ok(draws() > before, entry.id + ' draws a frame');
    assert.equal(page.element('weatherFX').dataset.weather, entry.weather,
      entry.id + ' wears its own weather on screen');
    const bronze = lap.medalTimes(lap.world().author).find(medal => medal.id === 'bronze').ms;
    assert.ok(lap.snapshot().timeMs <= bronze,
      entry.id + ' medals at ' + lap.snapshot().timeMs + 'ms (bronze ' + bronze + 'ms)');
  }
});

test('Trackbound counts a campaign best only on its own layout', () => {
  const page = load();
  const T = page.sandbox.__test;
  const entry = T.CAMPAIGN[0];
  const layout = T.layoutOf(entry.blocks);
  T.saved().best[entry.id] = { ms: 9000, layout: 'start|finish' };
  assert.equal(T.campaignBest(entry), null, 'a time from another road does not count');
  assert.equal(T.bestOnLayout({ ms: 9000 }, layout), false, 'a record with no stamp does not count');
  T.saved().best[entry.id] = { ms: 9000, layout };
  assert.ok(T.campaignBest(entry) && T.campaignBest(entry).ms === 9000, 'a current best still counts');
  T.saved().best[entry.id] = { ms: 9000, layout: layout + '|straight' };
  assert.equal(T.campaignBest(entry), null, 'adding one piece invalidates the record');
  // The same rule hides the time in the menu and withholds it from the server
  // pace set, so a stale row cannot be published again.
  assert.equal(T.campaignBest(entry), null);
});

test('Trackbound keeps a fast car on the inside of a loop', () => {
  const page = load();
  const T = page.sandbox.__test;
  const index = T.CAMPAIGN.findIndex(entry => entry.id === 'loophole');
  assert.ok(index >= 0, 'Loophole is still in the campaign');
  T.startCampaign(index);
  const car = T.car();
  const points = T.centerline(T.world());
  // The centre-line samples that belong to a Loop block, so the check only
  // looks while the car is actually on one.
  let at = 0;
  const loops = [];
  for (const link of T.world().chain) {
    const samples = link.def.samples || 12;
    if (link.def.name === 'Loop') loops.push([at, at + samples]);
    at += samples;
  }
  assert.ok(loops.length >= 2, 'the course still has its two loops');
  const onLoop = i => loops.some(([a, b]) => i >= a && i <= b);
  let nearest = 0, checked = 0;
  for (let step = 0; step < 120 * 20 && T.race.state !== 'finished'; step++) {
    let best = nearest, bestDistance = Infinity;
    for (let i = 0; i < points.length; i++) {
      const distance = Math.hypot(points[i].p[0] - car.p[0], points[i].p[1] - car.p[1], points[i].p[2] - car.p[2]);
      if (distance < bestDistance) { bestDistance = distance; best = i; }
    }
    nearest = best;
    let ahead = best, travelled = 0;
    while (ahead < points.length - 1 && travelled < 18) {
      travelled += Math.hypot(points[ahead + 1].p[0] - points[ahead].p[0],
        points[ahead + 1].p[1] - points[ahead].p[1], points[ahead + 1].p[2] - points[ahead].p[2]);
      ahead++;
    }
    const target = points[ahead], u = car.u, f = car.f;
    const right = [u[1] * f[2] - u[2] * f[1], u[2] * f[0] - u[0] * f[2], u[0] * f[1] - u[1] * f[0]];
    const toTarget = [target.p[0] - car.p[0], target.p[1] - car.p[1], target.p[2] - car.p[2]];
    const angle = Math.atan2(toTarget[0] * right[0] + toTarget[1] * right[1] + toTarget[2] * right[2],
      toTarget[0] * f[0] + toTarget[1] * f[1] + toTarget[2] * f[2]);
    // Hold the car at the top of its boost range: this is the speed the report
    // says lets it fall through the loop.
    const pace = Math.hypot(car.v[0], car.v[1], car.v[2]) || 1;
    car.v = [car.v[0] * 82 / pace, car.v[1] * 82 / pace, car.v[2] * 82 / pace];
    if (car.grounded && onLoop(nearest)) {
      for (const wheel of T.CAR.wheels) {
        const origin = [0, 1, 2].map(k => car.p[k] + f[k] * wheel[1] + right[k] * wheel[0]);
        const hit = T.raycast(T.world().mesh, origin, [-u[0], -u[1], -u[2]], 3.1);
        assert.ok(hit, 'every wheel still sees the road on the loop');
        assert.ok(hit.t > 0.02, 'the wheel is not inside the road (t=' + hit.t.toFixed(2) + ')');
        const facing = u[0] * hit.n[0] + u[1] * hit.n[1] + u[2] * hit.n[2];
        assert.ok(facing > 0.85, 'the surface still faces the chassis');
      }
      checked++;
    }
    T.stepRace(1 / 120, {
      gas: true,
      brake: false,
      steer: -Math.max(-1, Math.min(1, angle * 2.6)),
      handbrake: false
    });
  }
  assert.ok(checked > 100, 'the car rode both loops (' + checked + ' steps)');
  assert.equal(T.race.state, 'finished', 'it reached the finish at speed');
});

test('Trackbound weather never spins a parked kart or lifts it out of standing water', () => {
  const page = load();
  const T = page.sandbox.__test;
  // A thunderstorm on the grid, then the lights: the hail must leave the kart
  // pointing the way the start pad put it, whether it waits or rolls away.
  const storm = T.buildTrack(['start', 'sprint', 'straight', 'straight', 'finish'],
    { id: 'grid', name: 'Grid', author: 40000, weather: 'storm' });
  T.useTrack(storm);
  const car = T.car();
  const pad = car.p.slice();
  for (let step = 0; step < 120 * 15; step++) T.stepRace(1 / 120, {});
  assert.ok(Math.hypot(car.p[0] - pad[0], car.p[1] - pad[1], car.p[2] - pad[2]) < 0.05,
    'the parked kart stayed on the start pad');
  const heading = T.world().spawn.z;
  for (let step = 0; step < 120 * 15; step++) {
    T.stepRace(1 / 120, { gas: true, steer: 0 });
    if (T.race.state === 'running' && step === 0) break;
  }
  assert.ok(car.f[0] * heading[0] + car.f[1] * heading[1] + car.f[2] * heading[2] > 0.99,
    'the run begins facing down the road');
  // Standing water slows the kart and leaves it on the road: the wade follows
  // the surface, so it can never add height.
  const rain = T.buildTrack(['start', 'sprint', 'straight+puddle', 'straight+puddle', 'finish'],
    { id: 'wet', name: 'Wet', author: 40000, weather: 'rain' });
  T.useTrack(rain);
  const wet = T.car();
  const floor = wet.p[1];
  let wetFrames = 0, lift = 0;
  for (let step = 0; step < 120 * 8; step++) {
    T.stepRace(1 / 120, { gas: true });
    if (T.race.weather && T.race.weather.cue === 'standing water') {
      wetFrames++;
      lift = Math.max(lift, wet.p[1] - floor);
    }
    if (T.race.state === 'finished') break;
  }
  assert.ok(wetFrames > 10, 'the kart drove through standing water (' + wetFrames + ' frames)');
  assert.ok(lift < 0.4, 'the water did not lift the kart (max rise ' + lift.toFixed(2) + ')');
  assert.equal(wet.grounded, true, 'it stayed on the surface');
});
