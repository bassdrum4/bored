-- submit_score skips the scores UPDATE when a submission is not a new best.
create or replace function public.submit_score(p_game text, p_value bigint, p_receipt boolean)
returns jsonb language plpgsql security definer set search_path to '' as $function$
declare
  uid uuid := (select auth.uid());
  r record;
  prior bigint;
  stored bigint;
  previous_status text;
  flags text[] := '{}';
  verdict text := 'accepted';
begin
  if uid is null or not exists(select 1 from public.profiles where id=uid) then
    raise exception 'choose a display name before posting scores';
  end if;
  if leaderboard_private.is_banned(uid) then return jsonb_build_object('status','banned','best',null); end if;
  select better,min_value,max_value into r from public.score_rules where game=p_game;
  if not found or p_value is null or p_value<=0 then
    raise exception 'unknown game or invalid score';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text || ':' || p_game,0));
  select value into prior from public.scores where user_id=uid and game=p_game;
  select status into previous_status from public.score_receipts
    where user_id=uid and game=p_game and value=p_value;
  if previous_status in ('accepted','rejected') then
    return jsonb_build_object('status',previous_status,'best',prior);
  end if;
  if p_game='wordle' and p_value>6 then
    verdict := 'rejected';
    flags := array_append(flags,'impossible_wordle_guess_count');
  elsif p_value<r.min_value or p_value>r.max_value then
    verdict := 'pending';
    flags := array_append(flags,'outside_configured_bounds');
  else
    if prior is not null and ((r.better='high' and p_value>prior*5)
      or (r.better='low' and p_value*5<prior)) then
      flags := array_append(flags,'large_improvement');
    end if;
    if (select count(*) from (select 1 from public.score_submissions
      where user_id=uid and game=p_game and received_at>now()-interval '1 minute' limit 15) q)>=15 then
      flags := array_append(flags,'submission_burst');
    end if;
    if p_game<>'trackbound' and (prior is null or
      (r.better='high' and p_value>prior) or (r.better='low' and p_value<prior)) then
      if r.better='high' then
        if (select count(*) from (select 1 from public.scores
           where game=p_game and score>p_value::double precision limit 3) q)<3 then
          flags := array_append(flags,'top_three_candidate');
        end if;
      elsif r.better='low' then
        if (select count(*) from (select 1 from public.scores
           where game=p_game and score<p_value::double precision limit 3) q)<3 then
          flags := array_append(flags,'top_three_candidate');
        end if;
      end if;
    end if;
    insert into public.score_submissions(user_id,game,value) values(uid,p_game,p_value);
    insert into public.scores as s(user_id,game,value,score,updated_at)
      values(uid,p_game,p_value,p_value::double precision,now())
      on conflict(user_id,game) do update set
        value=excluded.value,
        score=excluded.score,
        updated_at=now()
      where case when r.better='high' then excluded.value > s.value else excluded.value < s.value end
      returning value into stored;
  end if;
  insert into public.score_receipts(user_id,game,value,status,flags)
    values(uid,p_game,p_value,verdict,flags)
    on conflict(user_id,game,value) do update set status=excluded.status,flags=excluded.flags
    where public.score_receipts.status='pending';
  if verdict = 'accepted' then
    if stored is not null then
      update public.player_badge_collections set checked_at = null where user_id = uid;
    end if;
  end if;
  return jsonb_build_object('status',verdict,'best',coalesce(stored,prior));
end;
$function$;

-- Queue score push work for a worker instead of doing it in the write trigger.
create or replace function public.push_score_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.score is not distinct from new.score then
    return null;
  end if;
  insert into public.push_events (channel, type, payload)
  values ('game:' || new.game, 'score.changed', jsonb_build_object(
    'user_id', new.user_id, 'game', new.game, 'score', new.score, 'value', new.value));
  return null;
end $$;

create index if not exists push_events_pending_idx
  on public.push_events (id) where request_id is null and error is null;

create or replace function public.dispatch_push_events()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_url text;
  v_token text;
  v_gateway_key text;
  v_request_id bigint;
  v_sent integer := 0;
  e record;
begin
  if not pg_try_advisory_xact_lock(pg_catalog.hashtextextended('dispatch_push_events', 0)) then
    return 0;
  end if;
  select
    max(value) filter (where key = 'project_url'),
    max(value) filter (where key = 'trigger_token'),
    max(value) filter (where key = 'gateway_key')
  into v_url, v_token, v_gateway_key
  from public.push_config
  where key in ('project_url', 'trigger_token', 'gateway_key');
  if v_url is null or v_token is null then
    update public.push_events
       set error = 'push_config is missing project_url or trigger_token'
     where request_id is null and error is null
       and created_at > now() - interval '10 minutes';
    return 0;
  end if;
  if v_gateway_key is null then
    update public.push_events
       set error = 'push_config.gateway_key is missing; call push-send GET once'
     where request_id is null and error is null
       and created_at > now() - interval '10 minutes';
    return 0;
  end if;
  for e in
    select id, channel, type, payload
    from public.push_events
    where request_id is null and error is null
      and created_at > now() - interval '10 minutes'
    order by id
    limit 100
    for update skip locked
  loop
    begin
      v_request_id := net.http_post(
        url := rtrim(v_url, '/') || '/functions/v1/push-send',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'apikey', v_gateway_key,
          'Authorization', 'Bearer ' || v_gateway_key,
          'x-push-token', v_token
        ),
        body := jsonb_build_object(
          'event_id', e.id,
          'channel', e.channel,
          'type', e.type,
          'payload', e.payload
        ),
        timeout_milliseconds := 5000
      );
      update public.push_events set request_id = v_request_id where id = e.id;
      v_sent := v_sent + 1;
    exception when others then
      update public.push_events set error = sqlerrm where id = e.id;
    end;
  end loop;
  return v_sent;
end $$;
revoke all on function public.dispatch_push_events() from public, anon, authenticated;
grant execute on function public.dispatch_push_events() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'dispatch-push-events') then
      perform cron.unschedule((select jobid from cron.job where jobname = 'dispatch-push-events' limit 1));
    end if;
    perform cron.schedule('dispatch-push-events', '* * * * *', 'select public.dispatch_push_events()');
  end if;
end $$;

notify pgrst, 'reload schema';
