-- Founder personal name style; preserve referral counts and Prof Penguin.
create or replace view` allows, and the
--    view keeps its existing grants.
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                   'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid) then 3
     when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2 else 1 end as tier,
case when p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid then 'bo'
     when p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid then 'penguin' end::text as style
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                                          'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid);
