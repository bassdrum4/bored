-- The Bored twin for the Wrapped slideshow: the account whose year looked most
-- like the caller's, matched on the games played rather than on scores. Shared
-- games come first, then the time both players put into them, so a friend who
-- played the same three games for hours beats a passing account that touched
-- thirty. Handles are already printed on the public boards and effects are the
-- same ones the hub uses; playtime and scores stay private, and only the count
-- of shared games and their names leave this function.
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
  ), theirs as (
    select e.user_id, e.game, sum(e.active_ms)::bigint as ms
    from public.play_events e
    where e.user_id is not null
      and e.user_id <> viewer
      and not exists (select 1 from public.analytics_admins a where a.user_id = e.user_id)
    group by e.user_id, e.game
  ), shared as (
    select t.user_id,
      count(*)::int as games,
      sum(least(t.ms, m.ms))::bigint as ms,
      jsonb_agg(jsonb_build_object('game', t.game) order by least(t.ms, m.ms) desc, t.game) as played
    from theirs t
    join mine m on m.game = t.game
    group by t.user_id
  ), ranked as (
    select s.user_id, s.games, s.ms, s.played, p.handle,
      row_number() over (order by s.games desc, s.ms desc, p.handle) as place
    from shared s
    join public.profiles p on p.id = s.user_id
    where coalesce(p.handle, '') <> ''
  )
  select jsonb_build_object(
    'handle', r.handle,
    'effect', coalesce(bb.style, case when bb.tier > 0 then 'tier' || bb.tier::text end),
    'games', r.games,
    'mine', (select count(*)::int from mine),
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
