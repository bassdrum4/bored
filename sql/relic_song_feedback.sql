-- Relic Song: "How hard did that feel?" after a run. Insert-only from the browser, like feedback_entries:
-- a guest writes with the publishable key and no user_id, a signed-in player only under their own id.
-- Nobody reads rows from the page; read them in the Supabase dashboard. Run this by hand, once.
create table if not exists public.relic_song_feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  song_id text not null check (song_id ~ '^[a-z0-9-]{1,64}$'),
  difficulty text not null check (difficulty in ('ez', 'hd', 'in', 'at')),
  level numeric(4, 1) check (level >= 0 and level <= 20),
  score integer check (score >= 0 and score <= 1100000),
  accuracy numeric(5, 2) check (accuracy >= 0 and accuracy <= 100),
  rating text not null check (rating in ('easy', 'right', 'hard')),
  note text check (char_length(note) <= 280),
  user_id uuid references auth.users (id) on delete set null
);

alter table public.relic_song_feedback enable row level security;

drop policy if exists "relic_song_feedback insert" on public.relic_song_feedback;
create policy "relic_song_feedback insert" on public.relic_song_feedback
  for insert to anon, authenticated
  with check (user_id is null or user_id = auth.uid());

grant insert on public.relic_song_feedback to anon, authenticated;
