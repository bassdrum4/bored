-- Skatepark 3D: the game's author reads its aggregated activity on
-- src/civ-lite-analytics.html, the same scoped grant Thornfjord and Pulse
-- Runner already give that account. A reader sees only the games listed in
-- public.game_analytics_readers, not site administration, and their own play
-- in those games stays out of the reports and the public popularity ranking.
begin;

-- 1. The entitlement table now accepts Skatepark 3D alongside the other
-- scoped games. Keep every existing value so current grants stay valid.
alter table public.game_analytics_readers
  drop constraint if exists game_analytics_readers_game_check,
  add constraint game_analytics_readers_game_check
    check (game in ('ashcrown','pokedoku','poke-idle','poke-gacha','thornfjord','pulse-runner','iron-tide','skatepark3d'));

-- 2. Grant it to the account that already reads Carston's other two games.
-- Keyed by handle so the grant is a no-op on any database without that account.
insert into public.game_analytics_readers(user_id, game)
select p.id, 'skatepark3d'
from public.profiles p
where p.handle = 'Joe_swole'
on conflict (user_id, game) do nothing;

notify pgrst,'reload schema';
commit;
