-- EvantheTester’s personal name effect, independent of invite tier and badges.
create or replace view public.recruiter_board with (security_invoker=false) as
 SELECT p.handle,
    count(r.credited_at)::integer AS credited,
        CASE
            WHEN p.id = ANY (ARRAY['cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid, 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid, 'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid, '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid, '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid, '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid, 'cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid]) THEN 3
            WHEN count(r.credited_at) >= 10 THEN 3
            WHEN count(r.credited_at) >= 5 THEN 2
            WHEN count(r.credited_at) = 0 THEN 0
            ELSE 1
        END AS tier,
        CASE
            WHEN p.id = 'a8f35531-4032-48ca-b501-cb214ec4df6f'::uuid THEN 'evan-glitch'::text
            WHEN p.id = 'cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid THEN 'detective'
            WHEN p.id = 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid THEN 'bo'::text
            WHEN p.id = 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid THEN 'penguin'::text
            ELSE NULL::text
        END AS style
   FROM public.profiles p
     LEFT JOIN public.recruits r ON r.inviter = p.id AND r.credited_at IS NOT NULL
  GROUP BY p.id, p.handle
 HAVING count(r.credited_at) > 0 OR p.id = 'a8f35531-4032-48ca-b501-cb214ec4df6f'::uuid OR (p.id = ANY (ARRAY['cf3d171e-ea8a-4783-bfe5-1c76bc9f8a3b'::uuid, 'cc308bd5-433f-46ca-b0b0-71cfd705161d'::uuid, 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6'::uuid, 'a1e5da08-be75-4686-9648-4c52298dcb21'::uuid, '8a7489f1-440c-4749-bccf-951c78d3395b'::uuid, '348e6a5a-07c3-4053-a033-fe86b878c9ca'::uuid, '96598389-8445-4304-a2ea-0c52b4908bb3'::uuid]));

update public.player_badge_collections set effect='personal' where user_id='a8f35531-4032-48ca-b501-cb214ec4df6f'::uuid;
