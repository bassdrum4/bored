-- Old scores encode the highest won level and that level's stars.
-- Keep the observed per-level bests; never invent stars from missing history.
-- Returning players restore their exact cumulative total from their game save.
begin;
do $$
begin
  if to_regclass('public.score_rules') is null then return; end if;
  if not exists (select 1 from public.score_rules where game='thornfjord'
    and label='Highest campaign level won, then stars (1–15)') then return; end if;
  with observations as (
    select user_id, value from public.scores where game='thornfjord'
    union
    select user_id, value from public.score_submissions where game='thornfjord'
  ), per_level as (
    select user_id, (value-1)/3 as level, max((value-1)%3+1) as stars
    from observations where value between 1 and 15 group by 1,2
  ), totals as (
    select user_id, sum(stars)::integer as stars from per_level group by 1
  )
  update public.scores s set value=t.stars, score=t.stars::double precision
  from totals t where s.game='thornfjord' and s.user_id=t.user_id
    and s.value is distinct from t.stars;
  -- Receipts are keyed by the old encoding. Keep the historical submissions
  -- but let the new metric submit a value that happened to have the same number.
  delete from public.score_receipts where game='thornfjord';
  update public.score_rules set label='Total campaign stars (1–15)'
    where game='thornfjord';
end $$;
commit;
