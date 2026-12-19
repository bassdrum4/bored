-- Show the busiest actual hour, not the same clock hour summed across days.
do $migration$
declare original text; revised text;
begin
  select pg_get_functiondef('public.site_analytics_v1(date,date)'::regprocedure) into original;
  revised := replace(original,
    'select to_char(s.first_at at time zone ''America/Detroit'',''HH24'') as hour,',
    'select date_trunc(''hour'', s.first_at at time zone ''America/Detroit'') as hour_at,');
  revised := replace(revised,
    'select hour, players, sessions from hourly order by players desc, sessions desc, hour limit 1',
    'select hour_at, players, sessions from hourly order by players desc, sessions desc, hour_at limit 1');
  revised := replace(revised,
    '''hour'',coalesce((select jsonb_build_object(''hour'',hour,''players'',players,''sessions'',sessions) from peak_hour),''null''::jsonb),',
    '''hour'',coalesce((select jsonb_build_object(''date'',to_char(hour_at,''YYYY-MM-DD''),''hour'',to_char(hour_at,''HH24''),''players'',players,''sessions'',sessions) from peak_hour),''null''::jsonb),');
  if revised = original
     or position('as hour_at' in revised) = 0
     or position('from hourly order by players desc, sessions desc, hour_at limit 1' in revised) = 0
     or position('to_char(hour_at,''YYYY-MM-DD'')' in revised) = 0 then
    raise exception 'Unexpected site_analytics_v1 definition';
  end if;
  execute revised;
end
$migration$;
notify pgrst, 'reload schema';
commit;
