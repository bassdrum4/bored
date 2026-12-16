// Story Shelf co-authors (sql/story_shelf_coauthors.sql, run after sql/story_shelf_inbox.sql)
// on real PostgreSQL (PGlite): who may edit is checked in the database.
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
  await db.exec(read('sql/story_shelf_coauthors.sql'));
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


const chapterSave = (db, who, ch) => rpc(db, who, 'public.story_shelf_chapter_save($1::jsonb)', [JSON.stringify(ch)]);

test('invite by handle, accept in the inbox, then edit the work and its chapters', async () => {
  const db = await database();
  const { work, chapter } = await posted(db);
  await assert.rejects(rpc(db, READER, "public.story_shelf_coauthor_invite($1, 'Helper')", [work]), /Only the work's author/);
  await assert.rejects(chapterSave(db, READER, { work, id: chapter, title: 'One', body: 'Mine now' }), /not yours/);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'PaperMoth')", [work]);
  assert.equal((await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'paperMoth')", [work])).already, true);
  // Invited is not accepted yet.
  await assert.rejects(chapterSave(db, READER, { work, id: chapter, title: 'One', body: 'Too soon' }), /not yours/);
  const invite = (await inbox(db, READER)).items[0];
  assert.equal(invite.kind, 'invite');
  assert.equal(invite.actor, 'Inkwell');
  assert.equal(invite.open, true);
  assert.deepEqual((await rpc(db, AUTHOR, 'public.story_shelf_work($1)', [work])).invited, [{ handle: 'PaperMoth', status: 'invited' }]);
  assert.deepEqual((await rpc(db, READER, 'public.story_shelf_work($1)', [work])).invited, []);
  await rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [work]);
  assert.equal((await inbox(db, READER)).items[0].open, false);
  assert.equal((await inbox(db, AUTHOR)).items[0].detail, 'accepted');
  await assert.rejects(rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [work]), /not open/);

  // Now PaperMoth can edit the work, its chapters and post new ones.
  await chapterSave(db, READER, { work, id: chapter, title: 'One', body: 'Edited together.' });
  const two = (await chapterSave(db, READER, { work, title: 'Two', body: 'A second chapter.' })).id;
  await rpc(db, READER, 'public.story_shelf_chapters_order($1, $2::uuid[])', [work, [two, chapter]]);
  await rpc(db, READER, 'public.story_shelf_work_save($1::jsonb)', [JSON.stringify({ id: work, title: 'Harbour, Together', rating: 'Teen',
    series: 'Bay Stories', tags: { fandom: ['Original Work'] } })]);
  const w = await rpc(db, READER, 'public.story_shelf_work($1)', [work]);
  assert.equal(w.title, 'Harbour, Together');
  assert.equal(w.mine, true);
  assert.equal(w.owner, false);
  assert.deepEqual(w.coauthors, ['PaperMoth']);
  assert.equal(w.toc[0].title, 'Two');
  // The series stays the owner's.
  assert.equal((await rpc(db, READER, "public.story_shelf_author('Inkwell')")).series[0].title, 'Bay Stories');
  await rpc(db, READER, 'public.story_shelf_chapter_delete($1)', [two]);
  // Both author pages list it; the blurb names both.
  assert.deepEqual((await rpc(db, null, "public.story_shelf_author('PaperMoth')")).works.map(x => x.id), [work]);
  assert.deepEqual((await rpc(db, null, "public.story_shelf_author('Inkwell')")).works[0].coauthors, ['PaperMoth']);
  const mine = await rpc(db, READER, "public.story_shelf_works($1::jsonb)", [JSON.stringify({ tab: 'mine' })]);
  assert.deepEqual(mine.works.map(x => x.id), [work]);
});

test('only the owner deletes the work or removes co-authors; a co-author can leave; declines are clean', async () => {
  const db = await database();
  const { work } = await posted(db);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'PaperMoth')", [work]);
  await rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [work]);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'Helper')", [work]);
  await rpc(db, MOD, 'public.story_shelf_coauthor_answer($1, false)', [work]);
  assert.deepEqual((await rpc(db, AUTHOR, 'public.story_shelf_work($1)', [work])).invited, [{ handle: 'PaperMoth', status: 'accepted' }]);
  await assert.rejects(chapterSave(db, MOD, { work, title: 'Nope', body: 'x' }), /not yours/);
  await assert.rejects(rpc(db, READER, 'public.story_shelf_work_delete($1)', [work]), /not yours|not here/i);
  await assert.rejects(rpc(db, READER, "public.story_shelf_coauthor_remove($1, 'Inkwell')", [work]), /Only the work's author/);
  await assert.rejects(rpc(db, READER, "public.story_shelf_coauthor_invite($1, 'Helper')", [work]), /Only the work's author/);
  await rpc(db, READER, "public.story_shelf_coauthor_remove($1, 'PaperMoth')", [work]);
  await assert.rejects(chapterSave(db, READER, { work, title: 'Gone', body: 'x' }), /not yours/);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'PaperMoth')", [work]);
  await rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [work]);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_remove($1, 'PaperMoth')", [work]);
  assert.deepEqual((await rpc(db, AUTHOR, 'public.story_shelf_work($1)', [work])).coauthors, []);
  await rpc(db, AUTHOR, 'public.story_shelf_work_delete($1)', [work]);
});

test('a banned co-author cannot edit; drafts and hidden works open for co-authors only', async () => {
  const db = await database();
  const draft = (await save(db, AUTHOR, { title: 'Draft together', tags: { fandom: ['Original Work'] } })).id;
  const ch = (await chapterSave(db, AUTHOR, { work: draft, title: 'One', body: 'Draft words.', publish: false })).id;
  assert.equal(await rpc(db, READER, 'public.story_shelf_work($1)', [draft]), null);
  await rpc(db, AUTHOR, "public.story_shelf_coauthor_invite($1, 'PaperMoth')", [draft]);
  await rpc(db, READER, 'public.story_shelf_coauthor_answer($1, true)', [draft]);
  assert.equal((await rpc(db, READER, 'public.story_shelf_work($1)', [draft])).title, 'Draft together');
  assert.equal((await rpc(db, READER, 'public.story_shelf_chapter($1)', [ch])).body, 'Draft words.');
  assert.equal(await rpc(db, MOD, 'public.story_shelf_chapter($1)', [ch]), null);
  await rpc(db, PENGUIN, "public.story_shelf_mod_ban('PaperMoth')");
  await assert.rejects(chapterSave(db, READER, { work: draft, id: ch, title: 'One', body: 'Banned edit' }), /stopped you posting/);
});
