const test=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');const html=read('src/games/content/squaretato.html');test('Squaretato uses a single Bored frame with a self-contained bundle',()=>{assert.match(html,/<canvas id="game"/);assert.doesNotMatch(html,/<iframe\b/);assert.doesNotMatch(html,/<script[^>]+src=/);const code=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];assert.doesNotThrow(()=>new Function(code));assert.match(code,/bored\.squaretato\.save/);assert.doesNotMatch(code,/window\.(giveMoney|godMode|skipToWave|debugGame)|\.mp3/);assert.match(code,/window\.__boredSnapshot=/);assert.match(code,/touchcancel/);assert.match(code,/suspendSquaretato/);assert.match(read('src/main.js'),/OWNS_ESCAPE = new Set\([^\n]+squaretato/);});

const code=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const model=new Function(code.slice(0,code.indexOf('function save()'))+';return {newRun,gain,combine,buy,canBuy,slots,survivalScore,runResult,rollShop,rollUpgrades,duration,rerollCost,getStats,price,xpNeed,difficulty,shopPrice,effectsOf,itemText,items,materialChance,regeneration,specialWaves,claimAllCrates,berryChance,berryLimit,ITEM_ART,STARTER_IDS,chars,POTATO_ITEM_SPRITES,ACTIVE_WEAPONS,ACTIVE_ITEMS,UPGRADE_NAMES,weaponCount:weapons.length,itemCount:items.length,characterCount:chars.length};')();
test('20-wave timing and fresh-run economy',()=>{let r=model.newRun(0,6);assert.equal(model.duration(1),20);assert.equal(model.duration(9),60);assert.equal(model.duration(20),90);assert.equal(r.gear.length,1);assert.equal(r.money,0);model.gain(r,16);assert.equal(r.money,16);assert.equal(r.level,2);assert.equal(r.pending,1);assert.equal(model.getStats(r).hp,16);assert.ok(model.weaponCount>=16&&model.itemCount>=40&&model.characterCount>=12)});
test('four distinct offers, early weapons, locked price and tier combining',()=>{let r=model.newRun(0,6);for(let i=0;i<80;i++){let o=model.rollShop(r);assert.equal(o.length,4);assert.equal(o.filter(x=>x.kind==='weapon').length,2);assert.equal(new Set(o.map(x=>x.kind+':'+x.id+':'+x.tier)).size,4);o[0].locked=true;assert.equal(model.rollShop(r,o)[0],o[0])}r.gear=[{id:6,tier:1},{id:6,tier:1}];assert.ok(model.combine(r,0,1));assert.deepEqual(r.gear,[{id:6,tier:2}]);r.gear=Array.from({length:6},()=>({id:6,tier:1}));r.money=100;assert.ok(model.buy(r,{kind:'weapon',id:6,tier:1,price:10}));assert.equal(r.gear.length,6);assert.equal(r.gear[0].tier,2);assert.equal(r.money,90);assert.ok(!model.canBuy(r,{kind:'weapon',id:3,tier:1,price:10}));assert.ok(model.rerollCost(5,1)>model.rerollCost(5,0));assert.equal(new Set(model.rollUpgrades(r).map(u=>u.k)).size,4)});

