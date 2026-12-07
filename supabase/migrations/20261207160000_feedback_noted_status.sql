-- A star rating with no words is a survey answer, not a request. It still needs
-- somewhere to land that is not "under consideration", so the triage queue can
-- be read as real notes. "noted" means read, nothing to build.
begin;

alter table public.feedback_entries
  drop constraint if exists feedback_entries_status_check;
alter table public.feedback_entries
  add constraint feedback_entries_status_check
  check (status in ('under_consideration','planned','in_development','released','declined','noted'));

-- The roadmap copy of the status has to accept the same values, or saving a
-- note as noted while it carries a roadmap title would fail the insert.
alter table public.feedback_roadmap
  drop constraint if exists feedback_roadmap_status_check;
alter table public.feedback_roadmap
  add constraint feedback_roadmap_status_check
  check (status in ('under_consideration','planned','in_development','released','declined','noted'));

-- Only wordless ratings are moved: a rating that carries a comment is real
-- feedback and keeps its place in the queue.
update public.feedback_entries
   set status = 'noted'
 where kind = 'rating'
   and (body is null or btrim(body) = '')
   and status = 'under_consideration';

commit;
