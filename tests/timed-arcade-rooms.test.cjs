const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { database, as, ids, enroll } = require('./together-db.cjs');
const sql = p => readFileSync(path.join(__dirname, '..', p), 'utf8');
const TIMED = sql('supabase/migrations/20261215104900_timed_arcade_rooms.sql');
const CONFIG = { unjoined: 'drop', cpus: 0, timer: 0, mode: 'ffa' };
const [a, b] = ids;
function date(v) { assert.ok(Number.isFinite(Date.parse(v)), 'server supplies an ISO timestamp'); return Date.parse(v); }

test('combined migration keeps old rooms and shares one start and action timeline with both seats', async t => {
  const db = await database();
  t.after(() => db.close());
  await db.exec(sql('sql/shotgun_roulette_multiplayer.sql'));
  await db.exec(sql('sql/shotgun_roulette_mp_invite.sql'));
  for (const user of [a, b]) await enroll(db, user);
  const rpc = (user, op, args) => as(db, user, async () => (await db.query(
    'select public.bt_live_rpc($1,$2::jsonb) result', [op, JSON.stringify(args)]
  )).rows[0].result);
  async function start(game) {
    const r = await rpc(a, 'create', { game, config: CONFIG, capacity: 2 });
    await rpc(b, 'join_code', { code: r.code });
    await rpc(b, 'lobby_set', { id: r.id, ready: true });
    return rpc(a, 'start', { id: r.id });
  }
  const old = await start('shotgun-roulette');
  await db.exec(TIMED);
  await db.exec(TIMED);
  for (const game of ['ashcrown', 'shotgun-roulette', 'magma-storm', 'pokedoku']) {
    await t.test(game, async () => {
      const g = game === 'shotgun-roulette' ? old : await start(game);
      assert.equal(g.game, game);
      assert.equal(g.status, 'active');
      assert.equal(g.start.seats.length, 2);
      const timed = game === 'magma-storm' || game === 'pokedoku';
      const request_id = randomUUID();
      await rpc(a, 'send', { id: g.id, type: game === 'magma-storm' ? 'flip' : 'progress', args: {}, request_id });
      const reads = [];
      for (const user of [a, b]) reads.push(await rpc(user, 'sync', { id: g.id, after: 0 }));
      assert.equal(reads[0].actions.length, 1);
      assert.deepEqual(reads[0].actions, reads[1].actions);
      const reopened = await rpc(b, 'game', { id: g.id });
      assert.equal(reopened.started_at, g.started_at);
      if (timed) {
        const actionAt = date(reads[0].actions[0].at);
        assert.ok(actionAt >= date(g.started_at));
        assert.ok(date(reads[0].server_now) >= actionAt);
        assert.ok(date(reopened.server_now) >= date(g.server_now));
      } else {
        assert.equal(reads[0].actions[0].at, undefined);
        assert.equal(reads[0].server_now, undefined);
      }
    });
  }
});
