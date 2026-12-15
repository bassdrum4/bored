-- Keep the recreated leaderboard views read-only for public clients.
revoke insert, update, delete, truncate, references, trigger
  on public.leaderboard, public.leaderboard_top from anon, authenticated;
grant select on public.leaderboard, public.leaderboard_top to anon, authenticated;

notify pgrst, 'reload schema';
