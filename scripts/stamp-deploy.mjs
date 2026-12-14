// Stamp a deploy so the browser caches what did not change and fetches what did.
//
// Pages caches files for ten minutes, and this repository deploys many times a
// day, so a stamp made from the commit alone turned every visit into a cold one.
// The stamp is made from the content instead:
//
//   * Every module the shell loads before its first paint shares one stamp,
//     taken over the content of that whole graph, and every import specifier is
//     rewritten to carry it. The graph moves as one: a module cached from before
//     can never be paired with a newer launcher. A deploy that only changes a
//     game, a score rule or the changelog leaves that stamp (and every module
//     URL) alone, so those modules stay cached.
//   * A module loaded with a dynamic import() is a chunk the hub asks for later
//     (src/hub/poke-extras.js is one). Its specifier carries a stamp over the
//     shell plus the chunk's own content, so the chunk refreshes when the shell
//     changes (a new launcher may pass it new options) or when the chunk itself
//     changes, and a chunk-only change never refetches the shell.
//   * Each game document carries its own hash, so a game is refetched only when
//     that game changed.
//
// The graphs are walked from src/main.js through the shell's own relative
// imports, so a module moved or added is covered without editing this file.
//
// Usage: node scripts/stamp-deploy.mjs [src dir]   (default: src)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(process.argv[2] || 'src');
// The shell's own static imports: `from './x.js'` and a bare `import './x.js'`.
const STATIC_IMPORTS = [
  /(\bfrom\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?[^'"]*)?(['"])/g,
  /(\bimport\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?[^'"]*)?(['"])/g
];
// On demand: `import('./x.js')`.
const DYNAMIC_IMPORTS = /(\bimport\s*\(\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?[^'"]*)?(['"])/g;

const short = text => createHash('sha1').update(text).digest('hex').slice(0, 12);
const unversioned = text => [...STATIC_IMPORTS, DYNAMIC_IMPORTS]
  .reduce((out, pattern) => out.replace(pattern, '$1$2$4'), text);

function exists(file) {
  try { statSync(file); return true; } catch { return false; }
}

function inside(base, file) {
  const rel = relative(base, file);
  return rel && !rel.startsWith('..') && !rel.startsWith(sep);
}

// Every module reached from `entry` through static imports, in a stable order.
function graphOf(entry) {
  const seen = new Set();
  const walk = file => {
    if (seen.has(file) || !inside(root, file)) return;
    if (!exists(file)) {
      console.error('stamp-deploy: ' + relative(root, file) + ' is imported but missing');
      return;
    }
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    for (const pattern of STATIC_IMPORTS) {
      pattern.lastIndex = 0;
      for (const match of text.matchAll(pattern)) walk(resolve(dirname(file), match[2]));
    }
  };
  walk(entry);
  return [...seen].sort();
}

// The content of a graph, with previous stamps stripped so running this twice in
// a row gives the same answer.
function digestOf(files, seed = '') {
  const hash = createHash('sha1');
  if (seed) hash.update(seed).update('\0');
  for (const file of files) {
    hash.update(relative(root, file).split(sep).join('/')).update('\0')
      .update(unversioned(readFileSync(file, 'utf8'))).update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}

function applyStamp(files, stamp) {
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    let next = text;
    for (const pattern of STATIC_IMPORTS) {
      next = next.replace(pattern, (whole, before, spec, query, after) => {
        const target = resolve(dirname(file), spec);
        return inside(root, target) && exists(target) ? before + spec + '?bored-build=' + stamp + after : whole;
      });
    }
    if (next !== text) writeFileSync(file, next);
  }
}

function stampHtml(file, stamp) {
  if (!exists(file)) return;
  const text = readFileSync(file, 'utf8');
  const next = text.replace(/(\/main\.js\?bored-build=)[^"']*/, '$1' + stamp);
  if (next !== text) writeFileSync(file, next);
}

// One short hash per game document, keyed by slug.
function documentHashes() {
  const dir = join(root, 'games/content');
  const docs = {};
  if (!exists(dir)) return docs;
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith('.html')) continue;
    docs[name.slice(0, -5)] = short(readFileSync(join(dir, name)));
  }
  return docs;
}

function commit() {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); }
  catch { return 'dev'; }
}

const entry = join(root, 'main.js');
if (!exists(entry)) {
  console.error('stamp-deploy: ' + entry + ' is missing.');
  process.exit(1);
}
const shell = graphOf(entry);
if (!shell.length) {
  console.error('stamp-deploy: the shell has no modules.');
  process.exit(1);
}
const shellStamp = digestOf(shell);

// Each chunk gets a stamp over the shell and itself. The shell's own files are
// stamped last, so a module both graphs reach ends up carrying the shell's stamp.
let chunks = 0;
for (const file of shell) {
  const text = readFileSync(file, 'utf8');
  DYNAMIC_IMPORTS.lastIndex = 0;
  const targets = new Set();
  for (const match of text.matchAll(DYNAMIC_IMPORTS)) {
    const target = resolve(dirname(file), match[2]);
    if (inside(root, target) && exists(target)) targets.add(target);
  }
  if (!targets.size) continue;
  let next = text;
  for (const target of targets) {
    const files = graphOf(target);
    const chunkStamp = digestOf(files, shellStamp);
    applyStamp(files, chunkStamp);
    const spec = './' + relative(root, target).split(sep).join('/');
    next = next.replace(new RegExp('([(\'"])' + spec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\?[^\'"]*)?([\'"])', 'g'),
      (whole, before, query, after) => before + spec + '?bored-build=' + chunkStamp + after);
    chunks++;
  }
  if (next !== text) writeFileSync(file, next);
}
applyStamp(shell, shellStamp);
stampHtml(join(root, 'index.html'), shellStamp);

const version = {
  commit: commit(),
  published: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  stamp: shellStamp,
  docs: documentHashes()
};
writeFileSync(join(root, 'version.json'), JSON.stringify(version) + '\n');
console.log('stamp-deploy: ' + shell.length + ' shell modules, stamp ' + shellStamp +
  ', ' + chunks + ' chunk' + (chunks === 1 ? '' : 's') + ', ' +
  Object.keys(version.docs).length + ' game documents');
