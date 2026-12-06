const { test } = require('node:test');
const assert = require('node:assert/strict');

test('popular sorting uses distinct-player rank, not repeated starts', async () => {
  const { popularityRanks, sortPopularGames } = await import('../src/hub/popularity.js');
  const rankings = popularityRanks([
    {game: 'clicker', ranking: 2}, {game: 'krillion', ranking: 1},
    {game: 'trackbound', ranking: 1}, {game: 'bad', ranking: -1},
    {game: 'clicker', ranking: 3}, {game: '', ranking: 4}
  ]);
  const games = [['new-game','New'], ['clicker','Clicker'], ['trackbound','Trackbound'],
    ['krillion','Krillion'], ['old-game','Old']];
  assert.deepEqual(sortPopularGames(games, rankings).map(row => row[0]),
    ['trackbound','krillion','clicker','new-game','old-game']);
  assert.equal(rankings.has('bad'), false);
  assert.equal(rankings.get('clicker'), 2);
});

test('a new game is boosted above the ranked shelf until its window closes', async () => {
  const { sortPopularGames } = await import('../src/hub/popularity.js');
  const ranks = new Map([['clicker', 1], ['trackbound', 2]]);
  const games = () => [['clicker','Clicker'], ['trackbound','Trackbound'], ['fresh','Fresh'], ['old','Old']];
  const launches = { fresh: '2026-11-16' };
  assert.deepEqual(
    sortPopularGames(games(), ranks, { launches, now: Date.parse('2026-11-17T12:00:00Z') })
      .map(row => row[0]),
    ['fresh','clicker','trackbound','old']);
  // Four days later the boost has ended and the unranked game drops back below
  // the ranked ones, which is what the window is there to prevent.
  assert.deepEqual(
    sortPopularGames(games(), ranks, { launches, now: Date.parse('2026-11-20T12:00:00Z') })
      .map(row => row[0]),
    ['clicker','trackbound','fresh','old']);
});

test('popular fallback preserves newest order and ignores invalid ranking payloads', async () => {
  const { popularityRanks, sortPopularGames } = await import('../src/hub/popularity.js');
  const games = [['a','A'], ['b','B']];
  assert.deepEqual(sortPopularGames(games, popularityRanks(null)), games);
  assert.equal(popularityRanks([{game:'a',ranking:'not a number'}]).size, 0);
  assert.deepEqual(sortPopularGames(games, popularityRanks([{game:'b',ranking:1}]))
    .map(row => row[0]), ['b','a']);
});


test('Crossword editorial spotlight expires at Detroit midnight November 25', async () => {
  const { sortPopularGames, isFeatured } = await import('../src/hub/popularity.js');
  const featuredUntil = { crossword: '2026-11-25T05:00:00Z' };
  const launches = { new: '2026-11-21T05:00:00Z', crossword: '2026-11-20' };
  const games = () => [['new','New'], ['clicker','Clicker'], ['crossword','Crossword']];
  const ranks = new Map([['clicker', 1], ['crossword', 99]]);
  const active = Date.parse('2026-11-24T23:59:00-05:00');
  assert.equal(isFeatured('crossword', featuredUntil, active), true);
  assert.deepEqual(sortPopularGames(games(), ranks, { launches, featuredUntil, now: active }).map(x => x[0]), ['crossword', 'new', 'clicker']);
  const expired = Date.parse('2026-11-25T00:00:00-05:00');
  assert.equal(isFeatured('crossword', featuredUntil, expired), false);
  assert.deepEqual(sortPopularGames(games(), ranks, { launches, featuredUntil, now: expired }).map(x => x[0]), ['clicker', 'crossword', 'new']);
});

test('NEW expires at exactly 96 elapsed hours, even across DST', async () => {
  const { isNewGame, nextLaunchExpiry } = await import('../src/hub/popularity.js');
  const launch = '2026-10-31T21:30:00-04:00';
  const at = Date.parse(launch), expiry = at + 96 * 3600000;
  const launches = {fresh: launch};
  assert.equal(isNewGame('fresh', launches, at-1), false);
  assert.equal(isNewGame('fresh', launches, at), true);
  assert.equal(isNewGame('fresh', launches, expiry-1), true);
  assert.equal(nextLaunchExpiry(launches, at), expiry);
  assert.equal(isNewGame('fresh', launches, expiry), false);
  assert.equal(nextLaunchExpiry(launches, expiry), Infinity);
  assert.equal(isNewGame('missing', launches, at), false);
});

test('popularity cache rolls over at the server snapshot cutoff, not midnight', async () => {
  const { popularityCacheDay } = await import('../src/hub/popularity.js');
  assert.equal(popularityCacheDay(Date.parse('2026-11-24T07:06:59Z')), '2026-11-23');
  assert.equal(popularityCacheDay(Date.parse('2026-11-24T07:07:00Z')), '2026-11-24');
});

test('all launches, not just four, pin newest first and expire into selected sorting', async () => {
  const { sortPopularGames, pinNewGames, isNewGame } = await import('../src/hub/popularity.js');
  const now = Date.parse('2026-12-05T12:00:00Z');
  const launches = Object.fromEntries(Array.from({length: 6}, (_,i) => ['g'+i, new Date(now-i*3600000).toISOString()]));
  const games = [['old','Old'], ...Object.keys(launches).reverse().map(slug => [slug,slug])];
  const expected = [...Object.keys(launches), 'old'];
  assert.deepEqual(pinNewGames(games.slice(), launches, now).map(x=>x[0]), expected);
  assert.deepEqual(sortPopularGames(games.slice(), new Map([['old',1]]), {launches, now}).map(x=>x[0]), expected);
  assert.ok(Object.keys(launches).every(slug => isNewGame(slug, launches, now)));
  assert.deepEqual(pinNewGames(games.slice(), launches, now+96*3600000), games);
  assert.deepEqual(sortPopularGames(games.slice(), new Map([['old',1]]), {launches, freshGames: Object.keys(launches), now: now+96*3600000}), games);
});
