-- Bo's Lost Christmas: twelve independently collectible presents, private
-- server-side validation, public aggregate progress, and one permanent badge.
-- Direct table access is revoked; every read and write goes through these RPCs.

create table if not exists public.christmas_hunt_settings (
  id boolean primary key default true check (id),
  closes_at timestamptz not null default '2026-12-26T04:59:59+00:00'
);
insert into public.christmas_hunt_settings (id, closes_at)
values (true, '2026-12-26T04:59:59+00:00')
on conflict (id) do nothing;

create table if not exists public.christmas_hunt_discoveries (
  user_id uuid not null references public.profiles(id) on delete cascade,
  present_id text not null check (present_id in (
    'storm','time','skatepark','shadow','reversi','f14',
    'shapez','mancala','hat','profile','search','together'
  )),
  found_at timestamptz not null default now(),
  primary key (user_id, present_id)
);
create index if not exists christmas_hunt_found_order
  on public.christmas_hunt_discoveries (found_at, present_id);

create table if not exists public.christmas_hunt_sessions (
  token text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  present_id text not null check (present_id in (
    'storm','time','skatepark','shadow','reversi','f14',
    'shapez','mancala','hat','profile','search','together'
  )),
  numeric_ref integer not null check (numeric_ref between 100000 and 999999),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '45 minutes',
  used_at timestamptz
);
create index if not exists christmas_hunt_sessions_owner
  on public.christmas_hunt_sessions (user_id, present_id);

alter table public.christmas_hunt_settings enable row level security;
alter table public.christmas_hunt_discoveries enable row level security;
alter table public.christmas_hunt_sessions enable row level security;
revoke all on public.christmas_hunt_settings from public, anon, authenticated;
revoke all on public.christmas_hunt_discoveries from public, anon, authenticated;
revoke all on public.christmas_hunt_sessions from public, anon, authenticated;

-- Configuration: admins can move the closing date without a deploy.
create or replace function public.christmas_hunt_set_closing(p_closes_at timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select public.is_analytics_admin()) then
    raise exception 'analytics admin required' using errcode = '42501';
  end if;
  if p_closes_at is null then raise exception 'Closing date required'; end if;
  update public.christmas_hunt_settings set closes_at = p_closes_at where id;
  return p_closes_at;
end;
$$;

-- Public + personal state in one read. Other players' rows expose only a
-- handle, count, completion time and rank, never present ids or found dates.
create or replace function public.christmas_hunt_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  settings public.christmas_hunt_settings%rowtype;
  mine jsonb;
  my_count integer := 0;
  my_completed timestamptz;
  my_badge boolean := false;
  board jsonb;
  total_found integer := 0;
  completed_players integer := 0;
begin
  select * into settings from public.christmas_hunt_settings where id;

  if uid is not null then
    select coalesce(jsonb_agg(jsonb_build_object('present_id', d.present_id, 'found_at', d.found_at)
             order by d.found_at, d.present_id), '[]'::jsonb),
           count(*)::integer, max(d.found_at)
      into mine, my_count, my_completed
      from public.christmas_hunt_discoveries d where d.user_id = uid;
    if my_count < 12 then my_completed := null; end if;
    select ('christmas-saver' = any(coalesce(b.owned, '{}'::text[])))
      into my_badge
      from public.player_badge_collections b where b.user_id = uid;
    my_badge := coalesce(my_badge, false);
  else
    mine := '[]'::jsonb;
  end if;

  with totals as (
    select distinct on (p.handle) p.handle, d.user_id, d.found_count, d.completed_at, d.first_found_at
    from (
      select user_id, count(*)::integer as found_count,
             case when count(*) = 12 then max(found_at) else null end as completed_at,
             min(found_at) as first_found_at
      from public.christmas_hunt_discoveries
      group by user_id
    ) d
    join public.profiles p on p.id = d.user_id
    where p.handle is not null and btrim(p.handle) <> ''
    order by p.handle
  ), ranked as (
    select handle, user_id, found_count, completed_at, first_found_at,
           row_number() over (
             order by found_count desc, completed_at asc nulls last, first_found_at asc, handle asc
           )::integer as place
    from totals
  ), picked as (
    select * from ranked where place <= 250
    union
    select * from ranked where uid is not null and user_id = uid and place > 250
  )
  select jsonb_agg(jsonb_build_object(
           'rank', place, 'handle', handle, 'found_count', found_count,
           'completed_at', completed_at, 'is_you', (uid is not null and user_id = uid)
         ) order by place), coalesce(sum(found_count), 0)::integer,
         count(*) filter (where found_count = 12)::integer
    into board, total_found, completed_players
    from (select * from picked) s;
  -- Totals cover every participant, not only the capped board rows.
  select coalesce(sum(c), 0)::integer, count(*) filter (where c = 12)::integer
    into total_found, completed_players
    from (
      select count(*)::integer as c from public.christmas_hunt_discoveries group by user_id
    ) all_players;

  return jsonb_build_object(
    'active', now() < settings.closes_at,
    'closes_at', settings.closes_at,
    'found', mine,
    'found_count', my_count,
    'completed_at', my_completed,
    'has_badge', my_badge,
    'total_found', total_found,
    'completed_players', completed_players,
    'leaderboard', coalesce(board, '[]'::jsonb)
  );
