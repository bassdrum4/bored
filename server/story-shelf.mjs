// Story Shelf notes.
//
// Stories are the author's own work and never leave the browser for moderation.
// Notes are different: they are public text under someone else's story, so they
// take exactly the path chat messages take. The account is verified, the text
// goes to OpenAI's moderation endpoint, and only a clean note is stored. A
// flagged note, a missing key or a failed call stores nothing.
//
// The server key never leaves Render. The browser sends its own Supabase token,
// which is used only to learn the account id; that id is what the database
// function records, so a client cannot post as someone else.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NOTE_MAX = 2000;

export function createStoryShelf({
  verify,
  reply,
  readBody,
  origins,
  source,
  moderateText,
  supabaseUrl,
  secretKey = process.env.SUPABASE_SECRET_KEY,
  fetcher = fetch,
  waitMs = 15000
}) {
  const ipRates = new Map(), accountRates = new Map();
  const configured = Boolean(secretKey && /^sb_secret_\S+$/.test(secretKey));

  function rate(map, key, max, window) {
    const now = Date.now(), old = map.get(key);
    if (old && now - old.at < window) {
      if (old.n >= max) return false;
      old.n++;
      return true;
    }
    if (map.size >= 5000) map.delete(map.keys().next().value);
    map.set(key, { at: now, n: 1 });
    return true;
  }

  // A domain refusal from the database (signed-out, missing story, daily cap)
  // is the player's to read; anything else is our problem, not theirs.
  async function store(account, story, text) {
    let response;
    try {
      response = await fetcher(supabaseUrl + '/rest/v1/rpc/story_shelf_note_store', {
        method: 'POST',
        headers: { apikey: secretKey, 'content-type': 'application/json' },
        body: JSON.stringify({ p_story: story, p_author: account, p_body: text }),
        signal: AbortSignal.timeout(8000)
      });
    } catch {
      throw Error('Notes are unavailable right now.');
    }
    if (response.ok) return response.json().catch(() => ({}));
    const data = await response.json().catch(() => null);
    if (['P0001', '42501', '22023', '53400', '23503'].includes(data?.code) && typeof data.message === 'string') {
      const error = Error(data.message);
      error.permanent = true;
      throw error;
    }
    throw Error('Notes are unavailable right now.');
  }

  async function handle(req, res) {
    const origin = req.headers.origin;
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': origins.has(origin) ? origin : 'null',
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        'access-control-max-age': '86400',
        vary: 'Origin'
      });
      res.end();
      return;
    }
    const out = (code, data) => reply(res, code, data, origin);
    if (!origins.has(origin)) return out(403, { error: 'Forbidden' });
    if (!rate(ipRates, source(req), 60, 60000)) return out(429, { error: 'Too many requests' });
    if (!configured) return out(503, { error: 'Notes are not configured yet.' });

    let body;
    try { body = JSON.parse(await readBody(req)); } catch { return out(400, { error: 'Invalid request' }); }
    const story = typeof body?.story === 'string' && UUID.test(body.story) ? body.story : '';
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!story) return out(400, { error: 'That story is not here.' });
    if (!text || [...text].length > NOTE_MAX) return out(400, { error: 'Write a note first.' });
    if (typeof body?.jwt !== 'string' || body.jwt.length > 7000) return out(401, { error: 'Sign in to leave a note.' });

    let profile;
    try { profile = await verify(body.jwt); } catch { return out(401, { error: 'Sign in again to leave a note.' }); }
    if (!UUID.test(profile?.id || '')) return out(401, { error: 'Sign in again to leave a note.' });
    if (!rate(accountRates, profile.id, 12, 60000)) return out(429, { error: 'Slow down a little, then try again.' });

    let clean;
    try { clean = await Promise.race([
      moderateText(text),
      new Promise((resolve, reject) => setTimeout(() => reject(Error('Moderation timeout')), waitMs).unref?.())
    ]); } catch {
      return out(503, { error: 'Moderation is unavailable. The note was not posted.' });
    }
    if (clean !== true) return out(422, { error: 'That note did not pass moderation.' });

    try {
      const saved = await store(profile.id, story, text);
      return out(200, { ok: true, id: saved?.id ? String(saved.id) : '', at: Number(saved?.at) || Date.now() });
    } catch (error) {
      return out(error.permanent ? 422 : 503, { error: String(error.message || 'Notes are unavailable right now.') });
    }
  }

  return { handle, configured };
}
