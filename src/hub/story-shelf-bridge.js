import { hasIdentity, getSession, getHandle, request, freshSession, ANON_TOKEN } from './backend.js';
import { PRESENCE_ORIGIN } from './presence-endpoint.js';

// The Story Shelf lives on the player's account, and only the hub holds that
// account. The page is a game document in a same-origin frame, so it asks the hub
// over a channel only its own document knows. The hub checks who asked, then
// calls the story_shelf_* functions with the player's session.
//
// Stories are written straight from here: the owner asked for no moderation on
// the story text itself. Notes are different. They are the only text this
// feature sends to OpenAI, so they go through the chat server (the one place
// that holds the moderation key), which moderates first and stores second. A
// note that OpenAI flags, or a moderation call that fails, is never stored.
//
// What the page is given: a public list of stories, one story with its parts and
// notes, one part's text, and the answers to its own writes. No token, email or
// account id ever enters the page.

// Serialized into the game's document before its script runs, like the other
// bridges: call(op, payload) answers with the hub's result.
function storyShelfBridge(channel) {
  let serial = 0;
  const waiting = new Map();
  window.__boredStoryShelf = {
    call(op, payload) {
      return new Promise((resolve, reject) => {
        const id = ++serial;
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Request timed out. Try again.')); }, 30000);
        waiting.set(id, { resolve, reject, timer });
        parent.postMessage({ type: 'bored:story-shelf-call', channel, id, op, payload: payload || {} }, '*');
      });
    }
  };
  addEventListener('message', event => {
    const m = event.data;
    if (event.source !== parent || !m || m.channel !== channel || m.type !== 'bored:story-shelf-result') return;
    const task = waiting.get(m.id);
    if (!task) return;
    waiting.delete(m.id);
    clearTimeout(task.timer);
    if (m.error) task.reject(new Error(m.error)); else task.resolve(m.result);
  });
}

const LIST_LIMIT = 200;
const TITLE_MAX = 120, SUMMARY_MAX = 400, PART_MAX = 250000, NOTE_MAX = 2000, REASON_MAX = 200;
const STATUSES = new Set(['ongoing', 'finished']);
const refuse = message => { const error = new Error(message); error.permanent = true; return error; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanId = value => (UUID.test(String(value || '').trim()) ? String(value).trim() : null);

// Titles, summaries and reports are single-line plain text. A story body keeps
// its newlines and tabs, because markdown needs them; control characters go.
function cleanLine(value, max, message) {
  const text = String(value ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!text) throw refuse(message);
  if ([...text].length > max) throw refuse(message);
  return text;
}
function cleanBody(value, max, message) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/^[\n\t ]+|[\n\t ]+$/g, '');
  if (!text) throw refuse(message);
  if ([...text].length > max) throw refuse(message);
  return text;
}

async function publicList() {
  const rows = await request('/rest/v1/rpc/story_shelf_list', {
    method: 'POST', body: { p_limit: LIST_LIMIT }, token: ANON_TOKEN
  });
  return { stories: Array.isArray(rows) ? rows.slice(0, LIST_LIMIT) : [] };
}

async function storyGet(payload) {
  const id = cleanId(payload.id);
  if (!id) throw refuse('That story is not here.');
  const row = await request('/rest/v1/rpc/story_shelf_get', {
    method: 'POST', body: { p_id: id }, token: ANON_TOKEN
  });
  if (!row || !row.story) throw refuse('That story has gone.');
  return row;
}

async function partGet(payload) {
  const id = cleanId(payload.id);
  if (!id) throw refuse('That part is not here.');
  const row = await request('/rest/v1/rpc/story_shelf_part', {
    method: 'POST', body: { p_part: id }, token: ANON_TOKEN
  });
  if (!row || typeof row.body !== 'string') throw refuse('That part has gone.');
  return row;
}

// Every write below needs the account that owns it. `freshSession` refreshes an
// expired token first, and the owner check runs again afterwards so an account
// change mid-write can never land a row on the wrong profile.
async function sessionFor(message) {
  if (!hasIdentity()) throw refuse(message);
  const session = await freshSession();
  if (!session) throw refuse(message);
  return session;
}

