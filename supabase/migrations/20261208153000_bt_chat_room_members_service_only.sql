create or replace function public.bt_chat_room_members(room_id uuid, room_kind text)
returns jsonb language sql stable security definer set search_path='' as $$
 select case when room_kind='turn' then coalesce((select jsonb_build_array(p1,p2) from bored_together.matches where id=room_id),'[]'::jsonb)
 when room_kind='live' then coalesce((select jsonb_agg(distinct user_id) from bored_live.seats where game_id=room_id and user_id is not null),'[]'::jsonb)
 else '[]'::jsonb end;
$$;
revoke all on function public.bt_chat_room_members(uuid,text) from public,anon,authenticated;
grant execute on function public.bt_chat_room_members(uuid,text) to service_role;
