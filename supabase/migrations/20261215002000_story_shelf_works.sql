-- Story Shelf, part three: works, chapters, tags, kudos, bookmarks and the rest.
--
-- The page now talks about works and chapters. The tables keep their old names
-- (story_shelf_stories is a work, story_shelf_parts is a chapter) so every story
-- and part already on the shelf is a work and a chapter the moment this runs.
-- Nothing is copied and nothing is merged: an old auto-cut "Part 3" stays a
-- chapter called "Part 3".
--
-- What stays the same:
--   * every table is behind RLS with no grants; the page only reaches security-
--     definer functions, and none of them returns an email or an account id.
--   * work and chapter text is never moderated (the owner asked for that).
--   * every comment goes through the story-notes Edge Function, which runs
--     OpenAI moderation and only then calls story_shelf_comment_store with the
--     server key. A browser cannot call that function.
--
-- New:
--   * a chapter is one row, whatever its length. A chapter longer than one row
--     keeps the rest in story_shelf_chunks (chapter, seq) and every read stitches
--     them back together. Long text is uploaded in pieces to story_shelf_uploads
--     first and swapped in by one call, so a reader never sees half a chapter.
--   * counts (words, chapters, kudos, bookmarks, hits, comments) live on the work
--     row and change when the thing they count changes. The list never counts.
--   * drafts: a work or a chapter that is not published is visible to its author
--     only, everywhere.
begin;

/* ── works ────────────────────────────────────────────────────────────────── */

create table public.story_shelf_series (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references auth.users(id) on delete cascade,
  title text not null,
  created_at timestamptz not null default now(),
  constraint story_shelf_series_title check (char_length(title) between 1 and 200)
);
create unique index story_shelf_series_author_title on public.story_shelf_series(author, lower(title));

alter table public.story_shelf_stories
  add column notes_start text not null default '',
  add column notes_end text not null default '',
  add column rating text not null default 'Not Rated',
  add column warnings text[] not null default '{}',
  add column categories text[] not null default '{}',
  add column language text not null default 'English',
  add column complete boolean not null default false,
  add column expected_chapters integer,
  add column series uuid references public.story_shelf_series(id) on delete set null,
  add column series_position integer,
  add column published boolean not null default true,
  add column posted_at timestamptz,
  add column words integer not null default 0,
  add column chapter_count integer not null default 0,
  add column kudos integer not null default 0,
  add column bookmarks integer not null default 0,
  add column hits integer not null default 0,
  add column comments integer not null default 0,
  add column search tsvector not null default ''::tsvector;

alter table public.story_shelf_stories drop constraint story_shelf_stories_title;
alter table public.story_shelf_stories drop constraint story_shelf_stories_summary;
alter table public.story_shelf_stories
  add constraint story_shelf_stories_title check (char_length(title) between 1 and 200),
  add constraint story_shelf_stories_summary check (char_length(summary) <= 1250),
  add constraint story_shelf_stories_notes check (char_length(notes_start) <= 5000 and char_length(notes_end) <= 5000),
  add constraint story_shelf_stories_rating check (rating in ('General Audiences', 'Teen And Up Audiences', 'Mature', 'Explicit', 'Not Rated')),
  add constraint story_shelf_stories_warnings check (warnings <@ array['Creator Chose Not To Use Archive Warnings',
    'No Archive Warnings Apply', 'Graphic Depictions Of Violence', 'Major Character Death', 'Rape/Non-Con', 'Underage']::text[]),
  add constraint story_shelf_stories_categories check (categories <@ array['F/F', 'F/M', 'Gen', 'M/M', 'Multi', 'Other']::text[]),
  add constraint story_shelf_stories_language check (char_length(language) between 1 and 40),
  add constraint story_shelf_stories_expected check (expected_chapters is null or expected_chapters between 1 and 999),
  add constraint story_shelf_stories_series_position check (series_position is null or series_position between 1 and 999);

/* ── chapters ─────────────────────────────────────────────────────────────── */

alter table public.story_shelf_parts
  add column summary text not null default '',
  add column notes_start text not null default '',
  add column notes_end text not null default '',
  add column published boolean not null default true,
  add column chars integer not null default 0;

-- Chapter titles are optional now ("Chapter 3" is drawn by the page).
alter table public.story_shelf_parts drop constraint story_shelf_parts_title;
alter table public.story_shelf_parts
  add constraint story_shelf_parts_title check (char_length(title) <= 200),
  add constraint story_shelf_parts_summary check (char_length(summary) <= 1250),
  add constraint story_shelf_parts_notes check (char_length(notes_start) <= 5000 and char_length(notes_end) <= 5000);

-- Reordering moves several positions in one statement, so the uniqueness check
-- waits for the end of the statement's transaction when asked to.
alter table public.story_shelf_parts drop constraint story_shelf_parts_story_position_key;
alter table public.story_shelf_parts add constraint story_shelf_parts_story_position_key
  unique (story, position) deferrable initially immediate;

