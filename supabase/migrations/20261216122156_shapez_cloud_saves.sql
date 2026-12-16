-- Allow one versioned account save for Shapez; existing games are unchanged.
alter table public.game_saves drop constraint if exists game_saves_game_check;
alter table public.game_saves add constraint game_saves_game_check check (game in ('ashcrown', 'poke-idle', 'iron-tide', 'shapez'));
alter table public.game_saves drop constraint if exists game_saves_shapez_slot_check;
alter table public.game_saves add constraint game_saves_shapez_slot_check check (game <> 'shapez' or slot = 'auto');

-- The checks every call starts with: a real account, the rate limit, a known game. Returns the caller's id.
create or replace function bored_saves.guard(p_game text, p_writes boolean default false) returns uuid
language plpgsql set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if u is null or not exists (select 1 from auth.users where id = u and not is_anonymous) then
    raise exception 'Sign in to your Bored account first.' using errcode = '42501';
  end if;
  perform bored_together.rate_limit(u, 'saves', 60, 60);
  if p_writes then perform bored_together.rate_limit(u, 'saves-write', 60, 20); end if;
  if p_game is null or p_game not in ('ashcrown', 'poke-idle', 'iron-tide', 'shapez') then
    raise exception 'Unknown game.' using errcode = '22023';
  end if;
  return u;
end $$;
revoke all on function bored_saves.guard(text, boolean) from public, anon, authenticated;
