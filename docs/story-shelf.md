# Story Shelf

A public library of stories, reached from its arcade card (`#story-shelf`). Players read without an account, and signed-in players start stories, add parts, and leave notes.

## What lives where

- `src/games/content/story-shelf.html` — the whole page: shelf, reader, editor, notes and report dialog.
- `src/hub/story-shelf-bridge.js` — the account. The page asks the hub; the hub calls Supabase. Notes go through the Edge Function instead, because that is where the moderation key lives.
- `src/games/content/story-shelf/vendor/` — markdown-it, DOMPurify and Turndown, copied in because the site has no build step. If any of them fails to load, the reader shows plain text and paste keeps the plain text.
- `supabase/functions/story-notes/index.ts` — the moderated note endpoint, deployed in the Bored Supabase project.
- `supabase/migrations/20261214160000_story_shelf.sql` — tables and functions.

## Rules

- **Stories are not moderated.** They belong to their author and go straight to Supabase. A reader reports a story, and an administrator decides.
- **Notes are moderated.** The Edge Function reads the account from the verified token, runs the note through `omni-moderation-latest`, and only then stores it with the server key. Flagged, failed or unconfigured moderation stores nothing. One note per reader per story; editing it updates the same row.
- **Size.** One text box holds a whole book. On save, text longer than 250,000 characters is cut into parts at blank lines, in order, and the writer is told how many parts it will become. A story holds 2,500,000 characters (about 600 pages) across up to 200 parts. The shelf never carries story text, and the reader loads one part at a time.
- **No table access.** Every table denies `anon` and `authenticated`. Reads and writes go through `story_shelf_*` security-definer functions that return handles, never emails or account ids.

## One-time setup for notes

The function needs an OpenAI key as a Supabase secret. Add `OPENAI_API_KEY` in the dashboard (Project Settings → Edge Functions → Secrets) or run `supabase secrets set OPENAI_API_KEY=…`. Until then every note is refused with "Notes are not moderated yet", and nothing is stored. No redeploy is needed after adding the secret.

## Moderators and administrator work

The Story Shelf has its own moderator position. A row in `public.story_shelf_moderators` lets an account see the **Moderation** button on the shelf, read reports and remove a reported work or comment. Analytics administrators can do the same. The roster is private and has no client access.

To change the roster, insert or delete the account's profile id in `public.story_shelf_moderators`. The same actions also work from SQL: read reports with `select public.story_shelf_reports_list();`, and remove a reported story, note or comment with `select public.story_shelf_admin_remove(p_story := '…');`, `p_note := '…'` or `p_comment := '…'`.

## Checks

- `npm run games:check` from the repository root.
- Open the card in the arcade and read the shelf; notes need a signed-in account and the `OPENAI_API_KEY` secret.
