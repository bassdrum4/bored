CREATE OR REPLACE FUNCTION public.submit_score(p_game text, p_value integer, p_receipt boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  uid uuid := (select auth.uid());
  r record;
  prior integer;
  stored integer;
  previous_status text;
  flags text[] := '{}';
  verdict text := 'accepted';
begin
  if uid is null or not exists(select 1 from public.profiles where id=uid) then
    raise exception 'choose a display name before posting scores';
  end if;
  select better,min_value,max_value into r from public.score_rules where game=p_game;
  if not found or p_value is null or p_value<=0 then
    raise exception 'unknown game or invalid score';
  end if;
  -- Serialize one account/board, including retry after a lost response.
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
    -- Shadow only: unusually large changes, never automatic fraud decisions.
    if prior is not null and ((r.better='high' and p_value::bigint>prior::bigint*5)
      or (r.better='low' and p_value::bigint*5<prior::bigint)) then
      flags := array_append(flags,'large_improvement');
    end if;
    if (select count(*) from (select 1 from public.score_submissions
      where user_id=uid and game=p_game and received_at>now()-interval '1 minute' limit 15) q)>=15 then
      flags := array_append(flags,'submission_burst');
    end if;
    -- Top-three candidates get a shadow flag, not a block. Trackmania has
    -- a separate pace-based ranking and is deliberately excluded here.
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
        value=case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end,
        score=(case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end)::double precision,
        updated_at=now()
      returning value into stored;
  end if;
  insert into public.score_receipts(user_id,game,value,status,flags)
    values(uid,p_game,p_value,verdict,flags)
    on conflict(user_id,game,value) do update set status=excluded.status,flags=excluded.flags
    where public.score_receipts.status='pending';
  return jsonb_build_object('status',verdict,'best',coalesce(stored,prior));
end;
$function$
;

-- Old clients use the same path so the legacy endpoint cannot bypass the ledger.
-- They get the previous best (or zero) for a non-accepted result; the new
-- client uses the structured overload and displays the actual receipt state.
create or replace function public.submit_score(p_game text,p_value integer)
returns integer language plpgsql security definer set search_path='' as $$
declare receipt jsonb;
begin
  receipt := public.submit_score(p_game,p_value,true);
  return coalesce((receipt->>'best')::integer,0);
end;
$$;
revoke all on function public.submit_score(text,integer) from public,anon,authenticated;
grant execute on function public.submit_score(text,integer) to authenticated;
