begin;
-- Authoritative American checkers: a move is a path of squares, never a supplied board.
create or replace function bored_together.checkers_has_step(b integer[], side integer, jump boolean, only_from integer default null)
returns boolean language plpgsql immutable set search_path='' as $fn$
declare i integer; r integer; c integer; dr integer; dc integer; rr integer; cc integer; d integer; p integer; stride integer:=case when jump then 2 else 1 end;
begin
 for i in 0..63 loop
  if only_from is not null and i<>only_from then continue; end if;
  p:=b[i+1]; if p*side<=0 then continue; end if;
  r:=i/8; c:=i%8;
  foreach dr in array array[-1,1] loop
   if abs(p)=1 and dr<>-side then continue; end if;
   foreach dc in array array[-1,1] loop
    rr:=r+stride*dr; cc:=c+stride*dc;
    if rr<0 or rr>7 or cc<0 or cc>7 then continue; end if;
    d:=rr*8+cc;
    if b[d+1]<>0 then continue; end if;
    if not jump or b[(r+dr)*8+c+dc+1]*side<0 then return true; end if;
   end loop;
  end loop;
 end loop;
 return false;
end $fn$;
create or replace function bored_together.checkers_initial()
returns jsonb language sql immutable set search_path='' as $fn$
 select jsonb_build_object('board',to_jsonb(b),'turn',1,'quiet',0,'seen',jsonb_build_array(array_to_string(b,',')||'|1'),'winner',null,'draw',false)
 from (select array_agg(case when (i/8+i%8)%2=0 then 0 when i/8<3 then -1 when i/8>4 then 1 else 0 end order by i) b from generate_series(0,63) i) q;
$fn$;
create or replace function bored_together.checkers_move(s jsonb, payload jsonb, seat integer)
returns jsonb language plpgsql immutable set search_path='' as $fn$
declare b integer[]; path integer[]; side integer:=case when seat=1 then 1 else -1 end; p integer; i integer; f integer; t integer; r integer; c integer; dr integer; dc integer; mid integer; jumping boolean; crown boolean:=false; quiet integer; key text; hist jsonb; win boolean; drawn boolean; count_seen integer;
begin
 if seat not in (1,2) or (s->>'turn')::integer is distinct from seat or s->>'winner' is not null or coalesce((s->>'draw')::boolean,false) then raise exception 'Not your turn.'; end if;
 if jsonb_typeof(payload) is distinct from 'object' or payload-'path'<>'{}'::jsonb or jsonb_typeof(payload->'path') is distinct from 'array' then raise exception 'Choose a move.'; end if;
 if jsonb_array_length(payload->'path') not between 2 and 13 then raise exception 'Invalid path.'; end if;
 if exists(select 1 from jsonb_array_elements(payload->'path') x where jsonb_typeof(x)<>'number' or x::text !~ '^([0-9]|[1-5][0-9]|6[0-3])$') then raise exception 'Invalid square.'; end if;
 select array_agg(value::text::integer order by ordinality) into path from jsonb_array_elements(payload->'path') with ordinality;
 select array_agg(value::text::integer order by ordinality) into b from jsonb_array_elements(s->'board') with ordinality;
 f:=path[1]; p:=b[f+1];
 if p*side<=0 then raise exception 'Choose your own piece.'; end if;
 jumping:=abs(path[2]/8-f/8)=2;
 if not jumping and (array_length(path,1)<>2 or bored_together.checkers_has_step(b,side,true)) then raise exception 'A jump is required.'; end if;
 for i in 2..array_length(path,1) loop
  t:=path[i]; r:=f/8; c:=f%8; dr:=t/8-r; dc:=t%8-c;
  if b[t+1]<>0 or abs(dr)<>(case when jumping then 2 else 1 end) or abs(dc)<>abs(dr) or (abs(p)=1 and dr*side>=0) then raise exception 'Illegal move.'; end if;
  if jumping then
   mid:=(r+dr/2)*8+c+dc/2;
   if b[mid+1]*side>=0 then raise exception 'Jump an opponent.'; end if;
   b[mid+1]:=0;
  end if;
  b[f+1]:=0; b[t+1]:=p;
  crown:=abs(p)=1 and ((side=1 and t<8) or (side=-1 and t>=56));
  if crown then
   b[t+1]:=p*2;
   if i<>array_length(path,1) then raise exception 'Crowning ends your turn.'; end if;
  end if;
  f:=t;
 end loop;
 if jumping and not crown and bored_together.checkers_has_step(b,side,true,f) then raise exception 'Finish the jump chain.'; end if;
 win:=not (bored_together.checkers_has_step(b,-side,true) or bored_together.checkers_has_step(b,-side,false));
 quiet:=case when jumping or crown then 0 else coalesce((s->>'quiet')::integer,0)+1 end;
 key:=array_to_string(b,',')||'|'||(3-seat)::text;
 hist:=case when jumping or crown then '[]'::jsonb else coalesce(s->'seen','[]'::jsonb) end || jsonb_build_array(key);
 select count(*) into count_seen from jsonb_array_elements_text(hist) e where e=key;
 drawn:=not win and (quiet>=80 or count_seen>=3);
 return jsonb_build_object('state',jsonb_build_object('board',to_jsonb(b),'turn',3-seat,'quiet',quiet,'seen',hist,'winner',case when win then seat else null end,'draw',drawn),
 'won',win,'draw',drawn,'winnerSeat',case when win then seat else null end,'reason','No legal moves');
end $fn$;
revoke all on function bored_together.checkers_initial(),bored_together.checkers_has_step(integer[],integer,boolean,integer),bored_together.checkers_move(jsonb,jsonb,integer) from public,anon,authenticated;
do $patch$
declare s text; old text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship')$list$; new text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers')$list$; anchor text:=' raise exception ''Rules version unavailable.'';';
begin
 s:=pg_get_functiondef('bored_together.initial_state'::regproc);
 if strpos(s,anchor)=0 then raise exception 'Initial state anchor missing'; end if;
 execute replace(s,anchor,' if game_id=''checkers'' and rules=1 then return bored_together.checkers_initial(); end if;'||E'\n'||anchor);
 s:=pg_get_functiondef('bored_together.apply_move'::regproc);
 if strpos(s,anchor)=0 then raise exception 'Move anchor missing'; end if;
 execute replace(s,anchor,' if game_id=''checkers'' and rules=1 then return bored_together.checkers_move(state,payload,seat); end if;'||E'\n'||anchor);
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if strpos(s,old)=0 then raise exception 'Game list anchor missing'; end if;
 s:=replace(s,old,new);
 s:=replace(s,'when ''battleship'' then ''Battleship''','when ''battleship'' then ''Battleship'' when ''checkers'' then ''Checkers''');
 execute s;
 s:=pg_get_functiondef('bored_together.invite_api'::regproc);
 if strpos(s,old)=0 then raise exception 'Invite list anchor missing'; end if;
 execute replace(s,old,new);
end $patch$;
alter table bored_together.matches drop constraint if exists matches_game_check;
alter table bored_together.matches add constraint matches_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers') or (game='connect-four' and status in ('completed','cancelled','expired')));
alter table bored_together.queue drop constraint if exists queue_game_check;
alter table bored_together.queue add constraint queue_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers'));
alter table bored_together.invites drop constraint if exists invites_game_check;
alter table bored_together.invites add constraint invites_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers') or (game='connect-four' and status in ('accepted','claimed','cancelled')));
notify pgrst,'reload schema';
commit;

