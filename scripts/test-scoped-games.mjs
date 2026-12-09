import { spawnSync } from 'node:child_process';
const groups = {
  'bo-kingdom': ['tests/bo-kingdom.test.cjs'],
  'time-test': ['tests/time-test.test.cjs'],
  'civ-lite': ['tests/ashcrown-browser.test.cjs','tests/game-saves.test.cjs','tests/together-live.test.cjs','tests/room-codes.test.cjs','tests/live-browser.test.cjs'],
  'pokedoku': ['tests/pokedoku.test.cjs'],
  'poke-idle': ['tests/poke-idle.test.cjs','tests/game-saves.test.cjs'],
  'poke-gacha': ['tests/gacha.test.cjs','tests/td.test.cjs','tests/poke-gacha.test.cjs'],
  'relic-song': ['tests/relic-song.test.cjs'],
  'shotgun-roulette': ['tests/shotgun-roulette.test.cjs','tests/shotgun-roulette-mp.test.cjs','tests/shotgun-roulette-mp-sql.test.cjs','tests/together-shotgun-roulette.test.cjs'],
  'poke-center': ['tests/poke-center.test.cjs','tests/gacha.test.cjs','tests/td.test.cjs','tests/relic-song.test.cjs','tests/poke-gacha.test.cjs'],
  'magma-storm': ['tests/magma-storm.test.cjs','tests/shotgun-roulette.test.cjs'],
  'dungeon-deal': ['tests/dungeon-deal.test.mjs','tests/together-dungeon-deal.test.cjs'],
};
const games = process.argv.slice(2);
if (!games.length || games.some(game => !Object.hasOwn(groups, game))) throw new Error('Unknown or empty game scope');
const files = [...new Set(games.flatMap(game => groups[game]))];
if (games.includes('poke-gacha')) {
  const check = spawnSync(process.execPath, ['scripts/gacha-dex.mjs','--check'], {stdio:'inherit'});
  if (check.status !== 0) process.exit(check.status || 1);
}
if (games.includes('relic-song')) {
  const check = spawnSync(process.execPath, ['--check','scripts/relic-song-table.mjs'], {stdio:'inherit'});
  if (check.status !== 0) process.exit(check.status || 1);
}
const result = spawnSync(process.execPath, ['--test', ...files], {stdio:'inherit'});
process.exit(result.status ?? 1);
