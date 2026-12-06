
-- A feedback assignment is additive: it never alters the note or its game.
create table if not exists bored_creator_private.feedback_assignments (
  feedback_id uuid not null references public.feedback_entries(id) on delete cascade,
  creator text not null references bored_creator_private.accounts(creator) on delete cascade,
  assigned_at timestamptz not null default now(),
  primary key(feedback_id,creator)
);
create index if not exists feedback_assignments_creator_idx
  on bored_creator_private.feedback_assignments(creator,feedback_id);
alter table bored_creator_private.feedback_assignments enable row level security;
revoke all on bored_creator_private.feedback_assignments from public, anon, authenticated;

create or replace function public.admin_feedback_assignments_v1()
returns table(feedback_id uuid,creator text)
language plpgsql stable security definer set search_path = ''
as $$
begin
 if auth.uid() is null or not public.is_analytics_admin() then
   raise exception 'Admin access required' using errcode='42501';
 end if;
 return query select a.feedback_id,a.creator from bored_creator_private.feedback_assignments a;
end
$$;
revoke all on function public.admin_feedback_assignments_v1() from public,anon,authenticated;
grant execute on function public.admin_feedback_assignments_v1() to authenticated;

create or replace function public.set_feedback_assignee_v1(p_id uuid,p_creator text,p_assigned boolean)
returns void language plpgsql security definer set search_path = ''
as $$
begin
 if auth.uid() is null or not public.is_analytics_admin() then
   raise exception 'Admin access required' using errcode='42501';
 end if;
 if p_assigned is null or not exists(select 1 from bored_creator_private.accounts a where a.creator=p_creator) then
   raise exception 'Unknown creator or assignment';
 end if;
 if not exists(select 1 from public.feedback_entries f where f.id=p_id and f.kind='note') then
   raise exception 'Feedback note not found';
 end if;
 if p_assigned then
   insert into bored_creator_private.feedback_assignments(feedback_id,creator) values(p_id,p_creator) on conflict do nothing;
 else
   delete from bored_creator_private.feedback_assignments a where a.feedback_id=p_id and a.creator=p_creator;
 end if;
end
$$;
revoke all on function public.set_feedback_assignee_v1(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.set_feedback_assignee_v1(uuid,text,boolean) to authenticated;

create or replace function public.assigned_feedback_v1(p_limit integer default 100,p_offset integer default 0)
returns table(id uuid,created_at timestamptz,game text,body text,status text,matched_by text)
language plpgsql stable security definer set search_path = ''
as $$
declare viewer text;
begin
 select a.creator into viewer from bored_creator_private.accounts a where a.user_id=auth.uid();
 if viewer is null then raise exception 'Developer access required' using errcode='42501'; end if;
 return query select f.id,f.created_at,f.game,f.body,f.status,'assigned'::text
 from bored_creator_private.feedback_assignments a
 join public.feedback_entries f on f.id=a.feedback_id
 where a.creator=viewer and f.kind='note'
 order by f.created_at desc,f.id desc
 limit least(greatest(coalesce(p_limit,100),1),100) offset greatest(coalesce(p_offset,0),0);
end
$$;
revoke all on function public.assigned_feedback_v1(integer,integer) from public,anon,authenticated;
grant execute on function public.assigned_feedback_v1(integer,integer) to authenticated;

-- A registered developer may still receive manual notes after their last game
-- is reassigned. This helper exposes only the caller's own membership boolean.
create or replace function bored_creator_private.is_creator()
returns boolean language sql stable security definer set search_path = ''
as $$ select auth.uid() is not null and exists(select 1 from bored_creator_private.accounts a where a.user_id=auth.uid()) $$;
revoke all on function bored_creator_private.is_creator() from public,anon,authenticated;
grant usage on schema bored_creator_private to authenticated;
grant execute on function bored_creator_private.is_creator() to authenticated;

create or replace function public.my_analytics_access()
returns jsonb language sql stable set search_path = ''
as $$
 select jsonb_build_object(
   'admin',exists(select 1 from public.analytics_admins a where a.user_id=(select auth.uid())),
   'games',coalesce((select jsonb_agg(g.game order by g.game) from public.game_analytics_readers g where g.user_id=(select auth.uid())),'[]'::jsonb),
   'creator',bored_creator_private.is_creator()
 );
$$;
revoke all on function public.my_analytics_access() from public,anon,authenticated;
grant execute on function public.my_analytics_access() to authenticated;
notify pgrst,'reload schema';
