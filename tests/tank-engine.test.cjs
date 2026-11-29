// Tank 2: one destructible perimeter, independent rolling dirt, empty void
// beyond a breach. Both clients reproduce every shot using the same seed.


const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = () => import('../src/games/tank-engine.js');

const SEED = 20261102;

// Both lobes sail clean over both tanks and land on the far floor.
function barren() {
  return { seat: 1, drive: 0, angle: 6, power: 24, weapon: 'standard' };
}
function barrenFor(seat) {
  return { ...barren(), seat };
}

// Search the grid for a shot that lands on the other tank through this seed's
// wind; the box is seed-stable but the wind is not, so the tests cannot assume
// one fixed angle.
async function findHit(state, seat) {
  const { replay, advance } = await engine();
  const world = replay(state);
  const before = world.tanks[2 - seat].hp;
  for (let angle = 5; angle <= 85; angle++) {
    for (let power = 6; power <= 24; power++) {
      const shot = { seat, drive: 0, angle, power, weapon: 'standard' };
      let result;
      try { result = advance(state, shot); } catch { continue; }
      if (result.world.tanks[2 - seat].hp < before) return shot;
    }
  }
  return null;
}

test('the four walls meet at the corners to make one ring road', async () => {
  const { BW, BH, BX, BY, T, IW, IH, ringPoint, RING } = await engine();
  assert.equal(RING, 2 * (BW - 2 * T) + 2 * (BH - 2 * T), 'the loop is the inner edge, corner to corner');
  const X0 = BX + T, X1 = X0 + IW, Y0 = BY + T, Y1 = Y0 + IH;
  // ringPoint(0) is the top-left inner corner and increasing s walks
  // top→right→bottom→left; each joint lands exactly on a corner coordinate.
  assert.deepEqual([ringPoint(0).x, ringPoint(0).y], [X0, Y0]);
  assert.deepEqual([ringPoint(IW).x, ringPoint(IW).y], [X1, Y0]);
  assert.deepEqual([ringPoint(IW + IH).x, ringPoint(IW + IH).y], [X1, Y1]);
  assert.deepEqual([ringPoint(IW + IH + IW).x, ringPoint(IW + IH + IW).y], [X0, Y1]);
  const wrap = ringPoint(RING);
  assert.deepEqual([wrap.x, wrap.y], [X0, Y0], 'the loop closes');
  for (let s = 0; s < RING; s += 37) {
    const p = ringPoint(s);
    assert.ok(p.wall >= 0 && p.wall < 4 && p.along >= 0 && p.along <= p.len);
    const onSurface =
      (p.wall === 0 || p.wall === 2) ? p.y === (p.wall === 0 ? Y0 : Y1) :
      p.x === (p.wall === 1 ? X1 : X0);
    assert.ok(onSurface, 'every point sits on its wall surface line');
  }
});

test('the floor is independent from all four destructible perimeter walls', async () => {
  const { opening, replay, IW, IH, T, BX, BW, BY, BH, solidAt, floorDepthAt, depthAt } = await engine();
  const world = replay(opening(SEED)), same = replay(opening(SEED));
  assert.deepEqual(world.depth.map(row => row.length), [IW, IH, IW, IH]);
  assert.deepEqual(world.floor, same.floor, 'ground is seeded and repeatable');
  assert.ok(world.floor.every(d => d < -35 && d > -85), 'floor sits above the bottom wall');
  assert.ok(new Set(world.floor.map(d => Math.round(d))).size > 8, 'the ground is wavy');
  assert.ok(world.depth.every(row => row.every(d => d === 0)), 'box walls start undamaged');
  assert.deepEqual(world.blocks, [], 'nothing floats in the arena');
  const x = BX + BW / 2, y1 = BY + BH - T, floor = y1 + floorDepthAt(world, IW / 2);
  assert.equal(solidAt(world, x, floor - 2), null, 'air above the interior ground');
  assert.equal(solidAt(world, x, floor + 2).kind, 'ground', 'dirt is solid');
  assert.equal(solidAt(world, x, y1).kind, 'wall', 'bottom wall is separate from the dirt');
  assert.equal(depthAt(world, 2, IW / 2), 0, 'floor damage does not erase the perimeter');
  assert.equal(solidAt(world, x, y1 + T + 5), null, 'there is no infinite terrain outside');
});

