-- Presence is off for now. The hub no longer loads it, but a browser with the
-- page cached for another ten minutes would keep resolving online tickets, and
-- that resolve is the load that saturates REST: every client decrypts and
-- re-verifies up to 300 tickets a few times a minute. Revoke the public RPC so
-- those stale pages fail cheaply instead. Re-grant it when presence returns.
revoke execute on function public.bored_presence_v2(text, jsonb) from public, anon, authenticated;
