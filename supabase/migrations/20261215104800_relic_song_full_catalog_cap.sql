-- Raise validation for the full catalog without touching scores or leaderboard history.
update public.score_rules
set max_value = 333500000
where game = 'relic-song' and max_value < 333500000;
