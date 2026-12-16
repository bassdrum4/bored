// Story Shelf mutes and blocks (sql/story_shelf_blocks.sql, run after sql/story_shelf_coauthors.sql)
// on real PostgreSQL (PGlite): blocks are enforced in the database.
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
  await db.exec(read('sql/story_shelf_blocks.sql'));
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
const comment = (db, work, chapter, who, text, parent = null) =>
  rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, $3, null, $4, $5)', [work, chapter, parent, who, text]);
const kinds = async (db, who) => (await rpc(db, who, 'public.story_shelf_inbox_list(null)')).items.map(i => i.kind);

test('mute tags and authors: private lists by name, limits and errors', async () => {
  const db = await database();
  await assert.rejects(rpc(db, null, 'public.story_shelf_filters()'), /permission denied/);
  assert.deepEqual(await rpc(db, READER, 'public.story_shelf_filters()'), { tags: [], authors: [], blocked: [] });
  await assert.rejects(rpc(db, null, "public.story_shelf_mute('Fluff', null, true)"), /permission denied|Sign in/);
  await rpc(db, READER, "public.story_shelf_mute('Fluff', null, true)");
  await rpc(db, READER, "public.story_shelf_mute('fluff', null, true)");
  let out = await rpc(db, READER, "public.story_shelf_mute(null, 'inkwell', true)");
  assert.deepEqual(out, { tags: ['Fluff'], authors: ['Inkwell'], blocked: [] });
  await assert.rejects(rpc(db, READER, "public.story_shelf_mute(null, 'PaperMoth', true)"), /cannot mute yourself/);
  await assert.rejects(rpc(db, READER, "public.story_shelf_mute(null, 'Nobody', true)"), /Nobody on Bored/);
  await assert.rejects(rpc(db, READER, "public.story_shelf_mute('A', 'Inkwell', true)"), /Pick a tag or an author/);
  // Someone else's lists stay empty: mutes are private.
  assert.deepEqual(await rpc(db, AUTHOR, 'public.story_shelf_filters()'), { tags: [], authors: [], blocked: [] });
  out = await rpc(db, READER, "public.story_shelf_mute('FLUFF', null, false)");
  assert.deepEqual(out.tags, []);
  // The tables are not readable directly.
  await assert.rejects(as(db, READER, () => db.query('select * from public.story_shelf_muted')), /permission denied/);
  await assert.rejects(as(db, READER, () => db.query('select * from public.story_shelf_blocks')), /permission denied/);
});

test('a blocked player cannot comment on my works, co-written ones, or reply to me', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  const mine = await comment(db, work, chapter, READER, 'Lovely start.');
  await rpc(db, AUTHOR, "public.story_shelf_block('PaperMoth', true)");
  assert.deepEqual((await rpc(db, AUTHOR, 'public.story_shelf_filters()')).blocked, ['PaperMoth']);
  await assert.rejects(comment(db, work, chapter, READER, 'Again!'), /cannot comment on this work/);
  // Helper is not blocked, and can still comment.
  const other = await comment(db, work, chapter, MOD, 'Nice.');
  // Helper blocks PaperMoth: no replies to Helper's comment, anywhere.
  await rpc(db, AUTHOR, "public.story_shelf_block('PaperMoth', false)");
  await rpc(db, MOD, "public.story_shelf_block('PaperMoth', true)");
  await assert.rejects(comment(db, work, chapter, READER, 'Reply', other.id), /cannot reply to that comment/);
  assert.ok((await comment(db, work, chapter, READER, 'Top level is fine.')).id);
  // A mod is never stopped.
  await rpc(db, READER, "public.story_shelf_block('PenguinV360', true)");
  assert.ok((await comment(db, work, chapter, PENGUIN, 'Mod note', mine.id)).id);
  // A co-author's block counts on the work too.
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'SiteBoss')", [work]);
  await rpc(db, ADMIN, 'public.story_shelf_coauthor_answer($1, true)', [work]);
  await rpc(db, ADMIN, "public.story_shelf_block('Helper', true)");
  await assert.rejects(comment(db, work, chapter, MOD, 'Hi'), /cannot comment on this work/);
  await assert.rejects(rpc(db, AUTHOR, "public.story_shelf_block('Inkwell', true)"), /cannot block yourself/);
});

test('no inbox notices from blocked players; unblocking brings them back', async () => {
  const db = await database();
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', true)");
  await rpc(db, READER, "public.story_shelf_block('Inkwell', true)");
  await posted(db);
  assert.deepEqual(await kinds(db, READER), []);
  await rpc(db, READER, "public.story_shelf_block('Inkwell', false)");
  await posted(db);
  assert.deepEqual(await kinds(db, READER), ['work']);
});
