// The points-per-minute bench.
//
// Served by scripts/ppm-serve.mjs at /bench. It loads each scored game into a
// same-origin iframe and plays it with real input: keyboard and pointer events
// dispatched into the game's own document, exactly what a player's hands do.
// Every result is read from window.__boredSnapshot(), the same call the hub uses
// for its boards, and posted back to the server as it finishes.
//
//   /bench?games=all&secs=20&lanes=3
//
// Add ?only=tetris,snake to play a subset, &settle=1200 for a slower start.

import { DRIVERS } from './ppm-drivers.mjs';

const params = new URLSearchParams(location.search);
const LANES = Number(params.get('lanes') || 3);
const SECS = Number(params.get('secs') || 20);
// ?force=1 gives every game the same window, which is what a comparable pass
// across the whole arcade needs.
const FORCE = params.get('force') === '1';
const SETTLE = Number(params.get('settle') || 1100);

export const results = [];
window.__ppm = results;

const sleep = ms => new Promise(done => setTimeout(done, ms));

function view(frame) {
  const v = { frame, slug: frame.dataset.slug };
  // The frame is reused for the next game, so the window and document are read
  // fresh each time rather than captured when the lane is created.
  Object.defineProperty(v, 'win', { get: () => frame.contentWindow });
  Object.defineProperty(v, 'doc', { get: () => (frame.contentDocument || frame.contentWindow.document) });
  return v;
}

function visible(node) {
  return !!node && node.offsetParent !== null && !node.disabled;
}

function all(v, selector) {
  return [...v.doc.querySelectorAll(selector)].filter(visible);
}

function byText(v, pattern, selector = 'button, [role="button"], a, .btn, .mode, .opt') {
  const rx = pattern instanceof RegExp ? pattern : new RegExp(pattern, 'i');
  return all(v, selector).find(node => rx.test((node.textContent || '').replace(/\s+/g, ' ').trim())) || null;
}

function center(node) {
  const box = node.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2, w: box.width, h: box.height, box };
}

function fire(node, type, point, extra = {}) {
  const win = node.ownerDocument.defaultView;
  const init = {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: point.x,
    clientY: point.y,
    screenX: point.x,
    screenY: point.y,
    button: 0,
    buttons: type === 'pointerup' || type === 'mouseup' || type === 'click' ? 0 : 1,
    pointerId: 1,
    pointerType: 'mouse',
    isPrimary: true,
    ...extra
  };
  const Ctor = type.startsWith('pointer') ? win.PointerEvent || win.MouseEvent : win.MouseEvent;
  node.dispatchEvent(new Ctor(type, init));
}

export function clickNode(node) {
  if (!node) return false;
  const at = center(node);
  fire(node, 'pointerover', at);
  fire(node, 'pointerenter', at);
  fire(node, 'pointermove', at);
  fire(node, 'pointerdown', at);
  fire(node, 'mousedown', at);
  fire(node, 'pointerup', at);
  fire(node, 'mouseup', at);
  fire(node, 'click', at);
  return true;
}

export function clickText(v, pattern, selector) {
  return clickNode(byText(v, pattern, selector));
}

export function clickAt(v, x, y) {
  const host = v.doc.elementFromPoint(x, y) || v.doc.querySelector('canvas') || v.doc.body;
  const point = { x, y };
  fire(host, 'pointermove', point);
  fire(host, 'pointerdown', point);
  fire(host, 'mousedown', point);
  fire(host, 'pointerup', point);
  fire(host, 'mouseup', point);
  fire(host, 'click', point);
  return host;
}

export function moveTo(v, x, y, buttons = 0) {
  const host = v.doc.elementFromPoint(x, y) || v.doc.querySelector('canvas') || v.doc.body;
  fire(host, 'pointermove', { x, y }, { buttons });
  fire(host, 'mousemove', { x, y }, { buttons });
}

