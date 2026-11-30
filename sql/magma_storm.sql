-- Magma Storm scores (Quick Play against Heatran / Mega Heatran).
-- Not applied yet: run this in the Supabase SQL editor, after sql/casino_cap.sql.
-- Clients can never insert or change rows directly. The only way in is
-- submit_magma_storm below, which re-checks every number on the server.
--
-- One row per finished real game: its net chips, a loss as -bet. The leaderboard
-- ranks the sum per mode; the shared casino cap (casino_daily_net) counts it.

create table if not exists public.magma_storm_scores (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users (id) on delete cascade,
  mode        text not null check (mode in ('normal', 'hard')),
  coins_won   integer not null default 0 check (coins_won >= -500),
  best_streak integer not null default 0 check (best_streak >= 0),
  created_at  timestamptz not null default now()
);

create index if not exists magma_storm_scores_mode_coins_idx
  on public.magma_storm_scores (mode, coins_won desc, created_at);
create index if not exists magma_storm_scores_user_idx
  on public.magma_storm_scores (user_id, created_at);

alter table public.magma_storm_scores enable row level security;

drop policy if exists "magma storm scores are public" on public.magma_storm_scores;
create policy "magma storm scores are public"
  on public.magma_storm_scores for select
  to anon, authenticated
  using (true);

revoke all on public.magma_storm_scores from anon, authenticated;
grant select on public.magma_storm_scores to anon, authenticated;

-- Server-checked submissions, the same limits as Shotgun Roulette: a win nets at
-- most 400 on Normal (500 x 1.8 - 500) and 1,000 on Hard (500 x 3 - 500), a loss
-- at most -500, the day's net across both casino games stays under 3,000, a streak
-- grows by at most one game per row, and at most 100 games a day (a game is minutes long).
create or replace function public.submit_magma_storm(p_mode text, p_coins_won integer, p_best_streak integer)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  uid uuid := auth.uid();
  day_start timestamptz := date_trunc('day', now() at time zone 'America/Detroit') at time zone 'America/Detroit';
  day_rows integer;
  mode_rows integer;
  most_won integer := case p_mode when 'hard' then 1000 else 400 end;
begin
  if uid is null then raise exception 'sign in to post a score'; end if;
  if p_mode is null or p_mode not in ('normal', 'hard') then raise exception 'unknown mode'; end if;
  if p_coins_won is null or p_coins_won < -500 or p_coins_won > most_won then
    raise exception 'coins_won is out of range';
  end if;
  if p_best_streak is null or p_best_streak < 0 then raise exception 'best_streak is out of range'; end if;

  -- The same lock key as submit_shotgun_roulette: one cap, so one queue per player
  -- across both tables, and two tabs cannot both slip under it.
  perform pg_advisory_xact_lock(hashtext('shotgun_roulette:' || uid::text));

  select count(*) into day_rows from magma_storm_scores where user_id = uid and created_at >= day_start;
  if day_rows >= 100 then raise exception 'too many games today'; end if;
  if p_coins_won > 0 and public.casino_daily_net(uid) + p_coins_won > 3000 then raise exception 'over the daily win cap'; end if;

  select count(*) into mode_rows from magma_storm_scores where user_id = uid and mode = p_mode;
  if p_best_streak > mode_rows + 1 then raise exception 'best_streak is out of range'; end if;

  insert into magma_storm_scores (user_id, mode, coins_won, best_streak)
  values (uid, p_mode, p_coins_won, p_best_streak);
end;
$function$;

revoke all on function public.submit_magma_storm(text, integer, integer) from public, anon;
grant execute on function public.submit_magma_storm(text, integer, integer) to authenticated;

-- The board: top 10 players in a mode by net chips won, with their display name.
create or replace function public.magma_storm_top(p_mode text)
returns table (handle text, coins_won bigint, best_streak integer, games bigint)
language sql
stable
security definer
set search_path = public
as $function$
  select coalesce(p.handle, 'unnamed'), sum(s.coins_won), max(s.best_streak), count(*)
    from magma_storm_scores s
    left join profiles p on p.id = s.user_id
   where s.mode = p_mode
   group by s.user_id, p.handle
   order by 2 desc, 3 desc, 4 asc
   limit 10;
$function$;

revoke all on function public.magma_storm_top(text) from public;
grant execute on function public.magma_storm_top(text) to anon, authenticated;
