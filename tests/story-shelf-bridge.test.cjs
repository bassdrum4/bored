// The hub's side of the Story Shelf: the bridge between the page's frame and the
// story_shelf_* functions. The database is replaced by a recorder here; the real
// functions are tested on PostgreSQL in story-shelf-sql.test.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

globalThis.localStorage = {
  data: {}, getItem(k) { return k in this.data ? this.data[k] : null; },
  setItem(k, v) { this.data[k] = String(v); }, removeItem(k) { delete this.data[k]; }
};
const mod = () => import(pathToFileURL(path.join(__dirname, '../src/hub/story-shelf-bridge.js')).href);
const OWNER = '9f1c2d3e-aaaa-4bbb-8ccc-0123456789ab', WORK = '11111111-2222-4333-8444-555555555555';

async function world(over = {}) {
  const { createStoryShelfBridge, splitRows, ROW_MAX } = await mod();
  const posted = [], calls = [];
  const win = { postMessage(message) { posted.push(message); } };
  const w = { calls, posted, signedIn: true, missing: new Set(), splitRows, ROW_MAX };
  w.bridge = createStoryShelfBridge({ frame: { contentWindow: win }, deps: {
    signedIn: () => w.signedIn,
    session: async () => (w.signedIn ? { access_token: 'token', user: { id: OWNER } } : null),
    currentUser: () => OWNER,
    handle: () => 'Inkwell',
    rpc: async (fn, body, token) => {
      calls.push({ fn, body, token });
      if (w.missing.has(fn)) { const e = new Error('Could not find the function public.' + fn); e.status = 404; e.code = 'PGRST202'; throw e; }
      if (fn === 'story_shelf_chapter_save') return { ok: true, id: 'c1', position: 1, words: 3 };
      if (fn === 'story_shelf_list') return [{ id: WORK, title: 'Old Book', summary: 'From before', status: 'finished', handle: 'QuietOwl', at: 1, updated: 2, words: 5, parts: 2, notes: 1 }];
      if (fn === 'story_shelf_get') return { story: { id: WORK, title: 'Old Book', summary: '', status: 'finished', handle: 'QuietOwl', at: 1, updated: 2, words: 5 },
        parts: [{ id: 'p1', position: 1, title: 'Part 1', words: 3 }, { id: 'p2', position: 2, title: 'Part 2', words: 2 }],
        notes: [{ id: 'n1', handle: 'PaperMoth', body: 'Loved it', at: 3, mine: false }] };
      if (fn === 'story_shelf_works') return { total: 0, page: 1, per: 20, works: [] };
      return { ok: true };
    },
    ...over
  } });
  w.ask = async (op, payload) => {
    const before = posted.length;
    await w.bridge.message({ source: win, data: { type: 'bored:story-shelf-call', channel: w.bridge.channel, id: before + 1, op, payload } });
    const answer = posted[posted.length - 1];
    if (answer.error) throw new Error(answer.error);
    return answer.result;
  };
  w.win = win;
  return w;
}

test('the bridge answers only its own frame, on its own channel', async () => {
  const w = await world();
  await w.bridge.message({ source: { postMessage() {} }, data: { type: 'bored:story-shelf-call', channel: w.bridge.channel, id: 1, op: 'works', payload: {} } });
  await w.bridge.message({ source: w.win, data: { type: 'bored:story-shelf-call', channel: 'other', id: 2, op: 'works', payload: {} } });
  assert.equal(w.calls.length + w.posted.length, 0);
  await w.ask('works', {});
  assert.equal(w.calls.length, 1);
  assert.ok(w.bridge.document('<html><head><title>x</title></head></html>').includes('__boredStoryShelf'));
});

test('a 300,000-word chapter goes up in hidden pieces and is saved as one chapter', async () => {
  const w = await world();
  const text = Array.from({ length: 300000 }, (_, i) => (i % 120 === 119 ? 'word.\n\n' : 'word')).join(' ') + ' 🙂';
  const out = await w.ask('chapterSave', { work: WORK, title: '', body: text });
  assert.equal(out.id, 'c1');
  const puts = w.calls.filter(c => c.fn === 'story_shelf_chunk_put');
  const save = w.calls.filter(c => c.fn === 'story_shelf_chapter_save');
  assert.ok(puts.length >= 8, 'sent in pieces');
  assert.equal(save.length, 1, 'one chapter, one save');
  assert.equal(save[0].body.p.chunks, puts.length);
  assert.equal(save[0].body.p.body, undefined);
  assert.ok(puts.every(c => c.body.p_upload === save[0].body.p.upload && c.body.p_body.length <= w.ROW_MAX));
  assert.deepEqual(puts.map(c => c.body.p_seq), puts.map((_, i) => i));
  assert.equal(puts.map(c => c.body.p_body).join(''), text, 'the pieces join back into the same text');
  // A short chapter goes in one call.
  w.calls.length = 0;
  await w.ask('chapterSave', { work: WORK, title: 'Short', body: 'Just this.' });
  assert.deepEqual(w.calls.map(c => c.fn), ['story_shelf_chapter_save']);
  assert.equal(w.calls[0].body.p.body, 'Just this.');
});

