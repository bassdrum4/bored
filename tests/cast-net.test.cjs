'use strict';
// Cast Net is an admin-preview game: one self-contained document. These tests
// load the real document in Chrome, use its small __test bridge and check the
// shop, the net cooldown, the catch wall and the area unlocks. Read top to
// bottom: every `it` names one rule and the comment says what it protects.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');

const root = path.resolve(__dirname, '..');
const GAME_PATH = '/games/content/cast-net.html';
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

// A fresh private context means saved coins, upgrades and catches from one
// test never leak into another.
async function openGame(t) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  t.after(async () => {
    await context.close();
    assert.deepEqual(errors, [], 'the game raised no page errors');
  });
  await page.setRequestInterception(true);
  page.on('request', request => request.url().startsWith(site.origin) ? request.continue() : request.abort());
  await page.setViewport({ width: 1000, height: 760 });
  await page.goto(site.origin + GAME_PATH, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__test === 'object');
  return page;
}

describe('Cast Net', () => {
  before(async () => {
    const executablePath = findChrome();
    assert.ok(executablePath, 'Set CHROME_PATH to run the Cast Net browser checks');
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

  // Protects the release gate: Cast Net stays a hidden admin preview and never
  // appears in the public library, its discovery data or its score rules.
  it('stays an admin preview and is not in the public catalog', async () => {
    const { ORDER, ADMIN_PREVIEWS } = await import('../src/games/catalog.js');
    const { DISCOVERY } = await import('../src/games/discovery.js');
    const rules = JSON.parse(fs.readFileSync(path.join(root, 'src/games/score-rules.json'), 'utf8'));
    const html = fs.readFileSync(path.join(root, 'src/games/content/cast-net.html'), 'utf8');

    assert.equal(ADMIN_PREVIEWS['cast-net'], 'Cast Net');
    assert.ok(!ORDER.some(([slug]) => slug === 'cast-net'), 'no public card is added');
    assert.equal(DISCOVERY['cast-net'], undefined, 'no public discovery entry is added');
    assert.equal(rules['cast-net'], undefined, 'no shared score rule is added');
    assert.doesNotMatch(html, /<(?:script|link|img)[^>]+(?:src|href)=["']https?:/i, 'the game uses no remote assets');
  });

  // Protects the parts that already worked: 70 seconds, the jetty, three bait,
  // a shoaling fish, the koi and the jellyfish that jams the net.
  it('keeps the 70 second jetty run, its bait, the koi and the jellyfish', async t => {
    const page = await openGame(t);
    const facts = await page.evaluate(() => {
      const t = window.__test;
      t.startRun();
      const run = {
        timeLeft: t.state.timeLeft,
        runLength: t.runLengthMs(),
        bait: t.state.baitCount,
        area: t.currentArea()
      };
      t.dropBait();
      const bait = { left: t.state.baitCount, dropped: !!t.bait() };
      t.catchOne('minnow');
      t.catchOne('bream');
      const combo = t.state.combo;
      t.catchOne('jelly');
      return {
        run, bait, combo,
        jellyJam: t.jam(),
        jellyCombo: t.state.combo,
        minnowShoals: t.TYPES.minnow.shoal === true,
        koiIsRare: t.TYPES.koi.rare === true,
        jettyHasKoi: t.AREAS[0].fish.some(([kind]) => kind === 'koi')
      };
    });

    assert.equal(facts.run.timeLeft, 70000, 'a base run is 70 seconds');
    assert.equal(facts.run.runLength, 70000);
    assert.equal(facts.run.bait, 3, 'a base run starts with three bait');
    assert.equal(facts.run.area, 'jetty', 'the jetty is the starting area');
    assert.equal(facts.bait.left, 2, 'dropping bait spends one');
    assert.equal(facts.bait.dropped, true, 'bait appears in the water');
    assert.equal(facts.combo, 2, 'two catches grow the combo');
    assert.ok(facts.jellyJam > 0, 'the jellyfish jams the net');
    assert.equal(facts.jellyCombo, 0, 'the jellyfish breaks the streak');
    assert.equal(facts.minnowShoals, true, 'minnows still travel as a shoal');
    assert.equal(facts.koiIsRare, true, 'the koi is still a rare fish');
    assert.equal(facts.jettyHasKoi, true, 'the koi still belongs to the jetty');
  });

  // Protects the exact cast wait: one throw, then a 2.00 second block that
  // clears as time passes and a ring/bar can fill.
  it('waits exactly two seconds after a cast before the next throw', async t => {
    const page = await openGame(t);
    const facts = await page.evaluate(() => {
      const t = window.__test;
      t.startRun();
      const first = t.throwNet(400, 250);
      const cooldown = t.cooldown();
      const max = t.cooldownMax();
      const second = t.throwNet(120, 120);
      t.update(1);
      const half = t.cooldown();
      t.update(1.05);
      const ready = t.cooldown();
      const far = t.throwNet(0, 0);
      const distance = far ? Math.hypot(far.tx - t.view.w * 0.5, far.ty - t.view.waterH) : null;
      return { first: !!first, cooldown, max, second, half, ready, distance, reach: t.maxReach() };
    });

    assert.equal(facts.first, true, 'the first cast is accepted');
    assert.equal(facts.cooldown, 2, 'the starting cooldown is exactly two seconds');
    assert.equal(facts.max, 2, 'the ring uses that same two second length');
    assert.equal(facts.second, null, 'a second cast during the wait is refused');
    assert.ok(Math.abs(facts.half - 1) < 0.02, 'one second later half the wait is left');
    assert.equal(facts.ready, 0, 'the wait reaches zero');
    assert.ok(facts.distance <= facts.reach + 1, 'a far click is clamped to the net reach');
  });

  // Protects the shop: a purchase spends coins, raises the level, changes the
  // live game numbers and survives a reload under the cast-net storage prefix.
  it('buys upgrades with coins and keeps them after a reload', async t => {
    const page = await openGame(t);
    const before = await page.evaluate(() => ({
      coins: __test.coins(), radius: __test.netRadius(), cooldown: __test.cooldownSeconds(),
      run: __test.runLengthMs(), bait: __test.baitMax(), reach: __test.maxReach(),
      koiWeight: __test.weightFor('koi')
    }));

    await page.evaluate(() => {
      __test.grantCoins(10000);
      for (const key of ['net', 'reach', 'speed', 'bait', 'time', 'luck']) __test.buyUpgrade(key);
    });
    const bought = await page.evaluate(() => ({
      coins: __test.coins(), levels: { ...__test.upgrades }, radius: __test.netRadius(),
      cooldown: __test.cooldownSeconds(), run: __test.runLengthMs(), bait: __test.baitMax(),
      reach: __test.maxReach(), legend: __test.legendDelay(__test.upgrades.luck),
      koiWeight: __test.weightFor('koi')
    }));

    assert.equal(bought.coins, 8300, 'all six first levels cost 1700 coins');
    assert.deepEqual(bought.levels, { net: 1, reach: 1, speed: 1, bait: 1, time: 1, luck: 1 });
    assert.ok(bought.radius > before.radius, 'the wider net catches a larger circle');
    assert.ok(bought.reach > before.reach, 'the longer reach throws farther');
    assert.equal(bought.cooldown, 1.85, 'the faster net cuts the cooldown');
    assert.equal(bought.run, 80000, 'the longer run adds ten seconds');
    assert.equal(bought.bait, 4, 'the extra bait adds one bait');
    assert.equal(bought.legend, 27, 'lucky bait brings the rare fish sooner');
    assert.ok(bought.koiWeight > before.koiWeight, 'lucky bait raises a rare fish chance');

    await page.click('#open-shop');
    const shop = await page.evaluate(() => ({
      titleHidden: document.querySelector('#start-screen').hidden,
      visible: !document.querySelector('#upgrade-screen').hidden,
      level: document.querySelector('#shop-list .shop-item h3 span').textContent,
      nextPrice: document.querySelector('#shop-list .shop-item button').textContent,
      coins: document.querySelector('#shop-coins').textContent
    }));
    assert.equal(shop.titleHidden, true, 'the shop replaces the title screen');
    assert.equal(shop.visible, true);
    assert.equal(shop.level, 'Lv 1 / 4', 'the shop names the level you own');
    assert.equal(shop.nextPrice, '210 coins', 'the shop names the next price');
    assert.equal(shop.coins, 'You have 8300 coins', 'the shop names what you can spend');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.__test === 'object');
    const saved = await page.evaluate(() => ({
      coins: __test.coins(),
      levels: { ...__test.upgrades },
      keys: Object.keys(localStorage).filter(key => key.startsWith('bored.cast-net'))
    }));
    assert.equal(saved.coins, 8300, 'the coin balance survives a reload');
    assert.deepEqual(saved.levels, bought.levels, 'the upgrade levels survive a reload');
    assert.ok(saved.keys.includes('bored.cast-net.upgrades'), 'upgrades use the cast-net storage prefix');
    assert.ok(saved.keys.includes('bored.cast-net.coins'), 'coins use the cast-net storage prefix');
  });

  // Protects the catch wall and its end-of-run route: caught fish keep a count,
  // missing fish stay silhouetted, and the total counts unique species.
  it('records catches on the wall and opens it from the end screen', async t => {
    const page = await openGame(t);
    const wall = await page.evaluate(() => {
      const t = window.__test;
      t.startRun();
      t.catchOne('minnow');
      t.catchOne('minnow');
      t.catchOne('bream');
      t.state.score = 320;
      t.finishRun();
      document.querySelector('#end-wall').click();
      const tiles = [...document.querySelectorAll('#wall-list .wall-tile')];
      return {
        count: document.querySelector('#wall-count').textContent,
        minnow: tiles.find(tile => tile.querySelector('b')?.textContent === 'Minnow')?.innerText,
        caughtTiles: tiles.filter(tile => tile.classList.contains('caught')).length,
        lockedTiles: tiles.filter(tile => tile.classList.contains('locked')).length,
        uncaughtName: tiles.find(tile => tile.classList.contains('locked'))?.querySelector('b')?.textContent,
        lifetime: t.lifetime(),
        catches: { ...t.catches },
        wallOpen: !document.querySelector('#wall-screen').hidden,
        endHidden: document.querySelector('#end-screen').hidden
      };
    });

    assert.equal(wall.count, '2 of 20 caught', 'the wall counts unique fish types');
    assert.match(wall.minnow, /Caught 2/, 'a caught fish shows its name and count');
    assert.equal(wall.caughtTiles, 2, 'both caught species are full colour');
    assert.equal(wall.lockedTiles, 18, 'every other species stays locked');
    assert.equal(wall.uncaughtName, '???', 'an uncaught fish hides its name');
    assert.equal(wall.lifetime, 3, 'every caught fish counts toward area unlocks');
    assert.deepEqual(wall.catches, { minnow: 2, bream: 1 });
    assert.equal(wall.wallOpen, true, 'the wall opens from the end screen');
    assert.equal(wall.endHidden, true, 'the wall replaces the end screen');

    await page.click('#wall-back');
    assert.equal(await page.$eval('#end-screen', element => element.hidden), false,
      'Back returns to the end screen, not the title');
  });

  // Protects the four waters and their gates: a locked area shows its target,
  // the target unlocks it, and the chosen area is remembered.
  it('unlocks areas with a fish target and remembers the chosen area', async t => {
    const page = await openGame(t);
    const start = await page.evaluate(() => ({
      areas: __test.AREAS.length,
      current: __test.currentArea(),
      buttons: [...document.querySelectorAll('#area-pick button')].map(button => ({
        name: button.querySelector('b').textContent,
        target: button.querySelector('small').textContent,
        locked: button.disabled
      })),
      lists: __test.AREAS.map(area => ({
        name: area.name,
        fish: area.fish.filter(([kind]) => kind !== 'jelly').map(([kind]) => kind),
        legend: area.legend
      }))
    }));

    assert.equal(start.areas, 4, 'there are four areas');
    assert.equal(start.current, 'jetty');
    assert.equal(start.buttons[1].locked, true, 'the reef starts locked');
    assert.equal(start.buttons[1].target, '0 / 20 fish', 'a locked area shows its target');
    assert.equal(start.buttons[2].target, '0 / 60 fish');
    assert.equal(start.buttons[3].target, '0 / 120 fish');
    assert.deepEqual(start.lists.map(area => area.fish.length), [4, 4, 4, 4], 'each area has its own fish list');
    assert.equal(new Set(start.lists.map(area => area.legend)).size, 4, 'each area has its own big fish');
    const allFish = start.lists.flatMap(area => area.fish);
    assert.equal(new Set(allFish).size, allFish.length, 'a fish belongs to its own area');

    await page.evaluate(() => __test.setLifetime(20));
    const unlocked = await page.evaluate(() => {
      const reef = document.querySelectorAll('#area-pick button')[1];
      return { locked: reef.disabled, target: reef.querySelector('small').textContent };
    });
    assert.equal(unlocked.locked, false, 'the catch target unlocks the reef');
    assert.equal(unlocked.target, 'Open');

    await page.click('#area-pick button:nth-child(2)');
    assert.equal(await page.evaluate(() => __test.currentArea()), 'reef');
    assert.equal(await page.evaluate(() => localStorage.getItem('bored.cast-net.area')), '1',
      'the selected area is stored');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.__test === 'object');
    assert.equal(await page.evaluate(() => __test.currentArea()), 'reef', 'the selected area survives a reload');
    assert.equal(await page.$eval('#area-pick button:nth-child(2)', button => button.getAttribute('aria-pressed')), 'true');

    await page.click('#start');
    await page.waitForFunction(() => __test.state.phase === 'running');
    const reefKinds = await page.evaluate(() => [...new Set(__test.shoal().map(fish => fish.kind))]);
    assert.ok(reefKinds.includes('clown'), 'the reef seeds its own clownfish');
    assert.ok(!reefKinds.includes('minnow'), 'the jetty minnow is not in the reef list');
  });

  // Protects the run economy: the run score becomes coins at the end, and the
  // end screen offers the wall before the next cast.
  it('adds the run score to the coin balance when the run ends', async t => {
    const page = await openGame(t);
    await page.evaluate(() => {
      __test.startRun();
      __test.state.score = 640;
      __test.finishRun();
    });
    const end = await page.evaluate(() => ({
      coins: __test.coins(),
      hidden: document.querySelector('#end-screen').hidden,
      earned: document.querySelector('#end-coins').textContent,
      balance: document.querySelector('#end-coin-total').textContent,
      note: document.querySelector('#end-note').textContent,
      wallButton: !document.querySelector('#end-wall').hidden,
      phase: __test.state.phase,
      snapshot: __boredSnapshot()
    }));

    assert.equal(end.coins, 640, 'the run score is added to coins');
    assert.equal(end.hidden, false, 'the end screen appears');
    assert.equal(end.earned, '640', 'the end screen shows the coins earned');
    assert.equal(end.balance, '640', 'the end screen shows the new balance');
    assert.match(end.note, /640 coins added/);
    assert.equal(end.wallButton, true, 'the end screen offers the catch wall');
    assert.equal(end.phase, 'over');
    assert.equal(end.snapshot.finished, true, 'the run reports itself finished');
  });
});
