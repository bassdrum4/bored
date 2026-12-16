-- Story Shelf co-authors.
--
-- Run this AFTER sql/story_shelf_inbox.sql. Running it twice is safe.
--
--   • A work's author invites another player by handle. The invite lands in their
--     Inbox, where they accept or decline it.
--   • An accepted co-author can edit the work and its chapters (post, reorder,
--     delete a chapter), is shown as an author on the blurb, and gets the work on
--     their author page. Only the original author can delete the work, invite, or
--     remove a co-author. A co-author can leave.
--   • The functions that check "is this your work?" are replaced below with the
--     same text and one change: the check asks story_shelf_can_edit instead of
--     comparing the author column. Each one says which file it came from.
--
-- Every function is security definer and checks the caller. Tables stay behind
-- RLS with no grants.

create table if not exists public.story_shelf_coauthors (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  account uuid not null references auth.users(id) on delete cascade,
  status text not null default 'invited',
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  answered_at timestamptz,
  primary key (work, account),
  constraint story_shelf_coauthors_status check (status in ('invited', 'accepted'))
);
create index if not exists story_shelf_coauthors_account on public.story_shelf_coauthors(account) where status = 'accepted';
alter table public.story_shelf_coauthors enable row level security;
revoke all on public.story_shelf_coauthors from public, anon, authenticated;

