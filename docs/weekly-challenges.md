# The Weekly

Five curated events cover December 2026. The first opens Tuesday December 1 at
midnight Detroit time and closes Monday December 7 at midnight. Subsequent
events open Monday and close the next Monday. The schedule is explicitly
versioned by event ID, in src/weekly.js and scripts/weekly-challenges.sql.

Only finished qualifying challenge-mode runs are ranked. A guest can practice;
authenticated players get a separate leaderboard and their own best. Old
leaderboards remain readable, with results ordered by performance and then
the earliest achievement time. No ordinary score or resume save should be
written in weekly mode. The RPC checks authentication, active event and score
bounds and only updates improved results. As with existing browser score
boards, client-reported gameplay is not cheat-proof.

For new events add the same immutable ID, window, direction and score limits to
both the client schedule and the database. Do not modify a completed event.
No cron or reset job is required.
