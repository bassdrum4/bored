-- Player storage for Bored: the game data that used to live only in localStorage.
--
-- Moving the arcade to a new domain means a new browser origin, so every save,
-- resume, record and streak a game kept in localStorage would be gone. This
-- table is the account's own copy of those keys, merged with whatever the
-- browser already has whenever the player signs in.
--
-- Who can do what
--   * Only a signed-in account, and only its own rows: user_id must be auth.uid().
--   * The table is read and written directly through PostgREST. There is no
--     function layer because each key is independent and the newer copy wins.
--
-- Limits
--   * key is a Bored storage key (the "bored." prefix), at most 200 characters.
--   * value at most 16 MB. The page compresses anything long before sending it:
--     a Trackmania personal best carries its ghost, which is the biggest value
--     the arcade keeps.

create table if not exists public.player_storage (
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null check (key like 'bored.%' and length(key) <= 200),
  value text not null check (value <> '' and octet_length(value) <= 16777216),
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table public.player_storage enable row level security;

drop policy if exists "players read their own storage" on public.player_storage;
create policy "players read their own storage" on public.player_storage
  for select to authenticated
  using (auth.uid() = user_id);

drop policy if exists "players add their own storage" on public.player_storage;
create policy "players add their own storage" on public.player_storage
  for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "players replace their own storage" on public.player_storage;
create policy "players replace their own storage" on public.player_storage
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "players clear their own storage" on public.player_storage;
create policy "players clear their own storage" on public.player_storage
  for delete to authenticated
  using (auth.uid() = user_id);

-- The server keeps updated_at honest, so a client cannot backdate a key.
create or replace function public.touch_player_storage() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

drop trigger if exists player_storage_touch on public.player_storage;
create trigger player_storage_touch before update on public.player_storage
  for each row execute function public.touch_player_storage();

-- The publishable key ships in the page, so anon gets nothing here.
revoke all on public.player_storage from public, anon, authenticated;
grant select, insert, update, delete on public.player_storage to authenticated;
