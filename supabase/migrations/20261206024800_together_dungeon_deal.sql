begin;
-- Dungeon Deal uses the original card catalogue, but the deck, random rolls,
-- hidden hands, reactions, and game results belong to the database.
create or replace function bored_together.dd_cards() returns jsonb language sql immutable set search_path='' as $fn$ select $cards${"m0":{"id":"m0","name":"Mildly Annoyed Rat","type":"monster","power":2,"levels":1,"loot":1,"penalty":"coins"},"m1":{"id":"m1","name":"Tax Collector","type":"monster","power":4,"levels":1,"loot":2,"penalty":"coins"},"m2":{"id":"m2","name":"Soup Goblin","type":"monster","power":3,"levels":1,"loot":1,"penalty":"hand"},"m3":{"id":"m3","name":"Unlicensed Wizard","type":"monster","power":6,"levels":1,"loot":2,"penalty":"gear"},"m4":{"id":"m4","name":"Unpaid Gargoyle","type":"monster","power":7,"levels":1,"loot":2,"penalty":"level"},"m5":{"id":"m5","name":"Cave Accountant","type":"monster","power":5,"levels":1,"loot":2,"penalty":"coins"},"m6":{"id":"m6","name":"Dramatic Skeleton","type":"monster","power":4,"levels":1,"loot":1,"penalty":"hand"},"m7":{"id":"m7","name":"Three Raccoons","type":"monster","power":8,"levels":1,"loot":2,"penalty":"gear"},"m8":{"id":"m8","name":"Door Mimic","type":"monster","power":9,"levels":1,"loot":2,"penalty":"hand"},"m9":{"id":"m9","name":"Goblin Union Rep","type":"monster","power":10,"levels":1,"loot":3,"penalty":"coins"},"m10":{"id":"m10","name":"Grumpy Griffin","type":"monster","power":11,"levels":1,"loot":3,"penalty":"level"},"m11":{"id":"m11","name":"Infinite Goose","type":"monster","power":12,"levels":1,"loot":3,"penalty":"gear"},"m12":{"id":"m12","name":"Forgotten King","type":"monster","power":13,"levels":1,"loot":3,"penalty":"level"},"m13":{"id":"m13","name":"Terrible Poet","type":"monster","power":6,"levels":1,"loot":2,"penalty":"hand"},"m14":{"id":"m14","name":"Wet Sock Elemental","type":"monster","power":5,"levels":1,"loot":2,"penalty":"gear"},"m15":{"id":"m15","name":"Caffeinated Troll","type":"monster","power":10,"levels":1,"loot":3,"penalty":"coins"},"m16":{"id":"m16","name":"Suspicious Statue","type":"monster","power":7,"levels":1,"loot":2,"penalty":"hand"},"m17":{"id":"m17","name":"Dungeon Inspector","type":"monster","power":14,"levels":2,"loot":3,"penalty":"gear"},"m18":{"id":"m18","name":"Overgrown Turnip","type":"monster","power":3,"levels":1,"loot":1,"penalty":"coins"},"m19":{"id":"m19","name":"Vending Machine","type":"monster","power":8,"levels":1,"loot":2,"penalty":"coins"},"m20":{"id":"m20","name":"Ceiling Spider","type":"monster","power":9,"levels":1,"loot":2,"penalty":"hand"},"m21":{"id":"m21","name":"Ancient Toaster","type":"monster","power":12,"levels":1,"loot":3,"penalty":"gear"},"m22":{"id":"m22","name":"Polite Minotaur","type":"monster","power":13,"levels":1,"loot":3,"penalty":"level"},"m23":{"id":"m23","name":"Council of Crows","type":"monster","power":15,"levels":2,"loot":4,"penalty":"hand"},"m24":{"id":"m24","name":"The Final Boss","type":"monster","power":18,"levels":2,"loot":4,"penalty":"level"},"m25":{"id":"m25","name":"Bureaucratic Dragon","type":"monster","power":17,"levels":2,"loot":4,"penalty":"coins"},"m26":{"id":"m26","name":"Midnight Librarian","type":"monster","power":11,"levels":1,"loot":3,"penalty":"hand"},"m27":{"id":"m27","name":"Living Pile of Laundry","type":"monster","power":6,"levels":1,"loot":2,"penalty":"gear"},"m28":{"id":"m28","name":"Knight of Bad Decisions","type":"monster","power":16,"levels":2,"loot":4,"penalty":"gear"},"m29":{"id":"m29","name":"The Floor Itself","type":"monster","power":14,"levels":2,"loot":3,"penalty":"level"},"g0":{"id":"g0","name":"Suspiciously Large Spoon","type":"gear","slot":"weapon","power":3},"g1":{"id":"g1","name":"Bent Sword","type":"gear","slot":"weapon","power":2},"g2":{"id":"g2","name":"Definitely Legal Hammer","type":"gear","slot":"weapon","power":4},"g3":{"id":"g3","name":"Frying Pan of Justice","type":"gear","slot":"weapon","power":4},"g4":{"id":"g4","name":"Pointy Stick","type":"gear","slot":"weapon","power":1},"g5":{"id":"g5","name":"Broom of Doom","type":"gear","slot":"weapon","power":3},"g6":{"id":"g6","name":"Axe of Inconvenience","type":"gear","slot":"weapon","power":5},"g7":{"id":"g7","name":"Pocket Catapult","type":"gear","slot":"weapon","power":4},"g8":{"id":"g8","name":"Sword of No Refunds","type":"gear","slot":"weapon","power":6},"g9":{"id":"g9","name":"Overdue Library Book","type":"gear","slot":"weapon","power":2},"g10":{"id":"g10","name":"Cardboard Breastplate","type":"gear","slot":"armor","power":1},"g11":{"id":"g11","name":"Knight Pajamas","type":"gear","slot":"armor","power":2},"g12":{"id":"g12","name":"Bubble Wrap","type":"gear","slot":"armor","power":2},"g13":{"id":"g13","name":"Tin Foil Fortress","type":"gear","slot":"armor","power":3},"g14":{"id":"g14","name":"Apron of Fortitude","type":"gear","slot":"armor","power":3},"g15":{"id":"g15","name":"The Good Coat","type":"gear","slot":"armor","power":4},"g16":{"id":"g16","name":"Dragonproof-ish Vest","type":"gear","slot":"armor","power":5},"g17":{"id":"g17","name":"Bo’s Blessing","type":"gear","slot":"charm","power":3},"g18":{"id":"g18","name":"Lucky Pebble","type":"gear","slot":"charm","power":1},"g19":{"id":"g19","name":"Emergency Biscuit","type":"gear","slot":"charm","power":2},"g20":{"id":"g20","name":"Broken Compass","type":"gear","slot":"charm","power":2},"g21":{"id":"g21","name":"Pocket Full of Stars","type":"gear","slot":"charm","power":4},"g22":{"id":"g22","name":"Questionable Amulet","type":"gear","slot":"charm","power":3},"g23":{"id":"g23","name":"Golden Receipt","type":"gear","slot":"charm","power":5},"g24":{"id":"g24","name":"Unpaid Intern","type":"gear","slot":"companion","power":2},"g25":{"id":"g25","name":"Tiny Dragon","type":"gear","slot":"companion","power":4},"g26":{"id":"g26","name":"Judgmental Cat","type":"gear","slot":"companion","power":3},"g27":{"id":"g27","name":"Freelance Rat","type":"gear","slot":"companion","power":1},"g28":{"id":"g28","name":"Retired Knight","type":"gear","slot":"companion","power":5},"g29":{"id":"g29","name":"Helpful Mushroom","type":"gear","slot":"companion","power":2},"g30":{"id":"g30","name":"Emotional Support Goose","type":"gear","slot":"companion","power":3},"g31":{"id":"g31","name":"Unreasonably Loyal Rock","type":"gear","slot":"companion","power":1},"t0":{"id":"t0","name":"Betrayal","type":"trick","effect":"sabotage","power":4},"t1":{"id":"t1","name":"Unexpected Paperwork","type":"trick","effect":"sabotage","power":3},"t2":{"id":"t2","name":"Monster Motivational Speech","type":"trick","effect":"sabotage","power":5},"t3":{"id":"t3","name":"Second Breakfast","type":"trick","effect":"boost","power":3},"t4":{"id":"t4","name":"Heroic Nonsense","type":"trick","effect":"boost","power":5},"t5":{"id":"t5","name":"Pocket Lightning","type":"trick","effect":"boost","power":4},"t6":{"id":"t6","name":"Questionable Potion","type":"trick","effect":"boost","power":2},"t7":{"id":"t7","name":"Convenient Distraction","type":"trick","effect":"boost","power":6},"t8":{"id":"t8","name":"False Alarm","type":"trick","effect":"sabotage","power":2},"t9":{"id":"t9","name":"Bad Weather","type":"trick","effect":"sabotage","power":3},"t10":{"id":"t10","name":"Unhelpful Advice","type":"trick","effect":"sabotage","power":4},"t11":{"id":"t11","name":"Monster Overtime","type":"trick","effect":"sabotage","power":6},"t12":{"id":"t12","name":"Spare Courage","type":"trick","effect":"boost","power":2},"t13":{"id":"t13","name":"Lucky Strike","type":"trick","effect":"boost","power":4},"t14":{"id":"t14","name":"Improvised Plan","type":"trick","effect":"boost","power":3},"t15":{"id":"t15","name":"Emergency Confetti","type":"trick","effect":"boost","power":5},"t16":{"id":"t16","name":"Dungeon Tax","type":"trick","effect":"steal","power":3},"t17":{"id":"t17","name":"Finders Keepers","type":"trick","effect":"steal","power":2},"t18":{"id":"t18","name":"Pocket Inspection","type":"trick","effect":"discard","power":1},"t19":{"id":"t19","name":"Administrative Intervention","type":"trick","effect":"break","power":1},"t20":{"id":"t20","name":"A Small Donation","type":"trick","effect":"coins","power":4},"t21":{"id":"t21","name":"Loose Change","type":"trick","effect":"coins","power":3},"t22":{"id":"t22","name":"Very Creative Accounting","type":"trick","effect":"coins","power":5},"t23":{"id":"t23","name":"Plot Armor","type":"trick","effect":"escape","power":1},"t24":{"id":"t24","name":"Smoke Bomb","type":"trick","effect":"escape","power":1},"t25":{"id":"t25","name":"Sudden Insight","type":"level","effect":"level","power":1},"t26":{"id":"t26","name":"Montage","type":"level","effect":"level","power":1},"t27":{"id":"t27","name":"Convenient Prophecy","type":"level","effect":"level","power":1},"t28":{"id":"t28","name":"Treasure Map","type":"trick","effect":"draw","power":2},"t29":{"id":"t29","name":"A Favor Owed","type":"trick","effect":"draw","power":2},"c0":{"id":"c0","name":"Skill Issue","type":"curse","penalty":"level"},"c1":{"id":"c1","name":"The Bill Arrives","type":"curse","penalty":"coins"},"c2":{"id":"c2","name":"Gravity Wins","type":"curse","penalty":"gear"},"c3":{"id":"c3","name":"Butterfingers","type":"curse","penalty":"hand"},"c4":{"id":"c4","name":"Awkward Silence","type":"curse","penalty":"hand"},"c5":{"id":"c5","name":"Wardrobe Malfunction","type":"curse","penalty":"gear"},"c6":{"id":"c6","name":"Unexpected Detour","type":"curse","penalty":"level"},"c7":{"id":"c7","name":"Missing Wallet","type":"curse","penalty":"coins"},"c8":{"id":"c8","name":"Dungeon Renovation","type":"curse","penalty":"gear"},"c9":{"id":"c9","name":"A Truly Bad Day","type":"curse","penalty":"hand"},"q":{"id":"q","name":"An Empty Room","type":"quiet"}}$cards$::jsonb; $fn$;
create or replace function bored_together.dd_deck(kind text)
returns jsonb language sql volatile set search_path='' as $fn$
 select coalesce(jsonb_agg(id order by random()),'[]'::jsonb) from (
 select key id from jsonb_each(bored_together.dd_cards()) where case when kind='rooms' then value->>'type' in ('monster','curse','quiet') else value->>'type' in ('gear','trick','level') end
 union all select 'q' from generate_series(1,3) where kind='rooms'
 union all select key from jsonb_each(bored_together.dd_cards()) where kind='loot' and value->>'type' in ('trick','level')
 ) cards;
