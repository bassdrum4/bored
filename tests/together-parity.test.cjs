const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('every Together mode loads the same versioned original document as the library', async () => {
  const catalog = await import('../src/games/catalog.js');
  const { TOGETHER_ADAPTERS } = await import('../src/hub/together-player.js');
  const { TOGETHER_LIVE } = await import('../src/hub/together-live.js');
  assert.deepEqual(Object.keys(TOGETHER_ADAPTERS).sort(), Object.keys(catalog.TOGETHER_GAMES).sort());
  const slugs = new Set([...Object.keys(TOGETHER_ADAPTERS), ...Object.keys(TOGETHER_LIVE)]);
  const oldFetch = global.fetch, oldDocument = global.document;
  const requests = [];
  global.document = { baseURI: 'https://example.test/bored/' };
  global.fetch = async url => {
    requests.push(String(url));
    if (url.pathname.endsWith('/version.json')) return { ok: true, json: async () => ({ commit: 'test-release' }) };
    const filename = path.join(__dirname, '../src', url.pathname.replace(/^\/bored\//, ''));
    return { ok: true, text: async () => fs.readFileSync(filename, 'utf8') };
  };
  try {
    for (const slug of slugs) {
      assert.ok(catalog.PAYLOAD_SLUGS.includes(slug), slug);
      const adapter = TOGETHER_ADAPTERS[slug];
      if (adapter) {
        assert.equal(adapter.rulesVersion, catalog.TOGETHER_GAMES[slug].rulesVersion, slug);
        assert.equal(adapter.mode, catalog.TOGETHER_GAMES[slug].mode, slug);
      }
      const ordinary = catalog.loadGameDocument(slug);
      const together = catalog.loadGameDocument(slug);
      assert.equal(ordinary, together, slug + ' must share the cache and document');
      const html = await together;
      assert.equal(html, fs.readFileSync(path.join(__dirname, '../src/games/content', slug + '.html'), 'utf8'));
      if (adapter && slug === 'multiverse-chess') {
        const scripts = path.join(__dirname, '../src/games/content/multiverse-chess/scripts');
        assert.match(fs.readFileSync(path.join(scripts,'together.js'),'utf8'), /bored:together-connect/);
        assert.match(fs.readFileSync(path.join(scripts,'main.js'),'utf8'), /connectMultiverseMatch\(/);
      } else if (adapter) assert.match(html, /\b__boredTogether\b/, slug + ' has a turn adapter');
      if (TOGETHER_LIVE[slug]) assert.match(html, /\b__boredLive\b/, slug + ' has a live adapter');
      assert.equal(requests.filter(url => url === 'https://example.test/bored/games/content/' + slug + '.html?v=test-release').length, 1);
    }
  } finally {
    global.fetch = oldFetch;
    if (oldDocument === undefined) delete global.document; else global.document = oldDocument;
  }
});