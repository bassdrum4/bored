import { SignJWT, importPKCS8 } from 'npm:jose@6.1.0';
import { planCleanup } from './cleanup.mjs';

// Owner-only reading and writing of Bored's Realtime Database presence tree.
// The browser never receives a Firebase credential: this function checks the
// caller's own analytics-admin row with the caller's token, then writes with the
// server-only service account. Only `presence` and its descendants are reachable,
// and stored values must stay booleans or short strings so the roster cannot be
// corrupted by a typo.
const ORIGIN = 'https://bassdrum4.github.io';
const PROJECT = 'bored-arcade-live';
// Both hostnames name the same us-central1 database. A 404 from the first one
// means the request never reached it, so the second is tried before giving up.
const HOSTS = ['https://' + PROJECT + '-default-rtdb.firebaseio.com/', 'https://' + PROJECT + '.firebaseio.com/'];
const SCOPE = 'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const BODY_LIMIT = 200000;
const headers = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
  'Vary': 'Origin'
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });

function pathAllowed(path: unknown) {
  if (typeof path !== 'string' || !path.length || path.length > 300) return false;
  if (path === 'presence') return true;
  const parts = path.split('/');
  return parts.length >= 2 && parts.length <= 6 && parts[0] === 'presence' &&
    parts.slice(1).every(part => SEGMENT.test(part));
}
function valueAllowed(value: unknown) {
  let leaves = 0;
  const walk = (node: unknown, depth: number): boolean => {
    if (depth > 5 || !node || typeof node !== 'object' || Array.isArray(node)) return false;
    for (const [key, item] of Object.entries(node)) {
      if (!SEGMENT.test(key)) return false;
      if (item && typeof item === 'object') {
        if (!walk(item, depth + 1)) return false;
      } else {
        const leaf = item === true || item === false ||
          (typeof item === 'string' && item.length > 0 && item.length <= 160);
        if (!leaf || ++leaves > 5000) return false;
      }
    }
    return true;
  };
  return !!value && typeof value === 'object' && !Array.isArray(value) && walk(value, 1);
}
// A Google access token from the project's own service account. If this step
// fails, the reason is reported instead of hidden behind a generic error: the
// usual causes are a missing secret and a wrong project in the credential.
async function serviceToken() {
  const credential = JSON.parse(Deno.env.get('BORED_FIREBASE_SIGNER') || 'null');
  if (credential?.project_id !== PROJECT ||
      !credential.client_email?.endsWith('@' + PROJECT + '.iam.gserviceaccount.com')) {
    throw new Error('The Firebase service account is missing or belongs to another project');
  }
  const key = await importPKCS8(credential.private_key, 'RS256');
  const tokenUrl = 'https://oauth2.googleapis.com/token';
  const assertion = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: credential.private_key_id })
    .setIssuer(credential.client_email).setSubject(credential.client_email)
    .setAudience(tokenUrl).setIssuedAt().setExpirationTime('5m').sign(key);
  const auth = await fetch(tokenUrl, {
    method: 'POST', signal: AbortSignal.timeout(8000),
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
  });
  if (!auth.ok) {
    const detail = (await auth.text()).slice(0, 200);
    console.error('firebase-presence-admin: token endpoint ' + auth.status + ' ' + detail);
    throw new Error('Google refused the service credential (HTTP ' + auth.status + ')');
  }
  const token = (await auth.json()).access_token;
  if (typeof token !== 'string') throw new Error('Google returned no access token');
  return token;
}

