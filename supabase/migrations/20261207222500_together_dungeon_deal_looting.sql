begin;
-- Keep the original Dungeon Deal artwork and card IDs. Door draws can now
-- include items and spells; a non-monster door permits looting or trouble.
create or replace function bored_together.dd_deck(kind text)
returns jsonb language sql volatile set search_path='' as $fn$
 select coalesce(jsonb_agg(id order by random()),'[]'::jsonb) from (
 select key id from jsonb_each(bored_together.dd_cards()) where case when kind='rooms' then true else value->>'type' in ('gear','trick','level') end
 union all select 'q' from generate_series(1,3) where kind='rooms'
 union all select key from jsonb_each(bored_together.dd_cards()) where kind='loot' and value->>'type' in ('trick','level')
 ) cards;
$fn$;
do $patch$
declare s text; old text; new text;
begin
 s:=pg_get_functiondef('bored_together.dd_move'::regproc);
 old:=$q$   else s:=bored_together.dd_deal(s,actor,1); end if;
   s:=jsonb_set(s,'{phase}','"cleanup"');
  end if;
 elsif action='buy' and phase='prep' then$q$;
 new:=$q$   elsif c->>'type'<>'quiet' then
    s:=jsonb_set(s,array['players',actor::text,'hand'],(p->'hand')||jsonb_build_array(cid));
   end if;
   s:=jsonb_set(s,'{phase}','"room"');
  end if;
 elsif action='loot' and phase='room' then
  deck:=s->'rooms';if jsonb_array_length(deck)=0 then deck:=bored_together.dd_deck('rooms');end if;
  cid:=deck->>0;s:=jsonb_set(s,'{rooms}',deck-0);
  if cid='q' then s:=bored_together.dd_deal(s,actor,1);
  else s:=jsonb_set(s,array['players',actor::text,'hand'],(p->'hand')||jsonb_build_array(cid));end if;
  s:=bored_together.dd_note(s,(p->>'name')||' loots the room.');
  s:=jsonb_set(s,'{phase}','"cleanup"');
 elsif action='trouble' and phase='room' then
  if arg is null or arg>=jsonb_array_length(p->'hand') then raise exception 'Choose a monster from your hand.';end if;
  cid:=p->'hand'->>arg;c:=cards->cid;
  if c->>'type' is distinct from 'monster' then raise exception 'Choose a monster from your hand.';end if;
  s:=jsonb_set(s,array['players',actor::text,'hand'],(p->'hand')-arg);
  s:=s||jsonb_build_object('fight',jsonb_build_object('id',cid,'boost',0,'sabotage',0,'helper',null,'share',0),'offers','[]'::jsonb,'queue','[]'::jsonb,'phase','combat');
  s:=bored_together.dd_note(s,(p->>'name')||' looks for trouble: '||(c->>'name')||'.');
 elsif action='curse' and phase in ('prep','room') then
  if arg is null or arg>=jsonb_array_length(p->'hand') or target is null or target=actor then raise exception 'Choose a curse and a rival.';end if;
  cid:=p->'hand'->>arg;c:=cards->cid;
  if c->>'type' is distinct from 'curse' then raise exception 'Choose a curse.';end if;
  s:=jsonb_set(s,array['players',actor::text,'hand'],(p->'hand')-arg);
  s:=bored_together.dd_penalty(s,target,c->>'penalty');
  s:=bored_together.dd_note(s,(c->>'name')||' strikes '||(s->'players'->target->>'name')||'.');
 elsif action='buy' and phase='prep' then$q$;
 if strpos(s,old)=0 then raise exception 'Dungeon Deal explore anchor missing';end if;
 s:=replace(s,old,new);
 old:=$q$   roll:=1+floor(random()*6)::integer;
   if roll<5 then s:=bored_together.dd_penalty(s,actor,c->>'penalty');end if;
   s:=bored_together.dd_note(s,(p->>'name')||' retreats, rolling '||roll||case when roll>=5 then '. Escaped.' else '. Suffers '||(c->>'penalty')||' penalty.' end);$q$;
 new:=$q$   if (p->>'level')::integer<=(case when (c->>'power')::integer>=15 then 3 when (c->>'power')::integer>=13 then 2 else 0 end) then
    s:=bored_together.dd_note(s,(c->>'name')||' does not pursue '||(p->>'name')||'. Escaped safely.');
   else
    roll:=1+floor(random()*6)::integer;
    if roll<5 then s:=bored_together.dd_penalty(s,actor,c->>'penalty');end if;
    s:=bored_together.dd_note(s,(p->>'name')||' retreats, rolling '||roll||case when roll>=5 then '. Escaped.' else '. Suffers '||(c->>'penalty')||' penalty.' end);
   end if;$q$;
 if strpos(s,old)=0 then raise exception 'Dungeon Deal retreat anchor missing';end if;
 s:=replace(s,old,new);
 execute s;
end $patch$;
commit;
