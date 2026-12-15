-- Reversible competitive-only account bans. Never delete historical scores.
create schema if not exists leaderboard_private;
revoke all on schema leaderboard_private from public, anon, authenticated;
grant usage on schema leaderboard_private to anon, authenticated;
create table if not exists leaderboard_private.account_bans (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  banned_at timestamptz not null default now(),
  banned_by uuid,
  reason text not null default ''
);
alter table leaderboard_private.account_bans enable row level security;
revoke all on leaderboard_private.account_bans from public, anon, authenticated;
create or replace function leaderboard_private.is_banned(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from leaderboard_private.account_bans where user_id=p_user)
$$;
revoke all on function leaderboard_private.is_banned(uuid) from public;
grant execute on function leaderboard_private.is_banned(uuid) to anon, authenticated;
create or replace function public.admin_set_account_ban(p_user uuid,p_banned boolean,p_reason text default '')
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_analytics_admin() then raise exception 'analytics admin required' using errcode='42501'; end if;
  if p_banned is null or p_user is null then raise exception 'account and decision required'; end if;
  if not exists(select 1 from public.profiles where id=p_user) then raise exception 'unknown account'; end if;
  if p_banned then
    insert into leaderboard_private.account_bans(user_id,banned_by,reason) values(p_user,auth.uid(),left(coalesce(p_reason,''),1000))
    on conflict(user_id) do nothing;
  else
    delete from leaderboard_private.account_bans where user_id=p_user;
  end if;
  return p_banned;
end $$;
revoke all on function public.admin_set_account_ban(uuid,boolean,text) from public,anon;
grant execute on function public.admin_set_account_ban(uuid,boolean,text) to authenticated;
create or replace function public.admin_account_bans()
returns table(user_id uuid,banned_at timestamptz,reason text) language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.is_analytics_admin() then raise exception 'analytics admin required' using errcode='42501'; end if;
  return query select b.user_id,b.banned_at,b.reason from leaderboard_private.account_bans b;
end $$;
revoke all on function public.admin_account_bans() from public,anon;
grant execute on function public.admin_account_bans() to authenticated;
create or replace function public.my_account_banned()
returns boolean language sql stable security definer set search_path='' as $$
  select leaderboard_private.is_banned(auth.uid())
$$;
revoke all on function public.my_account_banned() from public,anon;
grant execute on function public.my_account_banned() to authenticated;
create or replace function leaderboard_private.block_score_write()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if leaderboard_private.is_banned(new.user_id) then
    raise exception 'Leaderboard account ban: personal progress is still allowed' using errcode='42501';
  end if;
  return new;
end $$;
revoke all on function leaderboard_private.block_score_write() from public,anon,authenticated;
do $$
declare t text;
begin
  foreach t in array array['scores','daily_results','weekly_results','magma_storm_scores','shotgun_roulette_scores','trackbound_campaign_bests','trackbound_track_runs','score_submissions'] loop
    if to_regclass('public.'||t) is null then continue; end if;
    execute format('drop trigger if exists account_ban_block_score on public.%I',t);
    execute format('create trigger account_ban_block_score before insert or update on public.%I for each row execute function leaderboard_private.block_score_write()',t);
    execute format('drop policy if exists account_ban_hide_score on public.%I',t);
    execute format('create policy account_ban_hide_score on public.%I as restrictive for select to anon,authenticated using (not leaderboard_private.is_banned(user_id))',t);
  end loop;
end $$;
create or replace view public.leaderboard as
  select s.game,p.handle,s.value,s.updated_at from public.scores s join public.profiles p on p.id=s.user_id
  where not leaderboard_private.is_banned(s.user_id)
  union all
  select 'trackbound-career-pace'::text,career.handle,career.pace_bp,now() from public.trackbound_campaign_board() career
  where career.pace_bp is not null;
create or replace view public.daily_leaderboard as
  select d.challenge_id,p.handle,d.value,d.created_at from public.daily_results d join public.profiles p on p.id=d.user_id
  where not leaderboard_private.is_banned(d.user_id);
-- Preserve existing logic, permissions, and return types. Fail closed if expected definitions drift.
do $$
declare f text; old_def text; new_def text; a text; b text;
begin
  for f,a,b in select * from (values
    ('public.submit_score(text,bigint,boolean)','  select better,min_value,max_value into r','  if leaderboard_private.is_banned(uid) then return jsonb_build_object(''status'',''banned'',''best'',null); end if;'||chr(10)||'  select better,min_value,max_value into r'),
    ('public.weekly_board(text)','where e.id=p_event','where e.id=p_event and not leaderboard_private.is_banned(r.user_id)'),
    ('public.trackbound_campaign_board()','group by b.user_id','where not leaderboard_private.is_banned(b.user_id) group by b.user_id'),
    ('public.trackbound_tracks_list(integer)','where r.track_id = t.id','where r.track_id = t.id and not leaderboard_private.is_banned(r.user_id)'),
    ('public.publish_leaderboard_record()','user_id<>new.user_id and value>0','user_id<>new.user_id and not leaderboard_private.is_banned(user_id) and value>0'),
    ('public.my_badge_collection(text[],text)','o.user_id<>uid','o.user_id<>uid and not leaderboard_private.is_banned(o.user_id)')
  ) v(f,a,b) loop
    old_def:=pg_get_functiondef(f::regprocedure);
    if position(b in old_def)>0 then continue; end if;
    if position(a in old_def)=0 then raise exception 'account ban migration anchor missing: %',f; end if;
    new_def:=replace(old_def,a,b);
    execute new_def;
  end loop;
end $$;
-- Historical record announcements retain their rows, but are no longer public.
create or replace function leaderboard_private.handle_is_banned(p_handle text)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from leaderboard_private.account_bans b join public.profiles p on p.id=b.user_id where lower(p.handle)=lower(p_handle))
$$;
revoke all on function leaderboard_private.handle_is_banned(text) from public;
grant execute on function leaderboard_private.handle_is_banned(text) to anon,authenticated;
drop policy if exists account_ban_hide_record on public.leaderboard_record_events;
create policy account_ban_hide_record on public.leaderboard_record_events as restrictive for select to anon,authenticated using (not leaderboard_private.handle_is_banned(handle));
