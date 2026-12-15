-- Story Shelf moderators, minimum version (PR 1).
--
-- Run this after the Story Shelf migrations 20261215002000_story_shelf_works.sql
-- and 20261215030000_story_shelf_school.sql.
--
--   • story_shelf_mods lists the shelf moderators. Site admins (analytics_admins,
--     the same check the admin preview uses) are moderators without a row.
--     PenguinV360 is seeded as the first mod (protected, for the later mods UI).
--   • Mods work the reports queue (dismiss / hide item / delete item) and can hide,
--     unhide or delete any work, chapter or comment. Hidden things are still shown
--     to their author and to mods, with a banner, and to nobody else.
--   • Every power is a security-definer function that checks the caller first.
--     The tables stay behind RLS with no grants. Mods get no way to edit anyone
--     else's text: the text-writing functions still check the author.
--
-- Mutes, warnings, forced ratings, comment locks and the mod log come later in
-- story_shelf_mods_full.sql (PR 2).

/* ── tables ───────────────────────────────────────────────────────────────── */

create table if not exists public.story_shelf_mods (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_by uuid references auth.users(id) on delete set null,
  protected boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.story_shelf_mods enable row level security;
revoke all on public.story_shelf_mods from public, anon, authenticated;

alter table public.story_shelf_stories
  add column hidden_at timestamptz,
  add column hidden_by uuid references auth.users(id) on delete set null,
  add column hidden_reason text not null default '';
alter table public.story_shelf_parts
  add column hidden_at timestamptz,
  add column hidden_by uuid references auth.users(id) on delete set null,
  add column hidden_reason text not null default '';
alter table public.story_shelf_comments
  add column hidden_at timestamptz,
  add column hidden_by uuid references auth.users(id) on delete set null,
  add column hidden_reason text not null default '';
create index story_shelf_works_hidden on public.story_shelf_stories(hidden_at) where hidden_at is not null;

-- Reports outlive what they point at: deleting a work or comment now leaves the
-- report (resolved) instead of erasing it.
alter table public.story_shelf_reports
  add column kind text not null default 'work',
  add column title text not null default '',
  add column resolved_at timestamptz,
  add column resolved_by uuid references auth.users(id) on delete set null,
  add column resolution text not null default '';
update public.story_shelf_reports set kind = case when comment is not null or note is not null then 'comment' else 'work' end;
update public.story_shelf_reports r set title = s.title from public.story_shelf_stories s
  where s.id = coalesce(r.story, (select c.work from public.story_shelf_comments c where c.id = coalesce(r.comment, r.note)));
alter table public.story_shelf_reports drop constraint story_shelf_reports_story_fkey;
alter table public.story_shelf_reports drop constraint story_shelf_reports_comment_fkey;
alter table public.story_shelf_reports
  add constraint story_shelf_reports_story_fkey foreign key (story) references public.story_shelf_stories(id) on delete set null,
  add constraint story_shelf_reports_comment_fkey foreign key (comment) references public.story_shelf_comments(id) on delete set null;
alter table public.story_shelf_reports drop constraint story_shelf_reports_target;
alter table public.story_shelf_reports add constraint story_shelf_reports_target
  check ((story is not null)::int + (note is not null)::int + (comment is not null)::int <= 1);
alter table public.story_shelf_reports add constraint story_shelf_reports_kind check (kind in ('work', 'comment'));
create index story_shelf_reports_open on public.story_shelf_reports(created_at desc) where resolved_at is null;

/* ── helpers (not callable by clients) ────────────────────────────────────── */

create function public.story_shelf_is_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and exists(select 1 from public.analytics_admins a where a.user_id = p_user);
$$;
create function public.story_shelf_is_mod(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and (exists(select 1 from public.story_shelf_mods m where m.user_id = p_user)
    or public.story_shelf_is_admin(p_user));
$$;
create function public.story_shelf_mod_account() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if not public.story_shelf_is_mod(u) then raise exception 'Only shelf moderators can do that.' using errcode = '42501'; end if;
  return u;
end $$;
create function public.story_shelf_handle(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(trim(p.handle), '') from public.profiles p where p.id = p_user), 'Bored player');
$$;
create function public.story_shelf_target(p_kind text, p_id uuid, out work uuid, out author uuid, out label text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_kind = 'work' then
    select s.id, s.author, '"' || s.title || '"' into work, author, label from public.story_shelf_stories s where s.id = p_id;
  elsif p_kind = 'chapter' then
    select s.id, s.author, 'chapter ' || pt.position || ' of "' || s.title || '"' into work, author, label
      from public.story_shelf_parts pt join public.story_shelf_stories s on s.id = pt.story where pt.id = p_id;
  elsif p_kind = 'comment' then
    select s.id, c.author, 'a comment by ' || public.story_shelf_handle(c.author) || ' on "' || s.title || '"' into work, author, label
      from public.story_shelf_comments c join public.story_shelf_stories s on s.id = c.work where c.id = p_id;
  else raise exception 'That is not something mods can act on.' using errcode = '22023';
  end if;
  if work is null then raise exception 'That is not here any more.' using errcode = '22023'; end if;
end $$;

/* ── guard: nobody but a mod or the author comments on hidden things ──────── */

-- Comments are written by the story-notes Edge Function with the service key,
-- so the commenter is the row's author, not auth.uid().
create function public.story_shelf_guard_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories;
begin
  if public.story_shelf_is_mod(new.author) then return new; end if;
  select * into s from public.story_shelf_stories where id = new.work;
  if s.hidden_at is not null and s.author <> new.author then
    raise exception 'That work is not here.' using errcode = '22023';
  end if;
  if new.chapter is not null and s.author <> new.author
      and exists(select 1 from public.story_shelf_parts pt where pt.id = new.chapter and pt.hidden_at is not null) then
    raise exception 'That chapter is not here.' using errcode = '22023';
  end if;
  if new.parent is not null and exists(select 1 from public.story_shelf_comments c where c.id = new.parent and c.hidden_at is not null) then
    raise exception 'That comment is not here to reply to.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger story_shelf_guard_comment before insert on public.story_shelf_comments
  for each row execute function public.story_shelf_guard_comment();

/* ── reading: hidden things reach only their author and mods ──────────────── */

create or replace function public.story_shelf_blurb(p_id uuid, p_viewer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
   'id', s.id, 'title', s.title, 'summary', s.summary,
   'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
   'rating', s.rating, 'warnings', to_jsonb(s.warnings), 'categories', to_jsonb(s.categories),
   'language', s.language, 'complete', s.complete, 'expected', s.expected_chapters,
   'chapters', s.chapter_count, 'words', s.words, 'kudos', s.kudos, 'bookmarks', s.bookmarks,
   'hits', s.hits, 'comments', s.comments, 'published', s.published,
   'posted', extract(epoch from coalesce(s.posted_at, s.created_at)) * 1000,
   'updated', extract(epoch from s.updated_at) * 1000,
   'mine', coalesce(s.author = p_viewer, false),
   'hidden', s.hidden_at is not null,
   'tags', coalesce((
     select jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type, 'name', t.name, 'uses', t.uses) order by wt.ord, t.id)
     from public.story_shelf_work_tags wt join public.story_shelf_tags t on t.id = wt.tag
     where wt.work = s.id), '[]'::jsonb),
   'series', (select jsonb_build_object('id', se.id, 'title', se.title, 'position', s.series_position)
     from public.story_shelf_series se where se.id = s.series),
   'progress', (select jsonb_build_object('chapter', pr.chapter, 'pct', pr.pct,
       'at', extract(epoch from pr.updated_at) * 1000)
     from public.story_shelf_progress pr where pr.account = p_viewer and pr.work = s.id),
   'bookmark', (select jsonb_build_object('note', b.note, 'tags', to_jsonb(b.tags))
     from public.story_shelf_bookmarks b where b.account = p_viewer and b.work = s.id))
 from public.story_shelf_stories s
 left join public.profiles p on p.id = s.author
 where s.id = p_id;
