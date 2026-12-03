# Leaderboard score receipts and review

New submissions go through `submit_score` and receive an accepted, pending, or rejected receipt. The same server logic handles old clients. Only accepted scores update the public leaderboard. The account's better value remains atomic.

- Existing configured bounds are not treated as proof of cheating: exceptional scores are retained pending review.
- The one explicit impossibility rule is a Wordle score above six guesses. It is retained but rejected.
- Fivefold improvements, bursts, and top-three candidates are shadow flags; they do not prevent posting or ban users. Trackmania pace is not inferred from its points.
- Keep shadow rules non-enforcing for at least seven days; review results and validate against real gameplay before any enforcement change.
- Review records by account and game; never treat absent telemetry or a shadow flag as proof. Historic rejected scores that were discarded before this rollout may be recoverable only from a player's browser or other evidence.
- A dropped response is safe to retry: receipts are unique by account, game, and value. The current local best and strongest exceptional candidate survive a normal refresh. This is not server-authoritative replay verification.

## Owner review (Supabase SQL editor)
Read-only queue, with account handles:

```sql
select p.handle, r.user_id, r.game, r.value, r.status, r.flags,
       r.received_at, r.reviewed_at
from public.score_receipts r join public.profiles p on p.id=r.user_id
where r.status='pending' or cardinality(r.flags)>0
order by (r.status='pending') desc, r.received_at desc
limit 100;
```

After checking actual game rules and evidence, approve a pending score with
`public.review_score_receipt(user_uuid, game, value, true)`, or reject it with
`false`. This is restricted to the database/service role, not browser clients.
Approval writes the score atomically and never weakens the game's rules for others.
Keep an independent record of the evidence for a manual decision.

## Audit notes
The previous browser applied score bounds before saving a candidate and at sync;
the old database function raised on out-of-range values before inserting its
submission ledger. An ordinary RPC failure could stop syncing unrelated games.
The Risk client allows one turn while the current DB rule starts at three;
this is a reviewable exception, not grounds to assume cheating. The
Ballistic Chickens registry's maximum differs from the live rule; do not tighten
it without confirming the actual game scale. No old player records are changed
by this rollout.
