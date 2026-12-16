// CHROME_PATH=/path/to/chrome node scripts/capture-previews.mjs
// Captures real offline gameplay. Run in a fresh profile; no account or network
// needed. The hub is served over loopback from src/, the same tree the site
// deploys, because the page is modules and cannot run from file://.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { serve } from '../tests/serve.cjs';
const root = path.resolve(import.meta.dirname, '..');
const shots = path.join(root, '_build/game-previews');
await fs.mkdir(shots, { recursive: true });
const site = await serve(path.join(root, 'src'));
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/chromium', headless: true,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  async function freshPage(height = 600) {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    await page.setViewport({ width: 768, height, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    // Off-site requests are blocked, except Google Fonts: a game's webfont is part of how it looks.
    const allowed = /^https:\/\/(fonts\.(googleapis|gstatic)\.com|cdn\.jsdelivr\.net|trampoline\.turbowarp\.org|projects\.scratch\.mit\.edu|assets\.scratch\.mit\.edu|turbowarp\.org)\//;
    page.on('request', request => /^https?:/.test(request.url()) && !request.url().startsWith(site.origin + '/') && !allowed.test(request.url()) ? request.abort() : request.continue());
    await page.evaluateOnNewDocument(() => {
      let seed = 4981;
      Math.random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    });
    await page.goto(site.url);
    await page.addStyleTag({ content: '#player-menu,#hint,#challenge-progress{display:none!important}' });
    return page;
  }
  const catalog = await freshPage();
  const requested = new Set(process.argv.slice(2));
  const games = await catalog.evaluate(() => ORDER.filter(([slug]) => !EXTERNS[slug]));
  await catalog.close();
  const starts = {
    deep: '#btnDaily', sumo: '#opt-cpu', 'aim-lab': '#actions button',
    'void-runner': '#screen-overlay', simon: '#btnStart', snake: '#start',
    tank: '#m1', '8ball': '#btnCpu', tetris: '#start-btn',
    'brick-run': '#start', 'transit-chaos': '#start', ashcrown: '#btn-begin',
    trackbound: '#btnDaily', chess: '#new', mahjong: '#deal',
    'basket-random': '#start', 'ticket-to-ride': '#overlayActions button.primary',
    'cast-net': '#start', 'pinboard-agency': '#begin', 'lumen-swarm': '#soloBtn',
    'time-test': '#action'
  };
  const buttons = { pong: '1 PLAYER', 'gun-mayhem': '1 PLAYER vs CPU',
    'paper-io': 'Play', 'pulse-runner': 'Play', 'pokedoku': 'Play', 'poke-idle': 'New game' };
  const keys = { commanders: 'Space', qbert: 'Space', frogger: 'Space', 'pac-man': 'Space',
    'space-invaders': 'Space', asteroids: 'Space', breakout: 'Space', tank2: 'Digit1',
    'zoo-keeper': 'Space', 'dino-runner': 'Space' };
  for (const [slug] of games) {
    if (requested.size && !requested.has(slug)) continue;
    // Duck Life is one launcher for five Flash games, so its card is the
    // launcher and its game strip, not one game's title screen.
    if (slug === 'duck-life') {
      console.log('Capturing ' + slug + ' (launcher)');
      const launcher = await browser.newPage();
      await launcher.setViewport({ width: 768, height: 480, deviceScaleFactor: 1 });
      await launcher.goto(site.origin + '/games/content/duck-life/index.html');
      await new Promise(resolve => setTimeout(resolve, 800));
      await launcher.screenshot({ path: path.join(shots, slug + '.png') });
      await launcher.close();
      continue;
    }
    console.log('Capturing ' + slug);
    const page = await freshPage(['2048', 'memory', 'connect-four', 'wordle'].includes(slug) ? 900 : 600);
    // Iron Tide opens on an enlistment form for a first-time visitor; give the
    // capture a pilot so the card shows the menu and the island behind it.
    if (slug === 'iron-tide') await page.evaluate(() => localStorage.setItem('bored.iron-tide.profile', JSON.stringify({ callsign: 'SHOT', fid: 1, wins: 0 })));
    await page.evaluate(id => openGame(id), slug);
    await page.waitForFunction(() => document.querySelector('#frame').contentDocument?.body?.childElementCount > 0);
    const frame = await (await page.$('#frame')).contentFrame();
    await new Promise(resolve => setTimeout(resolve, 150));
    // Ashcrown turns its tutorial on until one is finished, and the card wants
    // the board, not a twelve-step overlay on top of it. One human against CPUs
    // also skips the handoff screen, which is for passing a device around.
    if (slug === 'ashcrown') await frame.evaluate(() => {
      const tutorial = document.querySelector('#opt-tutorial');
      if (tutorial) tutorial.checked = false;
      const humans = document.querySelector('#opt-humans');
      const cpus = document.querySelector('#opt-cpus');
      if (humans && cpus) {
        humans.value = '1';
        humans.dispatchEvent(new Event('change'));
        cpus.value = '3';
        cpus.dispatchEvent(new Event('change'));
      }
    });
    // Iron Tide generates the island and compiles its shaders before it drops
    // the loading plate, which takes a few seconds under software WebGL. Shoot
    // the menu over the live coastline rather than the loading screen.
    if (slug === 'iron-tide') await frame.waitForFunction(() => {
      const plate = document.querySelector('#load');
      return !plate || plate.style.display === 'none';
    }, { timeout: 120000 }).catch(() => {});
    if (starts[slug] && await frame.$(starts[slug])) {
      try { await frame.click(starts[slug]); } catch {}
    }
    if (buttons[slug]) await frame.evaluate(label => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === label)?.click(), buttons[slug]);
    async function press(code) {
      const key = code === 'Space' ? ' ' : code.startsWith('Digit') ? code.slice(5) : code.startsWith('Key') ? code.slice(3).toLowerCase() : code;
      const keyCode = code === 'Space' ? 32 : code.startsWith('Digit') ? Number(code.slice(5)) + 48 : code.startsWith('Key') ? code.toUpperCase().charCodeAt(0) : 0;
      await frame.evaluate(({ code, key, keyCode }) => document.dispatchEvent(new KeyboardEvent('keydown', { code, key, keyCode, which: keyCode, bubbles: true })), { code, key, keyCode });
      await new Promise(resolve => setTimeout(resolve, 80));
      await frame.evaluate(({ code, key, keyCode }) => document.dispatchEvent(new KeyboardEvent('keyup', { code, key, keyCode, which: keyCode, bubbles: true })), { code, key, keyCode });
    }
    if (keys[slug]) await press(keys[slug]);
    if (slug === 'dino-runner') {
      const canvas = await frame.$('canvas');
      if (canvas) await canvas.click();
      await page.keyboard.press('Space');
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
    if (slug === 'shapez') {
      const play = await frame.evaluateHandle(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Play'));
      if (play?.asElement()) await play.asElement().click();
      await new Promise(resolve => setTimeout(resolve, 3000));
    }
    if (slug === 'dungeon-deal') {
      const solo = await frame.$('[data-act="setup-mode:solo"]');
      if (solo) await solo.click();
      const start = await frame.$('[data-act="start"]');
      if (start) await start.click();
    }
    if (slug === 'thornfjord') {
      try {
        await frame.click('#btnCampaign');
        await frame.click('#lvList [data-lv]');
        await frame.click('#btnStart');
      } catch {}
    }
    if (slug === 'puzzle-box') {
      const puzzle = await frame.evaluateHandle(() => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith('Akari')));
      if (puzzle?.asElement()) await puzzle.asElement().click();
    }
    if (slug === 'paper-minecraft') {
      const player = page.frames().find(f => f.url().includes('/paper-minecraft/player.html'));
      await player?.waitForFunction(() => { const b = document.querySelector('#start'); return b && !b.disabled; }, { timeout: 180000 }).catch(() => {});
      const start = await player?.$('#start');
      if (start) await start.click();
      await new Promise(resolve => setTimeout(resolve, 8000));
    }
    if (slug === 'getaway-shootout') {
      await frame.waitForFunction(() => window.__boredSnapshot?.().loaded === true, { timeout: 90000 }).catch(() => {});
      await new Promise(resolve => setTimeout(resolve, 2500));
      const canvas = await frame.$('canvas');
      const box = await canvas?.boundingBox();
      if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await new Promise(resolve => setTimeout(resolve, 2500));
    }
    if (slug === 'ashcrown') {
      // Give the CPUs a couple of turns so the card is not one settler on an
      // empty map. Ending a turn with units still idle asks for confirmation,
      // and the closing tip sits over the corner, so both are cleared before
      // the shot.
      for (let turn = 0; turn < 3; turn++) {
        await press('Space');
        await frame.evaluate(() => document.querySelector('[data-act="end-confirm"]')?.click());
        await new Promise(resolve => setTimeout(resolve, 900));
      }
      await frame.evaluate(() => {
        document.querySelector('#modal [data-act="close"]')?.click();
        for (const id of ['#coach', '#toast']) {
          const bubble = document.querySelector(id);
          if (bubble) bubble.hidden = true;
        }
      });
    }
    if (slug === 'poke-gacha') {
      // A returning player's Pull screen: the starter picked (no pick screen),
      // a few vouchers, a ten-pull just made on the red Legendary UP machine
      // (its banner on the plate), the menu closed so the counts and both side
      // machines show.
      await frame.waitForFunction(() => typeof G === 'object' && typeof go === 'function');
      await frame.evaluate(() => {
        if (typeof picking !== 'undefined' && picking) { picking.at = 3; starterEnter(); starterEnter(); }
        const wallet = JSON.parse(parent.localStorage.getItem('bored.wallet'));
        wallet.entries['preview:grant'] = { at: Math.floor(Date.now() / 1000) - 100, g: { regular: 24, plus: 2, premium: 1, gold: 1, coins: 740, shards: 120 } };
        parent.localStorage.setItem('bored.wallet', JSON.stringify(wallet));
        machine = pref.machine = 'legend'; keep();
        go('pull');
        const pulled = G.pull({ voucher: 'regular', count: 10, machine: 'legend' });
        refreshTop();
        menuOpen = false;
        message = pulled.ok ? { text: pulled.eggs.length + ' eggs:', eggs: pulled.eggs } : null;
        updateScene();
      });
      // The pixel font, or the card shows the monospace fallback.
      await frame.waitForFunction(() => document.fonts.check('20px "Jersey 10"') && !document.querySelector('#frame').classList.contains('no-pixel'), { timeout: 10000 }).catch(() => {});
      await frame.evaluate(() => { refreshTop(); updateScene(); });
    }
    if (slug === 'snake') await press('ArrowRight');
    if (slug === 'minigolf') await frame.evaluate(() => { holeIndex = 4; loadHole(); });
    if (slug === '2048') for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ArrowDown']) await press(key);
    if (slug === 'wordle') for (const code of ['KeyC', 'KeyR', 'KeyA', 'KeyN', 'KeyE', 'Enter']) await press(code);
    if (slug === 'minesweeper') await frame.click('#board .cell');
    if (slug === 'tetris') for (const code of ['ArrowLeft', 'ArrowLeft', 'Space', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'Space', 'ArrowUp', 'Space', 'ArrowLeft', 'Space']) await press(code);
    if (slug === 'memory') await frame.click('.memory-card');
    if (slug === 'connect-four') {
      for (const key of ['1', '3', '2']) { await press(key); await new Promise(resolve => setTimeout(resolve, 400)); }
    }
    if (slug === 'typing-test') for (const code of ['KeyT', 'KeyH', 'KeyE', 'Space', 'KeyQ', 'KeyU', 'KeyI', 'KeyC', 'KeyK']) await press(code);
    if (slug === 'circuit') for (const code of ['ArrowUp', 'ArrowUp', 'ArrowLeft', 'ArrowUp']) await press(code);
    if (slug === 'ticket-to-ride') {
      // The first click starts the game and opens the destination-ticket
      // picker; keep the dealt tickets and build a small mid-game network so
      // the card shows the board rather than an empty map under an overlay.
      await frame.waitForSelector('#overlayActions button.primary', { timeout: 4000 });
      await frame.click('#overlayActions button.primary');
      await frame.evaluate(() => {
        const picks = [[13, 0], [17, 1], [33, 2], [61, 1], [79, 0], [86, 2], [8, 0], [55, 1], [26, 2], [74, 0]];
        for (const [id, owner] of picks) {
          const route = ROUTES[id];
          if (!route) continue;
          route.owner = owner;
          state.players[owner].trains -= route.cars;
          state.players[owner].score += ROUTE_POINTS[route.cars];
        }
        state.players[0].hand = { purple: 2, blue: 1, orange: 0, white: 3, green: 1, yellow: 0, black: 2, red: 2, locomotive: 1 };
        document.getElementById('overlay').hidden = true;
        state.phase = 'play';
        state.turn = 0;
        render();
      });
    }
    if (slug === 'scrabble') {
      // The board sits behind the player-choice overlay, so put a plausible
      // mid-game position on it instead of capturing the empty board.
      await frame.evaluate(() => window.__test.load({
        mode: 'computer', turn: 0, bag: [], scores: [42, 31],
        board: { 82: 's', 83: 'p', 84: 'a', 85: 'r', 86: 'e',
          98: 'g', 113: 'a', 128: 'm', 143: 'e',
          112: 'c', 114: 't', 157: 'r', 158: 'a', 159: 'i', 160: 'n' },
        racks: [['s', 'e', 'r', 'o', 'd', 'l', 'n'], ['a', 'b', 'c', 'd', 'e', 'f', 'g']]
      }));
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (slug === 'skatepark3d') {
      // The document opens on a title menu, and the card wants the downhill run
      // at speed rather than the menu over an idle skater. Start the run from
      // the game's own handle, skip the 3-2-1, hold push, and shoot the moment
      // the skater leaves the first kicker.
      await frame.waitForFunction(() => window.__G && window.__G.Game, { timeout: 30000 });
      await new Promise(resolve => setTimeout(resolve, 1200));
      await frame.evaluate(() => {
        const G = window.__G;
        G.UI.hide();
        G.Modes.start('downhill', 'run');
        G.Game.countdown = 0;
        G.Input.push = true;
      });
      await frame.waitForFunction(() => window.__G.Skater.state === 'air', { timeout: 20000 }).catch(() => {});
    }
    if (slug === 'basket-random') {
      // The wrapper frames a vendored Construct build. Its cover lifts when the
      // build loads, then the build shows its own PLAY screen inside a nested
      // frame, so click that and let a possession start before shooting the court.
      await frame.waitForFunction(() => document.querySelector('#cover').hidden === true, { timeout: 60000 });
      // The engine ignores a click that lands while it is still booting, so give
      // it a moment before the PLAY press and press again if it missed.
      await new Promise(resolve => setTimeout(resolve, 2000));
      const court = page.frames().find(candidate => candidate.url().includes('/basket-random/index.html'));
      const canvas = await court?.$('canvas');
      const box = await canvas?.boundingBox();
      if (box) {
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        // The house splash rolls into a one-player / two-player choice on its
        // own, and the menu wants a press on its arrow, not on the court.
        await new Promise(resolve => setTimeout(resolve, 5000));
        await page.mouse.move(box.x + box.width * .25, box.y + box.height * .60);
        await new Promise(resolve => setTimeout(resolve, 150));
        await page.mouse.click(box.x + box.width * .25, box.y + box.height * .60);
        await new Promise(resolve => setTimeout(resolve, 1800));
        await page.mouse.click(box.x + box.width * .25, box.y + box.height * .68);
        await new Promise(resolve => setTimeout(resolve, 2200));
      }
    }
    if (slug === 'sand') {
      const canvas = await frame.$('canvas');
      const box = await canvas?.boundingBox();
      if (box) {
        await page.mouse.move(box.x + box.width * .4, box.y + box.height * .25);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width * .6, box.y + box.height * .3, { steps: 35 });
        await page.mouse.up();
      }
    }
    await new Promise(resolve => setTimeout(resolve, ['memory', 'connect-four'].includes(slug) ? 60 : 1200));
    const candidates = await frame.$$('canvas, #board');
    // Basket Random draws inside a nested frame, so there is no canvas to find
    // here: shoot the wrapper's stage, which holds the framed court.
    let target = slug === 'basket-random' ? await frame.$('#stage') : null;
    let area = 0;
    if (!target) for (const node of candidates) {
      const box = await node.boundingBox();
      if (box && box.width * box.height > area) { area = box.width * box.height; target = node; }
    }
    const file = path.join(shots, slug + '.png');
    let box = await target?.boundingBox();
    // Poké Gacha's scene canvas covers the whole window; frame the machines,
    // from the tabs to the message box, with the side machines showing equally.
    if (slug === 'poke-gacha') {
      const wrap = await frame.$eval('#wrap', node => { const b = node.getBoundingClientRect(); return { x: b.x, y: b.y }; });
      box = { x: wrap.x - 26, y: wrap.y + 2, width: 600, height: 375 };
    }
    // Do not use ElementHandle.screenshot here: scrolling a canvas inside a
    // fixed iframe can make Chrome capture the underlying hub instead.
    const height = page.viewport().height;
    const x = Math.max(0, box?.x || 0), y = Math.max(0, box?.y || 0);
    await page.screenshot({ path: file, captureBeyondViewport: false, clip: {
      x, y, width: Math.min(box?.width || 768, 768 - x), height: Math.min(box?.height || height, height - y)
    } });
    console.log(slug + ': ' + (await frame.evaluate(() => [...document.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width).slice(0, 6).map(b => b.id + '=' + b.textContent.trim().slice(0, 25)).join(', '))));
    await page.close();
  }
} finally { await browser.close(); await site.close(); }
