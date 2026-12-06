-- Register Marcus by his existing Bored profile, without granting site admin.
alter table bored_creator_private.accounts drop constraint if exists accounts_creator_check;
alter table bored_creator_private.accounts add constraint accounts_creator_check check (creator ~ '^[a-z0-9-]{1,40}$');
do $$
declare target uuid;
begin
 select id into strict target from public.profiles where handle='Ohio21';
 insert into bored_creator_private.accounts(creator,user_id) values('marcus',target)
 on conflict (creator) do nothing;
 if not exists(select 1 from bored_creator_private.accounts where creator='marcus' and user_id=target) then
   raise exception 'Marcus account does not match Ohio21';
 end if;
 insert into public.game_analytics_readers(user_id,game) values(target,'pinboard-agency') on conflict do nothing;
end $$;
insert into bored_creator_private.game_aliases(game,aliases) values('pinboard-agency',array['The Pinboard Agency','Pinboard Agency','Pinboard'])
on conflict(game) do update set aliases=array(select distinct unnest(bored_creator_private.game_aliases.aliases || excluded.aliases));
