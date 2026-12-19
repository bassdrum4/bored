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
  // A guest collects the first present with no sign-in and it saves locally.
  await page.waitForFunction(() => document.querySelector('#hunt-count')?.textContent === '1');
  assert.equal(await page.$eval('#hunt-bo-line', el => el.textContent), 'Well... this is embarrassing.');
  assert.equal(await page.$eval('#hunt-guest-note', el => el.hidden), false);
  assert.equal(await page.$eval('#hunt-guest-note', el => el.textContent), 'Progress saves on this device.');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#auth-dialog')?.open)), false);
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('bored.giftHunt.guest')).found.storm ? ['storm'] : []), ['storm']);
  assert.equal(await page.$eval('#hunt-clues-heading', el => el.textContent), 'Clues');
  assert.equal(await page.$eval('#hunt-clues-note', el => el.textContent), 'Clues unlock in order.');
  assert.equal(await visible('#hunt-home-footprints'), false);
  // Clue 1 stays hidden; finding storm unlocks clue 2 and shows the next present.
  assert.equal(await page.$$eval('.hunt-clue', els => els.length), 1);
  assert.equal(await page.$$eval('.hunt-under-tree', els => els.length), 2);
  assert.equal(await page.$$eval('.hunt-under-tree.is-found', els => els.length), 1);
  assert.equal(await page.$$eval('.hunt-under-tree.is-missing', els => els.length), 1);
  assert.equal(await page.$$eval('.hunt-under-tree.is-missing', els => els[0].dataset.present), 'time');

  // The unlocked present opens without a lock; the first clue is still hidden.
  await click('.hunt-under-tree.is-missing');
  await page.waitForFunction(() => document.querySelector('#hunt-present-dialog')?.open);
  let dialog = await page.evaluate(() => ({
    title: document.querySelector('#hunt-dialog-title')?.textContent,
    state: document.querySelector('.hunt-dialog-state')?.textContent,
    clue: Boolean(document.querySelector('.hunt-dialog-clue')),
    hint: document.querySelector('.hunt-dialog-hint')?.textContent
  }));
  assert.equal(dialog.title, 'Just in Time');
  assert.equal(dialog.state, 'Missing');
  assert.equal(dialog.clue, true);
  assert.equal(dialog.hint, undefined);
  await page.evaluate(() => document.querySelector('#hunt-present-dialog').close());

  // Locked presents stay hidden: Bo's hat and the Lost and Found card wait their turn.
  await click('#home-nav');
  await page.waitForFunction(() => document.body.dataset.boredView === 'home');
  await click('#bo-intro');
  await pause(80);
  assert.equal(await page.evaluate(() => { const p = document.querySelector('#hunt-bo-present'); return Boolean(p && !p.hidden && p.classList.contains('is-visible')); }), false);
  assert.equal(await page.$eval('#bo-intro', el => el.getAttribute('role')), null);
  const search = async q => {
    await page.evaluate(value => { const input = document.querySelector('#q'); input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }, q);
    await pause(120);
    return page.evaluate(() => {
      const card = document.querySelector('#hunt-search-present');
      return card ? { name: card.querySelector('.name')?.textContent, detail: card.querySelector('.detail')?.textContent } : null;
    });
  };
  assert.equal(await search('nonsense'), null);
  for (const q of ['present', 'gift', 'lost and found']) assert.equal(await search(q), null, 'locked search card for ' + q);
  await page.evaluate(() => { const input = document.querySelector('#q'); input.value = ''; input.dispatchEvent(new Event('input', { bubbles: true })); });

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
  assert.equal(mobile.clues, 1);
  assert.equal(mobile.presents, 2);
  assert.equal(mobile.scene, true);
  assert.equal(mobile.navVisible, true);
  assert.equal(mobile.footprintsHidden, true);

  // Saved guest progress keeps both shortcuts visible even without the discovery flag.
  const guestReentry = await page.evaluate(() => {
    localStorage.removeItem('bored.giftHunt.entered');
    window.dispatchEvent(new Event('bored:identity'));
    return {
      navHidden: document.querySelector('#gift-hunt-nav').hidden,
      moreHidden: document.querySelector('#gift-hunt-more').hidden,
      count: document.querySelector('#hunt-count').textContent
    };
  });
  assert.deepEqual(guestReentry, { navHidden: false, moreHidden: false, count: '1' });
  assert.deepEqual(errors, []);
});
