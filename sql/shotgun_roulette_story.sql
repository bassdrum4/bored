-- Shotgun Roulette Story Mode and Double or Nothing boards.
-- Not applied yet: run this in the Supabase SQL editor. Safe to run more than once.
--
-- Two boards, read by src/hub/roulette.js ("board" with mode "story" or "don"):
--   Story – fastest clear          shotgun_roulette_story: one row per cleared ladder, its time in seconds
--   Double or Nothing – biggest    shotgun_roulette_don:   one row per cash-out, the bet, the cash-out, the rounds
-- Clients never write rows directly. The only way in is the two submit_* functions, which refuse what a
-- real run cannot produce. Neither board counts toward the 3,000-token daily win cap (that is
-- shotgun_roulette_scores, which these functions never touch).

create table if not exists public.shotgun_roulette_story (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  seconds    integer not null check (seconds between 150 and 36000),
  revives    integer not null default 0 check (revives between 0 and 999),
  created_at timestamptz not null default now()
);
create index if not exists shotgun_roulette_story_seconds_idx on public.shotgun_roulette_story (seconds, created_at);
create index if not exists shotgun_roulette_story_user_idx on public.shotgun_roulette_story (user_id);

create table if not exists public.shotgun_roulette_don (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references auth.users (id) on delete cascade,
  bet        integer not null check (bet between 10 and 500),
  cashout    integer not null check (cashout between 20 and 8000),
  rounds     integer not null check (rounds between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists shotgun_roulette_don_cashout_idx on public.shotgun_roulette_don (cashout desc, rounds desc, created_at);
create index if not exists shotgun_roulette_don_user_idx on public.shotgun_roulette_don (user_id);

alter table public.shotgun_roulette_story enable row level security;
alter table public.shotgun_roulette_don enable row level security;
drop policy if exists "shotgun roulette story is public" on public.shotgun_roulette_story;
create policy "shotgun roulette story is public" on public.shotgun_roulette_story for select to anon, authenticated using (true);
drop policy if exists "shotgun roulette don is public" on public.shotgun_roulette_don;
create policy "shotgun roulette don is public" on public.shotgun_roulette_don for select to anon, authenticated using (true);
revoke all on public.shotgun_roulette_story from anon, authenticated;
revoke all on public.shotgun_roulette_don from anon, authenticated;
grant select on public.shotgun_roulette_story to anon, authenticated;
grant select on public.shotgun_roulette_don to anon, authenticated;

-- A cleared ladder. Four stages take minutes, so anything under 150 seconds is refused, and a player
-- posts at most 20 clears a day.
create or replace function public.submit_shotgun_roulette_story(p_seconds integer, p_revives integer)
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
  if p_seconds is null or p_seconds < 150 or p_seconds > 36000 then raise exception 'seconds is out of range'; end if;
  if p_revives is null or p_revives < 0 or p_revives > 999 then raise exception 'revives is out of range'; end if;
  perform pg_advisory_xact_lock(hashtext('shotgun_roulette_story:' || uid::text));
  select count(*) into day_rows from shotgun_roulette_story where user_id = uid and created_at >= day_start;
  if day_rows >= 20 then raise exception 'too many clears today'; end if;
  insert into shotgun_roulette_story (user_id, seconds, revives) values (uid, p_seconds, p_revives);
end;
$function$;
revoke all on function public.submit_shotgun_roulette_story(integer, integer) from public, anon;
grant execute on function public.submit_shotgun_roulette_story(integer, integer) to authenticated;

-- A Double or Nothing cash-out. The bank doubles once per round survived, at most 4 times (16x), so a
-- cash-out is exactly bet x 2^min(rounds, 4); anything else is refused. Each round takes real time at the
-- table, so a player posts at most 100 cash-outs a day.
create or replace function public.submit_shotgun_roulette_don(p_bet integer, p_cashout integer, p_rounds integer)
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
  if p_rounds is null or p_rounds < 1 or p_rounds > 500 then raise exception 'rounds is out of range'; end if;
  if p_cashout is null or p_cashout <> p_bet * (2 ^ least(p_rounds, 4))::integer then raise exception 'cashout does not match the bet'; end if;
  perform pg_advisory_xact_lock(hashtext('shotgun_roulette_don:' || uid::text));
  select count(*) into day_rows from shotgun_roulette_don where user_id = uid and created_at >= day_start;
  if day_rows >= 100 then raise exception 'too many cash-outs today'; end if;
  insert into shotgun_roulette_don (user_id, bet, cashout, rounds) values (uid, p_bet, p_cashout, p_rounds);
end;
$function$;
revoke all on function public.submit_shotgun_roulette_don(integer, integer, integer) from public, anon;
grant execute on function public.submit_shotgun_roulette_don(integer, integer, integer) to authenticated;

-- Story board: each player's fastest clear, fastest first.
create or replace function public.shotgun_roulette_story_top()
returns table (handle text, seconds integer, clears bigint)
language sql
stable
security definer
set search_path = public
as $function$
  select coalesce(p.handle, 'unnamed'), min(s.seconds), count(*)
    from shotgun_roulette_story s
    left join profiles p on p.id = s.user_id
   group by s.user_id, p.handle
   order by 2 asc, 3 desc
   limit 10;
$function$;
revoke all on function public.shotgun_roulette_story_top() from public;
grant execute on function public.shotgun_roulette_story_top() to anon, authenticated;

-- Double or Nothing board: each player's biggest cash-out, then the most rounds survived.
create or replace function public.shotgun_roulette_don_top()
returns table (handle text, cashout integer, rounds integer)
language sql
stable
security definer
set search_path = public
as $function$
  select handle, cashout, rounds from (
    select distinct on (d.user_id) coalesce(p.handle, 'unnamed') as handle, d.cashout, d.rounds
      from shotgun_roulette_don d
      left join profiles p on p.id = d.user_id
     order by d.user_id, d.cashout desc, d.rounds desc
  ) best
  order by cashout desc, rounds desc
  limit 10;
$function$;
revoke all on function public.shotgun_roulette_don_top() from public;
grant execute on function public.shotgun_roulette_don_top() to anon, authenticated;
