-- Aggregate raw events once into compact session rows; do not spool the
-- full event JSON to a temporary CTE just to count it again.
-- Keep the original date bounds, staff exclusion, metrics and permissions.
do $migration$
declare original text; revised text;
begin
  select pg_get_functiondef('public.analytics_rollup_v1(timestamptz,timestamptz)'::regprocedure) into original;
  revised := replace(original, 'clean as materialized (', 'clean as (');
  revised := replace(revised, 'select session_id,game,min(received_at) first_at,', 'select session_id,game,count(*) as event_count,min(received_at) first_at,');
  revised := replace(revised, '''events'',(select count(*) from clean),', '''events'',coalesce(sum(event_count),0),');
  revised := replace(revised, 'clean_ui as materialized (', 'clean_ui as (');
  if revised = original or position('count(*) as event_count' in revised) = 0 or position('coalesce(sum(event_count),0)' in revised) = 0 or position('clean as materialized (' in revised) > 0 then
    raise exception 'Unexpected analytics_rollup_v1 definition';
  end if;
  execute revised;
end
$migration$;
-- Scope extra memory only to these admin-only reports, not the app's
-- hundreds of concurrent API operations.
alter function public.analytics_rollup_v1(timestamptz,timestamptz) set work_mem = '8MB';
alter function public.analytics_users_v1() set work_mem = '8MB';
