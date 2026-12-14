-- Adds a monthly playtime series to the Wrapped recap so the page can draw a
-- chart instead of one number. Same function, same access: the caller's own
-- aggregates only.
create or replace function public.wrapped_recap_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  viewer uuid := auth.uid();
  recap jsonb;
begin
  if viewer is null then
    raise exception 'Sign in to see your Wrapped' using errcode = '42501';
  end if;

  with mine as materialized (
    select e.session_id, e.game, e.received_at, e.active_ms
    from public.play_events e
    where e.user_id = viewer
  ), per_game as (
    select game, sum(active_ms)::bigint as ms, count(distinct session_id)::int as sessions
    from mine group by game
  ), game_tops as (
    select game, ms, sessions,
      row_number() over (order by ms desc, sessions desc, game) as ms_rank,
      row_number() over (order by sessions desc, ms desc, game) as session_rank
    from per_game
  ), me_sessions as (
    select session_id, min(received_at) as first_at, sum(active_ms)::bigint as ms
    from mine group by session_id
  ), longest as (
    select s.ms,
      (select m.game from mine m where m.session_id = s.session_id
        group by m.game order by sum(m.active_ms) desc, m.game limit 1) as game
    from me_sessions s order by s.ms desc, s.first_at limit 1
  ), totals as (
    select coalesce(sum(active_ms),0)::bigint as active_ms,
      count(distinct session_id)::int as sessions,
      count(distinct game)::int as games,
      count(distinct (received_at at time zone 'America/Detroit')::date)::int as days,
      min(received_at) as first_at, max(received_at) as last_at
    from mine
  ), by_month as (
    select extract(month from (received_at at time zone 'America/Detroit'))::int as m,
      sum(active_ms)::bigint as ms
    from mine group by 1
  ), everyone as materialized (
    select e.user_id, sum(e.active_ms)::bigint as ms
    from public.play_events e
    where e.user_id is not null
      and not exists (select 1 from public.analytics_admins a where a.user_id = e.user_id)
    group by e.user_id
  ), community as (
    select coalesce(sum(e.active_ms),0)::bigint as active_ms
    from public.play_events e
    where e.user_id is not null
      and not exists (select 1 from public.analytics_admins a where a.user_id = e.user_id)
  ), community_top as (
    select e.game
    from public.play_events e
    where e.user_id is not null
      and not exists (select 1 from public.analytics_admins a where a.user_id = e.user_id)
    group by e.game order by sum(e.active_ms) desc, e.game limit 1
  ), my_scores as (
    select s.game, s.value from public.scores s where s.user_id = viewer
  ), board as (
    select g.game,
      (select count(*) from public.scores o where o.game = g.game
        and (case when r.better = 'low' then o.value < g.value else o.value > g.value end)) + 1 as rank,
      (select count(*) from public.scores o where o.game = g.game) as players
    from my_scores g join public.score_rules r on r.game = g.game
  ), board_top as (
    select * from board order by rank, players desc, game limit 4
  ), badge_holders as (
    select b.badge, count(distinct c.user_id)::int as holders
    from public.player_badge_collections c, unnest(c.owned) as b(badge)
    group by b.badge
  ), my_badges as (
    select distinct b.badge, coalesce(h.holders,1) as holders
    from public.player_badge_collections c, unnest(c.owned) as b(badge)
    left join badge_holders h on h.badge = b.badge
    where c.user_id = viewer
  )
  select jsonb_build_object(
    'year', extract(year from (now() at time zone 'America/Detroit'))::int,
    'asOf', now(),
    'handle', coalesce((select handle from public.profiles where id = viewer), 'player'),
    'joined', (select created_at from public.profiles where id = viewer),
    'activeMs', t.active_ms,
    'sessions', t.sessions,
    'gamesPlayed', t.games,
    'activeDays', t.days,
    'firstRecorded', t.first_at,
    'lastRecorded', t.last_at,
    'topGames', (select coalesce(jsonb_agg(jsonb_build_object('game',game,'ms',ms,'sessions',sessions)
      order by ms desc, sessions desc, game),'[]'::jsonb) from game_tops where ms_rank <= 5),
    'favoriteBySessions', (select jsonb_build_object('game',game,'sessions',sessions,'ms',ms)
      from game_tops where session_rank = 1),
    'longest', (select jsonb_build_object('game',game,'ms',ms) from longest),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', g.m, 'ms', coalesce(b.ms,0)) order by g.m),'[]'::jsonb)
      from generate_series(1,12) as g(m) left join by_month b on b.m = g.m),
    'accountRank', (select count(*) + 1 from everyone where ms > t.active_ms),
    'accountCount', (select count(*) from everyone),
    'scores', (select count(*) from my_scores),
    'leaderboards', (select coalesce(jsonb_agg(jsonb_build_object('game',game,'rank',rank,'players',players)
      order by rank, players desc, game),'[]'::jsonb) from board_top),
    'badges', (select coalesce(jsonb_agg(jsonb_build_object('badge',badge,'holders',holders)
      order by holders, badge),'[]'::jsonb) from my_badges),
    'daily', (select count(*)::int from public.daily_results d where d.user_id = viewer),
    'weekly', (select count(*)::int from public.weekly_results w where w.user_id = viewer),
    'community', jsonb_build_object(
      'activeMs', c.active_ms,
      'accounts', (select count(*)::int from public.profiles),
      'topGames', (select coalesce(jsonb_build_array(jsonb_build_object('game',game)),'[]'::jsonb) from community_top))
  ) into recap
  from totals t, community c;

  return recap;
end;
$function$;

revoke all on function public.wrapped_recap_v1() from public, anon;
grant execute on function public.wrapped_recap_v1() to authenticated;
