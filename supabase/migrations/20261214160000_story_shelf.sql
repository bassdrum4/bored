-- Story Shelf: a public library of stories and books, with moderated notes.
--
-- Stories and their parts are the author's own work and are NOT sent to any
-- moderation service. Notes are: the chat server moderates each note with
-- OpenAI's omni-moderation-latest and only then calls story_shelf_note_store
-- with the server key, so this file never lets a browser write a note directly.
--
-- Everything is read and written through security-definer functions. No table
-- is reachable from the publishable key, and no function returns an email or an
-- account id: authors appear as their handle, exactly like the shared board.
begin;

create table public.story_shelf_stories (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references auth.users(id) on delete cascade,
  title text not null,
  summary text not null default '',
  status text not null default 'ongoing',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_shelf_stories_title check (char_length(title) between 1 and 120),
  constraint story_shelf_stories_summary check (char_length(summary) <= 400),
  constraint story_shelf_stories_status check (status in ('ongoing', 'finished'))
);
create index story_shelf_stories_recent on public.story_shelf_stories(created_at desc);
create index story_shelf_stories_author on public.story_shelf_stories(author);

-- One row per part. A book of 600 pages is a handful of parts; the reader loads
-- one part at a time, so a long work never has to be painted in one go.
create table public.story_shelf_parts (
  id uuid primary key default gen_random_uuid(),
  story uuid not null references public.story_shelf_stories(id) on delete cascade,
  position integer not null,
  title text not null,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_shelf_parts_position check (position between 1 and 999),
  constraint story_shelf_parts_title check (char_length(title) between 1 and 120),
  constraint story_shelf_parts_body check (char_length(body) between 1 and 250000),
  unique (story, position)
);
create index story_shelf_parts_story on public.story_shelf_parts(story, position);

-- One note per reader per story. Editing it updates the same row, so a story
-- cannot collect a pile of notes from one account.
create table public.story_shelf_notes (
  id uuid primary key default gen_random_uuid(),
  story uuid not null references public.story_shelf_stories(id) on delete cascade,
  author uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_shelf_notes_body check (char_length(body) between 1 and 2000),
  unique (story, author)
);
create index story_shelf_notes_story on public.story_shelf_notes(story, updated_at desc);

-- A report names one target: a story or a single note. The snapshot is the text
-- as it stood when the report was filed, so a later edit cannot hide what was
-- reported.
create table public.story_shelf_reports (
  id uuid primary key default gen_random_uuid(),
  reporter uuid not null references auth.users(id) on delete cascade,
  story uuid references public.story_shelf_stories(id) on delete cascade,
  note uuid references public.story_shelf_notes(id) on delete cascade,
  reason text not null,
  snapshot text not null default '',
  created_at timestamptz not null default now(),
  constraint story_shelf_reports_reason check (char_length(reason) between 1 and 200),
  constraint story_shelf_reports_target check ((story is null) <> (note is null))
);
create index story_shelf_reports_recent on public.story_shelf_reports(created_at desc);
create unique index story_shelf_reports_story_once on public.story_shelf_reports(reporter, story) where note is null;
create unique index story_shelf_reports_note_once on public.story_shelf_reports(reporter, note) where note is not null;

alter table public.story_shelf_stories enable row level security;
alter table public.story_shelf_parts enable row level security;
alter table public.story_shelf_notes enable row level security;
alter table public.story_shelf_reports enable row level security;
revoke all on public.story_shelf_stories, public.story_shelf_parts, public.story_shelf_notes, public.story_shelf_reports
  from public, anon, authenticated;

/* ── reading ──────────────────────────────────────────────────────────────── */

