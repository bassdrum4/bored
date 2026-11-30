-- Prof Penguin: a personal name style and an SP skin for PenguinV360
-- (da33b6a3-0eae-48b9-9bd0-82d49f36c8c6). Cosmetic only.
--
-- 1. recruiter_board gains a `style` column. Every row is null except PenguinV360's,
--    which reads 'penguin'; the hub draws that name with .inv-name-penguin instead of
--    .inv-name-3. The tier is unchanged (still the 3 granted in
--    20261130140000_penguin_cosmetic_invite_tier.sql), so anything that only reads
--    `tier` keeps working. Daniel's grant (cc308bd5-…) is unchanged and has no style.
--    The new column is appended last, which `create or replace view` allows, and the
--    view keeps its existing grants.
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                   'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid) then 3
     when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2 else 1 end as tier,
case when p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid then 'penguin' end::text as style
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                                          'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid);

-- 2. The "Prof Penguin" SP skin (prof-penguin in games/content/poke-gacha/sp/skins.json,
--    marked "grant": true so it never rolls and is never sold) is granted with one ledger
--    entry in PenguinV360's own player_state wallet:
--
--      cfg:grant:sp:prof-penguin   { at: <unix seconds>, x: { sp: 'prof-penguin' } }
--
--    The wallet is a union of entries by id (rewards.js mergeWallet, cloud.js
--    mergeCloudState), so the next sync on any of that account's devices pulls the entry in
--    and keeps it; the fixed id means running this twice changes nothing. It carries no
--    currency (no `g`) and is not a spend:/hatch: id, so it pays no trophy or achievement.
--    Updating the row also bumps updated_at (player_state_touch), which makes an open tab's
--    next conditional save re-read and merge instead of overwriting.
-- player_state is created outside these migrations (scripts/player-state.sql), so
-- guard rather than assume it, as the score_rule migrations do.
do $$
begin
  if to_regclass('public.player_state') is not null then
    insert into public.player_state (user_id, data)
    values ('da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
            jsonb_build_object('wallet', jsonb_build_object('v', 1, 'entries', jsonb_build_object(
              'cfg:grant:sp:prof-penguin',
              jsonb_build_object('at', extract(epoch from now())::bigint, 'x', jsonb_build_object('sp', 'prof-penguin'))))))
    on conflict (user_id) do update
    set data = jsonb_set(
      coalesce(public.player_state.data, '{}'::jsonb),
      '{wallet}',
      case when jsonb_typeof(public.player_state.data->'wallet') = 'object'
           then public.player_state.data->'wallet' else '{"v":1}'::jsonb end
      || jsonb_build_object('entries',
           case when jsonb_typeof(public.player_state.data#>'{wallet,entries}') = 'object'
                then public.player_state.data#>'{wallet,entries}' else '{}'::jsonb end
           || jsonb_build_object('cfg:grant:sp:prof-penguin',
                coalesce(public.player_state.data#>'{wallet,entries,cfg:grant:sp:prof-penguin}',
                         jsonb_build_object('at', extract(epoch from now())::bigint, 'x', jsonb_build_object('sp', 'prof-penguin'))))),
      true);
  end if;
end $$;
