// Story Shelf comments, as a Bored Edge Function. (It kept the name it had when
// comments were called notes, so the deployed URL does not move.)
//
// Works are the author's own writing and never leave the browser for moderation.
// Comments are different: they are public text under someone else's work, so they
// take the path chat messages take. The account is verified, the text goes to
// OpenAI's moderation endpoint, and only a clean comment is stored. A flagged
// comment, a missing key or a failed call stores nothing.
//
// The body is { work, chapter?, parent?, id?, text }: a comment on a chapter (or
// on the whole work when chapter is missing), a reply to a top-level comment, or
// an edit of the account's own comment. The old { story, text } shape still
// works. Until the works migration is applied, a comment on a whole work falls
// back to the old one-note-per-reader store.
//
// The body { kind: 'bio', text } sets the account's author bio (500 characters at
// most) the same way: moderated first, stored by story_shelf_bio_store second.
// Clearing a bio needs no moderation and goes straight from the browser.
//
// This runs on Supabase, not on the presence server: the project already holds
// the account, and an Edge Function keeps the OpenAI key server-side. The key is
// a function secret named OPENAI_API_KEY; until an administrator adds it, notes
// are refused with a readable sentence and nothing is stored.
//
// The browser sends its own Supabase token. The platform checks its signature, so
// the `sub` in the payload is the account; that account is what the database
// function records, and a client cannot post as someone else.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOTE_MAX = 4000;
const BIO_MAX = 500;
const MAX_BODY = 16_384;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  'Cache-Control': 'no-store'
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const OPENAI_KEY = Deno.env.get('OPENAI_API_KEY') || '';

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' }
});

// The platform has already verified the signature, so the payload is data we can
// read. The account is the only thing taken from it.
function accountFrom(request: Request): string {
  const match = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') || '');
  const token = match?.[1]?.trim() || '';
  const parts = token.split('.');
  if (parts.length !== 3) return '';
  try {
    const padded = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(padded + '='.repeat((4 - padded.length % 4) % 4)));
    return UUID.test(payload?.sub || '') ? payload.sub : '';
  } catch {
    return '';
  }
}

// A modest in-memory guard per warm instance. The database caps are the real
// limit; this just stops a stuck retry loop from spending OpenAI calls.
const recent = new Map<string, { at: number; n: number }>();
function allowed(account: string): boolean {
  const now = Date.now(), old = recent.get(account);
  if (old && now - old.at < 60_000) {
    if (old.n >= 12) return false;
    old.n++;
    return true;
  }
  if (recent.size >= 2000) recent.delete(recent.keys().next().value as string);
  recent.set(account, { at: now, n: 1 });
  return true;
}

// Domain refusals (daily cap, missing work, signed out) are the player's to
// read. Anything else is our problem, so it stays a plain sentence.
type Target = { work: string; chapter: string | null; parent: string | null; id: string | null };

