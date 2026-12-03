-- Keep Vettel's analytics scoped to all eight creator titles.
alter table public.game_analytics_readers
  drop constraint if exists game_analytics_readers_game_check,
  add constraint game_analytics_readers_game_check
    check (game in ('ashcrown','pokedoku','poke-idle','poke-gacha','thornfjord','pulse-runner','iron-tide','skatepark3d','relic-song','shotgun-roulette','magma-storm','poke-center'));

insert into public.game_analytics_readers(user_id, game)
select p.id, g.game from public.profiles p
cross join (values ('relic-song'),('shotgun-roulette'),('magma-storm'),('poke-center')) as g(game)
where p.handle = 'PenguinV360'
on conflict (user_id, game) do nothing;

delete from public.analytics_admins a using public.profiles p
where a.user_id=p.id and p.handle='PenguinV360';

notify pgrst,'reload schema';
