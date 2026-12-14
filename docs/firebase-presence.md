# Firebase presence rollout

Bored uses its own Spark project, `bored-arcade-live` (us-central1). Do not change DCchat or Wopr. Anonymous authentication and the deny-by-default RTDB rules are deployed. The Supabase Edge Function `firebase-presence-token` validates Bored sessions and signs custom tokens with the configured server-only signer and stable UID salt.

Presence uses HTTPS long polling; no recurring Supabase roster lookups or presence heartbeat writes. Existing Supabase account data, Render chat, and the revoked old presence resolver remain unchanged. The Firebase free-tier simultaneous connection cap applies per tab connection, even when the displayed count deduplicates tabs.

## Configuration and rollback

- Never commit or send the `BORED_FIREBASE_SIGNER` secret.
- Keep `BORED_FIREBASE_UID_SALT` stable; rotating it requires migration of opaque IDs and privacy preferences.
- To disable presence, set `FIREBASE_PRESENCE_ENABLED` to false in `src/hub/presence-firebase-config.js`. Do not restore Supabase presence resolution.

## Owner editing (analytics page)

The Firebase tab on `src/analytics.html` reads and writes the presence tree through the Edge Function `firebase-presence-admin`. That function checks the caller's own `analytics_admins` row with the caller's token, then uses the `BORED_FIREBASE_SIGNER` service account. The browser never holds a Firebase credential.

- Only `presence` and its descendants are reachable. Values must stay `true`, `false` or a short string, so a typo cannot corrupt the roster shape.
- Deleting `presence/guests` clears markers left by tabs that closed badly. The next guest page load writes a marker again, so this is safe at any time; guests who are online at that moment drop out of the count until they reload.
- Do not delete `presence/preferences` for signed-in accounts: that is their "appear offline" choice. `presence/accounts` and `presence/names` rebuild on the next publish.
- A tab that becomes visible again publishes a fresh session id and removes its own previous marker, so one browser never leaves a second entry behind.

## Verification

Four local unit tests and client syntax validation passed. Before enabling, the client was exercised in isolated Chromium browser contexts against the real Firebase database and Supabase token bridge, with the staged source served at the production origin: guest counts, same-browser deduplication, guest cross-tab opt-out, count removal, guest name-read denial, signed-in token exchange and verified name roster, and persisted signed-in opt-out after reload. Test account data was removed from Supabase and its Firebase preference was removed. The school network and long-term capacity remain to be verified.
