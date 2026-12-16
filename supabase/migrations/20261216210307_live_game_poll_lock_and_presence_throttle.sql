-- Avoid serializing non-mutating live game reads behind game-row locks.
DO $migration$
DECLARE d text; old text := 'select * into g from bored_live.games where id=gid for update;';
BEGIN
 SELECT pg_get_functiondef('bored_live.api(text,jsonb)'::regprocedure) INTO d;
 IF strpos(d, 'if action in (''sync'',''heartbeat'',''game'',''load'') then') = 0 THEN
  IF (length(d)-length(replace(d,old,'')))/length(old) <> 1 THEN
   RAISE EXCEPTION 'Unexpected bored_live.api definition; refusing to patch';
  END IF;
  d := replace(d, old, $patch$if action in ('sync','heartbeat','game','load') then
   select * into g from bored_live.games where id=gid;
  else
   select * into g from bored_live.games where id=gid for update;
  end if;$patch$);
  old := 'where game_id=gid and seq>after_seq order by seq limit lim';
  IF (length(d)-length(replace(d,old,'')))/length(old) <> 1 THEN
   RAISE EXCEPTION 'Unexpected sync action query; refusing to patch';
  END IF;
  d := replace(d, old, 'where game_id=gid and seq>after_seq and seq<=g.head order by seq limit lim');
  EXECUTE d;
 END IF;
END $migration$;

-- Keep the existing 25-second online threshold; avoid repeated writes in a 10-second window.
CREATE OR REPLACE FUNCTION bored_live.touch(gid uuid, u uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
 insert into bored_live.presence(game_id,user_id)
 select gid,u where not exists (
  select 1 from bored_live.presence p where p.game_id=gid and p.user_id=u
   and p.seen_at > now()-interval '10 seconds'
 )
 on conflict(game_id,user_id) do update set seen_at=now(),
  joined_at=case when bored_live.presence.seen_at < now()-interval '25 seconds' then now() else bored_live.presence.joined_at end
 where bored_live.presence.seen_at <= now()-interval '10 seconds';
$function$;
