begin;
-- Connect Four leaves Bored Together: no challenge, queue entry, invite or
-- rematch can name it again, and the SQL that dealt and refilled its board is
-- dropped. Matches already played stay as history; nothing new can become
-- active, so a retired game never needs a move path.

-- Open play stops before the new checks validate, so every existing row fits.
update bored_together.matches
   set status='cancelled',turn_user=null,reason='Connect Four was retired',version=version+1,updated_at=now()
 where game='connect-four' and status='active';
update bored_together.invites set status='cancelled'
 where game='connect-four' and status='pending';
delete from bored_together.queue where game='connect-four';

do $retire$
declare s text; q text:=chr(39); listed text:=chr(39)||'connect-four'||chr(39)||',';
begin
 -- The entry point carries the game list for direct challenges, the random
 -- queue and invites, plus the game every request falls back to.
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if strpos(s,listed)=0 then raise exception 'api game list anchor missing'; end if;
 s:=replace(s,listed,'');
 s:=replace(s,'coalesce(args->>''game'',''connect-four'')','coalesce(args->>''game'',''chess'')');
 -- A rematch copies the finished game's id, so it is the one path that could
 -- still name a retired game; it asks the same list as a new challenge.
 s:=replace(s,$r$   game_id:=m.game;
$r$,$r$   game_id:=m.game;
   if game_id not in ('8ball','tank2','ashcrown','chess','scrabble','risk','battleship') then raise exception 'Game unavailable.'; end if;
$r$);
 if strpos(s,chr(39)||'connect-four'||chr(39))>0 then raise exception 'connect-four still listed in api'; end if;
 execute s;

 s:=pg_get_functiondef('bored_together.invite_api'::regproc);
 if strpos(s,listed)=0 then raise exception 'invite game list anchor missing'; end if;
 s:=replace(s,listed,'');
 s:=replace(s,'coalesce(args->>''game'',''connect-four'')','coalesce(args->>''game'',''chess'')');
 if strpos(s,chr(39)||'connect-four'||chr(39))>0 then raise exception 'connect-four still listed in invite_api'; end if;
 execute s;

 -- The board it used to deal and the move that refilled it have no caller left.
 s:=pg_get_functiondef('bored_together.initial_state'::regproc);
 if position('connect-four' in s)=0 then raise exception 'initial state anchor missing'; end if;
 s:=replace(s,$r$ if game_id='connect-four' and rules=1 then return jsonb_build_object('board',to_jsonb(array_fill(0,array[42]))); end if;
$r$,'');
 if position('connect-four' in s)>0 then raise exception 'initial state kept connect-four'; end if;
 execute s;

 s:=pg_get_functiondef('bored_together.apply_move'::regproc);
 if position('connect-four' in s)=0 then raise exception 'move anchor missing'; end if;
 s:=replace(s,$r$ if game_id='connect-four' and rules=1 then
  if jsonb_typeof(payload)<>'object' or payload-'column'<>'{}'::jsonb or coalesce(payload->>'column','') !~ '^[0-6]$' then raise exception 'Invalid move.'; end if;
  return bored_together.connect_four(state,(payload->>'column')::integer,seat);
 end if;
$r$,'');
 if position('connect-four' in s)>0 then raise exception 'move kept connect-four'; end if;
 execute s;
end $retire$;

drop function if exists bored_together.connect_four(jsonb,integer,integer);

-- The tables hold the same list as the entry points. A retired game may only
-- stay in a finished state, so a stray insert cannot open a new one.
alter table bored_together.matches drop constraint if exists matches_game_check;
alter table bored_together.matches add constraint matches_game_check check (
  game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship')
  or (game='connect-four' and status in ('completed','cancelled','expired')));
alter table bored_together.queue drop constraint if exists queue_game_check;
alter table bored_together.queue add constraint queue_game_check check (
  game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship'));
alter table bored_together.invites drop constraint if exists invites_game_check;
alter table bored_together.invites add constraint invites_game_check check (
  game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship')
  or (game='connect-four' and status in ('accepted','claimed','cancelled')));
notify pgrst,'reload schema';
commit;