/* ── helpers (not callable from a browser) ───────────────────────────────── */
-- The owner, or an accepted co-author.
create or replace function public.story_shelf_can_edit(p_work uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_user is not null and (
    exists(select 1 from public.story_shelf_stories s where s.id = p_work and s.author = p_user)
    or exists(select 1 from public.story_shelf_coauthors c where c.work = p_work and c.account = p_user and c.status = 'accepted'));
$$;
-- For author pages: did this player write the work (as owner or co-author)?
create or replace function public.story_shelf_wrote(p_work uuid, p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.story_shelf_can_edit(p_work, p_user);
$$;
create or replace function public.story_shelf_coauthor_handles(p_work uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(public.story_shelf_handle(c.account) order by c.answered_at, c.created_at), '[]'::jsonb)
  from public.story_shelf_coauthors c where c.work = p_work and c.status = 'accepted';
$$;
-- For the owner's editor: everyone invited or accepted.
create or replace function public.story_shelf_coauthor_invites(p_work uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('handle', public.story_shelf_handle(c.account), 'status', c.status) order by c.created_at), '[]'::jsonb)
  from public.story_shelf_coauthors c where c.work = p_work;
$$;

/* ── invite, answer, remove ──────────────────────────────────────────────── */
create or replace function public.story_shelf_coauthor_invite(p_work uuid, p_handle text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories; who uuid := public.story_shelf_author_of(p_handle);
begin
  select * into s from public.story_shelf_stories where id = p_work;
  if u is null or not found or s.author <> u then raise exception 'Only the work''s author can invite co-authors.' using errcode = '42501'; end if;
  perform public.story_shelf_check_mute(u);
  if who = u then raise exception 'You already wrote it.' using errcode = '22023'; end if;
  if exists(select 1 from public.story_shelf_coauthors c where c.work = p_work and c.account = who) then
    return jsonb_build_object('ok', true, 'already', true, 'handle', public.story_shelf_handle(who));
  end if;
  if (select count(*) from public.story_shelf_coauthors c where c.work = p_work) >= 10 then
    raise exception 'A work can have 10 co-authors at most.' using errcode = '53400';
  end if;
  insert into public.story_shelf_coauthors(work, account, invited_by) values (p_work, who, u);
  perform public.story_shelf_notify(who, 'invite', p_work, null, null, u, s.title, '');
  return jsonb_build_object('ok', true, 'handle', public.story_shelf_handle(who));
end $$;

create or replace function public.story_shelf_coauthor_answer(p_work uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories;
begin
  if u is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into s from public.story_shelf_stories where id = p_work;
  if not exists(select 1 from public.story_shelf_coauthors c where c.work = p_work and c.account = u and c.status = 'invited') then
    raise exception 'That invite is not open any more.' using errcode = '22023';
  end if;
  if p_accept then
    update public.story_shelf_coauthors set status = 'accepted', answered_at = now() where work = p_work and account = u;
  else
    delete from public.story_shelf_coauthors where work = p_work and account = u;
  end if;
  update public.story_shelf_inbox set read_at = coalesce(read_at, now()) where account = u and kind = 'invite' and work = p_work;
  perform public.story_shelf_notify(s.author, 'invite', p_work, null, null, u, s.title, case when p_accept then 'accepted' else 'declined' end);
  return jsonb_build_object('ok', true, 'accepted', p_accept);
end $$;

-- The owner removes anyone; a co-author can remove themselves (leave).
create or replace function public.story_shelf_coauthor_remove(p_work uuid, p_handle text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories; who uuid := public.story_shelf_author_of(p_handle);
begin
  select * into s from public.story_shelf_stories where id = p_work;
  if u is null or not found or (s.author <> u and who <> u) then
    raise exception 'Only the work''s author can remove co-authors.' using errcode = '42501';
  end if;
  delete from public.story_shelf_coauthors where work = p_work and account = who;
  if not found then raise exception 'They are not a co-author.' using errcode = '22023'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- From sql/story_shelf_mods_full.sql, with co-authors allowed.
create or replace function public.story_shelf_blurb(p_id uuid, p_viewer uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object(
   'id', s.id, 'title', s.title, 'summary', s.summary,
   'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
   'rating', s.rating, 'warnings', to_jsonb(s.warnings), 'categories', to_jsonb(s.categories),
   'language', s.language, 'complete', s.complete, 'expected', s.expected_chapters,
   'chapters', s.chapter_count, 'words', s.words, 'kudos', s.kudos, 'bookmarks', s.bookmarks,
   'hits', s.hits, 'comments', s.comments, 'published', s.published,
   'posted', extract(epoch from coalesce(s.posted_at, s.created_at)) * 1000,
   'updated', extract(epoch from s.updated_at) * 1000,
   'mine', coalesce(public.story_shelf_can_edit(s.id, p_viewer), false), 'owner', coalesce(s.author = p_viewer, false),
   'coauthors', public.story_shelf_coauthor_handles(s.id),
   'hidden', s.hidden_at is not null, 'comments_locked', s.comments_locked,
   'tags', coalesce((
     select jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type, 'name', t.name, 'uses', t.uses) order by wt.ord, t.id)
     from public.story_shelf_work_tags wt join public.story_shelf_tags t on t.id = wt.tag
     where wt.work = s.id), '[]'::jsonb),
   'series', (select jsonb_build_object('id', se.id, 'title', se.title, 'position', s.series_position)
     from public.story_shelf_series se where se.id = s.series),
   'progress', (select jsonb_build_object('chapter', pr.chapter, 'pct', pr.pct,
       'at', extract(epoch from pr.updated_at) * 1000)
     from public.story_shelf_progress pr where pr.account = p_viewer and pr.work = s.id),
   'bookmark', (select jsonb_build_object('note', b.note, 'tags', to_jsonb(b.tags))
     from public.story_shelf_bookmarks b where b.account = p_viewer and b.work = s.id))
 from public.story_shelf_stories s
 left join public.profiles p on p.id = s.author
 where s.id = p_id;
$$;

-- From sql/story_shelf_mods_full.sql, with co-authors allowed.
create or replace function public.story_shelf_works(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := (select auth.uid());
  tab text := coalesce(p->>'tab', 'all');
  q text := left(btrim(coalesce(p->>'q', '')), 200);
  tsq tsquery;
  ids uuid[]; inc bigint[]; exc bigint[]; ratings text[]; warns text[]; nots text[]; cats text[];
  lang text := nullif(btrim(coalesce(p->>'language', '')), '');
  wmin integer := nullif(p->>'words_min', '')::integer;
  wmax integer := nullif(p->>'words_max', '')::integer;
  page integer := greatest(1, least(coalesce(nullif(p->>'page', '')::integer, 1), 1000));
  per integer := 20;
  conds text[] := array['(s.published or public.story_shelf_can_edit(s.id, $1))', '(s.hidden_at is null or public.story_shelf_can_edit(s.id, $1) or public.story_shelf_is_mod($1))'];
  order_sql text;
  rows jsonb; total bigint;
begin
  select array(select x::uuid from jsonb_array_elements_text(case when jsonb_typeof(p->'ids') = 'array' then p->'ids' else '[]' end) x limit 200) into ids;
  select array(select distinct x::bigint from jsonb_array_elements_text(case when jsonb_typeof(p->'include') = 'array' then p->'include' else '[]' end) x limit 20) into inc;
  select array(select distinct x::bigint from jsonb_array_elements_text(case when jsonb_typeof(p->'exclude') = 'array' then p->'exclude' else '[]' end) x limit 20) into exc;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'ratings') = 'array' then p->'ratings' else '[]' end) x limit 10) into ratings;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings') = 'array' then p->'warnings' else '[]' end) x limit 10) into warns;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings_not') = 'array' then p->'warnings_not' else '[]' end) x limit 10) into nots;
  select array(select x from jsonb_array_elements_text(case when jsonb_typeof(p->'categories') = 'array' then p->'categories' else '[]' end) x limit 10) into cats;
  select to_tsquery('simple', string_agg(w || ':*', ' & ')) into tsq
    from (select w from regexp_split_to_table(lower(q), '[^[:alnum:]]+') w where w <> '' limit 8) x;

  if tab = 'mine' then conds := conds || text 'public.story_shelf_can_edit(s.id, $1)';
  elsif tab = 'drafts' then conds := conds || array['public.story_shelf_can_edit(s.id, $1)', 'not s.published'];
  elsif tab = 'bookmarks' then conds := conds || text 'exists(select 1 from public.story_shelf_bookmarks b where b.account = $1 and b.work = s.id)';
  elsif tab = 'subscriptions' then conds := conds || text 'exists(select 1 from public.story_shelf_subscriptions b where b.account = $1 and b.work = s.id)';
  elsif tab = 'history' then conds := conds || text 's.id = any($2)';
  else conds := conds || text 's.published';
  end if;
  if tab in ('mine', 'drafts', 'bookmarks', 'subscriptions') and u is null then
    return jsonb_build_object('total', 0, 'page', page, 'per', per, 'works', '[]'::jsonb);
  end if;
  if tsq is not null then conds := conds || text 's.search @@ $3'; end if;
  if cardinality(inc) > 0 then conds := conds || text 's.id in (select wt.work from public.story_shelf_work_tags wt where wt.tag = any($4) group by wt.work having count(*) = cardinality($4))'; end if;
  if cardinality(exc) > 0 then conds := conds || text 'not exists(select 1 from public.story_shelf_work_tags wt where wt.work = s.id and wt.tag = any($5))'; end if;
  if cardinality(ratings) > 0 then conds := conds || text 's.rating = any($6)'; end if;
  if cardinality(warns) > 0 then conds := conds || text 's.warnings && $7'; end if;
  if cardinality(nots) > 0 then conds := conds || text 'not (s.warnings && $14)'; end if;
  if cardinality(cats) > 0 then conds := conds || text 's.categories && $8'; end if;
  if lang is not null then conds := conds || text 'lower(s.language) = lower($9)'; end if;
  if wmin is not null then conds := conds || text 's.words >= $10'; end if;
  if wmax is not null then conds := conds || text 's.words <= $11'; end if;
  if coalesce((p->>'complete')::boolean, false) then conds := conds || text 's.complete'; end if;

  order_sql := case p->>'sort'
    when 'posted' then 'coalesce(s.posted_at, s.created_at) desc, s.id'
    when 'kudos' then 's.kudos desc, s.updated_at desc, s.id'
    when 'hits' then 's.hits desc, s.updated_at desc, s.id'
    when 'words' then 's.words desc, s.updated_at desc, s.id'
    when 'bookmarks' then 's.bookmarks desc, s.updated_at desc, s.id'
    else 's.updated_at desc, s.id' end;

  execute format($q$
    select coalesce(jsonb_agg(public.story_shelf_blurb(x.id, $1) order by x.rn), '[]'::jsonb), max(x.total)
    from (
      select s.id, count(*) over () total, row_number() over (order by %1$s) rn
      from public.story_shelf_stories s
      where %2$s
      order by %1$s
      limit $12 offset $13
    ) x $q$, order_sql, array_to_string(conds, ' and '))
    into rows, total
    using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax, per, (page - 1) * per, nots;

  -- A page past the end still says how many works matched.
  if total is null and page > 1 then
    execute format('select count(*) from public.story_shelf_stories s where %s', array_to_string(conds, ' and '))
      into total using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax, per, 0, nots;
  end if;
  return jsonb_build_object('total', coalesce(total, 0), 'page', page, 'per', per, 'works', rows);
