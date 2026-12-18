-- leaderboard_top_cache: refresh only the rows that changed.
--
-- The first version deleted every row and inserted every row each minute.
-- That made about 258 dead tuples per minute, so autovacuum ran on the table
-- about once a minute (1,046 times in 17 hours) and truncated it under an
-- AccessExclusiveLock. Readers of public.leaderboard_top waited on that lock.
--
-- Diff the live rows against the cache and touch only rows that were added,
-- removed or changed. The table keeps the same columns, grants and view.

create or replace function public.refresh_leaderboard_top()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not pg_try_advisory_xact_lock(pg_catalog.hashtextextended('refresh_leaderboard_top', 0)) then
    return 0;
  end if;
  with live as materialized (
    select game, handle, value, updated_at
    from leaderboard_private.leaderboard_top_live_rows()
  ), removed as (
    delete from public.leaderboard_top_cache c
    where not exists (
      select 1 from live l where l.game = c.game and l.handle = c.handle
    )
    returning 1
  ), updated as (
    update public.leaderboard_top_cache c
    set value = l.value, updated_at = l.updated_at
    from live l
    where l.game = c.game and l.handle = c.handle
      and (c.value is distinct from l.value or c.updated_at is distinct from l.updated_at)
    returning 1
  ), inserted as (
    insert into public.leaderboard_top_cache (game, handle, value, updated_at)
    select l.game, l.handle, l.value, l.updated_at
    from live l
    where not exists (
      select 1 from public.leaderboard_top_cache c where c.game = l.game and c.handle = l.handle
    )
    returning 1
  )
  select (select count(*) from removed)
       + (select count(*) from updated)
       + (select count(*) from inserted)
  into n;
  return n;
end $$;
revoke all on function public.refresh_leaderboard_top() from public, anon, authenticated;
grant execute on function public.refresh_leaderboard_top() to service_role;

-- Keep autovacuum from running on the cache every minute.
alter table public.leaderboard_top_cache set (
  autovacuum_vacuum_scale_factor = 0,
  autovacuum_vacuum_threshold = 500,
  autovacuum_vacuum_insert_scale_factor = 0,
  autovacuum_vacuum_insert_threshold = 500
);

-- The Supabase dashboard runs as postgres. Its function-definitions query
-- spills about 10 MB per call with the 2 MB default work_mem; give that role
-- 8 MB so the query stays in memory. App traffic uses other roles.
alter role postgres set work_mem = '8MB';

select public.refresh_leaderboard_top();
