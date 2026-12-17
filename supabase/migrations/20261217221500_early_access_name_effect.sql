-- Independently grant Early Access without consuming a badge slot or replacing a personal style.
alter table public.player_badge_collections add column early_access boolean not null default false;
alter table public.player_badge_collections drop constraint player_badge_collections_effect_check;
alter table public.player_badge_collections add constraint player_badge_collections_effect_check
  check (effect in ('auto','none','1','2','3','personal','gold','early-access')
    and (effect <> 'early-access' or early_access));

-- Patch the current RPCs in place, preserving existing badge eligibility and privileges.
do $migration$
declare
  original text;
  patched text;
begin
  original := pg_get_functiondef('public.my_badge_collection(text[],text)'::regprocedure);
  patched := replace(original, $old$new_effect not in ('auto','none','1','2','3','personal','gold')$old$,
    $new$new_effect not in ('auto','none','1','2','3','personal','gold','early-access')
     or (new_effect='early-access' and not collection.early_access)$new$);
  if patched = original then raise exception 'Unexpected badge collection validation'; end if;
  original := patched;
  patched := replace(original, $old$'style',personal_style)$old$, $new$'style',personal_style,'early_access',collection.early_access)$new$);
  if patched = original then raise exception 'Unexpected badge collection result'; end if;
  execute patched;

  original := pg_get_functiondef('public.badge_display_board()'::regprocedure);
  patched := replace(original, $old$case when coalesce(c.effect,'auto') in ('auto','gold') and c.supporter then 'gold'$old$,
    $new$case when c.effect='early-access' and c.early_access then 'early-access'
         when coalesce(c.effect,'auto') in ('auto','gold') and c.supporter then 'gold'$new$);
  if patched = original then raise exception 'Unexpected badge display style'; end if;
  original := patched;
  patched := replace(original, $old$b.equipped, 'supporter'=any(b.owned) as supporter$old$,
    $new$b.equipped, b.early_access, 'supporter'=any(b.owned) as supporter$new$);
  if patched = original then raise exception 'Unexpected badge display source'; end if;
  execute patched;
end $migration$;
