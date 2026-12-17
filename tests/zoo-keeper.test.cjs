'use strict';
// Zoo Keeper is one self-contained game document. These tests load that real
// document in Chrome, start a stage and step the game's own update functions,
// so each check proves a rule a player can reach. Read top to bottom: every
// `it` names one rule from the request and the comment says what it protects.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');

const root = path.resolve(__dirname, '..');
const GAME_PATH = '/games/content/zoo-keeper.html';
let site;
let browser;

function findChrome() {
  return [
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    'C:/Program Files/Google/Chrome/Application/chrome.exe'
  ].filter(Boolean).find(file => fs.existsSync(file));
}

// A fresh page keeps every test independent: score, lives and the stage plan
// start clean, and a page error in one rule fails that rule only.
async function openGame(t) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, [], 'the game raised no page errors');
  });
  await page.setRequestInterception(true);
  page.on('request', request => request.url().startsWith(site.origin) ? request.continue() : request.abort());
  await page.setViewport({ width: 800, height: 900 });
  await page.goto(site.origin + GAME_PATH, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof startStage === 'function');
  return page;
}

describe('Zoo Keeper', () => {
  before(async () => {
    const executablePath = findChrome();
    assert.ok(executablePath, 'Set CHROME_PATH to run the Zoo Keeper browser checks');
    site = await serve(path.join(root, 'src'));
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage']
    });
  });

  after(async () => {
    try { await browser?.close(); } finally { await site?.close(); }
  });

  describe('cage rules', () => {
    // Protects the first rule: the pressed direction follows the wall, and a
    // cracked brick grows back one layer at a time for points.
    it('the zookeeper follows the wall with the direction he presses', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        zoo.timer = 30; zoo.grace = 99; zoo.animals = []; zoo.items = [];
        const step = (s, keys) => {
          zoo.zeke.s = s; zoo.zeke.grounded = true; zoo.zeke.jumpZ = 0;
          Object.assign(input, { left: false, right: false, up: false, down: false }, keys);
          zoo.repairT = 0;
          const before = zoo.zeke.s;
          updateZoo(.05);
          Object.assign(input, { left: false, right: false, up: false, down: false });
          const delta = (zoo.zeke.s - before + 800) % 800;
          return delta > 400 ? delta - 800 : delta;
        };
        const topRight = step(32, { right: true });
        const rightDown = step(250, { down: true });
        const rightUp = step(250, { up: true });
        const rightSideways = step(250, { right: true });
        const bottomLeft = step(500, { left: true });
        const bottomRight = step(500, { right: true });
        const leftUp = step(700, { up: true });
        const leftDown = step(700, { down: true });
        const cornerLeft = step(205, { left: true });

        zoo.wall.top[4].hp = 0;
        zoo.zeke.s = 45;          // directly over brick 4 on the top wall
        zoo.timer = 30;
        zoo.repairT = 0;
        const scoreBefore = score;
        for (let frame = 0; frame < 8; frame++) updateZoo(1 / 60);
        return {
          topRight, rightDown, rightUp, rightSideways,
          bottomLeft, bottomRight, leftUp, leftDown, cornerLeft,
          brickHp: zoo.wall.top[4].hp,
          repairPay: score - scoreBefore,
          hint: document.querySelector('script').textContent.includes('UP/DOWN ON SIDES'),
          touchDown: !!document.getElementById('tdown')
        };
      });

      assert.ok(facts.topRight > 0, 'right moves right along the top wall');
      assert.ok(facts.rightDown > 0, 'down moves down the right wall');
      assert.ok(facts.rightUp < 0, 'up moves up the right wall');
      assert.equal(facts.rightSideways, 0, 'right does not drag him along the right wall');
      assert.ok(facts.bottomLeft > 0, 'left moves left along the bottom wall');
      assert.ok(facts.bottomRight < 0, 'right moves right along the bottom wall');
      assert.ok(facts.leftUp > 0, 'up moves up the left wall');
      assert.ok(facts.leftDown < 0, 'down moves down the left wall');
      assert.ok(facts.cornerLeft < 0, 'left at a right-wall corner steps onto the top wall');
      assert.ok(facts.brickHp > 0, 'the broken brick was rebuilt');
      assert.ok(facts.repairPay > 0, 'repairing pays points');
      assert.equal(facts.hint, true, 'the controls say which way to press on each wall');
      assert.equal(facts.touchDown, true, 'touch players also get a down button for the side walls');
    });

    // Protects the escape loop: an animal damages a brick, passes through the
    // hole and then runs along the outside of the pen where the zookeeper is.
    it('an animal breaks a brick, leaves the cage and runs around the pen', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const animal = zoo.animals.find(a => a.kind === 'elephant' && !a.escaped);
        animal.x = PATH.l + 45 * WALL_X;
        animal.y = PEN.t + animal.r - 0.5;
        animal.vx = 0;
        animal.vy = -1;
        animal.charge = 9;
        zoo.wall.top[4].hp = 1;

        updateInsideAnimal(animal, 1 / 60);
        const brickHp = zoo.wall.top[4].hp;
        for (let frame = 0; frame < 140 && !animal.escaped; frame++) {
          updateInsideAnimal(animal, 1 / 60);
        }
        const escaped = animal.escaped;
        const sBefore = animal.s;
        updateEscapedAnimal(animal, 1 / 60);

        return {
          brickHp,
          escaped,
          runsOnThePath: animal.s !== sBefore,
          insideTheTrack: animal.s >= 0 && animal.s < PATH.len
        };
      });

      assert.equal(facts.brickHp, 0, 'the animal knocked the last layer out');
      assert.equal(facts.escaped, true, 'the open brick lets the animal out of the cage');
      assert.equal(facts.runsOnThePath, true, 'the escapee keeps running around the pen');
      assert.equal(facts.insideTheTrack, true, 'the escapee stays on the perimeter track');
    });

    // Protects the scheduled power-up: the net is tied to the fuse, not to a
    // random drop, and touching it starts the seven second capture window.
    it('the net power-up appears at a fixed time and cages animals on touch', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const spawnSecond = Math.round(zoo.fuse[2] * zoo.timerMax * 10) / 10;
        zoo.timer = (1 - zoo.fuse[2]) * zoo.timerMax + 0.1;
        updateZoo(0.2);           // cross the net mark on the fuse
        const net = zoo.items.find(item => item.kind === 'net');
        const escapee = zoo.animals.find(animal => animal.escaped);
        const scoreBeforeNet = score;
        if (net) {
          // Jumping the fuse forward also releases the earlier fruit. Keep only
          // the net so a fruit that happens to share its spot cannot add points.
          zoo.items = [net];
          zoo.animals.filter(animal => animal.escaped).forEach(animal => { animal.s = (net.s + 400) % 800; });
          zoo.zeke.s = net.s;
          zoo.zeke.jumpZ = 0;
          updateZoo(0.01);
          escapee.s = zoo.zeke.s;
          updateZoo(1 / 60);
        }
        return {
          spawnSecond,
          appeared: !!net,
          netLeft: Math.round(zoo.net * 10) / 10,
          netMax: zoo.netMax,
          netPay: score - scoreBeforeNet,
          captured: !escapee.escaped,
          captures: zoo.captures
        };
      });

      assert.equal(facts.spawnSecond, 22.4, 'the net is due at the same fuse mark every round');
      assert.equal(facts.appeared, true, 'the net appears when the fuse reaches its mark');
      assert.equal(facts.netLeft, facts.netMax, 'taking the net gives the full power-up time');
      assert.ok(facts.netMax >= 5, 'the power-up lasts long enough to use');
      assert.equal(facts.netPay, 1000, 'the net pays a bonus item score as well');
      assert.equal(facts.captured, true, 'walking into an animal with the net cages it again');
      assert.equal(facts.captures, 1, 'the capture is counted for the round');
    });

    // Protects the fruit rule: the first fruit is 150, the next is about 300,
    // and every later fruit is worth more than the one before it.
    it('each fruit is worth more than the one before it', async t => {
      const page = await openGame(t);
      const values = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        zoo.grace = 5;
        const scored = [];
        for (const slot of [0, 1, 3]) {   // two fruits before the net, one after
          zoo.items = [];
          spawnZooItem(slot);
          const fruit = zoo.items[0];
          zoo.zeke.s = fruit.s;
          zoo.zeke.jumpZ = 0;
          zoo.repairT = 0;
          const scoreBefore = score;
          updateZoo(1 / 60);
          scored.push(score - scoreBefore);
        }
        return scored;
      });

      assert.deepEqual(values, [150, 300, 600], 'fruit values start at 150 and double');
      assert.ok(values.every((value, index) => index === 0 || value > values[index - 1]),
        'every fruit pays more than the one taken before it');
    });

    // Protects the jump combo: jumping over an escaped animal pays, and the
    // next successful jump pays more because the combo keeps climbing.
    it('a jump over an escaped animal scores, and each chained jump pays more', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const animal = zoo.animals.find(a => a.escaped);
        const jumpOverIt = () => {
          animal.s = zoo.zeke.s;
          zoo.zeke.grounded = false;
          zoo.zeke.jumpZ = 10;
          zoo.zeke.jumpV = 0;
          updateZoo(1 / 60);
          const scoreBefore = score;
          landZooJump();
          return score - scoreBefore;
        };
        const first = jumpOverIt();
        const firstCombo = combo;
        const second = jumpOverIt();
        return { first, firstCombo, second, secondCombo: combo };
      });

      assert.equal(facts.first, 100, 'a single jump pays the first jump value');
      assert.equal(facts.firstCombo, 1.5, 'a landed jump raises the combo');
      assert.equal(facts.second, 150, 'the next jump multiplies that value by the combo');
      assert.equal(facts.secondCombo, 2, 'chained jumps keep raising the combo');
    });

    // Protects the timed round and overview: the fuse runs for 35 seconds,
    // then the clear screen pays for each animal still inside the cage.
    it('the fuse ends the round and the overview pays for animals still caged', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const scoreBefore = score;
        const cagedBefore = zoo.animals.filter(a => !a.escaped).length;
        zoo.timer = 0.01;
        updateZoo(0.02);
        return {
          timerMax: zoo.timerMax,
          state,
          title: summary.title,
          cagedBefore,
          caged: summary.caged.length,
          bonus: summary.total,
          gained: score - scoreBefore,
          next: summary.next
        };
      });

      assert.equal(facts.timerMax, 35, 'a cage round gives 35 seconds to survive');
      assert.equal(facts.state, 'clear', 'the fuse ends the round');
      assert.equal(facts.title, 'STAGE CLEAR', 'the player sees the stage overview');
      assert.equal(facts.caged, facts.cagedBefore, 'the overview counts the animals still caged');
      assert.equal(facts.bonus, 1000, 'four caged elephants pay their table value');
      assert.equal(facts.gained, 1000, 'the bonus is added to the score');
      assert.equal(facts.next, 'CAGE 2', 'the overview names the next round');
    });
  });

  describe('stage flow', () => {
    // Protects the requested order: three cages, the tower, three harder cages
    // and the escalator boss. A change to the plan changes this test.
    it('plays three cages, the tower, three harder cages and the escalators', async t => {
      const page = await openGame(t);
      const modes = await page.evaluate(() => STAGE_PLAN.map(plan => plan.mode));
      assert.deepEqual(modes, ['zoo', 'zoo', 'zoo', 'platform', 'zoo', 'zoo', 'zoo', 'treadmill']);
    });
  });

  describe('boss rules', () => {
    // Protects the tower: six generated rows alternate direction, the bottom
    // row is the slow left-moving exception, fruit rides with its ledge, and
    // reaching Zelda still clears the stage.
    it('the tower uses six generated rows that alternate direction', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(3);
        beginPlay();
        const P = platform, zeke = P.zeke;
        P.spawnT = 99; P.grace = 99; P.coconuts = [];
        const rows = P.rows.map(row => ({
          dir: row.dir, w: row.w, x: row.x, y: row.y, bottom: !!row.bottom, fruit: !!row.fruit
        }));
        const bottom = P.rows[0], first = P.rows[1];
        const bottomStart = bottom.x, bottomWidth = bottom.w, firstStart = first.x;
        const fruitX = first.x + first.fruit.offset;
        updatePlatform(.2);
        const bottomMoved = bottom.x < bottomStart;
        const firstMoved = first.x > firstStart;
        const firstDelta = first.x - firstStart;
        const fruitMoved = first.x + first.fruit.offset - fruitX;
        const bottomWidthAfter = bottom.w;
        const extraCount = P.extra.length;
        const oldBottom = bottom.x;
        bottom.x = -W - 1;
        updatePlatform(1 / 60);
        const neverWraps = bottom.x < -W;
        bottom.x = oldBottom;

        // The fruit sits on the ledge and is collected by standing on it.
        first.x = 100; first.prevX = 100;
        zeke.grounded = first; zeke.x = first.x + first.fruit.offset; zeke.y = first.y - ZEKE_H; zeke.vy = 0;
        const fruitBefore = score;
        updatePlatform(1 / 60);
        const fruitPay = score - fruitBefore;

        // A row that leaves the screen waits, then comes back from off screen.
        const spawnRow = P.rows[3];
        spawnRow.x = W + 1; spawnRow.prevX = W;
        updatePlatform(1 / 60);
        const waiting = spawnRow.x === null;
        spawnRow.respawn = 0;
        updatePlatform(1 / 60);
        const spawnedOffscreen = spawnRow.x === -spawnRow.w;

        // Landing on a ledge pays its row value.
        first.x = 100; first.prevX = 100;
        zeke.grounded = null; zeke.x = 114; zeke.y = first.y - ZEKE_H - 2; zeke.vy = 2;
        const scoreBeforeLanding = score;
        updatePlatform(1 / 60);
        const landed = zeke.grounded === first;
        const landingPay = score - scoreBeforeLanding;

        // The top ledge pays 2,500; touching Zelda then pays the 5,000 rescue.
        const top = P.top;
        zeke.grounded = null; zeke.x = 100; zeke.y = top.y - ZEKE_H - 2; zeke.vy = 2;
        const topBefore = score;
        updatePlatform(1 / 60);
        const topPay = score - topBefore;
        zeke.grounded = top; zeke.x = 154; zeke.y = top.y - ZEKE_H; zeke.vy = 0;
        updatePlatform(1 / 60);

        return {
          mode, rowCount: rows.length, rows, screenW: W, bottomWidth, bottomWidthAfter,
          bottomMoved, firstMoved, firstDelta, fruitMoved, fruitPay, waiting, spawnedOffscreen, landed, landingPay, topPay, extraCount, neverWraps,
          state, title: summary && summary.title, kind: summary && summary.kind, bonus: summary && summary.total
        };
      });

      assert.equal(facts.mode, 'platform', 'the tower is its own platform stage');
      assert.equal(facts.rowCount, 6, 'the tower has six platform rows');
      assert.deepEqual(facts.rows.map(row => row.dir), [-1, 1, -1, 1, -1, 1],
        'the rows alternate, with the bottom row moving left');
      assert.equal(facts.rows.every(row => row.fruit), true, 'every generated ledge carries fruit');
      assert.equal(facts.waiting, true, 'a row that leaves the screen waits for the next ledge');
      assert.equal(facts.spawnedOffscreen, true, 'the next ledge enters from off screen');
      assert.equal(facts.bottomMoved, true, 'the bottom ledge moves left');
      assert.equal(facts.extraCount, 10, 'multiple ledges travel on each moving lane');
      assert.equal(facts.neverWraps, true, 'the bottom ledge exits permanently');
      assert.equal(facts.bottomWidthAfter, facts.bottomWidth, 'the bottom ledge does not shrink');
      assert.equal(facts.firstMoved, true, 'the first row moves right');
      assert.ok(Math.abs(facts.fruitMoved - facts.firstDelta) < 0.01, 'fruit rides with its platform');
      assert.equal(facts.fruitPay, 300, 'a low platform fruit pays its row value');
      assert.equal(facts.landed, true, 'a falling zookeeper lands on a moving ledge');
      assert.equal(facts.landingPay, 150, 'the second row pays its landing value');
      assert.equal(facts.topPay, 2500, 'the top ledge pays 2,500 without Zelda');
      assert.equal(facts.state, 'clear', 'reaching Zelda ends the boss stage');
      assert.equal(facts.title, 'ZELDA RESCUED!', 'reaching the top saves the princess');
      assert.equal(facts.kind, 'platform', 'the overview is the tower clear screen');
      assert.equal(facts.bonus, 5000, 'saving Zelda pays the 5,000 rescue');
    });

    // Protects the coconut hazard: a coconut that touches the zookeeper takes
    // a life, so the climb is not a free walk to the top.
    it('a falling coconut costs the zookeeper one life on the climb', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(3);
        beginPlay();
        const zeke = platform.zeke;
        platform.grace = 0;
        platform.coconuts = [{ x: zeke.x, y: zeke.y + 5, vx: 0, vy: 1, spin: 0, age: 0 }];
        const livesBefore = lives;
        updatePlatform(1 / 60);
        return { livesBefore, lives, state };
      });

      assert.equal(facts.lives, facts.livesBefore - 1, 'the coconut takes one life');
      assert.equal(facts.state, 'dying', 'the hit starts the lost-life pause');
    });

    // Protects the return route: after the rescue, the plan goes to three cage
    // rounds, and those rounds carry more animals and the lion in the last one.
    it('saving the princess leads to three harder cage rounds', async t => {
      const page = await openGame(t);
      const rounds = await page.evaluate(() => {
        startStage(3);
        beginPlay();
        stageClearBoss('platform');
        nextStage();
        const cages = [];
        for (let i = 0; i < 3; i++) {
          beginPlay();
          cages.push({
            round: stage.round,
            mode,
            name: stage.name,
            animals: zoo.animals.length,
            kinds: zoo.animals.map(animal => animal.kind)
          });
          if (i < 2) {
            zoo.timer = 0;
            updateZoo(1 / 60);    // clear this cage so nextStage can move on
            nextStage();
          }
        }
        return cages;
      });

      assert.deepEqual(rounds.map(cage => cage.round), [4, 5, 6], 'three cage rounds follow the rescue');
      assert.ok(rounds.every(cage => cage.mode === 'zoo'), 'all three are cage rounds');
      assert.ok(rounds.every(cage => cage.animals > 5), 'the return rounds hold more animals than cage 1');
      assert.ok(rounds[0].kinds.includes('rhino'), 'cage 4 adds the rhino');
      assert.ok(rounds[2].kinds.includes('lion'), 'cage 6 adds the lion');
    });

    // Protects the final boss: animals cross the treadmill floors, jumping one
    // pays, Up climbs each escalator, and the third climb reaches Zelda.
    it('the escalator boss makes you jump animals and climb three floors to Zelda', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(7);
        beginPlay();
        const belt = treadmill;

        belt.spawnT = 0;
        updateTreadmill(1 / 60);
        const obstacleAppeared = belt.obstacles.length > 0;

        belt.obstacles = [{ type: 'animal', kind: 'elephant', x: belt.x, dir: 1, speed: 1, w: 20, passed: false, jumped: false }];
        belt.jumpZ = 10;
        updateTreadmill(1 / 60);
        const jumped = belt.obstacles[0] && belt.obstacles[0].passed;
        const scoreBefore = score;
        landTreadmillJump();
        const jumpPay = score - scoreBefore;

        belt.jumpZ = 0;
        belt.jumpV = 0;
        belt.grounded = true;
        belt.obstacles = [];
        const climb = () => {
          upQueued = true;
          updateTreadmill(1 / 60);
          for (let frame = 0; frame < 40; frame++) updateTreadmill(1 / 60);
        };
        belt.x = 294;
        climb();
        const floorAfterFirst = belt.floor;
        belt.x = 26;
        climb();
        const floorAfterSecond = belt.floor;
        belt.x = 294;
        climb();
        const floorAfterThird = belt.floor;
        updateTreadmill(1 / 60);

        return {
          obstacleAppeared,
          jumped,
          jumpPay,
          floors: [floorAfterFirst, floorAfterSecond, floorAfterThird],
          state,
          title: summary && summary.title,
          kind: summary && summary.kind,
          bonus: summary && summary.total,
          lives
        };
      });

      assert.equal(facts.obstacleAppeared, true, 'animals and cages ride the treadmill floor');
      assert.equal(facts.jumped, true, 'jumping clears an animal on the belt');
      assert.ok(facts.jumpPay > 0, 'the jump pays points');
      assert.deepEqual(facts.floors, [1, 2, 3], 'Up at each end climbs all three floors');
      assert.equal(facts.state, 'clear', 'the third floor reaches the princess');
      assert.equal(facts.title, 'ZELDA SAFE!', 'the final boss ends with Zelda safe');
      assert.equal(facts.kind, 'treadmill', 'the overview is the escalator clear screen');
      assert.ok(facts.bonus >= 10000, 'the final boss pays a large bonus');
      assert.equal(facts.lives, 4, 'the final boss awards an extra life');
    });
  });
});