$$;

create or replace function public.story_shelf_works(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := (select auth.uid());
  tab text := coalesce(p->>'tab', 'all');
  q text := left(btrim(coalesce(p->>'q', '')), 200);
  tsq tsquery;
  ids uuid[]; inc bigint[]; exc bigint[]; ratings text[]; warns text[]; nots text[]; cats text[];
  lang text := nullif(btrim(coalesce(p->>'language', '')), '');
  wmin integer := nullif(p->>'words_min', '')::integer;
  wmax integer := nullif(p->>'words_max', '')::integer;
  page integer := greatest(1, least(coalesce(nullif(p->>'page', '')::integer, 1), 1000));
  per integer := 20;
  conds text[] := array['(s.published or s.author = $1)', '(s.hidden_at is null or s.author = $1 or public.story_shelf_is_mod($1))'];
  order_sql text;
  rows jsonb; total bigint;
begin
  select array(select x::uuid from jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]' end) x limit 200) into ids;
  select array(select distinct x::bigint from jsonb_array_elements_text(case when jsonb_typeof(p->'include') = 'array' then p->'include' else '[]' end) x limit 20) into inc;
  select array(select distinct x::bigint from jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]' end) x limit 20) into exc;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'ratings') = 'array' then p->'ratings' else '[]' end) x limit 10) into ratings;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings') = 'array' then p->'warnings' else '[]' end) x limit 10) into warns;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings_not') = 'array' then p->'warnings_not' else '[]' end) x limit 10) into nots;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'categories') = 'array' then p->'categories' else '[]' end) x limit 10) into cats;
  select to_tsquery('simple', string_agg(w || ':*', ' & ')) into tsq
    from (select w from regexp_split_to_table(lower(q), '[^[:alnum:]]+') w where w <> '' limit 8) x;

  if tab = 'mine' then conds := conds || text 's.author = $1';
  elsif tab = 'drafts' then conds := conds || array['s.author = $1', 'not s.published'];
  elsif tab = 'bookmarks' then conds := conds || text 'exists(select 1 from public.story_shelf_bookmarks b where b.account = $1 and b.work = s.id)';
  elsif tab = 'subscriptions' then conds := conds || text 'exists(select 1 from public.story_shelf_subscriptions b where b.account = $1 and b.work = s.id)';
  elsif tab = 'history' then conds := conds || text 's.id = any($2)';
  else conds := conds || text 's.published';
  end if;
  if tab in ('mine', 'drafts', 'bookmarks', 'subscriptions') and u is null then
    return jsonb_build_object('total', 0, 'page', page, 'per', per, 'works', '[]'::jsonb);
  end if;
  if tsq is not null then conds := conds || text 's.search @@ $3'; end if;
  if cardinality(inc) > 0 then conds := conds || text 's.id in (select wt.work from public.story_shelf_work_tags wt where wt.tag = any($4) group by wt.work having count(*) = cardinality($4))'; end if;
  if cardinality(exc) > 0 then conds := conds || text 'not exists(select 1 from public.story_shelf_work_tags wt where wt.work = s.id and wt.tag = any($5))'; end if;
  if cardinality(ratings) > 0 then conds := conds || text 's.rating = any($6)'; end if;
  if cardinality(warns) > 0 then conds := conds || text 's.warnings && $7'; end if;
  if cardinality(nots) > 0 then conds := conds || text 'not (s.warnings && $14)'; end if;
  if cardinality(cats) > 0 then conds := conds || text 's.categories && $8'; end if;
  if lang is not null then conds := conds || text 'lower(s.language) = lower($9)'; end if;
  if wmin is not null then conds := conds || text 's.words >= $10'; end if;
  if wmax is not null then conds := conds || text 's.words <= $11'; end if;
  if coalesce((p->>'complete')::boolean, false) then conds := conds || text 's.complete'; end if;

  order_sql := case p->>'sort'
    when 'posted' then 'coalesce(s.posted_at, s.created_at) desc, s.id'
    when 'kudos' then 's.kudos desc, s.updated_at desc, s.id'
    when 'hits' then 's.hits desc, s.updated_at desc, s.id'
    when 'words' then 's.words desc, s.updated_at desc, s.id'
    when 'bookmarks' then 's.bookmarks desc, s.updated_at desc, s.id'
    else 's.updated_at desc, s.id' end;

  execute format($q$
    select coalesce(jsonb_agg(public.story_shelf_blurb(x.id, $1) order by x.rn), '[]'::jsonb), max(x.total)
    from (
      select s.id, count(*) over () total, row_number() over (order by %1$s) rn
      from public.story_shelf_stories s
      where %2$s
      order by %1$s
      limit $12 offset $13
    ) x $q$, order_sql, array_to_string(conds, ' and '))
    into rows, total
    using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax, per, (page - 1) * per, nots;

  -- A page past the end still says how many works matched.
  if total is null and page > 1 then
    execute format('select count(*) from public.story_shelf_stories s where %s', array_to_string(conds, ' and '))
      into total using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax, per, 0, nots;
  end if;
  return jsonb_build_object('total', coalesce(total, 0), 'page', page, 'per', per, 'works', rows);
