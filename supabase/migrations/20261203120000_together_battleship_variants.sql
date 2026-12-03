begin;
-- Battleship firing rules are chosen before the game starts:
--   official   — one shot each turn;
--   until-miss — keep firing after a hit until a shot misses;
--   salvo      — as many shots as the shooter still has ships afloat.
-- The rule lives in the match state, so a reload, both seats and the server read
-- the same one. A shot that keeps the turn tells the dispatcher through
-- `keepTurn` rather than teaching the dispatcher Battleship's rules.
create or replace function bored_together.battleship_move(s jsonb,p jsonb,seat integer)
returns jsonb language plpgsql immutable set search_path='' as $bs$
declare k text:=seat::text; o text:=(3-seat)::text; f jsonb; ship jsonb; seen integer[]:='{}'; vals integer[];
 n integer; i integer:=0; c integer; step integer; hit boolean; won boolean:=false; shots jsonb;
 variant text:=coalesce(nullif(s->>'variant',''),'official'); used integer:=coalesce((s->>'turnShots')::integer,0);
 afloat integer; keep boolean:=false;
begin
 if seat not in (1,2) or jsonb_typeof(p) is distinct from 'object' or s->>'winner' is not null then raise exception 'Invalid move.'; end if;
 if variant not in ('official','until-miss','salvo') then raise exception 'Unknown rules.'; end if;
 if not (s->'fleets' ? k) then
  f:=p->'fleet';
  if p-'fleet'-'variant'<>'{}'::jsonb or jsonb_typeof(f) is distinct from 'array' then raise exception 'Deploy five ships first.'; end if;
  if jsonb_array_length(f)<>5 then raise exception 'Deploy five ships first.'; end if;
  for ship in select value from jsonb_array_elements(f) loop
   i:=i+1; n:=(array[5,4,3,3,2])[i];
   if jsonb_typeof(ship) is distinct from 'array' then raise exception 'Invalid ship.'; end if;
   if jsonb_array_length(ship)<>n then raise exception 'Invalid ship length.'; end if;
   if exists(select 1 from jsonb_array_elements(ship) x where jsonb_typeof(x) is distinct from 'number' or x::text !~ '^[0-9]{1,2}$') then raise exception 'Invalid cell.'; end if;
   select array_agg(value::text::integer order by ordinality) into vals from jsonb_array_elements(ship) with ordinality;
   step:=vals[2]-vals[1];
   if step not in (1,10) or (step=1 and vals[1]/10<>vals[n]/10) then raise exception 'Ships must be straight.'; end if;
   for j in 1..n loop
    c:=vals[j]; if c<>vals[1]+(j-1)*step or c=any(seen) then raise exception 'Ships overlap or are not contiguous.'; end if;
    seen:=array_append(seen,c);
   end loop;
  end loop;
  -- The first fleet to deploy names the rules; the other seat sees them and
  -- deploys under them. An older match, which stored no rule, is official.
  if p ? 'variant' then
   if jsonb_typeof(p->'variant') is distinct from 'string' or p->>'variant' not in ('official','until-miss','salvo') then raise exception 'Unknown rules.'; end if;
   if coalesce(s->'fleets','{}'::jsonb)='{}'::jsonb then variant:=p->>'variant'; s:=jsonb_set(s,'{variant}',to_jsonb(variant),true);
   elsif p->>'variant'<>variant then raise exception 'The rules were already chosen.'; end if;
  end if;
  s:=jsonb_set(s,array['fleets',k],f);
 elsif s->'fleets' ? o then
  if p-'fire'<>'{}'::jsonb or jsonb_typeof(p->'fire') is distinct from 'number' or coalesce(p->>'fire','') !~ '^[0-9]{1,2}$' then raise exception 'Choose an enemy cell.'; end if;
  c:=(p->>'fire')::integer; shots:=s->'shots'->k;
  if exists(select 1 from jsonb_array_elements(shots) x where (x->>'cell')::integer=c) then raise exception 'Already fired there.'; end if;
  hit:=exists(select 1 from jsonb_array_elements(s->'fleets'->o) sh cross join lateral jsonb_array_elements(sh) x where x::text::integer=c);
  shots:=shots||jsonb_build_array(jsonb_build_object('cell',c,'hit',hit));
  s:=jsonb_set(s,array['shots',k],shots);
  won:=(select count(*) from jsonb_array_elements(shots) x where (x->>'hit')::boolean)=17;
  if won then s:=jsonb_set(s,'{winner}',to_jsonb(seat)); end if;
  used:=used+1;
  if won then keep:=false;
  elsif variant='until-miss' then keep:=hit;
  elsif variant='salvo' then
   select count(*) into afloat from jsonb_array_elements(s->'fleets'->k) sh
    where exists(select 1 from jsonb_array_elements(sh) x
     where not exists(select 1 from jsonb_array_elements(s->'shots'->o) h
      where h->'cell'=x and h->'hit'='true'::jsonb));
   keep:=used<afloat;
  end if;
  s:=jsonb_set(s,'{turnShots}',to_jsonb(case when keep then used else 0 end),true);
 else raise exception 'Wait for the other fleet.'; end if;
 return jsonb_build_object('state',s,'won',won,'winnerSeat',case when won then seat else null end,
  'reason','Enemy fleet sunk','keepTurn',keep);
