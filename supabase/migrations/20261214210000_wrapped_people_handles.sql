-- The people slide names hub accounts, not creator-page labels. A creator is
-- the account that reads a game's analytics; the founder made the site itself.
-- Supporters keep their badge, and an account that both built a game and
-- backed Bored appears under both groups, because both are true.
create or replace function public.wrapped_people_v1()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
with makers as (
  select distinct p.handle
  from public.game_analytics_readers r
  join public.profiles p on p.id = r.user_id
  where coalesce(p.handle,'') <> ''
  union
  select p.handle
  from public.profiles p
  where p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid
    and coalesce(p.handle,'') <> ''
), backers as (
  select distinct p.handle
  from public.player_badge_collections b
  join public.profiles p on p.id = b.user_id
  where 'supporter' = any(b.owned) and coalesce(p.handle,'') <> ''
), people as (
  select handle, 'developer' as role from makers
  union all
  select handle, 'supporter' from backers
)
select coalesce(jsonb_agg(jsonb_build_object(
    'handle', ppl.handle,
    'role', ppl.role,
    'effect', coalesce(bb.style, case when bb.tier > 0 then 'tier' || bb.tier::text end)
  ) order by case ppl.role when 'developer' then 0 else 1 end, ppl.handle), '[]'::jsonb)
from people ppl
left join public.badge_display_board() bb on bb.handle = ppl.handle
$function$;

revoke all on function public.wrapped_people_v1() from public, anon;
grant execute on function public.wrapped_people_v1() to authenticated;
