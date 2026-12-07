begin;
-- Shotgun Roulette, turn by turn. Live rooms keep their own bridge (the game's
-- Multiplayer screen, window.__boredLive); Bored Together only ever starts the
-- turn-based match. One turn = one stored table, the same contract chess and
-- Risk use: the mover sends `{ game: {...}, winner: 1|2|null, keep: bool }`,
-- the server stores it, owns whose turn it is and records the result.
--
-- `game` is the whole match as the screen holds it: the seed, both names, the
-- settings and every action since the opening load. Both screens replay those
-- actions through the game's own rules, so the table never has to be trusted
-- beyond what a live table already trusts (the shells ride in the load action,
-- exactly as the host's screen deals them in a room). `keep` says the turn did
-- not change hands, so one turn can hold a load, an item and a shot, and the
-- match only reaches the other player when the gun or an item passes play.
do $patch$
declare s text; add text;
begin
  s := pg_get_functiondef('bored_together.initial_state'::regproc);
  if position('shotgun-roulette' in s)=0 then
    add := $add$
 if game_id='shotgun-roulette' and rules=1 then
  return jsonb_build_object('seed',(1+floor(random()*2147483646))::bigint,'game',null,'turn',1,'winner',null);
 end if;
$add$;
    s := replace(s, ' raise exception ''Rules version unavailable.'';', add || ' raise exception ''Rules version unavailable.'';');
    execute s;
  end if;
end $patch$;

do $patch$
declare s text; add text;
begin
  s := pg_get_functiondef('bored_together.apply_move'::regproc);
  if position('shotgun-roulette' in s)=0 then
    add := $add$
 if game_id='shotgun-roulette' and rules=1 then
  if jsonb_typeof(payload)<>'object' or jsonb_typeof(payload->'game') is distinct from 'object' then
   raise exception 'Invalid turn.';
  end if;
  if jsonb_typeof(payload->'game'->'seats') is distinct from 'array' or jsonb_array_length(payload->'game'->'seats')<>2 then
   raise exception 'Invalid table.';
  end if;
  if jsonb_typeof(payload->'game'->'actions') is distinct from 'array'
     or jsonb_array_length(payload->'game'->'actions')>4000
     or exists (select 1 from jsonb_array_elements(payload->'game'->'actions') a where jsonb_typeof(a)<>'object') then
   raise exception 'Invalid turn.';
  end if;
  if octet_length((payload->'game')::text)>400000 then
   raise exception 'That table is too large to save.';
  end if;
  if state ? 'winner' and jsonb_typeof(state->'winner')<>'null' then
   raise exception 'This game is over.';
  end if;
  declare winner_seat integer := case when coalesce(payload->>'winner','') ~ '^[12]$' then (payload->>'winner')::integer else null end;
          keeps boolean := coalesce(payload->>'keep','false')='true';
  begin
   return jsonb_build_object(
    'state',jsonb_build_object(
     'seed',state->'seed','game',payload->'game',
     'turn',case when winner_seat is null then (case when keeps then seat else (case when seat=1 then 2 else 1 end) end) else null end,
     'winner',to_jsonb(winner_seat)),
    'won',winner_seat is not null,
    'draw',false,
    'winnerSeat',winner_seat,
    'keepTurn',winner_seat is null and keeps,
    'reason','Last one at the table');
  end;
 end if;
$add$;
    s := replace(s, ' raise exception ''Rules version unavailable.'';', add || ' raise exception ''Rules version unavailable.'';');
    execute s;
  end if;
end $patch$;

do $patch$
declare s text; old text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal')$list$; new text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette')$list$;
begin
  s := pg_get_functiondef('bored_together.api'::regproc);
  if position('shotgun-roulette' in s)=0 then
    if strpos(s,old)=0 then raise exception 'Game list anchor missing'; end if;
    s:=replace(s,old,new);
    s:=replace(s,'when ''dungeon-deal'' then ''Dungeon Deal''','when ''dungeon-deal'' then ''Dungeon Deal'' when ''shotgun-roulette'' then ''Shotgun Roulette''');
    -- The table travels stayed hidden in the move log, like a chess position.
    s:=replace(s,'(m.game not in (''ashcrown'',''chess'',''scrabble'',''risk'') and previous.move<>payload)',
      '(m.game not in (''ashcrown'',''chess'',''scrabble'',''risk'',''shotgun-roulette'') and previous.move<>payload)');
    s:=replace(s,'when m.game in (''chess'',''scrabble'',''risk'') then payload-''game'' else payload end',
      'when m.game in (''chess'',''scrabble'',''risk'',''shotgun-roulette'') then payload-''game'' else payload end');
    execute s;
  end if;
  s := pg_get_functiondef('bored_together.invite_api'::regproc);
  if position('shotgun-roulette' in s)=0 then
    if strpos(s,old)=0 then raise exception 'Invite list anchor missing'; end if;
    execute replace(s,old,new);
  end if;
end $patch$;

alter table bored_together.matches drop constraint if exists matches_game_check;
alter table bored_together.matches add constraint matches_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette') or (game='connect-four' and status in ('completed','cancelled','expired')));
alter table bored_together.queue drop constraint if exists queue_game_check;
alter table bored_together.queue add constraint queue_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette'));
alter table bored_together.invites drop constraint if exists invites_game_check;
alter table bored_together.invites add constraint invites_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal','shotgun-roulette') or (game='connect-four' and status in ('accepted','claimed','cancelled')));
notify pgrst,'reload schema';
commit;
