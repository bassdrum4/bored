const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer-core');
const { serve } = require('./serve.cjs');
test('Pokedoku launches playable modes and counts only completed daily results', async t => {
  const executablePath = [process.env.CHROME_PATH, '/usr/bin/google-chrome', '/usr/bin/chromium'].filter(Boolean).find(p => fs.existsSync(p));
  assert.ok(executablePath, 'Set CHROME_PATH to run browser verification');
  const site = await serve(path.join(__dirname, '../src'));
  let browser;
  t.after(async () => { try { await browser?.close(); } finally { await site.close(); } });
  browser = await puppeteer.launch({executablePath, headless:true});
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request', r => r.url().startsWith(site.origin) || !/^https?:/.test(r.url()) ? r.continue() : r.abort());
  await page.goto(site.origin + '/games/content/pokedoku.html');
  await page.waitForFunction(() => window.__boredSnapshot?.().slug === 'pokedoku');
  const initial = await page.evaluate(() => window.__boredSnapshot());
  assert.equal(initial.points, 0);
  assert.equal(initial.finished, false);
  for (const mode of ['doku','inverse','shiny']) {
    await page.evaluate(mode => open(MODES.find(m => m.id === mode)), mode);
    await page.waitForFunction(mode => window.__boredSnapshot().modes[mode] !== null, {timeout:15000}, mode);
  }
  await page.evaluate(date => {
    localStorage.setItem('bored.pokedoku.sum-' + date + '-doku', JSON.stringify({points:100,finished:true}));
    localStorage.setItem('bored.pokedoku.sum-' + date + '-inverse', JSON.stringify({points:200,finished:false}));
  }, initial.date);
  const saved = await page.evaluate(() => window.__boredSnapshot());
  assert.equal(saved.points,100);
  assert.equal(saved.finished,true);
  assert.deepEqual(errors,[]);
});
