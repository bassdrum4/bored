-- A record has to be able to earn its badge on the next look.
--
-- Badge eligibility is recomputed only when the collection is read, and that
-- read is throttled to once per five minutes by player_badge_collections
-- .checked_at. A player who looked at their badges, then set the third outright
-- first place a minute later, was told nothing had changed: the read was still
-- inside its window, so Public Menace stayed locked in the picker even though
-- the rule already qualified them. The rule is right; the stamp made it late.
--
-- Posting a score now clears the stamp, so the next look checks the new record
-- straight away. The five-minute throttle still holds for every look that did
-- not follow a score.
begin;

do $patch$
declare s text; add text;
begin
  if to_regclass('public.player_badge_collections') is null
     or to_regprocedure('public.submit_score(text,integer,boolean)') is null then
    raise notice 'no badge collection or score path to refresh; skipping';
    return;
  end if;
  s := pg_get_functiondef('public.submit_score(text,integer,boolean)'::regprocedure);
  if position('player_badge_collections' in s) = 0 then
    add := $add$
  -- Ask the next read of the collection to look again: the record that just
  -- landed may be the third outright first place this player holds.
  if verdict = 'accepted' then
    update public.player_badge_collections set checked_at = null where user_id = uid;
  end if;
$add$;
    s := replace(s,
      '  return jsonb_build_object(''status'',verdict,''best'',coalesce(stored,prior));',
      add || '  return jsonb_build_object(''status'',verdict,''best'',coalesce(stored,prior));');
    if position('player_badge_collections' in s) = 0 then
      raise exception 'submit_score could not be patched';
    end if;
    execute s;
  end if;
end $patch$;

notify pgrst, 'reload schema';
commit;
