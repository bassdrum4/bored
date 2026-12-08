begin;
-- Match chat is not live. A message written during a turn is saved with that
-- turn's move, in the same request, so the other player reads it when the
-- board comes back to them. Forty messages per match, oldest dropped.
alter table bored_together.matches add column if not exists chat jsonb not null default '[]'::jsonb;

-- The match projection carries the conversation; the list projection below drops it.
do $patch$
declare s text;
 old text:=$q$'reason',m.reason,'version',m.version,$q$;
begin
 s:=pg_get_functiondef('bored_together.match_json'::regproc);
 if strpos(s,old)=0 then raise exception 'Match projection anchor missing'; end if;
 execute replace(s,old,$q$'reason',m.reason,'chat',coalesce(m.chat,'[]'::jsonb),'version',m.version,$q$);
end $patch$;

do $patch$
declare s text;
 old text:=$q$   update bored_together.matches set state=transition->'state',turn_user=case when coalesce((transition->>'keepTurn')::boolean,false) then u else other end,version=version+1,updated_at=now() where id=mid;$q$;
 add text;
begin
 s:=pg_get_functiondef('bored_together.api'::regproc);
 if strpos(s,old)=0 then raise exception 'Match move anchor missing'; end if;
 add:=$q$
 declare
  say_text text:=btrim(coalesce(args->>'say',''));
  say_handle text;
  chat_next jsonb;
  chat_len integer;
 begin
  if length(say_text)>280 then raise exception 'Keep the match message under 280 characters.'; end if;
  if say_text<>'' then
   select p.handle into say_handle from public.profiles p where p.id=u;
   chat_next:=coalesce(m.chat,'[]'::jsonb)||jsonb_build_array(jsonb_build_object(
    'seat',case when u=m.p1 then 1 else 2 end,
    'handle',coalesce(say_handle,'Player'),'text',say_text,'at',now()));
   chat_len:=jsonb_array_length(chat_next);
   if chat_len>40 then
    select coalesce(jsonb_agg(value order by ord),'[]'::jsonb) into chat_next
    from jsonb_array_elements(chat_next) with ordinality where ord>chat_len-40;
   end if;
   update bored_together.matches set chat=chat_next where id=mid;
  end if;
 end;$q$;
 execute replace(s,old,old||add);
 -- The list stays light: chat travels with the match when it is opened.
 s:=pg_get_functiondef('bored_together.api'::regproc);
 s:=replace(s,'jsonb_agg(bored_together.match_json(x,u) order by x.updated_at desc)',
  'jsonb_agg((bored_together.match_json(x,u)-''chat'') order by x.updated_at desc)');
 execute s;
end $patch$;
notify pgrst,'reload schema';
commit;
