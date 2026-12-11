-- Chapter 5 is rebuilt. Each Elements course now has a shape of its own and a
-- weather that changes the drive: mist banks over corner approaches, standing
-- water on the racing line, fog markers before every bend, a packed snow line
-- and a sheltered storm bowl.
--
-- Every time on these five roads was set on a different road, so the rows go
-- with them. A best only counts on the layout the track ships today; the game
-- applies the same rule to the local store and to rows it reads, and the two
-- deletes below leave the table in that state before the first new lap.
begin;

alter table public.trackbound_campaign_tracks drop constraint if exists trackbound_campaign_tracks_ordinal_check,
  add constraint trackbound_campaign_tracks_ordinal_check check (ordinal between 1 and 30);

-- author_ms is the published pace: the build rounds the authored value by
-- 0.85 before it goes on the board, and these are the rounded values.
insert into public.trackbound_campaign_tracks(id,name,author_ms,ordinal,layout) values
  ('silverlining','Silver Lining',12959,26,'start|sprint|straight|straight|curveR|checkpoint|sprint|hairpinL|straight|curveL|checkpoint|boost|straight|bowlR|straight|checkpoint|sprint|straight|finish'),
  ('cloudburst','Cloudburst',14429,27,'start|sprint|bowlR|straight|checkpoint|straight|bowlL|sprint|boost|straight|checkpoint|curveL|straight|curveR|straight|checkpoint|sprint|bowlR|straight|finish'),
  ('lowvisibility','Low Visibility',15610,28,'start|sprint|straight|curveR|checkpoint|sprint|up|straight|down|hairpinL|straight|checkpoint|tunnel+narrow|straight|curveL|straight|checkpoint|hairpinR|sprint|straight|finish'),
  ('snowdrift','Snowdrift',15706,29,'start|sprint|curveL|straight|checkpoint|straight|curveR|sprint|straight|curveL|straight|checkpoint|down|straight|curveR|straight|up|checkpoint|straight|sprint|finish'),
  ('thunderhead','Thunderhead',13467,30,'start|sprint|straight|bowlL|straight|checkpoint|straight|bowlR|sprint|checkpoint|tunnel|straight|checkpoint|curveL|straight|curveR|boost|straight|finish')
on conflict (id) do update set name=excluded.name, author_ms=excluded.author_ms,
  ordinal=excluded.ordinal, layout=excluded.layout;

delete from public.trackbound_campaign_bests
where track_id in ('silverlining','cloudburst','lowvisibility','snowdrift','thunderhead');

-- The same rule for the other twenty-five courses: a row whose layout no longer
-- matches its track is not a record, whatever it was when it was set.
delete from public.trackbound_campaign_bests b
using public.trackbound_campaign_tracks t
where t.id = b.track_id and b.layout is distinct from t.layout;

notify pgrst, 'reload schema';
commit;