-- The shelf. Only a summary and counts travel here, never a part's text, so the
-- list stays small however long the works in it are.
create function public.story_shelf_list(p_limit integer default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'id', x.id, 'title', x.title, 'summary', x.summary, 'status', x.status,
   'handle', x.handle, 'at', extract(epoch from x.created_at) * 1000,
   'updated', extract(epoch from x.updated_at) * 1000,
   'words', x.words, 'parts', x.parts, 'notes', x.notes,
   'mine', x.author = (select auth.uid()))
   order by x.created_at desc), '[]'::jsonb)
 from (
   select s.id, s.author, s.title, s.summary, s.status, s.created_at, s.updated_at,
     coalesce(nullif(trim(p.handle), ''), 'Bored player') handle,
     coalesce(t.word_count, 0) words, coalesce(t.part_count, 0) parts,
     (select count(*) from public.story_shelf_notes n where n.story = s.id) notes
   from public.story_shelf_stories s
   left join public.profiles p on p.id = s.author
   left join lateral (
     select count(*) part_count, coalesce(sum(regexp_count(pt.body, '\S+')), 0) word_count
     from public.story_shelf_parts pt where pt.story = s.id
   ) t on true
   order by s.created_at desc
   limit greatest(1, least(coalesce(p_limit, 200), 500))
 ) x;
$$;

-- One story: its details, the table of parts (titles and word counts only) and
-- its notes. Part text is fetched separately, one part at a time.
create function public.story_shelf_get(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
   'story', jsonb_build_object(
     'id', s.id, 'title', s.title, 'summary', s.summary, 'status', s.status,
     'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
     'at', extract(epoch from s.created_at) * 1000,
     'updated', extract(epoch from s.updated_at) * 1000,
     'words', coalesce(t.word_count, 0),
     'mine', s.author = (select auth.uid())),
   'parts', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', pt.id, 'position', pt.position, 'title', pt.title,
       'words', regexp_count(pt.body, '\S+')) order by pt.position)
     from public.story_shelf_parts pt where pt.story = s.id), '[]'::jsonb),
   'notes', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', n.id, 'handle', coalesce(nullif(trim(np.handle), ''), 'Bored player'),
       'body', n.body, 'at', extract(epoch from n.updated_at) * 1000,
       'mine', n.author = (select auth.uid())) order by n.updated_at desc)
     from public.story_shelf_notes n
     left join public.profiles np on np.id = n.author
     where n.story = s.id), '[]'::jsonb)
 )
 from public.story_shelf_stories s
 left join public.profiles p on p.id = s.author
 left join lateral (
   select coalesce(sum(regexp_count(pt.body, '\S+')), 0) word_count
   from public.story_shelf_parts pt where pt.story = s.id
 ) t on true
 where s.id = p_id;
$$;

create function public.story_shelf_part(p_part uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', pt.id, 'title', pt.title, 'position', pt.position,
   'body', pt.body, 'words', regexp_count(pt.body, '\S+'))
 from public.story_shelf_parts pt where pt.id = p_part;
$$;

/* ── writing stories (never moderated, by request) ────────────────────────── */

create function public.story_shelf_story_post(p_title text, p_summary text, p_status text, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); n integer; today integer; s_id uuid;
begin
  if u is null or not exists(select 1 from auth.users where id = u and not is_anonymous) then
    raise exception 'Sign in to your Bored account first.' using errcode = '42501';
  end if;
  if coalesce(p_status, 'ongoing') not in ('ongoing', 'finished') then
    raise exception 'Pick a status.' using errcode = '22023';
  end if;
  if p_id is not null then
    update public.story_shelf_stories set
      title = btrim(p_title), summary = btrim(coalesce(p_summary, '')),
      status = coalesce(p_status, 'ongoing'), updated_at = now()
    where id = p_id and author = u
    returning id into s_id;
    if not found then raise exception 'That story is not yours.' using errcode = '42501'; end if;
    return jsonb_build_object('ok', true, 'id', s_id, 'updated', true);
  end if;
  select count(*) into n from public.story_shelf_stories where author = u;
  if n >= 30 then raise exception 'You have started 30 stories. That is the limit.' using errcode = '53400'; end if;
  select count(*) into today from public.story_shelf_stories
    where author = u and created_at > now() - interval '1 day';
  if today >= 5 then raise exception 'Five new stories a day is the limit. Try again tomorrow.' using errcode = '53400'; end if;
  insert into public.story_shelf_stories(author, title, summary, status)
    values (u, btrim(p_title), btrim(coalesce(p_summary, '')), coalesce(p_status, 'ongoing'))
    returning id into s_id;
  return jsonb_build_object('ok', true, 'id', s_id, 'updated', false);
end $$;

