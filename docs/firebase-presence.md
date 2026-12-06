# Firebase presence rollout

Bored uses its own Spark project, `bored-arcade-live` (us-central1). Do not change DCchat or Wopr. Anonymous authentication and the deny-by-default RTDB rules have been deployed.

The optional frontend is intentionally disabled in `src/hub/presence-firebase-config.js`. The Supabase Edge Function `firebase-presence-token` has been deployed; it validates Bored sessions and requires two server-only secrets before issuing custom Firebase tokens.

## Finish configuration

1. Create a dedicated Firebase service-account signing credential for `bored-arcade-live`. Store its JSON only in the Supabase Edge Function secret `BORED_FIREBASE_SIGNER`. Never commit or send it in chat.
2. Set `BORED_FIREBASE_UID_SALT` to a stable, randomly generated 32-byte value encoded as 64 hex characters. Do not rotate this without migrating the opaque Firebase IDs and preferences.
3. Test signed-in and guest browsers: visible counts, deduplication across tabs, name visibility, opt-out across tabs, disconnect cleanup, and unauthenticated or foreign writes being denied. Test on the school network and with Firebase blocked; unrelated features must continue working. Verify request and bandwidth usage.
4. Enable `FIREBASE_PRESENCE_ENABLED` only after the live checks pass. Roll back by turning that flag off, not by restoring Supabase presence resolution.

Existing Supabase account data, Render chat, and the revoked old presence resolver remain unchanged. Firebase SDK uses HTTPS long polling; no recurring Supabase roster lookups or presence heartbeat writes. The Firebase free-tier simultaneous connection cap still applies per tab connection.

Local unit tests: `node --test tests/firebase-presence.test.mjs` (four passed); client syntax check passed. Firebase rules deployment succeeded. Live signed-in behavior, live permission tests, disconnect behavior, and school compatibility have not yet been verified.
