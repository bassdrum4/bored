-- Four Legendary collectible badges: All In, Flawless, Graduate, Behind the Curtain.
-- Run in the Supabase SQL editor after 20261201154500_supporter_badge_and_gold_name.sql.
-- Additive: my_badge_collection() keeps every existing check and adds four more.
--
-- Evidence each one reads (nothing new is stored server-side; no new table):
--   all-in         wallet claim badge:all-in:sr | badge:all-in:ms (written by the hub the moment a
--                  Double or Nothing / Double-Down bank reaches 16x, even if the run is lost after),
--                  or a past 16x cash-out: shotgun_roulette_don.rounds >= 4, magma_storm_dd.wins >= 4
--   flawless       a clear with revives = 0 in BOTH shotgun_roulette_story and magma_storm_story
--                  (Shotgun also accepts its 'Never Fell' ending, sr:story:end:nofall, in the wallet)
--   graduate       wallet claim badge:graduate (from Poké Idle Classic's save: S.beat / the letter)
--   secret-keeper  both secret endings: sr:story:end:secret or badge:secret:sr, and
--                  ms:story:end:secret or badge:secret:ms
-- Wallet entries live in player_state.data->wallet->entries (src/hub/rewards.js, cloud.js).
-- Every table is guarded with to_regclass, so a missing board never breaks the badge check.

-- Fifteen badges now; leave room for more before the next cap change.
alter table public.player_badge_collections
  drop constraint if exists player_badge_collections_owned_check;
alter table public.player_badge_collections
  add constraint player_badge_collections_owned_check check (cardinality(owned) <= 24);

create or replace function public.my_badge_collection(p_equip text[] default null, p_effect text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  player public.profiles%rowtype;
  collection public.player_badge_collections%rowtype;
  gained text[] := '{}';
  board_count integer;
  first_count integer;
  earned_tier integer := 0;
  personal_style text;
  entries jsonb := '{}'::jsonb;
  feat boolean;
  other boolean;
  new_equip text[];
  new_effect text;
begin
  if uid is null then raise exception 'Sign in first' using errcode='42501'; end if;
  select * into player from public.profiles where id = uid;
  if not found then raise exception 'Profile not ready'; end if;
  insert into public.player_badge_collections(user_id) values(uid) on conflict do nothing;
  select * into collection from public.player_badge_collections where user_id=uid for update;
  select r.tier, r.style into earned_tier, personal_style from public.recruiter_board r where r.handle=player.handle;
  earned_tier := coalesce(earned_tier,0);
  if p_equip is null and p_effect is null and
     (collection.checked_at is null or collection.checked_at < now() - interval '5 minutes') then
    select count(*) into board_count from public.scores where user_id=uid;
    if board_count >= 5 then gained := array_append(gained,'explorer'); end if;
    if board_count >= 20 then gained := array_append(gained,'polymath'); end if;
    if not ('public-menace' = any(collection.owned)) then
      select count(*) into first_count from public.scores s join public.score_rules r on r.game=s.game
      where s.user_id=uid
        and exists(select 1 from public.scores o where o.game=s.game and o.user_id<>uid)
        and not exists(select 1 from public.scores o where o.game=s.game and o.user_id<>uid
          and ((r.better='low' and o.value <= s.value) or (r.better='high' and o.value >= s.value)));
      if first_count>=1 then gained:=array_append(gained,'record-breaker'); end if;
      if first_count>=3 then gained:=array_append(gained,'public-menace'); end if;
    end if;
    if not ('champion'=any(collection.owned)) and exists (
      select 1 from public.weekly_results w join public.weekly_events e on e.id=w.event_id
      where w.user_id=uid and e.ends_at<=now()
        and exists(select 1 from public.weekly_results o where o.event_id=w.event_id and o.user_id<>uid)
        and not exists(select 1 from public.weekly_results o where o.event_id=w.event_id and o.user_id<>uid
          and ((e.lower_is_better and o.value<w.value) or (not e.lower_is_better and o.value>w.value)
          or (o.value=w.value and (o.achieved_at,o.user_id)<(w.achieved_at,w.user_id))))
    ) then gained:=array_append(gained,'champion'); end if;
    if (select count(*) from public.weekly_results w join public.weekly_events e on e.id=w.event_id where w.user_id=uid and e.ends_at<=now())>=3
      then gained:=array_append(gained,'contender'); end if;
    if exists(select 1 from public.trackbound_tracks where author=uid) then gained:=array_append(gained,'architect'); end if;
    if exists(select 1 from public.f14_community_missions where author_user=uid) then gained:=array_append(gained,'mission-control'); end if;
    if not ('crowd-pleaser'=any(collection.owned)) and exists(
      select 1 from public.trackbound_tracks t join public.trackbound_track_runs r on r.track_id=t.id
      where t.author=uid and r.user_id<>uid group by t.id having count(*)>=5
    ) then gained:=array_append(gained,'crowd-pleaser'); end if;
    if player.created_at < timestamptz '2026-11-01 04:00:00+00' then gained:=array_append(gained,'pioneer'); end if;
    -- Legendary story badges (20261202000000). Wallet claims come from the hub's ledger in
    -- player_state (src/hub/badge-claims.js); the story and bank tables are the casino boards.
    if to_regclass('public.player_state') is not null then
      select coalesce(case when jsonb_typeof(s.data#>'{wallet,entries}')='object' then s.data#>'{wallet,entries}' end,'{}'::jsonb)
        into entries from public.player_state s where s.user_id=uid;
      entries := coalesce(entries,'{}'::jsonb);
    end if;
    -- All In: a bank at 16x. Claims count from now on; past cash-outs at 16x count too.
    -- Each table sits in its own if: plpgsql plans a whole expression, guard and all.
    if not ('all-in'=any(collection.owned)) then
      feat := entries ?| array['badge:all-in:sr','badge:all-in:ms'];
      if not feat and to_regclass('public.shotgun_roulette_don') is not null then
        feat := exists(select 1 from public.shotgun_roulette_don d where d.user_id=uid and d.rounds>=4); end if;
      if not feat and to_regclass('public.magma_storm_dd') is not null then
        feat := exists(select 1 from public.magma_storm_dd d where d.user_id=uid and d.wins>=4); end if;
      if feat then gained:=array_append(gained,'all-in'); end if;
    end if;
    -- Flawless: a clear with no revives in each Story (Shotgun's 'Never Fell' ending is the same feat).
    if not ('flawless'=any(collection.owned)) then
      feat := entries ? 'sr:story:end:nofall';
      if not feat and to_regclass('public.shotgun_roulette_story') is not null then
        feat := exists(select 1 from public.shotgun_roulette_story r where r.user_id=uid and r.revives=0); end if;
      other := false;
      if feat and to_regclass('public.magma_storm_story') is not null then
        other := exists(select 1 from public.magma_storm_story r where r.user_id=uid and r.revives=0); end if;
      if feat and other then gained:=array_append(gained,'flawless'); end if;
    end if;
    if entries ? 'badge:graduate' then gained:=array_append(gained,'graduate'); end if;
    if (entries ?| array['sr:story:end:secret','badge:secret:sr']) and (entries ?| array['ms:story:end:secret','badge:secret:ms'])
      then gained:=array_append(gained,'secret-keeper'); end if;
    select coalesce(array_agg(distinct v order by v),'{}') into collection.owned from unnest(collection.owned||gained) v;
    update public.player_badge_collections set owned=collection.owned, checked_at=now() where user_id=uid;
  end if;
  new_equip:=coalesce(p_equip,collection.equipped);
  new_effect:=coalesce(p_effect,collection.effect);
  if cardinality(new_equip)>2 or array_position(new_equip,null) is not null
    or not (new_equip <@ collection.owned)
    or cardinality(new_equip) <> (select count(distinct v) from unnest(new_equip) v)
    then raise exception 'Choose at most two owned badges'; end if;
  if new_effect not in ('auto','none','1','2','3','personal')
     or (new_effect in ('1','2','3') and new_effect::integer>earned_tier)
     or (new_effect='personal' and personal_style is null) then raise exception 'Name effect is not unlocked'; end if;
  if p_equip is not null or p_effect is not null then
    update public.player_badge_collections set equipped=new_equip,effect=new_effect where user_id=uid;
  end if;
  return jsonb_build_object('owned',collection.owned,'equipped',new_equip,'effect',new_effect,'tier',earned_tier,'style',personal_style);
end $$;
revoke all on function public.my_badge_collection(text[],text) from public, anon, authenticated;
grant execute on function public.my_badge_collection(text[],text) to authenticated;
