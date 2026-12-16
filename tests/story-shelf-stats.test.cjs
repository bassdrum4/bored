// Story Shelf work stats (sql/story_shelf_stats.sql, run after sql/story_shelf_blocks.sql)
// on real PostgreSQL (PGlite): chapter opens, the drop-off and who may see stats.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const [PENGUIN, MOD, AUTHOR, READER, ADMIN] = ['a', 'b', 'c', 'd', 'e'].map(x => '00000000-0000-4000-8000-00000000000' + x);

async function database() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to anon, authenticated;
    create table auth.users(id uuid primary key, email text, is_anonymous boolean default false);
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table public.profiles(id uuid primary key references auth.users(id), handle text);
    create table public.analytics_admins(user_id uuid primary key);
    create function public.my_analytics_access() returns jsonb language sql stable as $$ select '{"admin":false}'::jsonb $$;`);
  for (const [id, handle] of [[PENGUIN, 'PenguinV360'], [MOD, 'Helper'], [AUTHOR, 'Inkwell'], [READER, 'PaperMoth'], [ADMIN, 'SiteBoss']]) {
    await db.query('insert into auth.users(id, email) values ($1, $2)', [id, handle + '@example.test']);
    await db.query('insert into public.profiles values ($1, $2)', [id, handle]);
  }
  await db.query('insert into public.analytics_admins values ($1)', [ADMIN]);
  for (const name of ['20261214160000_story_shelf.sql', '20261214170000_story_shelf_words.sql',
    '20261215002000_story_shelf_works.sql', '20261215030000_story_shelf_school.sql']) await db.exec(read('supabase/migrations/' + name));
  await db.exec(read('sql/story_shelf_mods_min.sql'));
  // The follow-up file goes on top of the min file, and running it twice is safe.
  await db.exec(read('sql/story_shelf_mods_full.sql'));
  await db.exec(read('sql/story_shelf_bans.sql'));
  await db.exec(read('sql/story_shelf_authors.sql'));
  await db.exec(read('sql/story_shelf_inbox.sql'));
  await db.exec(read('sql/story_shelf_coauthors.sql'));
  await db.exec(read('sql/story_shelf_blocks.sql'));
  await db.exec(read('sql/story_shelf_stats.sql'));
  await db.exec(read('sql/story_shelf_stats.sql'));
  return db;
}
async function as(db, user, fn) {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user === 'service' ? '' : user || '']);
  await db.exec('set role ' + (user === 'service' ? 'service_role' : user ? 'authenticated' : 'anon'));
  try { return await fn(); } finally { await db.exec('reset role'); }
}
const rpc = (db, user, sql, args = []) => as(db, user, async () => (await db.query('select ' + sql + ' as r', args)).rows[0].r);

async function posted(db) {
  const work = (await rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'Harbour', rating: 'Teen',
    tags: { fandom: ['Original Work'] } })])).id;
  const chapter = (await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'One', body: 'Some words here.' })])).id;
  const two = (await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Two', body: 'More words.' })])).id;
  const three = (await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Three', body: 'The end.' })])).id;
  await rpc(db, AUTHOR, 'public.story_shelf_work_post($1)', [work]);
  return { work, chapter, chapters: [chapter, two, three] };
}
const comment = (db, work, chapter, who, text, parent = null) =>
  rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, $3, null, $4, $5)', [work, chapter, parent, who, text]);
const kinds = async (db, who) => (await rpc(db, who, 'public.story_shelf_inbox_list(null)')).items.map(i => i.kind);

const visitor = n => '00000000-0000-4000-9000-' + String(n).padStart(12, '0');
const open = (db, who, chapter, n) => rpc(db, who, 'public.story_shelf_chapter_hit($1, $2)', [chapter, visitor(n)]);
const stats = (db, who, work) => rpc(db, who, 'public.story_shelf_work_stats($1)', [work]);

test('chapter opens count readers once and hits once a day; authors never count', async () => {
  const db = await database();
  const { work, chapters } = await posted(db);
  for (let n = 1; n <= 4; n++) await open(db, null, chapters[0], n);
  for (let n = 1; n <= 2; n++) await open(db, null, chapters[1], n);
  await open(db, null, chapters[2], 1);
  assert.equal((await open(db, null, chapters[0], 1)).counted, false);
  assert.equal((await open(db, AUTHOR, chapters[0], 99)).ok, false);
  const s = await stats(db, AUTHOR, work);
  assert.deepEqual(s.chapters.map(c => [c.position, c.readers, c.hits]), [[1, 4, 4], [2, 2, 2], [3, 1, 1]]);
  // A day later the same browser is a new hit, not a new reader.
  await db.exec("update public.story_shelf_chapter_opens set last_day = current_date - 1");
  await open(db, null, chapters[0], 1);
  const again = (await stats(db, AUTHOR, work)).chapters[0];
  assert.deepEqual([again.readers, again.hits], [4, 5]);
  // Drafts and unknown chapters do not count.
  assert.equal((await open(db, null, '00000000-0000-4000-8000-0000000000ff', 1)).ok, false);
});

test('kudos and bookmarks land on the chapter the reader was on', async () => {
  const db = await database();
  const { work, chapters } = await posted(db);
  await rpc(db, READER, 'public.story_shelf_progress_save($1, $2, 0.5)', [work, chapters[1]]);
  await rpc(db, READER, 'public.story_shelf_kudos($1)', [work]);
  await rpc(db, READER, 'public.story_shelf_bookmark($1)', [work]);
  await rpc(db, MOD, 'public.story_shelf_kudos($1)', [work]);
  await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapters[2], READER, 'Great ending.']);
  const s = await stats(db, AUTHOR, work);
  assert.deepEqual(s.totals.kudos, 2);
  assert.deepEqual(s.whole, { kudos: 1, comments: 0, bookmarks: 0 });
  assert.deepEqual(s.chapters.map(c => [c.kudos, c.bookmarks, c.comments]), [[0, 0, 0], [1, 1, 0], [0, 0, 1]]);
});

test('only the author and accepted co-authors see stats', async () => {
  const db = await database();
  const { work } = await posted(db);
  await assert.rejects(stats(db, READER, work), /Only the work's authors/);
  await assert.rejects(stats(db, null, work), /permission denied/);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'PaperMoth')", [work]);
  await assert.rejects(stats(db, READER, work), /Only the work's authors/);
  await rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [work]);
  assert.equal((await stats(db, READER, work)).chapters.length, 3);
  // Co-authors are not counted as readers either.
  const s = await stats(db, READER, work);
  assert.equal((await open(db, READER, s.chapters[0].id, 7)).ok, false);
  // No visitor ids or accounts in the answer.
  assert.doesNotMatch(JSON.stringify(s), /9000-0000|8000-00000000000[a-e]/);
});
