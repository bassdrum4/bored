-- The five Squall courses were rebuilt around five different ideas — a flat-out
-- sprint, a run of roofed corners, one full of air, one with a loop, and the
-- long frozen lap — so each is its own road rather than a reshuffle of the same
-- pieces. Every time on the old roads goes with them, and the published pace is
-- the new author time rounded by 0.85 the way the game rounds it.
begin;

insert into public.trackbound_campaign_tracks(id,name,author_ms,ordinal,layout) values
  ('graupel','Graupel',9971,31,'start|sprint|straight|boost|sprint|checkpoint|straight|kicker|sprint|straight|checkpoint|boost|straight|sprint|curveR|checkpoint|straight|sprint|finish'),
  ('shelter','Shelter',10959,32,'start|sprint|tunnel|straight|narrow|checkpoint|up|tunnel|straight|curveL|checkpoint|down|tunnel|sprint|curveR|finish'),
  ('hailstone','Hailstone',11956,33,'start|sprint|hairpinR|whoops|straight|checkpoint|crest|hairpinL|sprint|checkpoint|kicker|hairpinR|sprint|straight|finish'),
  ('churn','Churn',12536,34,'start|sprint|bowlR|straight|checkpoint|straight|loop|bowlL|sprint|checkpoint|boost|bowlR|straight|sprint|finish'),
  ('squallline','Squall Line',16799,35,'start|sprint|straight|curveR|ice|checkpoint|wallL|straight|tunnel|checkpoint|ice|curveL|sprint|boost|straight|checkpoint|up|wallR|straight|down|loop|checkpoint|sprint|straight|finish')
on conflict (id) do update set name=excluded.name, author_ms=excluded.author_ms,
  ordinal=excluded.ordinal, layout=excluded.layout;

-- A best only counts on the road it was set on. The game applies that rule to
-- its own store; this clears the rows the old layouts left behind.
delete from public.trackbound_campaign_bests b
using public.trackbound_campaign_tracks t
where t.id = b.track_id and b.layout is distinct from t.layout;

notify pgrst, 'reload schema';
commit;
