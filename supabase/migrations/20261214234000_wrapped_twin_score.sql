-- The twin is one blended score, not a games count with a tie-break. Half of
-- the match is how much of your library you share (shared games over the games
-- either of you played), and half is how much of your time went to those same
-- games (shared time over the larger of the two totals). A player who touched
-- the same three games for hours now beats an account that brushed past ninety.
-- Scores and playtime numbers still stay private: only the percentage, the
-- count of shared games and their names leave this function.
create or replace function public.wrapped_twin_v1()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $function$
declare
  viewer uuid := auth.uid();
  twin jsonb;
begin
  if viewer is null then
    raise exception 'Sign in to see your Wrapped' using errcode = '42501';
  end if;

  with mine as (
    select e.game, sum(e.active_ms)::bigint as ms
    from public.play_events e
    where e.user_id = viewer
    group by e.game
  ), my_totals as (
    select coalesce(sum(ms), 0)::bigint as ms, count(*)::int as games from mine
  ), theirs as (
    select e.user_id, e.game, sum(e.active_ms)::bigint as ms
    from public.play_events e
    where e.user_id is not null
      and e.user_id <> viewer
      and not exists (select 1 from public.analytics_admins a where a.user_id = e.user_id)
    group by e.user_id, e.game
  ), their_totals as (
    select user_id, sum(ms)::bigint as ms, count(*)::int as games
    from theirs group by user_id
  ), shared as (
    select t.user_id,
      count(*)::int as games,
      sum(least(t.ms, m.ms))::bigint as ms,
      jsonb_agg(jsonb_build_object('game', t.game) order by least(t.ms, m.ms) desc, t.game) as played
    from theirs t
    join mine m on m.game = t.game
    group by t.user_id
  ), scored as (
    select s.user_id, s.games, s.ms, s.played,
      0.5 * (s.games::numeric / greatest(mt.games + tt.games - s.games, 1))
      + 0.5 * (s.ms::numeric / greatest(mt.ms, tt.ms, 1)) as score
    from shared s
    join their_totals tt on tt.user_id = s.user_id
    cross join my_totals mt
  ), ranked as (
    select sc.user_id, sc.games, sc.ms, sc.played, sc.score, p.handle,
      row_number() over (order by sc.score desc, sc.ms desc, p.handle) as place
    from scored sc
    join public.profiles p on p.id = sc.user_id
    where coalesce(p.handle, '') <> ''
  )
  select jsonb_build_object(
    'handle', r.handle,
    'effect', coalesce(bb.style, case when bb.tier > 0 then 'tier' || bb.tier::text end),
    'score', round(r.score * 100)::int,
    'games', r.games,
    'mine', (select games from my_totals),
    'shared', (select coalesce(jsonb_agg(part.value ->> 'game'), '[]'::jsonb)
      from (select value from jsonb_array_elements(r.played) limit 4) part)
  ) into twin
  from ranked r
  left join public.badge_display_board() bb on bb.handle = r.handle
  where r.place = 1;

  return twin;
end;
$function$;

revoke all on function public.wrapped_twin_v1() from public, anon;
grant execute on function public.wrapped_twin_v1() to authenticated;
