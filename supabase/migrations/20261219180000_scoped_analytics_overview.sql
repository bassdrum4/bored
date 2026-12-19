-- Scoped analytics can combine all games granted to the viewer, keep 180 days
-- of play history, and show a site-wide aggregate overview without exposing
-- another game's detail or any player identity.
begin;

create or replace function public.game_analytics_v1(p_game text, p_from date, p_through date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  viewer_id uuid := (select auth.uid());
  start_at timestamptz;
  end_at timestamptz;
  target_games text[];
  report jsonb;
begin
  if viewer_id is null then
    raise exception 'Game analytics access required' using errcode = '42501';
  end if;

  if p_game = 'all' then
    select array_agg(r.game order by r.game) into target_games
    from public.game_analytics_readers r
    where r.user_id = viewer_id;
  elsif p_game is null or not exists (
    select 1 from public.game_analytics_readers r
    where r.user_id = viewer_id and r.game = p_game
  ) then
    raise exception 'Game analytics access required' using errcode = '42501';
  else
    target_games := array[p_game];
  end if;

  if coalesce(array_length(target_games, 1), 0) = 0 then
    raise exception 'Game analytics access required' using errcode = '42501';
  end if;

  if p_from is null or p_through is null
     or p_from > p_through
     or p_through - p_from > 179 then
    raise exception 'Choose an inclusive date range of 1 to 180 days'
      using errcode = '22023';
  end if;
  start_at := p_from::timestamp at time zone 'America/Detroit';
  end_at := (p_through + 1)::timestamp at time zone 'America/Detroit';

  with admin_browsers as materialized (
    select distinct e.visitor_id
    from public.play_events e
    join public.analytics_admins a on a.user_id = e.user_id
    where e.visitor_id is not null
  ), filtered as materialized (
    select e.*
    from public.play_events e
    where e.game = any(target_games)
      and e.received_at >= start_at and e.received_at < end_at
      and not exists (
        select 1 from public.analytics_admins a where a.user_id = e.user_id
      )
      and not exists (
        select 1 from admin_browsers a where a.visitor_id = e.visitor_id
      )
  ), sessions as materialized (
    select e.session_id, e.game, e.user_id,
      coalesce('u:' || e.user_id::text, 'v:' || max(e.visitor_id::text), 's:' || e.session_id::text) as identity_key,
      min(e.received_at) as first_at,
      sum(e.active_ms) as active_ms,
      sum(e.visible_ms) as visible_ms,
      count(*) filter (where e.kind = 'error') as errors,
      bool_or(e.kind = 'end') as ended,
      bool_or(e.kind = 'daily_complete'
        or e.details @> '{"round_finished": true}'::jsonb) as completed
    from filtered e group by e.session_id, e.game, e.user_id
  ), daily as (
    select (first_at at time zone 'America/Detroit')::date as day,
      count(*) as sessions,
      count(distinct identity_key) as players,
      coalesce(sum(active_ms),0) as active_ms,
      coalesce(sum(errors),0) as errors
    from sessions group by 1
  ), by_game as (
    select s.game,
      count(*)::int as sessions,
      count(distinct s.identity_key)::int as estimated_players,
      count(distinct s.user_id)::int as signed_in_accounts,
      coalesce(sum(s.active_ms),0) as active_ms,
      (count(*) filter (where s.active_ms >= 60000 or s.completed))::int as engaged_sessions,
      (count(*) filter (where s.completed))::int as completed_sessions,
      coalesce(sum(s.errors),0)::int as errors
    from sessions s group by s.game
  ), sources as (
    select coalesce(nullif(left(e.details->>'source',60),''),'Unknown') as label,
      count(*) as launches
    from filtered e where e.kind='start' group by 1
  ), actions as (
    select e.kind as label, count(*) as events
    from filtered e group by e.kind
  ), discovery as (
    select e.kind as label, sum(case when e.kind='favorite_change' and e.details->>'count' ~ '^[1-9][0-9]{0,5}$' then (e.details->>'count')::integer else 1 end) as events
    from public.product_events e
    where e.game = any(target_games)
      and e.received_at >= start_at and e.received_at < end_at
      and not exists (select 1 from public.analytics_admins a where a.user_id=e.user_id)
      and not exists (select 1 from admin_browsers a where a.visitor_id=e.visitor_id)
    group by e.kind
  )
  select jsonb_build_object(
    'game',p_game,'from',p_from,'through',p_through,
    'totals',jsonb_build_object(
      'sessions',(select count(*) from sessions),
      'estimatedPlayers',(select count(distinct identity_key) from sessions),
      'signedInAccounts',(select count(distinct user_id) from sessions),
      'guestSessions',(select count(*) from sessions where user_id is null),
      'activeMs',(select coalesce(sum(active_ms),0) from sessions),
      'visibleMs',(select coalesce(sum(visible_ms),0) from sessions),
      'engagedSessions',(select count(*) from sessions where active_ms >= 60000 or completed),
      'completedSessions',(select count(*) from sessions where completed),
      'endedSessions',(select count(*) from sessions where ended),
      'errors',(select coalesce(sum(errors),0) from sessions)
    ),
    'games',(select coalesce(jsonb_agg(jsonb_build_object(
       'game',game,'sessions',sessions,'estimatedPlayers',estimated_players,
       'signedInAccounts',signed_in_accounts,'activeMs',active_ms,
       'engagedSessions',engaged_sessions,'completedSessions',completed_sessions,'errors',errors
    ) order by active_ms desc, sessions desc, game),'[]'::jsonb) from by_game),
    'daily',(select coalesce(jsonb_agg(jsonb_build_object(
       'date',day,'sessions',sessions,'players',players,'activeMs',active_ms,'errors',errors
    ) order by day),'[]'::jsonb) from daily),
    'sources',(select coalesce(jsonb_agg(jsonb_build_object(
       'label',label,'count',launches
    ) order by launches desc),'[]'::jsonb) from sources),
    'actions',(select coalesce(jsonb_agg(jsonb_build_object(
       'label',label,'count',events
    ) order by events desc),'[]'::jsonb) from actions),
    'discovery',(select coalesce(jsonb_agg(jsonb_build_object(
       'label',label,'count',events
    ) order by events desc),'[]'::jsonb) from discovery)
  ) into report;
  return report;
end;
$function$;

revoke all on function public.game_analytics_v1(text,date,date) from public,anon,authenticated;
grant execute on function public.game_analytics_v1(text,date,date) to authenticated;
alter function public.game_analytics_v1(text,date,date) set work_mem = '8MB';
comment on function public.game_analytics_v1(text,date,date) is
  'Aggregated read-only activity for one granted game, or all granted games with p_game = all.';

-- Site-wide aggregate over the last 180 days of retained play events. Any
-- account with analytics access may read totals and daily trends; other games'
-- individual breakdowns, raw events and player identities stay private.
create or replace function public.site_analytics_v1(p_from date, p_through date)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $function$
declare
  viewer_id uuid := (select auth.uid());
  start_at timestamptz;
  end_at timestamptz;
  prev_from date;
  prev_through date;
  prev_start timestamptz;
  report jsonb;
begin
  if viewer_id is null or not (
    exists (select 1 from public.analytics_admins a where a.user_id = viewer_id)
    or exists (select 1 from public.game_analytics_readers r where r.user_id = viewer_id)
    or bored_creator_private.is_creator()
  ) then
    raise exception 'Analytics access required' using errcode = '42501';
  end if;

  if p_from is null or p_through is null
     or p_from > p_through
     or p_through - p_from > 179 then
    raise exception 'Choose an inclusive date range of 1 to 180 days'
      using errcode = '22023';
  end if;
  start_at := p_from::timestamp at time zone 'America/Detroit';
  end_at := (p_through + 1)::timestamp at time zone 'America/Detroit';
  prev_from := p_from - (p_through - p_from + 1);
  prev_through := p_from - 1;
  prev_start := prev_from::timestamp at time zone 'America/Detroit';

  with admin_ids as materialized (
    select user_id from public.analytics_admins
  ), admin_browsers as materialized (
    select distinct visitor_id from (
      select visitor_id from public.play_events where user_id in (select user_id from admin_ids)
      union all select visitor_id from public.f14_flight_events where user_id in (select user_id from admin_ids)
      union all select visitor_id from public.product_events where user_id in (select user_id from admin_ids)
      union all select visitor_id from public.feedback_entries where user_id in (select user_id from admin_ids)
    ) b where visitor_id is not null
  ), site_events as materialized (
    select session_id,user_id,visitor_id,game,kind,received_at,active_ms,visible_ms,details
    from public.play_events e
    where e.received_at < end_at
      and (e.user_id is null or e.user_id not in (select user_id from admin_ids))
      and (e.visitor_id is null or e.visitor_id not in (select visitor_id from admin_browsers))
    union all
    select session_id,user_id,visitor_id,'f-14'::text as game,kind,received_at,active_ms,visible_ms,details
    from public.f14_flight_events e
    where e.received_at < end_at
      and (e.user_id is null or e.user_id not in (select user_id from admin_ids))
      and (e.visitor_id is null or e.visitor_id not in (select visitor_id from admin_browsers))
  ), all_sessions as materialized (
    select e.session_id, e.game,
      max(e.user_id::text) as user_key,
      coalesce('u:' || max(e.user_id::text), 'v:' || max(e.visitor_id::text), 's:' || e.session_id::text) as identity_key,
      min(e.received_at) as first_at
    from site_events e group by e.session_id, e.game
  ), first_days as materialized (
    select identity_key, min((first_at at time zone 'America/Detroit')::date) as first_day
    from all_sessions group by identity_key
  ), range_events as materialized (
    select * from site_events where received_at >= start_at and received_at < end_at
  ), prev_events as materialized (
    select * from site_events where received_at >= prev_start and received_at < start_at
  ), range_sessions as materialized (
    select e.session_id, e.game,
      max(e.user_id::text) as user_key,
      coalesce('u:' || max(e.user_id::text), 'v:' || max(e.visitor_id::text), 's:' || e.session_id::text) as identity_key,
      min(e.received_at) as first_at, max(e.received_at) as last_at,
      coalesce(sum(e.active_ms),0)::bigint as active_ms,
      coalesce(sum(e.visible_ms),0)::bigint as visible_ms,
      (count(*) filter (where e.kind='error'))::int as errors,
      bool_or(e.kind='start') as started,
      bool_or(e.kind='end') as ended,
      bool_or(e.kind='daily_complete' or e.details @> '{"round_finished": true}'::jsonb) as completed
    from range_events e group by e.session_id, e.game
  ), prev_sessions as materialized (
    select e.session_id, e.game,
      coalesce('u:' || max(e.user_id::text), 'v:' || max(e.visitor_id::text), 's:' || e.session_id::text) as identity_key,
      coalesce(sum(e.active_ms),0)::bigint as active_ms,
      bool_or(e.kind='start') as started
    from prev_events e group by e.session_id, e.game
  ), daily as materialized (
    select (s.first_at at time zone 'America/Detroit')::date as day,
      count(*)::int as sessions,
      count(distinct s.identity_key)::int as players,
      (count(distinct s.identity_key) filter (where f.first_day = (s.first_at at time zone 'America/Detroit')::date))::int as new_players,
      (count(distinct s.identity_key) filter (where f.first_day < (s.first_at at time zone 'America/Detroit')::date))::int as returning_players,
      coalesce(sum(s.active_ms),0) as active_ms,
      coalesce(sum(s.errors),0)::int as errors
    from range_sessions s
    join first_days f using(identity_key)
    group by 1
  ), hourly as (
    select to_char(s.first_at at time zone 'America/Detroit','HH24') as hour,
      count(*)::int as sessions,
      count(distinct s.identity_key)::int as players
    from range_sessions s group by 1
  ), peak_day as (
    select day, players, sessions from daily order by players desc, sessions desc, day limit 1
  ), peak_hour as (
    select hour, players, sessions from hourly order by players desc, sessions desc, hour limit 1
  ), bounds as (
    select first_at as at, 1 as delta from range_sessions
    union all
    select last_at as at, -1 as delta from range_sessions
  ), sweep as (
    select sum(delta) over (order by at, delta desc rows between unbounded preceding and current row)::int as active
    from bounds
  )
  select jsonb_build_object(
    'from',p_from,'through',p_through,
    'totals',jsonb_build_object(
      'sessions',(select count(*) from range_sessions),
      'estimatedPlayers',(select count(distinct identity_key) from range_sessions),
      'newPlayers',(select count(distinct s.identity_key) from range_sessions s join first_days f using(identity_key) where f.first_day >= p_from),
      'returningPlayers',(select count(distinct s.identity_key) from range_sessions s join first_days f using(identity_key) where f.first_day < p_from),
      'signedInAccounts',(select count(distinct user_key) from range_sessions),
      'guestSessions',(select count(*) from range_sessions where user_key is null),
      'launches',(select count(*) from range_sessions where started),
      'gamesPlayed',(select count(distinct game) from range_sessions),
      'activeMs',(select coalesce(sum(active_ms),0) from range_sessions),
      'visibleMs',(select coalesce(sum(visible_ms),0) from range_sessions),
      'engagedSessions',(select count(*) from range_sessions where active_ms >= 60000 or completed),
      'completedSessions',(select count(*) from range_sessions where completed),
      'errors',(select coalesce(sum(errors),0) from range_sessions)
    ),
    'previous',jsonb_build_object(
      'from',prev_from,'through',prev_through,
      'estimatedPlayers',(select count(distinct identity_key) from prev_sessions),
      'sessions',(select count(*) from prev_sessions),
      'launches',(select count(*) from prev_sessions where started),
      'activeMs',(select coalesce(sum(active_ms),0) from prev_sessions)
    ),
    'peaks',jsonb_build_object(
      'day',coalesce((select jsonb_build_object('date',day,'players',players,'sessions',sessions) from peak_day),'null'::jsonb),
      'hour',coalesce((select jsonb_build_object('hour',hour,'players',players,'sessions',sessions) from peak_hour),'null'::jsonb),
      'concurrentSessions',coalesce((select max(active) from sweep),0)
    ),
    'daily',(select coalesce(jsonb_agg(jsonb_build_object(
       'date',day,'players',players,'newPlayers',new_players,'returningPlayers',returning_players,
       'sessions',sessions,'activeMs',active_ms,'errors',errors
    ) order by day),'[]'::jsonb) from daily)
  ) into report;
  return report;
end;
$function$;

revoke all on function public.site_analytics_v1(date,date) from public,anon,authenticated;
grant execute on function public.site_analytics_v1(date,date) to authenticated;
alter function public.site_analytics_v1(date,date) set work_mem = '8MB';
comment on function public.site_analytics_v1(date,date) is
  'Aggregate site-wide play stats for analytics readers; no per-game detail or player identities.';

notify pgrst, 'reload schema';
commit;