async function rpc(name: string, args: Record<string, unknown>): Promise<Response> {
  try {
    return await fetch(SUPABASE_URL + '/rest/v1/rpc/' + name, {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, authorization: 'Bearer ' + SERVICE_KEY, 'content-type': 'application/json' },
      body: JSON.stringify(args),
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    throw new Error('Comments are unavailable right now.');
  }
}

async function storeBio(account: string, text: string): Promise<void> {
  const response = await rpc('story_shelf_bio_store', { p_account: account, p_bio: text });
  if (response.ok) return;
  const data = await response.json().catch(() => null);
  if (data?.code === 'PGRST202' || response.status === 404) {
    console.log('story_shelf_bio_store is missing; it waits for sql/story_shelf_authors.sql');
    throw new Error('Author bios are not on the server yet.');
  }
  if (['P0001', '42501', '22023', '53400'].includes(data?.code)) {
    const error = new Error(String(data.message || 'That bio could not be saved.'));
    (error as Error & { permanent?: boolean }).permanent = true;
    throw error;
  }
  throw new Error('Bios are unavailable right now.');
}

async function store(account: string, target: Target, text: string): Promise<Record<string, unknown>> {
  let response = await rpc('story_shelf_comment_store', {
    p_work: target.work, p_chapter: target.chapter, p_parent: target.parent, p_id: target.id,
    p_author: account, p_body: text
  });
  let data = response.ok ? null : await response.json().catch(() => null);
  // Before the works migration there is only the old note store.
  if (!response.ok && (data?.code === 'PGRST202' || response.status === 404) && !target.chapter && !target.parent && !target.id) {
    console.log('story_shelf_comment_store is missing; storing as an old-style note');
    response = await rpc('story_shelf_note_store', { p_story: target.work, p_author: account, p_body: text });
    data = response.ok ? null : await response.json().catch(() => null);
  }
  if (response.ok) return await response.json().catch(() => ({}));
  if (['P0001', '42501', '22023', '53400', '23503'].includes(data?.code)) {
    const error = new Error(String(data.message || 'That comment could not be saved.'));
    (error as Error & { permanent?: boolean }).permanent = true;
    throw error;
  }
  throw new Error('Comments are unavailable right now.');
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  // A read-only health answer, so a missing secret is visible without an account.
  // It says only whether the pieces are configured, never what they are.
  if (request.method === 'GET') return reply({
    ok: true,
    moderation: Boolean(OPENAI_KEY),
    store: Boolean(SUPABASE_URL && SERVICE_KEY)
  });
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

  const account = accountFrom(request);
  if (!account) return reply({ error: 'Sign in again to comment.' }, 401);
  if (!SUPABASE_URL || !SERVICE_KEY) return reply({ error: 'Comments are not configured yet.' }, 503);
  if (!OPENAI_KEY) return reply({ error: 'Comments are not moderated yet. An administrator must add OPENAI_API_KEY.' }, 503);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return reply({ error: 'Request too large.' }, 413);
    body = text ? JSON.parse(text) : {};
  } catch {
    return reply({ error: 'Invalid request.' }, 400);
  }

  const bio = body.kind === 'bio';
  const uuid = (value: unknown) => (typeof value === 'string' && UUID.test(value) ? value : null);
  const target: Target = {
    work: uuid(body.work) || uuid(body.story) || '',
    chapter: uuid(body.chapter), parent: uuid(body.parent), id: uuid(body.id)
  };
  const note = typeof body.text === 'string' ? body.text.trim() : '';
  if (bio) {
    if (!note || [...note].length > BIO_MAX) return reply({ error: 'Write a bio of 500 characters at most.' }, 400);
  } else {
    if (!target.work) return reply({ error: 'That work is not here.' }, 400);
    if (!note || [...note].length > NOTE_MAX) return reply({ error: 'Write a comment first (4,000 characters at most).' }, 400);
  }
  if (!allowed(account)) return reply({ error: 'Slow down a little, then try again.' }, 429);

  let flagged: boolean;
  try {
    const moderation = await fetch('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + OPENAI_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: note }),
      signal: AbortSignal.timeout(8000)
    });
    if (!moderation.ok) throw new Error('moderation failed');
    const result = (await moderation.json())?.results?.[0];
    if (typeof result?.flagged !== 'boolean') throw new Error('moderation failed');
    flagged = result.flagged;
  } catch {
    return reply({ error: 'Moderation is unavailable. The ' + (bio ? 'bio was not saved.' : 'comment was not posted.') }, 503);
  }
  if (flagged) return reply({ error: bio ? 'That bio did not pass moderation.' : 'That comment did not pass moderation.' }, 422);

  if (bio) {
    try {
      await storeBio(account, note);
      return reply({ ok: true });
    } catch (error) {
      const permanent = (error as Error & { permanent?: boolean }).permanent === true;
      return reply({ error: String((error as Error).message || 'Bios are unavailable right now.') }, permanent ? 422 : 503);
    }
  }

  try {
    const saved = await store(account, target, note);
    return reply({ ok: true, id: saved?.id ? String(saved.id) : '', at: Number(saved?.at) || Date.now() });
  } catch (error) {
    const permanent = (error as Error & { permanent?: boolean }).permanent === true;
    return reply({ error: String((error as Error).message || 'Comments are unavailable right now.') }, permanent ? 422 : 503);
  }
});