test('splitRows never cuts an emoji in half', async () => {
  const { splitRows } = await mod();
  const text = 'ab🙂cd🙂🙂e';
  for (let size = 2; size < 8; size++) {
    const rows = splitRows(text, size);
    assert.equal(rows.join(''), text);
    for (const row of rows) assert.ok(!/[\ud800-\udbff]$/.test(row) && !/^[\udc00-\udfff]/.test(row), 'size ' + size + ': ' + JSON.stringify(rows));
  }
});

test('signed out: reads work, writes are refused before the server is asked', async () => {
  const w = await world();
  w.signedIn = false;
  await w.ask('works', {});
  assert.notEqual(w.calls[0].token, 'token', 'a guest reads with the public key, not an account token');
  w.calls.length = 0;
  for (const [op, payload] of [['kudos', { work: WORK }], ['bookmark', { work: WORK }], ['workSave', { title: 'x' }], ['chapterSave', { work: WORK, body: 'x' }], ['reports', {}], ['moderateRemove', { work: WORK }]]) {
    await assert.rejects(w.ask(op, payload), /Sign in/);
  }
  assert.equal(w.calls.length, 0);
  assert.deepEqual(await w.ask('progress', { work: WORK, chapter: WORK, pct: 0.5 }), { ok: false });
});

test('before the works migration: the old shelf is read, writes wait, and it says so in the console', async () => {
  const logged = [];
  const log = console.log;
  console.log = (...args) => logged.push(args.join(' '));
  try {
    const w = await world();
    for (const fn of ['story_shelf_works', 'story_shelf_work', 'story_shelf_chapter', 'story_shelf_comments', 'story_shelf_work_save']) w.missing.add(fn);
    const shelf = await w.ask('works', {});
    assert.equal(shelf.legacy, true);
    assert.deepEqual(shelf.works.map(x => [x.title, x.chapters, x.complete, x.comments]), [['Old Book', 2, true, 1]]);
    const work = await w.ask('work', { id: WORK });
    assert.deepEqual(work.toc.map(c => c.title), ['Part 1', 'Part 2']);
    const comments = await w.ask('comments', { work: WORK });
    assert.deepEqual(comments.map(c => c.body), ['Loved it']);
    assert.equal((await w.ask('status')).legacy, true);
    await assert.rejects(w.ask('workSave', { title: 'New' }), /paused/);
    await assert.rejects(w.ask('commentPost', { work: WORK, body: 'hi' }), /paused/);
    assert.ok(logged.some(line => /story_shelf_works is not on the server yet/.test(line)));
  } finally { console.log = log; }
});

test('moderators get the moderation flag and the moderation ops call the server with their token', async () => {
  const calls = [];
  const w = await world({
    rpc: async (fn, body, token) => {
      calls.push({ fn, body, token });
      if (fn === 'story_shelf_moderator') return true;
      if (fn === 'story_shelf_reports_list') return [{ id: 'r1', reason: 'Spam', story: WORK }];
      return { ok: true };
    }
  });
  const status = await w.ask('status');
  assert.equal(status.moderator, true);
  assert.deepEqual((await w.ask('reports', {})).map(r => r.id), ['r1']);
  await w.ask('moderateRemove', { work: WORK });
  const remove = calls.find(c => c.fn === 'story_shelf_admin_remove');
  assert.equal(remove.body.p_story, WORK);
  assert.equal(remove.token, 'token');
  await assert.rejects(w.ask('moderateRemove', {}), /Nothing to remove/);
});

test('work details are cleaned: unknown ratings, content notes and duplicate tags never reach the server', async () => {
  const w = await world();
  await w.ask('workSave', { title: '  My   Work ', rating: 'Mature', warnings: ['Character death', 'Rape/Non-Con'], categories: ['M/M', 'Romance'],
    tags: { fandom: ['Original Work', 'original work'], freeform: [' Slow  Burn '] }, expected: '0' });
  const p = w.calls[0].body.p;
  assert.equal(p.title, 'My Work');
  assert.equal(p.rating, 'General');
  assert.deepEqual(p.warnings, ['Character death']);
  assert.deepEqual(p.categories, ['Romance']);
  assert.deepEqual(p.tags.fandom, ['Original Work']);
  assert.deepEqual(p.tags.freeform, ['Slow Burn']);
  assert.equal(p.expected, 1);
});
