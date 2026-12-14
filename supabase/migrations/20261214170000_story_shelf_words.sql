-- Word counts for the shelf.
--
-- The list used to count the words of every part of every story on each load.
-- With one 600-page work that is a scan of millions of characters just to draw a
-- card, and it grows with every book. A part now keeps its count, written once
-- when the part is saved, and the list adds integers instead of reading text.
begin;

alter table public.story_shelf_parts add column words integer not null default 0;
update public.story_shelf_parts set words = regexp_count(body, '\S+');

create or replace function public.story_shelf_list(p_limit integer default 200) returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object(
   'id', x.id, 'title', x.title, 'summary', x.summary, 'status', x.status,
   'handle', x.handle, 'at', extract(epoch from x.created_at) * 1000,
   'updated', extract(epoch from x.updated_at) * 1000,
   'words', x.words, 'parts', x.parts, 'notes', x.notes,
   'mine', x.author = (select auth.uid()))
   order by x.created_at desc), '[]'::jsonb)
 from (
   select s.id, s.author, s.title, s.summary, s.status, s.created_at, s.updated_at,
     coalesce(nullif(trim(p.handle), ''), 'Bored player') handle,
     coalesce(t.word_count, 0) words, coalesce(t.part_count, 0) parts,
     (select count(*) from public.story_shelf_notes n where n.story = s.id) notes
   from public.story_shelf_stories s
   left join public.profiles p on p.id = s.author
   left join lateral (
     select count(*) part_count, coalesce(sum(pt.words), 0) word_count
     from public.story_shelf_parts pt where pt.story = s.id
   ) t on true
   order by s.created_at desc
   limit greatest(1, least(coalesce(p_limit, 200), 500))
 ) x;
$$;

create or replace function public.story_shelf_get(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
   'story', jsonb_build_object(
     'id', s.id, 'title', s.title, 'summary', s.summary, 'status', s.status,
     'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
     'at', extract(epoch from s.created_at) * 1000,
     'updated', extract(epoch from s.updated_at) * 1000,
     'words', coalesce(t.word_count, 0),
     'mine', s.author = (select auth.uid())),
   'parts', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', pt.id, 'position', pt.position, 'title', pt.title, 'words', pt.words)
       order by pt.position)
     from public.story_shelf_parts pt where pt.story = s.id), '[]'::jsonb),
   'notes', coalesce((
     select jsonb_agg(jsonb_build_object(
       'id', n.id, 'handle', coalesce(nullif(trim(np.handle), ''), 'Bored player'),
       'body', n.body, 'at', extract(epoch from n.updated_at) * 1000,
       'mine', n.author = (select auth.uid())) order by n.updated_at desc)
     from public.story_shelf_notes n
     left join public.profiles np on np.id = n.author
     where n.story = s.id), '[]'::jsonb)
 )
 from public.story_shelf_stories s
 left join public.profiles p on p.id = s.author
 left join lateral (
   select coalesce(sum(pt.words), 0) word_count
   from public.story_shelf_parts pt where pt.story = s.id
 ) t on true
 where s.id = p_id;
$$;

create or replace function public.story_shelf_part(p_part uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', pt.id, 'title', pt.title, 'position', pt.position,
   'body', pt.body, 'words', pt.words)
 from public.story_shelf_parts pt where pt.id = p_part;
$$;

create or replace function public.story_shelf_part_post(p_story uuid, p_title text, p_body text, p_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); parts integer; total bigint; next_position integer; pt_id uuid; pt_position integer;
begin
  if u is null or not exists(select 1 from auth.users where id = u and not is_anonymous) then
    raise exception 'Sign in to your Bored account first.' using errcode = '42501';
  end if;
  if not exists(select 1 from public.story_shelf_stories where id = p_story and author = u) then
    raise exception 'That story is not yours.' using errcode = '42501';
  end if;
  if p_id is not null then
    update public.story_shelf_parts set title = btrim(p_title), body = p_body,
      words = regexp_count(p_body, '\S+'), updated_at = now()
    where id = p_id and story = p_story
    returning position into pt_position;
    if not found then raise exception 'That part is not yours.' using errcode = '42501'; end if;
    update public.story_shelf_stories set updated_at = now() where id = p_story;
    return jsonb_build_object('ok', true, 'id', p_id, 'position', pt_position);
  end if;
  select count(*), coalesce(sum(char_length(body)), 0) into parts, total
    from public.story_shelf_parts where story = p_story;
  if parts >= 200 then raise exception 'That story already has 200 parts.' using errcode = '53400'; end if;
  if total + char_length(p_body) > 2500000 then
    raise exception 'That story is at its size limit. Start a new one for the rest.' using errcode = '53400';
  end if;
  select coalesce(max(position), 0) + 1 into next_position
    from public.story_shelf_parts where story = p_story;
  insert into public.story_shelf_parts(story, position, title, body, words)
    values (p_story, next_position, btrim(p_title), p_body, regexp_count(p_body, '\S+'))
    returning id into pt_id;
  update public.story_shelf_stories set updated_at = now() where id = p_story;
  return jsonb_build_object('ok', true, 'id', pt_id, 'position', next_position);
end $$;

notify pgrst, 'reload schema';
commit;
