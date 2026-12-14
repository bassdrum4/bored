// Stamp a deploy so the browser caches what did not change and fetches what did.
//
// Pages caches files for ten minutes, and this repository deploys many times a
// day, so a stamp made from the commit alone turned every visit into a cold one.
// The stamp is made from the content instead:
//
//   * Every module the shell loads shares one stamp, taken over the content of
//     the whole graph, and every import specifier is rewritten to carry it. The
//     graph moves as one: a module cached from before can never be paired with a
//     newer launcher. A deploy that only touches a game, a score rule or the
//     changelog leaves the graph's stamp (and every module URL) alone, so those
//     modules stay cached.
//   * Each game document carries its own hash, so a game is refetched only when
//     that game changed.
//
// The graph is walked from src/main.js through the shell's own static relative
// imports, so a module moved or added is covered without editing this file.
// Dynamic imports are not followed: they are the chunks loaded on demand.
//
// Usage: node scripts/stamp-deploy.mjs [src dir]   (default: src)
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(process.argv[2] || 'src');
// The shell's own static imports: `from './x.js'` and a bare `import './x.js'`.
// A dynamic `import()` is a chunk loaded on demand, so it is neither walked nor
// stamped: the changelog, for one, changes on its own schedule.
const STATIC_IMPORTS = [
  /(\bfrom\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?[^'"]*)?(['"])/g,
  /(\bimport\s*['"])(\.{1,2}\/[^'"?]+\.js)(\?[^'"]*)?(['"])/g
];

const short = text => createHash('sha1').update(text).digest('hex').slice(0, 12);
const unversioned = text => STATIC_IMPORTS.reduce((out, pattern) => out.replace(pattern, '$1$2$4'), text);

function inside(base, file) {
  const rel = relative(base, file);
  return rel && !rel.startsWith('..') && !rel.startsWith(sep);
}

// Every relative module the shell reaches from main.js, in load order.
function shellModules(entry) {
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
      for (const match of text.matchAll(pattern)) {
        walk(resolve(dirname(file), match[2]));
      }
    }
  };
  walk(entry);
  return [...seen].sort();
}

function stampModules(modules) {
  // The stamp is the content of the graph, with previous stamps stripped so
  // running this twice in a row gives the same answer.
  const digest = createHash('sha1');
  for (const file of modules) {
    digest.update(relative(root, file).split(sep).join('/')).update('\0')
      .update(unversioned(readFileSync(file, 'utf8'))).update('\0');
  }
  const stamp = digest.digest('hex').slice(0, 12);
  for (const file of modules) {
    const text = readFileSync(file, 'utf8');
    let next = text;
    for (const pattern of STATIC_IMPORTS) {
      next = next.replace(pattern, (whole, before, spec, query, after) => {
        const target = resolve(dirname(file), spec);
        if (!inside(root, target) || !exists(target)) return whole;
        return before + spec + '?bored-build=' + stamp + after;
      });
    }
    if (next !== text) writeFileSync(file, next);
  }
  return stamp;
}

function exists(file) {
  try { statSync(file); return true; } catch { return false; }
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
const modules = shellModules(entry);
if (!modules.length) {
  console.error('stamp-deploy: the shell has no modules.');
  process.exit(1);
}
const stamp = stampModules(modules);
stampHtml(join(root, 'index.html'), stamp);
const version = {
  commit: commit(),
  published: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  stamp,
  docs: documentHashes()
};
writeFileSync(join(root, 'version.json'), JSON.stringify(version) + '\n');
console.log('stamp-deploy: ' + modules.length + ' shell modules, stamp ' + stamp +
  ', ' + Object.keys(version.docs).length + ' game documents');
