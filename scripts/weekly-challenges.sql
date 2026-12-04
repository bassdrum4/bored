create table if not exists public.weekly_events (
 id text primary key, starts_at timestamptz not null, ends_at timestamptz not null,
 lower_is_better boolean not null, min_value integer not null, max_value integer not null,
 check (ends_at > starts_at and min_value > 0 and max_value >= min_value)
);
create table if not exists public.weekly_results (
 event_id text not null references public.weekly_events(id), user_id uuid not null references public.profiles(id) on delete cascade,
 value integer not null, achieved_at timestamptz not null default now(), primary key(event_id,user_id)
);
alter table public.weekly_events enable row level security;
alter table public.weekly_results enable row level security;
revoke all on public.weekly_events,public.weekly_results from anon,authenticated;
insert into public.weekly_events values
 ('2026-12-01-circuit','2026-11-30 20:27:56.929352-05','2026-12-07 00:00-05',true,1000,360000),
 ('2026-12-07-2048','2026-12-07 00:00-05','2026-12-14 00:00-05',false,1,4000000),
 ('2026-12-14-typing','2026-12-14 00:00-05','2026-12-21 00:00-05',false,1,250),
 ('2026-12-21-aim','2026-12-21 00:00-05','2026-12-28 00:00-05',false,1,300),
 ('2026-12-28-circuit','2026-12-28 00:00-05','2027-01-04 00:00-05',true,1000,360000)
 on conflict (id) do nothing;
create index if not exists weekly_results_board_idx on public.weekly_results(event_id,value,achieved_at);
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


create or replace function public.weekly_board(p_event text)
returns table(rank bigint,handle text,value integer,participants bigint)
language sql stable security definer set search_path = '' as $$
 with ranked as (
 select row_number() over(order by case when e.lower_is_better then r.value else -r.value end,r.achieved_at,r.user_id) as rank,
 p.handle,r.value,count(*) over() as participants,r.user_id
 from public.weekly_results r join public.weekly_events e on e.id=r.event_id
 join public.profiles p on p.id=r.user_id where e.id=p_event
 ) select rank,handle,value,participants from ranked where rank<=20 or user_id=auth.uid() order by rank;
$$;
revoke all on function public.submit_weekly(text,integer) from public,anon;
grant execute on function public.submit_weekly(text,integer) to authenticated;
revoke all on function public.weekly_board(text) from public;
grant execute on function public.weekly_board(text) to anon,authenticated;
