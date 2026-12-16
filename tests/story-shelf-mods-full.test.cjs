// Story Shelf mod tools, the rest (sql/story_shelf_mods_full.sql, run after
// sql/story_shelf_mods_min.sql) on real PostgreSQL (PGlite):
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
  await db.exec(read('sql/story_shelf_mods_full.sql'));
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

test('PenguinV360 is the first, protected mod; site admins are mods too', async () => {
  const db = await database();
  assert.equal((await rpc(db, PENGUIN, 'public.story_shelf_mod_status()')).mod, true);
  assert.equal((await rpc(db, ADMIN, 'public.story_shelf_mod_status()')).mod, true);
  assert.equal((await rpc(db, READER, 'public.story_shelf_mod_status()')).mod, false);
  await assert.rejects(rpc(db, READER, "public.story_shelf_mod_add('PaperMoth')"), /Only shelf moderators/);
  await rpc(db, PENGUIN, "public.story_shelf_mod_add('Helper')");
  assert.equal((await rpc(db, MOD, 'public.story_shelf_mod_status()')).mod, true);
  await assert.rejects(rpc(db, MOD, "public.story_shelf_mod_remove('PenguinV360')"), /Only a site admin/);
  const mods = await rpc(db, MOD, 'public.story_shelf_mods_list()');
  assert.deepEqual(mods.map(m => m.handle).sort(), ['Helper', 'PenguinV360', 'SiteBoss']);
  await rpc(db, ADMIN, "public.story_shelf_mod_remove('PenguinV360')");
  assert.equal((await rpc(db, PENGUIN, 'public.story_shelf_mod_status()')).mod, false);
  const log = await rpc(db, ADMIN, 'public.story_shelf_mod_log_list()');
  assert.deepEqual(log.map(l => l.action), ['remove mod', 'add mod']);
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
  const hidden = await rpc(db, PENGUIN, 'public.story_shelf_mod_hidden()');
  assert.deepEqual(hidden.map(h => h.kind).sort(), ['comment', 'work']);

  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('work', $1, false)", [work]);
  assert.equal((await rpc(db, null, "public.story_shelf_works('{}'::jsonb)")).total, 1);
  // Unhiding by the author's own save is impossible: the guard keeps mod fields.
  await rpc(db, PENGUIN, "public.story_shelf_mod_hide('chapter', $1, true, 'spoilers')", [chapter]);
  await rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: chapter, title: 'One', body: 'New words.' })]);
  assert.equal(await rpc(db, READER, 'public.story_shelf_chapter($1)', [chapter]), null);
});

test('mods force rating and notes, lock comments, and cannot edit the text', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await rpc(db, PENGUIN, 'public.story_shelf_mod_work($1, $2::jsonb)', [work, JSON.stringify({ rating: 'General', warnings: ['Sad themes'], comments_locked: true })]);
  // The author saves the work with Teen again: the forced values stay.
  await rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ id: work, title: 'Harbour', rating: 'Teen', warnings: [],
    tags: { fandom: ['Original Work'] } })]);
  const w = await rpc(db, null, 'public.story_shelf_work($1)', [work]);
  assert.equal(w.rating, 'General');
  assert.deepEqual(w.warnings, ['Sad themes']);
  assert.equal(w.comments_locked, true);
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, READER, 'hi']), /locked/);
  // A mod is not the author, so the text functions refuse them.
  await assert.rejects(rpc(db, PENGUIN, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: chapter, body: 'Mod words' })]), /not yours/);
  await assert.rejects(rpc(db, PENGUIN, 'public.story_shelf_mod_work($1, $2::jsonb)', [work, JSON.stringify({ rating: 'Mature' })]), /not allowed/);
});

test('reports queue: chapter reports, resolve actions, warnings and resolved history', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await rpc(db, READER, "public.story_shelf_flag(null, null, 'Not school-appropriate', $1)", [chapter]);
  await rpc(db, READER, "public.story_shelf_flag($1, null, 'Spam or advertising')", [work]);
  let open = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('open')");
  assert.deepEqual(open.map(r => r.kind).sort(), ['chapter', 'work']);
  assert.equal(open.find(r => r.kind === 'chapter').author, 'Inkwell');
  assert.equal(open.find(r => r.kind === 'chapter').reporter, 'PaperMoth');
  await assert.rejects(rpc(db, READER, "public.story_shelf_mod_reports('open')"), /Only shelf moderators/);

  await rpc(db, PENGUIN, "public.story_shelf_mod_resolve($1, 'warn', 'Please keep it school-appropriate.')", [open.find(r => r.kind === 'chapter').id]);
  const warned = await rpc(db, AUTHOR, 'public.story_shelf_mod_status()');
  assert.equal(warned.warnings[0].reason, 'Please keep it school-appropriate.');
  await rpc(db, AUTHOR, 'public.story_shelf_warning_seen($1)', [warned.warnings[0].id]);
  assert.equal((await rpc(db, AUTHOR, 'public.story_shelf_mod_status()')).warnings.length, 0);

  await rpc(db, PENGUIN, "public.story_shelf_mod_resolve($1, 'delete', '')", [open.find(r => r.kind === 'work').id]);
  assert.equal(await rpc(db, PENGUIN, 'public.story_shelf_work($1)', [work]), null);
  open = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('open')");
  assert.equal(open.length, 0);
  const done = await rpc(db, PENGUIN, "public.story_shelf_mod_reports('resolved')");
  assert.deepEqual(done.map(r => r.resolved.how).sort(), ['deleted', 'warned']);
  assert.ok(done.every(r => r.title === 'Harbour'));
});

test('a muted player cannot post or comment until the mute ends; mods cannot be muted by mods', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await rpc(db, PENGUIN, "public.story_shelf_mod_mute('Inkwell', 7, 'Spam')");
  const status = await rpc(db, AUTHOR, 'public.story_shelf_mod_status()');
  assert.equal(status.mute.reason, 'Spam');
  assert.ok(status.mute.until > Date.now() + 6 * 86400000);
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'Another' })]), /muted you.*Spam/);
  await assert.rejects(rpc(db, AUTHOR, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify({ work, id: chapter, body: 'Changed' })]), /muted/);
  await assert.rejects(rpc(db, 'service', 'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, AUTHOR, 'hi']), /muted/);
  // Others can still read and leave kudos (which updates the muted author's work row).
  await rpc(db, READER, 'public.story_shelf_kudos($1)', [work]);
  assert.equal((await rpc(db, PENGUIN, 'public.story_shelf_mod_mutes()'))[0].handle, 'Inkwell');
  await rpc(db, PENGUIN, "public.story_shelf_mod_unmute('Inkwell')");
  await rpc(db, AUTHOR, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ title: 'Another' })]);

  await rpc(db, PENGUIN, "public.story_shelf_mod_add('Helper')");
  await assert.rejects(rpc(db, PENGUIN, "public.story_shelf_mod_mute('Helper', null, 'x')"), /Only a site admin/);
  await rpc(db, PENGUIN, "public.story_shelf_mod_mute(null, null, 'For good', null, $1)", [(await rpc(db, 'service',
    'public.story_shelf_comment_store($1, $2, null, null, $3, $4)', [work, chapter, READER, 'hey'])).id]);
  assert.equal((await rpc(db, READER, 'public.story_shelf_mod_status()')).mute.until, null);
});
