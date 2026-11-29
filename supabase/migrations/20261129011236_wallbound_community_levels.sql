create table public.wallbound_levels (
 id uuid primary key default gen_random_uuid(), author uuid not null references auth.users(id) on delete cascade,
 name text not null check (char_length(name) between 1 and 32), code text not null check (octet_length(code) between 10 and 6000),
 created_at timestamptz not null default now(), unique(author,code)
);
create index wallbound_levels_recent on public.wallbound_levels(created_at desc);
alter table public.wallbound_levels enable row level security;
revoke all on public.wallbound_levels from public, anon, authenticated;
create table public.wallbound_runs (
 level_id uuid references public.wallbound_levels(id) on delete cascade, user_id uuid references auth.users(id) on delete cascade,
 jumps integer not null check(jumps between 1 and 1000), primary key(level_id,user_id)
);
create index wallbound_runs_best on public.wallbound_runs(level_id,jumps);
alter table public.wallbound_runs enable row level security;
revoke all on public.wallbound_runs from public, anon, authenticated;
create function public.wallbound_levels_list(p_limit integer default 60) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'code',x.code,'handle',x.handle,'mine',x.mine,'best',x.best) order by x.created_at desc), '[]'::jsonb)
 from (select t.id,t.name,t.code,t.created_at,coalesce(nullif(trim(p.handle),''),'Bored player') handle,
 coalesce(t.author=auth.uid(),false) mine,
 coalesce((select jsonb_agg(jsonb_build_object('handle',b.handle,'jumps',b.jumps) order by b.jumps) from
 (select coalesce(nullif(trim(p2.handle),''),'Bored player') handle,r.jumps from public.wallbound_runs r left join public.profiles p2 on p2.id=r.user_id where r.level_id=t.id order by r.jumps limit 4) b),'[]'::jsonb) best
 from public.wallbound_levels t left join public.profiles p on p.id=t.author order by t.created_at desc limit greatest(1,least(coalesce(p_limit,60),100))) x;
$$;
create function public.wallbound_level_post(p_name text,p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); j jsonb; item jsonb; n numeric; width integer; result_id uuid; 
begin
 if u is null or not exists(select 1 from auth.users where id=u and not is_anonymous) then raise exception 'Sign in first' using errcode='42501'; end if;
 if char_length(trim(coalesce(p_name,''))) not between 1 and 32 or octet_length(coalesce(p_code,'')) not between 10 and 6000 then raise exception 'Invalid level'; end if;
 j:=p_code::jsonb;
 if jsonb_typeof(j)<>'array' or jsonb_array_length(j)<>7 then raise exception 'Invalid level'; end if;
 if jsonb_typeof(j->0)<>'number' or jsonb_typeof(j->1)<>'number' then raise exception 'Invalid level'; end if;
 width:=(j->>0)::integer;
 if width not in (960,1440,1920) or (j->>1)::numeric not between 1 and 1000 then raise exception 'Invalid level'; end if;
 if jsonb_typeof(j->2)<>'array' or jsonb_array_length(j->2)<>2 or jsonb_typeof(j->3)<>'array' or jsonb_array_length(j->3)<>2 then raise exception 'Invalid points'; end if;
 if jsonb_typeof(j->4)<>'array' or jsonb_array_length(j->4) not between 1 and 80 or jsonb_typeof(j->5)<>'array' or jsonb_array_length(j->5)>30 or jsonb_typeof(j->6)<>'array' or jsonb_array_length(j->6)>30 then raise exception 'Too many objects'; end if;
 for item in select value from jsonb_array_elements(jsonb_build_array(j->2,j->3)||(j->5)||(j->6)) loop
 if jsonb_typeof(item)<>'array' or jsonb_array_length(item)<>2 or jsonb_typeof(item->0)<>'number' or jsonb_typeof(item->1)<>'number' or (item->>0)::numeric not between 15 and width-15 or (item->>1)::numeric not between 15 and 545 then raise exception 'Invalid point'; end if;
 end loop;
 for item in select value from jsonb_array_elements(j->4) loop
 if jsonb_typeof(item)<>'array' or jsonb_array_length(item)<>5 then raise exception 'Invalid platform'; end if;
 for n in select (value #>> '{}')::numeric from jsonb_array_elements(item) loop if n<>trunc(n) then raise exception 'Invalid platform'; end if; end loop;
 if (item->>0)::numeric<0 or (item->>1)::numeric<0 or (item->>2)::numeric<10 or (item->>3)::numeric<10 or (item->>0)::numeric+(item->>2)::numeric>width or (item->>1)::numeric+(item->>3)::numeric>560 or (item->>4)::numeric not between 0 and 5 then raise exception 'Invalid platform'; end if;
 end loop;
 perform pg_advisory_xact_lock(hashtextextended(u::text,534));
 select id into result_id from public.wallbound_levels where author=u and code=p_code;
 if result_id is not null then return jsonb_build_object('id',result_id,'updated',true); end if;
 if (select count(*) from public.wallbound_levels where author=u)>=60 or (select count(*) from public.wallbound_levels where author=u and created_at>now()-interval '1 day')>=10 then raise exception 'Publishing limit reached'; end if;
 insert into public.wallbound_levels(author,name,code) values(u,trim(p_name),p_code) returning id into result_id;
 return jsonb_build_object('id',result_id);
end $$;
create function public.wallbound_level_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 delete from public.wallbound_levels where id=p_id and author=auth.uid();
 if not found then raise exception 'That level is not yours'; end if;
 return jsonb_build_object('ok',true);
end $$;
create function public.wallbound_level_run(p_id uuid,p_jumps integer) returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();
begin
 if u is null or not exists(select 1 from auth.users where id=u and not is_anonymous) then raise exception 'Sign in first' using errcode='42501'; end if;
 if p_jumps is null or p_jumps not between 1 and 1000 then raise exception 'Invalid jump count'; end if;
 insert into public.wallbound_runs(level_id,user_id,jumps) values(p_id,u,p_jumps) on conflict(level_id,user_id) do update set jumps=excluded.jumps where excluded.jumps<wallbound_runs.jumps;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.wallbound_levels_list(integer),public.wallbound_level_post(text,text),public.wallbound_level_delete(uuid),public.wallbound_level_run(uuid,integer) from public,anon,authenticated;
grant execute on function public.wallbound_levels_list(integer) to anon,authenticated;
grant execute on function public.wallbound_level_post(text,text),public.wallbound_level_delete(uuid),public.wallbound_level_run(uuid,integer) to authenticated;
notify pgrst,'reload schema';
