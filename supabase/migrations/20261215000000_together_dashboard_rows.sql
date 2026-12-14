-- Bored Together: the dashboard list sends the match, not its board.
--
-- bt_rpc('dashboard') is the most-called function in the project. It returned up
-- to 50 matches, each with its whole board state (chess, scrabble, risk and the
-- rest), and each rebuilt through match_json: a full state copy, the game's own
-- hidden-information view, chat that the caller then stripped, and three
-- profile/member lookups. Measured on production, one player's 113 matches hold
-- 111 kB of board state, so every dashboard read built and transferred tens of
-- kilobytes that the page never reads.
--
-- The page needs the match to draw its row, and the two duel scores to show a
-- run; it reads the board from 'match' when a game is opened. match_row is that
-- row. The dashboard projection is patched in place, so every later change to
-- the function body stays as it is.

create or replace function bored_together.match_row(m bored_together.matches, viewer uuid)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object(
  'id',m.id,'game',m.game,'mode',m.mode,'rules_version',m.rules_version,
  'p1',m.p1,'p2',m.p2,'source',m.source,'status',m.status,'turn_user',m.turn_user,
  'winner',m.winner,'reason',m.reason,'version',m.version,'rematch_of',m.rematch_of,
  'created_at',m.created_at,'updated_at',m.updated_at,'revealed_at',m.revealed_at,
  -- A duel's row is its scoreboard. Every other board is read when the game opens,
  -- and a hidden position stays hidden until the server hands it over there.
  'state',case when m.mode='duel' then jsonb_build_object('plays',coalesce((
    select jsonb_object_agg(e.key,e.value) from jsonb_each(coalesce(m.state,'{}'::jsonb)->'plays') e
    where m.status='completed' or e.key=(case when m.p1=viewer then '1' else '2' end)),'{}'::jsonb))
   else '{}'::jsonb end,
  'opponent',bored_together.person(case when m.p1=viewer then m.p2 else m.p1 end),
  'p1_handle',(select handle from public.profiles where id=m.p1),
  'p2_handle',(select handle from public.profiles where id=m.p2));
$$;

revoke all on function bored_together.match_row(bored_together.matches,uuid) from public,anon,authenticated;

do $patch$
declare definition text;
begin
  select pg_get_functiondef(to_regprocedure('bored_together.api(text,jsonb)')) into definition;
  if definition is null then
    raise exception 'bored_together.api(text,jsonb) is missing';
  end if;
  if position('bored_together.match_row(x,u)' in definition) = 0 then
    -- Production strips chat from a full match_json; a fresh database does not.
    if position('(bored_together.match_json(x,u)-''chat'') order by x.updated_at desc' in definition) > 0 then
      definition := replace(definition,
        '(bored_together.match_json(x,u)-''chat'') order by x.updated_at desc',
        'bored_together.match_row(x,u) order by x.updated_at desc');
    elsif position('(bored_together.match_json(x,u) order by x.updated_at desc' in definition) > 0 then
      definition := replace(definition,
        '(bored_together.match_json(x,u) order by x.updated_at desc',
        'bored_together.match_row(x,u) order by x.updated_at desc');
    else
      raise exception 'bored_together.api has an unrecognized dashboard projection';
    end if;
  end if;
  if position('match_json(x,u)' in definition) > 0 then
    raise exception 'the dashboard still builds full match rows';
  end if;
  execute definition;
end;
$patch$;

notify pgrst, 'reload schema';
