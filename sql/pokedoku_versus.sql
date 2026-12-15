-- Pokédoku Versus (1v1 race), on Bored Together's live rooms (bored_live): the same rooms, codes,
-- lobby, ready check and action log Shotgun Roulette's multiplayer uses.
-- NEEDS DANIEL. Not applied: run this in the Supabase SQL editor after
-- sql/shotgun_roulette_multiplayer.sql. Safe to run more than once, before or after
-- sql/magma_storm_multiplayer.sql.
--
-- The game opens its rooms with { unjoined: 'drop', cpus: 0, mode: 'ffa' } and two seats. Until this
-- runs, `create` answers "Unknown game." and the game's Versus box says Versus isn't on yet.

-- 1. A live room may be a Pokédoku room (keeping every game already allowed).
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'bored_live.games'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) like '%game%ashcrown%' loop
    execute format('alter table bored_live.games drop constraint %I', c.conname);
  end loop;
end $$;
alter table bored_live.games add constraint games_game_check
  check (game in ('ashcrown', 'shotgun-roulette', 'magma-storm', 'pokedoku'));

-- 2. bored_live.api's `create` accepts it: add 'pokedoku' to its list of live games, in place.
do $$
declare
  body text;
  before text;
begin
  body := pg_get_functiondef('bored_live.api(text,jsonb)'::regprocedure);
  if body ~ $q$not in \('ashcrown','shotgun-roulette'[^)]*'pokedoku'$q$ then
    raise notice 'bored_live.api already accepts Pokédoku.';
    return;
  end if;
  before := body;
  body := regexp_replace(body, $q$not in \('ashcrown','shotgun-roulette'([^)]*)\)$q$, $q$not in ('ashcrown','shotgun-roulette'\1,'pokedoku')$q$);
  if body = before then
    raise exception 'bored_live.api did not look as expected; run sql/shotgun_roulette_multiplayer.sql first.';
  end if;
  execute body;
end $$;
