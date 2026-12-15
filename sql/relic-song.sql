-- Relic Song uses Bored's shared scores table and leaderboard.
-- 329 charts at 1,000,000, plus 149 boss charts with a 30,000 type edge
-- and 3 Shiny Hunt charts with a 10,000 shiny bonus.
-- Recalculate this bound when adding charts.
insert into public.score_rules (game, label, better, max_value)
values ('relic-song', 'Sum of best scores across every song', 'high', 333500000)
on conflict (game) do update set label = excluded.label, better = excluded.better, max_value = excluded.max_value;
