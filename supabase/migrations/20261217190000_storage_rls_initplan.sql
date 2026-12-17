-- player_storage is written on every game save. auth.uid() in a policy is
-- re-evaluated for each row unless the policy calls it as a scalar subquery.
-- The table has one row per key per save batch, so evaluate the account once
-- per statement instead of once per row.
alter policy "players add their own storage" on public.player_storage
  with check ((select auth.uid()) = user_id);

alter policy "players clear their own storage" on public.player_storage
  using ((select auth.uid()) = user_id);

alter policy "players read their own storage" on public.player_storage
  using ((select auth.uid()) = user_id);

alter policy "players replace their own storage" on public.player_storage
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