end $$;

-- From sql/story_shelf_mods_full.sql, with co-authors allowed.
create or replace function public.story_shelf_work(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories; mine boolean; moderator boolean := public.story_shelf_is_mod((select auth.uid()));
begin
  select * into s from public.story_shelf_stories where id = p_id;
  if not found then return null; end if;
  mine := coalesce(public.story_shelf_can_edit(s.id, u), false);
  if not s.published and not mine then return null; end if;
  if s.hidden_at is not null and not mine and not moderator then return null; end if;
  return public.story_shelf_blurb(p_id, u) || jsonb_build_object(
    'notes_start', s.notes_start, 'notes_end', s.notes_end,
    'series_position', s.series_position,
    'moderator', moderator,
    'invited', case when s.author = u then public.story_shelf_coauthor_invites(s.id) else '[]'::jsonb end, 'rating_forced', s.rating_forced, 'warnings_forced', s.warnings_forced,
    'hidden_reason', case when s.hidden_at is not null and (mine or moderator) then s.hidden_reason end,
    'toc', coalesce((
      select jsonb_agg(jsonb_build_object('id', pt.id, 'position', pt.position, 'title', pt.title,
        'words', pt.words, 'published', pt.published, 'hidden', pt.hidden_at is not null,
        'posted', extract(epoch from pt.created_at) * 1000) order by pt.position)
      from public.story_shelf_parts pt where pt.story = s.id and (pt.published or mine) and (pt.hidden_at is null or mine or moderator)), '[]'::jsonb),
    'kudos_by', coalesce((
      select jsonb_agg(h order by at desc) from (
        select coalesce(nullif(trim(pp.handle), ''), 'Bored player') h, k.created_at at
        from public.story_shelf_kudos k left join public.profiles pp on pp.id = k.account
        where k.work = s.id order by k.created_at desc limit 60) kk), '[]'::jsonb),
    'kudosed', u is not null and exists(select 1 from public.story_shelf_kudos k where k.work = s.id and k.account = u),
    'subscribed', u is not null and exists(select 1 from public.story_shelf_subscriptions b where b.work = s.id and b.account = u),
    'series_works', case when s.series is null then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'title', o.title, 'position', o.series_position)
        order by o.series_position nulls last, o.created_at)
      from public.story_shelf_stories o where o.series = s.series and (o.published or public.story_shelf_can_edit(o.id, u)) and (o.hidden_at is null or public.story_shelf_can_edit(o.id, u) or moderator)), '[]'::jsonb) end
  );
