-- Supporter is an independently selectable name effect, unlocked by the admin-granted badge.
alter table public.player_badge_collections drop constraint player_badge_collections_effect_check;
alter table public.player_badge_collections add constraint player_badge_collections_effect_check
check (effect in ('auto','none','1','2','3','personal','gold'));
-- Keep the prior grant replayable and preserve the current appearance of existing supporters.
insert into public.player_badge_collections (user_id, owned, equipped)
select id, array['supporter'], array['supporter'] from public.profiles where handle='Ohio21'
on conflict (user_id) do update set owned=(select array_agg(distinct v order by v) from unnest(public.player_badge_collections.owned||array['supporter']) v);
update public.player_badge_collections b set effect='gold'
from public.recruiter_board r, public.profiles p
where b.user_id=p.id and p.handle=r.handle and b.effect='personal' and 'supporter'=any(b.owned) and r.style='gold';
create or replace view public.recruiter_board with (security_invoker=false) as
 SELECT p.handle,
    count(r.credited_at)::integer AS credited,
        CASE
            WHEN p.id = ANY (ARRAY['cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid, 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid, 'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid, '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid, '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid, '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid, 'cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid]) THEN 3
            WHEN count(r.credited_at) >= 10 THEN 3
            WHEN count(r.credited_at) >= 5 THEN 2
            WHEN count(r.credited_at) = 0 THEN 0
            ELSE 1
        END AS tier,
        CASE
            WHEN p.id = 'cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid THEN 'detective'
            WHEN p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid THEN 'bo'::text
            WHEN p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid THEN 'penguin'::text
            ELSE NULL::text
        END AS style
   FROM public.profiles p
     LEFT JOIN public.recruits r ON r.inviter = p.id AND r.credited_at IS NOT NULL
  GROUP BY p.id, p.handle
 HAVING count(r.credited_at) > 0 OR (p.id = ANY (ARRAY['cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid, 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid, 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid, 'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid, '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid, '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid, '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid]));
CREATE OR REPLACE FUNCTION public.my_badge_collection(p_equip text[] DEFAULT NULL::text[], p_effect text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    if to_regclass('public.player_state') is not null then
      select coalesce(case when jsonb_typeof(s.data#>'{wallet,entries}')='object' then s.data#>'{wallet,entries}' end,'{}'::jsonb)
        into entries from public.player_state s where s.user_id=uid;
      entries := coalesce(entries,'{}'::jsonb);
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
  if new_effect not in ('auto','none','1','2','3','personal','gold')
     or (new_effect in ('1','2','3') and new_effect::integer>earned_tier)
     or (new_effect='gold' and not ('supporter'=any(collection.owned)))
     or (new_effect='personal' and personal_style is null) then raise exception 'Name effect is not unlocked'; end if;
  if p_equip is not null or p_effect is not null then
    update public.player_badge_collections set equipped=new_equip,effect=new_effect where user_id=uid;
  end if;
  return jsonb_build_object('owned',collection.owned,'equipped',new_equip,'effect',new_effect,'tier',earned_tier,'style',personal_style);
end $function$
;
CREATE OR REPLACE FUNCTION public.badge_display_board()
 RETURNS TABLE(handle text, credited integer, tier integer, style text, equipped text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(r.handle, c.handle), coalesce(r.credited, 0),
    case c.effect when 'none' then 0 when '1' then least(1,coalesce(r.tier,0))
      when '2' then least(2,coalesce(r.tier,0)) when '3' then least(3,coalesce(r.tier,0))
      else coalesce(r.tier,0) end,
    case when coalesce(c.effect,'auto') in ('auto','gold') and c.supporter then 'gold'
         when coalesce(c.effect,'auto') in ('auto','personal') then r.style else null end,
    coalesce(c.equipped, '{}'::text[])
  from public.recruiter_board r
  full join (
    select p.handle, b.effect, b.equipped, 'supporter'=any(b.owned) as supporter from public.player_badge_collections b
    join public.profiles p on p.id = b.user_id
    where cardinality(b.equipped) > 0 or b.effect <> 'auto' or 'supporter'=any(b.owned)
  ) c on c.handle = r.handle
$function$
;
