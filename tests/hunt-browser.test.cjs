const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {serve}=require('./serve.cjs'),puppeteer=require('puppeteer-core');
test('hunt opens, saves, accepts the chess opening and completes the local puzzle path',async t=>{
  const site=await serve(path.resolve(__dirname,'../src'));
  const executablePath=[process.env.CHROME_PATH,path.join(process.env.PROGRAMFILES||'','Google/Chrome/Application/chrome.exe'),'/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&fs.existsSync(p));
  assert.ok(executablePath);
  const browser=await puppeteer.launch({executablePath,headless:true,args:['--no-sandbox']});
  t.after(async()=>{await browser.close();await site.close();});
  const page=await browser.newPage();await page.setViewport({width:1400,height:900});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(site.origin)||r.url().startsWith('data:')?r.continue():r.abort());
  await page.goto(site.url);
  const key='bored.hunt.game-zero-v1';
  const progress=n=>page.waitForFunction((k,n)=>Number(localStorage.getItem(k))===n,{timeout:7000},key,n);
  const dialog=()=>page.waitForSelector('#hunt-dialog[open]');
  const close=()=>page.$eval('#hunt-dialog button',b=>b.click());
  await page.waitForFunction(()=>[...document.querySelectorAll('#grid button.card')].some(b=>b.textContent.includes('An entry without a name.')));
  await page.evaluate(()=>[...document.querySelectorAll('#grid button.card')].find(b=>b.textContent.includes('An entry without a name.')).click());
  await progress(1);await dialog();assert.match(await page.$eval('#hunt-dialog',d=>d.textContent),/little salty/);await close();
  await page.reload();await progress(1);
  assert.match(await page.$eval('#hunt-archive',d=>d.textContent),/little salty/);
  async function open(slug){await page.evaluate(s=>openGame(s),slug);await page.waitForFunction(()=>document.querySelector('#frame')?.contentWindow?.__boredHunt,{timeout:10000});return (await page.$('#frame')).contentFrame();}
  async function leave(){await page.evaluate(()=>closeGame({force:true}));}
  let frame=await open('chess');await frame.select('#mode','friend');await frame.evaluate(()=>document.querySelector('#begin').click());await frame.waitForSelector('[data-index="57"]');await frame.evaluate(()=>{document.querySelector('[data-index="57"]').click();document.querySelector('[data-index="40"]').click();});
  await progress(2);await dialog();await close();await leave();
  // Seed past the separate F-14 deployment to exercise the local challenges independently.
  await page.evaluate(k=>localStorage.setItem(k,'3'),key);
  frame=await open('tank2');await frame.waitForFunction(()=>window.tank2?.hunt);
  const tank=await frame.evaluate(()=>{const g=window.tank2, h=window.__boredHunt;return {width:g.world.width,phase:g.phase,target:h.tankTarget(g.world,2),tank:g.tanks[0],wall:g.world.get(Math.floor(g.world.width*h.wall)*2,250)};});
  assert.ok(tank.wall);assert.equal(tank.phase,'aim');const result=await frame.evaluate(()=>{
    const g=window.tank2,t=g.tanks[0],h=window.__boredHunt,target=h.tankTarget(g.world,2),wall=Math.floor(g.world.width*h.wall)*2;
    for(let i=0;i<500&&t.x<wall-48;i++){g.moveTank(t,1,1/120);g.tick(1/120);}
    const before=t.x;
    t.angle=0;t.power=60;g.shoot(0,'standard');
    for(let i=0;i<1200&&g.phase!=='aim';i++)g.tick(1/120);
    for(let i=0;i<1000&&t.x<target.x;i++){g.moveTank(t,1,1/120);g.tick(1/120);}
    for(let i=0;i<120;i++)g.tick(1/120);
    return {before,x:t.x,y:t.y,grounded:t.grounded,phase:g.phase,target,wall:g.world.get(wall,t.y)};
  });
  console.log('tank route',result);await progress(4);await dialog();await close();await leave();
  await page.evaluate(k=>localStorage.setItem(k,'4'),key);
  frame=await open('trackbound');await frame.waitForFunction(()=>window.__test);
  const track=await frame.evaluate(()=>{const t=window.__test;const def=t.CAMPAIGN.find(x=>x.id==='overpass');const w=t.buildTrack(def.blocks,def);return {target:w.huntTarget,ground:t.raycast(w.mesh,[w.huntTarget.x,w.huntTarget.y+3,w.huntTarget.z],[0,-1,0],6)};});
  assert.ok(track.target);assert.ok(track.ground,'secret track has real collision geometry');const landed=await frame.evaluate(()=>{
    const t=window.__test;const index=t.CAMPAIGN.findIndex(x=>x.id==='overpass');t.startCampaign(index);
    const c=t.car(),w=t.world(),target=w.huntTarget;
    c.p=[3,target.y+9+t.CAR.ride+.02,target.z];c.u=[0,1,0];c.f=[1,0,0];c.v=[10,0,0];c.grounded=true;
    for(let i=0;i<300;i++){t.stepRace(1/120,{gas:false,brake:false,steer:0});if(c.grounded&&Math.abs(c.p[1]-target.y)<3&&c.p[0]>8)break;}
    return {p:c.p,grounded:c.grounded,target};
  });
  console.log('track landing',landed);await progress(5);await dialog();await close();await leave();
  await page.evaluate(k=>localStorage.setItem(k,'5'),key);
  frame=await open('crossword');await frame.waitForSelector('#archive-crossword input');
  const cell=(r,c)=>'input[aria-label="Row '+r+', column '+c+'"]';
  const value=(r,c)=>frame.$eval(cell(r,c),f=>f.value);
  assert.equal(await frame.$$eval('#archive-crossword input',a=>a.length),46);
  assert.equal(await frame.$$eval('#archive-crossword button[aria-pressed]',a=>a.length),10);
  await page.waitForFunction(()=>document.querySelector('#getaway-loading').hidden);
  await frame.click('[aria-label="3 Across: Warship from which aircraft take off"]');
  await page.keyboard.type('CX');
  assert.equal(await value(2,1),'C');assert.equal(await value(2,2),'X');
  await page.keyboard.press('Backspace');assert.equal(await value(2,2),'');
  await page.keyboard.type('A');assert.equal(await value(2,2),'A');
  await page.keyboard.press('ArrowLeft');await page.keyboard.press('Delete');assert.equal(await value(2,2),'');
  await page.keyboard.type('R');assert.equal(await value(2,2),'R');
  await frame.click('[aria-label="1 Down: A room full of coin-operated games"]');
  await page.keyboard.type('ARCADE');
  assert.equal(await value(1,7),'A');assert.equal(await value(6,7),'E');
  const rows=['######A#T','CARRIER#A','#R####C#N','#C##TRACK','#H####D##','#I##CHESS','#V#P####C','MEMORY##O','###N####R','KNIGHT##E'];
  for(let r=0;r<rows.length;r++)for(let c=0;c<rows[r].length;c++){
    if(rows[r][c]==='#')continue;
    await frame.$eval(cell(r+1,c+1),f=>f.focus());await page.keyboard.type(rows[r][c]);
  }
  await frame.waitForSelector('[aria-label="Investigate the dark corner"]');
  await frame.$eval(cell(2,1),f=>f.focus());await page.keyboard.press('Delete');
  assert.equal(await frame.$eval('[aria-label="Black square"]',b=>b.disabled),true);
  await page.keyboard.type('C');await frame.click('[aria-label="Investigate the dark corner"]');
  await progress(6);await dialog();await close();await leave();
  frame=await open('memory');await frame.waitForSelector('#board');
  await frame.evaluate(async()=>{
    const cards=[...document.querySelector('#board').children],known=new Map();
    const original=window.setTimeout;window.setTimeout=(f,ms,...args)=>original(f,ms===850?0:ms,...args);
    const wait=()=>new Promise(r=>original(r,5));
    for(let a=0;a<cards.length;a++){
      if(cards[a].disabled)continue;
      for(let b=a+1;b<cards.length;b++){
        if(cards[b].disabled)continue;
        cards[a].click();cards[b].click();
        if(cards[a].disabled)break;await wait();
      }
    }
    cards.find(c=>!c.disabled)?.click();window.setTimeout=original;
  });
  await progress(7);await dialog();await close();await leave();
  frame=await open('quickdraw');await frame.waitForSelector('#start');await frame.$eval('#start',b=>b.click());
  await frame.waitForFunction(()=>document.querySelector('#status').textContent==='HOLD',{timeout:8000});
  await progress(8);await dialog();await close();await leave();
  await page.evaluate(k=>localStorage.setItem(k,'8'),key);
  await page.evaluate(()=>{const q=document.querySelector('#q');q.value='nul';q.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.waitForFunction(()=>[...document.querySelectorAll('#grid button.card')].some(b=>b.textContent.includes('[NULL]')));
  const terminal=()=>page.evaluate(()=>[...document.querySelectorAll('#grid button.card')].find(b=>b.textContent.includes('[NULL]')).click());
  await terminal();await progress(9);await dialog();await close();await terminal();await dialog();
  await page.$eval('#hunt-dialog input',i=>i.value='GAMEZERO0');await page.$eval('#hunt-dialog form',f=>f.requestSubmit());await progress(10);await dialog();await close();
  await page.evaluate(()=>{const q=document.querySelector('#q');q.value='';q.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.waitForFunction(()=>[...document.querySelectorAll('#grid button.card')].some(b=>b.textContent.includes('Game Zero')));
  await page.evaluate(()=>[...document.querySelectorAll('#grid button.card')].find(b=>b.textContent.includes('Game Zero')).click());
  await page.waitForFunction(()=>document.querySelector('#frame')?.contentDocument?.querySelector('#chapter')?.textContent.includes('SECTOR 01'));
  frame=await (await page.$('#frame')).contentFrame();
  await page.waitForFunction(()=>document.querySelector('#getaway-loading').hidden);
  await frame.click('[data-move="1,0"]');await page.keyboard.press('ArrowRight');
  assert.equal(await frame.$eval('#moves',b=>b.textContent),'2');
  await frame.click('#undo');assert.equal(await frame.$eval('#moves',b=>b.textContent),'1');
  for(let i=0;i<4;i++)await frame.click('[data-move="1,0"]');
  assert.equal(await frame.$eval('#result-title',b=>b.textContent),'SECTOR RESTORED');
  assert.equal(await frame.$eval('#result',b=>b.hidden),false);
  await frame.click('#next');assert.match(await frame.$eval('#chapter',b=>b.textContent),/SECTOR 02/);
  await frame.click('[data-move="1,0"]');await leave();
  await page.evaluate(()=>openGame('game-zero'));
  await page.waitForFunction(()=>document.querySelector('#frame')?.contentDocument?.querySelector('#chapter')?.textContent.includes('SECTOR 02'));
  frame=await (await page.$('#frame')).contentFrame();assert.equal(await frame.$eval('#moves',b=>b.textContent),'1');await leave();
  await page.evaluate(k=>{localStorage.setItem(k,'9');openGame('game-zero');},key);
  assert.equal(await page.$eval('#frame',f=>f.contentDocument.querySelector('#chapter')===null),true);
  await page.evaluate(k=>localStorage.setItem(k,'10'),key);
  assert.deepEqual(errors,[]);
});
