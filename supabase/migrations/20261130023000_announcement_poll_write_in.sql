-- Keep normal votes and standalone questions compatible; write-ins carry both fields.
begin;
alter table public.announcement_responses drop constraint announcement_response_shape;
alter table public.announcement_responses add constraint announcement_response_shape check (
  (choice is not null and answer is null)
  or (choice is null and answer is not null)
  or (choice = 'Other (write-in)' and answer is not null)
);
create or replace function public.respond_to_announcement(
  p_announcement uuid,
  p_choice text default null,
  p_answer text default null,
  p_guest uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  me uuid := (select auth.uid());
  guest uuid := case when (select auth.uid()) is null then p_guest else null end;
  post public.announcements%rowtype;
  picked text := nullif(btrim(coalesce(p_choice, '')), '');
  written text := nullif(btrim(coalesce(p_answer, '')), '');
begin
  if me is null and guest is null then raise exception 'Sign in to answer.'; end if;

  select * into post from public.announcements where id = p_announcement;
  if post.id is null then raise exception 'That announcement is gone.'; end if;
  if not post.active or post.published_at > now()
     or (post.expires_at is not null and post.expires_at <= now()) then
    raise exception 'That announcement is no longer open.';
  end if;
  if guest is not null then
    -- A guest only sees public announcements, and only polls take votes from
    -- someone with no account to attribute a written answer to.
    if post.audience <> 'everyone' then
      raise exception 'Sign in to answer this announcement.';
    end if;
    if post.kind <> 'poll' then
      raise exception 'Sign in to answer questions.';
    end if;
  elsif not (post.audience in ('everyone', 'registered') or post.recipient_id = me) then
    raise exception 'That announcement is not for this account.';
  end if;

  if post.kind = 'poll' then
    if picked is null or not exists (
      select 1 from jsonb_array_elements_text(post.options) as option(value)
      where value = picked
    ) then
      raise exception 'Choose one of the listed answers.';
    end if;
    if picked = 'Other (write-in)' then
      if written is null then raise exception 'Write an answer first.'; end if;
      if char_length(written) > 1000 then raise exception 'Keep the answer under 1000 characters.'; end if;
    elsif written is not null then
      raise exception 'Only Other accepts a written answer.';
    end if;
    if guest is not null then
      insert into public.announcement_responses (announcement_id, guest_id, choice, answer)
      values (p_announcement, guest, picked, written)
      on conflict (announcement_id, guest_id) where guest_id is not null do update
        set choice = excluded.choice, answer = excluded.answer, updated_at = now();
    else
      insert into public.announcement_responses (announcement_id, user_id, choice, answer)
      values (p_announcement, me, picked, written)
      on conflict (announcement_id, user_id) do update
        set choice = excluded.choice, answer = excluded.answer, updated_at = now();
    end if;
    return jsonb_build_object('choice', picked, 'answer', written);
  end if;

  if post.kind = 'question' then
    if written is null then raise exception 'Write an answer first.'; end if;
    if char_length(written) > 1000 then
      raise exception 'Keep the answer under 1000 characters.';
    end if;
    insert into public.announcement_responses (announcement_id, user_id, answer)
    values (p_announcement, me, written)
    on conflict (announcement_id, user_id) do update
      set answer = excluded.answer, choice = null, updated_at = now();
    return jsonb_build_object('answer', written);
  end if;

  raise exception 'This announcement does not take answers.';
end
$function$;
revoke all on function public.respond_to_announcement(uuid, text, text, uuid) from public, anon;
grant execute on function public.respond_to_announcement(uuid, text, text, uuid) to anon, authenticated;


notify pgrst, 'reload schema';
commit;
