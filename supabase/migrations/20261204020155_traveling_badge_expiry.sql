-- Limit each traveling badge stop to 72 hours; preserve expired stops without a message.
alter table public.traveling_badge_journey add column expired boolean not null default false;
alter table public.traveling_badge_journey drop constraint traveling_badge_journey_holder_id_key;
alter table public.traveling_badge_journey drop constraint traveling_badge_journey_check;
alter table public.traveling_badge_journey add constraint traveling_badge_journey_check check (
  (passed_at is null and message is null and not expired) or
  (passed_at is not null and ((expired and message is null) or
     (not expired and message is not null and char_length(message) between 1 and 240)))
);
create index traveling_badge_holder_stops on public.traveling_badge_journey(holder_id,stop desc);

create function public.traveling_badge_eligible(candidate uuid)
returns boolean language sql stable security invoker set search_path='' as $$
 select not exists(select 1 from public.traveling_badge_journey where holder_id=candidate)
 or (select count(distinct j.holder_id) from public.traveling_badge_journey j
     where j.stop>(select max(stop) from public.traveling_badge_journey where holder_id=candidate)
     and j.holder_id<>candidate)>=10
$$;
revoke all on function public.traveling_badge_eligible(uuid) from public,anon,authenticated;

create or replace function public.traveling_badge_history()
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'history',coalesce((select jsonb_agg(jsonb_build_object('stop',j.stop,'handle',j.handle,'received_at',j.received_at,'passed_at',j.passed_at,'expired',j.expired,'expires_at',j.received_at+interval '72 hours','message',case when j.redacted_at is null then j.message else '[Message removed by moderation]' end) order by j.stop) from public.traveling_badge_journey j),'[]'::jsonb),
    'is_holder',exists(select 1 from public.traveling_badge_journey j where j.passed_at is null and j.holder_id=auth.uid() and j.received_at+interval '72 hours'>now()),
    'recipients',case when exists(select 1 from public.traveling_badge_journey j where j.passed_at is null and j.holder_id=auth.uid())
      then coalesce((select jsonb_agg(p.handle order by lower(p.handle)) from public.profiles p where public.traveling_badge_eligible(p.id)),'[]'::jsonb)
      else '[]'::jsonb end)
$$;
revoke all on function public.traveling_badge_history() from public, anon, authenticated;
grant execute on function public.traveling_badge_history() to anon, authenticated;


create or replace function public.pass_traveling_badge(p_holder uuid,p_recipient text,p_message text)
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
  perform pg_advisory_xact_lock(763921,1);
  select * into holder from public.traveling_badge_journey where passed_at is null for update;
  if not found or holder.holder_id <> uid then raise exception 'You no longer hold the Traveling Badge.' using errcode='42501'; end if;
  if holder.received_at+interval '72 hours' <= clock_timestamp() then raise exception 'Your time with the badge has expired.'; end if;
  select * into recipient from public.profiles where handle=p_recipient for key share;
  if not found then raise exception 'Recipient not found.'; end if;
  if not public.traveling_badge_eligible(recipient.id) then raise exception 'That player is still on the ten-person cooldown.'; end if;
  -- Lock the sender's collection before touching the recipient, preserving concurrent cosmetic saves.
  update public.player_badge_collections set owned=array_remove(owned,'traveling-badge'), equipped=array_remove(equipped,'traveling-badge') where user_id=uid and 'traveling-badge'=any(owned);
  if not found then raise exception 'Badge ownership is inconsistent; contact an administrator.'; end if;
  insert into public.player_badge_collections(user_id,owned) values(recipient.id,array['traveling-badge'])
    on conflict(user_id) do update set owned=array_append(public.player_badge_collections.owned,'traveling-badge');
  update public.traveling_badge_journey set passed_at=clock_timestamp(),message=note where stop=holder.stop;
  insert into public.traveling_badge_journey(holder_id,handle) values(recipient.id,recipient.handle);
  return public.traveling_badge_history();
end $$;
revoke all on function public.pass_traveling_badge(uuid,text,text) from public, anon, authenticated;
grant execute on function public.pass_traveling_badge(uuid,text,text) to service_role;


-- Lightweight owner-only status for warnings and countdowns.
create function public.traveling_badge_my_expiry()
returns timestamptz language sql stable security definer set search_path='' as $$
  select received_at+interval '72 hours' from public.traveling_badge_journey
  where holder_id=auth.uid() and passed_at is null and received_at+interval '72 hours'>now()
$$;
revoke all on function public.traveling_badge_my_expiry() from public,anon,authenticated;
grant execute on function public.traveling_badge_my_expiry() to authenticated;

create function public.expire_traveling_badge()
returns text language plpgsql security invoker set search_path='' as $$
declare
  holder public.traveling_badge_journey%rowtype;
  recipient public.profiles%rowtype;
begin
  perform pg_advisory_xact_lock(763921,1);
  select * into holder from public.traveling_badge_journey where passed_at is null for update;
  if found then
    if holder.received_at+interval '72 hours'>clock_timestamp() then return 'not due'; end if;
    update public.player_badge_collections set owned=array_remove(owned,'traveling-badge'),
      equipped=array_remove(equipped,'traveling-badge') where user_id=holder.holder_id;
    update public.traveling_badge_journey set passed_at=clock_timestamp(),expired=true,message=null where stop=holder.stop;
  elsif not exists(select 1 from public.traveling_badge_journey) then
    return 'not started';
  end if;
  -- Prefer any eligible signed-in player with gameplay in the last seven days.
  select p.* into recipient from public.profiles p
  join (select distinct user_id from public.play_events where received_at>=now()-interval '7 days' and user_id is not null) a on a.user_id=p.id
  where public.traveling_badge_eligible(p.id)
  order by random() limit 1 for key share of p;
  if not found then return 'paused: no eligible active players'; end if;
  insert into public.player_badge_collections(user_id,owned) values(recipient.id,array['traveling-badge'])
    on conflict(user_id) do update set owned=array_append(public.player_badge_collections.owned,'traveling-badge');
  insert into public.traveling_badge_journey(holder_id,handle) values(recipient.id,recipient.handle);
  return 'transferred';
end $$;
revoke all on function public.expire_traveling_badge() from public,anon,authenticated;
select cron.schedule('bored-traveling-badge-expiry','* * * * *','select public.expire_traveling_badge()');