it('the Bored launcher sends a finished Zoo Keeper best while the game stays open', async t => {
  const zooSite = await serve(path.join(root, 'src'));
  let zooBrowser;
  t.after(async () => { try { await zooBrowser?.close(); } finally { await zooSite.close(); } });
  zooBrowser = await puppeteer.launch({ executablePath: findChrome(), headless: true, args: ['--no-sandbox'] });
  const page = await zooBrowser.newPage();
  const owner = 'zoo-board-fixture';
  const posts = [];
  await page.evaluateOnNewDocument(o => {
    if (window !== top) return;
    localStorage.setItem('bored.session', JSON.stringify({ access_token: 'fixture', refresh_token: 'fixture', expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: o, is_anonymous: false } }));
  }, owner);
  await page.setRequestInterception(true);
  page.on('request', req => {
    const addr = new URL(req.url());
    if (addr.origin === zooSite.origin || !/^https?:/.test(addr.protocol)) return req.continue();
    if (addr.hostname !== 'djdpttltfmwkofdrvkem.supabase.co') return req.abort();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS, PATCH' };
    const reply = data => req.respond({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(data) });
    if (req.method() === 'OPTIONS') return req.respond({ status: 204, headers });
    if (addr.pathname === '/rest/v1/profiles') return reply([{ id: owner, handle: 'ZooFixture' }]);
    if (addr.pathname === '/rest/v1/score_rules') return reply([{ game: 'zoo-keeper', label: 'Score', better: 'high', min_value: 1, max_value: 50000000 }]);
    if (addr.pathname === '/rest/v1/rpc/submit_score') {
      const submitted = JSON.parse(req.postData());
      posts.push(submitted);
      return reply({ status: 'accepted', best: submitted.p_value });
    }
    if (addr.pathname.startsWith('/auth/v1/')) return reply({ id: owner, is_anonymous: false });
    return reply([]);
  });
  await page.goto(zooSite.url);
  await page.waitForFunction(() => document.querySelector('#hub-loading')?.hidden && scoreRules.has('zoo-keeper'));
  await page.evaluate(() => openGame('zoo-keeper'));
  await page.waitForFunction(() => typeof document.querySelector('#frame')?.contentWindow?.__boredSnapshot === 'function');
  const frame = await (await page.$('#frame')).contentFrame();
  // Fixture score, real end-of-run and hub-posting paths; no live score is written.
  await frame.evaluate(() => { score = 1250; });
  assert.equal(await page.evaluate(() => captureHighScore({leaving: true})), false);
  assert.deepEqual(posts, []);
  await frame.evaluate(() => gameOver());
  await page.waitForFunction(o => JSON.parse(localStorage.getItem('bored.submitted.' + o) || '{}')['zoo-keeper'] === 1250, {}, owner);
  assert.equal(await page.evaluate(() => current), 'zoo-keeper');
  assert.deepEqual(posts, [{ p_game: 'zoo-keeper', p_value: 1250, p_receipt: true }]);
  assert.equal(await page.evaluate(() => localStorage.getItem('bored.high.zoo-keeper')), '1250');
});