end $$;

-- From sql/story_shelf_mods_full.sql, with co-authors allowed.
create or replace function public.story_shelf_chapter(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', pt.id, 'work', pt.story, 'position', pt.position, 'title', pt.title,
   'summary', pt.summary, 'notes_start', pt.notes_start, 'notes_end', pt.notes_end,
   'words', pt.words, 'published', pt.published, 'hidden', pt.hidden_at is not null,
   'hidden_reason', case when pt.hidden_at is not null then pt.hidden_reason end,
   'body', pt.body || coalesce((select string_agg(c.body, '' order by c.seq)
     from public.story_shelf_chunks c where c.chapter = pt.id), ''))
 from public.story_shelf_parts pt
 join public.story_shelf_stories s on s.id = pt.story
 where pt.id = p_id
   and ((pt.published and s.published) or public.story_shelf_can_edit(s.id, (select auth.uid())))
   and ((pt.hidden_at is null and s.hidden_at is null) or public.story_shelf_can_edit(s.id, (select auth.uid()))
     or public.story_shelf_is_mod((select auth.uid())));
$$;

-- From supabase/migrations/20261215030000_story_shelf_school.sql, with co-authors allowed.
create or replace function public.story_shelf_work_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.story_shelf_account();
  w_id uuid := nullif(p->>'id', '')::uuid;
  v_title text := btrim(coalesce(p->>'title', ''));
  v_summary text := btrim(coalesce(p->>'summary', ''));
  v_rating text := coalesce(nullif(p->>'rating', ''), 'General');
  v_warnings text[]; v_categories text[];
  v_language text := coalesce(nullif(btrim(coalesce(p->>'language', '')), ''), 'English');
  v_complete boolean := coalesce((p->>'complete')::boolean, false);
  v_expected integer := nullif(p->>'expected', '')::integer;
  v_series_title text := nullif(btrim(coalesce(p->>'series', '')), '');
  v_series_position integer := nullif(p->>'series_position', '')::integer;
  v_series uuid;
  old_tags bigint[]; new_tags bigint[] := '{}';
  t record; tag_id bigint; n integer := 0; total integer; today integer; v_owner uuid;
