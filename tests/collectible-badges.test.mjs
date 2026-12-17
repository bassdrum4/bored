import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BADGES, BADGE_LOOKUP, collectibleNodes} from '../src/hub/badge-catalog.js';
import {frameBadgeHead} from '../src/hub/frame-badges.js';

test('every collectible badge is unique, labelled and fits the collection cap',()=>{
 assert.ok(BADGES.length>=10);
 assert.equal(new Set(BADGES.map(b=>b.id)).size,BADGES.length);
 assert.ok(BADGES.every(b=>b.glyph && b.description && b.rarity));
 // player_badge_collections caps owned; the catalog must fit inside it.
 assert.ok(BADGES.length<=16,'the catalog fits player_badge_collections.owned');
});
test('the supporter badge is hand-granted, never earned by play',()=>{
 const supporter=BADGE_LOOKUP.supporter;
 assert.ok(supporter,'the supporter badge exists');
 assert.equal(supporter.manual,true);
 assert.equal(BADGES.filter(b=>b.manual).length,1,'only supporters are admin-granted');
});
test('collectible renderer uses only known IDs, at most two slots and no username text',()=>{
 const doc={createElement(){return {dataset:{},style:{setProperty(){}},children:[],append(x){this.children.push(x);},setAttribute(k,v){this[k]=v;}};}};
 const group=collectibleNodes(doc,['explorer','pioneer','champion']);
 assert.equal(group.children.length,2);
 assert.equal(group.children[0].dataset.glyph,BADGE_LOOKUP.explorer.glyph);
 assert.equal(group.children[1]['aria-label'],BADGE_LOOKUP.pioneer.name);
 assert.equal(collectibleNodes(doc,['__proto__']).children.length,0);
 assert.equal(collectibleNodes(doc,undefined).children.length,0);
});
test('frame injection is valid JS with collectible data and escapes script terminators',()=>{
 const html=frameBadgeHead({'</script>':0},'https://example.com/',{}, {'</script>':['explorer']});
 assert.equal(html.match(/<\/script>/g).length,1);
 assert.doesNotThrow(()=>new Function(html.slice(8,-9)));
});

test('Behind the Curtain stays hidden while locked and backfills both secret endings',async()=>{
 const b=BADGE_LOOKUP['secret-keeper'];
 assert.ok(b);
 assert.equal(b.rarity,'Legendary');assert.equal(b.glyph,'☾');assert.equal(b.color,'#6b4fa0');assert.equal([...b.glyph].length,1);
 assert.ok(!b.manual);
 assert.deepEqual(b.hidden,{name:'???',glyph:'?',description:'Two stories. Two hidden endings. Not every victory is an escape.'});
 assert.equal(BADGES.filter(x=>x.hidden).length,1);
 const store=new Map();
 globalThis.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 try {
  const {claimStoredBadgeFeats}=await import('../src/hub/badge-claims.js');
  const {readWallet}=await import('../src/hub/rewards.js');
  assert.equal(claimStoredBadgeFeats(),false);
  store.set('bored.shotgun.secretEnding','true');
  assert.equal(claimStoredBadgeFeats(),true);
  store.set('bored.magma.secretEnding','true');
  assert.equal(claimStoredBadgeFeats(),true);
  assert.equal(claimStoredBadgeFeats(),false,'a second pass writes nothing');
  const e=readWallet().entries;
  for(const id of ['badge:secret:sr','badge:secret:ms'])assert.ok(e[id]&&!e[id].g,id);
 } finally {delete globalThis.localStorage;}
});

test('secret badge progress counts each ending once, including legacy claims',async()=>{
 const {secretEndingProgress}=await import('../src/hub/badge-claims.js');
 assert.equal(secretEndingProgress({}),0);
 assert.equal(secretEndingProgress({'sr:story:end:secret':{},'badge:secret:sr':{}}),1);
 assert.equal(secretEndingProgress({'ms:story:end:secret':{}}),1);
 assert.equal(secretEndingProgress({'badge:secret:ms':{},'sr:story:end:secret':{}}),2);
 assert.equal(secretEndingProgress({'sr:story:end:win':{},'ms:story:end:stay':{}}),0);
});

test('Graduate is legendary and backfills a completed Classic save once, without currency',async()=>{
 assert.equal(BADGE_LOOKUP.graduate.rarity,'Legendary');
 assert.equal(BADGE_LOOKUP.graduate.glyph,'⚜');
 const store=new Map();
 globalThis.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 try {
  const {claimStoredBadgeFeats}=await import('../src/hub/badge-claims.js');
  const {readWallet}=await import('../src/hub/rewards.js');
  assert.equal(claimStoredBadgeFeats(),false);
  store.set('bored.poke-idle.save',JSON.stringify({v:1,box:{},beat:'2026-11-20'}));
  assert.equal(claimStoredBadgeFeats(),true);
  assert.equal(claimStoredBadgeFeats(),false);
  assert.equal(readWallet().entries['badge:graduate'].x.d,'2026-11-20');
  assert.ok(!readWallet().entries['badge:graduate'].g);
 } finally {delete globalThis.localStorage;}
});

test('the Traveling Badge is unique and has a keyboard-accessible journey link',()=>{
 const badge=BADGE_LOOKUP['traveling-badge'];assert.equal(badge.rarity,'Unique');assert.equal(badge.transferable,true);
 const doc={createElement(){return {dataset:{},style:{setProperty(){}},children:[],append(x){this.children.push(x);},setAttribute(k,v){this[k]=v;}};}};
 const [node]=collectibleNodes(doc,['traveling-badge']).children;
 assert.equal(node.role,'button');assert.equal(node.tabIndex,0);assert.equal(node.dataset.badgeId,'traveling-badge');
});


