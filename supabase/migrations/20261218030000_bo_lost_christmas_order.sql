-- Bo's Lost Christmas: presents are collected in order. A present can only be
-- started or claimed after the present before it is already found.
-- Replaces christmas_hunt_start and christmas_hunt_claim for live databases.
create or replace function public.christmas_hunt_start(p_present text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  closes timestamptz;
  new_token text;
  new_ref integer;
  expires timestamptz := now() + interval '45 minutes';
  present_order text[] := array[
    'storm','time','skatepark','shadow','reversi','f14',
    'shapez','mancala','hat','profile','search','together'
  ];
  present_index integer;
begin
  if uid is null then raise exception 'Sign in to collect presents.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = uid) then
    raise exception 'Profile not ready. Try again.' using errcode = 'P0001';
  end if;
  present_index := array_position(present_order, p_present);
  if present_index is null then
    raise exception 'Unknown present.';
  end if;
  if present_index > 1 and not exists (
    select 1 from public.christmas_hunt_discoveries
     where user_id = uid and present_id = present_order[present_index - 1]
  ) then
    raise exception 'Find the present before this one first.';
  end if;
  select closes_at into closes from public.christmas_hunt_settings where id;
  if now() >= closes then raise exception 'Bo''s Lost Christmas has ended.'; end if;

  delete from public.christmas_hunt_sessions
   where user_id = uid
     and (expires_at <= now() or used_at is not null or present_id = p_present);

  new_token := replace(gen_random_uuid()::text, '-', '');
  new_ref := floor(random() * 900000 + 100000)::integer;
  insert into public.christmas_hunt_sessions(token, user_id, present_id, numeric_ref, expires_at)
  values (new_token, uid, p_present, new_ref, expires);
  return jsonb_build_object('token', new_token, 'ref', new_ref, 'expires_at', expires);
end;
$$;

create or replace function public.christmas_hunt_claim(p_token text, p_present text, p_proof jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  s public.christmas_hunt_sessions%rowtype;
  closes timestamptz;
  proof jsonb := coalesce(p_proof, '{}'::jsonb);
  inserted integer := 0;
  found_count integer := 0;
  total_after integer := 0;
  completed_after integer := 0;
  badge_added boolean := false;
  match_uuid uuid;
  err_ms numeric;
  ref_value integer;
  present_order text[] := array[
    'storm','time','skatepark','shadow','reversi','f14',
    'shapez','mancala','hat','profile','search','together'
  ];
  present_index integer;
begin
  if uid is null then raise exception 'Sign in to collect presents.' using errcode = '42501'; end if;
  if pg_column_size(proof) > 2000 then raise exception 'Invalid proof.'; end if;
  select closes_at into closes from public.christmas_hunt_settings where id;
  if now() >= closes then raise exception 'Bo''s Lost Christmas has ended.'; end if;

  select * into s from public.christmas_hunt_sessions
   where token = p_token for update;
  if not found or s.user_id <> uid or s.present_id <> p_present then
    raise exception 'Collection session expired. Try again.';
  end if;
  if s.used_at is not null or s.expires_at <= now() then
    raise exception 'Collection session expired. Try again.';
  end if;

  present_index := array_position(present_order, p_present);
  if present_index is null then raise exception 'Unknown present.'; end if;
  if present_index > 1 and not exists (
    select 1 from public.christmas_hunt_discoveries
     where user_id = uid and present_id = present_order[present_index - 1]
  ) then
    raise exception 'Find the present before this one first.';
  end if;

  -- Present-specific proof checks. Gameplay itself runs in each game's client,
  -- so these enforce the expected shape of the result and valid session context.
  if p_present = 'time' then
    if proof->>'game' is distinct from 'time-test'
       or jsonb_typeof(proof->'errorMs') is distinct from 'number' then
      raise exception 'Invalid Time Test result.';
    end if;
    err_ms := (proof->>'errorMs')::numeric;
    if err_ms < 0 or err_ms > 150 then raise exception 'Too far from five seconds.'; end if;
    if now() - s.created_at < interval '4.8 seconds' then
      raise exception 'Finish a five-second attempt first.';
    end if;
  elsif p_present = 'reversi' then
    if proof->>'game' is distinct from 'reversi' or proof->>'color' is distinct from 'white'
       or jsonb_typeof(proof->'corner') is distinct from 'number'
       or (proof->>'corner')::numeric not in (0, 7, 56, 63) then
      raise exception 'Capture a corner as white first.';
    end if;
  elsif p_present = 'skatepark' then
    if proof->>'game' is distinct from 'skatepark3d' or proof->>'collectible' is distinct from 'winter-present' then
      raise exception 'Find the rooftop present first.';
    end if;
  elsif p_present = 'shadow' then
    if proof->>'game' is distinct from 'shadow-net' or proof->>'file' is distinct from 'present.exe' then
      raise exception 'Download the present file first.';
    end if;
  elsif p_present = 'f14' then
    if proof->>'game' is distinct from 'f-14' or proof->>'event' is distinct from 'land'
       or coalesce(proof->>'crashed', 'false') = 'true'
       or jsonb_typeof(proof->'ref') is distinct from 'number' then
      raise exception 'Land on the carrier to recover the present.';
    end if;
    ref_value := (proof->>'ref')::integer;
    if ref_value <> s.numeric_ref then raise exception 'Invalid carrier session.'; end if;
  elsif p_present = 'shapez' then
    if proof->>'game' is distinct from 'shapez'
       or proof->>'shape' is distinct from 'RrRrRrRr:RyRy----:--Ry--Ry'
       or proof->>'delivered' is distinct from 'true' then
      raise exception 'Deliver the gift-shaped resource to the hub first.';
    end if;
  elsif p_present = 'mancala' then
    if proof->>'game' is distinct from 'mancala' or proof->>'entry' is distinct from 'last' then
      raise exception 'Check the end of the Mancala leaderboard.';
    end if;
  elsif p_present = 'together' then
    if proof->>'game' is distinct from 'together' then raise exception 'Invalid match.'; end if;
    if (proof->>'match_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Start a Bored Together match first.';
    end if;
    match_uuid := (proof->>'match_id')::uuid;
    if not exists (
      select 1 from bored_together.matches m
       where m.id = match_uuid and (m.p1 = uid or m.p2 = uid)
         and m.status in ('active', 'completed')
    ) then
      raise exception 'That match does not belong to this account.';
    end if;
  elsif p_present = 'storm' then
    if proof->>'game' is distinct from 'home' then raise exception 'Find the footprints first.'; end if;
  elsif p_present = 'hat' then
    if proof->>'game' is distinct from 'bo' then raise exception 'Check Bo''s hat first.'; end if;
  elsif p_present = 'profile' then
    if proof->>'game' is distinct from 'profile' then raise exception 'Clear the frost first.'; end if;
  elsif p_present = 'search' then
    if proof->>'game' is distinct from 'library' then raise exception 'Search the library first.'; end if;
  end if;

  insert into public.christmas_hunt_discoveries(user_id, present_id)
  values (uid, p_present)
  on conflict (user_id, present_id) do nothing;
  get diagnostics inserted = row_count;

  update public.christmas_hunt_sessions set used_at = now() where token = s.token;

  select count(*)::integer into found_count
    from public.christmas_hunt_discoveries where user_id = uid;

  if inserted > 0 then
    if found_count >= 12 then
      insert into public.player_badge_collections(user_id, owned)
      values (uid, array['christmas-saver'])
      on conflict (user_id) do update
        set owned = case when 'christmas-saver' = any(public.player_badge_collections.owned)
                         then public.player_badge_collections.owned
                         else array_append(public.player_badge_collections.owned, 'christmas-saver') end;
      badge_added := true;
    end if;
  end if;

  select coalesce(sum(c), 0)::integer, count(*) filter (where c = 12)::integer
    into total_after, completed_after
    from (select count(*)::integer c from public.christmas_hunt_discoveries group by user_id) all_players;

  return jsonb_build_object(
    'already', inserted = 0,
    'present_id', p_present,
    'found_count', found_count,
    'completed', found_count >= 12,
    'newly_completed', inserted > 0 and found_count >= 12,
    'badge_awarded', badge_added and found_count >= 12,
    'found_at', now(),
    'total_found', total_after,
    'completed_players', completed_after
  );
end;
$$;
