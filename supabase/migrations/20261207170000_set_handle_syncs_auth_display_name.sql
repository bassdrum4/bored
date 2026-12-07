-- A player's name lives in two places: public.profiles.handle is the name the
-- site uses, and auth.users.raw_user_meta_data->>'display_name' is what the
-- Supabase dashboard lists next to their email. set_handle only ever wrote the
-- first, so after a rename the auth row still showed the name typed at signup.
-- Keep the auth row in step on every rename, and bring the existing rows back
-- together now.
--
-- Accounts still on a name-change hold are skipped by the backfill: their auth
-- row is the only place the withheld name still exists, and set_handle syncs it
-- when they pick their new one.

begin;

create or replace function public.set_handle(p_handle text)
returns text
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  clean text := coalesce(p_handle, '');
  saved text;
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
        name_change_requested_at = null
  returning handle into saved;
  insert into public.invite_codes (user_id, code)
  values (uid, public.next_invite_code())
  on conflict (user_id) do nothing;
  -- The auth row follows the profile, so the dashboard and the site agree even
  -- after several renames. Only display_name changes; everything else in the
  -- metadata (invite code, and so on) stays.
  update auth.users u
     set raw_user_meta_data =
           coalesce(u.raw_user_meta_data, '{}'::jsonb)
           || jsonb_build_object('display_name', saved)
   where u.id = uid;
  return saved;
exception
  when unique_violation then raise exception 'that name is taken';
end;
$function$;

update auth.users u
   set raw_user_meta_data =
         coalesce(u.raw_user_meta_data, '{}'::jsonb)
         || jsonb_build_object('display_name', p.handle)
  from public.profiles p
 where p.id = u.id
   and not p.name_change_required
   and coalesce(u.raw_user_meta_data->>'display_name', '') is distinct from p.handle;

commit;
