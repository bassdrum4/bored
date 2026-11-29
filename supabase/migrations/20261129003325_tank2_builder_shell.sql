-- Keep historical rule-2 and ricochet replay compatibility; permit builder shots
-- in the live (rule-3) Tank 2 referee.
do $patch$
declare
 s text := pg_get_functiondef('bored_together.apply_move'::regproc);
 old_check text := 'if payload->>''weapon'' not in (''standard'',''heavy'',''cluster'',''mine'',''ricochet'') then raise exception ''Unknown weapon.''; end if;';
 new_check text := 'if payload->>''weapon'' not in (''standard'',''heavy'',''cluster'',''mine'',''ricochet'',''builder'') then raise exception ''Unknown weapon.''; end if;';
 start_at integer;
 tail text;
begin
 start_at := strpos(s, 'game_id=''tank2'' and rules=3');
 if start_at = 0 then raise exception 'Tank 2 live rules not found'; end if;
 tail := substr(s,start_at);
 if strpos(tail,new_check)>0 then return; end if;
 if strpos(tail,old_check)=0 then raise exception 'Tank 2 live weapon check not found'; end if;
 execute substr(s,1,start_at-1) || replace(tail,old_check,new_check);
end $patch$;

