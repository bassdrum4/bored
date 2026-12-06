-- Private snapshots contain only precomputed recap data. No public access or client writes.
create table public.wrapped_private_previews (
  viewer_id uuid primary key references auth.users(id) on delete cascade,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.wrapped_private_previews enable row level security;
revoke all on public.wrapped_private_previews from public, anon, authenticated;
grant select on public.wrapped_private_previews to authenticated;
create policy "Read own private preview" on public.wrapped_private_previews
  for select to authenticated using ((select auth.uid()) = viewer_id);
