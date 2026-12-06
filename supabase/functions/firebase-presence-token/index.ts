import { SignJWT, importPKCS8 } from 'npm:jose@6.1.0';

// This function uses the existing Supabase session and the verified profile RPC.
// The service account is provided by a server-side Edge Function secret, never the client.
const ORIGIN = 'https://bassdrum4.github.io';
const PROJECT = 'bored-arcade-live';
const AUDIENCE = 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const headers = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
  'Vary': 'Origin'
};
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
async function customToken(uid: string, handle: string) {
  const credential = JSON.parse(Deno.env.get('BORED_FIREBASE_SIGNER') || 'null');
  if (credential?.project_id !== PROJECT ||
      !credential.client_email?.endsWith('@' + PROJECT + '.iam.gserviceaccount.com')) {
    throw new Error('Presence signer not configured');
  }
  const key = await importPKCS8(credential.private_key, 'RS256');
  return await new SignJWT({ uid, claims: { boredAccount: true, boredHandle: handle } })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: credential.private_key_id })
    .setIssuer(credential.client_email).setSubject(credential.client_email)
    .setAudience(AUDIENCE).setIssuedAt().setExpirationTime('5m').sign(key);
}
Deno.serve(async (req: Request) => {
  if (req.headers.get('origin') !== ORIGIN) return json(403, { error: 'Origin not allowed' });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  const authorization = req.headers.get('authorization') || '';
  if (!/^Bearer [A-Za-z0-9._-]+$/.test(authorization)) return json(401, { error: 'Sign in first' });
  try {
    const url = Deno.env.get('SUPABASE_URL') || '';
    const apiKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const authHeaders = { apikey: apiKey, Authorization: authorization };
    const res = await fetch(url + '/auth/v1/user', {
      headers: authHeaders, signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return json(401, { error: 'Sign in first' });
    const user = await res.json();
    if (!UUID.test(user.id || '') || user.is_anonymous === true) return json(401, { error: 'Sign in first' });
    const pref = await fetch(url + '/rest/v1/rpc/bored_presence_account', {
      method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'get', args: {} }), signal: AbortSignal.timeout(8000)
    });
    if (!pref.ok) return json(503, { error: 'Presence unavailable' });
    const p = await pref.json();
    if (p.id !== user.id || typeof p.visible !== 'boolean' ||
        typeof p.handle !== 'string' || !p.handle.trim() || p.handle.length > 160) {
      return json(409, { error: 'Profile not ready' });
    }
    // A separate stable HMAC salt prevents guests correlating known Supabase IDs
    // with the opaque account keys in the count-only roster. Never rotate this
    // salt without migrating Firebase preferences and IDs.
    const salt = Deno.env.get('BORED_FIREBASE_UID_SALT') || '';
    if (!/^[0-9a-f]{64}$/i.test(salt)) return json(503, { error: 'Presence unavailable' });
    const opaqueKey = await crypto.subtle.importKey('raw',
      Uint8Array.from(salt.match(/../g)!, b => parseInt(b, 16)),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const digest = await crypto.subtle.sign('HMAC', opaqueKey, new TextEncoder().encode('bored-presence-v1:' + user.id));
    const uid = 'a_' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
    return json(200, { token: await customToken(uid, p.handle), uid, handle: p.handle, visible: p.visible });
  } catch {
    return json(503, { error: 'Presence unavailable' });
  }
});
