-- Magma Storm multiplayer (1v1), on Bored Together's live rooms (bored_live): the same rooms,
-- codes, lobby, ready check and action log Shotgun Roulette's multiplayer uses.
-- NEEDS DANIEL. Not applied: run this in the Supabase SQL editor after
-- sql/shotgun_roulette_multiplayer.sql. Safe to run more than once.
--
-- The game opens its rooms with { unjoined: 'drop', cpus: 0, mode: 'ffa' } and two seats, so
-- `start` seats only the two players who joined and adds no CPUs. Until this runs, `create`
-- answers "Unknown game." and the game's Multiplayer panel says multiplayer isn't on yet.

-- 1. A live room may be a Magma Storm room.
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'bored_live.games'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%game%ashcrown%' loop
    execute format('alter table bored_live.games drop constraint %I', c.conname);
  end loop;
end $$;
alter table bored_live.games add constraint games_game_check check (game in ('ashcrown', 'shotgun-roulette', 'magma-storm'));

-- 2. bored_live.api's `create` accepts it, patched in place like the Shotgun Roulette migration.
do $$
declare
  body text;
  before text;
begin
  body := pg_get_functiondef('bored_live.api(text,jsonb)'::regprocedure);
  if position($q$not in ('ashcrown','shotgun-roulette','magma-storm')$q$ in body) > 0 then
    raise notice 'bored_live.api already accepts Magma Storm.';
    return;
  end if;
  before := body;
  body := replace(body,
    $q$not in ('ashcrown','shotgun-roulette')$q$,
    $q$not in ('ashcrown','shotgun-roulette','magma-storm')$q$);
  if body = before then
    raise exception 'bored_live.api did not look as expected; run sql/shotgun_roulette_multiplayer.sql first.';
  end if;
  execute body;
end $$;
