const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),html=fs.readFileSync(path.join(root,'src/games/content/bo-kingdom.html'),'utf8');
test('Bo’s Kingdom is a self-contained original game',()=>{assert.doesNotThrow(()=>new Function(html.split('<script>')[1].split('</script>')[0]));assert.doesNotMatch(html,/<script[^>]+src=|<iframe/);assert.match(html,/window\.__boredSnapshot/);});
test('campaign, combat, upgrades, spells, pause, and saving',async t=>{
 const puppeteer=require(process.env.BO_KINGDOM_PUPPETEER||'puppeteer-core');
 const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/usr/bin/chromium'),headless:true,args:['--no-sandbox']});t.after(()=>browser.close());
 const {serve}=require('./serve.cjs');const site=await serve(path.join(root,'src'));t.after(()=>site.close());
 const page=await browser.newPage();await page.setViewport({width:1000,height:620});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(site.origin+'/games/content/bo-kingdom.html');await page.waitForSelector('[data-level="0"]');assert.equal(await page.$$eval('[data-level]',a=>a.length),12);
 assert.equal(await page.$eval('[data-level="1"]',b=>b.disabled),true);
 await page.click('[data-level="0"]');await page.waitForSelector('#hud:not([hidden])');
 const result=await page.evaluate(()=>{
  const initial=state.gold;const mapInfo=levels.map(m=>({roads:m.roads.map(pathOf).map(r=>r.length),pads:m.pads.map(point).filter(p=>nearest(p,m.roads.map(pathOf)).dist>34).length}));
  buildTower(0,'bow');buildTower(1,'guard');buildTower(2,'mage');buildTower(3,'bomb');const spent=initial-state.gold;
  tick(1/60);const guards=state.soldiers.filter(o=>o.t).length;
  closeBuild();nextWave();for(let i=0;i<300;i++)tick(1/60);
  const wave=state.wave,enemies=state.enemies.length;
  state.gold=1000;upgrade(0);upgrade(0);upgrade(0,1);const tier=state.pads[0].tower.level,branch=state.pads[0].tower.branch;
  closeBuild();state.gold=150;setMode('meteor');clickMap({clientX:state.enemies[0].x,clientY:state.enemies[0].y});const spell=state.spell.meteor;
  togglePause();const paused=state.paused;togglePause();
  return{mapInfo,spent,guards,wave,enemies,tier,branch,spell,paused};
 });
 assert.ok(result.mapInfo.every(m=>m.pads>=7&&m.roads.every(x=>x>1000)));assert.equal(result.spent,365);assert.equal(result.guards,3);assert.equal(result.wave,1);assert.ok(result.enemies>0);assert.equal(result.tier,4);assert.equal(result.branch,1);assert.ok(result.spell>0);assert.equal(result.paused,true);
 await page.evaluate(()=>{state.life=20;finish(true)});await page.click('#back');assert.equal(await page.$eval('[data-level="1"]',b=>b.disabled),false);await page.reload();assert.equal(await page.$eval('[data-level="1"]',b=>b.disabled),false);
 await page.click('[data-level="0"]');await page.evaluate(()=>{buildTower(0,'bow');buildTower(1,'guard');buildTower(2,'mage');buildTower(3,'bomb');closeBuild();nextWave();for(let i=0;i<450;i++)tick(1/60);render()});
 if(process.env.BO_KINGDOM_CAPTURE){const data=await page.evaluate(()=>(()=>{const c=document.createElement('canvas');c.width=480;c.height=298;c.getContext('2d').drawImage(canvas,0,0,480,298);return c.toDataURL('image/webp',.9)})().split(',')[1]);fs.writeFileSync(path.join(root,'src/games/previews/bo-kingdom.webp'),Buffer.from(data,'base64'));await page.screenshot({path:path.join(root,'bo-kingdom-preview.png')})}
 const natural=await page.evaluate(()=>{
  save.muted=true;save.difficulty='normal';save.upgrades={};start(0);
  buildTower(0,'bow');buildTower(1,'guard');buildTower(2,'mage');buildTower(3,'bomb');closeBuild();nextWave();
  let elapsed=0,decide=0;
  while(!state.finished&&elapsed<700){tick(1/30);elapsed+=1/30;decide+=1/30;if(decide<.75)continue;decide=0;
   const s=state;
   if(s.spell.meteor<=0){const candidates=s.enemies.filter(e=>!e.dead),best=candidates.map(e=>({e,n:candidates.filter(a=>dist(a,e)<90).length})).sort((a,b)=>b.n-a.n)[0];if(best&&best.n>=4){setMode('meteor');clickMap({clientX:best.e.x,clientY:best.e.y})}}
   if(s.spell.recruit<=0){const e=s.enemies.filter(e=>!e.dead&&!e.def.fly).sort((a,b)=>b.d-a.d)[0];if(e){setMode('recruit');clickMap({clientX:e.x,clientY:e.y})}}
   if(s.gold>=75){const empty=s.pads.findIndex(a=>!a.tower);if(empty>=0){const kind=['bow','mage','guard','bomb'][empty%4];if(s.gold>=towerData[kind].cost)buildTower(empty,kind)}else{const t=s.pads.filter(a=>a.tower&&a.tower.level<4).sort((a,b)=>a.tower.level-b.tower.level)[0];if(t)upgrade(s.pads.indexOf(t),0)}closeBuild()}
  }
  return{finished:state.finished,life:state.life,wave:state.wave,kills:state.kills,elapsed};
 });
 console.log('Natural campaign battle:',natural);assert.equal(natural.finished,true);assert.ok(natural.life>0,'opening battle should be winnable');assert.equal(natural.wave,9);assert.deepEqual(errors,[]);
 // Switch from a separate same-origin document so the open game receives
 // real storage events without leaving a rendering-heavy page in the background.
 await page.evaluate(()=>{const f=document.createElement('iframe');f.id='scope-fixture';f.hidden=true;document.body.append(f)});
 const switchTo=scope=>page.evaluate((scope,url)=>{
  const context=document.querySelector('#scope-fixture').contentWindow;
  return context.Function('scope','url','return import(url).then(m=>m.activatePlayerStorage(scope))')(scope,url);
 },scope,site.origin+'/hub/player-storage.js');
 await switchTo('user:alice');
 await page.waitForFunction(()=>owner==='user:alice'&&document.querySelector('[data-level="1"]'),{polling:30});
 await page.evaluate(()=>{
  store(()=>({stars:{0:3},upgrades:{bow:1}}));
  const oldScope=localStorage.getItem(scopeKey),kept=localStorage.getItem(key);
  localStorage.setItem(scopeKey,'user:stale-check');store(()=>({stars:{0:99}}));
  if(localStorage.getItem(key)!==kept)throw Error('stale campaign wrote into the active profile');
  localStorage.setItem(scopeKey,oldScope);
 });
 await switchTo('user:bob');
 await page.waitForFunction(()=>owner==='user:bob'&&document.querySelector('[data-level="1"]').disabled,{polling:30});
 assert.deepEqual(await page.evaluate(()=>save.upgrades),{});
 await page.click('[data-level="0"]');
 await page.evaluate(()=>{state.life=5;finish(true)});
 await switchTo('guest');
 await page.waitForFunction(()=>owner==='guest'&&document.querySelector('[data-level="1"]').disabled,{polling:30});
 await switchTo('user:alice');
 await page.waitForFunction(()=>owner==='user:alice'&&!document.querySelector('[data-level="1"]').disabled,{polling:30});
 assert.deepEqual(await page.evaluate(()=>[save.stars[0],save.upgrades.bow]),[3,1]);
 await switchTo('user:bob');
 await page.waitForFunction(()=>owner==='user:bob'&&!document.querySelector('[data-level="1"]').disabled,{polling:30});
 assert.deepEqual(await page.evaluate(()=>[save.stars[0],save.upgrades.bow??null]),[1,null]);
 assert.deepEqual(errors,[]);

});
