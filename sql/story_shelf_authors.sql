-- Story Shelf author pages and following.
--
-- Run this AFTER sql/story_shelf_bans.sql (the mod files come before it).
-- Running it twice is safe.
--
--   • An author page by handle: a short bio, their works and series, and totals.
--     Authors are always named by handle; no account id or email reaches the page.
--   • A bio is public text, so it is stored only by the story-notes Edge Function,
--     after the same OpenAI moderation as comments (story_shelf_bio_store is for
--     the service role only). Clearing a bio needs no moderation.
--   • Follow an author. The Following tab lists their works, newest update first.
--
-- Every function is security definer and checks the caller. Tables stay behind
-- RLS with no grants.

create table if not exists public.story_shelf_bios (
  account uuid primary key references auth.users(id) on delete cascade,
  bio text not null default '',
  updated_at timestamptz not null default now(),
  constraint story_shelf_bios_bio check (char_length(bio) <= 500)
);
create table if not exists public.story_shelf_follows (
  follower uuid not null references auth.users(id) on delete cascade,
  author uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, author),
  constraint story_shelf_follows_self check (follower <> author)
);
create index if not exists story_shelf_follows_author on public.story_shelf_follows(author);
create index if not exists story_shelf_stories_author_updated on public.story_shelf_stories(author, updated_at desc);
alter table public.story_shelf_bios enable row level security;
alter table public.story_shelf_follows enable row level security;
revoke all on public.story_shelf_bios, public.story_shelf_follows from public, anon, authenticated;

-- Who a handle names, or an error. Handles are not unique on Bored, so two
-- players with one name get a plain refusal instead of the wrong page.
create or replace function public.story_shelf_author_of(p_handle text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare ids uuid[];
begin
  select array(select p.id from public.profiles p where lower(trim(p.handle)) = lower(trim(coalesce(p_handle, ''))) limit 2) into ids;
  if cardinality(ids) = 0 then raise exception 'Nobody on Bored has that name.' using errcode = '22023'; end if;
  if cardinality(ids) > 1 then raise exception 'More than one player has that name.' using errcode = '22023'; end if;
  return ids[1];
end $$;

-- Can this viewer see this work in a list? (Published, and not hidden unless
-- they wrote it or moderate.)
create or replace function public.story_shelf_listed(s public.story_shelf_stories, p_viewer uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.published and (s.hidden_at is null or s.author = p_viewer or public.story_shelf_is_mod(p_viewer));
$$;

create or replace function public.story_shelf_author(p_handle text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); a uuid := public.story_shelf_author_of(p_handle);
begin
  return jsonb_build_object(
    'handle', public.story_shelf_handle(a),
    'bio', coalesce((select b.bio from public.story_shelf_bios b where b.account = a), ''),
    'mine', a = u,
    'following', u is not null and exists(select 1 from public.story_shelf_follows f where f.follower = u and f.author = a),
    'followers', (select count(*) from public.story_shelf_follows f where f.author = a),
    -- Totals count what everyone can see: published, not hidden.
    'totals', (select jsonb_build_object('works', count(*), 'words', coalesce(sum(s.words), 0), 'kudos', coalesce(sum(s.kudos), 0),
        'chapters', coalesce(sum(s.chapter_count), 0))
      from public.story_shelf_stories s where s.author = a and s.published and s.hidden_at is null),
    'works', coalesce((select jsonb_agg(public.story_shelf_blurb(s.id, u) order by s.updated_at desc)
      from (select s.* from public.story_shelf_stories s where s.author = a and public.story_shelf_listed(s, u) order by s.updated_at desc limit 200) s), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'parts', x.parts, 'first', x.first) order by x.title)
      from (select se.id, se.title, count(*) parts,
          (array_agg(s.id order by s.series_position nulls last, s.created_at))[1] first
        from public.story_shelf_series se join public.story_shelf_stories s on s.series = se.id
        where s.author = a and public.story_shelf_listed(s, u) group by se.id, se.title) x), '[]'::jsonb)
  );