end $bs$;
create or replace function bored_together.battleship_view(s jsonb,seat integer)
returns jsonb language sql immutable set search_path='' as $bs$
 select jsonb_build_object('fleet',coalesce(s->'fleets'->(seat::text),'[]'::jsonb),
 'placed',s->'fleets' ? (seat::text),'ready',(s->'fleets' ? '1') and (s->'fleets' ? '2'),
 'outgoing',coalesce(s->'shots'->(seat::text),'[]'::jsonb),'incoming',coalesce(s->'shots'->((3-seat)::text),'[]'::jsonb),'winner',s->'winner',
 'variant',coalesce(nullif(s->>'variant',''),'official'),
 'variantLocked',coalesce(s->'fleets','{}'::jsonb)<>'{}'::jsonb,
 'turnShots',coalesce((s->>'turnShots')::integer,0),
 'afloat',(select count(*) from jsonb_array_elements(coalesce(s->'fleets'->(seat::text),'[]'::jsonb)) sh
  where exists(select 1 from jsonb_array_elements(sh) c(cell)
   where not exists(select 1 from jsonb_array_elements(coalesce(s->'shots'->((3-seat)::text),'[]'::jsonb)) h(shot)
    where h.shot->'cell'=c.cell and h.shot->'hit'='true'::jsonb))),
 'sunk',coalesce((select jsonb_agg(jsonb_build_object('index',ord-1,'cells',ship) order by ord)
 from jsonb_array_elements(coalesce(s->'fleets'->((3-seat)::text),'[]'::jsonb)) with ordinality as f(ship,ord)
 where not exists(select 1 from jsonb_array_elements(ship) c(cell)
 where not exists(select 1 from jsonb_array_elements(coalesce(s->'shots'->(seat::text),'[]'::jsonb)) h(shot)
 where h.shot->'cell'=c.cell and h.shot->'hit'='true'::jsonb))), '[]'::jsonb));
$bs$;
revoke all on function bored_together.battleship_move(jsonb,jsonb,integer),bored_together.battleship_view(jsonb,integer) from public,anon,authenticated;
-- The dispatcher hands the turn back unless the referee says the turn continues.
do $patch$
declare s text; old text; n text;
begin
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if position('keepTurn' in s)=0 then
  old:='turn_user=other,version=version+1,updated_at=now() where id=mid;';
  if position(old in s)=0 then raise exception 'move anchor missing'; end if;
  n:='turn_user=case when coalesce((transition->>''keepTurn'')::boolean,false) then u else other end,version=version+1,updated_at=now() where id=mid;';
  execute replace(s,old,n);
 end if;
end $patch$;
notify pgrst,'reload schema';
commit;
