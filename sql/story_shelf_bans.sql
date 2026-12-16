-- Story Shelf post-bans, the recent-posts feed and rate limits.
--
-- Run this AFTER sql/story_shelf_mods_full.sql (which runs after
-- sql/story_shelf_mods_min.sql). Running it twice is safe.
--
--   • A post-ban is a mute from story_shelf_mods_full.sql with any end date (or
--     none) and an optional reason. The banned player can still read; the guard
--     triggers stop every new work, chapter and comment, whichever function writes it.
--   • story_shelf_mod_recent lists the newest works, chapters and comments so mods
--     can skim without waiting for reports.
--   • Rate limits live in the same guard triggers: 5 new works a day, 30 new
--     chapters an hour and 20 comments an hour per account. Mods skip them.
--
-- Every function checks the caller first. The tables stay behind RLS, no grants.

/* ── a reason is optional now ────────────────────────────────────────────── */
alter table public.story_shelf_mutes drop constraint if exists story_shelf_mutes_reason;
alter table public.story_shelf_mutes add constraint story_shelf_mutes_reason check (char_length(reason) <= 500);

create or replace function public.story_shelf_check_mute(p_user uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
declare m public.story_shelf_mutes := public.story_shelf_active_mute(p_user);
begin
  if m.id is not null then
    raise exception '%', 'A moderator stopped you posting on Story Shelf ' ||
      case when m.until is null then 'for now' else 'until ' || to_char(m.until at time zone 'UTC', 'Mon FMDD, HH24:MI') || ' UTC' end ||
      case when m.reason = '' then '.' else '. Reason: ' || m.reason end || ' You can still read.' using errcode = '42501';
  end if;
end $$;

/* ── rate limits ─────────────────────────────────────────────────────────── */
create index if not exists story_shelf_parts_recent on public.story_shelf_parts(created_at desc);
create index if not exists story_shelf_stories_author_recent on public.story_shelf_stories(author, created_at desc);

-- 'work': 5 a day. 'chapter': 30 an hour. 'comment': 20 an hour. Mods skip.
create or replace function public.story_shelf_check_rate(p_user uuid, p_kind text) returns void
language plpgsql stable security definer set search_path = '' as $$
declare n integer;
begin
  if p_user is null or public.story_shelf_is_mod(p_user) then return; end if;
  if p_kind = 'work' then
    select count(*) into n from public.story_shelf_stories s where s.author = p_user and s.created_at > now() - interval '1 day';
    if n >= 5 then raise exception 'You can start 5 new works a day. Try again tomorrow.' using errcode = '53400'; end if;
  elsif p_kind = 'chapter' then
    select count(*) into n from public.story_shelf_parts pt join public.story_shelf_stories s on s.id = pt.story
      where s.author = p_user and pt.created_at > now() - interval '1 hour';
    if n >= 30 then raise exception 'You can add 30 chapters an hour. Wait a bit, then post the rest.' using errcode = '53400'; end if;
  elsif p_kind = 'comment' then
    select count(*) into n from public.story_shelf_comments c where c.author = p_user and c.created_at > now() - interval '1 hour';
    if n >= 20 then raise exception 'You can post 20 comments an hour. Wait a bit, then try again.' using errcode = '53400'; end if;
  end if;
end $$;

-- The guards from story_shelf_mods_full.sql, with the rate checks added on insert.
create or replace function public.story_shelf_guard_story() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then return new; end if;
  if tg_op = 'INSERT' then
    perform public.story_shelf_check_mute(u);
    perform public.story_shelf_check_rate(u, 'work');
    return new;
  end if;
  if not public.story_shelf_is_mod(u) then
    new.hidden_at := old.hidden_at; new.hidden_by := old.hidden_by; new.hidden_reason := old.hidden_reason;
    new.comments_locked := old.comments_locked;
    new.rating_forced := old.rating_forced; new.warnings_forced := old.warnings_forced;
    if old.rating_forced then new.rating := old.rating; end if;
    if old.warnings_forced then new.warnings := old.warnings; end if;
  end if;
  if new.author = u and (new.title, new.summary, new.notes_start, new.notes_end, new.published, new.rating, new.warnings, new.categories, new.language)
      is distinct from (old.title, old.summary, old.notes_start, old.notes_end, old.published, old.rating, old.warnings, old.categories, old.language) then
    perform public.story_shelf_check_mute(u);
  end if;
  return new;
end $$;

create or replace function public.story_shelf_guard_part() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then return new; end if;
  if tg_op = 'UPDATE' and not public.story_shelf_is_mod(u) then
    new.hidden_at := old.hidden_at; new.hidden_by := old.hidden_by; new.hidden_reason := old.hidden_reason;
  end if;
  if tg_op = 'INSERT' or (new.body, new.title, new.summary, new.notes_start, new.notes_end, new.published)
      is distinct from (old.body, old.title, old.summary, old.notes_start, old.notes_end, old.published) then
    if exists(select 1 from public.story_shelf_stories s where s.id = new.story and s.author = u) then
      perform public.story_shelf_check_mute(u);
      if tg_op = 'INSERT' then perform public.story_shelf_check_rate(u, 'chapter'); end if;
    end if;
  end if;
  return new;
end $$;

create or replace function public.story_shelf_guard_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories;
begin
  if tg_op = 'UPDATE' then
    if u is null or not public.story_shelf_is_mod(u) then
      new.hidden_at := old.hidden_at; new.hidden_by := old.hidden_by; new.hidden_reason := old.hidden_reason;
    end if;
    if new.body is distinct from old.body then perform public.story_shelf_check_mute(new.author); end if;
    return new;
  end if;
  perform public.story_shelf_check_mute(new.author);
  if public.story_shelf_is_mod(new.author) then return new; end if;
  perform public.story_shelf_check_rate(new.author, 'comment');
  select * into s from public.story_shelf_stories where id = new.work;
  if s.hidden_at is not null and s.author <> new.author then
    raise exception 'That work is not here.' using errcode = '22023';
  end if;
  if s.comments_locked then raise exception 'A moderator locked comments on this work.' using errcode = '42501'; end if;
  if new.chapter is not null and exists(select 1 from public.story_shelf_parts pt where pt.id = new.chapter and pt.hidden_at is not null)
      and s.author <> new.author then
    raise exception 'That chapter is not here.' using errcode = '22023';
  end if;
  if new.parent is not null and exists(select 1 from public.story_shelf_comments c where c.id = new.parent and c.hidden_at is not null) then
    raise exception 'That comment is not here to reply to.' using errcode = '22023';
  end if;
  return new;
end $$;

/* ── post-bans ───────────────────────────────────────────────────────────── */
-- p_until is milliseconds since 1970 (as the page sends dates), or null for no end date.
create or replace function public.story_shelf_mod_ban(p_handle text default null, p_until bigint default null, p_reason text default '',
  p_work uuid default null, p_comment uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_mod_account(); who uuid; why text := left(btrim(coalesce(p_reason, '')), 500);
  until timestamptz := case when p_until is null then null else to_timestamp(p_until / 1000.0) end;
begin
  if until is not null and until <= now() then raise exception 'Pick an end date in the future, or leave it empty.' using errcode = '22023'; end if;
  if p_comment is not null then select author into who from public.story_shelf_comments where id = p_comment;
  elsif p_work is not null then select author into who from public.story_shelf_stories where id = p_work;
  else who := public.story_shelf_by_handle(p_handle);
  end if;
  if who is null then raise exception 'That is not here any more.' using errcode = '22023'; end if;
  if who = u then raise exception 'You cannot ban yourself.' using errcode = '22023'; end if;
  if public.story_shelf_is_mod(who) and not public.story_shelf_is_admin(u) then
    raise exception 'Only a site admin can ban a moderator.' using errcode = '42501';
  end if;
  update public.story_shelf_mutes set lifted_at = now(), lifted_by = u where account = who and lifted_at is null;
  insert into public.story_shelf_mutes(account, until, reason, muted_by) values (who, until, why, u);
  perform public.story_shelf_log(u, 'ban', public.story_shelf_handle(who), p_work,
    case when until is null then 'no end date' else 'until ' || to_char(until at time zone 'UTC', 'Mon FMDD YYYY, HH24:MI') || ' UTC' end
      || case when why = '' then '' else ': ' || why end);
  return jsonb_build_object('ok', true, 'handle', public.story_shelf_handle(who));
end $$;

/* ── recent posts ────────────────────────────────────────────────────────── */
-- The newest works, chapters and comments, newest first, 60 at a time.
-- p_before (milliseconds) pages back. Drafts are left out.
create or replace function public.story_shelf_mod_recent(p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare before timestamptz := case when p_before is null then 'infinity'::timestamptz else to_timestamp(p_before / 1000.0) end;
begin
  perform public.story_shelf_mod_account();
  return coalesce((select jsonb_agg(r order by r->>'at' desc) from (
    select x.r from (
      (select jsonb_build_object('kind', 'work', 'id', s.id, 'work', s.id, 'chapter', null, 'title', s.title,
          'author', public.story_shelf_handle(s.author), 'text', left(s.summary, 300), 'hidden', s.hidden_at is not null,
          'at', round(extract(epoch from s.created_at) * 1000)) r, s.created_at at
        from public.story_shelf_stories s where s.published and s.created_at < before order by s.created_at desc limit 60)
      union all
      (select jsonb_build_object('kind', 'chapter', 'id', pt.id, 'work', s.id, 'chapter', pt.id, 'title', s.title, 'position', pt.position,
          'author', public.story_shelf_handle(s.author), 'text', left(coalesce(nullif(pt.title, ''), pt.summary, ''), 300),
          'hidden', pt.hidden_at is not null or s.hidden_at is not null,
          'at', round(extract(epoch from pt.created_at) * 1000)) r, pt.created_at at
        from public.story_shelf_parts pt join public.story_shelf_stories s on s.id = pt.story
        where s.published and pt.published and pt.position > 1 and pt.created_at < before order by pt.created_at desc limit 60)
      union all
      (select jsonb_build_object('kind', 'comment', 'id', c.id, 'work', s.id, 'chapter', c.chapter, 'title', s.title,
          'author', public.story_shelf_handle(c.author), 'text', left(c.body, 300), 'hidden', c.hidden_at is not null,
          'at', round(extract(epoch from c.created_at) * 1000)) r, c.created_at at
        from public.story_shelf_comments c join public.story_shelf_stories s on s.id = c.work
        where c.created_at < before order by c.created_at desc limit 60)
    ) x order by x.at desc limit 60) t(r)), '[]'::jsonb);
end $$;

revoke all on function public.story_shelf_check_mute(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_check_rate(uuid, text) from public, anon, authenticated;
revoke all on function public.story_shelf_guard_story() from public, anon, authenticated;
revoke all on function public.story_shelf_guard_part() from public, anon, authenticated;
revoke all on function public.story_shelf_guard_comment() from public, anon, authenticated;
revoke all on function public.story_shelf_mod_ban(text, bigint, text, uuid, uuid) from public, anon;
revoke all on function public.story_shelf_mod_recent(bigint) from public, anon;
grant execute on function public.story_shelf_mod_ban(text, bigint, text, uuid, uuid) to authenticated;
grant execute on function public.story_shelf_mod_recent(bigint) to authenticated;

notify pgrst, 'reload schema';
