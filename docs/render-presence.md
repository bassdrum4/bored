# Render presence deployment

This service owns only the online roster. GitHub Pages still hosts games and Supabase
still owns account/profile data and persistent account privacy preferences.

1. In Render, choose **New → Blueprint**, connect the GitHub repository
   `bassdrum4/bored`, choose branch `main`, and apply the root `render.yaml`.
   It creates one free web service called `bored-presence` with root `server`.
   No paid database, disks or secret service-role key are required.
2. Wait for the deployment to become Live. Copy the actual HTTPS URL from the
   service dashboard (do not guess the hostname). Open `<that URL>/health`
   and check that it returns `{"ok":true,"service":"bored-presence","version":1}`.
3. Set `PRESENCE_ORIGIN` in `src/hub/presence-endpoint.js` to that exact origin
   (e.g. `https://your-service.onrender.com`); commit to main. The Pages
   deployment picks it up. Never point it at a service you don't control:
   the service receives Supabase access tokens over TLS to verify named accounts.
4. Verify the roster in two browsers (guest and signed-in), opt-out on both,
   and disconnect/reconnect. Check Render logs and metrics before calling the
   migration complete. An unreachable service does not stop Bored from loading or
   playing games: once the host has delivered nothing for 45 seconds (well past a
   cold start, so a waking instance is not mistaken for a block) the page hands the
   Online panel to the Supabase Realtime client in `src/hub/presence.js`, which uses
   the same `bored_presence_v2` tickets over `*.supabase.co` and draws names through
   `addMedal` so badges and name styles stay. While that client owns the panel, a
   probe every 30 seconds asks the presence host again and hands the panel back to
   Render, mention markers and arena counts included, as soon as it answers with a
   CORS-valid response. Chat, mentions and the arena stay on Render and are simply
   unavailable while it is blocked.

If creating a Web Service manually instead of a Blueprint:
- Root Directory: `server`, runtime: Node, instance: Free.
- Build: `npm install --omit=dev --ignore-scripts --no-audit --no-fund && npm test`.
- Start: `npm start`, health check: `/health`.
- Node 22, Supabase URL/publishable key as in `render.yaml`. No service-role key.
- Automatic deploys only when files under `server/` change.

## HTTP event transport

New clients use POST /presence/events with an authenticated fetch SSE stream first.
JWTs are sent only in the HTTPS request body, never in URLs. An initial snapshot
contains aggregate counts, and names only for a signed-in user with the dropdown
open. Count/roster changes are batched by the shared five-second dispatcher.
SSE keepalives are sent every 25 seconds; streams renew at most every 24 minutes
(or before token expiry), and the reconnect is jittered so a roomful of tabs does
not return at the same instant. Opening or closing chat (or the Online panel)
sends a `watch` toggle on the stream the tab already holds instead of reconnecting,
so the roster stays fresh without dropping the cursor or the counts; a server that
does not know the mode answers 400 and the client reconnects as before. If the initial stream or subsequent streaming fails,
the page switches to long polling: one request held for up to 25 seconds, returned
early on a changed snapshot. No WebSocket attempts from new clients.

The same in-memory roster deduplicates accounts and guest browser IDs across
transports. A per-tab session identifies a connection; abandoned sessions expire
after approximately 90–95 seconds. Explicit leave is best effort on page exit.
Account verification is cached for at most 24 minutes and never past JWT expiry.
An account opt-out persists in Supabase and invalidates live Render sessions;
if delivery fails, periodic verification provides a fallback. A failed preference read
is retried with backoff (and when the tab becomes visible) instead of leaving the Online
panel stuck on "Connecting…" until a reload. No guest database
traffic or per-event writes. The old /ws and /presence endpoints remain for
cached clients during rollout; no changes to game realtime or Bored Together.

Tests: npm test in server/ includes HTTP transport tests with a local HTTP server.
Validate SSE and fallback on the embedded school network, and check Render
bandwidth and Supabase RPC traffic before extending this protocol to chat.
