-- Weekly boards read only the top 20; winners read one row.
create index if not exists weekly_results_high_idx
  on public.weekly_results (event_id, value desc, achieved_at asc, user_id asc);

create or replace function public.weekly_board(p_event text)
returns table(rank bigint, handle text, value integer, participants bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lower boolean;
  v_uid uuid := auth.uid();
  v_participants bigint;
  v_rank bigint;
  v_handle text;
  v_value integer;
  v_at timestamptz;
begin
  select e.lower_is_better into v_lower from public.weekly_events e where e.id = p_event;
  if not found then return; end if;

  select count(*) into v_participants
  from public.weekly_results r
  where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id);

  if v_lower then
    return query
    select row_number() over (order by t.value asc, t.achieved_at asc, t.user_id asc)::bigint,
           t.handle, t.value, v_participants
    from (
      select r.user_id, r.value, r.achieved_at, p.handle
      from public.weekly_results r
      join public.profiles p on p.id = r.user_id
      where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
      order by r.value asc, r.achieved_at asc, r.user_id asc
      limit 20
    ) t;
  else
    return query
    select row_number() over (order by t.value desc, t.achieved_at asc, t.user_id asc)::bigint,
           t.handle, t.value, v_participants
    from (
      select r.user_id, r.value, r.achieved_at, p.handle
      from public.weekly_results r
      join public.profiles p on p.id = r.user_id
      where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
      order by r.value desc, r.achieved_at asc, r.user_id asc
      limit 20
    ) t;
  end if;

  if v_uid is null then return; end if;
  select r.value, r.achieved_at, p.handle
    into v_value, v_at, v_handle
  from public.weekly_results r
  join public.profiles p on p.id = r.user_id
  where r.event_id = p_event and r.user_id = v_uid
    and not leaderboard_private.is_banned(r.user_id)
  limit 1;
  if not found then return; end if;

  if v_lower then
    select count(*) + 1 into v_rank
    from public.weekly_results r
    where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
      and (r.value, r.achieved_at, r.user_id) < (v_value, v_at, v_uid);
  else
    select count(*) + 1 into v_rank
    from public.weekly_results r
    where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
      and (-r.value::bigint, r.achieved_at, r.user_id) < (-v_value::bigint, v_at, v_uid);
  end if;

  if v_rank > 20 then
    return query select v_rank, v_handle, v_value, v_participants;
  end if;
end $$;

create or replace function public.weekly_winner(p_event text)
returns table(rank bigint, handle text, value integer, participants bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_lower boolean;
  v_participants bigint;
begin
  select e.lower_is_better into v_lower from public.weekly_events e where e.id = p_event;
  if not found then return; end if;
  select count(*) into v_participants
  from public.weekly_results r
  where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id);
  if v_lower then
    return query
    select 1::bigint, p.handle, r.value, v_participants
    from public.weekly_results r
    join public.profiles p on p.id = r.user_id
    where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
    order by r.value asc, r.achieved_at asc, r.user_id asc
    limit 1;
  else
    return query
    select 1::bigint, p.handle, r.value, v_participants
    from public.weekly_results r
    join public.profiles p on p.id = r.user_id
    where r.event_id = p_event and not leaderboard_private.is_banned(r.user_id)
    order by r.value desc, r.achieved_at asc, r.user_id asc
    limit 1;
  end if;
end $$;
revoke all on function public.weekly_board(text) from public;
grant execute on function public.weekly_board(text) to anon, authenticated;
revoke all on function public.weekly_winner(text) from public, anon, authenticated;
grant execute on function public.weekly_winner(text) to anon, authenticated;

-- Award play badges once per inserted batch.
create or replace function public.award_play_badges()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then return null; end if;
  if extract(hour from statement_timestamp() at time zone 'America/Detroit') < 6 then
    insert into public.player_badge_collections as c (user_id, owned)
    select p.id, array['night-owl']::text[]
    from public.profiles p
    where p.id = v_uid
      and exists (select 1 from new_rows n where n.user_id = v_uid and n.active_ms > 0)
      and not exists (select 1 from public.player_badge_collections b
        where b.user_id = p.id and 'night-owl' = any(b.owned))
    on conflict (user_id) do update set owned = array_append(c.owned, 'night-owl')
    where not ('night-owl' = any(c.owned));
  end if;
  insert into public.player_badge_collections as c (user_id, owned)
  select p.id, array['weekender']::text[]
  from public.profiles p
  where p.id = v_uid
    and exists (
      select 1 from new_rows n
      where n.user_id = v_uid and n.active_ms > 0
        and extract(isodow from (n.received_at at time zone 'America/Detroit')) in (6,7)
    )
    and not exists (select 1 from public.player_badge_collections b
      where b.user_id = p.id and 'weekender' = any(b.owned))
  on conflict (user_id) do update set owned = array_append(c.owned, 'weekender')
  where not ('weekender' = any(c.owned));
  return null;
end $$;
revoke all on function public.award_play_badges() from public, anon, authenticated;

do $$
declare trg text;
begin
  foreach trg in array array['award_night_owl_after_play', 'award_' || 'weekender_after_play'] loop
    if exists (
      select 1 from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relname = 'play_events' and t.tgname = trg
    ) then
      execute format('drop trigger %I on public.play_events', trg);
    end if;
  end loop;
end $$;

drop trigger if exists award_play_badges_after_play on public.play_events;
create trigger award_play_badges_after_play
after insert on public.play_events
referencing new table as new_rows
for each statement
execute function public.award_play_badges();

notify pgrst, 'reload schema';
