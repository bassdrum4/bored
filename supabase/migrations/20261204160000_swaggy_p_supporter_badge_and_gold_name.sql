-- Supporter: the second hand-granted Supporter badge and gold name
-- (Swaggy-P, 96598389-…), matching Sssssssnakes' grant in
-- 20261201154500_supporter_badge_and_gold_name.sql.
--
-- Nothing in my_badge_collection() earns 'supporter': it only ever arrives by
-- an admin writing the row here, so the badge stays in owned until then. To
-- grant another supporter, add their id below and run the same insert.

-- 1. The public cosmetic board gains Swaggy-P: tier 3 like the other hand
--    grants, and the gold style that name-badges.css draws. Every existing
--    grant is preserved (the founder's 'bo', Prof Penguin's 'penguin',
--    Sssssssnakes' gold, and the two tier grants with no style of their own).
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                   'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                   'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                   '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                   '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                   '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid) then 3
     when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2 else 1 end as tier,
case when p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid then 'bo'
     when p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid then 'penguin'
     when p.id in ('348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                   '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid) then 'gold' end::text as style
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                                          'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                                          'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                                          '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                                          '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid,
                                          '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid);

-- 2. Grant the badge to Swaggy-P. Idempotent: no duplicate, an existing row
--    keeps its other badges, and a full two-slot row keeps its two rather than
--    overflowing the equipped constraint.
insert into public.player_badge_collections (user_id, owned, equipped)
values ('96598389-8445-4304-a2ea-0c52b4908bb3'::uuid, array['supporter'], array['supporter'])
on conflict (user_id) do update set
  owned = (select coalesce(array_agg(distinct v order by v), '{}'::text[])
           from unnest(public.player_badge_collections.owned || array['supporter']) v),
  equipped = case when cardinality(public.player_badge_collections.equipped) >= 2
                  then public.player_badge_collections.equipped
                  else (select coalesce(array_agg(distinct v order by v), '{}'::text[])
                        from unnest(public.player_badge_collections.equipped || array['supporter']) v) end;