$fn$;
create or replace function bored_together.dd_note(s jsonb, line text)
returns jsonb language sql immutable set search_path='' as $fn$
 select jsonb_set(s,'{log}',(select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb) from jsonb_array_elements(jsonb_build_array(line)||coalesce(s->'log','[]'::jsonb)) with ordinality where ordinality<=70));
$fn$;
create or replace function bored_together.dd_deal(s jsonb, who integer, n integer)
returns jsonb language plpgsql volatile set search_path='' as $fn$
declare deck jsonb; hand jsonb; i integer;
begin
 hand:=s->'players'->who->'hand';deck:=s->'loot';
 for i in 1..n loop
  if jsonb_array_length(deck)=0 then deck:=bored_together.dd_deck('loot'); end if;
  hand:=hand||jsonb_build_array(deck->0);deck:=deck-0;
 end loop;
 return jsonb_set(jsonb_set(s,'{loot}',deck),array['players',who::text,'hand'],hand);
end $fn$;
create or replace function bored_together.dd_initial()
returns jsonb language plpgsql volatile set search_path='' as $fn$
declare s jsonb;
begin
 s:=jsonb_build_object('v',1,'goal',5,'turn',0,'round',1,'phase','setup','players',
 (select jsonb_agg(jsonb_build_object('name','Player '||(i+1),'bot',false,'level',1,'coins',2,'hand','[]'::jsonb,'gear','{}'::jsonb) order by i) from generate_series(0,1) i),
 'rooms',bored_together.dd_deck('rooms'),'loot',bored_together.dd_deck('loot'),'log','[]'::jsonb,'fight',null,'queue','[]'::jsonb,'offers','[]'::jsonb,'winner',null);
 return bored_together.dd_deal(bored_together.dd_deal(s,0,5),1,5);
