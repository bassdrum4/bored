-- Chapter 6 (Squall) adds five hail courses, so the campaign grows from thirty
-- courses to thirty-five and the career ceiling grows with it: four points a
-- course plus the five for one sweep of the park.
begin;

alter table public.trackbound_campaign_tracks drop constraint if exists trackbound_campaign_tracks_ordinal_check,
  add constraint trackbound_campaign_tracks_ordinal_check check (ordinal between 1 and 35);

-- author_ms is the published pace: the game rounds the authored value by 0.85
-- before it goes on the board, and these are the rounded values.
insert into public.trackbound_campaign_tracks(id,name,author_ms,ordinal,layout) values
  ('graupel','Graupel',10069,31,'start|sprint|straight|sprint|checkpoint|sprint|curveR|straight|sprint|checkpoint|straight|curveL|sprint|straight|finish'),
  ('shelter','Shelter',11025,32,'start|sprint|tunnel|straight|checkpoint|sprint|tunnel+narrow|straight|curveL|checkpoint|sprint|tunnel|straight|curveR|sprint|finish'),
  ('hailstone','Hailstone',11907,33,'start|sprint|hairpinR|straight|checkpoint|sprint|straight|hairpinL|checkpoint|boost|straight|hairpinR|sprint|straight|finish'),
  ('churn','Churn',9131,34,'start|sprint|bowlR|straight|checkpoint|straight|bowlL|sprint|checkpoint|boost|bowlR|straight|sprint|finish'),
  ('squallline','Squall Line',15688,35,'start|sprint|straight|curveR|sprint|ice|curveL|checkpoint|straight|sprint|curveR|boost|straight|checkpoint|ice|straight|curveL|sprint|up|straight|down|checkpoint|sprint|straight|finish')
on conflict (id) do update set name=excluded.name, author_ms=excluded.author_ms,
  ordinal=excluded.ordinal, layout=excluded.layout;

-- A best only counts on the road it was set on, so the same rule the game
-- applies locally cleans the rows for any track whose layout has moved.
delete from public.trackbound_campaign_bests b
using public.trackbound_campaign_tracks t
where t.id = b.track_id and b.layout is distinct from t.layout;

update public.score_rules set max_value = 145 where game = 'trackbound';

notify pgrst, 'reload schema';
commit;
