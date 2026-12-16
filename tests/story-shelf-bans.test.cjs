// Story Shelf post-bans, recent posts and rate limits (sql/story_shelf_bans.sql,
// run after the two mod files) on real PostgreSQL (PGlite).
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
  await db.exec(read('sql/story_shelf_bans.sql'));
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

test('a post-ban takes any end date and an optional reason, and lifts with unban', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await assert.rejects(rpc(db, MOD, "public.story_shelf_mod_ban('Inkwell')"), /moderator|mod/i);
  await assert.rejects(rpc(db, PENGUIN, "public.story_shelf_mod_ban('Inkwell', $1::bigint)", [Date.now() - 1000]), /future/);
  const until = Date.now() + 3 * 86400000;
  await rpc(db, PENGUIN, "public.story_shelf_mod_ban('Inkwell', $1::bigint)", [until]);
  const status = await rpc(db, AUTHOR, 'public.story_shelf_mod_status()');
  assert.equal(status.mute.reason, '');
  assert.ok(Math.abs(status.mute.until - until) < 1000);
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'Another' })]), /stopped you posting.*still read/);
  await assert.rejects(comment(db, work, chapter, AUTHOR, 'hi'), /stopped you posting/);
  // Reading still works.
  assert.equal((await rpc(db, AUTHOR, 'public.story_shelf_work($1)', [work])).title, 'Harbour');
  await rpc(db, PENGUIN, "public.story_shelf_mod_ban(null, null, 'Spam', $1)", [work]);
  const list = await rpc(db, PENGUIN, 'public.story_shelf_mod_mutes()');
  assert.equal(list.length, 1);
  assert.equal(list[0].until, null);
  assert.equal(list[0].reason, 'Spam');
  await rpc(db, PENGUIN, "public.story_shelf_mod_unmute('Inkwell')");
  await rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'Another' })]);
  const log = await rpc(db, PENGUIN, 'public.story_shelf_mod_log_list(null)');
  assert.ok(log.some(l => l.action === 'ban'));
});

test('recent posts list new works, chapters and comments for mods only', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Two', body: 'More words.' })]);
  await comment(db, work, chapter, READER, 'Lovely');
  await assert.rejects(rpc(db, READER, 'public.story_shelf_mod_recent(null)'), /moderator|mod/i);
  const rows = await rpc(db, PENGUIN, 'public.story_shelf_mod_recent(null)');
  const kinds = rows.map(r => r.kind);
  assert.ok(kinds.includes('work') && kinds.includes('comment'));
  assert.ok(rows.every((r, i) => i === 0 || rows[i - 1].at >= r.at));
  assert.ok(rows.every(r => r.author && r.title));
  assert.equal(JSON.stringify(rows).includes('@example'), false);
});

test('rate limits: 5 works a day, 30 chapters an hour, 20 comments an hour; mods skip them', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  for (let i = 0; i < 4; i++) await rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'W' + i })]);
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'W5' })]), /5 new works a day/);
  for (let i = 0; i < 6; i++) await rpc(db, PENGUIN, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'P' + i })]);
  for (let i = 0; i < 29; i++) await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'C' + i, body: 'x' })]);
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Over', body: 'x' })]), /30 chapters an hour/);
  // Editing an existing chapter is not a new one.
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: chapter, title: 'One', body: 'Edited.' })]);
  for (let i = 0; i < 20; i++) await comment(db, work, chapter, READER, 'c' + i);
  await assert.rejects(comment(db, work, chapter, READER, 'one more'), /20 comments an hour/);
  // An hour later the limit is clear again.
  await db.exec("update public.story_shelf_comments set created_at = created_at - interval '2 hours'");
  await comment(db, work, chapter, READER, 'back again');
  for (let i = 0; i < 22; i++) await comment(db, work, chapter, PENGUIN, 'm' + i);
});
