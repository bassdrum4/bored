begin;
-- Restore the reaction step online. Exploring a monster (or looking for trouble)
-- hands the other seat one chance to boost or sabotage before the fight returns
-- to the explorer. The explorer's client stays open while the reaction is pending
-- and reloads the fight when the turn comes back.
do $patch$
declare s text;
 old text:=$q$'offers','[]'::jsonb,'queue','[]'::jsonb,'phase','combat'$q$;
 new text:=$q$'offers','[]'::jsonb,'queue',jsonb_build_array(1-turn),'phase','react'$q$;
begin
 s:=pg_get_functiondef('bored_together.dd_move'::regproc);
 if (length(s)-length(replace(s,old,'')))/length(old) <> 2 then
  raise exception 'Dungeon Deal reaction anchors missing';
 end if;
 execute replace(s,old,new);
end $patch$;
commit;