create function public.story_shelf_part_post(p_story uuid, p_title text, p_body text, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); parts integer; total bigint; next_position integer; pt_id uuid; pt_position integer;
begin
  if u is null or not exists(select 1 from auth.users where id = u and not is_anonymous) then
    raise exception 'Sign in to your Bored account first.' using errcode = '42501';
  end if;
  if not exists(select 1 from public.story_shelf_stories where id = p_story and author = u) then
    raise exception 'That story is not yours.' using errcode = '42501';
  end if;
  if p_id is not null then
    update public.story_shelf_parts set title = btrim(p_title), body = p_body, updated_at = now()
    where id = p_id and story = p_story
    returning position into pt_position;
    if not found then raise exception 'That part is not yours.' using errcode = '42501'; end if;
    update public.story_shelf_stories set updated_at = now() where id = p_story;
    return jsonb_build_object('ok', true, 'id', p_id, 'position', pt_position);
  end if;
  select count(*), coalesce(sum(char_length(body)), 0) into parts, total
    from public.story_shelf_parts where story = p_story;
  if parts >= 200 then raise exception 'That story already has 200 parts.' using errcode = '53400'; end if;
  if total + char_length(p_body) > 2500000 then
    raise exception 'That story is at its size limit. Start a new one for the rest.' using errcode = '53400';
  end if;
  select coalesce(max(position), 0) + 1 into next_position
    from public.story_shelf_parts where story = p_story;
  insert into public.story_shelf_parts(story, position, title, body)
    values (p_story, next_position, btrim(p_title), p_body)
    returning id into pt_id;
  update public.story_shelf_stories set updated_at = now() where id = p_story;
  return jsonb_build_object('ok', true, 'id', pt_id, 'position', next_position);
end $$;

create function public.story_shelf_story_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); removed integer;
begin
  delete from public.story_shelf_stories where id = p_id and author = u;
  get diagnostics removed = row_count;
  if removed = 0 then raise exception 'That story is not yours.' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.story_shelf_part_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); story_id uuid; removed integer;
begin
  select s.id into story_id from public.story_shelf_parts pt
    join public.story_shelf_stories s on s.id = pt.story
    where pt.id = p_id and s.author = u;
  if story_id is null then raise exception 'That part is not yours.' using errcode = '42501'; end if;
  delete from public.story_shelf_parts where id = p_id;
  update public.story_shelf_stories set updated_at = now() where id = story_id;
  return jsonb_build_object('ok', true);
end $$;

/* ── notes (moderated before they reach the database) ─────────────────────── */

-- Called only by the chat server, with the server key, after the note passed
-- OpenAI moderation. A browser cannot reach it: no grant for anon or
-- authenticated. One note per reader per story: a second note updates the first.
create function public.story_shelf_note_store(p_story uuid, p_author uuid, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare n public.story_shelf_notes; today integer;
begin
  if not exists(select 1 from auth.users where id = p_author and not is_anonymous) then
    raise exception 'Sign in to leave a note.' using errcode = '42501';
  end if;
  if not exists(select 1 from public.story_shelf_stories where id = p_story) then
    raise exception 'That story is not here.' using errcode = '22023';
  end if;
  if p_body is null or char_length(btrim(p_body)) = 0 then
    raise exception 'Write a note first.' using errcode = '22023';
  end if;
  select count(*) into today from public.story_shelf_notes
    where author = p_author and updated_at > now() - interval '1 day';
  if today >= 40 and not exists(select 1 from public.story_shelf_notes where story = p_story and author = p_author) then
    raise exception 'Forty notes a day is the limit. Try again tomorrow.' using errcode = '53400';
  end if;
  insert into public.story_shelf_notes(story, author, body) values (p_story, p_author, btrim(p_body))
    on conflict (story, author) do update set body = excluded.body, updated_at = now()
    returning * into n;
  return jsonb_build_object('ok', true, 'id', n.id, 'at', extract(epoch from n.updated_at) * 1000);
end $$;

create function public.story_shelf_note_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); removed integer;
begin
  delete from public.story_shelf_notes where id = p_id and author = u;
  get diagnostics removed = row_count;
  if removed = 0 then raise exception 'That note is not yours.' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true);
end $$;

/* ── reports ──────────────────────────────────────────────────────────────── */