end $fn$;
create or replace function bored_together.dd_view(s jsonb, seat integer)
returns jsonb language sql immutable set search_path='' as $fn$
 select (s-'rooms'-'loot') || jsonb_build_object('players',(select jsonb_agg(
 case when ordinality=seat then value else jsonb_set(value,'{hand}',coalesce((select jsonb_agg('null'::jsonb) from generate_series(1,jsonb_array_length(value->'hand'))),'[]'::jsonb)) end
 order by ordinality) from jsonb_array_elements(s->'players') with ordinality));
$fn$;
create or replace function bored_together.dd_strength(p jsonb)
returns integer language sql immutable set search_path='' as $fn$
 select (p->>'level')::integer + coalesce((select sum((bored_together.dd_cards()->(value #>> '{}')->>'power')::integer) from jsonb_each(p->'gear')),0)::integer;
$fn$;
create or replace function bored_together.dd_penalty(s jsonb, who integer, kind text)
returns jsonb language plpgsql volatile set search_path='' as $fn$
declare p jsonb:=s->'players'->who; slot text;
begin
 case kind
 when 'level' then p:=jsonb_set(p,'{level}',to_jsonb(greatest(1,(p->>'level')::integer-1)));
 when 'coins' then p:=jsonb_set(p,'{coins}',to_jsonb(greatest(0,(p->>'coins')::integer-3)));
 when 'hand' then if jsonb_array_length(p->'hand')>0 then p:=jsonb_set(p,'{hand}',(p->'hand')-floor(random()*jsonb_array_length(p->'hand'))::integer); end if;
 when 'gear' then select key into slot from jsonb_each(p->'gear') order by (bored_together.dd_cards()->(value #>> '{}')->>'power')::integer desc,key limit 1; if slot is not null then p:=jsonb_set(p,'{gear}',(p->'gear')-slot); end if;
 else raise exception 'Unknown penalty.';
 end case;
 return jsonb_set(s,array['players',who::text],p);
end $fn$;
create or replace function bored_together.dd_move(s jsonb,payload jsonb,seat integer)
returns jsonb language plpgsql volatile set search_path='' as $fn$
declare
 cards jsonb:=bored_together.dd_cards(); phase text:=s->>'phase'; turn integer:=(s->>'turn')::integer;
 actor integer:=case when phase='react' then (s->'queue'->>0)::integer else turn end;
 action text:=payload->>'action'; arg integer; target integer; p jsonb; q jsonb; c jsonb; f jsonb; deck jsonb; offer jsonb;
 cid text; effect text; slot text; pow integer; goal integer:=(s->>'goal')::integer;
 share integer; loot integer; lev integer; total integer; enemy integer; roll integer; win boolean:=false; next_actor integer; n integer;
begin
 if seat not in (1,2) or actor is distinct from seat-1 or phase='won' then raise exception 'Not your turn.'; end if;
 if jsonb_typeof(payload) is distinct from 'object' or payload-'action'-'arg'-'target'<>'{}'::jsonb or jsonb_typeof(payload->'action') is distinct from 'string' then raise exception 'Invalid action.'; end if;
 if payload ? 'arg' then
  if jsonb_typeof(payload->'arg') is distinct from 'number' or payload->>'arg' !~ '^[0-9]{1,3}$' then raise exception 'Invalid choice.'; end if; arg:=(payload->>'arg')::integer;
 end if;
 if payload ? 'target' then
  if jsonb_typeof(payload->'target') is distinct from 'number' or payload->>'target' !~ '^[01]$' then raise exception 'Invalid target.'; end if; target:=(payload->>'target')::integer;
 end if;
 p:=s->'players'->actor; f:=s->'fight';
 if action='start' and phase='setup' then
  if arg is null or arg not in (5,10) then raise exception 'Choose Quick Deal or Classic.'; end if;
  s:=jsonb_set(jsonb_set(s,'{goal}',to_jsonb(arg)),'{phase}','"prep"');
  s:=bored_together.dd_note(s,'The dungeon opens. Good luck.');
 elsif action='explore' and phase='prep' then
  deck:=s->'rooms';if jsonb_array_length(deck)=0 then deck:=bored_together.dd_deck('rooms');end if;
  cid:=deck->>0;c:=cards->cid;s:=jsonb_set(s,'{rooms}',deck-0);
  s:=bored_together.dd_note(s,(p->>'name')||' finds '||(c->>'name')||'.');
  if c->>'type'='monster' then
   s:=s||jsonb_build_object('fight',jsonb_build_object('id',cid,'boost',0,'sabotage',0,'helper',null,'share',0),'offers','[]'::jsonb,'queue',jsonb_build_array(1-turn),'phase','react');
  else
   if c->>'type'='curse' then s:=bored_together.dd_penalty(s,actor,c->>'penalty');s:=bored_together.dd_note(s,(p->>'name')||' suffers the curse: '||(c->>'penalty')||'.');
   else s:=bored_together.dd_deal(s,actor,1); end if;
   s:=jsonb_set(s,'{phase}','"cleanup"');
  end if;
 elsif action='buy' and phase='prep' then
  if (p->>'coins')::integer<8 or (p->>'level')::integer>=goal-1 then raise exception 'Cannot buy that level.'; end if;
  p:=p||jsonb_build_object('coins',(p->>'coins')::integer-8,'level',(p->>'level')::integer+1);
  s:=jsonb_set(s,array['players',actor::text],p);s:=bored_together.dd_note(s,(p->>'name')||' buys a level.');
 elsif action in ('play','trade','discard') then
  if arg is null or arg>=jsonb_array_length(p->'hand') then raise exception 'Choose a card from your hand.'; end if;
  cid:=p->'hand'->>arg;c:=cards->cid;effect:=c->>'effect';pow:=coalesce((c->>'power')::integer,0);
  if action='trade' then
   if phase<>'prep' or c->>'type'<>'gear' then raise exception 'Cannot sell that card.';end if;
   p:=p||jsonb_build_object('hand',(p->'hand')-arg,'coins',(p->>'coins')::integer+2);
   s:=jsonb_set(s,array['players',actor::text],p);s:=bored_together.dd_note(s,(p->>'name')||' sells '||(c->>'name')||' for 2 coins.');
  elsif action='discard' then
   if phase<>'cleanup' or jsonb_array_length(p->'hand')<=7 then raise exception 'Cannot discard now.';end if;
   p:=jsonb_set(p,'{hand}',(p->'hand')-arg);s:=jsonb_set(s,array['players',actor::text],p);
   s:=bored_together.dd_note(s,(p->>'name')||' discards a card.');
  else
   if not coalesce((phase='prep' and (c->>'type'='gear' or effect in ('coins','level','draw','steal','discard','break') and (effect<>'level' or (p->>'level')::integer<goal-1))) or (phase='react' and effect in ('boost','sabotage')) or (phase='combat' and effect in ('boost','escape')),false) then raise exception 'Cannot play that card now.';end if;
   if effect in ('steal','discard','break') and (target is null or target=actor) then raise exception 'Choose a rival.';end if;
   p:=jsonb_set(p,'{hand}',(p->'hand')-arg);
   if c->>'type'='gear' then
    slot:=c->>'slot';
    if p->'gear' ? slot then p:=jsonb_set(p,'{hand}',(p->'hand')||jsonb_build_array(p->'gear'->slot));end if;
    p:=jsonb_set(p,array['gear',slot],to_jsonb(cid));
   elsif effect in ('boost','sabotage') then s:=jsonb_set(s,array['fight',effect],to_jsonb((f->>effect)::integer+pow));
   elsif effect='coins' then p:=jsonb_set(p,'{coins}',to_jsonb((p->>'coins')::integer+pow));
   elsif effect='level' then p:=jsonb_set(p,'{level}',to_jsonb(least(goal-1,(p->>'level')::integer+pow)));
   elsif effect='escape' then s:=s||jsonb_build_object('fight',null,'phase','cleanup');
   elsif effect='steal' then
    q:=s->'players'->target;n:=least((q->>'coins')::integer,pow);
    p:=jsonb_set(p,'{coins}',to_jsonb((p->>'coins')::integer+n));q:=jsonb_set(q,'{coins}',to_jsonb((q->>'coins')::integer-n));s:=jsonb_set(s,array['players',target::text],q);
   elsif effect in ('discard','break') then s:=bored_together.dd_penalty(s,target,case when effect='discard' then 'hand' else 'gear' end);
   end if;
   s:=jsonb_set(s,array['players',actor::text],p);
   if effect='draw' then s:=bored_together.dd_deal(s,actor,pow);end if;
   s:=bored_together.dd_note(s,(p->>'name')||' plays '||(c->>'name')||'.');
   if phase='react' then s:=s||jsonb_build_object('queue','[]'::jsonb,'phase','combat');end if;
  end if;
 elsif action in ('pass','offer') and phase='react' then
  if action='offer' then
   if arg is null or arg<1 or arg>least(2,(cards->(f->>'id')->>'loot')::integer) then raise exception 'Invalid share.';end if;
   s:=jsonb_set(s,'{offers}',(s->'offers')||jsonb_build_array(jsonb_build_object('who',actor,'share',arg)));
   s:=bored_together.dd_note(s,(p->>'name')||' offers help for '||arg||' treasure.');
  end if;
  s:=s||jsonb_build_object('queue','[]'::jsonb,'phase','combat');
 elsif action='accept' and phase='combat' then
  if f->>'helper' is not null then raise exception 'Already accepted help.';end if;
  select value into offer from jsonb_array_elements(s->'offers') where (value->>'who')::integer=arg limit 1;
  if offer is null then raise exception 'That offer is unavailable.';end if;
  s:=jsonb_set(s,'{fight}',f||jsonb_build_object('helper',arg,'share',(offer->>'share')::integer));
  s:=bored_together.dd_note(s,(p->>'name')||' accepts help.');
 elsif action in ('win','retreat') and phase='combat' then
  c:=cards->(f->>'id');
  if action='win' then
   total:=bored_together.dd_strength(p)+(f->>'boost')::integer;
   if f->>'helper' is not null then total:=total+bored_together.dd_strength(s->'players'->((f->>'helper')::integer));end if;
   enemy:=(c->>'power')::integer+(f->>'sabotage')::integer;
   if total<=enemy then raise exception 'You need more strength.';end if;
   lev:=least(goal,(p->>'level')::integer+(c->>'levels')::integer);loot:=(c->>'loot')::integer;
   p:=p||jsonb_build_object('level',lev,'coins',(p->>'coins')::integer+loot);
   s:=jsonb_set(s,array['players',actor::text],p);
   share:=case when f->>'helper' is null then 0 else least(loot,(f->>'share')::integer) end;
   if share>0 then s:=bored_together.dd_deal(s,(f->>'helper')::integer,share);end if;
   s:=bored_together.dd_deal(s,actor,loot-share);
   s:=bored_together.dd_note(s,(p->>'name')||' defeats '||(c->>'name')||' and gains '||(c->>'levels')||' level(s).');
   win:=lev>=goal;
  else
   roll:=1+floor(random()*6)::integer;
   if roll<5 then s:=bored_together.dd_penalty(s,actor,c->>'penalty');end if;
   s:=bored_together.dd_note(s,(p->>'name')||' retreats, rolling '||roll||case when roll>=5 then '. Escaped.' else '. Suffers '||(c->>'penalty')||' penalty.' end);
  end if;
  s:=s||jsonb_build_object('fight',null,'phase',case when win then 'won' else 'cleanup' end,'winner',case when win then actor else null end);
 elsif action='end' and phase='cleanup' then
  if jsonb_array_length(p->'hand')>7 then raise exception 'Discard down to seven cards.';end if;
  s:=s||jsonb_build_object('turn',1-turn,'round',(s->>'round')::integer+case when turn=1 then 1 else 0 end,'phase','prep','offers','[]'::jsonb);
 else raise exception 'That action is not available now.';
 end if;
 next_actor:=case when s->>'phase'='react' then (s->'queue'->>0)::integer else (s->>'turn')::integer end;
 return jsonb_build_object('state',s,'won',win,'draw',false,'winnerSeat',case when win then actor+1 else null end,'keepTurn',not win and next_actor=actor,'reason','Dungeon champion');
end $fn$;
revoke all on function bored_together.dd_cards(),bored_together.dd_deck(text),bored_together.dd_note(jsonb,text),bored_together.dd_deal(jsonb,integer,integer),bored_together.dd_initial(),bored_together.dd_view(jsonb,integer),bored_together.dd_strength(jsonb),bored_together.dd_penalty(jsonb,integer,text),bored_together.dd_move(jsonb,jsonb,integer) from public,anon,authenticated;
do $patch$
declare s text; old text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers')$list$; new text:=$list$('8ball','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal')$list$; anchor text:=' raise exception ''Rules version unavailable.'';';
begin
 s:=pg_get_functiondef('bored_together.initial_state'::regproc);
 if strpos(s,anchor)=0 then raise exception 'Initial state anchor missing'; end if;
 execute replace(s,anchor,' if game_id=''dungeon-deal'' and rules=1 then return bored_together.dd_initial(); end if;'||E'\n'||anchor);
 s:=pg_get_functiondef('bored_together.apply_move'::regproc);
 if strpos(s,anchor)=0 then raise exception 'Move anchor missing'; end if;
 execute replace(s,anchor,' if game_id=''dungeon-deal'' and rules=1 then return bored_together.dd_move(state,payload,seat); end if;'||E'\n'||anchor);
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if strpos(s,old)=0 then raise exception 'Game list anchor missing'; end if;
 s:=replace(s,old,new);
 s:=replace(s,'when ''checkers'' then ''Checkers''','when ''checkers'' then ''Checkers'' when ''dungeon-deal'' then ''Dungeon Deal''');
 anchor:='and not (m.game=''battleship'' and x.move ? ''fleet'' and x.actor<>u)';
 if strpos(s,anchor)=0 then raise exception 'Move privacy anchor missing'; end if;
 s:=replace(s,anchor,anchor||' and not (m.game=''dungeon-deal'' and x.actor<>u)');
 execute s;
 s:=pg_get_functiondef('bored_together.invite_api'::regproc);
 if strpos(s,old)=0 then raise exception 'Invite list anchor missing'; end if;
 execute replace(s,old,new);
 s:=pg_get_functiondef('bored_together.match_json'::regproc);
 anchor:='when m.game=''battleship'' then bored_together.battleship_view(m.state,case when m.p1=viewer then 1 else 2 end) else m.state end';
 if strpos(s,anchor)=0 then raise exception 'View privacy anchor missing'; end if;
 execute replace(s,anchor,replace(anchor,' else m.state end',' when m.game=''dungeon-deal'' then bored_together.dd_view(m.state,case when m.p1=viewer then 1 else 2 end) else m.state end'));
end $patch$;
alter table bored_together.matches drop constraint if exists matches_game_check;
alter table bored_together.matches add constraint matches_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal') or (game='connect-four' and status in ('completed','cancelled','expired')));
alter table bored_together.queue drop constraint if exists queue_game_check;
alter table bored_together.queue add constraint queue_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal'));
alter table bored_together.invites drop constraint if exists invites_game_check;
alter table bored_together.invites add constraint invites_game_check check (game in ('8ball','2048','mahjong','tank2','ashcrown','chess','scrabble','risk','battleship','checkers','dungeon-deal') or (game='connect-four' and status in ('accepted','claimed','cancelled')));
notify pgrst,'reload schema';
commit;

