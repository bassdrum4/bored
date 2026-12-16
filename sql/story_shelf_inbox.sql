-- Story Shelf inbox: notifications written by the database, never by the browser.
--
-- Run this AFTER sql/story_shelf_authors.sql. Running it twice is safe.
--
-- Triggers write a row when:
--   • chapter  a new chapter is posted on a work you subscribe to
--   • work     an author you follow posts a new work
--   • reply    someone replies to your comment
--   • comment  someone comments on your work
--   • kudos    your work reaches 10, 50, 100 or 500 kudos
--   • mod      a moderator hides, unhides or deletes your work, chapter or comment,
--              locks or unlocks its comments, or sets its rating or content notes
-- Nobody is told about their own actions. Mods are named "a moderator" here; the
-- mod log keeps who. Each account keeps its newest 300 notifications.
--
-- The browser can only read its own inbox and mark it read.

create table if not exists public.story_shelf_inbox (
  id bigint generated always as identity primary key,
  account uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  work uuid references public.story_shelf_stories(id) on delete set null,
  chapter uuid references public.story_shelf_parts(id) on delete set null,
  comment uuid references public.story_shelf_comments(id) on delete set null,
  actor uuid references auth.users(id) on delete set null,
  title text not null default '',
  detail text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz,
  constraint story_shelf_inbox_kind check (kind in ('chapter', 'work', 'reply', 'comment', 'kudos', 'mod', 'invite'))
);
create index if not exists story_shelf_inbox_account on public.story_shelf_inbox(account, id desc);
create index if not exists story_shelf_inbox_unread on public.story_shelf_inbox(account) where read_at is null;
alter table public.story_shelf_inbox enable row level security;
revoke all on public.story_shelf_inbox from public, anon, authenticated;

-- Write one notification, then keep the account's newest 300.
create or replace function public.story_shelf_notify(p_account uuid, p_kind text, p_work uuid, p_chapter uuid, p_comment uuid,
  p_actor uuid, p_title text, p_detail text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_account is null or p_account = p_actor then return; end if;
  insert into public.story_shelf_inbox(account, kind, work, chapter, comment, actor, title, detail)
    values (p_account, p_kind, p_work, p_chapter, p_comment, p_actor, left(coalesce(p_title, ''), 200), left(coalesce(p_detail, ''), 300));
  delete from public.story_shelf_inbox where id in (
    select id from public.story_shelf_inbox where account = p_account order by id desc offset 300);
end $$;

/* ── triggers ────────────────────────────────────────────────────────────── */

-- A chapter is posted on a posted work: tell its subscribers. Posting a whole
-- work flips only the work, so it sends the followers' notice below instead.
create or replace function public.story_shelf_inbox_part() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories; u uuid := (select auth.uid()); who uuid;
begin
  select * into s from public.story_shelf_stories where id = coalesce(new.story, old.story);
  if not found then return null; end if;
  if tg_op in ('INSERT', 'UPDATE') and new.published and (tg_op = 'INSERT' or not old.published) and s.published and s.hidden_at is null and new.hidden_at is null then
    for who in select b.account from public.story_shelf_subscriptions b where b.work = s.id and b.account <> s.author loop
      perform public.story_shelf_notify(who, 'chapter', s.id, new.id, null, s.author, s.title,
        'Chapter ' || new.position || case when new.title <> '' then ': ' || new.title else '' end);
    end loop;
  end if;
  if tg_op = 'UPDATE' and (new.hidden_at is null) is distinct from (old.hidden_at is null) and u is not null and u <> s.author then
    perform public.story_shelf_notify(s.author, 'mod', s.id, new.id, null, null, s.title,
      (case when new.hidden_at is null then 'unhid' else 'hid' end) || ' chapter ' || new.position || coalesce(nullif(': ' || new.hidden_reason, ': '), ''));
  end if;
  if tg_op = 'DELETE' and u is not null and u <> s.author and public.story_shelf_is_mod(u) then
    perform public.story_shelf_notify(s.author, 'mod', s.id, null, null, null, s.title, 'deleted chapter ' || old.position);
  end if;
  return null;
end $$;
drop trigger if exists story_shelf_inbox_part on public.story_shelf_parts;
create trigger story_shelf_inbox_part after insert or update or delete on public.story_shelf_parts
  for each row execute function public.story_shelf_inbox_part();

-- A work is posted: tell the author's followers. A mod changes the work: tell the author.
create or replace function public.story_shelf_inbox_story() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); who uuid;
begin
  if tg_op = 'DELETE' then
    if u is not null and u <> old.author and public.story_shelf_is_mod(u) then
      perform public.story_shelf_notify(old.author, 'mod', null, null, null, null, old.title, 'deleted the work');
    end if;
    return null;
  end if;
  if new.published and (tg_op = 'INSERT' or not old.published) and new.hidden_at is null then
    for who in select f.follower from public.story_shelf_follows f where f.author = new.author loop
      perform public.story_shelf_notify(who, 'work', new.id, null, null, new.author, new.title, '');
    end loop;
  end if;
  if tg_op = 'UPDATE' and u is not null and u <> new.author then
    if (new.hidden_at is null) is distinct from (old.hidden_at is null) then
      perform public.story_shelf_notify(new.author, 'mod', new.id, null, null, null, new.title,
        (case when new.hidden_at is null then 'unhid' else 'hid' end) || ' the work' || coalesce(nullif(': ' || new.hidden_reason, ': '), ''));
    end if;
    if new.comments_locked is distinct from old.comments_locked then
      perform public.story_shelf_notify(new.author, 'mod', new.id, null, null, null, new.title,
        case when new.comments_locked then 'locked comments on the work' else 'unlocked comments on the work' end);
    end if;
    if (new.rating_forced and new.rating is distinct from old.rating) or (new.warnings_forced and new.warnings is distinct from old.warnings) then
      perform public.story_shelf_notify(new.author, 'mod', new.id, null, null, null, new.title,
        'set the rating to ' || new.rating || ' and the content notes to ' || coalesce(nullif(array_to_string(new.warnings, ', '), ''), 'none'));
    end if;
  end if;
  return null;