end $$;

-- Service role only: the story-notes Edge Function calls this after moderation.
create or replace function public.story_shelf_bio_store(p_account uuid, p_bio text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare text text := btrim(coalesce(p_bio, ''));
begin
  if p_account is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if char_length(text) > 500 then raise exception 'Keep your bio under 500 characters.' using errcode = '22023'; end if;
  if text <> '' then perform public.story_shelf_check_mute(p_account); end if;
  insert into public.story_shelf_bios(account, bio) values (p_account, text)
    on conflict (account) do update set bio = excluded.bio, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- Clearing your own bio needs no moderation, so the browser may do that directly.
create or replace function public.story_shelf_bio_clear() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  update public.story_shelf_bios set bio = '', updated_at = now() where account = u;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.story_shelf_follow(p_handle text, p_on boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); a uuid := public.story_shelf_author_of(p_handle);
begin
  if u is null then raise exception 'Sign in to follow authors.' using errcode = '42501'; end if;
  if a = u then raise exception 'You cannot follow yourself.' using errcode = '22023'; end if;
  if p_on then
    if (select count(*) from public.story_shelf_follows f where f.follower = u) >= 500 then
      raise exception 'You follow 500 authors. That is the limit.' using errcode = '53400';
    end if;
    insert into public.story_shelf_follows(follower, author) values (u, a) on conflict do nothing;
  else
    delete from public.story_shelf_follows where follower = u and author = a;
  end if;
  return jsonb_build_object('ok', true, 'following', p_on);
end $$;

-- The Following tab: works by authors you follow, newest update first, 20 a page.
-- An update is a new work or a new chapter, both of which move updated_at.
create or replace function public.story_shelf_following(p_page integer default 1) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); page integer := greatest(1, least(coalesce(p_page, 1), 500)); per integer := 20; total integer;
begin
  if u is null then return jsonb_build_object('total', 0, 'page', 1, 'per', per, 'works', '[]'::jsonb); end if;
  select count(*) into total from public.story_shelf_stories s
    join public.story_shelf_follows f on f.author = s.author and f.follower = u where public.story_shelf_listed(s, u);
  return jsonb_build_object('total', total, 'page', page, 'per', per, 'works', coalesce((
    select jsonb_agg(public.story_shelf_blurb(x.id, u) order by x.updated_at desc) from (
      select s.id, s.updated_at from public.story_shelf_stories s
        join public.story_shelf_follows f on f.author = s.author and f.follower = u
      where public.story_shelf_listed(s, u) order by s.updated_at desc limit per offset (page - 1) * per) x), '[]'::jsonb));
end $$;

-- Who I follow, for the Following tab's header.
create or replace function public.story_shelf_follows_list() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.story_shelf_handle(f.author) order by f.created_at desc), '[]'::jsonb)
  from public.story_shelf_follows f where f.follower = (select auth.uid());
$$;

revoke all on function public.story_shelf_author_of(text) from public, anon, authenticated;
revoke all on function public.story_shelf_listed(public.story_shelf_stories, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_bio_store(uuid, text) from public, anon, authenticated;
grant execute on function public.story_shelf_bio_store(uuid, text) to service_role;
revoke all on function public.story_shelf_author(text) from public;
grant execute on function public.story_shelf_author(text) to anon, authenticated;
revoke all on function public.story_shelf_bio_clear() from public, anon;
revoke all on function public.story_shelf_follow(text, boolean) from public, anon;
revoke all on function public.story_shelf_following(integer) from public, anon;
revoke all on function public.story_shelf_follows_list() from public, anon;
grant execute on function public.story_shelf_bio_clear() to authenticated;
grant execute on function public.story_shelf_follow(text, boolean) to authenticated;
grant execute on function public.story_shelf_following(integer) to authenticated;
grant execute on function public.story_shelf_follows_list() to authenticated;

notify pgrst, 'reload schema';
