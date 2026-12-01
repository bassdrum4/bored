-- Supporter: the one collectible badge an admin grants by hand, and the gold
-- name that marks three months of backing (Sssssssnakes, 348e6a5a-…).
--
-- Nothing in my_badge_collection() earns 'supporter': the function only unions
-- achievements it can prove, so the badge stays in owned until an admin writes
-- it there. To grant another supporter, run the same insert for their profile id.

-- 1. The whole catalog has to fit in one collection: eleven badges now, so the
--    old ten-badge cap gives way to a cap with room for further hand grants.
alter table public.player_badge_collections
  drop constraint if exists player_badge_collections_owned_check;
alter table public.player_badge_collections
  add constraint player_badge_collections_owned_check check (cardinality(owned) <= 16);

-- 2. The public cosmetic board gains the gold style. Every existing grant is
--    preserved: the founder's 'bo', Prof Penguin's 'penguin', and the two tier
--    grants that carry no style of their own.
create or replace view public.recruiter_board with (security_invoker = false) as
select p.handle, count(r.credited_at)::integer as credited,
case when p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                   'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                   'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                   '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                   '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid) then 3
     when count(r.credited_at)>=10 then 3 when count(r.credited_at)>=5 then 2 else 1 end as tier,
case when p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid then 'bo'
     when p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid then 'penguin'
     when p.id = '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid then 'gold' end::text as style
from public.profiles p left join public.recruits r on r.inviter=p.id and r.credited_at is not null
group by p.id,p.handle
having count(r.credited_at)>0 or p.id in ('cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid,
                                          'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid,
                                          'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid,
                                          '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid,
                                          '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid);

-- 3. Grant and equip the badge for Sssssssnakes. Idempotent: no duplicate, an
--    existing row keeps its other badges, and a full two-slot row keeps its two
--    rather than overflowing the equipped constraint.
insert into public.player_badge_collections (user_id, owned, equipped)
values ('348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid, array['supporter'], array['supporter'])
on conflict (user_id) do update set
  owned = (select coalesce(array_agg(distinct v order by v), '{}'::text[])
           from unnest(public.player_badge_collections.owned || array['supporter']) v),
  equipped = case when cardinality(public.player_badge_collections.equipped) >= 2
                  then public.player_badge_collections.equipped
                  else (select coalesce(array_agg(distinct v order by v), '{}'::text[])
                        from unnest(public.player_badge_collections.equipped || array['supporter']) v) end;
