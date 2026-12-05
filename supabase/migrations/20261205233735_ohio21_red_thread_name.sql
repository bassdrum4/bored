-- Ohio21's personal name effect. Preserve genuine invite tiers and all collectible selections.
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                   'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                   'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                   '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                   '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                   '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid) then 3
     when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2
     when count(r.credited_at)=0 then 0 else 1 end as tier,
case when p.id = 'cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid then 'detective'
     when p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid then 'bo'
     when p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid then 'penguin'
     when p.id in ('348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                   '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid) then 'gold' end::text as style
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id in ('cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid,
                                          'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                                          'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                                          'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                                          '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                                          '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                                          '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid);
