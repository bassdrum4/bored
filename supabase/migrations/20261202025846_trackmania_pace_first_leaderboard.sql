-- Rank verified complete campaigns by pace, then unfinished careers by points.
-- Keep ties at the Trackmania cutoff so the client can show shared leaders.
do $trackmania_pace_first$
begin
  if to_regclass('public.leaderboard') is not null
     and to_regclass('public.score_rules') is not null then
    execute $view$
      create or replace view public.leaderboard_top as
      with board as materialized (
        select game, handle, value from public.leaderboard
        where value > 0 and handle is not null
      ), pace as (
        select lower(trim(handle)) as player, min(value) as pace
        from board where game = 'trackbound-career-pace' group by 1
      ), ranked as (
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
            order by p.pace asc nulls last,
              case when p.pace is null then l.value end desc nulls last
          ) as pace_place
        from board l
        left join public.score_rules r on r.game = l.game
        left join pace p on l.game = 'trackbound' and p.player = lower(trim(l.handle))
        where l.game <> 'trackbound-career-pace'
      ), candidates as (
        select game, handle, value from ranked
        where (game = 'trackbound' and pace_place <= 3)
           or (game <> 'trackbound' and place <= 3)
      )
      select game, handle, value from candidates
      union all
      select b.game, b.handle, b.value from board b
      where b.game = 'trackbound-career-pace'
        and exists (select 1 from candidates c where c.game = 'trackbound'
                    and lower(trim(c.handle)) = lower(trim(b.handle)))
    $view$;
    execute 'grant select on public.leaderboard_top to anon, authenticated';
  end if;
end
$trackmania_pace_first$;