test('difficulty, material carryover inputs and healing curves',()=>{assert.equal(model.difficulty(5),1.4);assert.equal(model.difficulty(2),1);assert.equal(model.regeneration(0),0);assert.equal(model.regeneration(10),1);assert.ok(Math.abs(model.materialChance(20)-.7)<1e-9);assert.equal(Object.keys(model.specialWaves(2)).length,1);assert.equal(Object.keys(model.specialWaves(5)).length,3)});
test('real browser starts a run, advances the wave and pauses',async t=>{
 const puppeteer=require('puppeteer-core'),{serve}=require('./serve.cjs');
 const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));assert.ok(executablePath,'Chrome required');
 const site=await serve(path.join(__dirname,'../src'));const browser=await puppeteer.launch({executablePath,headless:true});t.after(async()=>{await browser.close();await site.close()});
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width:1000,height:700});await page.goto(site.origin+'/games/content/squaretato.html');await page.waitForFunction(()=>typeof window.__boredSnapshot==='function');
 async function click(text){await page.evaluate(text=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent===text);if(!b)throw Error('missing '+text);b.click()},text)}
 await click('New run');assert.deepEqual(await page.$$eval('.character-card .portrait svg',els=>els.map(x=>x.getAttribute('viewBox'))),Array(4).fill('0 0 32 32'));assert.equal(await page.$$eval('.character-card .portrait svg',els=>els.length),4);assert.equal(await page.$$eval('.character-card .portrait svg image',els=>els.length),4);assert.deepEqual(await page.$$eval('.character-card h3',els=>els.map(x=>x.textContent)),['Yukon Gold','Red Bliss','Purple Majesty','Russet']);assert.equal(await page.evaluate(async()=>{const urls=[...document.querySelectorAll('.character-card .portrait svg image')].map(x=>x.getAttribute('href'));await Promise.all(urls.map(async src=>{const i=new Image();i.src=src;await i.decode();if(i.naturalWidth!==128||i.naturalHeight!==128)throw Error('invalid potato atlas')}));return new Set(urls).size}),4);assert.equal(await page.evaluate(async()=>{const href=document.querySelector('.character-card .portrait svg image').getAttribute('href');const img=new Image();img.src=href;await img.decode();return img.naturalWidth===128&&img.naturalHeight===128}),true);await click('Select');await click('Start wave 1');await page.waitForFunction(()=>window.__boredSnapshot().playing);assert.equal(await page.evaluate(()=>window.__boredSnapshot().wave),1);
 await page.keyboard.down('d');await new Promise(r=>setTimeout(r,350));await page.keyboard.up('d');await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>window.__boredSnapshot().playing),false);await click('Resume');assert.equal(await page.evaluate(()=>window.__boredSnapshot().playing),true);const late=model.newRun(0,6);late.wave=27;late.endless=true;late.won=true;late.phase='crate';late.crates=12;late.legendary=1;late.crateItem=model.items.find(x=>x.tier===4).id;
 await page.evaluate(r=>localStorage.setItem('bored.squaretato.save.v2',JSON.stringify(r)),late);await page.reload();await click('Continue · Wave 27');assert.ok(await page.evaluate(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Claim all 13')));const saved=await page.evaluate(()=>JSON.parse(localStorage.getItem('bored.squaretato.save.v2')));assert.equal(saved.items.length,0);assert.equal(saved.crateItem,late.crateItem);await click('Take item');assert.ok(await page.evaluate(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='Claim all 12')));await click('Claim all 12');const claimed=await page.evaluate(()=>JSON.parse(localStorage.getItem('bored.squaretato.save.v2')));assert.equal(claimed.items.length,13);assert.equal(claimed.items[0],late.crateItem);assert.equal(claimed.crates,0);assert.equal(claimed.legendary,0);assert.equal(claimed.phase,'shop');assert.deepEqual(errors,[]);
});

test('level-up max HP and inflation match reference curve',()=>{let r=model.newRun(0,6);assert.equal(model.xpNeed(1),16);assert.equal(model.xpNeed(2),25);model.gain(r,41);assert.equal(r.level,3);assert.equal(r.stats.hp,17);assert.equal(model.price(20,1),23);assert.equal(model.price(45,5),72)});
test('deterministic simulated combat reaches reward screens without runtime errors',()=>{
 const ctx=new Proxy({}, {get:(o,k)=>o[k]??(()=>{})});const make=()=>({append(){},replaceChildren(){},setAttribute(){},addEventListener(){},getBoundingClientRect(){return{width:1000,height:700}},getContext(){return ctx},setPointerCapture(){}});const nodes=new Map(),doc={getElementById(id){if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)},createElement:make,addEventListener(){}},win={devicePixelRatio:1,addEventListener(){}},store={getItem(){return null},setItem(){},removeItem(){}};let seed=1;const math=Object.create(Math);math.random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
 const drive=new Function('window','document','localStorage','requestAnimationFrame','Math','performance',code+';return {go(){run=newRun(4,8);startWave()},step(n){for(let i=0;i<n&&run.phase==="playing";i++){keys.clear();keys.add(["d","s","a","w"][Math.floor(i/45)%4]);tick(.05);if(i%10===0)draw()}return {phase:run.phase,kills:run.kills,wave:run.wave}},next(){run.pending=0;run.crates=0;run.legendary=0;shop();run.wave++;run.phase="between";startWave()}};')(win,doc,store,()=>{},math,{now:()=>0});drive.go();let first=drive.step(405);assert.notEqual(first.phase,'playing');assert.ok(first.kills>0);if(first.phase!=='dead'){drive.next();let second=drive.step(510);assert.notEqual(second.phase,'playing');assert.equal(second.wave,2)}
});

