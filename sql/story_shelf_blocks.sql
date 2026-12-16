-- Story Shelf mutes and blocks.
--
-- Run this AFTER sql/story_shelf_coauthors.sql. Running it twice is safe.
--
--   • Mute a tag or an author. Muting is private: it only changes what you see.
--     The page drops muted works from the shelf, search and Following. Tags are
--     muted by name (lower case), so a signed-out reader's list in localStorage
--     and an account's list mean the same thing.
--   • Block a player. They cannot comment on works you wrote (or co-wrote) or
--     reply to your comments, you stop getting Inbox notices from them, and the
--     page hides their comments from you. They are not told.
--
-- Authors and blocked players are named by handle; no account id or email
-- leaves the server. Every function is security definer and checks the caller.
-- Tables stay behind RLS with no grants.

create table if not exists public.story_shelf_muted (
  id bigint generated always as identity primary key,
  account uuid not null references auth.users(id) on delete cascade,
  tag text,
  target uuid references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  constraint story_shelf_muted_one check ((tag is null) <> (target is null)),
  constraint story_shelf_muted_tag check (tag is null or char_length(tag) between 1 and 100)
);
create unique index if not exists story_shelf_muted_tag_once on public.story_shelf_muted(account, lower(tag)) where tag is not null;
create unique index if not exists story_shelf_muted_target_once on public.story_shelf_muted(account, target) where target is not null;

create table if not exists public.story_shelf_blocks (
  blocker uuid not null references auth.users(id) on delete cascade,
  blocked uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked),
  constraint story_shelf_blocks_self check (blocker <> blocked)
);
create index if not exists story_shelf_blocks_blocked on public.story_shelf_blocks(blocked);

alter table public.story_shelf_muted enable row level security;
alter table public.story_shelf_blocks enable row level security;
revoke all on public.story_shelf_muted, public.story_shelf_blocks from public, anon, authenticated;

-- What I muted and blocked, for the page and the settings view.
create or replace function public.story_shelf_filters() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then return jsonb_build_object('tags', '[]'::jsonb, 'authors', '[]'::jsonb, 'blocked', '[]'::jsonb); end if;
  return jsonb_build_object(
    'tags', coalesce((select jsonb_agg(m.tag order by lower(m.tag)) from public.story_shelf_muted m where m.account = u and m.tag is not null), '[]'::jsonb),
    'authors', coalesce((select jsonb_agg(public.story_shelf_handle(m.target) order by m.created_at) from public.story_shelf_muted m where m.account = u and m.target is not null), '[]'::jsonb),
    'blocked', coalesce((select jsonb_agg(public.story_shelf_handle(b.blocked) order by b.created_at) from public.story_shelf_blocks b where b.blocker = u), '[]'::jsonb));
end $$;

-- Mute or unmute one tag (by name) or one author (by handle). Returns the lists.
create or replace function public.story_shelf_mute(p_tag text default null, p_handle text default null, p_on boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); v_tag text := nullif(btrim(coalesce(p_tag, '')), ''); a uuid;
begin
  if u is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if (v_tag is null) = (nullif(btrim(coalesce(p_handle, '')), '') is null) then raise exception 'Pick a tag or an author to mute.' using errcode = '22023'; end if;
  if v_tag is not null then
    if char_length(v_tag) > 100 then raise exception 'A tag can be 100 characters at most.' using errcode = '22023'; end if;
    if p_on then
      if (select count(*) from public.story_shelf_muted m where m.account = u and m.tag is not null) >= 200 then
        raise exception 'You muted 200 tags. That is the limit.' using errcode = '53400';
      end if;
      insert into public.story_shelf_muted(account, tag) values (u, v_tag) on conflict do nothing;
    else
      delete from public.story_shelf_muted where account = u and lower(tag) = lower(v_tag);
    end if;
  else
    a := public.story_shelf_author_of(p_handle);
    if a = u then raise exception 'You cannot mute yourself.' using errcode = '22023'; end if;
    if p_on then
      if (select count(*) from public.story_shelf_muted m where m.account = u and m.target is not null) >= 200 then
        raise exception 'You muted 200 authors. That is the limit.' using errcode = '53400';
      end if;
      insert into public.story_shelf_muted(account, target) values (u, a) on conflict do nothing;
    else
      delete from public.story_shelf_muted where account = u and target = a;
    end if;
  end if;
  return public.story_shelf_filters();
