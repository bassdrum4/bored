-- The campaign grew from fifteen courses to twenty-five and is chaptered, so
-- the two ceilings that were written for fifteen move with it:
--   * the career-point board tops out at 25 courses x 4 + 5 park points = 105;
--   * career pace verifies a player against every canonical course in this
--     table, and submit_trackbound_campaign accepts as many records as the
--     table holds instead of a fixed fifteen.
-- Layouts and author times of the original fifteen are untouched (Overpass's
-- author was corrected in 20261124225600); the new rows carry the times the
-- game publishes, which is round(author * 0.85) there.

alter table public.trackbound_campaign_tracks
  drop constraint if exists trackbound_campaign_tracks_ordinal_check,
  add constraint trackbound_campaign_tracks_ordinal_check check (ordinal between 1 and 25);

insert into public.trackbound_campaign_tracks (id, name, author_ms, ordinal, layout)
values
  ('chicane', 'Chicane', 12495, 16, 'start|sprint|curveR|curveL|sprint|straight|checkpoint|curveL|curveR|boost|straight|sprint|curveR|straight|checkpoint|curveL|sprint|finish'),
  ('banked', 'Banked', 9223, 17, 'start|straight|bowlR|sprint|checkpoint|straight|bowlL|boost|sprint|straight|checkpoint|bowlR|straight|sprint|finish'),
  ('causeway', 'Causeway', 8798, 18, 'start|sprint|narrow|straight|narrow+curveR|checkpoint|tunnel+narrow|sprint|narrow|curveL|straight|checkpoint|narrow+curveR|boost|straight|finish'),
  ('tailings', 'Tailings', 11773, 19, 'start|sprint|dirt|straight|curveR+dirt|checkpoint|whoops|sprint|narrow|curveL|dirt|straight|checkpoint|sprint|narrow+dirt|curveR|straight|finish'),
  ('skydrop', 'Skydrop', 11518, 20, 'start|sprint|kicker|straight|down|up|checkpoint|sprint|crest|down|straight|boost|launch|checkpoint|down|sprint|finish'),
  ('loophole', 'Loophole', 14663, 21, 'start|sprint|boost|loop|straight|checkpoint|sprint|curveR|loop|boost|checkpoint|straight|finish'),
  ('aqueduct', 'Aqueduct', 13345, 22, 'start|sprint|tunnel|up|straight|wallR|checkpoint|up|sprint|tunnel|curveL|down|wallL|checkpoint|sprint|straight|finish'),
  ('tower', 'Tower', 12793, 23, 'start|sprint|curveR|wallL|straight|checkpoint|hairpinL|sprint|wallR|up|checkpoint|curveL|down|wallR|sprint|finish'),
  ('whiteout', 'Whiteout', 14493, 24, 'start|sprint|straight|curveR|sprint|checkpoint|straight|curveL|boost|sprint|straight|curveR|checkpoint|straight|sprint|curveL|straight|finish'),
  ('meridian', 'Meridian', 19210, 25, 'start|sprint|straight|curveR|sprint|boost|checkpoint|tunnel|straight|curveL|sprint|hairpinR|checkpoint|straight|sprint|up|curveR|down|checkpoint|straight|curveL|sprint|whoops|straight|finish')
on conflict (id) do update set
  name = excluded.name, author_ms = excluded.author_ms,
  ordinal = excluded.ordinal, layout = excluded.layout;

-- score_rules is created outside these migrations (score-rules.json is its
-- source, `npm run games:register` writes it), so guard rather than assume it.
do $$
begin
  if to_regclass('public.score_rules') is not null then
    update public.score_rules
      set max_value = 105
      where game = 'trackbound';
  end if;
end $$;

-- Same function as 20261122000000, with the record count taken from the table
-- so the next course added does not need this body edited again.
create or replace function public.submit_trackbound_campaign(p_records jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_entry jsonb;
  v_track public.trackbound_campaign_tracks%rowtype;
  v_ms integer;
  v_count integer := 0;
begin
  if v_user is null then
    raise exception 'Sign in to submit campaign times' using errcode = '28000';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array'
     or jsonb_array_length(p_records) < 1
     or jsonb_array_length(p_records) > (select count(*) from public.trackbound_campaign_tracks) then
    raise exception 'Invalid campaign records';
  end if;
  for v_entry in select value from jsonb_array_elements(p_records) loop
    if jsonb_typeof(v_entry) <> 'object'
       or (v_entry->>'ms') !~ '^[0-9]{1,7}$' then
      raise exception 'Invalid campaign time';
    end if;
    select * into v_track from public.trackbound_campaign_tracks
      where id = v_entry->>'track';
    if not found or v_entry->>'layout' is distinct from v_track.layout then
      raise exception 'Outdated or unknown campaign layout';
    end if;
    v_ms := (v_entry->>'ms')::integer;
    -- A broad physical sanity bound, not an anti-cheat claim.
    if v_ms < greatest(1000, v_track.author_ms / 10) or v_ms > 1200000 then
      raise exception 'Campaign time outside allowed range';
    end if;
    insert into public.trackbound_campaign_bests as old
      (user_id, track_id, ms, layout)
      values (v_user, v_track.id, v_ms, v_track.layout)
    on conflict (user_id, track_id) do update set
      ms = case when old.layout = excluded.layout then least(old.ms, excluded.ms) else excluded.ms end,
      layout = excluded.layout,
      updated_at = now()
    where old.layout is distinct from excluded.layout or excluded.ms < old.ms;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.submit_trackbound_campaign(jsonb) from public;
grant execute on function public.submit_trackbound_campaign(jsonb) to authenticated;