test('tank drives are clamped to the floor instead of wrapping up walls', async () => {
  const { wrapS, driveS, RING, IW, opening, replay, validateShot, ringPoint } = await engine();
  assert.equal(wrapS(-1), RING - 1, 'generic ring coordinates still wrap for geometry');
  const world = replay(opening(SEED)), tank = world.tanks[0];
  assert.equal(ringPoint(driveS(tank.s, 9999)).wall, 2, 'a drive cannot climb the left wall');
  assert.equal(ringPoint(driveS(tank.s, -9999)).wall, 2, 'a drive cannot climb the right wall');
  const shot = { drive: 600, angle: 45, power: 12, weapon: 'standard' };
  assert.equal(validateShot(world, shot, 1), null);
  assert.notEqual(validateShot(world, { ...shot, drive: IW + 1 }, 1), null);
  assert.notEqual(validateShot(world, { ...shot, drive: 1.5 }, 1), null);
  assert.equal('fuel' in tank, false);
});

test('a shot list replays to the same ground every time', async () => {
  const { opening, replay, advance, RULES } = await engine();
  assert.equal(RULES, 2, 'these tests cover rules version 2');
  const start = opening(987654);
  assert.deepEqual(Object.keys(start).sort(), ['seed', 'shots', 'turn', 'winner'], 'only the seed and shots travel');
  assert.equal(start.turn, 1);
  assert.equal(start.shots.length, 0);
  let state = start;
  for (let i = 0; i < 4; i++) {
    const shot = await findHit(state, state.turn);
    assert.ok(shot, 'seat ' + state.turn + ' can reach the other tank');
    state = advance(state, shot).next;
    assert.deepEqual(Object.keys(state).sort(), ['seed', 'shots', 'turn', 'winner']);
  }
  const once = replay(state), twice = replay(JSON.parse(JSON.stringify(state)));
  assert.equal(JSON.stringify(once.tanks), JSON.stringify(twice.tanks), 'tanks replay identically');
  assert.equal(JSON.stringify(once.depth), JSON.stringify(twice.depth), 'the wall damage replays identically');
  assert.equal(JSON.stringify(once.floor), JSON.stringify(twice.floor), 'the floor damage replays identically');
  assert.equal(JSON.stringify(once.blockHoles), JSON.stringify(twice.blockHoles), 'block holes replay identically');
  assert.equal(JSON.stringify(once.trails), JSON.stringify(twice.trails), 'the flight replays identically');
  assert.ok(once.tanks[0].hp < 100 && once.tanks[1].hp < 100, 'both sides took real damage');
  assert.equal(replay(opening(987654)).seed, once.seed);
});

test('the engine never reads the clock or the dice', async () => {
  const { windOf, random } = await engine();
  assert.equal(random(42)(), random(42)(), 'the stream is a pure function of the seed');
  for (let i = 0; i < 30; i++) {
    const w = windOf(SEED, i);
    assert.equal(w, windOf(SEED, i), 'wind is pure in seed and index');
  }
});

test('shots are bounded: your turn, a legal barrel and shells in hand', async () => {
  const { opening, replay, advance } = await engine();
  const { validateShot } = await engine();
  const state = opening(SEED), world = replay(state);
  const seat = 1;
  const legal = { drive: 0, angle: 45, power: 12, weapon: 'standard' };
  assert.equal(validateShot(world, legal, seat), null);
  assert.notEqual(validateShot(world, legal, 2), null);
  assert.notEqual(validateShot(world, legal, 3), null);
  assert.notEqual(validateShot(world, { ...legal, angle: 4 }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, angle: 86 }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, angle: 45.5 }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, power: 0 }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, power: 25 }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, weapon: 'nuke' }, seat), null);
  assert.notEqual(validateShot(world, { ...legal, weapon: 'heavy' }, seat), null);
  assert.throws(() => advance(state, { ...legal, seat: 2 }), /not your turn/);
  // the stored move is the wire format Bored Together subscribes to
  const after = advance(state, { seat: 1, drive: 0, angle: 45, power: 20, weapon: 'standard' });
  assert.deepEqual(after.move, { seat: 1, drive: 0, angle: 45, power: 20, weapon: 'standard' });
  assert.equal(after.next.turn, 2);
  assert.equal(after.world.turn, 2);
});

