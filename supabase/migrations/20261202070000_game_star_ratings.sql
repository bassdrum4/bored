-- One private, editable vote per signed-in account and game.
create table if not exists public.bored_game_ratings (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_slug text not null check (game_slug ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
  stars smallint not null check (stars between 1 and 5),
  primary key (user_id, game_slug)
);
alter table public.bored_game_ratings enable row level security;
revoke all on public.bored_game_ratings from public, anon, authenticated;
grant select, insert, update on public.bored_game_ratings to authenticated;
create policy "Read own game ratings" on public.bored_game_ratings for select to authenticated
  using ((select auth.uid()) = user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean), false));
create policy "Insert own game ratings" on public.bored_game_ratings for insert to authenticated
  with check ((select auth.uid()) = user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean), false));
create policy "Update own game ratings" on public.bored_game_ratings for update to authenticated
  using ((select auth.uid()) = user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean), false))
  with check ((select auth.uid()) = user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean), false));

-- Deliberately expose only per-game summaries, not individual votes.
create schema if not exists bored_ratings_private;
revoke all on schema bored_ratings_private from public;
grant usage on schema bored_ratings_private to anon, authenticated;
create function bored_ratings_private.summaries()
returns table(game_slug text, average_rating numeric, rating_count bigint)
language sql stable security definer set search_path = ''
as $$
  select r.game_slug, round(avg(r.stars), 1), count(*)
  from public.bored_game_ratings r group by r.game_slug
$$;
revoke all on function bored_ratings_private.summaries() from public;
grant execute on function bored_ratings_private.summaries() to anon, authenticated;
create function public.bored_game_rating_summaries()
returns table(game_slug text, average_rating numeric, rating_count bigint)
language sql stable security invoker set search_path = ''
as $$ select * from bored_ratings_private.summaries() $$;
revoke all on function public.bored_game_rating_summaries() from public;
grant execute on function public.bored_game_rating_summaries() to anon, authenticated;
