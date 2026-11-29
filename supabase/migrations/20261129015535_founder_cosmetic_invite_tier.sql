-- Founder cosmetic grant; actual credited referrals remain unchanged.
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid then 3 when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2 else 1 end as tier
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id='cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid;
