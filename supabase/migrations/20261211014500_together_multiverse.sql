begin;
-- The client sends only the constituent moves of one turn; the trusted WASM
-- endpoint alone may commit the resulting canonical PGN and outcome.
do $patch$
declare s text;
begin
 s:=pg_get_functiondef('bored_together.initial_state'::regproc);
 if position('multiverse-chess' in s)=0 then
  s:=replace(s,' raise exception ''Rules version unavailable.'';',
    $add$ if game_id='multiverse-chess' and rules=1 then
  return jsonb_build_object('pgn',null,'ply',0,'turn',1,'winner',null,'draw',false);
 end if;
$add$ || ' raise exception ''Rules version unavailable.'';');
  if position('multiverse-chess' in s)=0 then raise exception 'Initial state anchor missing';end if;
  execute s;
 end if;
 s:=pg_get_functiondef('bored_together.apply_move'::regproc);
 if position('multiverse-chess' in s)=0 then
  s:=replace(s,' raise exception ''Rules version unavailable.'';',
    $add$ if game_id='multiverse-chess' then raise exception 'Use the verified Multiverse Chess turn endpoint.';end if;
$add$ || ' raise exception ''Rules version unavailable.'';');
  if position('multiverse-chess' in s)=0 then raise exception 'Move adapter anchor missing';end if;
  execute s;
 end if;
end $patch$;
do $patch$
declare s text; old text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette')$list$;
 new text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette','multiverse-chess')$list$;
begin
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if position('multiverse-chess' in s)=0 then
  if strpos(s,old)=0 then raise exception 'Game list anchor missing';end if;
  s:=replace(s,old,new);
  s:=replace(s,'when ''shotgun-roulette'' then ''Shotgun Roulette''','when ''shotgun-roulette'' then ''Shotgun Roulette'' when ''multiverse-chess'' then ''Multiverse Chess''');
  execute s;
 end if;
 s:=pg_get_functiondef('bored_together.invite_api'::regproc);
 if position('multiverse-chess' in s)=0 then
  if strpos(s,old)=0 then raise exception 'Invite list anchor missing';end if;
  execute replace(s,old,new);
 end if;
end $patch$;
alter table bored_together.matches drop constraint if exists matches_game_check;
alter table bored_together.matches add constraint matches_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette','multiverse-chess') or (game='connect-four' and status in ('completed','cancelled','expired')));
alter table bored_together.queue drop constraint if exists queue_game_check;
alter table bored_together.queue add constraint queue_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette','multiverse-chess'));
alter table bored_together.invites drop constraint if exists invites_game_check;
alter table bored_together.invites add constraint invites_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette','multiverse-chess') or (game='connect-four' and status in ('accepted','claimed','cancelled')));
create or replace function bored_together.multiverse_commit(turn jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m bored_together.matches; previous bored_together.moves;
 actor uuid:=(turn->>'actor')::uuid; mid uuid:=(turn->>'match_id')::uuid;
 rid uuid:=(turn->>'request_id')::uuid; expected integer:=(turn->>'expected_version')::integer;
 next_seat integer:=(turn->>'next_seat')::integer; winner_seat integer:=(turn->>'winner_seat')::integer;
 is_draw boolean:=coalesce((turn->>'draw')::boolean,false); other uuid; w uuid;
begin
 if actor is null or rid is null or expected is null or jsonb_typeof(turn->'state') is distinct from 'object' or octet_length(turn::text)>220000 then raise exception 'Invalid turn result.';end if;
 perform pg_advisory_xact_lock(210425,hashtext(actor::text));
 select * into m from bored_together.matches where id=mid for update;
 if m.id is null or actor not in(m.p1,m.p2) or m.game<>'multiverse-chess' or m.rules_version<>1 then raise exception 'Match unavailable.' using errcode='42501';end if;
 if not exists(select 1 from bored_together.members where user_id=actor and active) then raise exception 'Join Bored Together first.' using errcode='42501';end if;
 select * into previous from bored_together.moves where match_id=mid and request_id=rid;
 if previous.match_id is not null then
  if previous.actor<>actor or previous.version<>expected+1 or previous.move is distinct from turn->'move' then raise exception 'Move ID already used.';end if;
  return bored_together.match_json(m,actor);
 end if;
 if m.status<>'active' or m.turn_user is distinct from actor then raise exception 'It is not your turn.';end if;
 if m.version<>expected then raise exception 'The position changed. Refresh and try again.' using errcode='40001';end if;
 other:=case when m.p1=actor then m.p2 else m.p1 end;
 if bored_together.blocked(actor,other) or not exists(select 1 from bored_together.members where user_id=other and active) then raise exception 'Player unavailable.';end if;
 if next_seat is distinct from (case when actor=m.p1 then 2 else 1 end) or (winner_seat is not null and winner_seat not in(1,2)) or (winner_seat is not null and is_draw) or
    jsonb_typeof(turn->'move'->'moves') is distinct from 'array' or jsonb_array_length(turn->'move'->'moves') not between 1 and 64 or
    jsonb_typeof(turn->'state'->'pgn') is distinct from 'string' or octet_length(turn->'state'->>'pgn')>180000 or
    (turn->'state'->>'ply')::integer is distinct from ((m.state->>'ply')::integer+1) or
    (turn->'state'->>'winner')::integer is distinct from winner_seat or
    (turn->'state'->>'draw')::boolean is distinct from is_draw or
    (turn->'state'->>'turn')::integer is distinct from (case when winner_seat is not null or is_draw then null else next_seat end) then raise exception 'Invalid turn result.';end if;
 insert into bored_together.moves(match_id,version,actor,request_id,move) values(mid,m.version+1,actor,rid,turn->'move');
 update bored_together.matches set state=turn->'state',turn_user=other,version=version+1,updated_at=now(),revealed_at=coalesce(revealed_at,now()) where id=mid;
 if winner_seat is not null or is_draw then
  w:=case winner_seat when 1 then m.p1 when 2 then m.p2 else null end;
  perform bored_together.finish(mid,w,case when is_draw then 'Stalemate' else 'Checkmate across the multiverse' end);
 else perform bored_together.notify(other,'Your turn',mid);end if;
 select * into m from bored_together.matches where id=mid;
 return bored_together.match_json(m,actor);
end $$;
revoke all on function bored_together.multiverse_commit(jsonb) from public,anon,authenticated;
create or replace function public.bt_multiverse_commit(turn jsonb) returns jsonb
language sql security definer set search_path='' as $$ select bored_together.multiverse_commit(turn) $$;
revoke all on function public.bt_multiverse_commit(jsonb) from public,anon,authenticated;
grant execute on function public.bt_multiverse_commit(jsonb) to service_role;
notify pgrst,'reload schema';
commit;
