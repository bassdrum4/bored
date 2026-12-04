-- The admin's Users tab reads every account (minus staff) and its activity, and
-- a moderator can put an account on a name-change hold. Display names stay
-- locked after signup except while their hold is on, which is the one time the
-- player may pick a new one.

begin;

alter table public.profiles
  add column if not exists name_change_required boolean not null default false,
  add column if not exists name_change_requested_at timestamptz;

-- The hold is the only escape hatch from the post-signup name lock.
create or replace function public.prevent_profile_handle_change()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.handle is distinct from old.handle and not old.name_change_required then
    raise exception 'Display names cannot be changed after signup.';
  end if;
  return new;
end;
$function$;

-- Choosing a name under a hold must actually change it and lifts the hold.
create or replace function public.set_handle(p_handle text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  clean text := coalesce(p_handle, '');
begin
  if uid is null then
    raise exception 'sign in to choose a name';
  end if;
  if clean ~ '[[:cntrl:][:space:]]' or clean ~ '["''<>/]' then
    raise exception 'names use 1 to 16 characters, no spaces';
  end if;
  if char_length(clean) not between 1 and 16 then
    raise exception 'names use 1 to 16 characters, no spaces';
  end if;
  if char_length(clean) < 3 and clean ~ '^[A-Za-z0-9_-]+$' then
    raise exception 'names use 1 to 16 characters, no spaces';
  end if;
  -- A hold asks for a different name, not the same one retyped.
  if exists (
    select 1 from public.profiles p
    where p.id = uid
      and p.name_change_required
      and lower(p.handle) = lower(clean)
  ) then
    raise exception 'choose a different name';
  end if;
  insert into public.profiles (id, handle)
  values (uid, clean)
  on conflict (id) do update
    set handle = excluded.handle,
        name_change_required = false,
        name_change_requested_at = null;
  insert into public.invite_codes (user_id, code)
  values (uid, public.next_invite_code())
  on conflict (user_id) do nothing;
  return clean;
exception
  when unique_violation then raise exception 'that name is taken';
end;
$function$;

-- Accounts, growth and tracked browsers for the Users tab. Staff accounts are
-- left out everywhere, the same as the rest of the analytics page.
create or replace function public.analytics_users_v1()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  result jsonb;
begin
  if (select auth.uid()) is null or not (select public.is_analytics_admin()) then
    raise exception 'analytics admin required';
  end if;

  with people as (
    select p.id, p.handle, p.created_at, p.name_change_required, p.name_change_requested_at,
           u.email, u.last_sign_in_at
    from public.profiles p
    left join auth.users u on u.id = p.id
    where not exists (select 1 from public.analytics_admins a where a.user_id = p.id)
  ),
  activity as (
    select e.user_id,
           count(distinct e.session_id) as sessions,
           coalesce(sum(e.active_ms), 0) as active_ms,
           count(distinct e.game) as games,
           max(e.received_at) as last_seen
    from public.play_events e
    where e.user_id is not null
    group by e.user_id
  )
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'users', (select count(*) from people),
      'new_today', (select count(*) from people
        where (created_at at time zone 'America/Detroit')::date = (now() at time zone 'America/Detroit')::date),
      'new_7d', (select count(*) from people where created_at >= now() - interval '7 days'),
      'new_30d', (select count(*) from people where created_at >= now() - interval '30 days'),
      'active_7d', (select count(*) from people p join activity a on a.user_id = p.id
        where a.last_seen >= now() - interval '7 days'),
      'tracked_browsers', (select count(distinct visitor_id) from public.play_events where visitor_id is not null),
      'name_change_pending', (select count(*) from people where name_change_required)
    ),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'handle', p.handle,
        'email', p.email,
        'created_at', p.created_at,
        'last_seen', a.last_seen,
        'last_sign_in_at', p.last_sign_in_at,
        'sessions', coalesce(a.sessions, 0),
        'active_ms', coalesce(a.active_ms, 0),
        'games', coalesce(a.games, 0),
        'name_change_required', p.name_change_required,
        'name_change_requested_at', p.name_change_requested_at
      ) order by p.created_at desc)
      from people p
      left join activity a on a.user_id = p.id
    ), '[]'::jsonb)
  ) into result;

  return result;
end;
$function$;

-- Put an account on a name-change hold, or release it. The player sees the
-- prompt on their next visit and is asked for a different name.
create or replace function public.admin_set_name_change(p_user uuid, p_required boolean default true)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  wanted boolean := coalesce(p_required, true);
begin
  if (select auth.uid()) is null or not (select public.is_analytics_admin()) then
    raise exception 'analytics admin required';
  end if;
  update public.profiles
     set name_change_required = wanted,
         name_change_requested_at = case when wanted then now() else null end
   where id = p_user;
  if not found then
    raise exception 'that account has no profile';
  end if;
  return true;
end;
$function$;

revoke all on function public.analytics_users_v1() from public, anon;
grant execute on function public.analytics_users_v1() to authenticated;
revoke all on function public.admin_set_name_change(uuid, boolean) from public, anon;
grant execute on function public.admin_set_name_change(uuid, boolean) to authenticated;

commit;