async function storyPost(payload) {
  const title = cleanLine(payload.title, TITLE_MAX, 'Give the story a title.');
  const summary = String(payload.summary ?? '').trim() ? cleanLine(payload.summary, SUMMARY_MAX, 'That summary is too long.') : '';
  const status = STATUSES.has(payload.status) ? payload.status : 'ongoing';
  const id = cleanId(payload.id);
  const session = await sessionFor('Sign in to post a story.');
  const result = await request('/rest/v1/rpc/story_shelf_story_post', {
    method: 'POST',
    body: id ? { p_id: id, p_title: title, p_summary: summary, p_status: status }
      : { p_title: title, p_summary: summary, p_status: status },
    token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { id: result && result.id ? String(result.id) : id, updated: !!(result && result.updated) };
}

async function partPost(payload) {
  const story = cleanId(payload.story);
  if (!story) throw refuse('That story is not here.');
  const title = cleanLine(payload.title, TITLE_MAX, 'Give the part a title.');
  const body = cleanBody(payload.body, PART_MAX, 'Write something first.');
  const id = cleanId(payload.id);
  const session = await sessionFor('Sign in to write.');
  const result = await request('/rest/v1/rpc/story_shelf_part_post', {
    method: 'POST',
    body: id ? { p_id: id, p_story: story, p_title: title, p_body: body }
      : { p_story: story, p_title: title, p_body: body },
    token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { id: result && result.id ? String(result.id) : id, position: Number(result && result.position) || 0 };
}

async function storyDelete(payload) {
  const id = cleanId(payload.id);
  if (!id) throw refuse('That story is not here.');
  const session = await sessionFor('Sign in to delete a story.');
  await request('/rest/v1/rpc/story_shelf_story_delete', {
    method: 'POST', body: { p_id: id }, token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { ok: true };
}

async function partDelete(payload) {
  const id = cleanId(payload.id);
  if (!id) throw refuse('That part is not here.');
  const session = await sessionFor('Sign in to delete a part.');
  await request('/rest/v1/rpc/story_shelf_part_delete', {
    method: 'POST', body: { p_id: id }, token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { ok: true };
}

async function noteDelete(payload) {
  const id = cleanId(payload.id);
  if (!id) throw refuse('That note is not here.');
  const session = await sessionFor('Sign in to remove a note.');
  await request('/rest/v1/rpc/story_shelf_note_delete', {
    method: 'POST', body: { p_id: id }, token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { ok: true };
}

// The one moderated write: the chat server checks the account, runs the note
// through OpenAI's moderation endpoint, then stores it with the server key.
async function notePost(payload) {
  const story = cleanId(payload.story);
  if (!story) throw refuse('That story is not here.');
  const text = cleanBody(payload.body, NOTE_MAX, 'Write a note first.');
  const session = await sessionFor('Sign in to leave a note.');
  const endpoint = PRESENCE_ORIGIN.replace(/\/+$/, '') + '/story-feedback';
  if (!/^https:\/\/[^\s/]+\.onrender\.com$/.test(PRESENCE_ORIGIN)) throw refuse('Notes are not available right now.');
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jwt: session.access_token, story, text }),
      signal: AbortSignal.timeout(20000)
    });
  } catch {
    throw refuse('Notes are offline right now. Try again in a minute.');
  }
  const data = await response.json().catch(() => null);
  if (response.status === 422) throw refuse('That note did not pass moderation.');
  if (response.status === 401) throw refuse('Sign in again to leave a note.');
  if (response.status === 429) throw refuse('Slow down a little, then try again.');
  if (!response.ok || data?.ok !== true) throw refuse('Notes are offline right now. Try again in a minute.');
  return { ok: true, at: Number(data.at) || Date.now(), id: data.id ? String(data.id) : '' };
}

async function report(payload) {
  const story = cleanId(payload.story);
  const note = cleanId(payload.note);
  if (!story && !note) throw refuse('Nothing to report.');
  const reason = cleanLine(payload.reason, REASON_MAX, 'Pick a reason.');
  const session = await sessionFor('Sign in to report a story.');
  await request('/rest/v1/rpc/story_shelf_report', {
    method: 'POST',
    body: { p_story: story, p_note: note, p_reason: reason },
    token: session.access_token
  });
  if (getSession()?.user?.id !== session.user.id) throw refuse('Your account changed. Please try again.');
  return { ok: true };
}

export function createStoryShelfBridge({ frame, deps = {} }) {
  const channel = crypto.randomUUID();
  const ops = {
    list: deps.list || publicList,
    get: deps.get || storyGet,
    part: deps.part || partGet,
    storyPost: deps.storyPost || storyPost,
    partPost: deps.partPost || partPost,
    storyDelete: deps.storyDelete || storyDelete,
    partDelete: deps.partDelete || partDelete,
    notePost: deps.notePost || notePost,
    noteDelete: deps.noteDelete || noteDelete,
    report: deps.report || report
  };
  const signedIn = deps.signedIn || (() => hasIdentity());
  let disposed = false;
  const send = message => {
    try { frame.contentWindow?.postMessage(Object.assign({ channel }, message), '*'); } catch { /* the frame is gone */ }
  };

  async function call(op, payload) {
    if (op === 'status') return { signedIn: signedIn(), handle: signedIn() ? getHandle() : '' };
    if (!Object.hasOwn(ops, op)) throw refuse('Unknown operation.');
    return ops[op](payload || {});
  }

  return {
    channel,
    // Puts the bridge into the game's document before its own script runs.
    document(html) {
      const json = JSON.stringify([channel]).replace(/</g, '\\u003c');
      return html.replace(/<head([^>]*)>/i, head => head + '<script>(' + storyShelfBridge.toString() + ')(...' + json + ');<\/script>');
    },
    async message(event) {
      const asked = event.data;
      if (disposed || event.source !== frame.contentWindow || !asked || asked.channel !== channel || asked.type !== 'bored:story-shelf-call') return;
      try {
        const result = await call(asked.op, asked.payload);
        if (!disposed) send({ type: 'bored:story-shelf-result', id: asked.id, result: result === undefined ? null : result });
      } catch (error) {
        if (!disposed) send({ type: 'bored:story-shelf-result', id: asked.id, error: String((error && error.message) || 'Something went wrong.') });
      }
    },
    dispose() { disposed = true; }
  };
}