end;
$$;

-- A short-lived, single-use session binds a discovery to a signed-in account
-- and, for games, to one opened context. The numeric reference is the only
-- value handed to the external F-14 frame.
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
begin
  if uid is null then raise exception 'Sign in to collect presents.' using errcode = '42501'; end if;
  if not exists (select 1 from public.profiles where id = uid) then
    raise exception 'Profile not ready. Try again.' using errcode = 'P0001';
  end if;
  if p_present is null or p_present not in (
    'storm','time','skatepark','shadow','reversi','f14',
    'shapez','mancala','hat','profile','search','together'
  ) then
    raise exception 'Unknown present.';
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
  handle_name text;
  proof jsonb := coalesce(p_proof, '{}'::jsonb);
  inserted integer := 0;
  found_count integer := 0;
  first_found timestamptz;
  total_before integer := 0;
  completed_before integer := 0;
  total_after integer := 0;
  completed_after integer := 0;
  badge_added boolean := false;
  match_uuid uuid;
  err_ms numeric;
  ref_value integer;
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

  select handle into handle_name from public.profiles where id = uid;
  if handle_name is null then raise exception 'Profile not ready. Try again.'; end if;

  -- Serialize community-wide milestone and announcement checks.
  perform pg_advisory_xact_lock(hashtext('bo-lost-christmas-claim'));

  select coalesce(sum(c), 0)::integer, count(*) filter (where c = 12)::integer
    into total_before, completed_before
    from (select count(*)::integer c from public.christmas_hunt_discoveries group by user_id) all_players;

  insert into public.christmas_hunt_discoveries(user_id, present_id)
  values (uid, p_present)
  on conflict (user_id, present_id) do nothing;
  get diagnostics inserted = row_count;

  update public.christmas_hunt_sessions set used_at = now() where token = s.token;

  select count(*)::integer, min(found_at) into found_count, first_found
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

    -- Personal milestone notices use the existing announcement system.
    if found_count in (1, 6, 12) then
      insert into public.announcements(title, body, audience, recipient_id, priority, kind, link_url, created_by, expires_at)
      values (
        case found_count when 1 then 'One present found' when 6 then 'Halfway there' else 'Christmas saved' end,
        case found_count
          when 1 then 'One of Bo''s lost presents is back. Eleven to go.'
          when 6 then 'Six presents recovered. Bo is starting to believe again.'
          else 'You recovered all twelve presents. Christmas Saver is now in your badge collection.'
        end,
        'selected', uid, 'normal', 'message', '#gift-hunt', uid, now() + interval '60 days'
      );
    end if;

    -- Two small community milestones in total: first present home, first rescue.
    if total_before = 0 then
      insert into public.announcements(title, body, audience, recipient_id, priority, kind, link_url, created_by, expires_at)
      values ('The first present is home', 'Someone found one of Bo''s lost presents. The tree is waiting for the rest.',
              'everyone', null, 'normal', 'message', '#gift-hunt', uid, now() + interval '60 days');
    end if;
    if found_count = 12 and completed_before = 0 then
      insert into public.announcements(title, body, audience, recipient_id, priority, kind, link_url, created_by, expires_at)
      values ('Bo''s presents are home', replace(handle_name, '{nul}', 'A player') || ' recovered all twelve presents and saved Christmas.',
              'everyone', null, 'important', 'message', '#gift-hunt', uid, now() + interval '60 days');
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

revoke all on function public.christmas_hunt_set_closing(timestamptz) from public, anon, authenticated;
grant execute on function public.christmas_hunt_set_closing(timestamptz) to authenticated;
revoke all on function public.christmas_hunt_state() from public, anon, authenticated;
grant execute on function public.christmas_hunt_state() to anon, authenticated;
revoke all on function public.christmas_hunt_start(text) from public, anon, authenticated;
grant execute on function public.christmas_hunt_start(text) to authenticated;
revoke all on function public.christmas_hunt_claim(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.christmas_hunt_claim(text, text, jsonb) to authenticated;