end $$;
drop trigger if exists story_shelf_inbox_story on public.story_shelf_stories;
create trigger story_shelf_inbox_story after insert or update or delete on public.story_shelf_stories
  for each row execute function public.story_shelf_inbox_story();

-- A comment: tell the author of the comment it answers, and the work's author.
-- (Comments are stored by the Edge Function as the service role, so the comment's
-- own author is the actor, not auth.uid().)
create or replace function public.story_shelf_inbox_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories; parent_author uuid; u uuid := (select auth.uid());
begin
  select * into s from public.story_shelf_stories where id = coalesce(new.work, old.work);
  -- A cascade from a deleted work: the work's own notice covers it.
  if not found then return null; end if;
  if tg_op = 'INSERT' then
    if new.hidden_at is not null or s.hidden_at is not null then return null; end if;
    if new.parent is not null then
      select c.author into parent_author from public.story_shelf_comments c where c.id = new.parent;
      perform public.story_shelf_notify(parent_author, 'reply', s.id, new.chapter, new.id, new.author, s.title, left(new.body, 200));
    end if;
    if s.author is distinct from parent_author then
      perform public.story_shelf_notify(s.author, 'comment', s.id, new.chapter, new.id, new.author, s.title, left(new.body, 200));
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and (new.hidden_at is null) is distinct from (old.hidden_at is null) and u is not null and u <> new.author then
    perform public.story_shelf_notify(new.author, 'mod', s.id, new.chapter, new.id, null, s.title,
      (case when new.hidden_at is null then 'unhid' else 'hid' end) || ' your comment' || coalesce(nullif(': ' || new.hidden_reason, ': '), ''));
  end if;
  if tg_op = 'DELETE' and u is not null and u <> old.author and public.story_shelf_is_mod(u) then
    perform public.story_shelf_notify(old.author, 'mod', s.id, null, null, null, s.title, 'deleted your comment');
  end if;
  return null;
end $$;
drop trigger if exists story_shelf_inbox_comment on public.story_shelf_comments;
create trigger story_shelf_inbox_comment after insert or update or delete on public.story_shelf_comments
  for each row execute function public.story_shelf_inbox_comment();

-- Kudos milestones: 10, 50, 100, 500.
create or replace function public.story_shelf_inbox_kudos() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories; n integer;
begin
  select * into s from public.story_shelf_stories where id = new.work;
  select count(*) into n from public.story_shelf_kudos k where k.work = new.work;
  if n in (10, 50, 100, 500) then
    perform public.story_shelf_notify(s.author, 'kudos', s.id, null, null, null, s.title, n::text);
  end if;
  return null;
end $$;
drop trigger if exists story_shelf_inbox_kudos on public.story_shelf_kudos;
create trigger story_shelf_inbox_kudos after insert on public.story_shelf_kudos
  for each row execute function public.story_shelf_inbox_kudos();

/* ── reading it ──────────────────────────────────────────────────────────── */

-- Newest first, 50 at a time; p_before pages back by id.
create or replace function public.story_shelf_inbox_list(p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'Sign in to see your inbox.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.story_shelf_inbox i where i.account = u and i.read_at is null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'work', i.work, 'chapter', i.chapter, 'comment', i.comment,
        'actor', case when i.actor is null then null else public.story_shelf_handle(i.actor) end,
        'title', i.title, 'detail', i.detail, 'at', round(extract(epoch from i.created_at) * 1000), 'read', i.read_at is not null) order by i.id desc)
      from (select * from public.story_shelf_inbox i where i.account = u and (p_before is null or i.id < p_before) order by i.id desc limit 50) i), '[]'::jsonb));
end $$;

create or replace function public.story_shelf_inbox_unread() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.story_shelf_inbox i where i.account = (select auth.uid()) and i.read_at is null;
$$;

-- Mark some notifications read (p_ids), or all of them (p_ids null).
create or replace function public.story_shelf_inbox_read(p_ids bigint[] default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'Sign in to see your inbox.' using errcode = '42501'; end if;
  update public.story_shelf_inbox set read_at = now()
    where account = u and read_at is null and (p_ids is null or id = any(p_ids[1:200]));
  return jsonb_build_object('ok', true, 'unread', (select count(*) from public.story_shelf_inbox i where i.account = u and i.read_at is null));
end $$;

revoke all on function public.story_shelf_notify(uuid, text, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.story_shelf_inbox_part() from public, anon, authenticated;
revoke all on function public.story_shelf_inbox_story() from public, anon, authenticated;
revoke all on function public.story_shelf_inbox_comment() from public, anon, authenticated;
revoke all on function public.story_shelf_inbox_kudos() from public, anon, authenticated;
revoke all on function public.story_shelf_inbox_list(bigint) from public, anon;
revoke all on function public.story_shelf_inbox_unread() from public, anon;
revoke all on function public.story_shelf_inbox_read(bigint[]) from public, anon;
grant execute on function public.story_shelf_inbox_list(bigint) to authenticated;
grant execute on function public.story_shelf_inbox_unread() to authenticated;
grant execute on function public.story_shelf_inbox_read(bigint[]) to authenticated;

notify pgrst, 'reload schema';
