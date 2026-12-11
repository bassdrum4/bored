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
    // Protects the first rule: the zookeeper moves on the cage wall and a
    // cracked brick grows back one layer at a time for points.
    it('the zookeeper runs around the cage and repairs a broken wall brick', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const startedAt = zoo.zeke.s;
        input.right = true;
        updateZoo(0.1);
        input.right = false;
        const walkedTo = zoo.zeke.s;

        zoo.wall.top[4].hp = 0;
        zoo.zeke.s = 45;          // directly over brick 4 on the top wall
        zoo.timer = 40;
        zoo.repairT = 0;
        const scoreBefore = score;
        for (let frame = 0; frame < 8; frame++) updateZoo(1 / 60);

        return {
          moved: walkedTo !== startedAt,
          brickHp: zoo.wall.top[4].hp,
          repairPay: score - scoreBefore
        };
      });

      assert.equal(facts.moved, true, 'right moves the zookeeper along the wall');
      assert.ok(facts.brickHp > 0, 'the broken brick was rebuilt');
      assert.ok(facts.repairPay > 0, 'repairing pays points');
    });

    // Protects the escape loop: an animal damages a brick, passes through the
    // hole and then runs along the outside of the pen where the zookeeper is.
    it('an animal breaks a brick, leaves the cage and runs around the pen', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(0);
        beginPlay();
        const animal = zoo.animals.find(a => a.kind === 'elephant' && !a.escaped);
        animal.x = 100;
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

      assert.equal(facts.spawnSecond, 28.8, 'the net is due at the same fuse mark every round');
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

    // Protects the timed round and overview: the fuse runs for 45 seconds,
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

      assert.equal(facts.timerMax, 45, 'a cage round gives 45 seconds to survive');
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
    // Protects the tower: its ledges move, a jump can land on one, and
    // reaching Zelda at the top clears the stage with a rescue bonus.
    it('the tower boss is a climb over moving platforms to the princess', async t => {
      const page = await openGame(t);
      const facts = await page.evaluate(() => {
        startStage(3);
        beginPlay();
        platform.spawnT = 0;
        updatePlatform(0.05);
        const coconutsAppeared = platform.coconuts.length > 0;
        platform.spawnT = 99;      // hold the rest for the movement checks
        platform.coconuts = [];
        const ledge = platform.ledges[1];
        const ledgeX = ledge.x;
        updatePlatform(0.2);
        const ledgeMoved = Math.abs(ledge.x - ledgeX) > 0.1;

        const zeke = platform.zeke;
        zeke.grounded = null;
        zeke.x = ledge.x + 20;
        zeke.y = ledge.y - ZEKE_H - 2;
        zeke.vy = 2;
        const scoreBeforeLanding = score;
        updatePlatform(1 / 60);
        const landed = zeke.grounded === ledge;
        const landingPay = score - scoreBeforeLanding;

        const top = platform.ledges[5];
        zeke.x = 154;
        zeke.y = top.y - ZEKE_H;
        zeke.vy = 0;
        zeke.grounded = top;
        updatePlatform(1 / 60);

        return {
          mode,
          coconutsAppeared,
          ledgeMoved,
          landed,
          landingPay,
          state,
          title: summary && summary.title,
          kind: summary && summary.kind,
          bonus: summary && summary.total
        };
      });

      assert.equal(facts.mode, 'platform', 'the tower is its own platform stage');
      assert.equal(facts.coconutsAppeared, true, 'the monkey throws coconuts down the tower');
      assert.equal(facts.ledgeMoved, true, 'the floating platforms move under the zookeeper');
      assert.equal(facts.landed, true, 'a falling zookeeper lands on a floating platform');
      assert.ok(facts.landingPay > 0, 'climbing a platform pays points');
      assert.equal(facts.state, 'clear', 'reaching the top ends the boss stage');
      assert.equal(facts.title, 'ZELDA RESCUED!', 'reaching the top saves the princess');
      assert.equal(facts.kind, 'platform', 'the overview is the tower clear screen');
      assert.ok(facts.bonus > 0, 'saving Zelda pays a boss bonus');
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
