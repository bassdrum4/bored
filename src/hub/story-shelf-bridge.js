import { hasIdentity, getSession, getHandle, request, freshSession, ANON_TOKEN, apiURL } from './backend.js';

// The Story Shelf lives on the player's account, and only the hub holds that
// account. The page is a game document in a same-origin frame, so it asks the hub
// over a channel only its own document knows. The hub checks who asked, then
// calls the story_shelf_* functions with the player's session.
//
// Works and chapters are written straight from here: the owner asked for no
// moderation on the writing itself. Comments are different. They are the only
// text this feature sends to OpenAI, so they go through the story-notes Edge
// Function, which moderates first and stores second. A comment that OpenAI flags,
// or a moderation call that fails, is never stored.
//
// A chapter is one chapter, however long. Anything over one database row is sent
// in pieces (story_shelf_chunk_put) and swapped in by one call, so the author and
// the reader only ever see the whole chapter.
//
// If the works migration has not been applied yet, the new functions are missing.
// Reading then falls back to the old story functions and writing waits; both are
// logged to the console instead of breaking the page.
//
// What the page is given: blurbs, one work's details, one chapter's text,
// comments, tag suggestions and the answers to its own writes. No token, email or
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
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error('Request timed out. Try again.')); }, 120000);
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

export const ROW_MAX = 200000;
const TITLE_MAX = 200, SUMMARY_MAX = 1250, NOTES_MAX = 5000, CHAPTER_MAX = 5000000, COMMENT_MAX = 4000;
const REASON_MAX = 200, TAG_MAX = 100, TAGS_MAX = 75, BOOKMARK_NOTE_MAX = 2000, LANGUAGE_MAX = 40;
// School site: Teen is the top rating (implied romance at most).
export const RATINGS = ['General', 'Teen'];
// Optional light content notes. The server column is still called "warnings".
export const WARNINGS = ['Mild violence', 'Character death', 'Sad themes'];
export const CATEGORIES = ['Gen', 'Romance', 'Multi', 'Other'];
const TAG_TYPES = ['fandom', 'relationship', 'character', 'freeform'];
const TABS = new Set(['all', 'mine', 'drafts', 'bookmarks', 'subscriptions', 'history']);
const SORTS = new Set(['updated', 'posted', 'kudos', 'hits', 'words', 'bookmarks']);
const VISITOR_KEY = 'bored.story-shelf.visitor';

const refuse = message => { const error = new Error(message); error.permanent = true; return error; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanId = value => (UUID.test(String(value || '').trim()) ? String(value).trim() : null);
const pick = (list, value, fallback) => (list.includes(value) ? value : fallback);
const pickAll = (list, values) => (Array.isArray(values) ? [...new Set(values.filter(v => list.includes(v)))] : []);
const intOrNull = (value, min, max) => {
  const n = Number(value);
  return value === '' || value == null || !Number.isFinite(n) ? null : Math.max(min, Math.min(max, Math.round(n)));
};

// Titles, summaries, tags and reports are single-line plain text. Chapter text
// and notes keep their newlines and tabs, because markdown needs them; control
// characters go.
function cleanLine(value, max, message, optional) {
  const text = String(value ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!text) { if (optional) return ''; throw refuse(message); }
  if (text.length > max) throw refuse(message);
  return text;
}
function cleanBody(value, max, message, optional) {
  const text = String(value ?? '').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/^[\n\t ]+|[\n\t ]+$/g, '');
  if (!text) { if (optional) return ''; throw refuse(message); }
  if (text.length > max) throw refuse(message);
  return text;
}

// Fixed-size pieces that join back into exactly the same text. A cut never lands
// between the two halves of a surrogate pair, so no piece holds half an emoji.
export function splitRows(text, size = ROW_MAX) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + size);
    const code = text.charCodeAt(end - 1);
    if (end < text.length && code >= 0xd800 && code <= 0xdbff) end--;
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

function cleanTags(value) {
  const out = {};
  let count = 0;
  for (const type of TAG_TYPES) {
    const seen = new Set();
    out[type] = [];
    for (const raw of Array.isArray(value?.[type]) ? value[type] : []) {
      const name = cleanLine(raw, TAG_MAX, 'A tag can be 100 characters at most.', true);
      const key = name.toLowerCase();
      if (!name || seen.has(key)) continue;
      seen.add(key);
      out[type].push(name);
      if (++count > TAGS_MAX) throw refuse('That is more than 75 tags.');
    }
  }
  return out;
}

// The browser's own id for counting hits. It is random, stays on this device and
// is never tied to the account.
function visitorId() {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!cleanId(id)) { id = crypto.randomUUID(); localStorage.setItem(VISITOR_KEY, id); }
    return id;
  } catch { return crypto.randomUUID(); }
}

const missing = error => error && (error.code === 'PGRST202' || error.code === '42883' ||
  (error.status === 404 && /function|schema cache/i.test(String(error.message || ''))));

