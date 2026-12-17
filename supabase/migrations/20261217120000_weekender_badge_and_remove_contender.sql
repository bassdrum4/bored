-- Weekender: one-time award for recorded active play on a Detroit Saturday or Sunday.
-- Remove The Contender at the same time: it is retired from both the catalog and collections.
begin;

-- 1. Retire Contender from existing collections without touching equipped slots that stay valid.
update public.player_badge_collections
set owned = array_remove(owned, 'contender'),
    equipped = array_remove(equipped, 'contender')
where 'contender' = any(owned) or 'contender' = any(equipped);

-- 2. Remove only the Contender award line from the current collection function. Fail closed
--    if the expected definition has drifted, so the ban filters and other badges stay intact.
do $$
declare
  def text := pg_get_functiondef('public.my_badge_collection(text[],text)'::regprocedure);
  marker text := '    if (select count(*) from public.weekly_results w join public.weekly_events e on e.id=w.event_id where w.user_id=uid and e.ends_at<=now())>=3' || chr(10) ||
                 '      then gained:=array_append(gained,''contender''); end if;' || chr(10);
begin
  if position('contender' in def) = 0 then return; end if;
  if position(marker in def) = 0 then raise exception 'Contender award block not found'; end if;
  execute replace(def, marker, '');
end $$;

-- 3. Award Weekender for each active play event that lands on Saturday or Sunday in Detroit.
create or replace function public.award_weekender()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null or new.user_id is distinct from auth.uid()
     or new.active_ms <= 0
     or extract(isodow from (new.received_at at time zone 'America/Detroit')) not in (6,7) then
    return new;
  end if;
  insert into public.player_badge_collections as c (user_id, owned)
    select p.id, array['weekender']::text[] from public.profiles p where p.id=new.user_id
    and not exists (select 1 from public.player_badge_collections b where b.user_id=p.id and 'weekender'=any(b.owned))
  on conflict (user_id) do update set owned=array_append(c.owned,'weekender')
    where not ('weekender'=any(c.owned));
  return new;
end $$;
revoke all on function public.award_weekender() from public, anon, authenticated;
drop trigger if exists award_weekender_after_play on public.play_events;
create trigger award_weekender_after_play
after insert on public.play_events for each row
when (new.user_id is not null and new.active_ms > 0)
execute function public.award_weekender();
drop trigger if exists award_weekender_after_flight on public.f14_flight_events;
create trigger award_weekender_after_flight
after insert on public.f14_flight_events for each row
when (new.user_id is not null and new.active_ms > 0)
execute function public.award_weekender();

-- 4. Credit historical weekend play from both event tables; do not alter equipped badges or name effects.
insert into public.player_badge_collections as c (user_id, owned)
select distinct p.id, array['weekender']::text[]
from (
  select user_id, active_ms, received_at from public.play_events
  union all
  select user_id, active_ms, received_at from public.f14_flight_events
) e join public.profiles p on p.id=e.user_id
where e.active_ms > 0
  and extract(isodow from (e.received_at at time zone 'America/Detroit')) in (6,7)
on conflict (user_id) do update set owned=array_append(c.owned,'weekender')
where not ('weekender'=any(c.owned));

commit;
