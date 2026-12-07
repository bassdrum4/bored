begin;
-- Entering a room keeps the turn. The database only ever holds a two-player match, so the reaction
-- seat it used to hand a monster to was always the opponent: exploring then ended the turn and closed
-- the player before the fight could be played. The room now opens straight into combat for the seat
-- that explored it, and only 'end' passes the turn. The reaction step stays in local pass-and-play,
-- where the device already goes around the table; dd_move's 'react' branch stays so a match saved
-- halfway through one still finishes.
do $patch$
declare s text;
 old text:=$q$'queue',jsonb_build_array(1-turn),'phase','react'$q$;
 new text:=$q$'queue','[]'::jsonb,'phase','combat'$q$;
begin
 s:=pg_get_functiondef('bored_together.dd_move'::regproc);
 if strpos(s,old)=0 then raise exception 'Dungeon Deal explore anchor missing'; end if;
 execute replace(s,old,new);
end $patch$;
commit;
