# Bored global chat

Chat is a single, public, text-only room. Guests can read, verified accounts can send. No ordinary messages are stored in Supabase. Render keeps up to 200 messages for at most 24 hours, and reconnects retrieve at most 50 messages. Restarting the server clears history. Chat subscribes only when the panel is open; it uses its own on-demand SSE/long-poll request on the existing Render service so opting out of presence does not opt a user out of chat. No WebSockets, typing indicators or media uploads. Case-insensitive @display-name mentions notify participating online accounts through their existing presence stream; the red dot clears on opening chat and read state is browser-local. No extra polling, database writes or offline delivery. The latest mention marker is bounded, in-memory, and expires after 24 hours or a server restart.

## Opening hours

Chat is closed on weekdays (Monday to Friday) from 7:40 AM to 3:25 PM `America/Detroit`; weekends stay open all day. The Chat toggle stays visible but disabled and says when chat opens, and the panel cannot be opened meanwhile. At 3:25 PM it re-enables on its own without a reload, and it closes the panel and disables the toggle again at 7:40 AM. The schedule is `src/hub/chat-hours.js` and is enforced in the browser, so it gates the panel rather than the server; the chat server itself is unchanged.

## Deploy and enable

1. Apply `scripts/site-chat.sql` to the Bored Supabase project if the migration is not already applied.
2. In the existing bored-presence Render service, add secret environment variables `OPENAI_API_KEY` (prefer a restricted project key with permission for the moderation endpoint only) and `SUPABASE_SECRET_KEY` (modern `sb_secret_...` key; create a dedicated `bored-render` secret in Supabase Settings → API Keys). Never put these values in GitHub or the browser. The secret credential is privileged; restrict access to Render's environment. Chat cannot function without both. Remove any obsolete `SUPABASE_SERVICE_ROLE_KEY` environment variable after migrating this service. The backend sends the new secret only in the `apikey` header; signed-in user JWTs still use their separate bearer authentication.
3. Redeploy. In Bored, sign in with an existing analytics administrator account, open Chat, and choose Enable chat. It defaults to disabled in the database. Test with a separate signed-in account before public rollout.
4. Verify school-network SSE and long-poll fallback; verify reports and the kill switch. OpenAI's moderation endpoint uses `omni-moderation-latest` and is free, subject to account rate limits. API failures, rejected moderation results and missing credentials prevent sending. No text generation endpoint is used.

## Moderation and privacy

Only message text is submitted to OpenAI. Local checks block common profanity, links and contact details; they are imperfect. Users should not share personal information. Settings discloses automated moderation. There are report, reply, admin deletion, 10-minute mute and 24-hour ban controls. A report saves the server's canonical message snapshot, not arbitrary client text. Reports are available to authorized administrators for 30 days; expired report records are deleted on the next report. The admin check uses the existing `my_analytics_access` RPC. State and bans are cached for up to one minute, and normal messages do not create database rows. All public database access to the chat moderation tables is denied.

Before enabling for a school audience, confirm applicable school rules and consent/privacy requirements and establish a human moderation procedure. AI moderation is not a substitute for human review.

The mention picker uses the existing online roster when chat is open. It filters locally as the user types and supports mouse, touch and keyboard selection. No per-keystroke network requests are made.

Consecutive messages from the same author within two minutes are visually grouped, except replies. Signed-in authors can delete their own messages; the server verifies ownership and broadcasts deletion, while previously submitted reports remain. Replies use the existing mention marker and red dot (no self-notification). Successful reports set a separate, admin-only presence marker; viewing Reports clears it locally. Admin status is verified and cached with presence authentication. Report records remain in Supabase; one startup read restores the latest report marker, and closed-chat delivery uses participating presence. No extra polling or ordinary-message database writes.

Chat is available during a game via the game menu or Ctrl+B (Cmd+B on macOS). The hub forwards the shortcut from injected game documents and same-origin external frames. Cross-origin external frames cannot forward keyboard input; use the game menu. The chat panel moves into the hub fullscreen container and mention/reply notifications offer a Reply action. The existing chat-hours restriction and on-demand connection are unchanged.

Opening chat (including Ctrl+B and notification replies) asks supported solo games to pause through their own native pause hooks. Currently Snake, Tetris, Asteroids, Qbert, Squaretato, Transit Chaos and Trackbound support this. Players resume manually after closing chat, so games never unexpectedly resume. Live/multiplayer and unsupported games are left running; no timers are intercepted.
