const test = require('node:test');
const assert = require('node:assert/strict');
test('all allowlisted games have a narrow scope and unknown/shared changes fail closed', async () => {
  const { classify, detect } = await import('../scripts/ci-scope.mjs');
  for (const [file,game] of Object.entries({
    'src/games/content/ashcrown.html':'civ-lite',
    'src/games/content/pokedoku.html':'pokedoku',
    'src/games/content/poke-idle.html':'poke-idle',
    'src/games/content/poke-gacha/anim/1.webp':'poke-gacha',
    'src/hub/gacha.js':'poke-gacha',
    'scripts/gacha-dex.mjs':'poke-gacha',
    'src/hub/relic-song.js':'relic-song',
    'scripts/relic-song-table.mjs':'relic-song',
    'src/games/content/relic-song-charts/onix-rising-ez.json':'relic-song',
    'src/games/content/shotgun-roulette.html':'shotgun-roulette',
    'tests/shotgun-roulette.test.cjs':'shotgun-roulette',
    'tests/shotgun-roulette-mp.test.cjs':'shotgun-roulette',
    'tests/shotgun-roulette-mp-sql.test.cjs':'shotgun-roulette',
    'tests/together-shotgun-roulette.test.cjs':'shotgun-roulette',
    'src/games/content/dungeon-deal.html':'dungeon-deal',
    'src/games/previews/dungeon-deal.webp':'dungeon-deal',
    'tests/dungeon-deal.test.mjs':'dungeon-deal',
    'tests/together-dungeon-deal.test.cjs':'dungeon-deal'
  })) assert.deepEqual(classify([file]), {full:false,games:[game]},file);
  assert.deepEqual(classify(['src/games/content/pokedoku/sprites/shiny/1.png']), {full:false,games:['poke-gacha','poke-idle','pokedoku']});
  assert.deepEqual(classify(['src/games/content/shotgun-roulette.html','src/games/content/relic-song.html']), {full:false,games:['relic-song','shotgun-roulette']});
  for (const file of ['src/main.js','src/games/catalog.js','sql/relic-song.sql','sql/shotgun-roulette-mp.sql','scripts/test-scoped-games.mjs','scripts/ci-scope.mjs','scripts/relic-song-untrusted.mjs','tests/shotgun-roulette-untrusted.test.cjs','.github/workflows/ci.yml','tests/together-browser.test.cjs','src/games/content/relic-song-charts/script.js']) assert.equal(classify(['src/games/content/relic-song.html',file]).full,true,file);
  for (const [file, game] of Object.entries({
    'docs/shotgun-roulette/story/01-lobby.png':'shotgun-roulette',
    'docs/screenshots/poke-center-v2/home.jpg':'poke-center',
    'docs/screenshots/poke-center-collection/quests.jpg':'poke-center',
    'docs/magma-storm/02-menu.png':'magma-storm',
    'docs/relic-song/design.md':'relic-song',
    'src/hub/roulette.js':'shotgun-roulette',
    'src/hub/poke-center-collection.js':'poke-center',
    'src/hub/poke-center.css':'poke-center',
    'src/games/previews/poke-center.webp':'poke-center',
    'src/games/previews/poke-center.svg':'poke-center',
    'src/hub/locker.js':'poke-center',
    'src/hub/secrets.js':'poke-center',
    'src/games/content/magma-storm.html':'magma-storm',
    'src/hub/magma.js':'magma-storm',
    'tests/magma-storm.test.cjs':'magma-storm',
    'tests/poke-center.test.cjs':'poke-center'
  })) assert.deepEqual(classify([file]), {full:false,games:[game]},file);
  for (const file of ['docs/magma-storm/evil.js','docs/screenshots/unknown/pic.png','src/hub/casino.js','src/hub/scores.js','src/hub/navigation.js','src/hub/rewards.js','sql/shotgun_roulette_story.sql','sql/magma_storm.sql','src/games/score-rules.json','package.json']) assert.equal(classify([file]).full,true,file);
  assert.equal(classify([]).full,true);
  assert.equal(detect({GITHUB_EVENT_NAME:'push'}).full,true);
  assert.equal(detect({GITHUB_EVENT_NAME:'pull_request',CI_BASE_SHA:'wrong'}).full,true);
});
test('automerge requires scoped success even when unrelated checks fail', async () => {
  const { relevantJobsPassed } = await import('../.github/scripts/auto-merge-vettel.mjs');
  const job = (name,conclusion='success') => ({name,conclusion});
  assert.equal(relevantJobsPassed([job('scope'),job('vettel-games'),job('test','failure'),job('together-postgres','failure')]),true);
  for (const result of ['failure','skipped','cancelled',null]) assert.equal(relevantJobsPassed([job('scope'),job('vettel-games',result),job('test')]),false);
  assert.equal(relevantJobsPassed([job('scope'),job('test')]),false);
  assert.equal(relevantJobsPassed([job('scope','failure'),job('vettel-games')]),false);
});
test('auto-merge permits dedicated game files but not shared or automation files', async () => {
  const { isAllowedGameFile } = await import('../.github/scripts/auto-merge-vettel.mjs');
  for(const file of ['src/games/content/relic-song.html','tests/relic-song.test.cjs','src/games/previews/relic-song.svg','src/games/previews/relic-song.webp','src/games/previews/poke-center.webp','src/hub/relic-song.js','src/games/content/relic-song-charts/index.json','src/games/content/relic-song-charts/onix-rising-ez.json','docs/relic-song-design.md','scripts/relic-song-table.mjs','tests/shotgun-roulette-mp.test.cjs','tests/shotgun-roulette-mp-sql.test.cjs','tests/together-shotgun-roulette.test.cjs','src/games/content/dungeon-deal.html','src/games/previews/dungeon-deal.svg','tests/dungeon-deal.test.mjs','tests/together-dungeon-deal.test.cjs','src/games/content/pokedoku/sprites/thaw-sleet.png']) assert.ok(isAllowedGameFile(file),file);
  for(const file of ['src/games/content/relic-song-charts/script.js','src/games/content/relic-song-charts/nested/chart.json','src/hub/leaderboard-view.js','sql/relic-song-leaderboard.sql','src/main.js','.github/workflows/ci.yml']) assert.equal(isAllowedGameFile(file),false,file);
});