test('special items affect economy instead of only displaying stats',()=>{let r=model.newRun(0,6);r.items.push(model.items.find(x=>x.effect==='shop').id,model.items.find(x=>x.effect==='xp').id);assert.equal(model.effectsOf(r,'shop'),1);assert.ok(model.shopPrice(r,20)<model.price(20,1));model.gain(r,16);assert.equal(r.level,2);assert.ok(r.xp>0)});

test('item descriptions say when another copy stops paying off',()=>{
 const text=name=>model.itemText(model.items.find(x=>x.name===name));
 assert.match(text('Emergency Seed Potato'),/does not stack/);
 assert.match(text('Compost Bin'),/two at most/);
 assert.match(text('Sizzling Oil'),/stacks up to 5/);
 assert.match(text('Chain Mash'),/stacks up to 5/);
 assert.doesNotMatch(text('Potato Poultice'),/stack/);
 assert.doesNotMatch(text('Bouncing Tater Tot'),/stack/);
});

test('rank counts only completed waves, not difficulty, kills or idle play',()=>{assert.equal(model.survivalScore(0,5,999),0);assert.equal(model.survivalScore(20,5,1234),20);assert.equal(model.survivalScore(20,0,0),20);assert.equal(model.survivalScore(10000),9999);let r=model.newRun(0,6,2);r.wave=4;r.kills=200;r.history=[{wave:1},{wave:2},{wave:3}];assert.equal(model.runResult(r),3)});
test('unique characters change inventory and derived build stats',()=>{assert.equal(model.characterCount,25);let one=model.newRun(12,6);one.money=100;assert.equal(model.slots(one),1);assert.equal(model.canBuy(one,{kind:'weapon',id:7,tier:1,price:10}),false);assert.ok(model.buy(one,{kind:'weapon',id:6,tier:1,price:10}));assert.equal(one.gear.length,1);assert.equal(one.gear[0].tier,2);let swarm=model.newRun(13,6);assert.equal(model.slots(swarm),12);let glad=model.newRun(9,1);glad.gear.push({id:2,tier:1});assert.ok(model.getStats(glad).attack>=24);let giant=model.newRun(17,3);assert.ok(model.getStats(giant).melee>=11);let shop=model.newRun(19,6);assert.ok(model.shopPrice(shop,20)<model.price(20,1))});
test('Squaretato is registered with shared score rule and completed-run snapshot',async()=>{const {UNSCORED_GAMES}=await import('../src/games/catalog.js');const {HIGH_SCORE_GAMES,scoreValue}=await import('../src/hub/scores.js');const rules=JSON.parse(read('src/games/score-rules.json'));assert.ok(!UNSCORED_GAMES.includes('squaretato'));assert.ok(HIGH_SCORE_GAMES.some(g=>g.id==='squaretato'&&g.max===rules.squaretato.max_value));assert.equal(scoreValue('squaretato',{slug:'squaretato',score:3,scoreReady:false}),0);assert.equal(scoreValue('squaretato',{slug:'squaretato',score:3,scoreReady:true}),3)});

 test('Potato has unique vector artwork for all shop items',()=>{assert.equal(model.ITEM_ART.length,model.itemCount);assert.equal(new Set(model.ITEM_ART).size,model.itemCount);assert.match(html,/<title>Potato<\/title>/);});
