-- Leaderboard ties go to whoever recorded the tied score first. The leaderboard
-- view already carries updated_at; expose it on leaderboard_top too and order
-- each board's places by it after the score. Also keep updated_at fixed while a
-- repeated submission leaves the stored value unchanged.
begin;

create or replace function public.keep_score_value_time()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.value is not distinct from old.value then
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
revoke all on function public.keep_score_value_time() from public, anon, authenticated;
drop trigger if exists score_value_time on public.scores;
create trigger score_value_time before update on public.scores
  for each row execute function public.keep_score_value_time();

drop view if exists public.leaderboard_top;

create view public.leaderboard_top as
with board as materialized (
  select leaderboard.game, leaderboard.handle, leaderboard.value, leaderboard.updated_at
  from public.leaderboard
  where leaderboard.value > 0 and leaderboard.handle is not null
), pace as (
  select lower(btrim(board.handle)) as player, min(board.value) as pace
  from board
  where board.game = 'trackbound-career-pace'::text
  group by lower(btrim(board.handle))
), ranked as (
  select l.game, l.handle, l.value, l.updated_at,
    row_number() over (partition by l.game order by
      case when r.better = 'low'::text then l.value else null::bigint end,
      case when coalesce(r.better, 'high'::text) <> 'low'::text then l.value else null::bigint end desc nulls last,
      l.updated_at asc nulls last,
      lower(l.handle)) as place,
    rank() over (partition by l.game order by p.pace,
      case when p.pace is null then l.value else null::bigint end desc nulls last) as pace_place
  from board l
  left join public.score_rules r on r.game = l.game
  left join pace p on l.game = 'trackbound'::text and p.player = lower(btrim(l.handle))
  where l.game <> 'trackbound-career-pace'::text
), candidates as (
  select ranked.game, ranked.handle, ranked.value, ranked.updated_at
  from ranked
  where (ranked.game = 'trackbound'::text and ranked.pace_place <= 3)
     or (ranked.game <> 'trackbound'::text and ranked.place <= 3)
)
select candidates.game, candidates.handle, candidates.value, candidates.updated_at
from candidates
union all
select b.game, b.handle, b.value, b.updated_at
from board b
where b.game = 'trackbound-career-pace'::text
  and exists (select 1 from candidates c
    where c.game = 'trackbound'::text
      and lower(btrim(c.handle)) = lower(btrim(b.handle)));

revoke insert, update, delete, truncate, references, trigger
  on public.leaderboard, public.leaderboard_top from anon, authenticated;
grant select on public.leaderboard, public.leaderboard_top to anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;