test('automerge retries only a transient main advance with the same PR head', async () => {
  const { mergeWithRetry } = await import('../.github/scripts/auto-merge-vettel.mjs');
  const repo = {full_name:'bassdrum4/bored'};
  const pr = {number:42,state:'open',draft:false,user:{id:188396997},head:{sha:'abc',ref:'game',repo},base:{ref:'main',repo}};
  let calls = [];
  const request = async (path, token, method='GET', body) => {
    calls.push({path,method,body});
    if (calls.length === 1) throw new Error('PUT pulls/42/merge: HTTP 405: Base branch was modified. Review and try the merge again.');
    return {payload:method === 'GET' ? pr : {merged:true}};
  };
  assert.equal((await mergeWithRetry(pr, request, async()=>{})).merged,true);
  assert.deepEqual(calls.map(c=>c.method),['PUT','GET','PUT']);
  assert.equal(calls[2].body.sha,pr.head.sha);
  let count = 0;
  await assert.rejects(mergeWithRetry(pr, async (path,token,method='GET') => {
    count++;
    if (method === 'PUT') throw new Error('HTTP 405: Base branch was modified');
    return {payload:{...pr,head:{...pr.head,sha:'new'}}};
  },async()=>{}),/changed while retrying/);
  assert.equal(count,2);
  count=0;
  await assert.rejects(mergeWithRetry(pr, async()=>{count++;throw new Error('HTTP 405: Pull Request is not mergeable');},async()=>{}),/not mergeable/);
  assert.equal(count,1);
});