test('explicit bulk claim preserves the displayed item and consumes each reward once',()=>{const r=model.newRun(0,6);r.wave=27;r.crates=10;r.legendary=2;r.crateItem=model.items.find(x=>x.tier===4).id;const saved=r.crateItem;assert.equal(model.claimAllCrates(r),12);assert.equal(r.items.length,12);assert.equal(r.items[0],saved);assert.ok(r.items.slice(0,2).every(id=>model.items[id].tier===4));assert.equal(r.crates,0);assert.equal(r.legendary,0);assert.equal(r.crateItem,null);assert.equal(model.claimAllCrates(r),0);r.crates=1;assert.equal(model.claimAllCrates(r),1);assert.equal(r.items.length,13);});
test('endless drop rates taper without changing the first 20 waves',()=>{for(let w=1;w<=20;w++){assert.equal(model.materialChance(w),w<5?1:Math.max(.5,1-.015*w));assert.equal(model.berryChance(w,1000),.45);assert.equal(model.berryLimit(w),Infinity)}for(let w=21;w<100;w++){assert.ok(model.materialChance(w)<=model.materialChance(w-1));assert.ok(model.berryChance(w,1000)<=model.berryChance(w-1,1000));assert.equal(model.berryLimit(w),12)}assert.ok(model.materialChance(27)<.5);assert.ok(model.berryChance(50,1000)<.17);assert.ok(model.materialChance(100)>0);});


