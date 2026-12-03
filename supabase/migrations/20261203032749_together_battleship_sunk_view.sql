create or replace function bored_together.battleship_view(s jsonb,seat integer)
returns jsonb language sql immutable set search_path='' as $bs$
 select jsonb_build_object('fleet',coalesce(s->'fleets'->(seat::text),'[]'::jsonb),
 'placed',s->'fleets' ? (seat::text),'ready',(s->'fleets' ? '1') and (s->'fleets' ? '2'),
 'outgoing',s->'shots'->(seat::text),'incoming',s->'shots'->((3-seat)::text),'winner',s->'winner',
 'sunk',coalesce((select jsonb_agg(jsonb_build_object('index',ord-1,'cells',ship) order by ord)
 from jsonb_array_elements(coalesce(s->'fleets'->((3-seat)::text),'[]'::jsonb)) with ordinality as f(ship,ord)
 where not exists(select 1 from jsonb_array_elements(ship) c(cell)
 where not exists(select 1 from jsonb_array_elements(s->'shots'->(seat::text)) h(shot)
 where h.shot->'cell'=c.cell and h.shot->'hit'='true'::jsonb))), '[]'::jsonb));
$bs$;
revoke all on function bored_together.battleship_view(jsonb,integer) from public,anon,authenticated;