// A shot the aiming ghost calls a hull hit, so the test is about the direct
// strike and not about splash from the wall behind it.
async function findDirect(state, seat) {
  const { replay, guide } = await engine();
  const world = replay(state);
  for (let angle = 5; angle <= 85; angle++) {
    for (let power = 6; power <= 24; power++) {
      const g = guide(world, seat, angle, power, 'standard');
      if (g.hit && typeof g.hit === 'object' && g.hit.kind === 'tank' && g.hit.seat !== seat) {
        return { seat, drive: 0, angle, power, weapon: 'standard' };
      }
    }
  }
  return null;
}

test('a direct hit soaks damage in and digs the ground behind the hull', async () => {
  const { opening, replay, advance, guide, windOf, floorDepthAt, ringPoint, T, MAXHP, supported } = await engine();
  const state = opening(SEED);
  const world = replay(state);
  const shot = await findDirect(state, 1);
  assert.ok(shot, 'seat 1 can reach seat 2 on this seed');
  const dry = guide(world, 1, shot.angle, shot.power, shot.weapon);
  assert.equal(dry.hit.kind, 'tank', 'the aiming ghost promises a hit');
  assert.equal(dry.wind, windOf(state.seed, world.shotCount), 'the ghost previews the real wind for the shot');
  const result = advance(state, shot);
  assert.ok(result.world.tanks[1].hp < MAXHP && result.world.tanks[1].hp > 0, 'the enemy soaked real damage');
  assert.equal(result.world.tanks[0].hp, MAXHP, 'the shooter is untouched');
  const enemy = result.world.tanks[1];
  const dug = floorDepthAt(result.world, ringPoint(enemy.s).along);
  assert.ok(dug > floorDepthAt(world, ringPoint(enemy.s).along), 'every hull hit digs below the original ground');
  assert.ok(dug < T, 'one standard shell cannot break through the raised floor');
  assert.equal(supported(result.world, enemy), true, 'so the target is still standing');
  assert.equal(result.world.events.some(e => e.kind === 'hit' && e.seat === 2), true, 'the impact is on the record');
  assert.equal(result.world.events.some(e => e.kind === 'fell_out'), false, 'nobody fell');
  assert.equal(result.world.winner, null);
});

test('repeated impacts tunnel through soil and can also break the exposed bottom wall', async () => {
  const { opening, replay, carveAt, floorDepthAt, floorBreached, depthAt, supported, ringPoint, tankSurface, CARVE, BITE, solidAt } = await engine();
  const world = replay(opening(4242)), tank = world.tanks[0], spot = ringPoint(tank.s);
  const initial = floorDepthAt(world, spot.along), surface = tankSurface(world, tank);
  assert.ok(initial < 0);
  carveAt(world, surface.x, surface.y, CARVE.standard, BITE.standard);
  assert.ok(floorDepthAt(world, spot.along) > initial, 'shell digs a bowl');
  assert.ok(tankSurface(world, tank).y > surface.y, 'tank sinks into its crater');
  assert.equal(supported(world, tank), true);
  assert.equal(depthAt(world, 2, spot.along), 0, 'early craters leave the separate bottom wall intact');
  for (let i = 0; i < 10; i++) {
    const crater = tankSurface(world, tank);
    carveAt(world, crater.x, crater.y, CARVE.standard, BITE.standard);
  }
  assert.equal(floorBreached(world, spot.along), true, 'dirt is completely punctured');
  assert.equal(supported(world, tank), false, 'tank loses footing');
  assert.equal(solidAt(world, surface.x, surface.y + 20), null, 'soil hole is truly open');
  assert.ok(depthAt(world, 2, spot.along) > 0, 'once soil is thin, later blasts reach the bottom wall too');
  assert.equal(solidAt(world, surface.x, ringPoint(tank.s).y), null, 'the fully broken bottom exposes the void');
});

