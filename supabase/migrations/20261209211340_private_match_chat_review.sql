create table if not exists bored_chat.match_review_jobs (
 id uuid primary key default gen_random_uuid(),
 created_at timestamptz not null default now(),
 state text not null default 'pending' check(state in ('pending','running','complete','failed')),
 result jsonb
);
alter table bored_chat.match_review_jobs enable row level security;
revoke all on bored_chat.match_review_jobs from public,anon,authenticated,service_role;
create or replace function public.bored_match_review_claim(job_id uuid) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $$
declare claimed uuid;
begin
 update bored_chat.match_review_jobs set state='running'
 where id=job_id and state='pending' and created_at>now()-interval '5 minutes' returning id into claimed;
 if claimed is null then return null; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object('room',room,'game',game)),'[]'::jsonb) from (
 select 'turn_'||id::text as room,game from bored_together.matches
 union all select 'live_'||id::text as room,game from bored_live.games
 ) r);
end $$;
revoke all on function public.bored_match_review_claim(uuid) from public,anon,authenticated;
grant execute on function public.bored_match_review_claim(uuid) to service_role;
create or replace function public.bored_match_review_finish(job_id uuid, outcome jsonb, succeeded boolean) returns boolean
language plpgsql security definer set search_path = pg_catalog as $$
begin
 update bored_chat.match_review_jobs set state=case when succeeded then 'complete' else 'failed' end,result=outcome
 where id=job_id and state='running' and created_at>now()-interval '5 minutes';
 return found;
end $$;
revoke all on function public.bored_match_review_finish(uuid,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.bored_match_review_finish(uuid,jsonb,boolean) to service_role;
create or replace function bored_chat.request_match_review() returns uuid
language plpgsql security invoker set search_path=pg_catalog as $$
declare job uuid;
begin
 delete from bored_chat.match_review_jobs where created_at<now()-interval '15 minutes';
 if exists(select 1 from bored_chat.match_review_jobs where created_at>now()-interval '5 minutes' and state in ('pending','running')) then raise exception 'Review already running'; end if;
 insert into bored_chat.match_review_jobs default values returning id into job;
 perform net.http_post(url:='https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/match-chat-review',body:=jsonb_build_object('job',job),timeout_milliseconds:=120000);
 return job;
end $$;
revoke all on function bored_chat.request_match_review() from public,anon,authenticated,service_role;
do $ begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.schedule('bored-match-review-expiry','*/5 * * * *','delete from bored_chat.match_review_jobs where created_at < now() - interval ''15 minutes''');
 end if;
end $;
