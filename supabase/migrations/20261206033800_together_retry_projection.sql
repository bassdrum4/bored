begin;
-- The log omits large positions; compare the same projection on a retry.
-- Older installations and fresh migration replays have different predicates.
do $patch$
declare
 s text:=pg_get_functiondef('bored_together.api(text,jsonb)'::regprocedure);
 plain text:=$old$previous.actor<>u or previous.move<>payload$old$;
 deployed text:=$old$previous.actor<>u or (m.game not in ('ashcrown','chess','scrabble','risk') and previous.move<>payload)$old$;
 projection text:=$new$previous.actor<>u or previous.version<>expected+1 or previous.move is distinct from (case when m.game='ashcrown' then payload-'board' when m.game in ('chess','scrabble','risk') then payload-'game' else payload end)$new$;
begin
 if strpos(s,deployed)>0 then s:=replace(s,deployed,projection);
 elsif strpos(s,plain)>0 then s:=replace(s,plain,projection);
 else raise exception 'Together retry predicate missing';
 end if;
 execute s;
end $patch$;
notify pgrst,'reload schema';
commit;

