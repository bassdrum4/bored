
create schema if not exists bored_creator_private;
revoke all on schema bored_creator_private from public, anon, authenticated;
create table if not exists bored_creator_private.accounts (
  creator text primary key check (creator in ('vettel','carston','uracar')),
  user_id uuid not null unique references auth.users(id) on delete cascade
);
insert into bored_creator_private.accounts(creator,user_id)
select v.creator,p.id from (values ('vettel','PenguinV360'),('carston','Joe_swole'),('uracar','uracar')) v(creator,handle)
join public.profiles p on p.handle=v.handle
where exists(select 1 from public.game_analytics_readers r where r.user_id=p.id)
on conflict do nothing;
create table if not exists bored_creator_private.game_aliases (
  game text primary key, aliases text[] not null
);
insert into bored_creator_private.game_aliases(game,aliases) values
 ('ashcrown',array['Ashcrown','Civ Lite','CivLite']),
 ('pokedoku',array['Pokedoku','Poké Doku','Pokemon Doku']),
 ('poke-idle',array['Poké Idle','PokeIdle','Pokemon Idle','Pokeclicker']),
 ('poke-gacha',array['Poké TD','PokeTD','Poké Gacha','Pokemon TD','Pokemon Gacha']),
 ('poke-center',array['Poké Center','PokeCenter','Pokemon Center']),
 ('relic-song',array['Relic Song','RelicSong']),
 ('shotgun-roulette',array['Shotgun Roulette']),
 ('magma-storm',array['Magma Storm','MagmaStorm']),
 ('pulse-runner',array['Pulse Runner','PulseRunner']),
 ('skatepark3d',array['Skatepark 3D','Skatepark','Skater']),
 ('thornfjord',array['Thornfjord']),
 ('iron-tide',array['Iron Tide','IronTide'])
on conflict do nothing;
alter table public.game_analytics_readers drop constraint if exists game_analytics_readers_game_check;
alter table public.game_analytics_readers add constraint game_analytics_readers_game_check
 check (game ~ '^[a-z0-9-]{1,80}$');

-- Public metadata only; account IDs and private feedback never leave this endpoint.
create or replace function public.game_creators_v1()
returns table(game text, creator text)
language sql stable security definer set search_path = ''
as $$
 select r.game,a.creator from public.game_analytics_readers r
 join bored_creator_private.accounts a on a.user_id=r.user_id
 order by r.game,a.creator
$$;
revoke all on function public.game_creators_v1() from public, anon, authenticated;
grant execute on function public.game_creators_v1() to anon, authenticated;

create or replace function public.set_game_creator_v1(p_game text,p_creator text,p_title text)
returns void language plpgsql security definer set search_path = ''
as $$
declare target uuid;
begin
 if auth.uid() is null or not public.is_analytics_admin() then
   raise exception 'Admin access required' using errcode='42501';
 end if;
 if p_game is null or p_game !~ '^[a-z0-9-]{1,80}$' or p_title is null or length(p_title)>120 then
   raise exception 'Invalid game';
 end if;
 if p_creator is not null then
   select a.user_id into target from bored_creator_private.accounts a where a.creator=p_creator;
   if target is null then raise exception 'Unknown creator'; end if;
 end if;
 -- Serialize assignments for this game and leave unrelated grants untouched.
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_game));
 delete from public.game_analytics_readers r using bored_creator_private.accounts a
 where r.user_id=a.user_id and r.game=p_game and r.user_id is distinct from target;
 if target is not null then
   insert into public.game_analytics_readers(user_id,game) values(target,p_game) on conflict do nothing;
 end if;
 insert into bored_creator_private.game_aliases(game,aliases) values(p_game,array[p_title])
 on conflict(game) do update set aliases=array(select distinct unnest(bored_creator_private.game_aliases.aliases || excluded.aliases));
end
$$;
revoke all on function public.set_game_creator_v1(text,text,text) from public, anon, authenticated;
grant execute on function public.set_game_creator_v1(text,text,text) to authenticated;

-- Normalize names before applying a bounded word regex; never accept user-supplied regex.
create or replace function bored_creator_private.normalize(p_text text)
returns text language sql immutable set search_path = ''
as $$ select trim(regexp_replace(translate(lower(coalesce(p_text,'')), 'éèêë','eeee'),'[^a-z0-9]+',' ','g')) $$;

create or replace function public.game_feedback_v1(p_game text,p_limit integer default 100,p_offset integer default 0)
returns table(id uuid,created_at timestamptz,game text,body text,status text,matched_by text)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if auth.uid() is null or not exists(select 1 from public.game_analytics_readers r where r.user_id=auth.uid() and r.game=p_game) then
   raise exception 'Game access required' using errcode='42501';
 end if;
 return query
 select f.id,f.created_at,f.game,f.body,f.status,
        case when f.game=p_game then 'label' else 'mention' end
 from public.feedback_entries f
 where f.kind='note' and (
   f.game=p_game or (f.game is null and exists (
     select 1 from unnest(array[p_game] || coalesce((select a.aliases from bored_creator_private.game_aliases a where a.game=p_game),array[]::text[])) alias
     where length(bored_creator_private.normalize(alias))>=3
       and bored_creator_private.normalize(f.body) ~ ('(^| )' || bored_creator_private.normalize(alias) || '( |$)')
   ))
 )
 order by f.created_at desc,f.id desc
 limit least(greatest(coalesce(p_limit,100),1),100) offset greatest(coalesce(p_offset,0),0);
end
$$;
revoke all on function public.game_feedback_v1(text,integer,integer) from public, anon, authenticated;
grant execute on function public.game_feedback_v1(text,integer,integer) to authenticated;
notify pgrst,'reload schema';
