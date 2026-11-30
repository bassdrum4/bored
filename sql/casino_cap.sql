-- The casino's shared daily cap: one 3,000-chip limit on net Quick Play
-- winnings a day, across Shotgun Roulette and Magma Storm.
-- Not applied yet: run this in the Supabase SQL editor.
--
-- The hub keeps the same count in the wallet (casinoDailyNet in src/hub/casino.js);
-- this is the server's copy. submit_shotgun_roulette (sql/shotgun_roulette.sql) and
-- submit_magma_storm (sql/magma_storm.sql) both check casino_daily_net(uid) before a
-- winning row goes in. Only the Quick Play modes ('normal', 'hard') count, so Story
-- and Double or Nothing / Double-Down rows stay outside the cap.
--
-- Safe in any order and safe to run twice: a table that doesn't exist yet counts as 0.
-- After running it, re-run sql/shotgun_roulette.sql (its cap line calls this) and
-- sql/magma_storm.sql.
create or replace function public.casino_daily_net(p_user uuid)
returns integer
language plpgsql
stable
security definer
set search_path = public
as $function$
declare
  day_start timestamptz := date_trunc('day', now() at time zone 'America/Detroit') at time zone 'America/Detroit';
  total integer := 0;
  part integer;
begin
  if to_regclass('public.shotgun_roulette_scores') is not null then
    execute 'select coalesce(sum(coins_won), 0) from public.shotgun_roulette_scores
              where user_id = $1 and created_at >= $2 and mode in (''normal'', ''hard'')'
      into part using p_user, day_start;
    total := total + part;
  end if;
  if to_regclass('public.magma_storm_scores') is not null then
    execute 'select coalesce(sum(coins_won), 0) from public.magma_storm_scores
              where user_id = $1 and created_at >= $2 and mode in (''normal'', ''hard'')'
      into part using p_user, day_start;
    total := total + part;
  end if;
  return total;
end;
$function$;

-- Only the submit functions (security definer) call it; nobody reads another player's day.
revoke all on function public.casino_daily_net(uuid) from public, anon, authenticated;