end $$;

create or replace function public.story_shelf_work(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories; mine boolean; moderator boolean := public.story_shelf_is_mod((select auth.uid()));
begin
  select * into s from public.story_shelf_stories where id = p_id;
  if not found then return null; end if;
  mine := coalesce(s.author = u, false);
  if not s.published and not mine then return null; end if;
  if s.hidden_at is not null and not mine and not moderator then return null; end if;
  return public.story_shelf_blurb(p_id, u) || jsonb_build_object(
    'notes_start', s.notes_start, 'notes_end', s.notes_end,
    'series_position', s.series_position,
    'moderator', moderator,
    'hidden_reason', case when s.hidden_at is not null and (mine or moderator) then s.hidden_reason end,
    'toc', coalesce((
      select jsonb_agg(jsonb_build_object('id', pt.id, 'position', pt.position, 'title', pt.title,
        'words', pt.words, 'published', pt.published, 'hidden', pt.hidden_at is not null,
        'posted', extract(epoch from pt.created_at) * 1000) order by pt.position)
      from public.story_shelf_parts pt where pt.story = s.id and (pt.published or mine) and (pt.hidden_at is null or mine or moderator)), '[]'::jsonb),
    'kudos_by', coalesce((
      select jsonb_agg(h order by at desc) from (
        select coalesce(nullif(trim(pp.handle), ''), 'Bored player') h, k.created_at at
        from public.story_shelf_kudos k left join public.profiles pp on pp.id = k.account
        where k.work = s.id order by k.created_at desc limit 60) kk), '[]'::jsonb),
    'kudosed', u is not null and exists(select 1 from public.story_shelf_kudos k where k.work = s.id and k.account = u),
    'subscribed', u is not null and exists(select 1 from public.story_shelf_subscriptions b where b.work = s.id and b.account = u),
    'series_works', case when s.series is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'position', o.series_position)
        order by o.series_position nulls last, o.created_at)
      from public.story_shelf_stories o where o.series = s.series and (o.published or o.author = u) and (o.hidden_at is null or o.author = u or moderator)), '[]'::jsonb) end
  );