test('one perimeter line dents and eventually opens into empty space', async () => {
  const { opening, replay, carveAt, depthAt, breached, solidAt, BX, BY, BH, T, CARVE, BITE } = await engine();
  const world = replay(opening(SEED));
  const x = BX + T, y = BY + BH / 2, along = BY + BH - T - y;
  assert.equal(solidAt(world, x - 1, y).kind, 'wall');
  carveAt(world, x, y, CARVE.standard, BITE.standard);
  assert.ok(depthAt(world, 3, along) > 0, 'the edge moves back where hit');
  assert.equal(solidAt(world, x - 1, y), null, 'the dent is empty');
  assert.equal(solidAt(world, x - T + 1, y).kind, 'wall');
  for (let i = 0; i < 4; i++) carveAt(world, x, y, CARVE.standard, BITE.standard);
  assert.equal(breached(world, 3, along), true, 'repeated impacts punch through the only wall');
  assert.equal(solidAt(world, x - T / 2, y), null, 'an escaped shot finds empty exterior');
});

test('powerups rest on whatever floor is left', async () => {
  const { opening, replay, advance, POWERUPS, BY, BH, T } = await engine();
  const floor = BY + BH - T;
  let state = opening(SEED);
  state = advance(state, barrenFor(1)).next;
  let world = replay(state);
  assert.equal(world.powerups.length, 0, 'nothing has spawned yet');
  state = advance(state, barrenFor(2)).next;
  world = replay(state);
  assert.ok(world.powerups.length >= 1, 'the first spawn lands after the second shot');
  for (const pu of world.powerups) {
    assert.ok(POWERUPS.some(p => p.key === pu.key), 'the kind comes from the published table');
    assert.ok(pu.y < floor - 25, 'it rests on the raised floor surface');
  }
  assert.equal(world.powerups.length <= 4, true, 'at most a handful on the floor');
});

test('mines are plants, not warheads: the shell parks itself in the wall', async () => {
  const { opening, replay, guide, CARVE, RANGE, BITE, T } = await engine();
  const world = replay(opening(SEED));
  let plant = null;
  for (let a = 5; a <= 85 && !plant; a++) {
    for (let p = 1; p <= 24 && !plant; p++) {
      const g = guide(world, 1, a, p, 'mine');
      if (typeof g.hit !== 'string' && g.hit.kind === 'plant') plant = g.hit;
    }
  }
  assert.ok(plant, 'a mine can always find some wall to park in');
  assert.ok(plant.x !== undefined && plant.y !== undefined, 'the plant has a place');
  assert.ok(CARVE.mine > CARVE.standard, 'mines carve wider than plain shells');
  assert.ok(BITE.mine > T, 'a mine digs through the wall in one go');
  assert.ok(RANGE.mine > RANGE.standard, 'mines blast wider than plain shells');
});

test('ricochets spend their two bounces and still land', async () => {
  const { opening, replay, guide } = await engine();
  const world = replay(opening(SEED));
  let landed = 0, stretched = 0;
  for (let a = 5; a <= 85; a++) {
    for (let p = 6; p <= 24; p++) {
      const g = guide(world, 1, a, p, 'ricochet');
      if (typeof g.hit !== 'string') {
        landed++;
        if (g.trail.length > 40) stretched++;
      }
    }
  }
  assert.ok(landed > 0, 'ricochets can land');
  assert.ok(stretched > 0, 'at least one ricochet travels farther than a direct shot');
});

