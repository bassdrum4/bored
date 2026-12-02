-- Retain the entire Trackmania points tie at the top-three cutoff.
-- The client resolves it using pace only when the entire tied group has pace.
do $leaderboard_top_ties$
begin
  if to_regclass('public.leaderboard') is not null
     and to_regclass('public.score_rules') is not null then
    execute $view$
      create or replace view public.leaderboard_top as
      with ranked as (
        select l.game, l.handle, l.value,
          row_number() over (
            partition by l.game
            order by
              case when r.better = 'low' then l.value end asc nulls last,
              case when coalesce(r.better, 'high') <> 'low' then l.value end desc nulls last,
              lower(l.handle) asc
          ) as place,
          rank() over (
            partition by l.game
            order by
              case when r.better = 'low' then l.value end asc nulls last,
              case when coalesce(r.better, 'high') <> 'low' then l.value end desc nulls last
          ) as score_place
        from public.leaderboard l
        left join public.score_rules r on r.game = l.game
        where l.value > 0 and l.handle is not null
      ), candidates as (
        select game, handle, value from ranked
        where (game = 'trackbound' and score_place <= 3)
           or (game <> 'trackbound' and place <= 3)
      )
      select game, handle, value from candidates
      union
      select 'trackbound-career-pace'::text as game, l.handle, l.value
      from public.leaderboard l
      where l.game = 'trackbound-career-pace'
        and lower(l.handle) in (
          select lower(t.handle) from candidates t where t.game = 'trackbound'
        )
    $view$;
    execute 'grant select on public.leaderboard_top to anon, authenticated';
  end if;
end
$leaderboard_top_ties$;