update public.story_shelf_parts set chars = char_length(body);

-- The rest of a chapter that is longer than one row. Row 0 is the chapter's own
-- body; these are rows 1, 2, 3… in order. Nobody outside this file sees them.
create table public.story_shelf_chunks (
  chapter uuid not null references public.story_shelf_parts(id) on delete cascade,
  seq integer not null,
  body text not null,
  primary key (chapter, seq),
  constraint story_shelf_chunks_seq check (seq between 1 and 199),
  constraint story_shelf_chunks_body check (char_length(body) between 1 and 250000)
);

-- Pieces of a long chapter on their way in. story_shelf_chapter_save moves a
-- complete upload into place in one go and deletes it from here.
create table public.story_shelf_uploads (
  upload uuid not null,
  seq integer not null,
  author uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  primary key (upload, seq),
  constraint story_shelf_uploads_seq check (seq between 0 and 199),
  constraint story_shelf_uploads_body check (char_length(body) between 1 and 250000)
);
create index story_shelf_uploads_author on public.story_shelf_uploads(author, created_at);

/* ── tags ─────────────────────────────────────────────────────────────────── */

-- Ratings, warnings and categories are fixed lists, so they are columns on the
-- work. Fandoms, characters, relationships and freeform tags are open, so they
-- are rows here, matched on a lower-cased, space-collapsed key. The first person
-- to use a tag picks how it is capitalised.
create table public.story_shelf_tags (
  id bigint generated always as identity primary key,
  type text not null,
  name text not null,
  key text not null,
  uses integer not null default 0,
  created_at timestamptz not null default now(),
  constraint story_shelf_tags_type check (type in ('fandom', 'character', 'relationship', 'freeform')),
  constraint story_shelf_tags_name check (char_length(name) between 1 and 100),
  unique (type, key)
);
create index story_shelf_tags_key on public.story_shelf_tags(key text_pattern_ops);
create index story_shelf_tags_popular on public.story_shelf_tags(type, uses desc);

create table public.story_shelf_work_tags (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  tag bigint not null references public.story_shelf_tags(id) on delete cascade,
  ord smallint not null default 0,
  primary key (work, tag)
);
create index story_shelf_work_tags_tag on public.story_shelf_work_tags(tag, work);

/* ── readers ──────────────────────────────────────────────────────────────── */

create table public.story_shelf_kudos (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  account uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (work, account)
);
create index story_shelf_kudos_recent on public.story_shelf_kudos(work, created_at desc);

-- Private: only the reader who made a bookmark ever reads its note and tags. The
-- work shows how many bookmarks it has and nothing else.
create table public.story_shelf_bookmarks (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  account uuid not null references auth.users(id) on delete cascade,
  note text not null default '',
  tags text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account, work),
  constraint story_shelf_bookmarks_note check (char_length(note) <= 2000),
  constraint story_shelf_bookmarks_tags check (cardinality(tags) <= 20)
);
create index story_shelf_bookmarks_work on public.story_shelf_bookmarks(work);

create table public.story_shelf_subscriptions (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  account uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (account, work)
);
create index story_shelf_subscriptions_work on public.story_shelf_subscriptions(work);

-- One hit per browser per work per day. The visitor is a random id the browser
-- keeps for itself, not an account. Yesterday's rows are only kept long enough
-- to tell today's repeat visit from a new one, then pruned.
create table public.story_shelf_hits (
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  visitor uuid not null,
  day date not null,
  primary key (work, visitor, day)
);
create index story_shelf_hits_day on public.story_shelf_hits(day);

create table public.story_shelf_progress (
  account uuid not null references auth.users(id) on delete cascade,
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  chapter uuid references public.story_shelf_parts(id) on delete set null,
  pct real not null default 0,
  updated_at timestamptz not null default now(),
  primary key (account, work),
  constraint story_shelf_progress_pct check (pct between 0 and 1)
);

/* ── comments ─────────────────────────────────────────────────────────────── */

-- A comment belongs to a work and usually to one of its chapters (no chapter
-- means the whole work, which is where the old notes go). A reply points at a
-- top-level comment and never at another reply.
create table public.story_shelf_comments (
  id uuid primary key default gen_random_uuid(),
  work uuid not null references public.story_shelf_stories(id) on delete cascade,
  chapter uuid references public.story_shelf_parts(id) on delete cascade,
  parent uuid references public.story_shelf_comments(id) on delete cascade,
  author uuid not null references auth.users(id) on delete cascade,
  body text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint story_shelf_comments_body check (char_length(body) between 1 and 4000)
);
create index story_shelf_comments_work on public.story_shelf_comments(work, created_at);
create index story_shelf_comments_chapter on public.story_shelf_comments(chapter, created_at);
create index story_shelf_comments_parent on public.story_shelf_comments(parent);
create index story_shelf_comments_author on public.story_shelf_comments(author, created_at desc);

