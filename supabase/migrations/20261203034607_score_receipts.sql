-- Score receipts: bounds violations are reviewable, not silently lost.
-- Keep old submit_score(text,integer) for deployed clients; new clients request a receipt.
create table if not exists public.score_receipts (
  user_id uuid not null references public.profiles(id) on delete cascade,
  game text not null references public.score_rules(game),
  value integer not null check (value > 0),
  status text not null check (status in ('accepted','pending','rejected')),
  flags text[] not null default '{}',
  received_at timestamptz not null default now(),
  reviewed_at timestamptz,
  primary key (user_id,game,value)
);
alter table public.score_receipts enable row level security;
revoke all on public.score_receipts from public, anon, authenticated;
grant select on public.score_receipts to service_role;
create index if not exists score_receipts_review_idx on public.score_receipts(received_at desc) where status='pending' or cardinality(flags)>0;

create or replace function public.submit_score(p_game text,p_value integer,p_receipt boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := (select auth.uid());
  r record;
  prior integer;
  stored integer;
  previous_status text;
  flags text[] := '{}';
  verdict text := 'accepted';
begin
  if uid is null or not exists(select 1 from public.profiles where id=uid) then
    raise exception 'choose a display name before posting scores';
  end if;
  select better,min_value,max_value into r from public.score_rules where game=p_game;
  if not found or p_value is null or p_value<=0 then
    raise exception 'unknown game or invalid score';
  end if;
  -- Serialize one account/board, including retry after a lost response.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(uid::text || ':' || p_game,0));
  select value into prior from public.scores where user_id=uid and game=p_game;
  select status into previous_status from public.score_receipts
    where user_id=uid and game=p_game and value=p_value;
  if previous_status in ('accepted','rejected') then
    return jsonb_build_object('status',previous_status,'best',prior);
  end if;
  if p_value<r.min_value or p_value>r.max_value then
    verdict := 'pending';
    flags := array_append(flags,'outside_configured_bounds');
  else
    -- Shadow only: unusually large changes, never automatic fraud decisions.
    if prior is not null and ((r.better='high' and p_value::bigint>prior::bigint*5)
      or (r.better='low' and p_value::bigint*5<prior::bigint)) then
      flags := array_append(flags,'large_improvement');
    end if;
    if (select count(*) from (select 1 from public.score_submissions
      where user_id=uid and game=p_game and received_at>now()-interval '1 minute' limit 15) q)>=15 then
      flags := array_append(flags,'submission_burst');
    end if;
    -- Preserve current proven validation and atomic best-score semantics.
    stored := public.submit_score(p_game,p_value);
  end if;
  insert into public.score_receipts(user_id,game,value,status,flags)
    values(uid,p_game,p_value,verdict,flags)
    on conflict(user_id,game,value) do update set status=excluded.status,flags=excluded.flags
    where public.score_receipts.status='pending';
  return jsonb_build_object('status',verdict,'best',coalesce(stored,prior));
end;
$$;
revoke all on function public.submit_score(text,integer,boolean) from public,anon,authenticated;
grant execute on function public.submit_score(text,integer,boolean) to authenticated;

-- Admin-only decision. Approval is allowed for a documented bounds exception,
-- but does not loosen the rule for other users.
create or replace function public.review_score_receipt(p_user uuid,p_game text,p_value integer,p_approve boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare r record;
begin
  if p_approve is null then raise exception 'decision required'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text || ':' || p_game,0));
  select better into r from public.score_rules where game=p_game;
  if not found then raise exception 'unknown game'; end if;
  update public.score_receipts set status=case when p_approve then 'accepted' else 'rejected' end,reviewed_at=now()
    where user_id=p_user and game=p_game and value=p_value and status='pending';
  if not found then raise exception 'no pending receipt'; end if;
  if p_approve then
    insert into public.score_submissions(user_id,game,value) values(p_user,p_game,p_value);
    insert into public.scores as s(user_id,game,value,score,updated_at)
      values(p_user,p_game,p_value,p_value::double precision,now())
      on conflict(user_id,game) do update set
        value=case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end,
        score=(case when r.better='high' then greatest(s.value,excluded.value) else least(s.value,excluded.value) end)::double precision,
        updated_at=now();
  end if;
end;
$$;
revoke all on function public.review_score_receipt(uuid,text,integer,boolean) from public,anon,authenticated;
grant execute on function public.review_score_receipt(uuid,text,integer,boolean) to service_role;
grant insert,update on public.score_receipts to service_role;
