-- Story Shelf on a school site.
--
-- Ratings are General and Teen only (Teen tops out at implied romance).
-- AO3's archive warnings become optional light content notes, kept in the
-- same "warnings" column. Categories are Gen, Romance, Multi and Other.
-- The works list also gets an exclude filter for content notes.
--
-- Existing works are mapped first so the new checks hold:
--   ratings: Teen And Up Audiences -> Teen; everything else -> General
--     (Mature and Explicit works are moved back to drafts for the author to fix)
--   warnings: Major Character Death -> Character death,
--     Graphic Depictions Of Violence -> Mild violence; the rest are dropped
--   categories: F/F, F/M, M/M -> Romance

alter table public.story_shelf_stories
  drop constraint story_shelf_stories_rating,
  drop constraint story_shelf_stories_warnings,
  drop constraint story_shelf_stories_categories;

update public.story_shelf_stories set published = false
  where rating in ('Mature', 'Explicit')
     or warnings && array['Rape/Non-Con', 'Underage']::text[];

update public.story_shelf_stories set
  rating = case when rating in ('Teen', 'Teen And Up Audiences') then 'Teen' else 'General' end,
  warnings = array(select distinct m from (
      select case w when 'Major Character Death' then 'Character death'
                    when 'Graphic Depictions Of Violence' then 'Mild violence'
                    else w end m
      from unnest(warnings) w) x
    where m in ('Mild violence', 'Character death', 'Sad themes')),
  categories = array(select distinct m from (
      select case when c in ('F/F', 'F/M', 'M/M') then 'Romance' else c end m
      from unnest(categories) c) x
    where m in ('Gen', 'Romance', 'Multi', 'Other'));

alter table public.story_shelf_stories
  alter column rating set default 'General',
  add constraint story_shelf_stories_rating check (rating in ('General', 'Teen')),
  add constraint story_shelf_stories_warnings check (warnings <@ array['Mild violence', 'Character death', 'Sad themes']::text[]),
  add constraint story_shelf_stories_categories check (categories <@ array['Gen', 'Romance', 'Multi', 'Other']::text[]);

-- New filter: warnings_not = content notes a work must have none of.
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
  conds text[] := array['(s.published or s.author = $1)'];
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

  if tab = 'mine' then conds := conds || text 's.author = $1';
  elsif tab = 'drafts' then conds := conds || array['s.author = $1', 'not s.published'];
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
  t record; tag_id bigint; n integer := 0; total integer; today integer;
begin
  if char_length(v_title) not between 1 and 200 then raise exception 'Give the work a title (200 characters at most).' using errcode = '22023'; end if;
  if char_length(v_summary) > 1250 then raise exception 'That summary is over 1,250 characters.' using errcode = '22023'; end if;
  select array(select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p->'warnings') = 'array' then p->'warnings' else '[]' end) x) into v_warnings;
  select array(select distinct x from jsonb_array_elements_text(case when jsonb_typeof(p->'categories') = 'array' then p->'categories' else '[]' end) x) into v_categories;
  if v_expected is not null and v_expected < 1 then v_expected := null; end if;

  if v_series_title is not null then
    insert into public.story_shelf_series(author, title) values (u, left(v_series_title, 200))
      on conflict (author, lower(title)) do nothing;
    select id into v_series from public.story_shelf_series where author = u and lower(title) = lower(left(v_series_title, 200));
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
    where id = w_id and author = u;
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
