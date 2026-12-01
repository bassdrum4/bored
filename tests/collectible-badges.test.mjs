import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BADGES, BADGE_LOOKUP, collectibleNodes} from '../src/hub/badge-catalog.js';
import {frameBadgeHead} from '../src/hub/frame-badges.js';

test('ten unique collectible badges have glyphs, conditions and rarity',()=>{
 assert.equal(BADGES.length,10);
 assert.equal(new Set(BADGES.map(b=>b.id)).size,10);
 assert.ok(BADGES.every(b=>b.glyph && b.description && b.rarity));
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
