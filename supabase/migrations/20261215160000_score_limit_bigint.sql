-- Chained Bored Slots pots can pass the 32-bit score ceiling. Widen the shared
-- score path to bigint and allow up to JavaScript's largest exact integer; the
-- scores.score double precision column already holds that range exactly.
begin;

-- These two views read scores.value, so drop them before widening the column.
drop view if exists public.leaderboard_top;
drop view if exists public.leaderboard;

alter table public.score_rules
  alter column min_value type bigint,
  alter column max_value type bigint;

alter table public.scores
  alter column value type bigint;

alter table public.score_receipts
  alter column value type bigint;

alter table public.score_submissions
  alter column value type bigint;

alter table public.leaderboard_record_events
  alter column value type bigint;

create view public.leaderboard as
select s.game, p.handle, s.value, s.updated_at
from public.scores s
join public.profiles p on p.id = s.user_id
union all
select 'trackbound-career-pace'::text as game, career.handle,
  career.pace_bp as value, now() as updated_at
from public.trackbound_campaign_board() career(handle, pace_bp, records)
where career.pace_bp is not null;

grant select on public.leaderboard to anon, authenticated, service_role;

create view public.leaderboard_top as
with board as materialized (
  select leaderboard.game, leaderboard.handle, leaderboard.value
  from public.leaderboard
  where leaderboard.value > 0 and leaderboard.handle is not null
), pace as (
  select lower(btrim(board.handle)) as player, min(board.value) as pace
  from board
  where board.game = 'trackbound-career-pace'::text
  group by lower(btrim(board.handle))
), ranked as (
  select l.game, l.handle, l.value,
    row_number() over (partition by l.game order by
      case when r.better = 'low'::text then l.value else null::bigint end,
      case when coalesce(r.better, 'high'::text) <> 'low'::text then l.value else null::bigint end desc nulls last,
      lower(l.handle)) as place,
    rank() over (partition by l.game order by p.pace,
      case when p.pace is null then l.value else null::bigint end desc nulls last) as pace_place
  from board l
  left join public.score_rules r on r.game = l.game
  left join pace p on l.game = 'trackbound'::text and p.player = lower(btrim(l.handle))
  where l.game <> 'trackbound-career-pace'::text
), candidates as (
  select ranked.game, ranked.handle, ranked.value
  from ranked
  where (ranked.game = 'trackbound'::text and ranked.pace_place <= 3)
     or (ranked.game <> 'trackbound'::text and ranked.place <= 3)
)
select candidates.game, candidates.handle, candidates.value
from candidates
union all
select b.game, b.handle, b.value
from board b
where b.game = 'trackbound-career-pace'::text
  and exists (select 1 from candidates c
    where c.game = 'trackbound'::text
      and lower(btrim(c.handle)) = lower(btrim(b.handle)));

grant select on public.leaderboard_top to anon, authenticated, service_role;

-- Replace the old integer overloads rather than leaving an ambiguous pair.
drop function if exists public.submit_score(text, integer, boolean);
drop function if exists public.submit_score(text, integer);
drop function if exists public.review_score_receipt(uuid, text, integer, boolean);

create function public.submit_score(p_game text, p_value bigint, p_receipt boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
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
        value=case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end,
        score=(case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end)::double precision,
        updated_at=now()
      returning value into stored;
  end if;
  insert into public.score_receipts(user_id,game,value,status,flags)
    values(uid,p_game,p_value,verdict,flags)
    on conflict(user_id,game,value) do update set status=excluded.status,flags=excluded.flags
    where public.score_receipts.status='pending';
  if verdict = 'accepted' then
    update public.player_badge_collections set checked_at = null where user_id = uid;
  end if;
  return jsonb_build_object('status',verdict,'best',coalesce(stored,prior));
end;
$$;
revoke all on function public.submit_score(text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.submit_score(text,bigint,boolean) to authenticated;

create function public.submit_score(p_game text, p_value bigint)
returns bigint language plpgsql security definer set search_path to '' as $$
declare receipt jsonb;
begin
  receipt := public.submit_score(p_game,p_value,true);
  return coalesce((receipt->>'best')::bigint,0);
end;
$$;
revoke all on function public.submit_score(text,bigint) from public, anon, authenticated;
grant execute on function public.submit_score(text,bigint) to authenticated;

create function public.review_score_receipt(p_user uuid, p_game text, p_value bigint, p_approve boolean)
returns void language plpgsql set search_path to '' as $$
declare r record;
begin
  if p_approve is null then raise exception 'decision required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':' || p_game,0));
  select better into r from public.score_rules where game=p_game;
  if not found then raise exception 'unknown game'; end if;
  update public.score_receipts set status=case when p_approve then 'accepted' else 'rejected' end,reviewed_at=now()
    where user_id=p_user and game=p_game and value=p_value and status='pending';
  if not found then raise exception 'no pending receipt'; end if;
  if p_approve then
    insert into public.score_submissions(user_id,game,value) values(p_user,p_game,p_value);
    insert into public.scores as s(user_id,game,value,score,updated_at)
      values(p_user,p_game,p_value,p_value::double precision,now())
      on conflict(user_id,game) do update set
        value=case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end,
        score=(case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end)::double precision,
        updated_at=now();
  end if;
end;
$$;
revoke all on function public.review_score_receipt(uuid,text,bigint,boolean) from public, anon, authenticated;
grant execute on function public.review_score_receipt(uuid,text,bigint,boolean) to service_role;
grant insert, update on public.score_receipts to service_role;

create or replace function public.publish_leaderboard_record()
returns trigger language plpgsql security definer set search_path to '' as $$
declare
  direction text; rival bigint; player_handle text; event_id uuid;
begin
  if new.value is null or new.value <= 0 or new.game='trackbound-career-pace' then return new; end if;
  if tg_op='UPDATE' and old.value is not distinct from new.value then return new; end if;
  select better into direction from public.score_rules where game=new.game;
  if direction='low' then
    select value into rival from public.scores where game=new.game and user_id<>new.user_id and value>0 order by score asc limit 1;
    if rival is null or new.value>=rival then return new; end if;
    if tg_op='UPDATE' and old.value<rival then return new; end if;
  else
    select value into rival from public.scores where game=new.game and user_id<>new.user_id and value>0 order by score desc limit 1;
    if rival is null or new.value<=rival then return new; end if;
    if tg_op='UPDATE' and old.value>rival then return new; end if;
  end if;
  select handle into player_handle from public.profiles where id=new.user_id;
  if player_handle is null then return new; end if;
  insert into public.leaderboard_record_events(game,id,handle,value,created_at)
  values(new.game,gen_random_uuid(),player_handle,new.value,clock_timestamp())
  on conflict(game) do update set id=excluded.id,handle=excluded.handle,value=excluded.value,created_at=excluded.created_at
  returning id into event_id;
  begin
    perform net.http_post(url:='https://bored-presence-gfd9.onrender.com/leaderboard-record',
      body:=jsonb_build_object('id',event_id),timeout_milliseconds:=10000);
  exception when others then
    raise warning 'record notification could not be queued';
  end;
  return new;
end;
$$;

update public.score_rules
set max_value = 9007199254740991
where game = 'bored-slots';

notify pgrst, 'reload schema';
commit;
