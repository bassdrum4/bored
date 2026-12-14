import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createStoryShelf } from './story-shelf.mjs';

const ORIGIN = 'https://bassdrum4.github.io';
const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const STORY = '22222222-2222-4222-8222-222222222222';

function reply(res, code, value, origin) {
  res.writeHead(code, { 'content-type': 'application/json', 'access-control-allow-origin': origin || 'null' });
  res.end(JSON.stringify(value));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', chunk => { text += chunk; if (text.length > 8192) reject(Error('Too large')); });
    req.on('end', () => resolve(text));
    req.on('error', reject);
  });
}

async function withService(options, run) {
  let listening = 0;
  const stored = [];
  const server = http.createServer((req, res) => {
    listening++;
    void service.handle(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  const service = createStoryShelf({
    verify: async jwt => (jwt === 'good' ? { id: ACCOUNT, handle: 'Ann' } : null),
    reply,
    readBody,
    origins: new Set([ORIGIN]),
    source: () => '127.0.0.1',
    moderateText: options.moderateText || (async () => true),
    supabaseUrl: 'https://example.supabase.co',
    secretKey: 'sb_secret_test',
    fetcher: async (url, init) => {
      stored.push({ url, init });
      return Response.json({ ok: true, id: '33333333-3333-4333-8333-333333333333', at: 1700000000000 });
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    await run({ base, stored, listening: () => listening });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

async function send(base, body, origin = ORIGIN) {
  const response = await fetch(base + '/story-feedback', {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify(body)
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

test('a clean note is stored for the verified account, never the client text', async () => {
  await withService({}, async ({ base, stored }) => {
    const out = await send(base, { jwt: 'good', story: STORY, text: 'The middle chapter drags.' });
    assert.equal(out.status, 200);
    assert.equal(out.body.ok, true);
    assert.equal(stored.length, 1);
    const body = JSON.parse(stored[0].init.body);
    assert.deepEqual(body, { p_story: STORY, p_author: ACCOUNT, p_body: 'The middle chapter drags.' });
    assert.equal(stored[0].init.headers.apikey, 'sb_secret_test');
  });
});

test('a flagged note is refused and never stored', async () => {
  await withService({ moderateText: async () => false }, async ({ base, stored }) => {
    const out = await send(base, { jwt: 'good', story: STORY, text: 'something awful' });
    assert.equal(out.status, 422);
    assert.equal(stored.length, 0);
  });
});

test('moderation failure fails closed and never stores', async () => {
  await withService({ moderateText: async () => { throw Error('down'); } }, async ({ base, stored }) => {
    const out = await send(base, { jwt: 'good', story: STORY, text: 'A good faith note.' });
    assert.equal(out.status, 503);
    assert.equal(stored.length, 0);
  });
});

test('the wrong origin, a bad account and a bad story are refused', async () => {
  await withService({}, async ({ base, stored }) => {
    assert.equal((await send(base, { jwt: 'good', story: STORY, text: 'note' }, 'https://evil.example')).status, 403);
    assert.equal((await send(base, { jwt: 'bad', story: STORY, text: 'note' })).status, 401);
    assert.equal((await send(base, { jwt: 'good', story: 'nope', text: 'note' })).status, 400);
    assert.equal((await send(base, { jwt: 'good', story: STORY, text: '   ' })).status, 400);
    assert.equal(stored.length, 0);
  });
});
