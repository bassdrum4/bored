import { request, freshSession, getSession, hasIdentity } from './backend.js';

// v3 shows members to each other in a list, with their email. Existing members
// are asked to review it once before their games load again.
export const CONSENT_VERSION = '2026-10-26-v3';
// Share in-flight and very recent dashboard/list/people reads by account and token.
// Explicit refreshes and successful mutations invalidate stale completed results;
// active match reads and writes never use this cache.
const inflightReads = new Map();
const completedReads = new Map();
let readEpoch = 0;
function invalidateReads() { readEpoch++; completedReads.clear(); inflightReads.clear(); }
function readOnce(owner, token, endpoint, action, args, send, force = false) {
  const key = JSON.stringify([owner, token, endpoint, action, args]);
  const cached = completedReads.get(key);
  if (!force && cached && Date.now() < cached.expiresAt) return Promise.resolve(cached.value);
  const existing = inflightReads.get(key);
  if (existing) return existing;
  const epoch = readEpoch;
  const job = Promise.resolve().then(send).then(value => {
    if (epoch === readEpoch && value?.ok !== false) {
      if (completedReads.size >= 32) completedReads.clear();
      completedReads.set(key, { value, expiresAt: Date.now() + (action === "people" ? 60000 : 30000) });
    }
    return value;
  });
  inflightReads.set(key, job);
  void job.finally(() => { if (inflightReads.get(key) === job) inflightReads.delete(key); }).catch(() => {});
  return job;
}


// Invitations are their own endpoint: the member picker invites an account that
// has not joined yet, and that account reads the notice without joining.
export async function inviteRPC(action, args = {}) {
  if (!hasIdentity()) throw new Error('Sign in to your Bored account first.');
  const owner = getSession()?.user?.id;
  const session = await freshSession();
  if (!session || session.user.id !== owner) throw new Error('Sign in again to continue.');
  const result = await request('/rest/v1/rpc/bt_invite_rpc', {
    method: 'POST', body: { action, args }, token: session.access_token
  });
  if (getSession()?.user?.id !== owner) throw new Error('Your account changed. Please try again.');
  if (!['list','people'].includes(action)) invalidateReads();
  return result;
}

export async function togetherRPC(action, args = {}, { force = false } = {}) {
  if (!hasIdentity()) throw new Error('Sign in to your Bored account first.');
  const owner = getSession()?.user?.id;
  const session = await freshSession();
  if (!session || session.user.id !== owner) throw new Error('Sign in again to continue.');
  const send = () => request(action === 'pool_move' ? '/functions/v1/together-pool' : action === 'multiverse_move' ? '/functions/v1/together-multiverse' : '/rest/v1/rpc/bt_rpc', {
    method: 'POST', body: ['pool_move','multiverse_move'].includes(action) ? args : { action, args }, token: session.access_token
  });
  const read = ['dashboard', 'people'].includes(action);
  const result = await (read ? readOnce(owner, session.access_token, 'bt_rpc', action, args, send, force) : send());
  if (!read) invalidateReads();
  if (getSession()?.user?.id !== owner) throw new Error('Your account changed. Please try again.');
  // An event is a client-side funnel indicator only; the authoritative matches
  // and moves tables determine whether a match actually completed.
  const tracked = { enroll: 'bt_enroll', challenge: 'bt_challenge', queue_join: 'bt_random',
    rematch: 'bt_rematch', delete: 'bt_delete', leave: 'bt_leave' }[action];
  if (tracked && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('bored:together-telemetry', {
    detail: { kind: tracked, game: result?.game || args.game || null, match_id: result?.id || args.match_id || null }
  }));
  if (typeof window !== 'undefined' && result?.status === 'completed' && ['move','pool_move','multiverse_move','submit_run'].includes(action))
    window.dispatchEvent(new CustomEvent('bored:together-telemetry', {
      detail: { kind: 'bt_complete', game: result.game || args.game || null, match_id: result.id || args.match_id || null }
    }));
  return result;
}

// Live games have their own endpoint: rooms, the ordered action log, presence and snapshots (bt_live_rpc). It is
// called a lot more often than togetherRPC (a heartbeat every 10 seconds, an action per click), so it carries no
// telemetry events of its own.
export async function liveRPC(action, args = {}, { force = false } = {}) {
  if (!hasIdentity()) throw new Error('Sign in to your Bored account first.');
  const owner = getSession()?.user?.id;
  const session = await freshSession();
  if (!session || session.user.id !== owner) throw new Error('Sign in again to continue.');
  const send = () => request('/rest/v1/rpc/bt_live_rpc', {
    method: 'POST', body: { action, args }, token: session.access_token
  });
  const result = await (action === 'list'
    ? readOnce(owner, session.access_token, 'bt_live_rpc', action, args, send, force) : send());
  if (action !== 'list' && !['heartbeat','hello','actions','game','sync','load','pings'].includes(action)) invalidateReads();
  if (getSession()?.user?.id !== owner) throw new Error('Your account changed. Please try again.');
  // A room code that does not work is answered, not raised (a raised error would undo the server's count of tries):
  // {ok:false, error}. It reads as an ordinary refusal here, and never as a lost connection (it has a status).
  if (result && result.ok === false && typeof result.error === 'string') {
    const refusal = new Error(result.error); refusal.status = 400; throw refusal;
  }
  return result;
}