test('personal name effects render even without an invite tier',()=>{
 const html=frameBadgeHead({ohio21:0},'https://example.com/',{ohio21:'detective'});
 const runtime=html.slice(8,-9);
 const window={addEventListener(){}}, document={addEventListener(){},querySelectorAll(){return []}};
 const parent={};new Function('window','document','parent',runtime)(window,document,parent);
 const classes=new Set();const el={dataset:{},classList:{add(...v){v.forEach(x=>classes.add(x))},remove(...v){v.forEach(x=>classes.delete(x))}},querySelectorAll(){return []}};
 window.__boredBadge(el,'Ohio21');assert.ok(classes.has('inv-name-detective'));assert.equal(el.title,'Red Thread');assert.equal(window.__boredBadgeTier('Ohio21'),0);
});

test('Public Menace counts three outright firsts and a new score re-checks at once', async () => {
  const {readdirSync, readFileSync} = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  const latest = text => files.filter(name => readFileSync(new URL(name, dir), 'utf8').includes(text)).pop();
  // The rule itself, unchanged: the board must be contested and the first place
  // outright, and three of them earn the badge.
  const ruleFile = latest("'public-menace'");
  assert.ok(ruleFile, 'a migration grants Public Menace');
  const rule = readFileSync(new URL(ruleFile, dir), 'utf8');
  assert.match(rule, /exists\(select 1 from public\.scores o where o\.game=s\.game and o\.user_id<>uid\)/,
    'only a contested board counts');
  assert.match(rule, /not exists\(select 1 from public\.scores o where o\.game=s\.game and o\.user_id<>uid/,
    'a scores tie or a better score takes the first place away');
  assert.match(rule, /if first_count>=3 then gained:=array_append\(gained,'public-menace'\)/,
    'three first places earn the badge');
  // Why it did not fire: eligibility is only checked on a read, and the read is
  // throttled five minutes by checked_at. A score posted after a look must
  // clear that stamp so the next look sees the new record.
  const scoreFile = latest('public.player_badge_collections set checked_at = null');
  assert.ok(scoreFile, 'posting a score clears the badge check stamp');
  const score = readFileSync(new URL(scoreFile, dir), 'utf8');
  assert.match(score, /if verdict = 'accepted' then/);
  assert.match(score, /update public\.player_badge_collections set checked_at = null where user_id = uid/);
  assert.ok(scoreFile >= '20261214120000', 'the score path was fixed after the badge catalog');
});


test('Weekender replaces The Contender and awards active weekend play', async () => {
  assert.equal(BADGE_LOOKUP.contender, undefined, 'Contender is retired from the catalog');
  const badge = BADGE_LOOKUP.weekender;
  assert.ok(badge, 'the Weekender badge exists');
  assert.equal(badge.name, 'Weekender');
  assert.equal(badge.glyph, '☼');
  assert.equal(badge.rarity, 'Uncommon');
  assert.equal(badge.description, 'Play a game on a Saturday or Sunday, Eastern time.');
  const {readdirSync, readFileSync} = await import('node:fs');
  const dir = new URL('../supabase/migrations/', import.meta.url);
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  const ruleFile = files.filter(name => readFileSync(new URL(name, dir), 'utf8').includes('award_weekender')).pop();
  assert.ok(ruleFile, 'a migration awards Weekender');
  const rule = readFileSync(new URL(ruleFile, dir), 'utf8');
  assert.match(rule, /array_remove\(owned, 'contender'\)/);
  assert.match(rule, /array_remove\(equipped, 'contender'\)/);
  assert.doesNotMatch(rule, /array_append\(gained,'contender'\)/);
  assert.match(rule, /extract\(isodow from \(new\.received_at at time zone 'America\/Detroit'\)\) not in \(6,7\)/);
  assert.match(rule, /after insert on public\.play_events/);
  assert.match(rule, /after insert on public\.f14_flight_events/);
  assert.match(rule, /from public\.f14_flight_events/);
  assert.match(rule, /on conflict \(user_id\) do update set owned=array_append\(c\.owned,'weekender'\)/);
});

test('Evan’s personal glitch effect is painted and cleared in game frames',()=>{
 const html=frameBadgeHead({evanthetester:1},'https://example.com/',{evanthetester:'evan-glitch'});
 const window={addEventListener(){}},document={addEventListener(){},querySelectorAll(){return []}},parent={};
 new Function('window','document','parent',html.slice(8,-9))(window,document,parent);
 const classes=new Set(),el={dataset:{},classList:{add(...v){v.forEach(x=>classes.add(x))},remove(...v){v.forEach(x=>classes.delete(x))}},querySelectorAll(){return []},removeAttribute(){}};
 window.__boredBadge(el,'EvantheTester');assert.ok(classes.has('inv-name-evan-glitch'));assert.equal(el.title,'Glitch');
 window.__boredBadge(el,'Other');assert.ok(!classes.has('inv-name-evan-glitch'));
});

test('Early Access renders independently of invite tier and clears on repaint',()=>{
 const html=frameBadgeHead({tester:0},'https://example.com/',{tester:'early-access'});
 const window={addEventListener(){}},document={addEventListener(){},querySelectorAll(){return []}},parent={};
 new Function('window','document','parent',html.slice(8,-9))(window,document,parent);
 const classes=new Set(),el={dataset:{},classList:{add(...v){v.forEach(x=>classes.add(x))},remove(...v){v.forEach(x=>classes.delete(x))}},querySelectorAll(){return []},removeAttribute(){}};
 window.__boredBadge(el,'Tester');assert.ok(classes.has('inv-name-early-access'));assert.equal(el.title,'Early Access');
 window.__boredBadge(el,'Other');assert.ok(!classes.has('inv-name-early-access'));
});
