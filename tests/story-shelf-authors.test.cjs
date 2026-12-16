// Story Shelf author pages and following (sql/story_shelf_authors.sql, run after
// sql/story_shelf_bans.sql) on real PostgreSQL (PGlite):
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
  // The follow-up file goes on top of the min file, and running it twice is safe.
  await db.exec(read('sql/story_shelf_mods_full.sql'));
  await db.exec(read('sql/story_shelf_bans.sql'));
  await db.exec(read('sql/story_shelf_authors.sql'));
  await db.exec(read('sql/story_shelf_authors.sql'));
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


const comment = (db, work, chapter, who, text) =>
  rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, who, text]);


const save = (db, who, work) => rpc(db, who, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify(work)]);

test('an author page shows the bio, listed works, series and totals, and never an email or id', async () => {
  const db = await database();
  const { work } = await posted(db);
  const draft = (await save(db, AUTHOR, { title: 'Secret draft' })).id;
  await rpc(db, 'service', 'public.story_shelf_bio_store($1, $2)', [AUTHOR, 'I write about harbours.']);
  const page = await rpc(db, READER, "public.story_shelf_author('inkwell')");
  assert.equal(page.handle, 'Inkwell');
  assert.equal(page.bio, 'I write about harbours.');
  assert.deepEqual(page.works.map(w => w.id), [work]);
  assert.equal(page.totals.works, 1);
  assert.ok(page.totals.words > 0);
  assert.equal(page.mine, false);
  const text = JSON.stringify(page);
  assert.equal(text.includes('@example'), false);
  assert.equal(text.includes(AUTHOR), false);
  assert.equal(text.includes(draft), false);
  // Guests can read it too.
  assert.equal((await rpc(db, null, "public.story_shelf_author('Inkwell')")).handle, 'Inkwell');
  await assert.rejects(rpc(db, null, "public.story_shelf_author('nobody')"), /Nobody/);
  // A hidden work leaves the page and the totals for others, not for mods.
  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('work', $1, true, 'x')", [work]);
  assert.equal((await rpc(db, READER, "public.story_shelf_author('Inkwell')")).works.length, 0);
  assert.equal((await rpc(db, PENGUIN, "public.story_shelf_author('Inkwell')")).works.length, 1);
  assert.equal((await rpc(db, PENGUIN, "public.story_shelf_author('Inkwell')")).totals.works, 0);
});

test('bios are stored only by the service role, capped at 500, and a banned player cannot set one', async () => {
  const db = await database();
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_bio_store($1, $2)', [AUTHOR, 'Sneaky']), /permission|denied/i);
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_bio_store($1, $2)', [AUTHOR, 'x'.repeat(501)]), /500/);
  await rpc(db, 'service', 'public.story_shelf_bio_store($1, $2)', [AUTHOR, 'Hello']);
  await rpc(db, AUTHOR, 'public.story_shelf_bio_clear()');
  assert.equal((await rpc(db, READER, "public.story_shelf_author('Inkwell')")).bio, '');
  await rpc(db, PENGUIN, "public.story_shelf_mod_ban('Inkwell')");
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_bio_store($1, $2)', [AUTHOR, 'Back']), /stopped you posting/);
});

test('follow an author; the Following tab lists their works newest update first', async () => {
  const db = await database();
  const { work } = await posted(db);
  await assert.rejects(rpc(db, null, "public.story_shelf_follow('Inkwell', true)"), /permission|denied|Sign in/i);
  await assert.rejects(rpc(db, AUTHOR, "public.story_shelf_follow('Inkwell', true)"), /yourself/);
  assert.equal((await rpc(db, READER, 'public.story_shelf_following(1)')).total, 0);
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', true)");
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', true)");
  const page = await rpc(db, READER, "public.story_shelf_author('Inkwell')");
  assert.equal(page.following, true);
  assert.equal(page.followers, 1);
  const two = (await save(db, AUTHOR, { title: 'Second', rating: 'General', tags: { fandom: ['Original Work'] } })).id;
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work: two, title: 'One', body: 'Words.' })]);
  await rpc(db, AUTHOR, 'public.story_shelf_work_post($1)', [two]);
  const feed = await rpc(db, READER, 'public.story_shelf_following(1)');
  assert.deepEqual(feed.works.map(w => w.id), [two, work]);
  assert.deepEqual(await rpc(db, READER, 'public.story_shelf_follows_list()'), ['Inkwell']);
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', false)");
  assert.equal((await rpc(db, READER, 'public.story_shelf_following(1)')).total, 0);
});
