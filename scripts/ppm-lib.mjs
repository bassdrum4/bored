// Shared helpers for the points-per-minute harness. Everything here drives a
// real page: real clicks, real key presses, real mouse moves, and reads the same
// window.__boredSnapshot() the hub reads for its boards.

export const sleep = ms => new Promise(done => setTimeout(done, ms));

export const NATIVE = ['2048', 'memory', 'connect-four', 'aim-lab'];

export function gameUrl(base, slug) {
  return base + (NATIVE.includes(slug)
    ? '/native/' + slug + '.html'
    : '/games/content/' + slug + '.html');
}

export async function snap(page) {
  try {
    return await page.evaluate(() => (window.__boredSnapshot ? window.__boredSnapshot() : null));
  } catch {
    return null;
  }
}

export async function visibleText(page) {
  return page.evaluate(() => (document.body.innerText || '').replace(/\s+/g, ' ').trim());
}

export async function info(page) {
  return page.evaluate(() => ({
    text: (document.body.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240),
    buttons: [...document.querySelectorAll('button, [role="button"], a.btn, .btn')]
      .filter(node => node.offsetParent !== null && !node.disabled)
      .map(node => (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 14),
    inputs: [...document.querySelectorAll('input, textarea')]
      .filter(node => node.offsetParent !== null)
      .map(node => node.type || node.tagName.toLowerCase())
      .slice(0, 8),
    canvas: !!document.querySelector('canvas')
  }));
}

// Two frames of the canvas, compared. A canvas that changes between frames is a
// game in motion; a frozen one is usually a title card or a modal waiting.
export async function canvasMoving(page, gap = 320) {
  const hash = () => page.evaluate(() => {
    const canvas = document.querySelector('canvas');
    if (!canvas) return null;
    try {
      return canvas.toDataURL('image/png').slice(-4096);
    } catch {
      return null;
    }
  });
  const first = await hash();
  if (first === null) return false;
  await sleep(gap);
  const second = await hash();
  return first !== second;
}

export async function clickCanvas(page, fx = 0.5, fy = 0.5) {
  const spot = await page.evaluate(([x, y]) => {
    const el = document.querySelector('canvas') || document.body;
    const b = el.getBoundingClientRect();
    return { x: b.left + b.width * x, y: b.top + b.height * y };
  }, [fx, fy]);
  await page.mouse.click(spot.x, spot.y).catch(() => {});
  return spot;
}

export async function canvasBox(page) {
  return page.evaluate(() => {
    const el = document.querySelector('canvas');
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { left: b.left, top: b.top, width: b.width, height: b.height };
  });
}

export async function clickText(page, pattern) {
  return page.evaluate(text => {
    const rx = new RegExp(text, 'i');
    const node = [...document.querySelectorAll('button, [role="button"], a.btn, .btn')].find(
      el => el.offsetParent !== null && !el.disabled && rx.test((el.textContent || '').replace(/\s+/g, ' ').trim())
    );
    if (!node) return null;
    node.click();
    return (node.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 32);
  }, pattern);
}

export async function clickSelector(page, selector, index = 0) {
  return page.evaluate(([sel, at]) => {
    const list = [...document.querySelectorAll(sel)].filter(el => el.offsetParent !== null && !el.disabled);
    const el = list[at];
    if (!el) return false;
    el.click();
    return true;
  }, [selector, index]);
}

export async function clickAll(page, pattern = '.') {
  return page.evaluate(sel => {
    const rx = new RegExp(sel, 'i');
    const done = [];
    for (const el of [...document.querySelectorAll('button, [role="button"], .btn')]) {
      if (el.offsetParent === null || el.disabled) continue;
      const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!rx.test(label)) continue;
      done.push(label.slice(0, 24));
      el.click();
    }
    return done;
  }, pattern);
}

export async function press(page, key, hold = 70) {
  try {
    await page.keyboard.down(key);
  } catch {
    return;
  }
  await sleep(hold);
  try {
    await page.keyboard.up(key);
  } catch {}
}

export async function tap(page, key) {
  await page.keyboard.press(key).catch(() => {});
}

export async function clickAt(page, x, y) {
  await page.mouse.click(x, y).catch(() => {});
}

