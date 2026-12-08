alter table public.announcements
  drop constraint announcements_audience_check,
  drop constraint announcement_target_consistency,
  add constraint announcements_audience_check check (audience in ('everyone','registered','selected','guests')),
  add constraint announcement_target_consistency check (
    (audience = 'selected' and recipient_id is not null)
    or (audience in ('everyone','registered','guests') and recipient_id is null)
  ),
  add constraint announcement_guest_question_check check (audience <> 'guests' or kind <> 'question');

alter policy "guests read public announcements" on public.announcements
  using (active and published_at <= now() and (expires_at is null or expires_at > now())
    and audience in ('everyone','guests'));

-- Preserve the current poll implementation, including write-ins.
do $migration$
declare
  original text;
  updated text;
begin
  original := pg_get_functiondef('public.respond_to_announcement(uuid,text,text,uuid)'::regprocedure);
  updated := replace(original, $old$post.audience <> 'everyone'$old$, $new$post.audience not in ('everyone','guests')$new$);
  if original = updated then raise exception 'Unexpected response function definition'; end if;
  execute updated;

  original := pg_get_functiondef('public.announcement_results(uuid)'::regprocedure);
  updated := replace(original, $old$a.audience = 'everyone'$old$, $new$a.audience = 'everyone' or (a.audience = 'guests' and (select auth.uid()) is null)$new$);
  if original = updated then raise exception 'Unexpected results function definition'; end if;
  execute updated;
end
$migration$;
notify pgrst, 'reload schema';