test('approved potato atlas is embedded byte-for-byte and covers every direction',()=>{const b=Buffer.from(code.match(/const POTATO_ATLAS='data:image\/png;base64,([^']+)'/)[1],'base64');assert.equal(require('node:crypto').createHash('sha1').update(Buffer.concat([Buffer.from('blob '+b.length+'\0'),b])).digest('hex'),'f5a4065be90a39c428f2a6f8ca52d873662a1c8e');const start=code.indexOf('const POTATO_IDLE='),end=code.indexOf('function potatoPreview(');const pose=new Function(code.slice(start,end)+';return potatoPose;')();for(let d=0;d<8;d++){for(const now of [0,105]){const p=pose(d*Math.PI/4,true,now);assert.ok(p.frame>=0&&p.frame<12)}}assert.equal(pose(0,false,0,true).frame,14);assert.equal(pose(0,false,0,false,true).frame,12);});

test('starter potato palettes preserve identical pixel indices and animation frames',()=>{const original=code.match(/const POTATO_ATLAS='data:image\/png;base64,([^']+)'/)[1];const varieties=code.match(/const POTATO_VARIETIES=Object.freeze\(([^\n]+)\);/)[1];const v=new Function('POTATO_ATLAS','return '+varieties)('data:image/png;base64,'+original);assert.deepEqual(Object.keys(v),['0','2','4','8']);const chunks=b=>{let out={};for(let i=8;i<b.length;){const n=b.readUInt32BE(i),k=b.toString('ascii',i+4,i+8);out[k]=b.subarray(i+8,i+8+n);i+=n+12}return out};const base=chunks(Buffer.from(original,'base64'));for(const entry of Object.values(v)){const p=chunks(Buffer.from(entry.src.split(',')[1],'base64'));assert.deepEqual(p.IDAT,base.IDAT);assert.deepEqual(p.tRNS,base.tRNS)}assert.equal(new Set(Object.values(v).map(x=>x.src)).size,4)});

test('new potato varieties and illustrated items preserve the legacy IDs',()=>{
 assert.deepEqual(model.STARTER_IDS,[21,22,23,24]);
 assert.deepEqual(model.STARTER_IDS.map(id=>model.chars[id].name),['Investor','Tank','Mutant','Brawler']);
 assert.ok(model.getStats(model.newRun(21,6)).luck>=30);
 assert.ok(model.getStats(model.newRun(22,3)).armor>=5);
 assert.ok(model.getStats(model.newRun(23,12)).regen>0);
 assert.ok(model.getStats(model.newRun(24,2)).melee>=4);
 assert.equal(model.chars[0].name,'Balanced');
 assert.equal(Object.keys(model.POTATO_ITEM_SPRITES).length,10);
 assert.equal(new Set(Object.values(model.POTATO_ITEM_SPRITES)).size,10);
 for(const [name,src] of Object.entries(model.POTATO_ITEM_SPRITES)){
  assert.ok(model.items.some(item=>item.name===name));
  assert.match(src,/^data:image\/webp;base64,/);
 }
});

test('new playable characters use the classic animated potato varieties without changing saved IDs',()=>{const mapping=code.match(/const POTATO_CLASSIC_IDS=Object.freeze\(([^\n]+)\);/)[1];assert.deepEqual(new Function('return '+mapping)(),{21:0,22:2,23:4,24:8});assert.doesNotMatch(code,/POTATO_HEROES/);});

test('curated potato arsenal preserves legacy IDs and offers only active themed equipment',()=>{
 assert.equal(model.ACTIVE_WEAPONS.length,11);
 assert.equal(model.ACTIVE_ITEMS.length,43);
 const weaponIds=new Set(model.ACTIVE_WEAPONS.map(w=>w.id)),itemIds=new Set(model.ACTIVE_ITEMS.map(x=>x.id));
 for(const cid of model.STARTER_IDS)assert.ok(model.chars[cid].start.some(id=>weaponIds.has(id)));
 for(let wave=1;wave<=65;wave++){const r=model.newRun(0,6);r.wave=wave;for(let i=0;i<20;i++){for(const o of model.rollShop(r))assert.ok((o.kind==='weapon'?weaponIds:itemIds).has(o.id));r.crates=1;r.legendary=0;model.claimAllCrates(r);assert.ok(itemIds.has(r.items.at(-1)));}}
 assert.equal(Object.keys(model.UPGRADE_NAMES).length,16);
 for(let tier=1;tier<=4;tier++)assert.ok(model.ACTIVE_ITEMS.filter(x=>x.tier===tier).length>=4);
});
test('weapon pixel art covers all stable weapon IDs, stays within the atlas, and is distinct',()=>{
 const art=new Function(code.slice(0,code.indexOf('function save()'))+';return {weaponPixels,POTATO_WEAPON_PIXELS,weapons};')();
 assert.equal(art.POTATO_WEAPON_PIXELS.length,art.weapons.length);
 const signatures=new Set();
 for(const w of art.weapons){
  for(let tier=1;tier<=4;tier++){
   const pixels=art.weaponPixels(w.id,tier);
   assert.ok(pixels.length>20,w.name);
   assert.ok(pixels.every(p=>p.x>=0&&p.x<16&&p.y>=0&&p.y<12&&/^#[0-9a-f]{6}$/i.test(p.color)),w.name);
   assert.equal(art.weaponPixels(w.id,tier),pixels);
   if(tier===1)signatures.add(JSON.stringify(pixels));
  }
 }
 assert.equal(signatures.size,art.weapons.length);
 assert.match(code,/drawWeaponArt\(g\.id,g\.tier\)/);
 assert.match(code,/weaponArt\(x,o\.tier\)/);
});

test('Gold Rush increases enemy material drops without changing normal arenas',()=>{
  const wave=29,normal=model.materialChance(wave),boosted=model.materialChance(wave,false,true);
  assert.ok(boosted>normal);
  assert.ok(model.materialChance(wave,true,true)<boosted);
  assert.equal(model.materialChance(1,false,true),1);
  const roll=(normal+boosted)/2,kill=code.split('\n').find(line=>line.startsWith('function kill(e)'));
  const drops=(mod,kind)=>new Function('materialChance','random','arena','kind',`
    const Math={random,min:globalThis.Math.min};
    const run={wave:${wave},kills:0,uncollected:0,cid:1};
    const materials=[],effects=[];
    const dropAt=(e,kind,value)=>{if(kind==='material')materials.push(value)};
    const getStats=()=>({luck:0}),effectsOf=()=>0,berryChance=()=>0,clamp=(x,a,b)=>globalThis.Math.max(a,globalThis.Math.min(b,x)),beep=()=>{};
    ${kill};kill({kind});return materials;
  `)(model.materialChance,()=>roll,{mod},kind);
  assert.deepEqual(drops(null,'basic'),[]);
  assert.deepEqual(drops({key:'gold'},'basic'),[1]);
  assert.deepEqual(drops({key:'gold'},'elite'),drops(null,'elite'));
});