end $$;

create or replace function public.story_shelf_chapter(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', pt.id, 'work', pt.story, 'position', pt.position, 'title', pt.title,
   'summary', pt.summary, 'notes_start', pt.notes_start, 'notes_end', pt.notes_end,
   'words', pt.words, 'published', pt.published, 'hidden', pt.hidden_at is not null,
   'hidden_reason', case when pt.hidden_at is not null then pt.hidden_reason end,
   'body', pt.body || coalesce((select string_agg(c.body, '' order by c.seq)
     from public.story_shelf_chunks c where c.chapter = pt.id), ''))
 from public.story_shelf_parts pt
 join public.story_shelf_stories s on s.id = pt.story
 where pt.id = p_id
   and ((pt.published and s.published) or s.author = (select auth.uid()))
   and ((pt.hidden_at is null and s.hidden_at is null) or s.author = (select auth.uid())
     or public.story_shelf_is_mod((select auth.uid())));
$$;

create or replace function public.story_shelf_comments(p_work uuid, p_chapter uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
 with viewer as (select (select auth.uid()) u, public.story_shelf_is_mod((select auth.uid())) m),
 the_work as (select s.* from public.story_shelf_stories s, viewer v
   where s.id = p_work and (s.published or s.author = v.u) and (s.hidden_at is null or s.author = v.u or v.m)),
 shaped as (
   select c.id, c.parent, c.created_at, jsonb_build_object(
     'id', c.id, 'chapter', c.chapter, 'position', pt.position,
     'handle', coalesce(nullif(trim(pp.handle), ''), 'Bored player'),
     'body', c.body, 'at', extract(epoch from c.created_at) * 1000,
     'edited', c.updated_at > c.created_at + interval '1 minute',
     'creator', c.author = w.author,
     'mine', coalesce(c.author = v.u, false),
     'can_delete', coalesce(c.author = v.u or w.author = v.u, false),
     'hidden', c.hidden_at is not null, 'can_mod', v.m) j
   from public.story_shelf_comments c
   join the_work w on w.id = c.work
   cross join viewer v
   left join public.story_shelf_parts pt on pt.id = c.chapter
   left join public.profiles pp on pp.id = c.author
   where (c.chapter is null or pt.published or w.author = v.u)
    and (c.chapter is null or pt.hidden_at is null or w.author = v.u or v.m)
    and (c.hidden_at is null or c.author = v.u or w.author = v.u or v.m)
    and (p_chapter is null or c.chapter = p_chapter)
 )
 select coalesce(jsonb_agg(t.j || jsonb_build_object('replies', coalesce((
     select jsonb_agg(r.j order by r.created_at) from shaped r where r.parent = t.id), '[]'::jsonb))
   order by t.created_at), '[]'::jsonb)
 from (select * from shaped where parent is null order by created_at limit 1000) t;
$$;

/* ── reports remember their kind and title ────────────────────────────────── */

create or replace function public.story_shelf_flag(p_work uuid default null, p_comment uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); snap text := ''; v_title text := ''; today integer;
begin
  if (p_work is null) = (p_comment is null) then raise exception 'Nothing to report.' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then raise exception 'Pick a reason.' using errcode = '22023'; end if;
  select count(*) into today from public.story_shelf_reports where reporter = u and created_at > now() - interval '1 day';
  if today >= 20 then raise exception 'That is enough reports for today.' using errcode = '53400'; end if;
  if p_comment is not null then
    select left(c.body, 2000), s.title into snap, v_title from public.story_shelf_comments c
      join public.story_shelf_stories s on s.id = c.work
      left join public.story_shelf_parts pt on pt.id = c.chapter
      where c.id = p_comment and s.published and (c.chapter is null or pt.published);
    if not found then raise exception 'That comment is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and comment = p_comment) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  else
    select left(s.title || coalesce(' — ' || nullif(s.summary, ''), '') ||
      coalesce(E'\n\n' || (select left(pt.body, 1500) from public.story_shelf_parts pt
        where pt.story = s.id and pt.published order by pt.position limit 1), ''), 2000), s.title
      into snap, v_title from public.story_shelf_stories s where s.id = p_work and s.published;
    if not found then raise exception 'That work is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and story = p_work) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  end if;
  insert into public.story_shelf_reports(reporter, story, comment, kind, title, reason, snapshot)
    values (u, p_work, p_comment, case when p_comment is not null then 'comment' else 'work' end,
      left(coalesce(v_title, ''), 200), left(btrim(p_reason), 200), snap);
  return jsonb_build_object('ok', true);
end $$;

/* ── mod functions ────────────────────────────────────────────────────────── */

create function public.story_shelf_mod_status() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('mod', public.story_shelf_is_mod((select auth.uid())), 'admin', public.story_shelf_is_admin((select auth.uid())));
$$;

-- Hide or unhide a work, chapter or comment.
create function public.story_shelf_mod_hide(p_kind text, p_id uuid, p_hide boolean default true, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_mod_account(); t record; why text := left(btrim(coalesce(p_reason, '')), 300);
begin
  select * into t from public.story_shelf_target(p_kind, p_id);
  if p_kind = 'work' then
    update public.story_shelf_stories set hidden_at = case when p_hide then now() end, hidden_by = case when p_hide then u end,
      hidden_reason = case when p_hide then why else '' end where id = p_id;
  elsif p_kind = 'chapter' then
    update public.story_shelf_parts set hidden_at = case when p_hide then now() end, hidden_by = case when p_hide then u end,
      hidden_reason = case when p_hide then why else '' end where id = p_id;
  else
    update public.story_shelf_comments set hidden_at = case when p_hide then now() end, hidden_by = case when p_hide then u end,
      hidden_reason = case when p_hide then why else '' end where id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.story_shelf_mod_delete(p_kind text, p_id uuid, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_mod_account(); t record; tags bigint[]; why text := left(btrim(coalesce(p_reason, '')), 300);
begin
  select * into t from public.story_shelf_target(p_kind, p_id);
  update public.story_shelf_reports set resolved_at = coalesce(resolved_at, now()), resolved_by = coalesce(resolved_by, u),
      resolution = case when resolution = '' then 'deleted' else resolution end
    where (p_kind = 'work' and (story = p_id or comment in (select id from public.story_shelf_comments where work = p_id)))
       or (p_kind = 'chapter' and comment in (select id from public.story_shelf_comments where chapter = p_id))
       or (p_kind = 'comment' and (comment = p_id or comment in (select id from public.story_shelf_comments where parent = p_id)));
  if p_kind = 'work' then
    select array(select tag from public.story_shelf_work_tags where work = p_id) into tags;
    delete from public.story_shelf_stories where id = p_id;
    perform public.story_shelf_recount_tags(tags);
  elsif p_kind = 'chapter' then
    delete from public.story_shelf_parts where id = p_id;
    set constraints public.story_shelf_parts_story_position_key deferred;
    update public.story_shelf_parts pt set position = o.n
      from (select id, row_number() over (order by position) n from public.story_shelf_parts where story = t.work) o
      where pt.id = o.id and pt.position <> o.n;
    set constraints public.story_shelf_parts_story_position_key immediate;
    perform public.story_shelf_recount(t.work);
    perform public.story_shelf_recount_comments(t.work);
  else
    delete from public.story_shelf_comments where id = p_id;
    perform public.story_shelf_recount_comments(t.work);
  end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.story_shelf_mod_reports(p_status text default 'open') returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.story_shelf_mod_account();
  return coalesce((
    select jsonb_agg(j order by at desc) from (
      select r.created_at at, jsonb_build_object(
        'id', r.id, 'kind', r.kind, 'reason', r.reason, 'at', extract(epoch from r.created_at) * 1000,
        'reporter', public.story_shelf_handle(r.reporter), 'title', r.title, 'snapshot', r.snapshot,
        'work', coalesce(r.story, c.work), 'chapter', c.chapter, 'comment', coalesce(r.comment, r.note),
        'position', cp.position,
        'author', case when coalesce(s.author, c.author) is null then null else public.story_shelf_handle(coalesce(c.author, s.author)) end,
        'gone', coalesce(r.story, c.id) is null,
        'hidden', coalesce(s.hidden_at, c.hidden_at) is not null,
        'resolved', case when r.resolved_at is null then null else jsonb_build_object(
          'at', extract(epoch from r.resolved_at) * 1000, 'by', public.story_shelf_handle(r.resolved_by), 'how', r.resolution) end) j
      from public.story_shelf_reports r
      left join public.story_shelf_comments c on c.id = coalesce(r.comment, r.note)
      left join public.story_shelf_parts cp on cp.id = c.chapter
      left join public.story_shelf_stories s on s.id = r.story
      where case when p_status = 'resolved' then r.resolved_at is not null else r.resolved_at is null end
      order by r.created_at desc limit 200) x), '[]'::jsonb);
end $$;

-- One button per report: dismiss it, or hide / delete what it points at.
-- Other open reports on the same thing close with it.
create function public.story_shelf_mod_resolve(p_report uuid, p_action text, p_note text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_mod_account(); r public.story_shelf_reports; kind text; target uuid; t record;
  why text := left(btrim(coalesce(p_note, '')), 300);
begin
  select * into r from public.story_shelf_reports where id = p_report;
  if not found then raise exception 'That report is not here.' using errcode = '22023'; end if;
  if p_action not in ('dismiss', 'hide', 'delete') then raise exception 'Pick what to do.' using errcode = '22023'; end if;
  kind := case when coalesce(r.comment, r.note) is not null then 'comment' else 'work' end;
  target := coalesce(r.comment, r.note, r.story);
  if p_action <> 'dismiss' and target is null then raise exception 'What this report points at is gone. Dismiss it instead.' using errcode = '22023'; end if;
  if p_action = 'hide' then
    perform public.story_shelf_mod_hide(kind, target, true, coalesce(nullif(why, ''), r.reason));
  elsif p_action = 'delete' then
    perform public.story_shelf_mod_delete(kind, target, coalesce(nullif(why, ''), r.reason));
  end if;
  update public.story_shelf_reports set resolved_at = now(), resolved_by = u,
      resolution = case p_action when 'dismiss' then 'dismissed' when 'hide' then 'hidden' else 'deleted' end
    where resolved_at is null and (id = p_report or (p_action in ('hide', 'delete') and target is not null
      and coalesce(comment, note, story) = target));
  return jsonb_build_object('ok', true);
end $$;

/* ── seed: PenguinV360 is the first mod ───────────────────────────────────── */

insert into public.story_shelf_mods(user_id, protected)
  select p.id, true from public.profiles p where lower(trim(p.handle)) = 'penguinv360'
  on conflict (user_id) do update set protected = true;
do $$ begin
  if not exists(select 1 from public.story_shelf_mods m join public.profiles p on p.id = m.user_id where lower(trim(p.handle)) = 'penguinv360') then
    raise notice 'No profile named PenguinV360 was found, so no first mod was added. Site admins are still mods.';
  end if;
end $$;

/* ── grants ───────────────────────────────────────────────────────────────── */

revoke all on function public.story_shelf_is_admin(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_is_mod(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_mod_account() from public, anon, authenticated;
revoke all on function public.story_shelf_handle(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_target(text, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_guard_comment() from public, anon, authenticated;
revoke all on function public.story_shelf_blurb(uuid, uuid) from public, anon, authenticated;
do $$
declare f text;
begin
  foreach f in array array['story_shelf_mod_status()', 'story_shelf_mod_hide(text, uuid, boolean, text)',
    'story_shelf_mod_delete(text, uuid, text)', 'story_shelf_mod_reports(text)', 'story_shelf_mod_resolve(uuid, text, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
-- The read functions and story_shelf_flag were replaced in place, so their grants carry over.

notify pgrst, 'reload schema';
