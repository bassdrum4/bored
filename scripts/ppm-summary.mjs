// Reads the raw measurement files and prints the best run per board, which is
// what docs/points-per-minute.md reports.
//
//   node scripts/ppm-summary.mjs            best points/minute (or best unit)
//   node scripts/ppm-summary.mjs --json     machine-readable
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FILES = ['ppm.json', 'ppm-bench.json'].map(name => path.join(HERE, '..', 'measurements', name));

const rules = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'games', 'score-rules.json'), 'utf8'));
const rows = [];
for (const file of FILES) {
  if (!fs.existsSync(file)) continue;
  for (const row of JSON.parse(fs.readFileSync(file, 'utf8'))) {
    if (row.status !== 'ok') continue;
    rows.push({ ...row, source: path.basename(file) });
  }
}

const high = rules;
const best = new Map();
for (const row of rows) {
  if (!high[row.slug]) continue;
  const metric = Number(row.gain ?? (Number(row.end) - Number(row.base)));
  if (!Number.isFinite(metric)) continue;
  const previous = best.get(row.slug);
  // Clock/fewest-moves boards want the smallest value; everything else the largest.
  const lower = high[row.slug].better === 'low';
  const better = !previous || (lower ? metric < previous.gain : metric > previous.gain);
  if (better) best.set(row.slug, { slug: row.slug, metric: row.metric, gain: metric, base: row.base, end: row.end, elapsed: row.elapsed, ppm: row.ppm, unit: row.unit, source: row.source });
}

const missing = Object.keys(high).filter(slug => !best.has(slug));
const report = [...best.values()].map(row => ({
  ...row,
  label: high[row.slug].label,
  better: high[row.slug].better,
  perMinute: row.unit && row.unit !== 'ppm' ? null : +((row.gain / Math.max(row.elapsed, 1)) * 60).toFixed(1)
}));

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ boards: Object.keys(high).length, measured: report.length, missing, rows: report }, null, 2));
} else {
  report.sort((a, b) => (b.perMinute ?? b.gain) - (a.perMinute ?? a.gain));
  for (const row of report) {
    const rate = row.perMinute === null ? `${row.end} ${row.unit}` : `${row.perMinute}/min`;
    console.log(
      row.slug.padEnd(20),
      String(row.metric).padEnd(12),
      `${String(row.base).padStart(6)} → ${String(row.end).padStart(8)}`,
      `${String(row.elapsed).padStart(5)}s`,
      rate.padEnd(14),
      row.better
    );
  }
  console.log(`\n${report.length}/${Object.keys(high).length} boards measured`);
  if (missing.length) console.log('not yet measured:', missing.join(' '));
}
