-- Hide names immediately during moderation holds, retaining the original privately.
create schema if not exists moderation_private;
revoke all on schema moderation_private from public, anon, authenticated;
create table moderation_private.held_handles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  original_handle text not null unique
);
alter table moderation_private.held_handles enable row level security;
revoke all on moderation_private.held_handles from public, anon, authenticated;

alter table public.profiles drop constraint profiles_handle_key;
create unique index profiles_handle_key on public.profiles(handle) where handle <> '{nul}';

create or replace function public.prevent_profile_handle_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.handle is distinct from old.handle and not old.name_change_required
     and not (new.name_change_required and new.handle = '{nul}') then
    raise exception 'Display names cannot be changed after signup.';
  end if;
  return new;
end;
$$;

insert into moderation_private.held_handles(user_id, original_handle)
select id, handle from public.profiles where name_change_required;
update public.profiles set handle = '{nul}' where name_change_required;
alter table public.profiles add constraint profiles_moderation_placeholder_check
  check ((name_change_required and handle = '{nul}') or
         (not name_change_required and lower(handle) <> '{nul}'));

create or replace function public.admin_set_name_change(p_user uuid, p_required boolean default true)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  wanted boolean := coalesce(p_required, true);
  current_profile public.profiles%rowtype;
  original text;
begin
  if (select auth.uid()) is null or not (select public.is_analytics_admin()) then
    raise exception 'analytics admin required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(761245, 19);
  select * into current_profile from public.profiles where id = p_user for update;
  if not found then raise exception 'that account has no profile'; end if;
  if wanted and not current_profile.name_change_required then
    insert into moderation_private.held_handles(user_id, original_handle)
      values(p_user, current_profile.handle);
    update public.profiles set handle = '{nul}', name_change_required = true,
      name_change_requested_at = now() where id = p_user;
  elsif not wanted and current_profile.name_change_required then
    delete from moderation_private.held_handles where user_id = p_user returning original_handle into original;
    if original is null then raise exception 'original name missing'; end if;
    update public.profiles set handle = original, name_change_required = false,
      name_change_requested_at = null where id = p_user;
  end if;
  return true;
end;
$$;

create or replace function public.set_handle(p_handle text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare
  uid uuid := auth.uid();
  clean text := coalesce(p_handle, '');
  saved text;
begin
  if uid is null then raise exception 'sign in to choose a name'; end if;
  if clean ~ '[[:cntrl:][:space:]]' or clean ~ '["''<>/]' or char_length(clean) not between 1 and 16
    or (char_length(clean) < 3 and clean ~ '^[A-Za-z0-9_-]+$') then
    raise exception 'names use 1 to 16 characters, no spaces';
  end if;
  if lower(clean) = '{nul}' then raise exception 'that name is reserved'; end if;
  perform pg_catalog.pg_advisory_xact_lock(761245, 19);
  if exists (select 1 from moderation_private.held_handles h where h.user_id = uid and lower(h.original_handle) = lower(clean)) then
    raise exception 'choose a different name';
  end if;
  if exists (select 1 from moderation_private.held_handles h where h.original_handle = clean) then
    raise exception 'that name is taken';
  end if;
  insert into public.profiles(id, handle) values(uid, clean)
  on conflict (id) do update set handle = excluded.handle, name_change_required = false,
    name_change_requested_at = null returning handle into saved;
  delete from moderation_private.held_handles where user_id = uid;
  insert into public.invite_codes(user_id, code) values(uid, public.next_invite_code())
    on conflict (user_id) do nothing;
  update auth.users u set raw_user_meta_data = coalesce(u.raw_user_meta_data, '{}'::jsonb)
    || jsonb_build_object('display_name', saved) where u.id = uid;
  return saved;
exception when unique_violation then raise exception 'that name is taken';
end;
$$;
