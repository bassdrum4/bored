create or replace function public.bt_chat_allowed(room_id uuid, room_kind text)
returns boolean language sql stable security definer set search_path = '' as $$
 select auth.uid() is not null and
 case when room_kind = 'turn' then exists (
 select 1 from bored_together.matches m
 where m.id=room_id and m.status='active' and m.revealed_at is not null
 and auth.uid() in (m.p1,m.p2)
 and not exists (select 1 from bored_together.blocks b where (b.blocker=m.p1 and b.blocked=m.p2) or (b.blocker=m.p2 and b.blocked=m.p1))
 ) when room_kind='live' then exists (
 select 1 from bored_live.games g join bored_live.seats s on s.game_id=g.id
 where g.id=room_id and g.status in ('lobby','active') and s.user_id=auth.uid() and s.state in ('joined','ready')
 and not exists (select 1 from bored_live.seats o join bored_together.blocks b on (b.blocker=auth.uid() and b.blocked=o.user_id) or (b.blocked=auth.uid() and b.blocker=o.user_id) where o.game_id=g.id and o.state in ('joined','ready'))
 ) else false end;
$$;
revoke all on function public.bt_chat_allowed(uuid,text) from public,anon;
grant execute on function public.bt_chat_allowed(uuid,text) to authenticated;
