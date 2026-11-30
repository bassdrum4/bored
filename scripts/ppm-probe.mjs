// Reads the tabletop of each scored game: what it says, what it offers to
// click, and what the snapshot looks like before anything is played. Used to
// work out how each game is started, not to score anything.
import { gameUrl, info, snap, sleep } from './ppm-lib.mjs';

const SELECTORS = [
  'canvas', 'button', '[role="button"]', '.cell', '.card', '.tile', '.light', '.pad', '.card .back',
  '[data-i]', '.board > *', '.grid > *', '.column', 'input', 'select', '.key', '.peg'
];

export async function probeSlugs(page, slugs, base) {
  const out = [];
  for (const slug of slugs) {
    const rec = { slug };
    try {
      let ok = false;
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          await page.goto(gameUrl(base, slug), { waitUntil: 'domcontentloaded', timeout: 20000 });
          ok = true;
        } catch (error) {
          rec.navError = String(error).slice(0, 90);
          await sleep(800);
        }
      }
      if (!ok) {
        out.push(rec);
        continue;
      }
      await sleep(1100);
      const base_ = await info(page);
      rec.text = base_.text;
      rec.buttons = base_.buttons;
      rec.inputs = base_.inputs;
      rec.canvas = base_.canvas;
      rec.snap = await snap(page);
      rec.dom = await page.evaluate(sels => {
        const found = {};
        for (const sel of sels) {
          const list = [...document.querySelectorAll(sel)].filter(el => el.offsetParent !== null);
          if (!list.length) continue;
          const first = list[0];
          found[sel] = { n: list.length, tag: first.tagName.toLowerCase(), cls: String(first.className).slice(0, 40), text: (first.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24) };
        }
        return found;
      }, SELECTORS);
    } catch (error) {
      rec.error = String(error).slice(0, 140);
    }
    out.push(rec);
  }
  return out;
}
