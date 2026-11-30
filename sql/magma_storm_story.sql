-- Magma Storm Story Mode and Double-Down boards.
-- Not applied yet: run this in the Supabase SQL editor. Safe to run more than once.
--
-- Two boards, read by src/hub/magma.js ("board" with mode "story" or "double"):
--   Story – fastest clear          magma_storm_story: one row per cleared ladder, its time in seconds
--   Double-Down – biggest cash-out magma_storm_dd:    one row per cash-out, the bet, the cash-out, the games won
-- Clients never write rows directly. The only way in is the two submit_* functions, which refuse what a
-- real run cannot produce. Neither board counts toward the casino's shared daily win cap
-- (casino_daily_net in sql/casino_cap.sql reads only the Quick Play tables).

create table if not exists public.magma_storm_story (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  seconds    integer not null check (seconds between 360 and 36000),
  revives    integer not null default 0 check (revives between 0 and 999),
  created_at timestamptz not null default now()
);
create index if not exists magma_storm_story_seconds_idx on public.magma_storm_story (seconds, created_at);
create index if not exists magma_storm_story_user_idx on public.magma_storm_story (user_id);

create table if not exists public.magma_storm_dd (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  bet        integer not null check (bet between 10 and 500),
  cashout    integer not null check (cashout between 20 and 8000),
  wins       integer not null check (wins between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists magma_storm_dd_cashout_idx on public.magma_storm_dd (cashout desc, wins desc, created_at);
create index if not exists magma_storm_dd_user_idx on public.magma_storm_dd (user_id);

alter table public.magma_storm_story enable row level security;
alter table public.magma_storm_dd enable row level security;
drop policy if exists "magma storm story is public" on public.magma_storm_story;
create policy "magma storm story is public" on public.magma_storm_story for select to anon, authenticated using (true);
drop policy if exists "magma storm dd is public" on public.magma_storm_dd;
create policy "magma storm dd is public" on public.magma_storm_dd for select to anon, authenticated using (true);
revoke all on public.magma_storm_story from anon, authenticated;
revoke all on public.magma_storm_dd from anon, authenticated;
grant select on public.magma_storm_story to anon, authenticated;
grant select on public.magma_storm_dd to anon, authenticated;

-- A cleared ladder. Four boards, two of them 7x7, take many minutes, so anything under 360 seconds is
-- refused, and a player posts at most 10 clears a day.
create or replace function public.submit_magma_storm_story(p_seconds integer, p_revives integer)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  uid uuid := auth.uid();
  day_start timestamptz := date_trunc('day', now() at time zone 'America/Detroit') at time zone 'America/Detroit';
  day_rows integer;
begin
  if uid is null then raise exception 'sign in to post a score'; end if;
  if p_seconds is null or p_seconds < 360 or p_seconds > 36000 then raise exception 'seconds is out of range'; end if;
  if p_revives is null or p_revives < 0 or p_revives > 999 then raise exception 'revives is out of range'; end if;
  perform pg_advisory_xact_lock(hashtext('magma_storm_story:' || uid::text));
  select count(*) into day_rows from magma_storm_story where user_id = uid and created_at >= day_start;
  if day_rows >= 10 then raise exception 'too many clears today'; end if;
  insert into magma_storm_story (user_id, seconds, revives) values (uid, p_seconds, p_revives);
end;
$function$;
revoke all on function public.submit_magma_storm_story(integer, integer) from public, anon;
grant execute on function public.submit_magma_storm_story(integer, integer) to authenticated;

-- A Double-Down cash-out. Every game won doubles the bank, at most 4 times (16x), so a cash-out is
-- exactly bet x 2^min(wins, 4) with at least 1 win; anything else is refused. Each game is minutes
-- long at the table, so a player posts at most 50 cash-outs a day.
create or replace function public.submit_magma_storm_dd(p_bet integer, p_cashout integer, p_wins integer)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  uid uuid := auth.uid();
  day_start timestamptz := date_trunc('day', now() at time zone 'America/Detroit') at time zone 'America/Detroit';
  day_rows integer;
begin
  if uid is null then raise exception 'sign in to post a score'; end if;
  if p_bet is null or p_bet < 10 or p_bet > 500 then raise exception 'bet is out of range'; end if;
  if p_wins is null or p_wins < 1 or p_wins > 500 then raise exception 'wins is out of range'; end if;
  if p_cashout is null or p_cashout <> p_bet * (2 ^ least(p_wins, 4))::integer then raise exception 'cashout does not match the bet'; end if;
  perform pg_advisory_xact_lock(hashtext('magma_storm_dd:' || uid::text));
  select count(*) into day_rows from magma_storm_dd where user_id = uid and created_at >= day_start;
  if day_rows >= 50 then raise exception 'too many cash-outs today'; end if;
  insert into magma_storm_dd (user_id, bet, cashout, wins) values (uid, p_bet, p_cashout, p_wins);
end;
$function$;
revoke all on function public.submit_magma_storm_dd(integer, integer, integer) from public, anon;
grant execute on function public.submit_magma_storm_dd(integer, integer, integer) to authenticated;

-- Story board: each player's fastest clear, fastest first.
create or replace function public.magma_storm_story_top()
returns table (handle text, seconds integer, clears bigint)
language sql
stable
security definer
set search_path = public
as $function$
  select coalesce(p.handle, 'unnamed'), min(s.seconds), count(*)
    from magma_storm_story s
    left join profiles p on p.id = s.user_id
   group by s.user_id, p.handle
   order by 2 asc, 3 desc
   limit 10;
$function$;
revoke all on function public.magma_storm_story_top() from public;
grant execute on function public.magma_storm_story_top() to anon, authenticated;

-- Double-Down board: each player's biggest cash-out, then the most games won.
create or replace function public.magma_storm_dd_top()
returns table (handle text, cashout integer, wins integer)
language sql
stable
security definer
set search_path = public
as $function$
  select handle, cashout, wins from (
    select distinct on (d.user_id) coalesce(p.handle, 'unnamed') as handle, d.cashout, d.wins
      from magma_storm_dd d
      left join profiles p on p.id = d.user_id
     order by d.user_id, d.cashout desc, d.wins desc
  ) best
  order by cashout desc, wins desc
  limit 10;
$function$;
revoke all on function public.magma_storm_dd_top() from public;
grant execute on function public.magma_storm_dd_top() to anon, authenticated;
