import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Scoped CI and trusted automerge share exactly the same path policy.
const groups = {
  'civ-lite': [/^src\/games\/content\/ashcrown\.html$/, /^src\/games\/previews\/ashcrown\.webp$/, /^tests\/ashcrown-browser\.test\.cjs$/],
  'pokedoku': [/^src\/games\/content\/pokedoku\.html$/, /^src\/games\/previews\/pokedoku\.svg$/, /^tests\/pokedoku\.test\.cjs$/],
  'poke-idle': [/^src\/games\/content\/poke-idle\.html$/, /^src\/games\/previews\/poke-idle\.svg$/, /^tests\/poke-idle\.test\.cjs$/],
  'poke-gacha': [/^src\/games\/content\/poke-gacha\.html$/, /^src\/games\/content\/poke-gacha\/.+$/, /^docs\/poke-gacha-[^/]+\.md$/, /^src\/games\/previews\/poke-gacha\.svg$/, /^src\/hub\/(?:gacha|td|gacha-dex)\.js$/, /^scripts\/(?:economy-sim\.mjs|gacha-dex\.mjs|gacha-art\.py)$/, /^tests\/(?:gacha|poke-gacha|td)\.test\.cjs$/],
  'relic-song': [/^src\/games\/content\/relic-song\.html$/, /^src\/hub\/relic-song\.js$/, /^tests\/relic-song\.test\.cjs$/, /^scripts\/relic-song-table\.mjs$/, /^src\/games\/previews\/relic-song\.(?:svg|webp)$/, /^docs\/relic-song-[^/]+\.md$/, /^src\/games\/content\/relic-song-charts\/[a-z0-9-]+\.json$/],
  'shotgun-roulette': [/^src\/hub\/roulette\.js$/, /^src\/games\/content\/shotgun-roulette\.html$/, /^tests\/(?:together-)?shotgun-roulette(?:-mp(?:-sql)?)?\.test\.cjs$/, /^src\/games\/previews\/shotgun-roulette\.svg$/],
  'poke-center': [/^src\/hub\/(?:poke-center(?:-collection)?|locker|secrets)\.js$/, /^src\/hub\/poke-center\.css$/, /^src\/games\/previews\/poke-center\.(?:svg|webp)$/, /^tests\/poke-center\.test\.cjs$/],
  'magma-storm': [/^src\/games\/content\/magma-storm\.html$/, /^src\/games\/previews\/magma-storm\.(?:svg|webp)$/, /^src\/hub\/magma\.js$/, /^tests\/magma-storm\.test\.cjs$/],
  // Dungeon Deal's rules live in the database, so its Together suite travels with it.
  'dungeon-deal': [/^src\/games\/content\/dungeon-deal\.html$/, /^src\/games\/previews\/dungeon-deal\.(?:svg|webp)$/, /^tests\/dungeon-deal\.test\.mjs$/, /^tests\/together-dungeon-deal\.test\.cjs$/],
};
// Documentation assets must be non-executable and belong to a known game.
const gameDocs = /^docs\/(?:screenshots\/)?(ashcrown|civ-lite|pokedoku|poke-idle|poke-gacha|relic-song|shotgun-roulette|poke-center(?:-v2|-collection)?|magma-storm|dungeon-deal)\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.(?:md|png|webp|jpg|jpeg|gif)$/;
function docsGroup(file) {
  const match = gameDocs.exec(file);
  if (!match) return [];
  const name = match[1];
  return [name === 'ashcrown' ? 'civ-lite' : name.startsWith('poke-center') ? 'poke-center' : name];
}
const sharedSprites = /^src\/games\/content\/pokedoku\/sprites\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|webp|jpg|jpeg|gif)$/;
export function classify(paths) {
  const games = new Set();
  if (!paths.length) return { full: true, games: [] };
  for (const file of paths) {
    const matches = sharedSprites.test(file) ? ['pokedoku','poke-idle','poke-gacha'] : [...new Set([...Object.keys(groups).filter(g => groups[g].some(p => p.test(file))), ...docsGroup(file)])];
    if (!matches.length) return { full: true, games: [] };
    matches.forEach(game => games.add(game));
  }
  return { full: false, games: [...games].sort() };
}
export function detect(env = process.env) {
  if (env.GITHUB_EVENT_NAME !== 'pull_request' || !/^[a-f0-9]{40}$/.test(env.CI_BASE_SHA || '')) return { full: true, games: [] };
  try {
    // GitHub checks out a synthetic merge commit. Compare that exact tree to
    // its first parent, not a potentially stale PR head or a moving main.
    const parent = execFileSync('git', ['rev-parse', 'HEAD^1'], { encoding: 'utf8' }).trim();
    if (parent !== env.CI_BASE_SHA) return { full: true, games: [] };
    const diff = execFileSync('git', ['diff', '--name-status', '-z', '--no-renames', parent, 'HEAD'], { encoding: 'utf8' }).split('\0');
    diff.pop();
    const paths = [];
    for (let i = 0; i < diff.length; i += 2) {
      if (!['A', 'M'].includes(diff[i]) || !diff[i+1]) return { full: true, games: [] };
      paths.push(diff[i+1]);
    }
    return classify(paths);
  } catch { return { full: true, games: [] }; }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = detect();
  console.log(JSON.stringify(result));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'full=' + result.full + '\ngames=' + result.games.join(' ') + '\n');
}
