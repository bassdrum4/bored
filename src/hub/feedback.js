// Private notes are readable only by their authenticated author or an analytics admin.
// Guests can submit notes; their new notes are remembered only on this browser.

import { request, ANON_TOKEN, getSession, getHandle, freshSession } from './backend.js';

const TABLE = '/rest/v1/feedback_entries';

// The insert policy only lets a row carry the account its token belongs to.
// A guest writes with the publishable key and no user_id; a signed-in player
// must write with their own session, or the server refuses the note.
export function feedbackWriter(session) {
  const userId = session?.user?.id || null;
  return userId && session.access_token
    ? { userId, token: session.access_token }
    : { userId: null, token: ANON_TOKEN };
}

export function feedbackErrorMessage(err) {
  const message = String(err?.message || err);
  if (/could not find the table|does not exist|schema cache/i.test(message)) {
    return 'Feedback is not set up on the server yet. The setup script is in the repo.';
  }
  if (/permission|policy|row-level|violates/i.test(message)) {
    return 'The server refused that note. Try again in a moment.';
  }
  if (/failed to fetch|network|load failed/i.test(message)) {
    return 'Could not reach the server. Check your connection and try again.';
  }
  return message;
}

export async function sendFeedback({ message, email, game } = {}) {
  const text = String(message || '').trim();
  if (text.length < 4) throw new Error('Tell us a little more first.');
  if (text.length > 2000) throw new Error('Keep it under 2000 characters.');
  const address = String(email || '').trim();
  const before = getSession()?.user?.id || null;
  const session = before ? await freshSession() : null;
  // Never file a note under an account that is no longer the one signed in.
  if (before && session?.user?.id !== before) throw new Error('Sign in again to send feedback.');
  const writer = feedbackWriter(before ? session : null);
  const result = await request(TABLE, {
    method: 'POST',
    token: writer.token,
    prefer: 'return=minimal',
    body: {
      kind: 'note',
      game: typeof game === 'string' && /^[a-z0-9-]{1,80}$/.test(game) ? game : null,
      body: text,
      email: address || null,
      page: (location.pathname + location.search).slice(0, 200),
      handle: getHandle() || null,
      user_id: writer.userId,
      user_agent: String(navigator.userAgent || '').slice(0, 300)
    }
  });
  if (!writer.userId) {
    try { localStorage.setItem(GUEST_NOTES, JSON.stringify([{ body: text, game: game || null, created_at: new Date().toISOString() }, ...guestFeedback()].slice(0,100))); } catch {}
  }
  return result;
}

const GUEST_NOTES = 'bored.feedback.guest-notes';
function guestFeedback() {
  try { const rows = JSON.parse(localStorage.getItem(GUEST_NOTES) || '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; }
}
export const FEEDBACK_STATES = { under_consideration: 'Under consideration', planned: 'Planned', in_development: 'In development', released: 'Released', declined: 'Declined' };
export async function getOwnFeedback() {
  const id = getSession()?.user?.id;
  if (!id) return guestFeedback();
  const session = await freshSession();
  if (session?.user?.id !== id || !session.access_token) throw new Error('Sign in again to see your feedback.');
  const rows = await request(TABLE + '?select=id,body,game,created_at,status,status_note&kind=eq.note&user_id=eq.' + encodeURIComponent(id) + '&order=created_at.desc&limit=100', { token: session.access_token });
  if (getSession()?.user?.id !== id) throw new Error('Account changed.');
  return rows || [];
}
export async function getFeedbackRoadmap() {
  return await request('/rest/v1/feedback_roadmap?select=title,status,updated_at&order=updated_at.desc&limit=100', { token: ANON_TOKEN }) || [];
}
