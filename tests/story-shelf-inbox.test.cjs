// Story Shelf inbox (sql/story_shelf_inbox.sql, run after sql/story_shelf_authors.sql)
// on real PostgreSQL (PGlite): the database writes every notification.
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
  await db.exec(read('sql/story_shelf_inbox.sql'));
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


const inbox = async (db, who) => (await rpc(db, who, 'public.story_shelf_inbox_list(null)'));
const kinds = async (db, who) => (await inbox(db, who)).items.map(i => i.kind + (i.detail ? ':' + i.detail : ''));

test('chapters, new works, comments and replies land in the right inboxes, never your own', async () => {
  const db = await database();
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', true)");
  const { work, chapter } = await posted(db);
  assert.deepEqual(await kinds(db, READER), ['work']);
  assert.equal((await inbox(db, READER)).items[0].actor, 'Inkwell');
  await rpc(db, READER, 'public.story_shelf_subscribe($1, true)', [work]);
  // A draft chapter says nothing; posting it does.
  const two = (await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, title: 'Two', body: 'More.', publish: false })])).id;
  assert.equal((await kinds(db, READER)).length, 1);
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: two, title: 'Two', body: 'More.' })]);
  assert.deepEqual((await kinds(db, READER))[0], 'chapter:Chapter 2: Two');
  // A comment tells the author; a reply tells the commenter (and the author once).
  const c = (await comment(db, work, chapter, READER, 'Lovely')).id;
  assert.deepEqual((await kinds(db, AUTHOR))[0], 'comment:Lovely');
  await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, $3, null, $4, $5)', [work, chapter, c, MOD, 'Agreed']);
  assert.deepEqual((await kinds(db, READER))[0], 'reply:Agreed');
  assert.equal((await kinds(db, AUTHOR)).filter(k => k.startsWith('comment')).length, 2);
  // The author replying to a comment on their own work tells only the commenter.
  await rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, $3, null, $4, $5)', [work, chapter, c, AUTHOR, 'Thanks!']);
  assert.equal((await kinds(db, AUTHOR)).filter(k => k.startsWith('comment')).length, 2);
  assert.deepEqual((await kinds(db, READER))[0], 'reply:Thanks!');
  assert.equal(JSON.stringify(await inbox(db, READER)).includes('@example'), false);
});

test('kudos milestones and mod actions reach the author', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  for (let i = 0; i < 10; i++) {
    const id = '00000000-0000-4000-8000-0000000001' + String(i).padStart(2, '0');
    await db.query('insert into auth.users(id, email) values ($1, $2)', [id, i + '@example.test']);
    await db.query('insert into public.profiles values ($1, $2)', [id, 'Fan' + i]);
    await rpc(db, id, 'public.story_shelf_kudos($1)', [work]);
  }
  assert.deepEqual(await kinds(db, AUTHOR), ['kudos:10']);
  const c = (await comment(db, work, null, READER, 'Nice')).id;
  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('work', $1, true, 'Check the rating')", [work]);
  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('chapter', $1, true, '')", [chapter]);
  await rpc(db, PENGUIN, 'public.story_shelf_mod_work($1, $2::jsonb)', [work, JSON.stringify({ rating: 'General', comments_locked: true })]);
  const k = await kinds(db, AUTHOR);
  assert.ok(k.includes('comment:Nice'));
  assert.ok(k.includes('mod:hid the work: Check the rating'));
  assert.ok(k.includes('mod:hid chapter 1'));
  assert.ok(k.includes('mod:locked comments on the work'));
  assert.ok(k.some(x => x.startsWith('mod:set the rating to General')));
  assert.ok((await inbox(db, AUTHOR)).items.every(i => i.actor === null || i.kind !== 'mod'));
  await rpc(db, PENGUIN, "public.story_shelf_mod_delete('comment', $1, '')", [c]);
  assert.deepEqual((await kinds(db, READER))[0], 'mod:deleted your comment');
  await rpc(db, PENGUIN, "public.story_shelf_mod_delete('work', $1, '')", [work]);
  const after = await inbox(db, AUTHOR);
  assert.equal(after.items[0].detail, 'deleted the work');
  assert.equal(after.items[0].title, 'Harbour');
  // The author's own changes say nothing.
  const before = after.items.length;
  const w2 = (await save(db, AUTHOR, { title: 'Two', tags: { fandom: ['Original Work'] } })).id;
  await rpc(db, AUTHOR, 'public.story_shelf_work_delete($1)', [w2]);
  assert.equal((await inbox(db, AUTHOR)).items.length, before);
});

test('only you read your inbox; mark one or all read', async () => {
  const db = await database();
  await rpc(db, READER, "public.story_shelf_follow('Inkwell', true)");
  await posted(db);
  await posted(db);
  await assert.rejects(rpc(db, null, 'public.story_shelf_inbox_list(null)'), /permission|denied|Sign in/i);
  assert.equal((await inbox(db, AUTHOR)).items.length, 0);
  const mine = await inbox(db, READER);
  assert.equal(mine.unread, 2);
  assert.equal(await rpc(db, READER, 'public.story_shelf_inbox_unread()'), 2);
  // Marking someone else's ids does nothing.
  await rpc(db, AUTHOR, 'public.story_shelf_inbox_read($1::bigint[])', [[mine.items[0].id]]);
  assert.equal((await inbox(db, READER)).unread, 2);
  assert.equal((await rpc(db, READER, 'public.story_shelf_inbox_read($1::bigint[])', [[mine.items[0].id]])).unread, 1);
  assert.equal((await rpc(db, READER, 'public.story_shelf_inbox_read(null)')).unread, 0);
  assert.ok((await inbox(db, READER)).items.every(i => i.read));
});
