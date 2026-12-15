-- Story Shelf moderators: a moderator position just for the Story Shelf.
--
-- Moderators can read the shelf's reports and remove a reported work or
-- comment. Analytics administrators keep the same access they had before.
-- The roster is private: no client can read or change it, and the page only
-- learns whether the signed-in account is on it.

create table public.story_shelf_moderators (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.story_shelf_moderators enable row level security;
revoke all on public.story_shelf_moderators from public, anon, authenticated;

-- True for a Story Shelf moderator or an analytics administrator.
create or replace function public.story_shelf_moderator() returns boolean
language sql stable security definer set search_path = '' as $$
  select (select auth.uid()) is not null and (
    exists(select 1 from public.story_shelf_moderators m where m.user_id = (select auth.uid()))
    or exists(select 1 from public.analytics_admins a where a.user_id = (select auth.uid()))
  );
$$;
revoke all on function public.story_shelf_moderator() from public, anon;
grant execute on function public.story_shelf_moderator() to authenticated;

create or replace function public.story_shelf_reports_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.story_shelf_moderator() is not true then
    raise exception 'Moderators only.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'reason', r.reason, 'at', extract(epoch from r.created_at) * 1000,
      'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
      'story', r.story, 'note', r.note, 'comment', r.comment,
      'work', coalesce(r.story,
        (select c.work from public.story_shelf_comments c where c.id = r.comment),
        (select n.story from public.story_shelf_notes n where n.id = r.note)),
      'snapshot', r.snapshot) order by r.created_at desc)
    from public.story_shelf_reports r
    left join public.profiles p on p.id = r.reporter), '[]'::jsonb);
end $$;

create or replace function public.story_shelf_admin_remove(p_story uuid default null, p_note uuid default null, p_comment uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare tags bigint[]; w_id uuid;
begin
  if public.story_shelf_moderator() is not true then
    raise exception 'Moderators only.' using errcode = '42501';
  end if;
  if p_comment is not null then
    delete from public.story_shelf_comments where id = p_comment returning work into w_id;
    perform public.story_shelf_recount_comments(w_id);
  elsif p_note is not null then
    delete from public.story_shelf_notes where id = p_note;
    delete from public.story_shelf_comments where id = p_note returning work into w_id;
    perform public.story_shelf_recount_comments(w_id);
  elsif p_story is not null then
    select array(select tag from public.story_shelf_work_tags where work = p_story) into tags;
    delete from public.story_shelf_stories where id = p_story;
    perform public.story_shelf_recount_tags(tags);
  else raise exception 'Nothing to remove.' using errcode = '22023';
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.story_shelf_reports_list() from public, anon;
revoke all on function public.story_shelf_admin_remove(uuid, uuid, uuid) from public, anon;
grant execute on function public.story_shelf_reports_list() to authenticated;
grant execute on function public.story_shelf_admin_remove(uuid, uuid, uuid) to authenticated;

-- Give the moderator position to PenguinV360, Dnaiel and Allison.
insert into public.story_shelf_moderators(user_id)
select p.id from public.profiles p
where p.handle in ('PenguinV360', 'Dnaiel', 'Allison')
on conflict (user_id) do nothing;

notify pgrst, 'reload schema';