end $$;

-- Block or unblock a player by handle. Returns the lists.
create or replace function public.story_shelf_block(p_handle text, p_on boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); a uuid;
begin
  if u is null then raise exception 'Sign in to block players.' using errcode = '42501'; end if;
  a := public.story_shelf_author_of(p_handle);
  if a = u then raise exception 'You cannot block yourself.' using errcode = '22023'; end if;
  if p_on then
    if (select count(*) from public.story_shelf_blocks b where b.blocker = u) >= 500 then
      raise exception 'You blocked 500 players. That is the limit.' using errcode = '53400';
    end if;
    insert into public.story_shelf_blocks(blocker, blocked) values (u, a) on conflict do nothing;
  else
    delete from public.story_shelf_blocks where blocker = u and blocked = a;
  end if;
  return public.story_shelf_filters();
end $$;

-- Did p_blocker block p_who?
create or replace function public.story_shelf_blocks_me(p_blocker uuid, p_who uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.story_shelf_blocks b where b.blocker = p_blocker and b.blocked = p_who);
$$;

-- Comments are stored by the story-notes Edge Function with the service role,
-- so this reads new.author, not auth.uid(). Mods are never stopped.
create or replace function public.story_shelf_guard_block() returns trigger
language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories;
begin
  if new.author is null or public.story_shelf_is_mod(new.author) then return new; end if;
  select * into s from public.story_shelf_stories where id = new.work;
  if found and (public.story_shelf_blocks_me(s.author, new.author) or exists(
      select 1 from public.story_shelf_coauthors c join public.story_shelf_blocks b on b.blocker = c.account and b.blocked = new.author
      where c.work = s.id and c.status = 'accepted')) then
    raise exception 'You cannot comment on this work.' using errcode = '42501';
  end if;
  if new.parent is not null and exists(
      select 1 from public.story_shelf_comments c join public.story_shelf_blocks b on b.blocker = c.author and b.blocked = new.author
      where c.id = new.parent) then
    raise exception 'You cannot reply to that comment.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists story_shelf_guard_block on public.story_shelf_comments;
create trigger story_shelf_guard_block before insert on public.story_shelf_comments
  for each row execute function public.story_shelf_guard_block();

-- Inbox notices skip players the reader blocked. Mod notices have no actor
-- shown to the reader, so a blocked mod still reaches them.
create or replace function public.story_shelf_notify(p_account uuid, p_kind text, p_work uuid, p_chapter uuid, p_comment uuid,
  p_actor uuid, p_title text, p_detail text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_account is null or p_account = p_actor then return; end if;
  if p_kind <> 'mod' and p_actor is not null and public.story_shelf_blocks_me(p_account, p_actor) then return; end if;
  insert into public.story_shelf_inbox(account, kind, work, chapter, comment, actor, title, detail)
    values (p_account, p_kind, p_work, p_chapter, p_comment, p_actor, left(coalesce(p_title, ''), 200), left(coalesce(p_detail, ''), 300));
  delete from public.story_shelf_inbox where id in (
    select id from public.story_shelf_inbox where account = p_account order by id desc offset 300);
end $$;

revoke all on function public.story_shelf_blocks_me(uuid, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_guard_block() from public, anon, authenticated;
revoke all on function public.story_shelf_notify(uuid, text, uuid, uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.story_shelf_filters() from public;
revoke all on function public.story_shelf_mute(text, text, boolean) from public;
revoke all on function public.story_shelf_block(text, boolean) from public;
grant execute on function public.story_shelf_filters() to authenticated;
grant execute on function public.story_shelf_mute(text, text, boolean) to authenticated;
grant execute on function public.story_shelf_block(text, boolean) to authenticated;
