-- Protect both hunt routes from stale clients without changing any other player data.
create or replace function public.preserve_hunt_progress() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  raw jsonb;
  n integer;
  legacy integer := 0;
  revised integer := 0;
  l integer;
  r integer;
begin
  if jsonb_typeof(new.data) is distinct from 'object' then return new; end if;
  foreach raw in array array[old.data->'hunt', new.data->'hunt'] loop
    if jsonb_typeof(raw) is distinct from 'number' or raw::text !~ '^[0-9]{1,3}$' then continue; end if;
    n := raw::text::integer;
    l := 0; r := 0;
    if n between 0 and 14 then l := n;
    elsif n >= 101 and (n-100)/16 <= 14 and (n-100)%16 between 1 and 13 then
      l := (n-100)/16; r := (n-100)%16;
    else continue;
    end if;
    legacy := case when legacy=14 or l=14 then 14 when legacy=10 or l=10 then 10 else greatest(legacy,l) end;
    revised := greatest(revised,r);
  end loop;
  if legacy>0 or revised>0 then
    new.data := jsonb_set(new.data,'{hunt}',to_jsonb(case when revised>0 then 100+16*legacy+revised else legacy end),true);
  end if;
  return new;
end;
$$;
revoke all on function public.preserve_hunt_progress() from public, anon, authenticated;
drop trigger if exists player_state_preserve_hunt on public.player_state;
create trigger player_state_preserve_hunt before update of data on public.player_state
for each row execute function public.preserve_hunt_progress();

