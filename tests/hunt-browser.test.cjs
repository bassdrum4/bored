const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { serve } = require('./serve.cjs');
const puppeteer = require('puppeteer-core');

test('Bo’s Lost Christmas: hidden footprints, sequential clues, guest browse, search card, hat and mobile layout', async t => {
  const executablePath = [process.env.CHROME_PATH, path.join(process.env.PROGRAMFILES || '', 'Google/Chrome/Application/chrome.exe'), '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
  assert.ok(executablePath, 'Set CHROME_PATH to run the browser checks');
  const site = await serve(path.resolve(__dirname, '../src'));
  const browser = await puppeteer.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
  t.after(async () => { await browser.close(); await site.close(); });
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', r => r.url().startsWith(site.origin) || r.url().startsWith('data:') ? r.continue() : r.abort());
  // A direct #gift-hunt link cannot skip the footprints on a fresh visit.
  await page.goto(site.url + '#gift-hunt');
  await page.waitForFunction(() => document.querySelector('#hub-loading')?.hidden);
  await page.waitForFunction(() => document.body.dataset.boredView === 'home');
  assert.equal(await page.$eval('#gift-hunt', el => el.hidden), true);
  assert.equal(await page.$eval('#gift-hunt-nav', el => el.hidden), true);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const click = selector => page.evaluate(s => { const el = document.querySelector(s); if (!el) return; if (typeof el.click === 'function') el.click(); else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }, selector);
  const closeAuth = () => page.evaluate(() => { const d = document.querySelector('#auth-dialog'); if (d?.open) d.close(); });
  const visible = selector => page.evaluate(s => { const el = document.querySelector(s); return Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none'); }, selector);

  // Nothing about the hunt is visible on the homepage except faint footprints.
  assert.equal(await visible('#gift-hunt-nav'), false);
  assert.equal(await page.$eval('#gift-hunt-more', el => el.hidden), true);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#hunt-archive'))), false);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#hunt-home-snow'))), false);
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#hunt-storm-present'))), false);
  assert.equal(await visible('#hunt-home-footprints'), true);
  assert.equal(await page.$eval('#hunt-home-footprints', el => el.textContent.trim()), '');
  assert.equal(await page.$eval('#hunt-home-footprints', el => el.getAttribute('aria-label')), 'Follow the footprints');

  // Finding the footprints enters the hunt and reveals the Gift Hunt tab.
  await click('#hunt-home-footprints');
  await page.waitForFunction(() => document.body.dataset.boredView === 'gift-hunt' && !document.querySelector('#gift-hunt').hidden);
  assert.equal(await visible('#gift-hunt-nav'), true);
  assert.equal(await page.evaluate(() => localStorage.getItem('bored.giftHunt.entered')), 'true');
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');
  assert.equal(await page.$eval('#hunt-bo-line', el => el.textContent), 'Well... this is embarrassing.');
  assert.equal(await page.$$eval('.hunt-clue', els => els.length), 0);
  assert.equal(await page.$eval('#hunt-clues-empty', el => el.textContent), 'No clues yet.');
  assert.equal(await page.$$eval('.hunt-under-tree.is-missing', els => els.length), 12);
  assert.equal(await page.$eval('#hunt-guest-note', el => el.hidden), false);
  assert.equal(await page.$eval('#hunt-clues-heading', el => el.textContent), 'Clues');
  assert.equal(await page.$eval('#hunt-clues-note', el => el.textContent), 'Clues unlock in order.');
  assert.equal(await visible('#hunt-home-footprints'), false);

  // The first clue is hidden; later clues stay locked until the one before is found.
  await click('.hunt-under-tree.is-missing');
  await page.waitForFunction(() => document.querySelector('#hunt-present-dialog')?.open);
  let dialog = await page.evaluate(() => ({
    title: document.querySelector('#hunt-dialog-title')?.textContent,
    state: document.querySelector('.hunt-dialog-state')?.textContent,
    clue: Boolean(document.querySelector('.hunt-dialog-clue')),
    hint: document.querySelector('.hunt-dialog-hint')?.textContent
  }));
  assert.equal(dialog.title, 'Hidden present');
  assert.equal(dialog.state, 'Missing');
  assert.equal(dialog.clue, false);
  assert.equal(dialog.hint, 'No clue for this one.');
  await page.evaluate(() => document.querySelector('#hunt-present-dialog').close());

  await click('.hunt-under-tree.is-missing:nth-child(2)');
  await page.waitForFunction(() => document.querySelector('#hunt-present-dialog')?.open);
  dialog = await page.evaluate(() => ({
    title: document.querySelector('#hunt-dialog-title')?.textContent,
    state: document.querySelector('.hunt-dialog-state')?.textContent,
    clue: Boolean(document.querySelector('.hunt-dialog-clue')),
    hint: document.querySelector('.hunt-dialog-hint')?.textContent
  }));
  assert.equal(dialog.title, 'Locked present');
  assert.equal(dialog.state, 'Missing');
  assert.equal(dialog.clue, false);
  assert.equal(dialog.hint, 'Find the previous present to unlock this clue.');
  await page.evaluate(() => document.querySelector('#hunt-present-dialog').close());

  // Bo's hat lifts to show the miniature present; collecting it asks for sign-in.
  await click('#home-nav');
  await page.waitForFunction(() => document.body.dataset.boredView === 'home');
  await click('#bo-intro');
  await page.waitForFunction(() => { const p = document.querySelector('#hunt-bo-present'); return p && !p.hidden && p.classList.contains('is-visible'); });
  const reaction = await page.$eval('#hunt-bo-reaction', el => el.textContent);
  assert.match(reaction, /under my hat/i);
  await click('#hunt-bo-present');
  await page.waitForFunction(() => document.querySelector('#auth-dialog')?.open);
  await closeAuth();
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');

  // Lost and Found search card appears for present/gift/lost-and-found, not for nonsense.
  const search = async q => {
    await page.evaluate(value => { const input = document.querySelector('#q'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, q);
    await pause(120);
    return page.evaluate(() => {
      const card = document.querySelector('#hunt-search-present');
      return card ? { name: card.querySelector('.name')?.textContent, detail: card.querySelector('.detail')?.textContent } : null;
    });
  };
  assert.equal(await search('nonsense'), null);
  for (const q of ['present', 'gift', 'lost and found']) {
    const card = await search(q);
    assert.ok(card, 'search card for ' + q);
    assert.equal(card.name, 'Present');
    assert.equal(card.detail, 'A wrapped present. Click to open it.');
  }
  await click('#hunt-search-present');
  await page.waitForFunction(() => document.querySelector('#auth-dialog')?.open);
  await closeAuth();
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');

  // Mobile layout: Gift Hunt fits the viewport and keeps the tab reachable after entry.
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await page.evaluate(() => { const input = document.querySelector('#q'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await click('#gift-hunt-nav');
  await page.waitForFunction(() => document.body.dataset.boredView === 'gift-hunt' && !document.querySelector('#gift-hunt').hidden);
  await pause(150);
  const mobile = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    clues: document.querySelectorAll('.hunt-clue').length,
    presents: document.querySelectorAll('.hunt-under-tree').length,
    scene: Boolean(document.querySelector('#hunt-scene')),
    navVisible: (() => { const a = document.querySelector('#gift-hunt-nav'); return Boolean(a && a.offsetParent !== null); })(),
    footprintsHidden: (() => { const f = document.querySelector('#hunt-home-footprints'); return !f || getComputedStyle(f).display === 'none'; })()
  }));
  assert.ok(mobile.overflow <= 1, 'no horizontal overflow: ' + mobile.overflow);
  assert.equal(mobile.clues, 0);
  assert.equal(mobile.presents, 12);
  assert.equal(mobile.scene, true);
  assert.equal(mobile.navVisible, true);
  assert.equal(mobile.footprintsHidden, true);

  // Losing the discovery flag hides the tab again on an identity change.
  await page.evaluate(() => {
    localStorage.removeItem('bored.giftHunt.entered');
    window.dispatchEvent(new Event('bored:identity'));
  });
  await page.waitForFunction(() => document.querySelector('#gift-hunt-nav')?.hidden === true);
  assert.equal(await page.$eval('#gift-hunt-nav', el => el.hidden), true);
  assert.deepEqual(errors, []);
});
