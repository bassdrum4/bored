import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BADGES, BADGE_LOOKUP, collectibleNodes} from '../src/hub/badge-catalog.js';
import {frameBadgeHead} from '../src/hub/frame-badges.js';

test('every collectible badge is unique, labelled and fits the collection cap',()=>{
 assert.ok(BADGES.length>=10);
 assert.equal(new Set(BADGES.map(b=>b.id)).size,BADGES.length);
 assert.ok(BADGES.every(b=>b.glyph && b.description && b.rarity));
 // player_badge_collections caps owned; the catalog must fit inside it.
 assert.ok(BADGES.length<=24,'the catalog fits player_badge_collections.owned');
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
test('the four legendary story badges match the catalog style, and one hides while locked',()=>{
 for(const [id,glyph,color] of [['all-in','♠','#b03a3a'],['flawless','✔','#6f93b8'],['graduate','⚜','#c9a227'],['secret-keeper','☾','#6b4fa0']]){
  const b=BADGE_LOOKUP[id];
  assert.ok(b,id+' exists');
  assert.equal(b.rarity,'Legendary');assert.equal(b.glyph,glyph);assert.equal(b.color,color);assert.equal([...b.glyph].length,1);
  assert.ok(!b.manual);
 }
 assert.deepEqual(BADGE_LOOKUP['secret-keeper'].hidden,{name:'???',glyph:'?',description:'Some tables have more than one way out.'});
 assert.equal(BADGES.filter(b=>b.hidden).length,1);
});
test('the badge migration checks every earnable badge in the catalog',async()=>{
 const {readFileSync,readdirSync}=await import('node:fs');
 const dir=new URL('../supabase/migrations/',import.meta.url);
 const latest=readdirSync(dir).filter(f=>/badge/.test(f)&&readFileSync(new URL(f,dir),'utf8').includes('function public.my_badge_collection')).sort().pop();
 const sql=readFileSync(new URL(latest,dir),'utf8');
 for(const b of BADGES.filter(b=>!b.manual))assert.ok(sql.includes("'"+b.id+"'"),b.id+' is checked in '+latest);
 assert.match(sql,/cardinality\(owned\) <= 24/);
});
test('badge claims are written once, carry no currency, and backfill stored feats',async()=>{
 const store=new Map();
 globalThis.localStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 const {recordBadgeClaim,claimStoredBadgeFeats}=await import('../src/hub/badge-claims.js');
 const {readWallet}=await import('../src/hub/rewards.js');
 assert.equal(claimStoredBadgeFeats(),false);
 store.set('bored.shotgun.secretEnding','true');store.set('bored.magma.secretEnding','true');
 store.set('bored.poke-idle.save',JSON.stringify({v:1,box:{},beat:'2026-11-20'}));
 assert.equal(claimStoredBadgeFeats(),true);
 assert.equal(claimStoredBadgeFeats(),false,'a second pass writes nothing');
 const e=readWallet().entries;
 for(const id of ['badge:secret:sr','badge:secret:ms','badge:graduate'])assert.ok(e[id]&&!e[id].g,id);
 assert.equal(e['badge:graduate'].x.d,'2026-11-20');
 assert.equal(recordBadgeClaim('badge:all-in:sr',{b:50}),true);
 assert.equal(recordBadgeClaim('badge:all-in:sr',{b:500}),false);
 assert.equal(readWallet().entries['badge:all-in:sr'].x.b,50);
 delete globalThis.localStorage;
});