test('the winner is the tank still standing and the replay agrees', async () => {
  const { opening, replay, advance, consistent } = await engine();
  let state = opening(777);
  let guard = 0;
  while (!state.winner && guard++ < 40) {
    const shot = await findHit(state, state.turn);
    assert.ok(shot, 'both sides can still reach each other');
    state = advance(state, shot).next;
  }
  assert.ok(state.winner, 'one side runs dry');
  assert.equal(state.turn, null);
  const settled = replay(state);
  assert.equal(settled.winner, state.winner, 'the stored winner matches what the shots replay to');
  assert.equal(settled.tanks[state.winner - 1].hp > 0, true, 'the winner is the tank alive');
  assert.equal(consistent(state), true);
  assert.equal(consistent({ ...state, winner: 3 - state.winner }), false, 'a forged result is caught');
  assert.equal(consistent({ ...state, shots: state.shots.slice(1) }), false, 'a truncated shot list betrays its winner');
});

test('new games open on the floor facing each other with fresh kit', async () => {
  const { opening, replay, MAXHP, RULES, ringPoint } = await engine();
  assert.equal(RULES, 2);
  const world = replay(opening(1));
  assert.equal(world.tanks.length, 2);
  world.tanks.forEach((tank, i) => {
    assert.equal(tank.hp, MAXHP);
    assert.deepEqual(tank.ammo, { heavy: 0, cluster: 0, mine: 0, ricochet: 0 });
    assert.equal(tank.dir, i === 0 ? -1 : 1, 'the barrel leans at the other tank');
    assert.equal(tank.falling, null);
    const s = tank.s;
    assert.ok(s > 0 && s < 2728, 'the seat starts on the ring');
    assert.equal(ringPoint(s).wall, 2, 'tanks start on the floor, not the wall');
  });
  assert.equal(world.powerups.length, 0, 'fresh worlds carry no mishaps');
});

test('Tank 2 remains registered and its playable document parses', async () => {
  const { ORDER, EXTERNS, PAYLOAD_SLUGS } = await import('../src/games/catalog.js');
  assert.ok(ORDER.some(([slug]) => slug === 'tank2'), 'Tank 2 remains in the catalog');
  assert.equal('tank2' in EXTERNS, false, 'the game is hosted as a Bored document');
  assert.ok(PAYLOAD_SLUGS.includes('tank2'), 'the hub can load it');

  const html = fs.readFileSync(path.join(__dirname, '../src/games/content/tank2.html'), 'utf8');
  const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.some(([, code]) => code.trim()), 'gameplay JavaScript exists');
  for (const [, code] of scripts) assert.doesNotThrow(() => new (require('node:vm').Script)(code));
  // In-browser score and multiplayer wiring is covered by the shared hub browser suites.
});

test('Builder shells create persistent destructible cover without damaging tanks', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/games/content/tank2.html'), 'utf8');
  const core = html.split('// -- CORE BEGIN --')[1].split('// -- CORE END --')[0];
  const { TankGame, STEP, WEAPONS } = require('node:vm').runInNewContext(core + '\n;({TankGame, STEP, WEAPONS})');
  const g = new TankGame(1729, 'local');
  const t = g.tanks[0];
  assert.equal(t.inventory.builder, 2);
  assert.equal(g.selectWeapon('ricochet'), false);
  assert.equal(g.selectWeapon('builder'), true);
  const before = g.world.data.reduce((a,b)=>a+Number(b!==0),0);
  const hp = g.tanks.map(t=>t.hp).join(',');
  t.angle=90; t.power=45;
  assert.equal(g.shoot(), true);
  assert.equal(t.inventory.builder, 1);
  for(let i=0;i<2000&&g.phase==='flight';i++)g.tick(STEP);
  assert.equal(g.lastBlast.kind, 'builder');
  assert.equal(g.tanks.map(t=>t.hp).join(','), hp);
  assert.ok(g.world.data.reduce((a,b)=>a+Number(b!==0),0)>before);
  const {x,y}=g.lastBlast;
  assert.ok(g.world.carve(x,y,WEAPONS.builder.radius)>0);
  assert.ok(g.world.dirty);
  // A direct hull impact cannot fill the tank's collision footprint.
  const victim=g.tanks[1];
  g.buildCover(victim.x,victim.y);
  assert.equal(g.world.solid(victim.x,victim.y),false);
  assert.equal(g.world.solid(victim.x,victim.y-10),false);
});