-- Every old note becomes a comment on its whole work, keeping its id, author
-- and dates. The notes table is left as it was.
insert into public.story_shelf_comments(id, work, chapter, parent, author, body, created_at, updated_at)
  select n.id, n.story, null, null, n.author, n.body, n.created_at, n.updated_at
  from public.story_shelf_notes n
  on conflict (id) do nothing;

/* ── reports can name a comment ───────────────────────────────────────────── */

alter table public.story_shelf_reports
  add column comment uuid references public.story_shelf_comments(id) on delete cascade;
alter table public.story_shelf_reports drop constraint story_shelf_reports_target;
alter table public.story_shelf_reports add constraint story_shelf_reports_target
  check ((story is not null)::int + (note is not null)::int + (comment is not null)::int = 1);
drop index public.story_shelf_reports_story_once;
create unique index story_shelf_reports_story_once on public.story_shelf_reports(reporter, story) where story is not null;
create unique index story_shelf_reports_comment_once on public.story_shelf_reports(reporter, comment) where comment is not null;

alter table public.story_shelf_series enable row level security;
alter table public.story_shelf_chunks enable row level security;
alter table public.story_shelf_uploads enable row level security;
alter table public.story_shelf_tags enable row level security;
alter table public.story_shelf_work_tags enable row level security;
alter table public.story_shelf_kudos enable row level security;
alter table public.story_shelf_bookmarks enable row level security;
alter table public.story_shelf_subscriptions enable row level security;
alter table public.story_shelf_hits enable row level security;
alter table public.story_shelf_progress enable row level security;
alter table public.story_shelf_comments enable row level security;
revoke all on public.story_shelf_series, public.story_shelf_chunks, public.story_shelf_uploads,
  public.story_shelf_tags, public.story_shelf_work_tags, public.story_shelf_kudos,
  public.story_shelf_bookmarks, public.story_shelf_subscriptions, public.story_shelf_hits,
  public.story_shelf_progress, public.story_shelf_comments
  from public, anon, authenticated;

/* ── indexes for the shelf's sorts and filters ────────────────────────────── */

create index story_shelf_works_updated on public.story_shelf_stories(updated_at desc) where published;
create index story_shelf_works_posted on public.story_shelf_stories(posted_at desc) where published;
create index story_shelf_works_kudos on public.story_shelf_stories(kudos desc, updated_at desc) where published;
create index story_shelf_works_hits on public.story_shelf_stories(hits desc, updated_at desc) where published;
create index story_shelf_works_words on public.story_shelf_stories(words desc, updated_at desc) where published;
create index story_shelf_works_bookmarks on public.story_shelf_stories(bookmarks desc, updated_at desc) where published;
create index story_shelf_works_rating on public.story_shelf_stories(rating) where published;
create index story_shelf_works_language on public.story_shelf_stories(lower(language)) where published;
create index story_shelf_works_search on public.story_shelf_stories using gin(search);
create index story_shelf_works_series on public.story_shelf_stories(series, series_position) where series is not null;
create index story_shelf_works_author_updated on public.story_shelf_stories(author, updated_at desc);

/* ── helpers (not callable from a browser) ────────────────────────────────── */

create function public.story_shelf_account() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid());
begin
  if u is null or not exists(select 1 from auth.users where id = u and not coalesce(is_anonymous, false)) then
    raise exception 'Sign in to your Bored account first.' using errcode = '42501';
  end if;
  return u;
end $$;

create function public.story_shelf_tag_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g'));
$$;

-- Words and chapters count published chapters only, so a draft chapter adds
-- nothing to the blurb until it is posted.
create function public.story_shelf_recount(p_work uuid) returns void
language sql security definer set search_path = '' as $$
  update public.story_shelf_stories s set
    words = coalesce((select sum(pt.words) from public.story_shelf_parts pt where pt.story = s.id and pt.published), 0),
    chapter_count = (select count(*) from public.story_shelf_parts pt where pt.story = s.id and pt.published)
  where s.id = p_work;
$$;

create function public.story_shelf_recount_comments(p_work uuid) returns void
language sql security definer set search_path = '' as $$
  update public.story_shelf_stories s set comments = (
    select count(*) from public.story_shelf_comments c
    left join public.story_shelf_parts pt on pt.id = c.chapter
    where c.work = s.id and (c.chapter is null or pt.published)
  ) where s.id = p_work;
$$;

-- A tag's count is the number of published works that carry it.
create function public.story_shelf_recount_tags(p_tags bigint[]) returns void
language sql security definer set search_path = '' as $$
  update public.story_shelf_tags t set uses = (
    select count(*) from public.story_shelf_work_tags wt
    join public.story_shelf_stories s on s.id = wt.work
    where wt.tag = t.id and s.published)
  where t.id = any(p_tags);
$$;

