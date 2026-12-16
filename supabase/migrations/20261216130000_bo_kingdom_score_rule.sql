-- Rank Bo's Kingdom by the best stars earned across its 12 roads (3 each).
insert into public.score_rules (game, label, better, min_value, max_value)
values ('bo-kingdom', 'Best stars across all 12 roads', 'high', 1, 36)
on conflict (game) do update
  set label = excluded.label,
      better = excluded.better,
      min_value = excluded.min_value,
      max_value = excluded.max_value;