begin
  if char_length(v_title) not between 1 and 200 then raise exception 'Give the work a title (200 characters at most).' using errcode = '22023'; end if;
  if char_length(v_summary) > 1250 then raise exception 'That summary is over 1,250 characters.' using errcode = '22023'; end if;
  select array(select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings') = 'array' then p->'warnings' else '[]' end) x) into v_warnings;
  select array(select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p->'categories') = 'array' then p->'categories' else '[]' end) x) into v_categories;
  if v_expected is not null and v_expected < 1 then v_expected := null; end if;
  -- A co-author edits the owner's work: its series stays the owner's.
  if w_id is not null then
    select s.author into v_owner from public.story_shelf_stories s where s.id = w_id and public.story_shelf_can_edit(s.id, u);
    if v_owner is null then raise exception 'That work is not yours.' using errcode = '42501'; end if;
  end if;

  if v_series_title is not null then
    insert into public.story_shelf_series(author, title) values (coalesce(v_owner, u), left(v_series_title, 200))
      on conflict (author, lower(title)) do nothing;
    select id into v_series from public.story_shelf_series where author = coalesce(v_owner, u) and lower(title) = lower(left(v_series_title, 200));
    if v_series_position is null then
      select coalesce(max(series_position), 0) + 1 into v_series_position
        from public.story_shelf_stories where series = v_series and id is distinct from w_id;
    end if;
  else
    v_series_position := null;
  end if;

  if w_id is null then
    select count(*) into total from public.story_shelf_stories where author = u;
    if total >= 200 then raise exception 'You have 200 works. That is the limit.' using errcode = '53400'; end if;
    select count(*) into today from public.story_shelf_stories where author = u and created_at > now() - interval '1 day';
    if today >= 10 then raise exception 'Ten new works a day is the limit. Try again tomorrow.' using errcode = '53400'; end if;
    insert into public.story_shelf_stories(author, title, summary, status, notes_start, notes_end, rating, warnings,
      categories, language, complete, expected_chapters, series, series_position, published)
    values (u, v_title, v_summary, case when v_complete then 'finished' else 'ongoing' end,
      btrim(coalesce(p->>'notes_start', '')), btrim(coalesce(p->>'notes_end', '')), v_rating, v_warnings,
      v_categories, left(v_language, 40), v_complete, v_expected, v_series, v_series_position, false)
    returning id into w_id;
  else
    update public.story_shelf_stories set
      title = v_title, summary = v_summary, status = case when v_complete then 'finished' else 'ongoing' end,
      notes_start = btrim(coalesce(p->>'notes_start', '')), notes_end = btrim(coalesce(p->>'notes_end', '')),
      rating = v_rating, warnings = v_warnings, categories = v_categories, language = left(v_language, 40),
      complete = v_complete, expected_chapters = v_expected, series = v_series, series_position = v_series_position
    where id = w_id;
    if not found then raise exception 'That work is not yours.' using errcode = '42501'; end if;
  end if;

  -- Tags, in the order the author typed them.
  if jsonb_typeof(p->'tags') = 'object' then
    select array(select tag from public.story_shelf_work_tags where work = w_id) into old_tags;
    delete from public.story_shelf_work_tags where work = w_id;
    for t in
      select ty.type, btrim(regexp_replace(x.name, '\s+', ' ', 'g')) as name, ty.o * 1000 + x.o as ord
      from (values ('fandom', 1), ('relationship', 2), ('character', 3), ('freeform', 4)) ty(type, o)
      cross join lateral jsonb_array_elements_text(
        case when jsonb_typeof(p->'tags'->ty.type) = 'array' then p->'tags'->ty.type else '[]' end
      ) with ordinality x(name, o)
    loop
      continue when char_length(t.name) = 0;
      n := n + 1;
      if n > 75 then raise exception 'That is more than 75 tags.' using errcode = '22023'; end if;
      if char_length(t.name) > 100 then raise exception 'A tag can be 100 characters at most.' using errcode = '22023'; end if;
      insert into public.story_shelf_tags(type, name, key) values (t.type, t.name, public.story_shelf_tag_key(t.name))
        on conflict (type, key) do update set key = excluded.key
        returning id into tag_id;
      insert into public.story_shelf_work_tags(work, tag, ord) values (w_id, tag_id, least(t.ord, 32000))
        on conflict do nothing;
      new_tags := new_tags || tag_id;
    end loop;
    perform public.story_shelf_recount_tags(old_tags || new_tags);
  end if;

  perform public.story_shelf_reindex(w_id);
  if coalesce((p->>'publish')::boolean, false) then
    perform public.story_shelf_work_post(w_id);
  end if;
  return jsonb_build_object('ok', true, 'id', w_id,
    'published', (select published from public.story_shelf_stories where id = w_id));
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_work_post(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); s public.story_shelf_stories;
begin
  select * into s from public.story_shelf_stories where id = p_id and public.story_shelf_can_edit(id, u);
  if not found then raise exception 'That work is not yours.' using errcode = '42501'; end if;
  if s.published then return jsonb_build_object('ok', true, 'id', p_id, 'already', true); end if;
  if not exists(select 1 from public.story_shelf_work_tags wt join public.story_shelf_tags t on t.id = wt.tag
      where wt.work = p_id and t.type = 'fandom') then
    raise exception 'Add a fandom first. Use "Original Work" if it is your own world.' using errcode = '22023';
  end if;
  if not exists(select 1 from public.story_shelf_parts where story = p_id and published and words > 0) then
    raise exception 'Write a chapter first.' using errcode = '22023';
  end if;
  update public.story_shelf_stories set published = true, posted_at = coalesce(posted_at, now()), updated_at = now()
    where id = p_id;
  perform public.story_shelf_recount_tags(array(select tag from public.story_shelf_work_tags where work = p_id));
  return jsonb_build_object('ok', true, 'id', p_id);
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_chapter_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.story_shelf_account();
  w_id uuid := nullif(p->>'work', '')::uuid;
  c_id uuid := nullif(p->>'id', '')::uuid;
  v_title text := btrim(coalesce(p->>'title', ''));
  v_publish boolean := coalesce((p->>'publish')::boolean, true);
  v_upload uuid := nullif(p->>'upload', '')::uuid;
  v_chunks integer := coalesce(nullif(p->>'chunks', '')::integer, 0);
  w public.story_shelf_stories;
  pieces text[]; full_text text; v_chars integer; v_words integer;
  was_published boolean; v_position integer; work_chars bigint; n integer;
