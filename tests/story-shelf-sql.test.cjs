// The Story Shelf migrations on real PostgreSQL (PGlite): the old story/part
// tables are filled the old way, the works migration runs over them, and then
// the new functions are driven as a guest, two accounts and the Edge Function.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const migration = name => fs.readFileSync(path.join(root, 'supabase/migrations', name), 'utf8');
const [A, B, C] = ['00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-00000000000c'];
const ROW = 200000;

async function database() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create table auth.users(id uuid primary key, email text, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table public.profiles(id uuid primary key references auth.users(id), handle text);
    create table public.analytics_admins(user_id uuid primary key references auth.users(id));
    create function public.my_analytics_access() returns jsonb language sql stable as $$ select '{"admin":false}'::jsonb $$;`);
  for (const [id, handle] of [[A, 'Inkwell'], [B, 'PaperMoth'], [C, 'QuietOwl']]) {
    await db.query('insert into auth.users(id, email) values ($1, $2)', [id, handle + '@example.test']);
    await db.query('insert into public.profiles values ($1, $2)', [id, handle]);
  }
  await db.exec(migration('20261214160000_story_shelf.sql'));
  await db.exec(migration('20261214170000_story_shelf_words.sql'));
  return db;
}
async function as(db, user, fn) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user || '']);
  await db.exec('set role ' + (user === 'service' ? 'service_role' : user ? 'authenticated' : 'anon'));
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const rpc = (db, user, sql, args = []) => as(db, user, async () => (await db.query('select ' + sql + ' as r', args)).rows[0].r);
const words = n => Array.from({ length: n }, (_, i) => (i % 97 === 96 ? 'end.\n\n' : 'word' + (i % 13))).join(' ');

// Cut text the way the hub's bridge does: fixed-size pieces, never between the
// two halves of a surrogate pair.
function pieces(text, size) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + size);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

test('old stories, parts and notes come through as works, chapters and comments', async () => {
  const db = await database();
  // The old way: a story, two parts (one of them an auto-cut "Part 2"), a note.
  const story = (await rpc(db, A, "public.story_shelf_story_post('Old Book', 'From before', 'finished')")).id;
  await rpc(db, A, 'public.story_shelf_part_post($1, $2, $3)', [story, 'Part 1', 'One two three.']);
  await rpc(db, A, 'public.story_shelf_part_post($1, $2, $3)', [story, 'Part 2', 'Four five.']);
  await rpc(db, 'service', 'public.story_shelf_note_store($1, $2, $3)', [story, B, 'Loved it']);

  await db.exec(migration('20261215002000_story_shelf_works.sql'));
  await db.exec(migration('20261215030000_story_shelf_school.sql'));

  const shelf = await rpc(db, null, "public.story_shelf_works('{}'::jsonb)");
  assert.equal(shelf.total, 1);
  const [blurb] = shelf.works;
  assert.equal(blurb.title, 'Old Book');
  assert.equal(blurb.handle, 'Inkwell');
  assert.equal(blurb.complete, true, 'finished became complete');
  assert.deepEqual([blurb.chapters, blurb.words, blurb.comments], [2, 5, 1]);
  assert.equal(JSON.stringify(blurb).includes('One two three'), false, 'the list never carries chapter text');
  assert.equal('author' in blurb || JSON.stringify(blurb).includes(A), false, 'no account id leaves');

  const work = await rpc(db, null, 'public.story_shelf_work($1)', [story]);
  assert.deepEqual(work.toc.map(c => [c.position, c.title]), [[1, 'Part 1'], [2, 'Part 2']], 'parts stay as they were, not merged');
  const chapter = await rpc(db, null, 'public.story_shelf_chapter($1)', [work.toc[0].id]);
  assert.equal(chapter.body, 'One two three.');
  const comments = await rpc(db, null, 'public.story_shelf_comments($1)', [story]);
  assert.deepEqual(comments.map(c => [c.handle, c.body, c.chapter]), [['PaperMoth', 'Loved it', null]]);

  // The old functions are closed now: they know nothing about drafts.
  await assert.rejects(rpc(db, null, 'public.story_shelf_list(10)'), /permission denied/);
  await assert.rejects(rpc(db, A, "public.story_shelf_story_post('x', '', 'ongoing')"), /permission denied/);
  // Searching finds it by title and by author.
  assert.equal((await rpc(db, null, `public.story_shelf_works('{"q":"old bo"}'::jsonb)`)).total, 1);
  assert.equal((await rpc(db, null, `public.story_shelf_works('{"q":"inkw"}'::jsonb)`)).total, 1);
  assert.equal((await rpc(db, null, `public.story_shelf_works('{"q":"nothing here"}'::jsonb)`)).total, 0);
});

test('a 300,000-word paste is one chapter, stitched back exactly, and drafts stay private', async () => {
  const db = await database();
  await db.exec(migration('20261215002000_story_shelf_works.sql'));
  await db.exec(migration('20261215030000_story_shelf_school.sql'));
  const save = (user, p) => rpc(db, user, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify(p)]);
  const { id: work } = await save(A, { title: 'The Long One', rating: 'Teen',
    warnings: ['Sad themes'], categories: ['Gen'], tags: { fandom: ['Original Work'], freeform: ['Slow Burn'] } });

  const text = words(300000) + ' 🙂 the end';
  assert.ok(text.length > 1_500_000, 'a book-sized paste');
  const upload = randomUUID();
  const parts = pieces(text, ROW);
  for (let i = 0; i < parts.length; i++) await rpc(db, A, 'public.story_shelf_chunk_put($1, $2, $3)', [upload, i, parts[i]]);
  // Somebody else cannot finish another account's upload.
  await assert.rejects(save(B, { title: 'x' }).then(w => rpc(db, B, 'public.story_shelf_chapter_save($1::jsonb)',
    [JSON.stringify({ work: w.id, upload, chunks: parts.length })])), /did not arrive/);
  const saved = await rpc(db, A, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: '', upload, chunks: parts.length })]);
  assert.equal(saved.position, 1);
  assert.equal(saved.words, 300003);

  // A draft: the author sees it; a guest and another account do not.
  assert.equal((await rpc(db, null, "public.story_shelf_works('{}'::jsonb)")).total, 0);
  assert.equal(await rpc(db, B, 'public.story_shelf_work($1)', [work]), null);
  assert.equal(await rpc(db, null, 'public.story_shelf_chapter($1)', [saved.id]), null);
  assert.equal((await rpc(db, A, `public.story_shelf_works('{"tab":"drafts"}'::jsonb)`)).total, 1);

  await rpc(db, A, 'public.story_shelf_work_post($1)', [work]);
  const toc = (await rpc(db, null, 'public.story_shelf_work($1)', [work])).toc;
  assert.equal(toc.length, 1, 'one chapter, not a pile of parts');
  const back = await rpc(db, null, 'public.story_shelf_chapter($1)', [toc[0].id]);
  assert.equal(back.body.length, text.length);
  assert.equal(back.body === text, true, 'every character comes back in order');
  assert.equal((await db.query('select count(*)::int n from public.story_shelf_uploads')).rows[0].n, 0, 'the upload is cleared');

  // Editing it down to a short chapter drops the hidden rows.
  await rpc(db, A, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: saved.id, title: 'Now short', body: 'Short now.' })]);
  assert.equal((await rpc(db, null, 'public.story_shelf_chapter($1)', [saved.id])).body, 'Short now.');
  assert.equal((await db.query('select count(*)::int n from public.story_shelf_chunks')).rows[0].n, 0);

  // A draft chapter on a posted work is the author's alone and adds no words.
  const draft = await rpc(db, A, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Next', body: 'Not yet', publish: false })]);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [work])).toc.length, 1);
  assert.equal((await rpc(db, A, 'public.story_shelf_work($1)', [work])).toc.length, 2);
  assert.equal(await rpc(db, B, 'public.story_shelf_chapter($1)', [draft.id]), null);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [work])).words, 2);
  const note = await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, draft.id, A, 'Private draft note']);
  assert.equal((await rpc(db, A, 'public.story_shelf_comments($1, $2)', [work, draft.id]))[0].id, note.id);
  assert.deepEqual(await rpc(db, null, 'public.story_shelf_comments($1)', [work]), []);
  assert.deepEqual(await rpc(db, B, 'public.story_shelf_comments($1, $2)', [work, draft.id]), []);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [work])).comments, 0);
  await rpc(db, A, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: draft.id, title: 'Next', body: 'Ready now', publish: true })]);
  assert.equal((await rpc(db, null, 'public.story_shelf_comments($1)', [work]))[0].id, note.id);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [work])).comments, 1);

});

test('tags, filters, sorts, kudos, bookmarks, hits, comments and chapter order', async () => {
  const db = await database();
  await db.exec(migration('20261215002000_story_shelf_works.sql'));
  await db.exec(migration('20261215030000_story_shelf_school.sql'));
  const save = (user, p) => rpc(db, user, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify(p)]);
  const chapter = (user, p) => rpc(db, user, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify(p)]);
  const list = (user, p) => rpc(db, user, 'public.story_shelf_works($1::jsonb)', [JSON.stringify(p)]);

  const one = (await save(A, { title: 'Harbour Lights', rating: 'General', categories: ['Romance'], complete: true,
    tags: { fandom: ['Original Work'], relationship: ['Mara/Ines'], freeform: ['Fluff', 'Found  Family'] } })).id;
  await chapter(A, { work: one, title: 'One', body: words(1200) });
  await rpc(db, A, 'public.story_shelf_work_post($1)', [one]);
  const two = (await save(B, { title: 'Dust Roads', rating: 'Teen', categories: ['Gen'], warnings: ['Character death'],
    language: 'Español', tags: { fandom: ['original work'], freeform: ['angst', 'found family'] }, publish: false })).id;
  await chapter(B, { work: two, title: 'Uno', body: words(300) });
  await rpc(db, B, 'public.story_shelf_work_post($1)', [two]);
  // No fandom, no post.
  const three = (await save(C, { title: 'Nameless' })).id;
  await chapter(C, { work: three, body: 'Hi there' });
  await assert.rejects(rpc(db, C, 'public.story_shelf_work_post($1)', [three]), /fandom/);

  // Tags meet on a normalised key; the first spelling wins.
  const tags = await rpc(db, null, "public.story_shelf_tags('freeform', 'found')");
  assert.deepEqual(tags.map(t => [t.name, t.uses]), [['Found Family', 2]]);
  const fandom = (await rpc(db, null, "public.story_shelf_tags('fandom', 'orig')"))[0];
  assert.deepEqual([fandom.name, fandom.uses], ['Original Work', 2]);
  const fluff = (await rpc(db, null, "public.story_shelf_tags('freeform', 'fl')"))[0];
  const angst = (await rpc(db, null, "public.story_shelf_tags('freeform', 'ang')"))[0];

  const titles = out => out.works.map(w => w.title);
  assert.deepEqual(titles(await list(null, { include: [fandom.id] })).sort(), ['Dust Roads', 'Harbour Lights']);
  assert.deepEqual(titles(await list(null, { include: [fandom.id, fluff.id] })), ['Harbour Lights']);
  assert.deepEqual(titles(await list(null, { exclude: [angst.id] })), ['Harbour Lights']);
  assert.deepEqual(titles(await list(null, { ratings: ['Teen'] })), ['Dust Roads']);
  assert.deepEqual(titles(await list(null, { warnings: ['Character death'] })), ['Dust Roads']);
  assert.deepEqual(titles(await list(null, { warnings_not: ['Character death'] })), ['Harbour Lights']);
  assert.deepEqual(titles(await list(null, { categories: ['Romance'] })), ['Harbour Lights']);
  // Only General and Teen exist, and only the light content notes.
  await assert.rejects(save(A, { title: 'Too Much', rating: 'Mature' }), /rating/);
  await assert.rejects(save(A, { title: 'Too Much', warnings: ['Underage'] }), /warnings/);
  await assert.rejects(save(A, { title: 'Too Much', categories: ['M/M'] }), /categories/);
  assert.deepEqual(titles(await list(null, { complete: true })), ['Harbour Lights']);
  assert.deepEqual(titles(await list(null, { language: 'español' })), ['Dust Roads']);
  assert.deepEqual(titles(await list(null, { words_min: 1000 })), ['Harbour Lights']);
  assert.deepEqual(titles(await list(null, { words_max: 1000 })), ['Dust Roads']);
  assert.deepEqual(titles(await list(null, { sort: 'words' })), ['Harbour Lights', 'Dust Roads']);
  assert.deepEqual(titles(await list(null, { q: 'mara' })), ['Harbour Lights'], 'search reaches tags');

  // Kudos: once per account, never on your own work.
  assert.equal((await rpc(db, B, 'public.story_shelf_kudos($1)', [one])).kudos, 1);
  assert.equal((await rpc(db, B, 'public.story_shelf_kudos($1)', [one])).already, true);
  await assert.rejects(rpc(db, A, 'public.story_shelf_kudos($1)', [one]), /own work/);
  await assert.rejects(rpc(db, null, 'public.story_shelf_kudos($1)', [one]), /permission denied/);
  // Bookmarks are counted once and stay private.
  await rpc(db, C, "public.story_shelf_bookmark($1, 'for later', array['comfort'])", [one]);
  await rpc(db, C, "public.story_shelf_bookmark($1, 'changed my mind', array['comfort'])", [one]);
  const marked = await list(C, { tab: 'bookmarks' });
  assert.deepEqual([marked.total, marked.works[0].bookmarks, marked.works[0].bookmark.note], [1, 1, 'changed my mind']);
  assert.equal((await list(B, { tab: 'bookmarks' })).total, 0);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [one])).bookmark, null, 'nobody else sees the note');
  // Hits: one per browser per day, guests included, authors not.
  const visitor = randomUUID();
  await rpc(db, null, 'public.story_shelf_hit($1, $2)', [one, visitor]);
  await rpc(db, null, 'public.story_shelf_hit($1, $2)', [one, visitor]);
  await rpc(db, null, 'public.story_shelf_hit($1, $2)', [one, randomUUID()]);
  await rpc(db, A, 'public.story_shelf_hit($1, $2)', [one, randomUUID()]);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [one])).hits, 2);
  assert.deepEqual(titles(await list(null, { sort: 'hits' })), ['Harbour Lights', 'Dust Roads']);
  // Subscriptions and progress belong to the reader.
  await rpc(db, C, 'public.story_shelf_subscribe($1, true)', [two]);
  assert.deepEqual(titles(await list(C, { tab: 'subscriptions' })), ['Dust Roads']);
  const firstChapter = (await rpc(db, C, 'public.story_shelf_work($1)', [one])).toc[0].id;
  await rpc(db, C, 'public.story_shelf_progress_save($1, $2, 0.4)', [one, firstChapter]);
  const mine = (await rpc(db, C, 'public.story_shelf_work($1)', [one])).progress;
  assert.equal(mine.chapter, firstChapter);
  assert.ok(Math.abs(mine.pct - 0.4) < 1e-6);
  assert.equal((await rpc(db, B, 'public.story_shelf_work($1)', [one])).progress, null);

  // Comments: only the server key writes them; replies go one level deep.
  await assert.rejects(rpc(db, B, 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [one, firstChapter, B, 'hi']), /permission denied/);
  const top = await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [one, firstChapter, B, 'Great first chapter']);
  const reply = await rpc(db, 'service', 'public.story_shelf_comment_store($1, null, $2, null, $3, $4)', [one, top.id, A, 'Thank you!']);
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_comment_store($1, null, $2, null, $3, $4)', [one, reply.id, B, 'deeper']), /reply to/);
  const thread = await rpc(db, null, 'public.story_shelf_comments($1, $2)', [one, firstChapter]);
  assert.deepEqual(thread.map(c => [c.handle, c.body, c.replies.map(r => [r.handle, r.creator])]),
    [['PaperMoth', 'Great first chapter', [['Inkwell', true]]]]);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [one])).comments, 2);
  // The author can clear a comment on their work; the reply goes with it.
  await assert.rejects(rpc(db, C, 'public.story_shelf_comment_delete($1)', [top.id]), /not yours/);
  await rpc(db, A, 'public.story_shelf_comment_delete($1)', [top.id]);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [one])).comments, 0);
  // Reports name a work or a comment, once each.
  const again = await rpc(db, 'service', 'public.story_shelf_comment_store($1, null, null, null, $2, $3)', [one, B, 'Whole work comment']);
  await rpc(db, C, "public.story_shelf_flag(null, $1, 'Spam or advertising')", [again.id]);
  assert.equal((await rpc(db, C, "public.story_shelf_flag(null, $1, 'Spam or advertising')", [again.id])).already, true);
  await rpc(db, C, "public.story_shelf_flag($1, null, 'Not a story')", [one]);

  // Chapter order: drag-and-drop sends the whole list.
  const c2 = await chapter(A, { work: one, title: 'Two', body: 'b b' });
  const c3 = await chapter(A, { work: one, title: 'Three', body: 'c c c' });
  await rpc(db, A, 'public.story_shelf_chapters_order($1, $2::uuid[])', [one, [c3.id, firstChapter, c2.id]]);
  assert.deepEqual((await rpc(db, null, 'public.story_shelf_work($1)', [one])).toc.map(c => c.title), ['Three', 'One', 'Two']);
  await assert.rejects(rpc(db, A, 'public.story_shelf_chapters_order($1, $2::uuid[])', [one, [c3.id, c2.id]]), /changed/);
  await rpc(db, A, 'public.story_shelf_chapter_delete($1)', [c3.id]);
  const after = (await rpc(db, null, 'public.story_shelf_work($1)', [one]));
  assert.deepEqual(after.toc.map(c => [c.position, c.title]), [[1, 'One'], [2, 'Two']]);
  assert.equal(after.chapters, 2);
  // Deleting a work frees its tags' counts.
  await rpc(db, B, 'public.story_shelf_work_delete($1)', [two]);
  assert.equal((await rpc(db, null, "public.story_shelf_tags('fandom', 'orig')"))[0].uses, 1);
  await assert.rejects(rpc(db, B, 'public.story_shelf_work_delete($1)', [one]), /not yours/);
});

test('a Story Shelf moderator can read reports and remove reported works and comments', async () => {
  const db = await database();
  await db.exec(migration('20261215002000_story_shelf_works.sql'));
  await db.exec(migration('20261215030000_story_shelf_school.sql'));
  await db.exec(migration('20261215130000_story_shelf_moderators.sql'));
  const work = (await rpc(db, A, 'public.story_shelf_work_save($1::jsonb)',
    [JSON.stringify({ title: 'Reported', rating: 'General', categories: ['Gen'], tags: { fandom: ['Original Work'] } })])).id;
  await rpc(db, A, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, body: 'A chapter.' })]);
  await rpc(db, A, 'public.story_shelf_work_post($1)', [work]);
  const comment = await rpc(db, 'service', 'public.story_shelf_comment_store($1, null, null, null, $2, $3)',
    [work, B, 'A reportable comment']);
  await rpc(db, C, "public.story_shelf_flag($1, null, 'Not a story')", [work]);
  await rpc(db, C, "public.story_shelf_flag(null, $1, 'Hate or harassment')", [comment.id]);

  // An ordinary account cannot use the moderation desk.
  assert.equal(await rpc(db, C, 'public.story_shelf_moderator()'), false);
  await assert.rejects(rpc(db, C, 'public.story_shelf_reports_list()'), /Moderators only/);
  await assert.rejects(rpc(db, C, 'public.story_shelf_admin_remove($1)', [comment.id]), /Moderators only/);

  // A moderator reads both reports and removes the comment and the work.
  await db.query('insert into public.story_shelf_moderators(user_id) values ($1)', [B]);
  assert.equal(await rpc(db, B, 'public.story_shelf_moderator()'), true);
  const reports = await rpc(db, B, 'public.story_shelf_reports_list()');
  assert.equal(reports.length, 2);
  assert.ok(reports.every(r => r.work === work));
  await rpc(db, B, 'public.story_shelf_admin_remove(null, null, $1)', [comment.id]);
  assert.deepEqual(await rpc(db, null, 'public.story_shelf_comments($1)', [work]), []);
  await rpc(db, B, 'public.story_shelf_admin_remove($1)', [work]);
  assert.equal(await rpc(db, null, 'public.story_shelf_work($1)', [work]), null);

  // Analytics administrators keep the same access.
  await db.query('insert into public.analytics_admins(user_id) values ($1)', [C]);
  assert.equal(await rpc(db, C, 'public.story_shelf_moderator()'), true);
});

test('the school migration maps old ratings, warnings and categories, and hides Mature or Explicit works', async () => {
  const db = await database();
  await db.exec(migration('20261215002000_story_shelf_works.sql'));
  const add = (title, rating, warnings, categories) => db.query(
    `insert into public.story_shelf_stories(author, title, rating, warnings, categories, published)
     values ($1, $2, $3, $4, $5, true)`, [A, title, rating, warnings, categories]);
  await add('Teen One', 'Teen And Up Audiences', ['Major Character Death', 'No Archive Warnings Apply'], ['F/F']);
  await add('Mature One', 'Mature', ['Graphic Depictions Of Violence'], ['Gen', 'M/M']);
  await add('Plain One', 'Not Rated', ['Creator Chose Not To Use Archive Warnings'], ['Other']);
  await db.exec(migration('20261215030000_story_shelf_school.sql'));
  const rows = (await db.query('select title, rating, warnings, categories, published from public.story_shelf_stories order by title')).rows;
  assert.deepEqual(rows.map(r => [r.title, r.rating, r.warnings, r.categories.sort(), r.published]), [
    ['Mature One', 'General', ['Mild violence'], ['Gen', 'Romance'], false],
    ['Plain One', 'General', [], ['Other'], true],
    ['Teen One', 'Teen', ['Character death'], ['Romance'], true]
  ]);
});
