const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { serve } = require('./serve.cjs');
const puppeteer = require('puppeteer-core');

test('Bo’s Lost Christmas: guest browse, clues, search card, hat, snow trail and mobile layout', async t => {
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
  await page.goto(site.url);
  await page.waitForFunction(() => document.querySelector('#hub-loading')?.hidden);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const click = selector => page.evaluate(s => { const el = document.querySelector(s); if (!el) return; if (typeof el.click === 'function') el.click(); else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); }, selector);
  const closeAuth = () => page.evaluate(() => { const d = document.querySelector('#auth-dialog'); if (d?.open) d.close(); });
  const visible = selector => page.evaluate(s => { const el = document.querySelector(s); return Boolean(el && !el.hidden && getComputedStyle(el).display !== 'none'); }, selector);

  // Prominent Gift Hunt tab and no retired Game Zero archive for a guest.
  const nav = await page.evaluate(() => {
    const a = document.querySelector('#gift-hunt-nav');
    return { text: a?.textContent.trim(), icon: Boolean(a?.querySelector('.gift-nav-icon')), href: a?.getAttribute('href') };
  });
  assert.match(nav.text, /Gift Hunt/);
  assert.equal(nav.icon, true);
  assert.equal(nav.href, '#gift-hunt');
  assert.equal(await page.evaluate(() => Boolean(document.querySelector('#hunt-archive'))), false);

  // Homepage snow trail is visible on home and hidden on other pages.
  assert.equal(await visible('#hunt-home-snow'), true);
  assert.equal(await visible('#hunt-storm-present'), true);

  // Gift Hunt page: guest can browse all clues, missing presents and Bo's opening line.
  await click('#gift-hunt-nav');
  await page.waitForFunction(() => document.body.dataset.boredView === 'gift-hunt' && !document.querySelector('#gift-hunt').hidden);
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');
  assert.equal(await page.$eval('#hunt-bo-line', el => el.textContent), 'Well... this is embarrassing.');
  assert.equal(await page.$$eval('.hunt-clue', els => els.length), 12);
  assert.equal(await page.$$eval('.hunt-clue:not(.is-found)', els => els.length), 12);
  assert.equal(await page.$$eval('.hunt-under-tree.is-missing', els => els.length), 12);
  assert.equal(await page.$eval('#hunt-guest-note', el => el.hidden), false);
  assert.equal(await page.$eval('#hunt-clues-heading', el => el.textContent), '12 missing presents');
  assert.equal(await visible('#hunt-home-snow'), false);

  // Clicking a missing present reveals its clue in the dialog.
  await click('.hunt-under-tree.is-missing');
  await page.waitForFunction(() => document.querySelector('#hunt-present-dialog')?.open);
  const dialog = await page.evaluate(() => ({
    state: document.querySelector('.hunt-dialog-state')?.textContent,
    clue: document.querySelector('.hunt-dialog-clue')?.textContent.trim(),
    where: Boolean(document.querySelector('.hunt-dialog-where'))
  }));
  assert.equal(dialog.state, 'Still missing');
  assert.ok(dialog.clue.length > 15);
  assert.equal(dialog.where, false);
  await page.evaluate(() => document.querySelector('#hunt-present-dialog').close());

  // Guest claim attempts open sign-in and never save progress.
  await click('#home-nav');
  await page.waitForFunction(() => document.body.dataset.boredView === 'home');
  await click('#hunt-storm-present');
  await page.waitForFunction(() => document.querySelector('#auth-dialog')?.open);
  await closeAuth();
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');

  // Bo's hat lifts to show the miniature present; collecting it asks for sign-in.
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
    assert.match(card.detail, /wrapped and waiting/i);
  }
  await click('#hunt-search-present');
  await page.waitForFunction(() => document.querySelector('#auth-dialog')?.open);
  await closeAuth();
  assert.equal(await page.$eval('#hunt-count', el => el.textContent), '0');

  // Mobile layout: Gift Hunt fits the viewport and keeps all clues and the tab reachable.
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
    snowHidden: getComputedStyle(document.querySelector('#hunt-home-snow')).display === 'none'
  }));
  assert.ok(mobile.overflow <= 1, 'no horizontal overflow: ' + mobile.overflow);
  assert.equal(mobile.clues, 12);
  assert.equal(mobile.presents, 12);
  assert.equal(mobile.scene, true);
  assert.equal(mobile.navVisible, true);
  assert.equal(mobile.snowHidden, true);
  assert.deepEqual(errors, []);
});
