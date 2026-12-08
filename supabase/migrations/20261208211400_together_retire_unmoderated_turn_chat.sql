do $patch$
declare s text;
begin
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if strpos(s,$a$say_text text:=btrim(coalesce(args->>'say',''));$a$)>0 then
  execute replace(s,$a$say_text text:=btrim(coalesce(args->>'say',''));$a$,$a$say_text text:='';$a$);
 end if;
 s:=pg_get_functiondef('bored_together.match_json'::regproc);
 if strpos(s,$a$'chat',coalesce(m.chat,'[]'::jsonb),$a$)>0 then
  execute replace(s,$a$'chat',coalesce(m.chat,'[]'::jsonb),$a$,$a$'chat','[]'::jsonb,$a$);
 end if;
end $patch$;