export function drag(v, from, to, steps = 8) {
  const host = v.doc.elementFromPoint(from.x, from.y) || v.doc.querySelector('canvas') || v.doc.body;
  fire(host, 'pointerdown', from);
  fire(host, 'mousedown', from);
  for (let i = 1; i <= steps; i++) {
    const x = from.x + (to.x - from.x) * (i / steps);
    const y = from.y + (to.y - from.y) * (i / steps);
    fire(host, 'pointermove', { x, y }, { buttons: 1 });
    fire(host, 'mousemove', { x, y }, { buttons: 1 });
  }
  fire(host, 'pointerup', to);
  fire(host, 'mouseup', to);
}

const KEYS = {
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40,
  Space: 32, Enter: 13, Escape: 27, Shift: 16, Backspace: 8,
  w: 87, a: 65, s: 83, d: 68, c: 67, r: 82, e: 69, f: 70, p: 80, h: 72, m: 77, n: 78, z: 90, x: 88, v: 86, t: 84, q: 81,
  1: 49, 2: 50, 3: 51, 4: 52, 5: 53, 6: 54, 7: 55, 8: 56, 9: 57, 0: 48
};

export function keyEvent(v, type, key) {
  const code = key === ' ' ? 'Space' : key.length === 1 ? 'Key' + key.toUpperCase() : key;
  const event = new v.win.KeyboardEvent(type, {
    key, code, keyCode: KEYS[key] || 0, which: KEYS[key] || 0, bubbles: true, cancelable: true, composed: true
  });
  // Games guard against key events that originated on their own buttons, so keys
  // are posted to the document body the way a player's keyboard would arrive.
  (v.doc.body || v.doc).dispatchEvent(event);
}

export async function hold(v, key, ms = 80) {
  keyEvent(v, 'keydown', key);
  await sleep(ms);
  keyEvent(v, 'keyup', key);
}

export function tap(v, key) {
  // Games that read a key-state map once per frame only see a press that lasts
  // longer than the gap between frames, so the release comes a frame later.
  keyEvent(v, 'keydown', key);
  setTimeout(() => keyEvent(v, 'keyup', key), 45);
}

export async function typeText(v, text, delay = 18) {
  for (const ch of text) {
    keyEvent(v, 'keydown', ch);
    keyEvent(v, 'keypress', ch);
    keyEvent(v, 'keyup', ch);
    const input = v.doc.activeElement;
    if (input && /input|textarea/i.test(input.tagName)) {
      input.value += ch;
      input.dispatchEvent(new v.win.Event('input', { bubbles: true }));
    }
    await sleep(delay);
  }
}

export function snap(v) {
  try {
    return v.win.__boredSnapshot ? v.win.__boredSnapshot() : null;
  } catch {
    return null;
  }
}

export function text(v) {
  return (v.doc.body.innerText || '').replace(/\s+/g, ' ').trim();
}

export function canvas(v) {
  return v.doc.querySelector('canvas');
}

export function canvasPoint(v, fx, fy) {
  const el = canvas(v) || v.doc.body;
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width * fx, y: box.top + box.height * fy };
}

async function load(v, base, slug) {
  const native = ['2048', 'memory', 'connect-four', 'aim-lab'].includes(slug);
  v.frame.dataset.slug = slug;
  await new Promise(resolve => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    v.frame.addEventListener('load', finish, { once: true });
    v.frame.src = base + (native ? '/native/' + slug + '.html' : '/games/content/' + slug + '.html');
    setTimeout(finish, 6000);
  });
  await sleep(SETTLE);
}

function sample(row, v) {
  const state = snap(v);
  const value = Number(state?.[row.metric]);
  return Number.isFinite(value) ? value : 0;
}

function helpers(v) {
  return {
    tap: key => tap(v, key),
    hold: (key, ms) => hold(v, key, ms),
    keyEvent: (type, key) => keyEvent(v, type, key),
    typeText: (text, delay) => typeText(v, text, delay),
    clickText: (pattern, selector) => clickText(v, pattern, selector),
    clickNode,
    byText: (pattern, selector) => byText(v, pattern, selector),
    all: selector => all(v, selector),
    drag: (from, to, steps) => drag(v, from, to, steps),
    moveTo: (x, y, buttons) => moveTo(v, x, y, buttons),
    clickAt: (x, y) => clickAt(v, x, y),
    canvas: () => canvas(v),
    text: () => text(v),
    snap: () => snap(v),
    canvasPoint: (fx, fy) => canvasPoint(v, fx, fy),
    center,
    visible,
    sleep
  };
}

