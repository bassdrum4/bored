-- Story Shelf work stats, for a work's author and co-authors.
--
-- Run this AFTER sql/story_shelf_blocks.sql (it needs story_shelf_can_edit from
-- sql/story_shelf_coauthors.sql). Running it twice is safe.
--
--   • Chapter opens. The page tells the server when a reader reaches a chapter
--     (as its current place, not when it is preloaded). Each browser counts once
--     a day as a hit, and once ever as a reader. Readers per chapter make the
--     drop-off bar: how many who opened chapter 1 went on to open each chapter.
--     Visitors are the same random browser id that work hits use; nothing ties
--     them to an account. Authors and co-authors are never counted.
--   • Kudos and bookmarks remember the chapter the reader was on (their saved
--     place) when they left them. Older ones, and ones from readers with no saved
--     place, count for the work as a whole.
--   • story_shelf_work_stats(work): totals, then one row per chapter. Only the
--     author and co-authors may call it; it returns numbers, never who.
--
-- Every function is security definer and checks the caller. Tables stay behind
-- RLS with no grants.

create table if not exists public.story_shelf_chapter_opens (
  chapter uuid not null references public.story_shelf_parts(id) on delete cascade,
  visitor uuid not null,
  first_day date not null default current_date,
  last_day date not null default current_date,
  primary key (chapter, visitor)
);
create table if not exists public.story_shelf_chapter_counts (
  chapter uuid primary key references public.story_shelf_parts(id) on delete cascade,
  hits integer not null default 0,
  readers integer not null default 0
);
alter table public.story_shelf_chapter_opens enable row level security;
alter table public.story_shelf_chapter_counts enable row level security;
revoke all on public.story_shelf_chapter_opens, public.story_shelf_chapter_counts from public, anon, authenticated;

alter table public.story_shelf_kudos add column if not exists chapter uuid references public.story_shelf_parts(id) on delete set null;
alter table public.story_shelf_bookmarks add column if not exists chapter uuid references public.story_shelf_parts(id) on delete set null;
create index if not exists story_shelf_kudos_chapter on public.story_shelf_kudos(chapter) where chapter is not null;
create index if not exists story_shelf_bookmarks_chapter on public.story_shelf_bookmarks(chapter) where chapter is not null;

-- Kudos and bookmarks take the chapter from the reader's saved place.
create or replace function public.story_shelf_stamp_chapter() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.chapter is null then
    select p.chapter into new.chapter from public.story_shelf_progress p
      join public.story_shelf_parts pt on pt.id = p.chapter and pt.story = new.work
      where p.account = new.account and p.work = new.work;
  end if;
  return new;
end $$;
drop trigger if exists story_shelf_kudos_chapter on public.story_shelf_kudos;
create trigger story_shelf_kudos_chapter before insert on public.story_shelf_kudos
  for each row execute function public.story_shelf_stamp_chapter();
drop trigger if exists story_shelf_bookmarks_chapter on public.story_shelf_bookmarks;
create trigger story_shelf_bookmarks_chapter before insert on public.story_shelf_bookmarks
  for each row execute function public.story_shelf_stamp_chapter();

-- A reader reached this chapter. Returns whether it counted.
create or replace function public.story_shelf_chapter_hit(p_chapter uuid, p_visitor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); w uuid; fresh boolean;
begin
  select pt.story into w from public.story_shelf_parts pt
    join public.story_shelf_stories s on s.id = pt.story
    where pt.id = p_chapter and pt.published and pt.hidden_at is null and s.published and s.hidden_at is null;
  if w is null or p_visitor is null or public.story_shelf_can_edit(w, u) then return jsonb_build_object('ok', false); end if;
  insert into public.story_shelf_chapter_opens as o (chapter, visitor) values (p_chapter, p_visitor)
    on conflict (chapter, visitor) do update set last_day = current_date where o.last_day < current_date
    returning (xmax = 0) into fresh;
  if fresh is null then return jsonb_build_object('ok', true, 'counted', false); end if;
  insert into public.story_shelf_chapter_counts as c (chapter, hits, readers) values (p_chapter, 1, case when fresh then 1 else 0 end)
    on conflict (chapter) do update set hits = c.hits + 1, readers = c.readers + excluded.readers;
  return jsonb_build_object('ok', true, 'counted', true);
end $$;

create or replace function public.story_shelf_work_stats(p_work uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories;
begin
  if u is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.story_shelf_stories where id = p_work;
  if not found then raise exception 'That work is not here.' using errcode = '22023'; end if;
  if not public.story_shelf_can_edit(p_work, u) then raise exception 'Only the work''s authors can see its stats.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'id', s.id, 'title', s.title, 'published', s.published,
    'totals', jsonb_build_object(
      'hits', s.hits,
      'kudos', (select count(*) from public.story_shelf_kudos k where k.work = s.id),
      'comments', (select count(*) from public.story_shelf_comments c where c.work = s.id and c.hidden_at is null),
      'bookmarks', (select count(*) from public.story_shelf_bookmarks b where b.work = s.id),
      'subscribers', (select count(*) from public.story_shelf_subscriptions b where b.work = s.id)),
    -- Kudos, bookmarks and comments that belong to no chapter.
    'whole', jsonb_build_object(
      'kudos', (select count(*) from public.story_shelf_kudos k where k.work = s.id and k.chapter is null),
      'comments', (select count(*) from public.story_shelf_comments c where c.work = s.id and c.chapter is null and c.hidden_at is null),
      'bookmarks', (select count(*) from public.story_shelf_bookmarks b where b.work = s.id and b.chapter is null)),
    'chapters', coalesce((select jsonb_agg(jsonb_build_object(
        'id', pt.id, 'position', pt.position, 'title', pt.title, 'words', pt.words,
        'published', pt.published, 'hidden', pt.hidden_at is not null,
        'hits', coalesce(cc.hits, 0), 'readers', coalesce(cc.readers, 0),
        'kudos', (select count(*) from public.story_shelf_kudos k where k.chapter = pt.id),
        'comments', (select count(*) from public.story_shelf_comments c where c.chapter = pt.id and c.hidden_at is null),
        'bookmarks', (select count(*) from public.story_shelf_bookmarks b where b.chapter = pt.id)) order by pt.position)
      from public.story_shelf_parts pt left join public.story_shelf_chapter_counts cc on cc.chapter = pt.id
      where pt.story = s.id), '[]'::jsonb));
end $$;

revoke all on function public.story_shelf_stamp_chapter() from public, anon, authenticated;
revoke all on function public.story_shelf_chapter_hit(uuid, uuid) from public;
revoke all on function public.story_shelf_work_stats(uuid) from public;
grant execute on function public.story_shelf_chapter_hit(uuid, uuid) to anon, authenticated;
grant execute on function public.story_shelf_work_stats(uuid) to authenticated;
