-- Night Owl: one-time award for recorded active play during Detroit's overnight hours.
create or replace function public.award_night_owl()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null or new.user_id is distinct from auth.uid()
     or new.active_ms <= 0 or extract(hour from statement_timestamp() at time zone 'America/Detroit') >= 6 then
    return new;
  end if;
  insert into public.player_badge_collections as c (user_id, owned)
    select p.id, array['night-owl']::text[] from public.profiles p where p.id=new.user_id
    and not exists (select 1 from public.player_badge_collections b where b.user_id=p.id and 'night-owl'=any(b.owned))
  on conflict (user_id) do update set owned=array_append(c.owned,'night-owl')
    where not ('night-owl'=any(c.owned));
  return new;
end $$;
revoke all on function public.award_night_owl() from public, anon, authenticated;
create trigger award_night_owl_after_play
after insert on public.play_events for each row
when (new.user_id is not null and new.active_ms > 0)
execute function public.award_night_owl();

-- Credit historical active play; do not alter equipped badges or name effects.
insert into public.player_badge_collections as c (user_id, owned)
select distinct p.id, array['night-owl']::text[]
from public.play_events e join public.profiles p on p.id=e.user_id
where e.active_ms>0 and extract(hour from e.received_at at time zone 'America/Detroit')<6
on conflict (user_id) do update set owned=array_append(c.owned,'night-owl')
where not ('night-owl'=any(c.owned));