begin
  select * into w from public.story_shelf_stories where id = w_id and public.story_shelf_can_edit(id, u) for update;
  if not found then raise exception 'That work is not yours.' using errcode = '42501'; end if;
  if char_length(v_title) > 200 then raise exception 'A chapter title can be 200 characters at most.' using errcode = '22023'; end if;

  if v_upload is not null then
    if v_chunks not between 1 and 200 then raise exception 'That upload is not valid.' using errcode = '22023'; end if;
    select array_agg(body order by seq) into pieces from public.story_shelf_uploads
      where upload = v_upload and author = u and seq < v_chunks;
    if coalesce(cardinality(pieces), 0) <> v_chunks then
      raise exception 'Part of the chapter did not arrive. Try posting again.' using errcode = '22023';
    end if;
  else
    pieces := array[coalesce(p->>'body', '')];
  end if;
  full_text := array_to_string(pieces, '');
  v_chars := char_length(full_text);
  if v_chars = 0 or full_text !~ '\S' then raise exception 'Write something first.' using errcode = '22023'; end if;
  if v_chars > 5000000 then raise exception 'One chapter can be about 900,000 words at most.' using errcode = '53400'; end if;
  if cardinality(pieces) > 1 and exists(select 1 from unnest(pieces) x where char_length(x) not between 1 and 250000) then
    raise exception 'That upload is not valid.' using errcode = '22023';
  end if;
  if cardinality(pieces) = 1 and v_chars > 250000 then
    raise exception 'That chapter is too long to send in one go.' using errcode = '22023';
  end if;
  select coalesce(sum(chars), 0) into work_chars from public.story_shelf_parts where story = w_id and id is distinct from c_id;
  if work_chars + v_chars > 12000000 then
    raise exception 'That work is at its size limit. Start a second work for the rest.' using errcode = '53400';
  end if;
  v_words := regexp_count(full_text, '\S+');

  if c_id is null then
    select count(*) into n from public.story_shelf_parts where story = w_id;
    if n >= 500 then raise exception 'That work already has 500 chapters.' using errcode = '53400'; end if;
    select coalesce(max(position), 0) + 1 into v_position from public.story_shelf_parts where story = w_id;
    insert into public.story_shelf_parts(story, position, title, body, words, chars, summary, notes_start, notes_end, published)
      values (w_id, v_position, v_title, pieces[1], v_words, v_chars, btrim(coalesce(p->>'summary', '')),
        btrim(coalesce(p->>'notes_start', '')), btrim(coalesce(p->>'notes_end', '')), v_publish)
      returning id into c_id;
    was_published := false;
  else
    select published, position into was_published, v_position from public.story_shelf_parts where id = c_id and story = w_id;
    if not found then raise exception 'That chapter is not yours.' using errcode = '42501'; end if;
    update public.story_shelf_parts set title = v_title, body = pieces[1], words = v_words, chars = v_chars,
      summary = btrim(coalesce(p->>'summary', '')), notes_start = btrim(coalesce(p->>'notes_start', '')),
      notes_end = btrim(coalesce(p->>'notes_end', '')), published = v_publish, updated_at = now()
      where id = c_id;
  end if;

  delete from public.story_shelf_chunks where chapter = c_id;
  if cardinality(pieces) > 1 then
    insert into public.story_shelf_chunks(chapter, seq, body)
      select c_id, i - 1, pieces[i] from generate_subscripts(pieces, 1) i where i > 1;
  end if;
  if v_upload is not null then delete from public.story_shelf_uploads where upload = v_upload and author = u; end if;

  perform public.story_shelf_recount(w_id);
  perform public.story_shelf_recount_comments(w_id);
  -- A newly posted chapter on a posted work is what moves "updated".
  if v_publish and not was_published and w.published then
    update public.story_shelf_stories set updated_at = now() where id = w_id;
  end if;
  return jsonb_build_object('ok', true, 'id', c_id, 'position', v_position, 'words', v_words);
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_chapter_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); w_id uuid; w_published boolean; remaining integer;
begin
  select s.id, s.published into w_id, w_published from public.story_shelf_parts pt
    join public.story_shelf_stories s on s.id = pt.story where pt.id = p_id and public.story_shelf_can_edit(s.id, u);
  if w_id is null then raise exception 'That chapter is not yours.' using errcode = '42501'; end if;
  select count(*) into remaining from public.story_shelf_parts where story = w_id and published and id <> p_id;
  if w_published and remaining = 0 then
    raise exception 'A posted work needs at least one chapter. Delete the work instead.' using errcode = '22023';
  end if;
  delete from public.story_shelf_parts where id = p_id;
  set constraints public.story_shelf_parts_story_position_key deferred;
  update public.story_shelf_parts pt set position = o.n
    from (select id, row_number() over (order by position) n from public.story_shelf_parts where story = w_id) o
    where pt.id = o.id and pt.position <> o.n;
  set constraints public.story_shelf_parts_story_position_key immediate;
  perform public.story_shelf_recount(w_id);
  perform public.story_shelf_recount_comments(w_id);
  return jsonb_build_object('ok', true);
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_chapters_order(p_work uuid, p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if not exists(select 1 from public.story_shelf_stories where id = p_work and public.story_shelf_can_edit(id, u)) then
    raise exception 'That work is not yours.' using errcode = '42501';
  end if;
  if cardinality(p_ids) <> (select count(*) from public.story_shelf_parts where story = p_work)
    or (select count(distinct x) from unnest(p_ids) x) <> cardinality(p_ids)
    or exists(select 1 from unnest(p_ids) x where not exists(
      select 1 from public.story_shelf_parts where id = x and story = p_work)) then
    raise exception 'The chapter list changed. Reload and try again.' using errcode = '22023';
  end if;
  set constraints public.story_shelf_parts_story_position_key deferred;
  update public.story_shelf_parts set position = array_position(p_ids, id) where story = p_work;
  set constraints public.story_shelf_parts_story_position_key immediate;
  return jsonb_build_object('ok', true);
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_progress_save(p_work uuid, p_chapter uuid, p_pct real) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if not exists(select 1 from public.story_shelf_parts pt join public.story_shelf_stories s on s.id = pt.story
      where pt.id = p_chapter and s.id = p_work and ((pt.published and s.published) or public.story_shelf_can_edit(s.id, u))) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.story_shelf_progress(account, work, chapter, pct)
    values (u, p_work, p_chapter, least(1, greatest(0, coalesce(p_pct, 0))))
    on conflict (account, work) do update set chapter = excluded.chapter, pct = excluded.pct, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

-- From supabase/migrations/20261215002000_story_shelf_works.sql, with co-authors allowed.
create or replace function public.story_shelf_bookmark(p_work uuid, p_note text default '', p_tags text[] default '{}', p_remove boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); changed integer; clean text[]; added boolean;
begin
  if p_remove then
    delete from public.story_shelf_bookmarks where account = u and work = p_work;
    get diagnostics changed = row_count;
    if changed > 0 then update public.story_shelf_stories set bookmarks = greatest(0, bookmarks - 1) where id = p_work; end if;
    return jsonb_build_object('ok', true, 'removed', changed > 0);
  end if;
  if not exists(select 1 from public.story_shelf_stories where id = p_work and (published or public.story_shelf_can_edit(id, u))) then
    raise exception 'That work is not here.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_note, '')) > 2000 then raise exception 'That note is over 2,000 characters.' using errcode = '22023'; end if;
  select array(select distinct left(btrim(regexp_replace(x, '\s+', ' ', 'g')), 50) from unnest(coalesce(p_tags, '{}')) x
    where btrim(x) <> '' limit 20) into clean;
  insert into public.story_shelf_bookmarks(work, account, note, tags) values (p_work, u, btrim(coalesce(p_note, '')), clean)
    on conflict (account, work) do update set note = excluded.note, tags = excluded.tags, updated_at = now()
    returning (xmax = 0) into added;
  if added then
    update public.story_shelf_stories set bookmarks = bookmarks + 1 where id = p_work;
  end if;
  return jsonb_build_object('ok', true, 'added', added);
end $$;

-- From sql/story_shelf_bans.sql, with co-authors allowed.
create or replace function public.story_shelf_guard_story() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then return new; end if;
  if tg_op = 'INSERT' then
    perform public.story_shelf_check_mute(u);
    perform public.story_shelf_check_rate(u, 'work');
    return new;
  end if;
  if not public.story_shelf_is_mod(u) then
    new.hidden_at := old.hidden_at; new.hidden_by := old.hidden_by; new.hidden_reason := old.hidden_reason;
    new.comments_locked := old.comments_locked;
    new.rating_forced := old.rating_forced; new.warnings_forced := old.warnings_forced;
    if old.rating_forced then new.rating := old.rating; end if;
    if old.warnings_forced then new.warnings := old.warnings; end if;
  end if;
  if public.story_shelf_can_edit(new.id, u) and (new.title, new.summary, new.notes_start, new.notes_end, new.published, new.rating, new.warnings, new.categories, new.language)
      is distinct from (old.title, old.summary, old.notes_start, old.notes_end, old.published, old.rating, old.warnings, old.categories, old.language) then
    perform public.story_shelf_check_mute(u);
  end if;
  return new;
end $$;

-- From sql/story_shelf_bans.sql, with co-authors allowed.
create or replace function public.story_shelf_guard_part() returns trigger
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then return new; end if;
  if tg_op = 'UPDATE' and not public.story_shelf_is_mod(u) then
    new.hidden_at := old.hidden_at; new.hidden_by := old.hidden_by; new.hidden_reason := old.hidden_reason;
  end if;
  if tg_op = 'INSERT' or (new.body, new.title, new.summary, new.notes_start, new.notes_end, new.published)
      is distinct from (old.body, old.title, old.summary, old.notes_start, old.notes_end, old.published) then
    if exists(select 1 from public.story_shelf_stories s where s.id = new.story and public.story_shelf_can_edit(s.id, u)) then
      perform public.story_shelf_check_mute(u);
      if tg_op = 'INSERT' then perform public.story_shelf_check_rate(u, 'chapter'); end if;
    end if;
  end if;
  return new;
end $$;

-- From sql/story_shelf_authors.sql, with co-authors allowed.
create or replace function public.story_shelf_author(p_handle text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); a uuid := public.story_shelf_author_of(p_handle);
begin
  return jsonb_build_object(
    'handle', public.story_shelf_handle(a),
    'bio', coalesce((select b.bio from public.story_shelf_bios b where b.account = a), ''),
    'mine', a = u,
    'following', u is not null and exists(select 1 from public.story_shelf_follows f where f.follower = u and f.author = a),
    'followers', (select count(*) from public.story_shelf_follows f where f.author = a),
    -- Totals count what everyone can see: published, not hidden.
    'totals', (select jsonb_build_object('works', count(*), 'words', coalesce(sum(s.words), 0), 'kudos', coalesce(sum(s.kudos), 0),
        'chapters', coalesce(sum(s.chapter_count), 0))
      from public.story_shelf_stories s where public.story_shelf_wrote(s.id, a) and s.published and s.hidden_at is null),
    'works', coalesce((select jsonb_agg(public.story_shelf_blurb(s.id, u) order by s.updated_at desc)
      from (select s.* from public.story_shelf_stories s where public.story_shelf_wrote(s.id, a) and public.story_shelf_listed(s, u) order by s.updated_at desc limit 200) s), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'parts', x.parts, 'first', x.first) order by x.title)
      from (select se.id, se.title, count(*) parts,
          (array_agg(s.id order by s.series_position nulls last, s.created_at))[1] first
        from public.story_shelf_series se join public.story_shelf_stories s on s.series = se.id
        where public.story_shelf_wrote(s.id, a) and public.story_shelf_listed(s, u) group by se.id, se.title) x), '[]'::jsonb)
  );
