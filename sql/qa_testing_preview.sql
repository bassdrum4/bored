-- Owner-only QA preview. Adding future testers is a separate permission change.
begin;
create table if not exists public.qa_preview_access (
  user_id uuid primary key references auth.users(id) on delete cascade
);
insert into public.qa_preview_access(user_id)
select u.id from auth.users u join public.analytics_admins a on a.user_id=u.id
where lower(u.email)='danilowe28@midlandps.org'
on conflict do nothing;
alter table public.qa_preview_access enable row level security;
revoke all on public.qa_preview_access from public, anon, authenticated;
grant select on public.qa_preview_access to authenticated;
create policy qa_preview_self on public.qa_preview_access for select to authenticated
using ((select auth.uid())=user_id);

create table if not exists public.qa_preview_tasks (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.qa_preview_access(user_id) on delete cascade,
  feedback_id uuid references public.feedback_entries(id) on delete set null,
  game text not null default '' check (char_length(game)<=80),
  title text not null check (char_length(title) between 1 and 200),
  status text not null default 'needs_testing' check (status in ('needs_testing','reproduced','cannot_reproduce','needs_info','verify_fix','passed','failed')),
  priority text not null default 'normal' check (priority in ('low','normal','high')),
  notes text not null default '' check (char_length(notes)<=4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id,feedback_id)
);
alter table public.qa_preview_tasks enable row level security;
revoke all on public.qa_preview_tasks from public, anon, authenticated;
grant select,insert,update,delete on public.qa_preview_tasks to authenticated;
create policy qa_preview_owner_tasks on public.qa_preview_tasks for all to authenticated
using ((select auth.uid())=owner_id and exists (select 1 from public.qa_preview_access a where a.user_id=owner_id))
with check ((select auth.uid())=owner_id and exists (select 1 from public.qa_preview_access a where a.user_id=owner_id));
commit;
