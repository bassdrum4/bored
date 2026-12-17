alter table public.qa_preview_tasks drop constraint qa_preview_tasks_status_check;
alter table public.qa_preview_tasks add constraint qa_preview_tasks_status_check check (status in ('needs_testing','reproduced','cannot_reproduce','needs_info','verify_fix','passed','failed','reviewed'));
create policy qa_preview_admin_tasks on public.qa_preview_tasks for all to authenticated
using (exists (select 1 from public.analytics_admins a where a.user_id=(select auth.uid())) and exists (select 1 from public.qa_preview_access q where q.user_id=(select auth.uid())))
with check (exists (select 1 from public.analytics_admins a where a.user_id=(select auth.uid())) and exists (select 1 from public.qa_preview_access q where q.user_id=(select auth.uid())));
