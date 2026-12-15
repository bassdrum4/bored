// Story Shelf mod tools (sql/story_shelf_mods_min.sql) on real PostgreSQL (PGlite):
// every power is checked in the database, not just hidden in the page.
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
  await rpc(db, AUTHOR, 'public.story_shelf_work_post($1)', [work]);
  return { work, chapter };
}

test('PenguinV360 is the first mod; site admins are mods too; nobody else can use mod functions', async () => {
  const db = await database();
  assert.equal((await rpc(db, PENGUIN, 'public.story_shelf_mod_status()')).mod, true);
  assert.equal((await rpc(db, ADMIN, 'public.story_shelf_mod_status()')).mod, true);
  assert.equal((await rpc(db, ADMIN, 'public.story_shelf_mod_status()')).admin, true);
  assert.equal((await rpc(db, READER, 'public.story_shelf_mod_status()')).mod, false);
  const { work } = await posted(db);
  await assert.rejects(rpc(db, READER, "public.story_shelf_mod_reports('open')"), /Only shelf moderators/);
  await assert.rejects(rpc(db, AUTHOR, "public.story_shelf_mod_delete('work', $1)", [work]), /Only shelf moderators/);
  await assert.rejects(rpc(db, null, "public.story_shelf_mod_hide('work', $1)", [work]), /permission denied/);
  // The tables themselves stay closed.
  await assert.rejects(as(db, READER, () => db.query('select * from public.story_shelf_mods')), /permission denied/);
});

test('hidden works, chapters and comments reach only their author and mods', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  const comment = (await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, READER, 'Nice'])).id;
  await assert.rejects(rpc(db, READER, "public.story_shelf_mod_hide('work', $1, true, 'x')", [work]), /Only shelf moderators/);
  // The page cannot set hidden fields by any other way either.
  await assert.rejects(as(db, AUTHOR, () => db.query('update public.story_shelf_stories set hidden_at = null')), /permission denied/);

  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('comment', $1, true, 'rude')", [comment]);
  assert.equal((await rpc(db, null, 'public.story_shelf_comments($1, $2)', [work, chapter])).length, 0);
  const seen = await rpc(db, PENGUIN, 'public.story_shelf_comments($1, $2)', [work, chapter]);
  assert.equal(seen[0].hidden, true);
  assert.equal((await rpc(db, READER, 'public.story_shelf_comments($1, $2)', [work, chapter]))[0].hidden, true);

  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('work', $1, true, 'off topic')", [work]);
  assert.equal(await rpc(db, null, 'public.story_shelf_work($1)', [work]), null);
  assert.equal(await rpc(db, READER, 'public.story_shelf_chapter($1)', [chapter]), null);
  assert.equal((await rpc(db, null, "public.story_shelf_works('{}'::jsonb)")).total, 0);
  const own = await rpc(db, AUTHOR, 'public.story_shelf_work($1)', [work]);
  assert.equal(own.hidden, true);
  assert.equal(own.hidden_reason, 'off topic');
  assert.equal((await rpc(db, PENGUIN, 'public.story_shelf_work($1)', [work])).moderator, true);
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, READER, 'Again']), /not here/);

  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('work', $1, false)", [work]);
  assert.equal((await rpc(db, null, "public.story_shelf_works('{}'::jsonb)")).total, 1);
  // The author's own save does not unhide it.
  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('chapter', $1, true, 'spoilers')", [chapter]);
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: chapter, title: 'One', body: 'New words.' })]);
  assert.equal(await rpc(db, READER, 'public.story_shelf_chapter($1)', [chapter]), null);
});

test('reports queue: dismiss, hide item and delete item, with resolved history', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  const comment = (await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, READER, 'Mean words'])).id;
  await rpc(db, READER, "public.story_shelf_flag(null, $1, 'Hate or harassment')", [comment]);
  await rpc(db, READER, "public.story_shelf_flag($1, null, 'Spam or advertising')", [work]);
  await rpc(db, PENGUIN, "public.story_shelf_flag($1, null, 'Not school-appropriate')", [work]);
  let open = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('open')");
  assert.deepEqual(open.map(r => r.kind).sort(), ['comment', 'work', 'work']);
  const onComment = open.find(r => r.kind === 'comment');
  assert.equal(onComment.author, 'PaperMoth');
  assert.equal(onComment.reporter, 'PaperMoth');
  assert.equal(onComment.title, 'Harbour');

  await rpc(db, PENGUIN, "public.story_shelf_mod_resolve($1, 'hide', '')", [onComment.id]);
  assert.equal((await rpc(db, null, 'public.story_shelf_comments($1, $2)', [work, chapter])).length, 0);
  // Hiding or deleting closes every open report on the same thing.
  await rpc(db, ADMIN, "public.story_shelf_mod_resolve($1, 'delete', 'spam')", [open.find(r => r.kind === 'work').id]);
  assert.equal(await rpc(db, PENGUIN, 'public.story_shelf_work($1)', [work]), null);
  assert.equal((await rpc(db, PENGUIN, "public.story_shelf_mod_reports('open')")).length, 0);
  const done = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('resolved')");
  assert.deepEqual(done.map(r => r.resolved.how).sort(), ['deleted', 'deleted', 'hidden']);
  assert.ok(done.every(r => r.title === 'Harbour' && r.gone));
  await assert.rejects(rpc(db, PENGUIN, "public.story_shelf_mod_resolve($1, 'warn', '')", [done[0].id]), /Pick what to do/);
});

test('dismiss leaves the item alone; a mod deletes a chapter and the rest renumber', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  const two = (await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Two', body: 'More words.' })])).id;
  await rpc(db, READER, "public.story_shelf_flag($1, null, 'Not a story')", [work]);
  const [report] = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('open')");
  await rpc(db, PENGUIN, "public.story_shelf_mod_resolve($1, 'dismiss')", [report.id]);
  assert.equal((await rpc(db, null, 'public.story_shelf_work($1)', [work])).title, 'Harbour');
  await rpc(db, PENGUIN, "public.story_shelf_mod_delete('chapter', $1)", [chapter]);
  const w = await rpc(db, null, 'public.story_shelf_work($1)', [work]);
  assert.deepEqual(w.toc.map(c => [c.id, c.position]), [[two, 1]]);
});