create function public.story_shelf_reindex(p_work uuid) returns void
language sql security definer set search_path = '' as $$
  update public.story_shelf_stories s set search =
    setweight(to_tsvector('simple', s.title), 'A') ||
    setweight(to_tsvector('simple', coalesce((
      select string_agg(t.name, ' ') from public.story_shelf_work_tags wt
      join public.story_shelf_tags t on t.id = wt.tag where wt.work = s.id), '')), 'A') ||
    setweight(to_tsvector('simple', coalesce((select p.handle from public.profiles p where p.id = s.author), '')), 'B') ||
    setweight(to_tsvector('simple', s.summary), 'C')
  where s.id = p_work;
$$;

-- One blurb: everything the shelf draws for a work, and never any chapter text.
-- The viewer is passed in so bookmarks and progress are only ever the viewer's.
create function public.story_shelf_blurb(p_id uuid, p_viewer uuid) returns jsonb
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
   'mine', coalesce(s.author = p_viewer, false),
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

revoke all on function public.story_shelf_account() from public, anon, authenticated;
revoke all on function public.story_shelf_tag_key(text) from public, anon, authenticated;
revoke all on function public.story_shelf_recount(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_recount_comments(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_recount_tags(bigint[]) from public, anon, authenticated;
revoke all on function public.story_shelf_reindex(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_blurb(uuid, uuid) from public, anon, authenticated;

/* ── existing rows: fill the new columns ──────────────────────────────────── */

update public.story_shelf_stories s set
  complete = (s.status = 'finished'),
  posted_at = s.created_at,
  published = true,
  comments = (select count(*) from public.story_shelf_comments c where c.work = s.id);
select public.story_shelf_recount(id) from public.story_shelf_stories;
select public.story_shelf_reindex(id) from public.story_shelf_stories;
-- From here on a new work starts as a draft until its author posts it.
alter table public.story_shelf_stories alter column published set default false;

/* ── reading ──────────────────────────────────────────────────────────────── */

-- The shelf: one page of blurbs and the total that matched. Filters:
--   tab        all | mine | drafts | bookmarks | subscriptions | history
--   ids        work ids for the history tab (the browser keeps that list)
--   q          words matched against title, tags, author and summary
--   include    tag ids a work must all have; exclude: tag ids it must have none of
--   ratings, warnings, categories   any of these
--   complete   true for finished works only
--   words_min, words_max, language
--   sort       updated | posted | kudos | hits | words | bookmarks
--   page       1-based, 20 works a page
create function public.story_shelf_works(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u uuid := (select auth.uid());
  tab text := coalesce(p->>'tab', 'all');
  q text := left(btrim(coalesce(p->>'q', '')), 200);
  tsq tsquery;
  ids uuid[]; inc bigint[]; exc bigint[]; ratings text[]; warns text[]; cats text[];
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
    using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax, per, (page - 1) * per;

  -- A page past the end still says how many works matched.
  if total is null and page > 1 then
    execute format('select count(*) from public.story_shelf_stories s where %s', array_to_string(conds, ' and '))
      into total using u, ids, tsq, inc, exc, ratings, warns, cats, lang, wmin, wmax;
  end if;
  return jsonb_build_object('total', coalesce(total, 0), 'page', page, 'per', per, 'works', rows);
end $$;

-- One work: its blurb, its notes, the table of contents (titles and counts only),
-- who left kudos, and the viewer's own kudos and subscription. Chapter text is
-- fetched one chapter at a time.
create function public.story_shelf_work(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); s public.story_shelf_stories; mine boolean;
begin
  select * into s from public.story_shelf_stories where id = p_id;
  if not found then return null; end if;
  mine := coalesce(s.author = u, false);
  if not s.published and not mine then return null; end if;
  return public.story_shelf_blurb(p_id, u) || jsonb_build_object(
    'notes_start', s.notes_start, 'notes_end', s.notes_end,
    'series_position', s.series_position,
    'toc', coalesce((
      select jsonb_agg(jsonb_build_object('id', pt.id, 'position', pt.position, 'title', pt.title,
        'words', pt.words, 'published', pt.published,
        'posted', extract(epoch from pt.created_at) * 1000) order by pt.position)
      from public.story_shelf_parts pt where pt.story = s.id and (pt.published or mine)), '[]'::jsonb),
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
      from public.story_shelf_stories o where o.series = s.series and (o.published or o.author = u)), '[]'::jsonb) end
  );
end $$;

-- One chapter, stitched back together from its rows.
create function public.story_shelf_chapter(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
 select jsonb_build_object('id', pt.id, 'work', pt.story, 'position', pt.position, 'title', pt.title,
   'summary', pt.summary, 'notes_start', pt.notes_start, 'notes_end', pt.notes_end,
   'words', pt.words, 'published', pt.published,
   'body', pt.body || coalesce((select string_agg(c.body, '' order by c.seq)
     from public.story_shelf_chunks c where c.chapter = pt.id), ''))
 from public.story_shelf_parts pt
 join public.story_shelf_stories s on s.id = pt.story
 where pt.id = p_id
   and ((pt.published and s.published) or s.author = (select auth.uid()));
$$;

-- Comments on one chapter, or on the whole work when no chapter is named.
-- Top-level comments are oldest first; each carries its replies.
create function public.story_shelf_comments(p_work uuid, p_chapter uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
 with viewer as (select (select auth.uid()) u),
 the_work as (select s.* from public.story_shelf_stories s, viewer v
   where s.id = p_work and (s.published or s.author = v.u)),
 shaped as (
   select c.id, c.parent, c.created_at, jsonb_build_object(
     'id', c.id, 'chapter', c.chapter, 'position', pt.position,
     'handle', coalesce(nullif(trim(pp.handle), ''), 'Bored player'),
     'body', c.body, 'at', extract(epoch from c.created_at) * 1000,
     'edited', c.updated_at > c.created_at + interval '1 minute',
     'creator', c.author = w.author,
     'mine', coalesce(c.author = v.u, false),
     'can_delete', coalesce(c.author = v.u or w.author = v.u, false)) j
   from public.story_shelf_comments c
   join the_work w on w.id = c.work
   cross join viewer v
   left join public.story_shelf_parts pt on pt.id = c.chapter
   left join public.profiles pp on pp.id = c.author
   where (c.chapter is null or pt.published or w.author = v.u)
    and (p_chapter is null or c.chapter = p_chapter)
 )
 select coalesce(jsonb_agg(t.j || jsonb_build_object('replies', coalesce((
     select jsonb_agg(r.j order by r.created_at) from shaped r where r.parent = t.id), '[]'::jsonb))
   order by t.created_at), '[]'::jsonb)
 from (select * from shaped where parent is null order by created_at limit 1000) t;
$$;

-- Tag autocomplete: the most used tags that start with what was typed.
create function public.story_shelf_tags(p_type text default null, p_prefix text default '') returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'type', t.type, 'name', t.name, 'uses', t.uses)
   order by t.uses desc, t.name), '[]'::jsonb)
 from (
   select * from public.story_shelf_tags t
   where (p_type is null or t.type = p_type)
     and t.key like replace(replace(replace(public.story_shelf_tag_key(left(p_prefix, 100)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
     and (t.uses > 0 or char_length(btrim(coalesce(p_prefix, ''))) > 0)
   order by t.uses desc, t.name
   limit 12
 ) t;
$$;

-- A hit: once per browser per work per day. No account needed, and an author
-- reading their own work does not count.
create function public.story_shelf_hit(p_work uuid, p_visitor uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := (select auth.uid()); added integer;
begin
  if p_visitor is null or not exists(
    select 1 from public.story_shelf_stories where id = p_work and published and author is distinct from u) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.story_shelf_hits(work, visitor, day) values (p_work, p_visitor, current_date)
    on conflict do nothing;
  get diagnostics added = row_count;
  if added > 0 then
    update public.story_shelf_stories set hits = hits + 1 where id = p_work;
  end if;
  if random() < 0.02 then delete from public.story_shelf_hits where day < current_date - 1; end if;
  return jsonb_build_object('ok', true, 'counted', added > 0);
end $$;

/* ── writing works ────────────────────────────────────────────────────────── */

-- Creates or updates a work's details and tags. A new work is a draft until its
-- author posts it (publish: true here, or story_shelf_work_post).
create function public.story_shelf_work_save(p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u uuid := public.story_shelf_account();
  w_id uuid := nullif(p->>'id', '')::uuid;
  v_title text := btrim(coalesce(p->>'title', ''));
  v_summary text := btrim(coalesce(p->>'summary', ''));
  v_rating text := coalesce(nullif(p->>'rating', ''), 'Not Rated');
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

-- Posts a draft work. It needs a fandom (use "Original Work" for your own world)
-- and at least one chapter with words in it.
create function public.story_shelf_work_post(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); s public.story_shelf_stories;
begin
  select * into s from public.story_shelf_stories where id = p_id and author = u;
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

create function public.story_shelf_work_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); tags bigint[];
begin
  select array(select tag from public.story_shelf_work_tags where work = p_id) into tags;
  delete from public.story_shelf_stories where id = p_id and author = u;
  if not found then raise exception 'That work is not yours.' using errcode = '42501'; end if;
  perform public.story_shelf_recount_tags(tags);
  delete from public.story_shelf_series se where se.author = u
    and not exists(select 1 from public.story_shelf_stories s where s.series = se.id);
  return jsonb_build_object('ok', true);
end $$;

/* ── writing chapters ─────────────────────────────────────────────────────── */

-- One piece of a long chapter. Pieces are joined in seq order, with nothing put
-- between them, when story_shelf_chapter_save names the upload.
create function public.story_shelf_chunk_put(p_upload uuid, p_seq integer, p_body text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); staged integer;
begin
  if p_upload is null or p_seq is null or p_seq not between 0 and 199 then
    raise exception 'That upload is not valid.' using errcode = '22023';
  end if;
  if p_body is null or char_length(p_body) not between 1 and 250000 then
    raise exception 'That piece is the wrong size.' using errcode = '22023';
  end if;
  delete from public.story_shelf_uploads where author = u and created_at < now() - interval '1 day';
  select count(*) into staged from public.story_shelf_uploads where author = u;
  if staged >= 400 then raise exception 'Too many uploads in progress. Try again later.' using errcode = '53400'; end if;
  insert into public.story_shelf_uploads(upload, seq, author, body) values (p_upload, p_seq, u, p_body)
    on conflict (upload, seq) do update set body = excluded.body, created_at = now()
      where public.story_shelf_uploads.author = u;
  if not found then raise exception 'That upload is not yours.' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true);
end $$;

-- Creates or updates a chapter. The text arrives either whole in p.body (up to
-- one row) or as an upload of p.chunks pieces sent with story_shelf_chunk_put.
-- p.publish false keeps the chapter a draft that only its author can see.
create function public.story_shelf_chapter_save(p jsonb) returns jsonb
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
  select * into w from public.story_shelf_stories where id = w_id and author = u for update;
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

create function public.story_shelf_chapter_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); w_id uuid; w_published boolean; remaining integer;
begin
  select s.id, s.published into w_id, w_published from public.story_shelf_parts pt
    join public.story_shelf_stories s on s.id = pt.story where pt.id = p_id and s.author = u;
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

-- Puts the chapters in the order given. The list must name every chapter once.
create function public.story_shelf_chapters_order(p_work uuid, p_ids uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if not exists(select 1 from public.story_shelf_stories where id = p_work and author = u) then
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

/* ── kudos, bookmarks, subscriptions, progress ────────────────────────────── */

create function public.story_shelf_kudos(p_work uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); added integer; s public.story_shelf_stories;
begin
  select * into s from public.story_shelf_stories where id = p_work and published;
  if not found then raise exception 'That work is not here.' using errcode = '22023'; end if;
  if s.author = u then raise exception 'You can''t leave kudos on your own work.' using errcode = '22023'; end if;
  insert into public.story_shelf_kudos(work, account) values (p_work, u) on conflict do nothing;
  get diagnostics added = row_count;
  if added > 0 then update public.story_shelf_stories set kudos = kudos + 1 where id = p_work; end if;
  return jsonb_build_object('ok', true, 'already', added = 0,
    'kudos', (select kudos from public.story_shelf_stories where id = p_work));
end $$;

create function public.story_shelf_bookmark(p_work uuid, p_note text default '', p_tags text[] default '{}', p_remove boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); changed integer; clean text[]; added boolean;
begin
  if p_remove then
    delete from public.story_shelf_bookmarks where account = u and work = p_work;
    get diagnostics changed = row_count;
    if changed > 0 then update public.story_shelf_stories set bookmarks = greatest(0, bookmarks - 1) where id = p_work; end if;
    return jsonb_build_object('ok', true, 'removed', changed > 0);
  end if;
  if not exists(select 1 from public.story_shelf_stories where id = p_work and (published or author = u)) then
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

create function public.story_shelf_subscribe(p_work uuid, p_on boolean default true) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if p_on then
    if not exists(select 1 from public.story_shelf_stories where id = p_work and published) then
      raise exception 'That work is not here.' using errcode = '22023';
    end if;
    insert into public.story_shelf_subscriptions(work, account) values (p_work, u) on conflict do nothing;
  else
    delete from public.story_shelf_subscriptions where work = p_work and account = u;
  end if;
  return jsonb_build_object('ok', true, 'subscribed', p_on);
end $$;

create function public.story_shelf_progress_save(p_work uuid, p_chapter uuid, p_pct real) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account();
begin
  if not exists(select 1 from public.story_shelf_parts pt join public.story_shelf_stories s on s.id = pt.story
      where pt.id = p_chapter and s.id = p_work and ((pt.published and s.published) or s.author = u)) then
    return jsonb_build_object('ok', false);
  end if;
  insert into public.story_shelf_progress(account, work, chapter, pct)
    values (u, p_work, p_chapter, least(1, greatest(0, coalesce(p_pct, 0))))
    on conflict (account, work) do update set chapter = excluded.chapter, pct = excluded.pct, updated_at = now();
  return jsonb_build_object('ok', true);
end $$;

/* ── comments (moderated before they reach the database) ──────────────────── */

-- Called only by the story-notes Edge Function, with the server key, after the
-- text passed OpenAI moderation. p_id edits the author's own comment.
create function public.story_shelf_comment_store(p_work uuid, p_chapter uuid, p_parent uuid, p_id uuid, p_author uuid, p_body text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s public.story_shelf_stories; c public.story_shelf_comments; v_chapter uuid := p_chapter; today integer;
begin
  if not exists(select 1 from auth.users where id = p_author and not coalesce(is_anonymous, false)) then
    raise exception 'Sign in to comment.' using errcode = '42501';
  end if;
  if p_body is null or char_length(btrim(p_body)) = 0 then raise exception 'Write a comment first.' using errcode = '22023'; end if;
  if char_length(btrim(p_body)) > 4000 then raise exception 'A comment can be 4,000 characters at most.' using errcode = '22023'; end if;
  if p_id is not null then
    update public.story_shelf_comments set body = btrim(p_body), updated_at = now()
      where id = p_id and author = p_author returning * into c;
    if not found then raise exception 'That comment is not yours.' using errcode = '42501'; end if;
    return jsonb_build_object('ok', true, 'id', c.id, 'at', extract(epoch from c.updated_at) * 1000);
  end if;
  select * into s from public.story_shelf_stories where id = p_work and (published or author = p_author);
  if not found then raise exception 'That work is not here.' using errcode = '22023'; end if;
  if p_parent is not null then
    select chapter into v_chapter from public.story_shelf_comments where id = p_parent and work = p_work and parent is null;
    if not found then raise exception 'That comment is not here to reply to.' using errcode = '22023'; end if;
  end if;
  if v_chapter is not null and not exists(
      select 1 from public.story_shelf_parts where id = v_chapter and story = p_work and (published or s.author = p_author)) then
    raise exception 'That chapter is not here.' using errcode = '22023';
  end if;
  select count(*) into today from public.story_shelf_comments where author = p_author and created_at > now() - interval '1 day';
  if today >= 60 then raise exception 'Sixty comments a day is the limit. Try again tomorrow.' using errcode = '53400'; end if;
  insert into public.story_shelf_comments(work, chapter, parent, author, body)
    values (p_work, v_chapter, p_parent, p_author, btrim(p_body)) returning * into c;
  if v_chapter is null or exists (select 1 from public.story_shelf_parts where id = v_chapter and published) then
    update public.story_shelf_stories set comments = comments + 1 where id = p_work;
  end if;
  return jsonb_build_object('ok', true, 'id', c.id, 'at', extract(epoch from c.created_at) * 1000);
end $$;

-- A commenter can delete their own comment; an author can delete any comment on
-- their work. Replies go with the comment they answer.
create function public.story_shelf_comment_delete(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); w_id uuid;
begin
  select c.work into w_id from public.story_shelf_comments c
    join public.story_shelf_stories s on s.id = c.work
    where c.id = p_id and (c.author = u or s.author = u);
  if w_id is null then raise exception 'That comment is not yours to delete.' using errcode = '42501'; end if;
  delete from public.story_shelf_comments where id = p_id;
  perform public.story_shelf_recount_comments(w_id);
  return jsonb_build_object('ok', true);
end $$;

/* ── reports ──────────────────────────────────────────────────────────────── */

create function public.story_shelf_flag(p_work uuid default null, p_comment uuid default null, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := public.story_shelf_account(); snap text := ''; today integer;
begin
  if (p_work is null) = (p_comment is null) then raise exception 'Nothing to report.' using errcode = '22023'; end if;
  if p_reason is null or char_length(btrim(p_reason)) = 0 then raise exception 'Pick a reason.' using errcode = '22023'; end if;
  select count(*) into today from public.story_shelf_reports where reporter = u and created_at > now() - interval '1 day';
  if today >= 20 then raise exception 'That is enough reports for today.' using errcode = '53400'; end if;
  if p_comment is not null then
    select left(c.body, 2000) into snap from public.story_shelf_comments c
      join public.story_shelf_stories s on s.id = c.work
      left join public.story_shelf_parts pt on pt.id = c.chapter
      where c.id = p_comment and s.published and (c.chapter is null or pt.published);
    if not found then raise exception 'That comment is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and comment = p_comment) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  else
    select left(s.title || coalesce(' — ' || nullif(s.summary, ''), '') ||
      coalesce(E'\n\n' || (select left(pt.body, 1500) from public.story_shelf_parts pt
        where pt.story = s.id and pt.published order by pt.position limit 1), ''), 2000)
      into snap from public.story_shelf_stories s where s.id = p_work and s.published;
    if not found then raise exception 'That work is not here.' using errcode = '22023'; end if;
    if exists(select 1 from public.story_shelf_reports where reporter = u and story = p_work) then
      return jsonb_build_object('ok', true, 'already', true);
    end if;
  end if;
  insert into public.story_shelf_reports(reporter, story, comment, reason, snapshot)
    values (u, p_work, p_comment, left(btrim(p_reason), 200), snap);
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.story_shelf_reports_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if coalesce((public.my_analytics_access()->>'admin')::boolean, false) is not true then
    raise exception 'Not an administrator.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', r.id, 'reason', r.reason, 'at', extract(epoch from r.created_at) * 1000,
      'handle', coalesce(nullif(trim(p.handle), ''), 'Bored player'),
      'story', r.story, 'note', r.note, 'comment', r.comment, 'snapshot', r.snapshot) order by r.created_at desc)
    from public.story_shelf_reports r
    left join public.profiles p on p.id = r.reporter), '[]'::jsonb);
end $$;

drop function public.story_shelf_admin_remove(uuid, uuid);
create function public.story_shelf_admin_remove(p_story uuid default null, p_note uuid default null, p_comment uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare tags bigint[]; w_id uuid;
begin
  if coalesce((public.my_analytics_access()->>'admin')::boolean, false) is not true then
    raise exception 'Not an administrator.' using errcode = '42501';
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

/* ── grants ───────────────────────────────────────────────────────────────── */

-- The old story/part/note functions read and wrote without knowing about drafts
-- or counts. The page no longer calls them, so nobody can.
revoke all on function public.story_shelf_list(integer) from public, anon, authenticated;
revoke all on function public.story_shelf_get(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_part(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_story_post(text, text, text, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_part_post(uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_story_delete(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_part_delete(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_note_delete(uuid) from public, anon, authenticated;
revoke all on function public.story_shelf_report(uuid, uuid, text) from public, anon, authenticated;

revoke all on function public.story_shelf_works(jsonb) from public;
revoke all on function public.story_shelf_work(uuid) from public;
revoke all on function public.story_shelf_chapter(uuid) from public;
revoke all on function public.story_shelf_comments(uuid, uuid) from public;
revoke all on function public.story_shelf_tags(text, text) from public;
revoke all on function public.story_shelf_hit(uuid, uuid) from public;
grant execute on function public.story_shelf_works(jsonb) to anon, authenticated;
grant execute on function public.story_shelf_work(uuid) to anon, authenticated;
grant execute on function public.story_shelf_chapter(uuid) to anon, authenticated;
grant execute on function public.story_shelf_comments(uuid, uuid) to anon, authenticated;
grant execute on function public.story_shelf_tags(text, text) to anon, authenticated;
grant execute on function public.story_shelf_hit(uuid, uuid) to anon, authenticated;

revoke all on function public.story_shelf_work_save(jsonb) from public, anon;
revoke all on function public.story_shelf_work_post(uuid) from public, anon;
revoke all on function public.story_shelf_work_delete(uuid) from public, anon;
revoke all on function public.story_shelf_chunk_put(uuid, integer, text) from public, anon;
revoke all on function public.story_shelf_chapter_save(jsonb) from public, anon;
revoke all on function public.story_shelf_chapter_delete(uuid) from public, anon;
revoke all on function public.story_shelf_chapters_order(uuid, uuid[]) from public, anon;
revoke all on function public.story_shelf_kudos(uuid) from public, anon;
revoke all on function public.story_shelf_bookmark(uuid, text, text[], boolean) from public, anon;
revoke all on function public.story_shelf_subscribe(uuid, boolean) from public, anon;
revoke all on function public.story_shelf_progress_save(uuid, uuid, real) from public, anon;
revoke all on function public.story_shelf_comment_delete(uuid) from public, anon;
revoke all on function public.story_shelf_flag(uuid, uuid, text) from public, anon;
revoke all on function public.story_shelf_admin_remove(uuid, uuid, uuid) from public, anon;
grant execute on function public.story_shelf_work_save(jsonb) to authenticated;
grant execute on function public.story_shelf_work_post(uuid) to authenticated;
grant execute on function public.story_shelf_work_delete(uuid) to authenticated;
grant execute on function public.story_shelf_chunk_put(uuid, integer, text) to authenticated;
grant execute on function public.story_shelf_chapter_save(jsonb) to authenticated;
grant execute on function public.story_shelf_chapter_delete(uuid) to authenticated;
grant execute on function public.story_shelf_chapters_order(uuid, uuid[]) to authenticated;
grant execute on function public.story_shelf_kudos(uuid) to authenticated;
grant execute on function public.story_shelf_bookmark(uuid, text, text[], boolean) to authenticated;
grant execute on function public.story_shelf_subscribe(uuid, boolean) to authenticated;
grant execute on function public.story_shelf_progress_save(uuid, uuid, real) to authenticated;
grant execute on function public.story_shelf_comment_delete(uuid) to authenticated;
grant execute on function public.story_shelf_flag(uuid, uuid, text) to authenticated;
grant execute on function public.story_shelf_admin_remove(uuid, uuid, uuid) to authenticated;

-- Comments are written by the Edge Function only.
revoke all on function public.story_shelf_comment_store(uuid, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.story_shelf_comment_store(uuid, uuid, uuid, uuid, uuid, text) to service_role;

notify pgrst, 'reload schema';
commit;
