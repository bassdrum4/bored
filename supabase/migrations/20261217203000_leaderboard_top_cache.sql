-- leaderboard_top becomes a small cached table refreshed once a minute.
-- Keep the live query private, copy its result into a small public table, and
-- let the public view read that table. Columns and grants stay the same.
create or replace function leaderboard_private.leaderboard_top_live_rows()
returns table(game text, handle text, value bigint, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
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
$$;
revoke all on function leaderboard_private.leaderboard_top_live_rows() from public, anon, authenticated;
revoke all on function leaderboard_private.leaderboard_top_live_rows() from service_role;

create table if not exists public.leaderboard_top_cache (
  game text not null,
  handle text not null,
  value bigint not null,
  updated_at timestamptz not null
);
alter table public.leaderboard_top_cache enable row level security;
drop policy if exists leaderboard_top_cache_read on public.leaderboard_top_cache;
create policy leaderboard_top_cache_read on public.leaderboard_top_cache
  for select to anon, authenticated using (true);
revoke all on public.leaderboard_top_cache from public, anon, authenticated;
grant select on public.leaderboard_top_cache to anon, authenticated, service_role;

create or replace function public.refresh_leaderboard_top()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not pg_try_advisory_xact_lock(pg_catalog.hashtextextended('refresh_leaderboard_top', 0)) then
    return 0;
  end if;
  delete from public.leaderboard_top_cache;
  insert into public.leaderboard_top_cache (game, handle, value, updated_at)
  select game, handle, value, updated_at
  from leaderboard_private.leaderboard_top_live_rows();
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.refresh_leaderboard_top() from public, anon, authenticated;
grant execute on function public.refresh_leaderboard_top() to service_role;

drop view if exists public.leaderboard_top;
create view public.leaderboard_top as
select game, handle, value, updated_at from public.leaderboard_top_cache;
revoke all on public.leaderboard_top from public, anon, authenticated;
grant select on public.leaderboard_top to anon, authenticated, service_role;

select public.refresh_leaderboard_top();

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'refresh-leaderboard-top') then
      perform cron.unschedule((select jobid from cron.job where jobname = 'refresh-leaderboard-top' limit 1));
    end if;
    perform cron.schedule('refresh-leaderboard-top', '* * * * *', 'select public.refresh_leaderboard_top()');
  end if;
end $$;

notify pgrst, 'reload schema';
