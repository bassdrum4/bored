-- Personal feedback history, private team replies and a curated public roadmap.
alter table public.feedback_entries add column if not exists status text not null default 'under_consideration' check (status in ('under_consideration','planned','in_development','released','declined'));
alter table public.feedback_entries add column if not exists status_note text check (char_length(status_note) <= 500);
alter table public.feedback_entries add column if not exists roadmap_title text check (char_length(roadmap_title) <= 160);
drop policy if exists feedback_entries_owner_read on public.feedback_entries;
create policy feedback_entries_owner_read on public.feedback_entries for select to authenticated using (kind = 'note' and user_id = (select auth.uid()));
drop policy if exists feedback_entries_default_status on public.feedback_entries;
create policy feedback_entries_default_status on public.feedback_entries as restrictive for insert to anon, authenticated with check (status = 'under_consideration' and status_note is null and roadmap_title is null);
grant update (status,status_note,roadmap_title) on public.feedback_entries to authenticated;
drop policy if exists feedback_entries_admin_status on public.feedback_entries;
create policy feedback_entries_admin_status on public.feedback_entries for update to authenticated using ((select public.is_analytics_admin()) and kind='note') with check ((select public.is_analytics_admin()) and kind='note');

create table if not exists public.feedback_roadmap (
  feedback_id uuid primary key references public.feedback_entries(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  status text not null check (status in ('under_consideration','planned','in_development','released','declined')),
  updated_at timestamptz not null default now()
);
alter table public.feedback_roadmap enable row level security;
revoke all on public.feedback_roadmap from public,anon,authenticated;
grant select on public.feedback_roadmap to anon,authenticated;
grant insert,update,delete on public.feedback_roadmap to authenticated;
drop policy if exists feedback_roadmap_read on public.feedback_roadmap;
create policy feedback_roadmap_read on public.feedback_roadmap for select to anon,authenticated using (true);
drop policy if exists feedback_roadmap_admin on public.feedback_roadmap;
create policy feedback_roadmap_admin on public.feedback_roadmap for all to authenticated using ((select public.is_analytics_admin())) with check ((select public.is_analytics_admin()));

create or replace function public.set_feedback_status(p_id uuid,p_status text,p_note text,p_roadmap_title text)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not coalesce(public.is_analytics_admin(),false) then raise exception 'Admin access required' using errcode='42501'; end if;
  if p_status='declined' and nullif(btrim(p_note),'') is null then raise exception 'A decline reason is required'; end if;
  update public.feedback_entries set status=p_status,status_note=nullif(btrim(p_note),''),roadmap_title=nullif(btrim(p_roadmap_title),'') where id=p_id and kind='note';
  if not found then raise exception 'Feedback not found'; end if;
  if nullif(btrim(p_roadmap_title),'') is null then
    delete from public.feedback_roadmap where feedback_id=p_id;
  else
    insert into public.feedback_roadmap(feedback_id,title,status) values(p_id,btrim(p_roadmap_title),p_status)
    on conflict(feedback_id) do update set title=excluded.title,status=excluded.status,updated_at=now();
  end if;
end;
$$;
revoke all on function public.set_feedback_status(uuid,text,text,text) from public,anon;
grant execute on function public.set_feedback_status(uuid,text,text,text) to authenticated;
