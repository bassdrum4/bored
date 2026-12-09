-- Recalibrate over-easy author targets from current best laps; no layout or run changes.
update public.trackbound_campaign_tracks t set author_ms=v.new_ms from (values
  ('aqueduct', 13345, 13058),
  ('banked', 9223, 8485),
  ('causeway', 8798, 8420),
  ('chicane', 12495, 11495),
  ('coldstore', 17000, 15640),
  ('downdraft', 11900, 10948),
  ('dustbowl', 9138, 8767),
  ('foundry', 17028, 15666),
  ('grandloop', 16065, 14780),
  ('highline', 22032, 20325),
  ('kicker', 17596, 16188),
  ('longway', 26224, 24126),
  ('loophole', 14663, 13490),
  ('meridian', 19210, 17673),
  ('serpentine', 21753, 20013),
  ('skydrop', 11518, 11300),
  ('slipstream', 11518, 10597),
  ('switchback', 14025, 13275),
  ('tailings', 11773, 11046),
  ('tower', 12793, 12448),
  ('vertigo', 12665, 11652),
  ('whiteout', 14493, 13334)
) v(id,old_ms,new_ms) where t.id=v.id and t.author_ms=v.old_ms;

