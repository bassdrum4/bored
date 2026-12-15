-- Roll out both timed arcade games together. Keep existing room types and the
-- established room RPC's authorization, locking, limits and grants.
do $migration$
declare
  api text := pg_get_functiondef('bored_live.api(text,jsonb)'::regprocedure);
  game_json text := pg_get_functiondef('bored_live.game_json(bored_live.games,uuid)'::regprocedure);
  previous_api text := api;
  previous_game_json text := game_json;
  allowed constant text := $sql$if coalesce(args->>'game','') not in ('ashcrown','shotgun-roulette','magma-storm','pokedoku') then raise exception 'Unknown game.'; end if;$sql$;
  action_old constant text := $sql$jsonb_agg(bored_live.action_json(x) order by x.seq)$sql$;
  action_new constant text := $sql$jsonb_agg((bored_live.action_json(x) || case when g.game in ('magma-storm','pokedoku') then jsonb_build_object('at',x.at) else '{}'::jsonb end) order by x.seq)$sql$;
  sync_end constant text := $sql$from bored_live.seats q left join bored_live.presence pr on pr.game_id=q.game_id and pr.user_id=q.user_id where q.game_id=gid));$sql$;
  sync_clock constant text := $sql$from bored_live.seats q left join bored_live.presence pr on pr.game_id=q.game_id and pr.user_id=q.user_id where q.game_id=gid))
   || case when g.game in ('magma-storm','pokedoku') then jsonb_build_object('server_now',clock_timestamp()) else '{}'::jsonb end;$sql$;
  game_old constant text := $sql$|| case when g.status='lobby' and g.code is not null$sql$;
  game_new constant text := $sql$|| case when g.game in ('magma-storm','pokedoku') then jsonb_build_object('server_now',statement_timestamp()) else '{}'::jsonb end
 || case when g.status='lobby' and g.code is not null$sql$;
  existing_check text;
begin
  select pg_get_constraintdef(oid) into existing_check from pg_constraint
    where conrelid='bored_live.games'::regclass and conname='games_game_check' and contype='c';
  if existing_check is null or existing_check not in (
    $sql$CHECK ((game = 'ashcrown'::text))$sql$,
    $sql$CHECK ((game = ANY (ARRAY['ashcrown'::text, 'shotgun-roulette'::text])))$sql$,
    $sql$CHECK ((game = ANY (ARRAY['ashcrown'::text, 'shotgun-roulette'::text, 'magma-storm'::text, 'pokedoku'::text])))$sql$
  ) then
    raise exception 'Unexpected live room game constraint; review before applying timed arcade rooms';
  end if;

  if strpos(api, allowed) = 0 then
    api := replace(api,
      $sql$if coalesce(args->>'game','') not in ('ashcrown','shotgun-roulette') then raise exception 'Unknown game.'; end if;$sql$,
      allowed);
    api := replace(api,
      $sql$if coalesce(args->>'game','')<>'ashcrown' then raise exception 'Unknown game.'; end if;$sql$,
      allowed);
    api := replace(api, $sql$values('ashcrown',u,cfg,cap)$sql$, $sql$values(args->>'game',u,cfg,cap)$sql$);
  end if;
  if strpos(api, action_new) = 0 then api := replace(api, action_old, action_new); end if;
  if strpos(api, sync_clock) = 0 then api := replace(api, sync_end, sync_clock); end if;
  if strpos(game_json, game_new) = 0 then game_json := replace(game_json, game_old, game_new); end if;

  if strpos(api, allowed) = 0 or strpos(api, $sql$values(args->>'game',u,cfg,cap)$sql$) = 0 or
     strpos(api, action_new) = 0 or strpos(api, sync_clock) = 0 or strpos(game_json, game_new) = 0 then
    raise exception 'Unexpected live room RPC definition; review before applying timed arcade rooms';
  end if;
  if existing_check not like '%magma-storm%' then
    alter table bored_live.games drop constraint games_game_check;
    alter table bored_live.games add constraint games_game_check
      check (game in ('ashcrown','shotgun-roulette','magma-storm','pokedoku'));
  end if;
  if api <> previous_api then execute api; end if;
  if game_json <> previous_game_json then execute game_json; end if;
end
$migration$;