end $$;

-- From sql/story_shelf_inbox.sql, with co-authors allowed.
create or replace function public.story_shelf_inbox_list(p_before bigint default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null then raise exception 'Sign in to see your inbox.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'unread', (select count(*) from public.story_shelf_inbox i where i.account = u and i.read_at is null),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'work', i.work, 'chapter', i.chapter, 'comment', i.comment,
        'actor', case when i.actor is null then null else public.story_shelf_handle(i.actor) end,
        'title', i.title,
        'open', i.kind = 'invite' and exists(select 1 from public.story_shelf_coauthors ca where ca.work = i.work and ca.account = u and ca.status = 'invited'), 'detail', i.detail, 'at', round(extract(epoch from i.created_at) * 1000), 'read', i.read_at is not null) order by i.id desc)
      from (select * from public.story_shelf_inbox i where i.account = u and (p_before is null or i.id < p_before) order by i.id desc limit 50) i), '[]'::jsonb));
end $$;

-- Grants: the replaced functions keep the grants they had; only the new ones need theirs.
revoke all on function public.story_shelf_can_edit(uuid, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_wrote(uuid, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_coauthor_handles(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_coauthor_invites(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_blurb(uuid, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_guard_story() from public, anon, authenticated;
revoke all on function public.story_shelf_guard_part() from public, anon, authenticated;
revoke all on function public.story_shelf_coauthor_invite(uuid, text) from public, anon;
revoke all on function public.story_shelf_coauthor_answer(uuid, boolean) from public, anon;
revoke all on function public.story_shelf_coauthor_remove(uuid, text) from public, anon;
grant execute on function public.story_shelf_coauthor_invite(uuid, text) to authenticated;
grant execute on function public.story_shelf_coauthor_answer(uuid, boolean) to authenticated;
grant execute on function public.story_shelf_coauthor_remove(uuid, text) to authenticated;

notify pgrst, 'reload schema';
