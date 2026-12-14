-- Shelter's two corners now have narrow covered lanes. Keep the earlier
-- times as private legacy records instead of ranking them on the new road.
begin;

create table if not exists public.trackbound_shelter_legacy_bests (
  user_id uuid not null references auth.users(id) on delete cascade,
  track_id text not null check (track_id = 'shelter'),
  layout text not null,
  ms integer not null check (ms between 1000 and 1200000),
  updated_at timestamptz not null,
  archived_at timestamptz not null default now(),
  primary key (user_id, track_id, layout)
);
alter table public.trackbound_shelter_legacy_bests enable row level security;
revoke all on public.trackbound_shelter_legacy_bests from public, anon, authenticated;

-- Take locks in submission order so an old-layout submission cannot slip
-- between archiving the bests and switching the official course layout.
lock table public.trackbound_campaign_tracks in access exclusive mode;
lock table public.trackbound_campaign_bests in share row exclusive mode;

do $$
declare
  prior_layout constant text := 'start|sprint|tunnel|straight|narrow|checkpoint|up|tunnel|straight|curveL|checkpoint|down|tunnel|sprint|curveR|finish';
  roofed_layout constant text := 'start|sprint|tunnel|straight|narrow|checkpoint|up|tunnel|straight|curveL+narrow+tunnel|checkpoint|down|tunnel|sprint|curveR+narrow+tunnel|finish';
begin
  if not exists (
    select 1 from public.trackbound_campaign_tracks
    where id = 'shelter' and layout in (prior_layout, roofed_layout)
  ) then
    raise exception 'Unexpected Shelter layout; no times archived';
  end if;

  with legacy as (
    delete from public.trackbound_campaign_bests
    where track_id = 'shelter' and layout = prior_layout
    returning user_id, track_id, layout, ms, updated_at
  )
  insert into public.trackbound_shelter_legacy_bests (user_id, track_id, layout, ms, updated_at)
    select user_id, track_id, layout, ms, updated_at from legacy
  on conflict (user_id, track_id, layout) do update
    set ms = least(trackbound_shelter_legacy_bests.ms, excluded.ms),
        updated_at = greatest(trackbound_shelter_legacy_bests.updated_at, excluded.updated_at);

  update public.trackbound_campaign_tracks
    set layout = roofed_layout, author_ms = 11049
    where id = 'shelter' and layout = prior_layout;
end $$;

commit;
