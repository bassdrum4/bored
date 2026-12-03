-- The Traveling Badge: one active owner, one permanent entry per holder.
create table public.traveling_badge_journey (
  stop bigint generated always as identity primary key,
  holder_id uuid not null unique,
  handle text not null,
  received_at timestamptz not null default now(),
  passed_at timestamptz,
  message text,
  redacted_at timestamptz,
  check ((passed_at is null and message is null) or
         (passed_at is not null and message is not null and char_length(message) between 1 and 240))
);
create unique index traveling_badge_one_holder on public.traveling_badge_journey ((true)) where passed_at is null;
create unique index traveling_badge_one_collection on public.player_badge_collections ((true)) where 'traveling-badge'=any(owned);
alter table public.traveling_badge_journey enable row level security;
revoke all on public.traveling_badge_journey from public, anon, authenticated;

create function public.traveling_badge_history()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'history',coalesce((select jsonb_agg(jsonb_build_object('stop',j.stop,'handle',j.handle,'received_at',j.received_at,'passed_at',j.passed_at,'message',case when j.redacted_at is null then j.message else '[Message removed by moderation]' end) order by j.stop) from public.traveling_badge_journey j),'[]'::jsonb),
    'is_holder',exists(select 1 from public.traveling_badge_journey j where j.passed_at is null and j.holder_id=auth.uid()),
    'recipients',case when exists(select 1 from public.traveling_badge_journey j where j.passed_at is null and j.holder_id=auth.uid())
      then coalesce((select jsonb_agg(p.handle order by lower(p.handle)) from public.profiles p where not exists(select 1 from public.traveling_badge_journey j where j.holder_id=p.id)),'[]'::jsonb)
      else '[]'::jsonb end)
$$;
revoke all on function public.traveling_badge_history() from public, anon, authenticated;
grant execute on function public.traveling_badge_history() to anon, authenticated;

create function public.pass_traveling_badge(p_holder uuid,p_recipient text,p_message text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := p_holder;
  holder public.traveling_badge_journey%rowtype;
  recipient public.profiles%rowtype;
  note text := btrim(coalesce(p_message,''));
begin
  if uid is null then raise exception 'Sign in first' using errcode='42501'; end if;
  if char_length(note) not between 1 and 240 or note !~ '[^[:space:]]' or note ~ '[[:cntrl:]]' then
    raise exception 'Write a single-line message of 1–240 characters.';
  end if;
  select * into holder from public.traveling_badge_journey where passed_at is null for update;
  if not found or holder.holder_id <> uid then raise exception 'You no longer hold the Traveling Badge.' using errcode='42501'; end if;
  select * into recipient from public.profiles where handle=p_recipient for key share;
  if not found then raise exception 'Recipient not found.'; end if;
  if exists(select 1 from public.traveling_badge_journey where holder_id=recipient.id) then raise exception 'That player has already held the badge.'; end if;
  -- Lock the sender's collection before touching the recipient, preserving concurrent cosmetic saves.
  update public.player_badge_collections set owned=array_remove(owned,'traveling-badge'), equipped=array_remove(equipped,'traveling-badge') where user_id=uid and 'traveling-badge'=any(owned);
  if not found then raise exception 'Badge ownership is inconsistent; contact an administrator.'; end if;
  insert into public.player_badge_collections(user_id,owned) values(recipient.id,array['traveling-badge'])
    on conflict(user_id) do update set owned=array_append(public.player_badge_collections.owned,'traveling-badge');
  update public.traveling_badge_journey set passed_at=now(),message=note where stop=holder.stop;
  insert into public.traveling_badge_journey(holder_id,handle) values(recipient.id,recipient.handle);
  return public.traveling_badge_history();
end $$;
revoke all on function public.pass_traveling_badge(uuid,text,text) from public, anon, authenticated;
grant execute on function public.pass_traveling_badge(uuid,text,text) to service_role;

-- Bootstrap to the original administrator, not a random player.
do $$
declare founder public.profiles%rowtype;
begin
  select p.* into founder from public.profiles p join public.analytics_admins a on a.user_id=p.id where p.handle='Dnaiel';
  if not found then return; end if;
  insert into public.traveling_badge_journey(holder_id,handle) values(founder.id,founder.handle);
  insert into public.player_badge_collections(user_id,owned) values(founder.id,array['traveling-badge'])
    on conflict(user_id) do update set owned=array_append(public.player_badge_collections.owned,'traveling-badge');
end $$;
