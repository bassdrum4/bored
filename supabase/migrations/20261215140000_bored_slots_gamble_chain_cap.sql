-- Chained gambles can multiply a pot past the one-gamble ceiling, so accept up
-- to the largest score the hub and the scores table can hold.
update public.score_rules
set max_value = 2147483647
where game = 'bored-slots' and max_value < 2147483647;
