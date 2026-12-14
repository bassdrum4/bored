// Story Shelf notes, as a Bored Edge Function.
//
// Stories are the author's own work and never leave the browser for moderation.
// Notes are different: they are public text under someone else's story, so they
// take the path chat messages take. The account is verified, the text goes to
// OpenAI's moderation endpoint, and only a clean note is stored. A flagged note,
// a missing key or a failed call stores nothing.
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
const NOTE_MAX = 2000;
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

// Domain refusals (daily cap, missing story, signed out) are the player's to
// read. Anything else is our problem, so it stays a plain sentence.
async function store(account: string, story: string, text: string): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(SUPABASE_URL + '/rest/v1/rpc/story_shelf_note_store', {
      method: 'POST',
      headers: { apikey: SERVICE_KEY, authorization: 'Bearer ' + SERVICE_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ p_story: story, p_author: account, p_body: text }),
      signal: AbortSignal.timeout(8000)
    });
  } catch {
    throw new Error('Notes are unavailable right now.');
  }
  if (response.ok) return await response.json().catch(() => ({}));
  const data = await response.json().catch(() => null);
  if (['P0001', '42501', '22023', '53400', '23503'].includes(data?.code)) {
    const error = new Error(String(data.message || 'That note could not be saved.'));
    (error as Error & { permanent?: boolean }).permanent = true;
    throw error;
  }
  throw new Error('Notes are unavailable right now.');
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
  if (!account) return reply({ error: 'Sign in again to leave a note.' }, 401);
  if (!SUPABASE_URL || !SERVICE_KEY) return reply({ error: 'Notes are not configured yet.' }, 503);
  if (!OPENAI_KEY) return reply({ error: 'Notes are not moderated yet. An administrator must add OPENAI_API_KEY.' }, 503);

  let body: Record<string, unknown>;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return reply({ error: 'Request too large.' }, 413);
    body = text ? JSON.parse(text) : {};
  } catch {
    return reply({ error: 'Invalid request.' }, 400);
  }

  const story = typeof body.story === 'string' && UUID.test(body.story) ? body.story : '';
  const note = typeof body.text === 'string' ? body.text.trim() : '';
  if (!story) return reply({ error: 'That story is not here.' }, 400);
  if (!note || [...note].length > NOTE_MAX) return reply({ error: 'Write a note first.' }, 400);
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
    return reply({ error: 'Moderation is unavailable. The note was not posted.' }, 503);
  }
  if (flagged) return reply({ error: 'That note did not pass moderation.' }, 422);

  try {
    const saved = await store(account, story, note);
    return reply({ ok: true, id: saved?.id ? String(saved.id) : '', at: Number(saved?.at) || Date.now() });
  } catch (error) {
    const permanent = (error as Error & { permanent?: boolean }).permanent === true;
    return reply({ error: String((error as Error).message || 'Notes are unavailable right now.') }, permanent ? 422 : 503);
  }
});