Deno.serve(async (req: Request) => {
  if (req.headers.get('origin') !== ORIGIN) return json(403, { error: 'Origin not allowed' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  const authorization = req.headers.get('authorization') || '';
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization)) return json(401, { error: 'Sign in first' });
  let body: { action?: unknown; path?: unknown; value?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: 'Bad request' }); }
  const action = body.action, path = body.path;
  if (action !== 'read' && action !== 'write' && action !== 'delete' && action !== 'scan-cleanup' && action !== 'cleanup') return json(400, { error: 'Bad request' });
  if ((action === 'scan-cleanup' || action === 'cleanup') && path !== 'presence') return json(400, { error: 'Cleanup only applies to presence' });
  if (!pathAllowed(path)) return json(400, { error: 'Only the presence tree can be edited' });
  if (action !== 'read') {
    if (action === 'write' && JSON.stringify(body.value ?? null).length > BODY_LIMIT)
      return json(413, { error: 'That is too much data for one edit' });
    if (action === 'write' && !valueAllowed(body.value))
      return json(400, { error: 'Presence values must be true, false or a short string' });
  }
  const url = Deno.env.get('SUPABASE_URL') || '', apiKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
  if (!url || !apiKey) return json(503, { error: 'Firebase unavailable' });
  const authHeaders = { apikey: apiKey, Authorization: authorization };
  let token: string;
  let user: { id?: string };
  try {
    const userRes = await fetch(url + '/auth/v1/user', { headers: authHeaders, signal: AbortSignal.timeout(8000) });
    if (!userRes.ok) return json(401, { error: 'Sign in first' });
    user = await userRes.json();
    if (!UUID.test(user.id || '')) return json(401, { error: 'Sign in first' });
  } catch {
    return json(503, { error: 'Sign-in check unavailable' });
  }
  try {
    const adminRes = await fetch(url + '/rest/v1/analytics_admins?select=user_id&user_id=eq.' +
      encodeURIComponent(user.id!), { headers: authHeaders, signal: AbortSignal.timeout(8000) });
    if (!adminRes.ok) return json(403, { error: 'Admin access required' });
    const rows = await adminRes.json();
    if (!Array.isArray(rows) || !rows.some((row: { user_id?: string }) => row.user_id === user.id))
      return json(403, { error: 'Admin access required' });
  } catch {
    return json(503, { error: 'Admin check unavailable' });
  }
  try {
    token = await serviceToken();
  } catch (error) {
    return json(503, { error: error instanceof Error ? error.message : 'Firebase is not available' });
  }
  // Read and conditionally replace only the presence subtree. If a client
  // reconnects or changes preferences between read and write, Firebase's ETag
  // rejects the whole write; recalculate from fresh data instead.
  if (action === 'scan-cleanup' || action === 'cleanup') {
    const auth = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    try {
      let host = HOSTS[0];
      const read = () => fetch(host + 'presence.json', {
        headers: { ...auth, 'X-Firebase-ETag': 'true' }, signal: AbortSignal.timeout(10000)
      });
      for (let attempt = 0; attempt < 3; attempt++) {
        let res = await read();
        if (res.status === 404 && host === HOSTS[0]) { host = HOSTS[1]; res = await read(); }
        if (!res.ok) return json(502, { error: 'Firebase refused the cleanup scan (HTTP ' + res.status + ')' });
        const etag = res.headers.get('etag');
        if (!etag) return json(502, { error: 'Firebase returned no revision; nothing was deleted.' });
        const { value, ...counts } = planCleanup(await res.json());
        if (action === 'scan-cleanup' || !counts.total) return json(200, { ok: true, ...counts, deleted: 0 });
        const write = await fetch(host + 'presence.json', {
          method: 'PUT', headers: { ...auth, 'if-match': etag }, body: JSON.stringify(value),
          signal: AbortSignal.timeout(10000)
        });
        if (write.status === 412) continue;
        if (!write.ok) return json(502, { error: 'Firebase refused cleanup (HTTP ' + write.status + ')' });
        return json(200, { ok: true, ...counts, deleted: counts.total });
      }
      return json(409, { error: 'Presence changed during cleanup. Try again; nothing was deleted.' });
    } catch (error) {
      return json(503, { error: error instanceof Error ? error.message : 'Could not complete cleanup' });
    }
  }
  const suffix = String(path).split('/').map(encodeURIComponent).join('/') + '.json';
  const send = (host: string) => fetch(host + suffix, {
    method: action === 'read' ? 'GET' : action === 'delete' ? 'DELETE' : 'PUT',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    ...(action === 'write' ? { body: JSON.stringify(body.value) } : {}),
    signal: AbortSignal.timeout(10000)
  });
  let res: Response;
  let text = '';
  try {
    res = await send(HOSTS[0]);
    text = await res.text();
    if (res.status === 404) {
      const second = await send(HOSTS[1]);
      const secondText = await second.text();
      if (second.ok || second.status !== 404) { res = second; text = secondText; }
    }
  } catch {
    return json(503, { error: 'The database did not answer' });
  }
  if (!res.ok) {
    // Report the database's own reason. It names a missing permission, a wrong
    // database URL or a rejected value, which no generic message can do.
    const detail = text.slice(0, 300);
    console.error('firebase-presence-admin: RTDB ' + action + ' ' + path + ' -> ' + res.status + ' ' + detail);
    return json(502, { error: 'Firebase rejected the request (HTTP ' + res.status + ')', detail });
  }
  let value: unknown = null;
  try { value = text ? JSON.parse(text) : null; } catch { /* writes answer with the stored value or null */ }
  return json(200, { ok: true, path, value });
});
