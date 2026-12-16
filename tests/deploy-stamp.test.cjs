// The deploy stamp is the browser's cache key. The shell's modules share one
// stamp, taken over the content of every module the shell loads, and each game
// document has its own. If a module the shell loads sits outside that stamp, a
// visitor can be served an old module beside a new launcher.
//
// The suite runs the real stamper over a copy of the real shell modules, so a
// module added to the shell is covered without editing this test.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const repo = path.resolve(__dirname, '..');
const script = path.join(repo, 'scripts/stamp-deploy.mjs');

// The shell's modules, as the browser loads them: main.js and everything in the
// source tree it can import. Whole folders are copied so a module added to the
// shell is covered without editing this test.
function copyTree(from, to) {
  for (const name of fs.readdirSync(from)) {
    if (name === 'content' || name === 'node_modules') continue;
    const fromPath = path.join(from, name);
    if (!fs.statSync(fromPath).isFile() || !name.endsWith('.js')) continue;
    fs.mkdirSync(path.dirname(path.join(to, name)), { recursive: true });
    fs.copyFileSync(fromPath, path.join(to, name));
  }
}

function shellFiles() {
  const files = [];
  const walk = (dir, prefix) => {
    for (const name of fs.readdirSync(dir)) {
      if (name === 'content' || name === 'node_modules') continue;
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full, prefix + name + '/');
      else if (name.endsWith('.js')) files.push(prefix + name);
    }
  };
  walk(path.join(repo, 'src'), '');
  return files;
}

function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bored-stamp-'));
  copyTree(path.join(repo, 'src'), dir);
  copyTree(path.join(repo, 'src/hub'), path.join(dir, 'hub'));
  copyTree(path.join(repo, 'src/games'), path.join(dir, 'games'));
  fs.copyFileSync(path.join(repo, 'src/index.html'), path.join(dir, 'index.html'));
  fs.mkdirSync(path.join(dir, 'games/content'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'games/content/chess.html'), '<html><body>chess</body></html>');
  fs.writeFileSync(path.join(dir, 'games/content/scrabble.html'), '<html><body>scrabble</body></html>');
  return dir;
}

const run = dir => {
  execFileSync(process.execPath, [script, dir], { encoding: 'utf8' });
  return JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
};

// `main.js` and every module it reaches through static relative imports: the
// set the browser downloads before the hub can use it.
function shellGraph(dir) {
  const seen = new Set();
  const walk = file => {
    const rel = path.relative(dir, file);
    if (seen.has(rel) || rel.startsWith('..') || !fs.existsSync(file)) return;
    seen.add(rel);
    for (const match of fs.readFileSync(file, 'utf8').matchAll(/\bfrom\s*'(\.{1,2}\/[^'"?]+\.js)/g)) {
      walk(path.resolve(path.dirname(file), match[1]));
    }
  };
  walk(path.join(dir, 'main.js'));
  return [...seen];
}

test('the deploy stamp covers every module the shell loads', () => {
  const dir = workspace();
  const version = run(dir);
  assert.match(version.stamp, /^[0-9a-f]{12}$/);

  // The shell reaches the library, discovery and the weekly challenge's modules,
  // and does not reach pages of their own.
  const graph = shellGraph(dir);
  for (const wanted of ['games/catalog.js', 'games/discovery.js', 'games/arcade.js', 'daily.js', 'weekly.js']) {
    assert.ok(graph.includes(wanted), wanted + ' is part of the shell');
  }
  assert.ok(!graph.includes('changelog.js'), 'the changelog page is not the shell');

  // Every specifier in the shell carries that one stamp.
  for (const file of graph) {
    for (const line of fs.readFileSync(path.join(dir, file), 'utf8').split('\n')) {
      if (!/^\s*(import|export)\b/.test(line) || !/from '\.{1,2}\//.test(line)) continue;
      assert.match(line, new RegExp('bored-build=' + version.stamp),
        file + ' keeps a specifier outside the stamp: ' + line.trim());
    }
  }
  assert.match(fs.readFileSync(path.join(dir, 'index.html'), 'utf8'),
    new RegExp('main\\.js\\?bored-build=' + version.stamp));

  // Each game document has its own hash, and both are listed.
  assert.deepEqual(Object.keys(version.docs).sort(), ['chess', 'scrabble']);
  assert.notEqual(version.docs.chess, version.docs.scrabble);

  // Running again changes nothing.
  assert.equal(run(dir).stamp, version.stamp);
});

test('a change to any shell module changes the stamp', () => {
  for (const file of ['games/catalog.js', 'games/discovery.js', 'games/arcade.js', 'daily.js', 'weekly.js',
    'hub/scores.js', 'hub/navigation.js']) {
    const dir = workspace();
    const before = run(dir).stamp;
    const target = path.join(dir, file);
    assert.ok(fs.existsSync(target), file + ' is part of the copy');
    fs.appendFileSync(target, '\n// a one-byte change\n');
    assert.notEqual(run(dir).stamp, before, 'a change to ' + file + ' must change the stamp');
  }
});

// The chunk's own URL is its cache key. It must change when the chunk changes,
// and when the shell does (a new launcher may hand it new options).
const chunkSpecifier = dir => {
  const match = fs.readFileSync(path.join(dir, 'main.js'), 'utf8')
    .match(/import\('\.\/hub\/poke-extras\.js\?bored-build=([0-9a-f]{12})'\)/);
  assert.ok(match, 'main.js imports the extras chunk with a stamp');
  return match[1];
};

test('an on-demand chunk has its own stamp', () => {
  const dir = workspace();
  const before = run(dir);
  assert.notEqual(chunkSpecifier(dir), before.stamp, 'the chunk is not the shell');

  // The chunk's modules are stamped together, with the chunk's stamp.
  const extras = fs.readFileSync(path.join(dir, 'hub/poke-extras.js'), 'utf8');
  assert.match(extras, new RegExp("from '\\./poke-center\\.js\\?bored-build=" + chunkSpecifier(dir)));
  assert.match(fs.readFileSync(path.join(dir, 'hub/poke-center.js'), 'utf8'),
    new RegExp("bored-build=" + chunkSpecifier(dir)));

  // Changing a module inside the chunk refetches the chunk, not the shell.
  fs.appendFileSync(path.join(dir, 'hub/poke-center.js'), '\n// a one-byte change\n');
  const after = run(dir);
  assert.equal(after.stamp, before.stamp, 'the shell did not change');
  assert.notEqual(chunkSpecifier(dir), before.stamp, 'the chunk did change');

  // Changing the shell refetches the chunk as well: it may read what the shell passed it.
  const chunkBefore = chunkSpecifier(dir);
  fs.appendFileSync(path.join(dir, 'games/catalog.js'), '\n// a one-byte change\n');
  run(dir);
  assert.notEqual(chunkSpecifier(dir), chunkBefore, 'a new launcher refetches its chunks');
});

test('a change to one game document leaves the shell stamp alone', () => {
  const dir = workspace();
  const before = run(dir);
  fs.writeFileSync(path.join(dir, 'games/content/chess.html'), '<html><body>chess, revised</body></html>');
  const after = run(dir);
  assert.equal(after.stamp, before.stamp, 'the shell did not change');
  assert.notEqual(after.docs.chess, before.docs.chess, 'that game did change');
  assert.equal(after.docs.scrabble, before.docs.scrabble, 'the other game did not');
});
