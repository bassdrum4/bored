-- Who made Bored and who backed it, for the last Wrapped slide. Names and
-- cosmetics are already public on the badge board; this only collects them.
create or replace function public.wrapped_people_v1()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
with people as (
  select distinct handle, role from (
    select creator as handle, 'developer' as role from public.game_creators_v1()
    union all
    select p.handle, 'supporter' from public.player_badge_collections b
      join public.profiles p on p.id = b.user_id
      where 'supporter' = any(b.owned)
  ) w where handle is not null and handle <> ''
)
select coalesce(jsonb_agg(jsonb_build_object(
    'handle', ppl.handle,
    'role', ppl.role,
    'effect', coalesce(bb.style, case when bb.tier > 0 then 'tier' || bb.tier::text end)
  ) order by ppl.role, ppl.handle), '[]'::jsonb)
from people ppl
left join public.badge_display_board() bb on bb.handle = ppl.handle
$function$;

revoke all on function public.wrapped_people_v1() from public, anon;
grant execute on function public.wrapped_people_v1() to authenticated;
