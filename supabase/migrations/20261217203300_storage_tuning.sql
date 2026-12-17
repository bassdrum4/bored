-- player_storage gets the same compression and page tuning as other saves.
alter table public.player_storage set (
  fillfactor = 80,
  autovacuum_vacuum_scale_factor = 0.05,
  autovacuum_vacuum_threshold = 20,
  autovacuum_analyze_scale_factor = 0.05
);
alter table public.player_storage alter column value set compression lz4;

notify pgrst, 'reload schema';
