-- Keep administrator instructions and tester results separate.
begin;
alter table public.qa_preview_tasks add column if not exists instructions text not null default '';
alter table public.qa_preview_tasks add column if not exists tester_notes text not null default '' check (char_length(tester_notes)<=4000);
update public.qa_preview_tasks t set instructions=left(coalesce(f.body,''),4000)
from public.feedback_entries f where t.feedback_id=f.id and t.instructions='';
commit;