create function public.story_shelf_report(p_story uuid default null, p_note uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); snap text := ''; today integer;
begin
  if u is null or not exists(select 1 from auth.users where id = u and not is_anonymous) then
    raise exception 'Sign in to report a story.' using errcode = '42501';
  end if;
  if (p_story is null) = (p_note is null) then
    raise exception 'Nothing to report.' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then
    raise exception 'Pick a reason.' using errcode = '22023';
  end if;
  select count(*) into today from public.story_shelf_reports
    where reporter = u and created_at > now() - interval '1 day';
  if today >= 20 then raise exception 'That is enough reports for today.' using errcode = '53400'; end if;
  if p_note is not null then
    select left(coalesce(n.body, ''), 2000) into snap from public.story_shelf_notes n where n.id = p_note;
    if not found then raise exception 'That note is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and note = p_note) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  else
    select left(s.title || coalesce(' — ' || nullif(s.summary, ''), '') ||
      coalesce(E'\n\n' || (select left(pt.body, 1500) from public.story_shelf_parts pt
        where pt.story = s.id order by pt.position limit 1), ''), 2000)
      into snap from public.story_shelf_stories s where s.id = p_story;
    if not found then raise exception 'That story is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and story = p_story) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  end if;
  insert into public.story_shelf_reports(reporter, story, note, reason, snapshot)
    values (u, p_story, p_note, left(btrim(p_reason), 200), snap);
  return jsonb_build_object('ok', true);
end $$;

/* ── moderation desk (analytics administrators) ───────────────────────────── */

create function public.story_shelf_reports_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce((public.my_analytics_access()->>'admin')::boolean, false) is not true then
    raise exception 'Not an administrator.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'reason', r.reason, 'at', extract(epoch from r.created_at) * 1000,
      'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
      'story', r.story, 'note', r.note, 'snapshot', r.snapshot) order by r.created_at desc)
    from public.story_shelf_reports r
    left join public.profiles p on p.id = r.reporter), '[]'::jsonb);
end $$;

create function public.story_shelf_admin_remove(p_story uuid default null, p_note uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if coalesce((public.my_analytics_access()->>'admin')::boolean, false) is not true then
    raise exception 'Not an administrator.' using errcode = '42501';
  end if;
  if p_note is not null then delete from public.story_shelf_notes where id = p_note;
  elsif p_story is not null then delete from public.story_shelf_stories where id = p_story;
  else raise exception 'Nothing to remove.' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.story_shelf_list(integer) from public, anon;
revoke all on function public.story_shelf_get(uuid) from public, anon;
revoke all on function public.story_shelf_part(uuid) from public, anon;
grant execute on function public.story_shelf_list(integer) to anon, authenticated;
grant execute on function public.story_shelf_get(uuid) to anon, authenticated;
grant execute on function public.story_shelf_part(uuid) to anon, authenticated;

revoke all on function public.story_shelf_story_post(text, text, text, uuid) from public, anon;
revoke all on function public.story_shelf_part_post(uuid, text, text, uuid) from public, anon;
revoke all on function public.story_shelf_story_delete(uuid) from public, anon;
revoke all on function public.story_shelf_part_delete(uuid) from public, anon;
revoke all on function public.story_shelf_note_delete(uuid) from public, anon;
revoke all on function public.story_shelf_report(uuid, uuid, text) from public, anon;
revoke all on function public.story_shelf_reports_list() from public, anon;
revoke all on function public.story_shelf_admin_remove(uuid, uuid) from public, anon;
grant execute on function public.story_shelf_story_post(text, text, text, uuid) to authenticated;
grant execute on function public.story_shelf_part_post(uuid, text, text, uuid) to authenticated;
grant execute on function public.story_shelf_story_delete(uuid) to authenticated;
grant execute on function public.story_shelf_part_delete(uuid) to authenticated;
grant execute on function public.story_shelf_note_delete(uuid) to authenticated;
grant execute on function public.story_shelf_report(uuid, uuid, text) to authenticated;
grant execute on function public.story_shelf_reports_list() to authenticated;
grant execute on function public.story_shelf_admin_remove(uuid, uuid) to authenticated;

-- Notes are written by the chat server only.
revoke all on function public.story_shelf_note_store(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.story_shelf_note_store(uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
commit;
