alter table public.weekly_events add column if not exists regular_game text references public.score_rules(game);
update public.weekly_events set regular_game=case id
 when '2026-12-01-circuit' then 'circuit'
 when '2026-12-07-2048' then '2048'
 when '2026-12-14-typing' then 'typing-test'
 when '2026-12-21-aim' then 'aim-lab'
 when '2026-12-28-circuit' then 'circuit' end
where id in ('2026-12-01-circuit','2026-12-07-2048','2026-12-14-typing','2026-12-21-aim','2026-12-28-circuit');

create or replace function public.submit_weekly(p_event text,p_value integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare e public.weekly_events%rowtype; u uuid := auth.uid(); best integer; prior integer; direction text;
begin
 if u is null or not exists(select 1 from public.profiles where id=u) then raise exception 'Sign in first'; end if;
 select * into e from public.weekly_events where id=p_event;
 if not found or now() < e.starts_at or now() >= e.ends_at or p_value is null or p_value < e.min_value or p_value > e.max_value then raise exception 'Invalid or closed weekly challenge'; end if;
 insert into public.weekly_results(event_id,user_id,value) values(p_event,u,p_value)
 on conflict(event_id,user_id) do update set value=excluded.value, achieved_at=now()
 where case when e.lower_is_better then excluded.value<weekly_results.value else excluded.value>weekly_results.value end;
 select value into best from public.weekly_results where event_id=p_event and user_id=u;
 if e.regular_game is not null then
   select better into direction from public.score_rules where game=e.regular_game;
   select value into prior from public.scores where user_id=u and game=e.regular_game;
   if prior is null or (direction='low' and best<prior) or (direction='high' and best>prior) then
     perform public.submit_score(e.regular_game,best,true);
   end if;
 end if;
 return best;
end $$;
revoke all on function public.submit_weekly(text,integer) from public,anon;
grant execute on function public.submit_weekly(text,integer) to authenticated;

-- Backfill the already earned results through the normal score receipt validator.
do $$
declare row_record record; saved_sub text := current_setting('request.jwt.claim.sub',true); saved_claims text := current_setting('request.jwt.claims',true);
begin
 for row_record in
   select w.user_id,e.regular_game,w.value from public.weekly_results w
   join public.weekly_events e on e.id=w.event_id
   join public.score_rules r on r.game=e.regular_game
   left join public.scores s on s.user_id=w.user_id and s.game=e.regular_game
   where w.value between r.min_value and r.max_value
   and (s.user_id is null or (r.better='low' and w.value<s.value) or (r.better='high' and w.value>s.value))
 loop
   perform set_config('request.jwt.claim.sub',row_record.user_id::text,true);
   perform set_config('request.jwt.claims',jsonb_build_object('sub',row_record.user_id,'role','authenticated')::text,true);
   perform public.submit_score(row_record.regular_game,row_record.value,true);
 end loop;
 perform set_config('request.jwt.claim.sub',coalesce(saved_sub,''),true);
 perform set_config('request.jwt.claims',coalesce(saved_claims,''),true);
end $$;
