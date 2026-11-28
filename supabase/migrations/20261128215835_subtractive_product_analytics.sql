-- Stop retired telemetry from old cached clients, too.
lock table public.product_events in share row exclusive mode;
create or replace function public.ignore_retired_telemetry() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.kind in ('checkpoint','interaction','card_impression','visit','bt_open','bt_view','library_action','tutorial_step','help_open','bt_move','game_result') then return null; end if;
  if new.kind = 'summary' and current_user in ('anon','authenticated','service_role') then return null; end if;
  return new;
end;
$$;
revoke execute on function public.ignore_retired_telemetry() from public;
delete from public.product_events where kind in ('library_action','tutorial_step','help_open','bt_move','game_result');
-- Compact favorite actions by Detroit day, identity, game and action, preserving counts and reporting grain.
with grouped as (
  select (array_agg(id order by received_at,id))[1] as keep_id,
    array_agg(id order by received_at,id) as ids,
    sum(case when details->>'count' ~ '^[1-9][0-9]{0,5}$' then (details->>'count')::integer else 1 end) as total
  from public.product_events where kind='favorite_change'
  group by (received_at at time zone 'America/Detroit')::date,visitor_id,user_id,game,details->>'action'
), updated as (
  update public.product_events p set details = p.details || jsonb_build_object('count',g.total)
  from grouped g where p.id=g.keep_id returning p.id
)
delete from public.product_events p using grouped g where p.id=any(g.ids) and p.id<>g.keep_id;
alter table public.product_events drop constraint product_events_kind_check;
alter table public.product_events add constraint product_events_kind_check check (kind in ('bt_enroll','bt_challenge','bt_random','bt_complete','bt_rematch','bt_delete','bt_leave','favorite_change','save_action','announcement_impression','announcement_click','game_friction'));
-- The dashboards must count the logical actions, not the compacted rows.
do $$
declare original text; revised text;
begin
  select pg_get_functiondef('public.analytics_rollup_v1(timestamp with time zone,timestamp with time zone)'::regprocedure) into original;
  revised := replace(original, 'count(*) events,count(distinct visitor_id) browsers', 'sum(case when kind=''favorite_change'' and details->>''count'' ~ ''^[1-9][0-9]{0,5}$'' then (details->>''count'')::integer else 1 end) events,count(distinct visitor_id) browsers');
  if original = revised then raise exception 'analytics_rollup_v1 expected expression missing'; end if;
  execute revised;
  select pg_get_functiondef('public.game_analytics_v1(text,date,date)'::regprocedure) into original;
  revised := replace(original, 'select e.kind as label, count(*) as events' || chr(10) || '    from public.product_events e', 'select e.kind as label, sum(case when e.kind=''favorite_change'' and e.details->>''count'' ~ ''^[1-9][0-9]{0,5}$'' then (e.details->>''count'')::integer else 1 end) as events' || chr(10) || '    from public.product_events e');
  if original = revised then raise exception 'game_analytics_v1 expected expression missing'; end if;
  execute revised;
end;
$$;
analyze public.product_events;