// The title screen of a canvas game is usually dismissed by a click or a key,
// and the menu of a DOM game by one named button. Try the plausible ones in
// order and stop as soon as the canvas is animating.
export async function kickstart(page, extra = []) {
  const tried = [];
  const attempt = async (label, run) => {
    tried.push(label);
    await run();
    await sleep(500);
    return canvasMoving(page, 260);
  };
  if (await canvasMoving(page, 260)) return { started: true, via: 'already', tried };
  for (const step of extra) {
    if (step.clickText && (await attempt('text:' + step.clickText, () => clickText(page, step.clickText)))) return { started: true, via: 'text:' + step.clickText, tried };
    if (step.click && (await attempt('sel:' + step.click, () => clickSelector(page, step.click)))) return { started: true, via: 'sel:' + step.click, tried };
    if (step.key && (await attempt('key:' + step.key, () => press(page, step.key, 160)))) return { started: true, via: 'key:' + step.key, tried };
    if (step.clickCanvas && (await attempt('canvas', () => clickCanvas(page, step.clickCanvas[0], step.clickCanvas[1])))) return { started: true, via: 'canvas', tried };
  }
  const order = [
    ['canvas', () => clickCanvas(page)],
    ['Space', () => press(page, 'Space', 220)],
    ['Enter', () => tap(page, 'Enter')],
    ['ArrowUp', () => tap(page, 'ArrowUp')],
    ['play', () => clickText(page, '^(play|start|begin|new game|deal|go|enter|solo|1 player|vs cpu|play the computer)')],
    ['button', () => clickText(page, 'play|start|begin|solo|1 player|vs cpu')],
    ['any button', () => clickAll(page, '^(?!.*(restart|sound|menu|2 player|two player|help|how|back|reset|settings|mute))')],
    ['ArrowRight', () => tap(page, 'ArrowRight')],
    ['w', () => press(page, 'w', 120)],
    ['canvas again', () => clickCanvas(page)],
    ['Space again', () => press(page, 'Space', 220)]
  ];
  for (const [label, run] of order) {
    if (await attempt(label, run)) return { started: true, via: label, tried };
  }
  return { started: false, via: null, tried };
}

// Plays `play` for `seconds`, sampling the board metric each second, and returns
// the delta. `play` gets a frame number and the helpers, so a driver is just an
// async loop body.
export async function measure({ page, slug, base, metric, seconds, driver, start = [], lower = false, onSample }) {
  const row = { slug, metric, seconds, at: new Date().toISOString().slice(0, 10) };
  const errors = [];
  const onError = error => errors.push(String(error).slice(0, 160));
  page.on('pageerror', onError);
  try {
    await page.goto(gameUrl(base, slug), { waitUntil: 'domcontentloaded', timeout: 30000 });
    await sleep(1200);
    if (!(await page.evaluate(() => typeof window.__boredSnapshot === 'function'))) {
      row.status = 'no-snapshot';
      return row;
    }
    const kicking = await kickstart(page, start);
    row.via = kicking.via;
    row.started = kicking.started;
    const before = await snap(page);
    const t0 = Date.now();
    const t = () => (Date.now() - t0) / 1000;
    let frame = 0;
    const trace = [];
    let nextSample = 0;
    while (Date.now() - t0 < seconds * 1000) {
      await driver({ page, frame: frame++, snap: () => snap(page), sleep, t });
      if (onSample) await onSample(page);
      const elapsed = (Date.now() - t0) / 1000;
      if (elapsed >= nextSample) {
        trace.push({ t: +elapsed.toFixed(0), v: Number((await snap(page))?.[metric]) || 0 });
        nextSample += 2;
      }
    }
    const after = await snap(page);
    const elapsed = (Date.now() - t0) / 1000;
    const base0 = Number(before?.[metric]) || 0;
    const end = Number(after?.[metric]) || 0;
    Object.assign(row, {
      status: 'ok',
      base: base0,
      end,
      elapsed: +elapsed.toFixed(1),
      ppm: lower ? null : +(((end - base0) / elapsed) * 60).toFixed(1),
      trace,
      final: after,
      errors: errors.slice(0, 2)
    });
    if (lower) row.delta = end - base0;
  } catch (error) {
    row.status = 'error';
    row.error = String(error).slice(0, 240);
  } finally {
    page.off('pageerror', onError);
  }
  return row;
}
