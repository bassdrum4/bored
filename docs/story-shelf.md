# Story Shelf

A public library of stories, reached from its arcade card (`#story-shelf`). Players read without an account, and signed-in players start stories, add parts, and leave notes.

## What lives where

- `src/games/content/story-shelf.html` — the whole page: shelf, reader, editor, notes and report dialog.
- `src/hub/story-shelf-bridge.js` — the account. The page asks the hub; the hub calls Supabase. Notes go through the chat server instead, because that is the only place with the moderation key.
- `src/games/content/story-shelf/vendor/` — markdown-it, DOMPurify and Turndown, copied in because the site has no build step. If any of them fails to load, the reader shows plain text and paste keeps the plain text.
- `server/story-shelf.mjs` — `POST /story-feedback` on the existing `bored-presence` Render service.
- `supabase/migrations/20261214160000_story_shelf.sql` — tables and functions.

## Rules

- **Stories are not moderated.** They belong to their author and are only sent to Supabase. A reader reports a story, and an administrator decides.
- **Notes are moderated.** The server verifies the account, runs the note through `omni-moderation-latest`, and only then stores it with the server key. Flagged, failed or unconfigured moderation stores nothing. One note per reader per story; editing it updates the same row.
- **Size.** A part holds 250,000 characters, a story up to 2,500,000 (about 600 pages) across up to 200 parts. The list never carries story text, and the reader loads one part at a time.
- **No table access.** Every table denies `anon` and `authenticated`. Reads and writes go through `story_shelf_*` security-definer functions that return handles, never emails or account ids.

## Administrator work

Reports are read with `select public.story_shelf_reports_list();` while signed in as an analytics administrator, and a reported story or note is removed with `select public.story_shelf_admin_remove(p_story := '…');` or `p_note := '…'`. There is no button for this in the hub yet.

## Checks

- `node --test server/story-shelf.test.mjs` in `server/` (the Render build runs it).
- `npm run games:check` from the repository root.
- Open the card in the arcade and read the shelf; notes need a signed-in account and the Render service.