async function playOne(v, base, driver, seconds) {
  const h = helpers(v);
  const row = { slug: driver.slug, metric: driver.metric, unit: driver.unit || 'ppm', window: seconds };
  const errors = [];
  const onError = error => errors.push(String(error).slice(0, 140));
  v.win.addEventListener('error', onError);
  try {
    await load(v, base, driver.page || driver.slug);
    if (!v.win.__boredSnapshot) {
      row.status = 'no-snapshot';
      return row;
    }
    // Several games pause or suspend themselves when their window is not
    // focused, so every turn starts by giving the frame the focus a player's
    // click would.
    try {
      v.frame.focus();
      v.win.focus();
    } catch {}
    row.text0 = text(v).slice(0, 90);
    if (driver.start) await driver.start(v, h);
    row.startedWith = driver.start ? 'own' : 'auto';
    row.base = sample(row, v);
    const t0 = Date.now();
    const trace = [];
    let frame = 0;
    let next = 0;
    while (Date.now() - t0 < seconds * 1000) {
      const state = snap(v);
      await driver.play(v, { ...h, frame, state, t: (Date.now() - t0) / 1000 });
      const elapsed = (Date.now() - t0) / 1000;
      if (elapsed >= next) {
        trace.push({ t: +elapsed.toFixed(0), v: sample(row, v) });
        next += 2;
      }
      if (driver.stop && driver.stop(snap(v), elapsed)) break;
      frame++;
    }
    const elapsed = (Date.now() - t0) / 1000;
    const after = snap(v);
    const end = Number(after?.[row.metric]) || 0;
    const gain = end - row.base;
    Object.assign(row, {
      status: 'ok',
      end,
      gain,
      elapsed: +elapsed.toFixed(1),
      ppm: +((gain / Math.max(elapsed, 1)) * 60).toFixed(1),
      trace,
      final: after,
      errors: errors.slice(0, 2)
    });
  } catch (error) {
    row.status = 'error';
    row.error = String(error).slice(0, 200);
  } finally {
    v.win.removeEventListener('error', onError);
  }
  return row;
}

async function post(row) {
  results.push(row);
  try {
    await fetch('/__ppm', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(row) });
  } catch {}
}

export async function runBench(slugs, base = '', seconds = SECS) {
  const queue = slugs.slice();
  const lanes = [];
  for (let i = 0; i < LANES; i++) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:620px;height:460px;border:1px solid #333;display:inline-block';
    frame.title = 'lane ' + i;
    document.getElementById('lanes').appendChild(frame);
    lanes.push(frame);
  }
  const work = async frame => {
    while (queue.length) {
      const slug = queue.shift();
      const v = view(frame);
      const driver = DRIVERS[slug];
      if (!driver) {
        await post({ slug, status: 'no-driver' });
        continue;
      }
      const row = await playOne(v, base, { ...driver, slug }, FORCE ? seconds : driver.secs || seconds);
      await post(row);
      status.textContent = results.length + ' done, ' + queue.length + ' left';
    }
  };
  await Promise.all(lanes.map(work));
  document.title = 'bench done';
  status.textContent = 'done: ' + results.length;
  return results;
}

const all_slugs = params.get('games') === 'all' ? Object.keys(DRIVERS) : (params.get('only') || '').split(',').filter(Boolean);
if (all_slugs.length) {
  const chosen = params.get('games') === 'all' ? Object.keys(DRIVERS) : all_slugs;
  window.__ppmRun = runBench(chosen, '', SECS);
}

const status = document.createElement('pre');
status.id = 'status';
status.textContent = 'starting';
document.body.appendChild(status);
