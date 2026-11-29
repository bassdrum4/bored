// Runs a batch of playbook games in parallel browser pages and appends their
// measurements to measurements/ppm.json, so a long measurement can be split
// across several short browser sessions without losing results.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLAYBOOK } from './ppm-games.mjs';
import { measurePage } from './ppm-play.mjs';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'measurements', 'ppm.json');

export async function runBatch(context, slugs, base, options = {}) {
  const results = await Promise.all(slugs.map(async slug => {
    const config = { ...PLAYBOOK[slug], seconds: options.seconds || PLAYBOOK[slug].seconds };
    const page = await context.newPage();
    await page.setViewportSize?.({ width: 1280, height: 900 }).catch?.(() => {});
    try {
      return await measurePage(page, slug, config, base);
    } finally {
      await page.close().catch(() => {});
    }
  }));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const previous = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : [];
  const merged = [...previous.filter(row => !slugs.includes(row.slug)), ...results];
  fs.writeFileSync(OUT, JSON.stringify(merged, null, 2));
  return results.map(({ slug, status, base: start, end, ppm, elapsed, error }) => ({ slug, status, start, end, ppm, elapsed, error }));
}

export { PLAYBOOK };
