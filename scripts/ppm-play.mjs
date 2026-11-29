// Plays one game from the PLAYBOOK against a Playwright page and measures the
// snapshot the shared board ranks. Used by scripts/measure-ppm.mjs (local
// Chrome) and by a cloud-browser session (page already in scope).
import { PLAYBOOK } from './ppm-games.mjs';

export const sleep = ms => new Promise(done => setTimeout(done, ms));
export const NATIVE = ['2048', 'memory', 'connect-four', 'aim-lab'];

export function gameUrl(base, slug) {
  return base + (NATIVE.includes(slug) ? '/native/' + slug + '.html' : '/games/content/' + slug + '.html');
}

async function clickText(page, pattern) {
  return page.evaluate(text => {
    const rx = new RegExp(text, 'i');
    const el = [...document.querySelectorAll('button, [role="button"], a, .btn')].find(node =>
      node.offsetParent !== null && !node.disabled && rx.test((node.textContent || '').trim()));
    if (!el) return false;
    el.click();
    return true;
  }, pattern);
}

async function clickSelector(page, selector) {
  return page.evaluate(sel => {
    const el = document.querySelector(sel);
    if (!el || el.disabled || el.offsetParent === null) return false;
    el.click();
    return true;
  }, selector);
}

async function press(page, key, hold = 60) {
  try { await page.keyboard.down(key); } catch { return; }
  await sleep(hold);
  await page.keyboard.up(key);
}

async function centers(page, selector) {
  return page.evaluate(sel => [...document.querySelectorAll(sel)]
    .filter(el => el.offsetParent !== null)
    .map(el => {
      const b = el.getBoundingClientRect();
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height };
    }), selector);
}

async function clickCanvasCenter(page) {
  const spot = await page.evaluate(() => {
    const el = document.querySelector('canvas') || document.body;
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await page.mouse.click(spot.x, spot.y).catch(() => {});
}

async function runStart(page, steps = []) {
  for (const step of steps) {
    if (step.clickText) await clickText(page, step.clickText);
    else if (step.click) await clickSelector(page, step.click);
    else if (step.key) await press(page, step.key, 120);
    await sleep(step.wait || 700);
  }
}

async function runAct(page, act, i, cfg) {
  if (!act) return;
  if (act.type === 'keys') {
    await press(page, act.seq[i % act.seq.length], act.hold || 80);
    for (const extra of act.extras || []) {
      if (i % extra.every === 0) {
        if (extra.clickText) await clickText(page, extra.clickText);
        else await press(page, extra.key, extra.hold || 50);
      }
    }
    return;
  }
  if (act.type === 'click') {
    if (!(await clickSelector(page, act.selector))) await clickSelector(page, act.fallback?.click || 'canvas');
    return;
  }
  if (act.type === 'randomClick') {
    const spots = await centers(page, act.selector);
    if (!spots.length) return;
    for (let k = 0; k < (act.count || 1); k++) {
      const spot = spots[Math.floor(Math.random() * spots.length)];
      await page.mouse.click(spot.x, spot.y);
      if (act.gap) await sleep(act.gap);
    }
    return;
  }
  if (act.type === 'columnClick') {
    const box = await page.evaluate(sel => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, w: b.width, h: b.height };
    }, act.selector);
    if (!box) return;
    const column = i % 7;
    await page.mouse.click(box.left + (column + 0.5) * box.w / 7, box.top + box.h - 30);
    return;
  }
  if (act.type === 'mouse') {
    const box = await page.evaluate(sel => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, w: b.width, h: b.height };
    }, act.selector);
    if (!box) return;
    const t = Date.now() / 320;
    const x = act.path === 'sweep'
      ? box.left + box.w * (0.5 + 0.45 * Math.sin(t))
      : box.left + box.w / 2 + Math.sin(t) * box.w / 3;
    const y = box.top + box.h * (act.path === 'sweep' ? 0.75 : 0.55 + 0.3 * Math.cos(t * 1.7));
    await page.mouse.move(x, y);
    for (const extra of act.extras || []) if (i % extra.every === 0) await press(page, extra.key, 60);
    return;
  }
  if (act.type === 'drag') {
    const from = await centers(page, act.from);
    const to = await centers(page, act.to);
    if (!from.length || !to.length) return;
    const a = from[Math.floor(Math.random() * from.length)];
    const b = to[Math.floor(Math.random() * to.length)];
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
    return;
  }
  if (act.type === 'typeVisible') {
    const word = await page.evaluate(() => {
      const el = [...document.querySelectorAll('[class*="word"], [class*="line"], [class*="text"], pre, p')]
        .find(node => node.offsetParent !== null && (node.textContent || '').trim().length > 12);
      return el ? el.textContent.trim() : '';
    });
    if (word) await page.keyboard.type(word.slice(0, 12), { delay: 8 });
    return;
  }
}

export async function measurePage(page, slug, cfg, base) {
  const result = { slug, metric: cfg.metric, seconds: cfg.seconds };
  const errors = [];
  const onError = error => errors.push(String(error).slice(0, 160));
  page.on('pageerror', onError);
  try {
    await page.goto(gameUrl(base, slug), { waitUntil: 'domcontentloaded', timeout: 25000 });
    await sleep(cfg.settle || 1500);
    const hasSnapshot = await page.evaluate(() => typeof window.__boredSnapshot === 'function');
    if (!hasSnapshot) { result.status = 'no-snapshot'; return result; }
    // Most canvas games leave their title screen on a click or a held space,
    // so every game gets that before its own start steps.
    await clickCanvasCenter(page);
    await press(page, 'Space', 350);
    await sleep(400);
    await page.keyboard.press('Enter').catch(() => {});
    await sleep(600);
    await runStart(page, cfg.start);
    const read = () => page.evaluate(() => { try { return window.__boredSnapshot(); } catch { return null; } });
    const before = await read();
    const t0 = Date.now();
    let i = 0;
    const samples = [];
    while (Date.now() - t0 < cfg.seconds * 1000) {
      await runAct(page, cfg.act, i++, cfg);
      await sleep(70);
      if (i % 6 === 0) samples.push({ t: (Date.now() - t0) / 1000, snap: await read() });
    }
    const after = await read();
    const elapsed = (Date.now() - t0) / 1000;
    const base0 = Number(before?.[cfg.metric]) || 0;
    const end = Number(after?.[cfg.metric]) || 0;
    Object.assign(result, {
      status: 'ok', base: base0, end, elapsed: +elapsed.toFixed(1),
      ppm: +(((end - base0) / elapsed) * 60).toFixed(1),
      trace: samples.map(s => ({ t: +s.t.toFixed(0), v: Number(s.snap?.[cfg.metric]) || 0 })),
      final: after, errors: errors.slice(0, 2)
    });
  } catch (error) {
    result.status = 'error';
    result.error = String(error).slice(0, 240);
  } finally {
    page.off('pageerror', onError);
  }
  return result;
}
