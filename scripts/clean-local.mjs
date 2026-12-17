// Remove local build/test artifacts that do not belong in a Cloud save, then
// report anything still large. Usage: node scripts/clean-local.mjs [--dry-run]
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dryRun = process.argv.includes('--dry-run');
const LIMIT = 4 * 1024 ** 3;

// Folders the repo ignores and that tests, browsers and builds recreate.
const removable = ['.chrome', '.cache', '_build', 'dist', '.vite', 'freebuff-sites-build', 'supabase/.temp'];
// Kept on purpose; reported so the user can decide.
const keep = ['node_modules', '_source', 'eaglercraft-src'];
const known = [...removable.map(d => `${d}/`), ...keep.map(d => `${d}/`)];

function dirSize(target) {
  let total = 0;
  let stat;
  try { stat = fs.lstatSync(target); } catch { return 0; }
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    total += dirSize(path.join(target, entry.name));
  }
  return total;
}

function size(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function gitLines(args) {
  const out = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (out.status !== 0) return [];
  return out.stdout.split('\0').filter(Boolean);
}

// 1. Delete known generated/cached folders.
let removed = 0;
console.log(dryRun ? 'Dry run: nothing will be deleted.' : 'Removing local build/test artifacts:');
for (const rel of removable) {
  const target = path.join(root, rel);
  if (!fs.existsSync(target)) continue;
  const bytes = dirSize(target);
  removed += bytes;
  console.log(`  ${dryRun ? 'would remove' : 'removed'} ${rel}/ (${size(bytes)})`);
  if (!dryRun) fs.rmSync(target, { recursive: true, force: true });
}
if (!removed) console.log('  none found');
let keptTotal = 0;
for (const rel of keep) {
  const target = path.join(root, rel);
  if (!fs.existsSync(target)) continue;
  const bytes = dirSize(target);
  keptTotal += bytes;
  console.log(`  kept ${rel}/ (${size(bytes)})`);
}

// 2. Report the tracked tree and the other local-only files that remain.
const tracked = gitLines(['ls-files', '-z']);
const untracked = gitLines(['ls-files', '--others', '--exclude-standard', '-z']);
const ignored = gitLines(['ls-files', '--others', '--ignored', '--exclude-standard', '-z']);
const localOnly = [...new Set([...untracked, ...ignored])].filter(rel => !known.some(prefix => rel.startsWith(prefix)));

const folders = new Map();
let trackedTotal = 0;
for (const rel of tracked) {
  let stat;
  try { stat = fs.lstatSync(path.join(root, rel)); } catch { continue; }
  const bytes = stat.isSymbolicLink() ? 0 : stat.size;
  trackedTotal += bytes;
  const top = rel.includes('/') ? rel.split('/')[0] : '(root)';
  folders.set(top, (folders.get(top) || 0) + bytes);
}

let localTotal = 0;
const bigLocal = [];
for (const rel of localOnly) {
  let stat;
  try { stat = fs.lstatSync(path.join(root, rel)); } catch { continue; }
  if (stat.isSymbolicLink()) continue;
  localTotal += stat.size;
  if (stat.size >= 5 * 1024 ** 2) bigLocal.push({ rel, bytes: stat.size });
}

console.log(`\nTracked files: ${size(trackedTotal)}`);
for (const [top, bytes] of [...folders].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
  console.log(`  ${top}/ ${size(bytes)}`);
}

console.log(`\nOther local-only files (untracked or ignored, outside the kept folders): ${size(localTotal)}`);
if (bigLocal.length) {
  console.log('Largest local-only files:');
  for (const item of bigLocal.sort((a, b) => b.bytes - a.bytes).slice(0, 20)) {
    console.log(`  ${size(item.bytes).padStart(9)}  ${item.rel}`);
  }
  console.log('Delete or move the files you no longer need; keep the ones you still work on.');
} else {
  console.log('  no local-only file is 5 MB or larger');
}

const remaining = trackedTotal + keptTotal + localTotal;
console.log(`\nWorking tree after cleanup: roughly ${size(remaining)} (Cloud limit: 4 GiB, before Git history).`);
if (dryRun) console.log(`Before cleanup it was about ${size(remaining + removed)}.`);
if (remaining > LIMIT) {
  console.log('It is still over the limit. Remove or move the large local-only files listed above.');
}
