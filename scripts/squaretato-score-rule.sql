-- Squaretato uses the shared Bored board; no new tables or permissions.
insert into public.score_rules (game,label,better,min_value,max_value)
values ('squaretato','Waves cleared in one run','high',1,9999)
on conflict (game) do update set label=excluded.label,better=excluded.better,min_value=excluded.min_value,max_value=excluded.max_value;
