const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');

test('homepage sort is visible, combines with filters, and persists', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(p => fs.existsSync(p));
  assert.ok(executablePath, 'Set CHROME_PATH to run browser verification');
  const site = await serve(path.resolve(__dirname, '../src'));
  let browser;
  t.after(async () => { try { await browser?.close(); } finally { await site.close(); } });
  browser = await puppeteer.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  await page.setRequestInterception(true);
  page.on('request', req => /^https?:/.test(req.url()) && !req.url().startsWith(site.origin) ? req.abort() : req.continue());
  await page.setViewport({ width: 1366, height: 900 });
  await page.goto(site.url);
  await page.waitForSelector('#library #sort', { visible: true });
  await page.waitForFunction(() => document.querySelectorAll('#grid .card[data-slug]').length > 10);
  assert.equal(await page.$eval('#sort', el => el.value), 'popular');
  // Shelf previews have their real source and priority before loading, without
  // adding a developer-note control or a thicker frame than the library.
  await page.waitForFunction(() => [...document.querySelectorAll('#recent-list img')].every(img => img.complete && img.naturalWidth > 0));
  const shelf = await page.$eval('#recent-list', el => ({
    borders: [...el.querySelectorAll('.shelf-play')].map(card => getComputedStyle(card).borderTopWidth),
    notes: el.querySelectorAll('.developer-note-toggle,.developer-note-tip').length,
    images: [...el.querySelectorAll('img')].map(img => ({ loading: img.loading, width: img.getBoundingClientRect().width }))
  }));
  assert.ok(shelf.borders.length && shelf.borders.every(width => width === '1px'));
  assert.equal(shelf.notes, 0);
  assert.ok(shelf.images.length && shelf.images.every(img => img.loading === 'eager' && img.width > 0));

  const slugs = () => page.$$eval('#grid .card[data-slug]', cards => cards.map(c => c.dataset.slug).filter(s => s !== 'poke-center'));
  await page.select('#sort', 'original');
  const newest = await slugs();
  const fresh = await page.evaluate(() => FRESH_GAMES.filter(s => s !== "poke-center"));
  const old = newest.filter(s => !fresh.includes(s));
  assert.deepEqual(newest.slice(0,fresh.length), fresh);
  await page.select('#sort', 'oldest');
  assert.deepEqual(await slugs(), [...fresh, ...old.slice().reverse()]);
  await page.select('#sort', 'az');
  const names = await page.$$eval('#grid .card[data-slug]:not(:has(.badge)) .name', els => els.map(el => el.firstChild.textContent));
  assert.deepEqual((await slugs()).slice(0,fresh.length), fresh);
  assert.deepEqual(names, names.slice().sort((a,b) => a.localeCompare(b)));
  await page.click('[data-filter="Puzzle"]');
  const subset = await slugs();
  assert.ok(subset.length > 0 && subset.length < newest.length);
  await page.select('#sort', 'oldest');
  assert.deepEqual(await slugs(), [...fresh.filter(s => subset.includes(s)), ...old.filter(s => subset.includes(s)).reverse()]);
  await page.reload();
  await page.waitForSelector('#library #sort', { visible: true });
  await page.waitForFunction(() => document.querySelectorAll('#grid .card[data-slug]').length > 10);
  assert.equal(await page.$eval('#sort', el => el.value), 'oldest');
  assert.deepEqual(await slugs(), [...fresh, ...old.slice().reverse()]);
  await page.setViewport({width: 375, height: 800});
  assert.ok(await page.$eval('#sort', el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth; }));
});
