-- Rank completed Zoo Keeper runs on points, with the catalog's configured bounds.
insert into public.score_rules (game, label, better, min_value, max_value)
values ('zoo-keeper', 'Score', 'high', 1, 50000000)
on conflict (game) do nothing;
