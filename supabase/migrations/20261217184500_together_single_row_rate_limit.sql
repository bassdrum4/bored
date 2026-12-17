-- Bored Together's rate limiter stored one row per (user, bucket, window) and
-- cleanup deleted old windows. Every Together call inserted a row, so the small
-- limits table churned through tens of thousands of writes and deletes.
-- Keep one row per user/bucket and reset its count when the window moves.
-- Also skip player_state updates that carry identical data, and keep the
-- leaderboard's (game, score) index in the tracked schema.
begin;

delete from bored_together.limits l
using bored_together.limits newer
where l.user_id = newer.user_id and l.bucket = newer.bucket
  and l.window_start < newer.window_start;

alter table bored_together.limits drop constraint limits_pkey;
alter table bored_together.limits add primary key (user_id, bucket);

create or replace function bored_together.rate_limit(u uuid, b text, seconds integer, maximum integer)
returns void
language plpgsql
set search_path = ''
as $$
declare n integer; w timestamptz := to_timestamp(floor(extract(epoch from now())/seconds)*seconds);
begin
  insert into bored_together.limits as l(user_id, bucket, window_start, uses)
  values (u, b, w, 1)
  on conflict (user_id, bucket) do update
    set uses = case when l.window_start = excluded.window_start then l.uses + 1 else 1 end,
        window_start = excluded.window_start
  returning uses into n;
  if n > maximum then raise exception 'Too many requests. Please try again later.'; end if;
end $$;

-- A save that carries the same data must not create a dead tuple or bump
-- updated_at. A client that expected a row gets none, re-reads the row, and
-- keeps its current state.
create or replace function public.touch_player_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.data is not distinct from old.data then
    return null;
  end if;
  new.updated_at = now();
  return new;
end $$;

do $migration$ begin
  if to_regclass('public.scores') is not null then
    create index if not exists scores_leaderboard_idx on public.scores (game, score);
  end if;
end $migration$;

commit;
