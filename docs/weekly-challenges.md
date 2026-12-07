# The Weekly

Five curated events cover December 2026. The first opens Monday November 30 in the evening and closes Monday December 7 at midnight. Subsequent
events open Monday and close the next Monday. The schedule is explicitly
versioned by event ID, in src/weekly.js and scripts/weekly-challenges.sql.

Only finished qualifying challenge-mode runs are ranked. A guest can practice;
authenticated players get a separate leaderboard and their own best. The card displays the current leaderboard, ordered by performance and
then the earliest achievement time, plus the previous week’s first-place result during the following week. Historical records remain in the database. Qualifying weekly bests also submit to their mapped ordinary leaderboard through the normal score receipt validator. Ordinary resume saves remain isolated. The RPC checks authentication, active event and score
bounds and only updates improved results. As with existing browser score
boards, client-reported gameplay is not cheat-proof.

For new events add the same immutable ID, window, direction and score limits to
both the client schedule and the database. Set regular_game to the matching score_rules game only if the score metric and conditions are comparable; leave it null otherwise. Do not modify a completed event.
No cron or reset job is required.