export function createStoryShelfBridge({ frame, deps = {} }) {
  const channel = crypto.randomUUID();
  const signedIn = deps.signedIn || (() => hasIdentity());
  const session = deps.session || (async () => freshSession());
  const currentUser = deps.currentUser || (() => getSession()?.user?.id);
  const fetcher = deps.fetch || ((...args) => fetch(...args));
  const call = deps.rpc || ((fn, body, token) => request('/rest/v1/rpc/' + fn, { method: 'POST', body, token }));
  let legacy = false;
  let disposed = false;

  const guest = (fn, body) => call(fn, body, ANON_TOKEN);
  // Every write below needs the account that owns it. The session is refreshed
  // first, and the owner check runs again afterwards so an account change mid-
  // write can never land a row on the wrong profile.
  async function sessionFor(message) {
    if (!signedIn()) throw refuse(message);
    const active = await session();
    if (!active) throw refuse(message);
    return active;
  }
  async function asOwner(message, fn, body) {
    if (legacy) throw refuse('Posting is paused while the shelf updates. Reading still works.');
    const active = await sessionFor(message);
    let result;
    try {
      result = await call(fn, body, active.access_token);
    } catch (error) {
      if (missing(error)) {
        console.log('[story-shelf] ' + fn + ' is not on the server yet; writing waits for the works migration.');
        legacy = true;
        throw refuse('Posting is paused while the shelf updates. Reading still works.');
      }
      throw error;
    }
    if (currentUser() !== active.user.id) throw refuse('Your account changed. Please try again.');
    return result;
  }
  // Reads go as the account when there is one (so drafts, bookmarks and progress
  // come back), and as a guest otherwise.
  async function read(fn, body, fallback) {
    if (!legacy) {
      try {
        const active = signedIn() ? await session() : null;
        return await call(fn, body, active ? active.access_token : ANON_TOKEN);
      } catch (error) {
        if (!missing(error)) throw error;
        console.log('[story-shelf] ' + fn + ' is not on the server yet; reading the old story shelf instead.');
        legacy = true;
      }
    }
    if (!fallback) throw refuse('That is not available until the shelf update lands.');
    return fallback();
  }

  /* ── the old shelf, read-only, for before the migration ─────────────────── */
  const oldWorks = new Map();
  function oldBlurb(row) {
    return {
      id: row.id, title: row.title, summary: row.summary || '', handle: row.handle || 'Bored player',
      rating: 'General', warnings: [], categories: [], language: 'English', complete: row.status === 'finished',
      expected: null, chapters: Number(row.parts) || 0, words: Number(row.words) || 0, kudos: 0, bookmarks: 0,
      hits: 0, comments: Number(row.notes) || 0, published: true, posted: row.at, updated: row.updated,
      mine: !!row.mine, tags: [], series: null, progress: null, bookmark: null
    };
  }
  async function oldList(filters) {
    const rows = await guest('story_shelf_list', { p_limit: 200 });
    let works = (Array.isArray(rows) ? rows : []).map(oldBlurb);
    if (filters.tab === 'history') works = works.filter(w => filters.ids.includes(w.id));
    else if (filters.tab === 'mine') works = works.filter(w => w.mine);
    else if (filters.tab !== 'all') works = [];
    const q = filters.q.toLowerCase();
    if (q) works = works.filter(w => (w.title + ' ' + w.summary + ' ' + w.handle).toLowerCase().includes(q));
    if (filters.complete) works = works.filter(w => w.complete);
    if (filters.words_min != null) works = works.filter(w => w.words >= filters.words_min);
    if (filters.words_max != null) works = works.filter(w => w.words <= filters.words_max);
    const key = { posted: 'posted', words: 'words', kudos: 'kudos', hits: 'hits', bookmarks: 'bookmarks' }[filters.sort] || 'updated';
    works.sort((a, b) => (b[key] || 0) - (a[key] || 0));
    const start = (filters.page - 1) * 20;
    return { total: works.length, page: filters.page, per: 20, works: works.slice(start, start + 20), legacy: true };
  }
  async function oldWork(id) {
    const row = await guest('story_shelf_get', { p_id: id });
    if (!row || !row.story) return null;
    const work = Object.assign(oldBlurb({ ...row.story, parts: (row.parts || []).length, notes: (row.notes || []).length }), {
      notes_start: '', notes_end: '', series_works: [], kudos_by: [], kudosed: false, subscribed: false,
      toc: (row.parts || []).map(p => ({ id: p.id, position: p.position, title: p.title, words: p.words, published: true }))
    });
    oldWorks.set(id, (row.notes || []).map(n => ({ id: n.id, chapter: null, position: null, handle: n.handle, body: n.body,
      at: n.at, edited: false, creator: false, mine: !!n.mine, can_delete: false, replies: [] })));
    return work;
  }

  /* ── reading ──────────────────────────────────────────────────────────── */
  async function works(payload) {
    const filters = {
      tab: TABS.has(payload.tab) ? payload.tab : 'all',
      ids: (Array.isArray(payload.ids) ? payload.ids : []).map(cleanId).filter(Boolean).slice(0, 200),
      q: cleanLine(payload.q, 200, 'That search is too long.', true),
      include: (Array.isArray(payload.include) ? payload.include : []).map(Number).filter(Number.isSafeInteger).slice(0, 20),
      exclude: (Array.isArray(payload.exclude) ? payload.exclude : []).map(Number).filter(Number.isSafeInteger).slice(0, 20),
      ratings: pickAll(RATINGS, payload.ratings), warnings: pickAll(WARNINGS, payload.warnings),
      warnings_not: pickAll(WARNINGS, payload.warnings_not),
      categories: pickAll(CATEGORIES, payload.categories),
      complete: payload.complete === true,
      words_min: intOrNull(payload.words_min, 0, 1e9), words_max: intOrNull(payload.words_max, 0, 1e9),
      language: cleanLine(payload.language, LANGUAGE_MAX, 'That language name is too long.', true),
      sort: SORTS.has(payload.sort) ? payload.sort : 'updated',
      page: intOrNull(payload.page, 1, 1000) || 1
    };
    if (filters.tab === 'history' && !filters.ids.length) return { total: 0, page: 1, per: 20, works: [] };
    const out = await read('story_shelf_works', { p: filters }, () => oldList(filters));
    return {
      total: Number(out?.total) || 0, page: Number(out?.page) || filters.page, per: Number(out?.per) || 20,
      works: Array.isArray(out?.works) ? out.works : [], legacy: legacy || undefined
    };
  }

  async function work(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That work is not here.');
    const row = await read('story_shelf_work', { p_id: id }, () => oldWork(id));
    if (!row) throw refuse('That work has gone, or it is a draft.');
    return row;
  }

  async function chapter(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That chapter is not here.');
    const row = await read('story_shelf_chapter', { p_id: id }, async () => {
      const part = await guest('story_shelf_part', { p_part: id });
      return part ? { id: part.id, position: part.position, title: part.title, body: part.body, words: part.words,
        summary: '', notes_start: '', notes_end: '', published: true } : null;
    });
    if (!row || typeof row.body !== 'string') throw refuse('That chapter has gone.');
    return row;
  }

  async function comments(payload) {
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    const rows = await read('story_shelf_comments', { p_work: work, p_chapter: cleanId(payload.chapter) }, async () => {
      if (!oldWorks.has(work)) await oldWork(work);
      return payload.chapter ? [] : oldWorks.get(work) || [];
    });
    return Array.isArray(rows) ? rows : [];
  }

  async function tags(payload) {
    const type = TAG_TYPES.includes(payload.type) ? payload.type : null;
    const prefix = cleanLine(payload.prefix, TAG_MAX, 'That tag is too long.', true);
    const rows = await read('story_shelf_tags', { p_type: type, p_prefix: prefix }, () => []);
    return Array.isArray(rows) ? rows : [];
  }

  async function hit(payload) {
    const work = cleanId(payload.work);
    if (!work || legacy) return { ok: false };
    try {
      return await read('story_shelf_hit', { p_work: work, p_visitor: visitorId() }, () => ({ ok: false }));
    } catch { return { ok: false }; }
  }

  /* ── writing ──────────────────────────────────────────────────────────── */
  async function workSave(payload) {
    const body = {
      id: cleanId(payload.id) || undefined,
      title: cleanLine(payload.title, TITLE_MAX, 'Give the work a title (200 characters at most).'),
      summary: cleanBody(payload.summary, SUMMARY_MAX, 'That summary is over 1,250 characters.', true),
      notes_start: cleanBody(payload.notes_start, NOTES_MAX, 'Notes can be 5,000 characters at most.', true),
      notes_end: cleanBody(payload.notes_end, NOTES_MAX, 'Notes can be 5,000 characters at most.', true),
      rating: pick(RATINGS, payload.rating, 'General'),
      warnings: pickAll(WARNINGS, payload.warnings),
      categories: pickAll(CATEGORIES, payload.categories),
      language: cleanLine(payload.language, LANGUAGE_MAX, 'That language name is too long.', true) || 'English',
      complete: payload.complete === true,
      expected: intOrNull(payload.expected, 1, 999),
      series: cleanLine(payload.series, TITLE_MAX, 'That series title is too long.', true),
      series_position: intOrNull(payload.series_position, 1, 999),
      tags: cleanTags(payload.tags),
      publish: payload.publish === true
    };
    const result = await asOwner('Sign in to post a work.', 'story_shelf_work_save', { p: body });
    return { id: String(result?.id || body.id || ''), published: !!result?.published };
  }

  async function workPost(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That work is not here.');
    await asOwner('Sign in to post a work.', 'story_shelf_work_post', { p_id: id });
    return { ok: true };
  }

  async function workDelete(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That work is not here.');
    await asOwner('Sign in to delete a work.', 'story_shelf_work_delete', { p_id: id });
    return { ok: true };
  }

  async function chapterSave(payload) {
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    const text = cleanBody(payload.body, CHAPTER_MAX, 'Write something first. (One chapter can be about 900,000 words at most.)');
    const p = {
      work, id: cleanId(payload.id) || undefined,
      title: cleanLine(payload.title, TITLE_MAX, 'A chapter title can be 200 characters at most.', true),
      summary: cleanBody(payload.summary, SUMMARY_MAX, 'That summary is over 1,250 characters.', true),
      notes_start: cleanBody(payload.notes_start, NOTES_MAX, 'Notes can be 5,000 characters at most.', true),
      notes_end: cleanBody(payload.notes_end, NOTES_MAX, 'Notes can be 5,000 characters at most.', true),
      publish: payload.publish !== false
    };
    if (text.length <= ROW_MAX) {
      p.body = text;
    } else {
      // Too long for one row: send the pieces, then swap them in with one call.
      const rows = splitRows(text);
      p.upload = crypto.randomUUID();
      p.chunks = rows.length;
      for (let seq = 0; seq < rows.length; seq++) {
        await asOwner('Sign in to write.', 'story_shelf_chunk_put', { p_upload: p.upload, p_seq: seq, p_body: rows[seq] });
      }
    }
    const result = await asOwner('Sign in to write.', 'story_shelf_chapter_save', { p });
    return { id: String(result?.id || p.id || ''), position: Number(result?.position) || 0, words: Number(result?.words) || 0 };
  }

  async function chapterDelete(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That chapter is not here.');
    await asOwner('Sign in to delete a chapter.', 'story_shelf_chapter_delete', { p_id: id });
    return { ok: true };
  }

  async function chapterOrder(payload) {
    const work = cleanId(payload.work);
    const ids = (Array.isArray(payload.ids) ? payload.ids : []).map(cleanId);
    if (!work || !ids.length || ids.some(id => !id)) throw refuse('The chapter list changed. Reload and try again.');
    await asOwner('Sign in to reorder chapters.', 'story_shelf_chapters_order', { p_work: work, p_ids: ids });
    return { ok: true };
  }

  async function kudos(payload) {
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    const out = await asOwner('Sign in to leave kudos.', 'story_shelf_kudos', { p_work: work });
    return { already: !!out?.already, kudos: Number(out?.kudos) || 0 };
  }

  async function bookmark(payload) {
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    const note = cleanBody(payload.note, BOOKMARK_NOTE_MAX, 'A bookmark note can be 2,000 characters at most.', true);
    const marks = (Array.isArray(payload.tags) ? payload.tags : []).map(t => cleanLine(t, 50, 'A bookmark tag can be 50 characters at most.', true)).filter(Boolean).slice(0, 20);
    await asOwner('Sign in to bookmark.', 'story_shelf_bookmark', { p_work: work, p_note: note, p_tags: marks, p_remove: payload.remove === true });
    return { ok: true };
  }

  async function subscribe(payload) {
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    await asOwner('Sign in to subscribe.', 'story_shelf_subscribe', { p_work: work, p_on: payload.on !== false });
    return { ok: true, subscribed: payload.on !== false };
  }

  async function progress(payload) {
    const work = cleanId(payload.work), chapterId = cleanId(payload.chapter);
    const pct = Math.max(0, Math.min(1, Number(payload.pct) || 0));
    if (!work || !chapterId || !signedIn() || legacy) return { ok: false };
    try {
      await asOwner('Sign in to keep your place.', 'story_shelf_progress_save', { p_work: work, p_chapter: chapterId, p_pct: pct });
      return { ok: true };
    } catch { return { ok: false }; }
  }

  // The one moderated write: the Edge Function checks the account, runs the
  // comment through OpenAI's moderation endpoint, then stores it with the server key.
  async function commentPost(payload) {
    if (legacy) throw refuse('Comments are paused while the shelf updates. Reading still works.');
    const work = cleanId(payload.work);
    if (!work) throw refuse('That work is not here.');
    const text = cleanBody(payload.body, COMMENT_MAX, 'Write a comment first (4,000 characters at most).');
    const active = await sessionFor('Sign in to comment.');
    let response;
    try {
      response = await fetcher(apiURL('/functions/v1/story-notes'), {
        method: 'POST',
        headers: { apikey: ANON_TOKEN, authorization: 'Bearer ' + active.access_token, 'content-type': 'application/json' },
        body: JSON.stringify({ work, chapter: cleanId(payload.chapter), parent: cleanId(payload.parent), id: cleanId(payload.id), text }),
        signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw refuse('Comments are offline right now. Try again in a minute.');
    }
    const data = await response.json().catch(() => null);
    if (response.status === 422) throw refuse(data?.error ? String(data.error).slice(0, 160) : 'That comment did not pass moderation.');
    if (response.status === 401) throw refuse('Sign in again to comment.');
    if (response.status === 429) throw refuse('Slow down a little, then try again.');
    if (!response.ok || data?.ok !== true) throw refuse(data?.error ? String(data.error).slice(0, 160) : 'Comments are offline right now. Try again in a minute.');
    return { ok: true, at: Number(data.at) || Date.now(), id: data.id ? String(data.id) : '' };
  }

  async function commentDelete(payload) {
    const id = cleanId(payload.id);
    if (!id) throw refuse('That comment is not here.');
    await asOwner('Sign in to delete a comment.', 'story_shelf_comment_delete', { p_id: id });
    return { ok: true };
  }

  async function report(payload) {
    const work = cleanId(payload.work), comment = cleanId(payload.comment), chapterId = cleanId(payload.chapter);
    if (!work && !comment && !chapterId) throw refuse('Nothing to report.');
    const reason = cleanLine(payload.reason, REASON_MAX, 'Pick a reason.');
    const body = comment ? { p_comment: comment } : chapterId ? { p_chapter: chapterId } : { p_work: work };
    if (chapterId) {
      // Chapter reports need the 4-argument flag from sql/story_shelf_mods_full.sql.
      // Without it, say so; do not pause posting the way a missing works function would.
      const active = await sessionFor('Sign in to report.');
      try {
        const out = await call('story_shelf_flag', Object.assign({ p_reason: reason }, body), active.access_token);
        return { ok: true, already: !!out?.already };
      } catch (error) {
        if (!missing(error)) throw error;
        console.log('[story-shelf] chapter reports wait for sql/story_shelf_mods_full.sql.');
        throw refuse('Reporting a chapter is not on the server yet. Report the work instead.');
      }
    }
    const out = await asOwner('Sign in to report.', 'story_shelf_flag', Object.assign({ p_reason: reason }, body));
    return { ok: true, already: !!out?.already };
  }

  /* ── mod tools (sql/story_shelf_mods_min.sql, then sql/story_shelf_mods_full.sql) ── */
  // The database checks every one of these; the page only decides what to show.
  // The min file's tools work on their own: a function that only the full file
  // adds is marked missing by itself, and the rest carry on.
  let modsMissing = false;
  const FULL_ONLY = new Set(['story_shelf_mod_work', 'story_shelf_mod_hidden', 'story_shelf_mod_log_list', 'story_shelf_mod_mute',
    'story_shelf_mod_unmute', 'story_shelf_mod_mutes', 'story_shelf_mods_list', 'story_shelf_mod_add', 'story_shelf_mod_remove',
    'story_shelf_mod_warn', 'story_shelf_warning_seen']);
  const BANS_ONLY = new Set(['story_shelf_mod_ban', 'story_shelf_mod_recent']);
  const fullMissing = new Set();
  async function asMod(fn, body) {
    if (modsMissing || fullMissing.has(fn)) throw refuse('Mod tools are not on the server yet.');
    const active = await sessionFor('Sign in first.');
    let result;
    try {
      result = await call(fn, body, active.access_token);
    } catch (error) {
      if (missing(error)) {
        if (FULL_ONLY.has(fn) || BANS_ONLY.has(fn)) {
          console.log('[story-shelf] ' + fn + ' is not on the server yet; it waits for sql/' + (BANS_ONLY.has(fn) ? 'story_shelf_bans.sql' : 'story_shelf_mods_full.sql') + '.');
          fullMissing.add(fn);
        } else {
          console.log('[story-shelf] ' + fn + ' is not on the server yet; mod tools wait for sql/story_shelf_mods_min.sql.');
          modsMissing = true;
        }
        throw refuse('Mod tools are not on the server yet.');
      }
      throw error;
    }
    if (currentUser() !== active.user.id) throw refuse('Your account changed. Please try again.');
    return result;
  }
  const KINDS = new Set(['work', 'chapter', 'comment']);
  const kindOf = payload => { if (!KINDS.has(payload.kind)) throw refuse('That is not something mods can act on.'); return payload.kind; };
  const idOf = (value, message) => { const id = cleanId(value); if (!id) throw refuse(message || 'That is not here any more.'); return id; };
  const handleOf = value => cleanLine(value, 60, 'Type their Bored name.');
  function reasonOf(value, needed) {
    const text = cleanBody(value, 500, 'Keep the reason under 500 characters.', true);
    if (needed && !text) throw refuse('Say why, so they know.');
    return text;
  }
  async function modStatus() {
    const none = { mod: false, admin: false, mute: null, warnings: [] };
    if (!signedIn() || modsMissing || legacy) return none;
    try { return Object.assign(none, await asMod('story_shelf_mod_status', {}) || {}); } catch (error) {
      if (!modsMissing) console.log('[story-shelf] mod status did not load', error);
      return none;
    }
  }
  const modOps = {
    modReports: p => asMod('story_shelf_mod_reports', { p_status: p.status === 'resolved' ? 'resolved' : 'open' }),
    modResolve: p => {
      if (!['dismiss', 'hide', 'delete', 'warn'].includes(p.action)) throw refuse('Pick what to do.');
      return asMod('story_shelf_mod_resolve', { p_report: idOf(p.report), p_action: p.action, p_note: reasonOf(p.note) });
    },
    modHide: p => asMod('story_shelf_mod_hide', { p_kind: kindOf(p), p_id: idOf(p.id), p_hide: p.hide !== false, p_reason: reasonOf(p.reason) }),
    modDelete: p => asMod('story_shelf_mod_delete', { p_kind: kindOf(p), p_id: idOf(p.id), p_reason: reasonOf(p.reason) }),
    modWork: p => {
      const change = {};
      if (p.rating !== undefined) change.rating = pick(RATINGS, p.rating, 'General');
      if (p.warnings !== undefined) change.warnings = pickAll(WARNINGS, p.warnings);
      if (p.comments_locked !== undefined) change.comments_locked = p.comments_locked === true;
      return asMod('story_shelf_mod_work', { p_id: idOf(p.id), p: change });
    },
    modHidden: () => asMod('story_shelf_mod_hidden', {}),
    modLog: p => asMod('story_shelf_mod_log_list', { p_before: Number.isSafeInteger(p.before) ? p.before : null }),
    modMute: p => {
      const days = p.days === 1 || p.days === 7 ? p.days : null;
      const body = { p_days: days, p_reason: reasonOf(p.reason, true) };
      if (cleanId(p.comment)) body.p_comment = cleanId(p.comment);
      else if (cleanId(p.work)) body.p_work = cleanId(p.work);
      else body.p_handle = handleOf(p.handle);
      return asMod('story_shelf_mod_mute', body);
    },
    modBan: p => {
      const until = Number.isSafeInteger(p.until) && p.until > Date.now() ? p.until : null;
      if (p.until != null && until == null) throw refuse('Pick an end date in the future, or leave it empty.');
      const body = { p_until: until, p_reason: reasonOf(p.reason) };
      if (cleanId(p.comment)) body.p_comment = cleanId(p.comment);
      else if (cleanId(p.work)) body.p_work = cleanId(p.work);
      else body.p_handle = handleOf(p.handle);
      return asMod('story_shelf_mod_ban', body);
    },
    modRecent: p => asMod('story_shelf_mod_recent', { p_before: Number.isSafeInteger(p.before) ? p.before : null }),
    modUnmute: p => asMod('story_shelf_mod_unmute', { p_handle: handleOf(p.handle) }),
    modMutes: () => asMod('story_shelf_mod_mutes', {}),
    modList: () => asMod('story_shelf_mods_list', {}),
    modAdd: p => asMod('story_shelf_mod_add', { p_handle: handleOf(p.handle) }),
    modRemove: p => asMod('story_shelf_mod_remove', { p_handle: handleOf(p.handle) }),
    modWarn: p => asMod('story_shelf_mod_warn', { p_handle: handleOf(p.handle), p_reason: reasonOf(p.reason, true) }),
    warningSeen: p => asMod('story_shelf_warning_seen', { p_id: idOf(p.id) })
  };

  /* ── features in their own SQL files ───────────────────────────────────── */
  // Each round-2 feature lives in its own sql/story_shelf_*.sql. Until that file
  // has run, its functions are missing: say so in the console, refuse with a
  // plain sentence, and leave the rest of the shelf alone (no legacy switch).
  async function feature(file, fn, body, { owner = false, message = 'Sign in first.' } = {}) {
    const active = owner ? await sessionFor(message) : signedIn() ? await session() : null;
    try {
      const out = await call(fn, body, active ? active.access_token : ANON_TOKEN);
      if (owner && currentUser() !== active.user.id) throw refuse('Your account changed. Please try again.');
      return out;
    } catch (error) {
      if (!missing(error)) throw error;
      console.log('[story-shelf] ' + fn + ' is not on the server yet; it waits for sql/' + file + '.');
      throw refuse('That is not on the server yet.');
    }
  }
  const AUTHORS = 'story_shelf_authors.sql';
  const BIO_MAX = 500;
  async function author(p) {
    const handle = cleanLine(p.handle, 60, 'That is not an author.');
    if (!handle) throw refuse('That is not an author.');
    return feature(AUTHORS, 'story_shelf_author', { p_handle: handle });
  }
  // A bio is public text, so it goes through story-notes (OpenAI moderation, then
  // story_shelf_bio_store), like a comment. Clearing it needs no moderation.
  async function bioSave(p) {
    const text = cleanBody(p.bio, BIO_MAX, 'Keep your bio under 500 characters.', true);
    if (!text) { await feature(AUTHORS, 'story_shelf_bio_clear', {}, { owner: true, message: 'Sign in to write a bio.' }); return { ok: true }; }
    const active = await sessionFor('Sign in to write a bio.');
    let response;
    try {
      response = await fetcher(apiURL('/functions/v1/story-notes'), {
        method: 'POST',
        headers: { apikey: ANON_TOKEN, authorization: 'Bearer ' + active.access_token, 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'bio', text }),
        signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw refuse('Bios are offline right now. Try again in a minute.');
    }
    const data = await response.json().catch(() => null);
    if (response.status === 401) throw refuse('Sign in again to save your bio.');
    if (response.status === 429) throw refuse('Slow down a little, then try again.');
    if (!response.ok || data?.ok !== true) throw refuse(data?.error ? String(data.error).slice(0, 160) : 'Bios are offline right now. Try again in a minute.');
    return { ok: true };
  }
  const follow = p => feature(AUTHORS, 'story_shelf_follow', { p_handle: cleanLine(p.handle, 60, 'That is not an author.'), p_on: p.on !== false },
    { owner: true, message: 'Sign in to follow authors.' });
  async function following(p) {
    if (!signedIn()) return { total: 0, page: 1, per: 20, works: [], follows: [] };
    const page = intOrNull(p.page, 1, 500) || 1;
    const [out, follows] = await Promise.all([
      feature(AUTHORS, 'story_shelf_following', { p_page: page }, { owner: true }),
      feature(AUTHORS, 'story_shelf_follows_list', {}, { owner: true }).catch(() => [])
    ]);
    return { total: Number(out?.total) || 0, page: Number(out?.page) || page, per: Number(out?.per) || 20,
      works: Array.isArray(out?.works) ? out.works : [], follows: Array.isArray(follows) ? follows : [] };
  }
  // Buddies for author handles, from the public buddy board, the way Shotgun
  // Roulette reads them. A handle with no buddy is left out; the page shows the
  // plain handle then. Only the species, shininess and the art's URL are passed on.
  const buddyCache = new Map();
  const spArt = deps.spArt || (async buddy => { try { return (await import('./sp-looks.js')).buddySpArt(buddy); } catch { return null; } });
  const spriteURL = buddy => {
    const path = './games/content/pokedoku/sprites/' + (buddy.shiny ? 'shiny/' : '') + buddy.species + '.png';
    try { return new URL(path, location.href).href; } catch { return path; }
  };
  async function buddies(p) {
    const names = [...new Set((Array.isArray(p.handles) ? p.handles : []).filter(h => typeof h === 'string' && h && h.length <= 40))].slice(0, 60);
    const out = {}, ask = names.filter(h => !buddyCache.has(h));
    if (ask.length) {
      try {
        const list = ask.map(h => '"' + h.replace(/["\\]/g, '') + '"').join(',');
        const rows = await (deps.board || (q => request('/rest/v1/buddy_board?' + q, { token: ANON_TOKEN })))('select=handle,species,shiny,skin&handle=in.(' + encodeURIComponent(list) + ')');
        ask.forEach(h => buddyCache.set(h, null));
        for (const row of Array.isArray(rows) ? rows : []) {
          const species = Math.trunc(Number(row.species));
          if (!ask.includes(row.handle) || !(species >= 1 && species <= 1025)) continue;
          const buddy = { species, shiny: row.shiny === true, skin: typeof row.skin === 'string' ? row.skin : null };
          buddyCache.set(row.handle, { species, shiny: buddy.shiny, src: (await spArt(buddy)) || spriteURL(buddy), plain: spriteURL(buddy) });
        }
      } catch (error) {
        console.log('[story-shelf] buddies did not load', error);
      }
    }
    for (const h of names) if (buddyCache.get(h)) out[h] = buddyCache.get(h);
    return out;
  }

  const INBOX = 'story_shelf_inbox.sql';
  async function inbox(p) {
    return feature(INBOX, 'story_shelf_inbox_list', { p_before: Number.isSafeInteger(p.before) ? p.before : null }, { owner: true, message: 'Sign in to see your inbox.' });
  }
  async function inboxRead(p) {
    const ids = p.all === true ? null : (Array.isArray(p.ids) ? p.ids : []).filter(Number.isSafeInteger).slice(0, 200);
    if (ids && !ids.length) return { ok: true };
    return feature(INBOX, 'story_shelf_inbox_read', { p_ids: ids }, { owner: true, message: 'Sign in to see your inbox.' });
  }
  // The unread count is polled, so a missing inbox stays quiet: 0, logged once.
  let inboxMissing = false;
  async function inboxUnread() {
    if (!signedIn() || inboxMissing) return { unread: 0 };
    try { return { unread: Number(await feature(INBOX, 'story_shelf_inbox_unread', {}, { owner: true })) || 0 }; } catch (error) {
      inboxMissing = true;
      if (!/not on the server/.test(String(error.message))) console.log('[story-shelf] inbox count did not load', error);
      return { unread: 0 };
    }
  }

  const COAUTHORS = 'story_shelf_coauthors.sql';
  const workOf = p => { const id = cleanId(p.work); if (!id) throw refuse('That work is not here.'); return id; };
  const nameOf = p => { const h = cleanLine(p.handle, 60, 'Type their Bored name.'); if (!h) throw refuse('Type their Bored name.'); return h; };
  const coauthorInvite = p => feature(COAUTHORS, 'story_shelf_coauthor_invite', { p_work: workOf(p), p_handle: nameOf(p) }, { owner: true });
  const coauthorAnswer = p => feature(COAUTHORS, 'story_shelf_coauthor_answer', { p_work: workOf(p), p_accept: p.accept === true }, { owner: true });
  const coauthorRemove = p => feature(COAUTHORS, 'story_shelf_coauthor_remove', { p_work: workOf(p), p_handle: nameOf(p) }, { owner: true });

  const BLOCKS = 'story_shelf_blocks.sql';
  const EMPTY_FILTERS = { tags: [], authors: [], blocked: [] };
  const shapeFilters = out => ({
    tags: (Array.isArray(out?.tags) ? out.tags : []).filter(t => typeof t === 'string'),
    authors: (Array.isArray(out?.authors) ? out.authors : []).filter(t => typeof t === 'string'),
    blocked: (Array.isArray(out?.blocked) ? out.blocked : []).filter(t => typeof t === 'string')
  });
  async function filters() {
    if (!signedIn()) return EMPTY_FILTERS;
    return shapeFilters(await feature(BLOCKS, 'story_shelf_filters', {}, { owner: true }));
  }
  async function mute(p) {
    const tag = p.tag == null ? null : cleanLine(p.tag, 100, 'A tag can be 100 characters at most.', true);
    const handle = p.handle == null ? null : cleanLine(p.handle, 60, 'That is not an author.', true);
    if (!tag === !handle) throw refuse('Pick a tag or an author to mute.');
    return shapeFilters(await feature(BLOCKS, 'story_shelf_mute', { p_tag: tag || null, p_handle: handle || null, p_on: p.on !== false }, { owner: true }));
  }
  const block = async p => shapeFilters(await feature(BLOCKS, 'story_shelf_block', { p_handle: nameOf(p), p_on: p.on !== false },
    { owner: true, message: 'Sign in to block players.' }));

  const STATS = 'story_shelf_stats.sql';
  // Chapter opens are counted quietly, like work hits: a missing file is logged once.
  let chapterHitsMissing = false;
  async function chapterHit(p) {
    const chapter = cleanId(p.chapter);
    if (!chapter || legacy || chapterHitsMissing) return { ok: false };
    try { return await feature(STATS, 'story_shelf_chapter_hit', { p_chapter: chapter, p_visitor: visitorId() }); } catch (error) {
      if (/not on the server/.test(String(error.message))) chapterHitsMissing = true;
      return { ok: false };
    }
  }
  const workStats = p => feature(STATS, 'story_shelf_work_stats', { p_work: workOf(p) }, { owner: true, message: 'Sign in to see your stats.' });

  const ops = {
    chapterHit, workStats,
    filters, mute, block,
    coauthorInvite, coauthorAnswer, coauthorRemove,
    inbox, inboxRead, inboxUnread,
    author, bioSave, follow, following, buddies,
    works, work, chapter, comments, tags, hit,
    workSave, workPost, workDelete, chapterSave, chapterDelete, chapterOrder,
    kudos, bookmark, subscribe, progress, commentPost, commentDelete, report, modStatus, ...modOps
  };
  const send = message => {
    try { frame.contentWindow?.postMessage(Object.assign({ channel }, message), '*'); } catch { /* the frame is gone */ }
  };

  async function answer(op, payload) {
    if (op === 'status') return { signedIn: signedIn(), handle: signedIn() ? (deps.handle || getHandle)() : '', legacy };
    if (!Object.hasOwn(ops, op)) throw refuse('Unknown operation.');
    return ops[op](payload && typeof payload === 'object' ? payload : {});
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
        const result = await answer(asked.op, asked.payload);
        if (!disposed) send({ type: 'bored:story-shelf-result', id: asked.id, result: result === undefined ? null : result });
      } catch (error) {
        if (!disposed) send({ type: 'bored:story-shelf-result', id: asked.id, error: String((error && error.message) || 'Something went wrong.') });
      }
    },
    dispose() { disposed = true; }
  };
}
