const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const puppeteer=require('puppeteer-core');
const {serve}=require('./serve.cjs');
const {watch,capture}=require('./browser-diagnostics.cjs');
test('hub smoke: guest can load the catalog, open and close a game',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH to run browser verification');
  const site=await serve(path.join(__dirname,'../src'));
  let browser,page;
  t.after(async()=>{try{if(page)await capture(page,'hub-smoke');await browser?.close();}finally{await site.close();}});
  browser=await puppeteer.launch({executablePath,headless:true});
  page=await browser.newPage();watch(page);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1100,height:800});
  await page.evaluateOnNewDocument(()=>{
    const RealDate=Date;
    class TestDate extends RealDate {
      constructor(...args){super(...(args.length?args:['2026-12-01T01:30:00Z']));}
    }
    window.Date=TestDate;
  });
  await page.setRequestInterception(true);
  page.on('request',r=>{
    if(r.url().includes('/rest/v1/rpc/weekly_board')||r.url().includes('/rest/v1/rpc/weekly_winner')){
      const preflight=r.method()==='OPTIONS';
      return r.respond({status:preflight?204:200,headers:{'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'POST,OPTIONS'},contentType:'application/json',body:preflight?'':JSON.stringify([{rank:1,handle:'Test Racer',value:2345,participants:1}])});
    }
    return r.url().startsWith(site.origin)||!/^https?:/.test(r.url())?r.continue():r.abort();
  });
  await page.goto(site.url);
  await page.waitForFunction(()=>document.querySelector('#hub-loading')?.hidden&&document.querySelectorAll('#grid .card').length>0);
  await page.waitForFunction(()=>document.querySelector('#weekly-board')?.textContent.includes('Test Racer'));
  assert.equal(await page.$eval('#weekly-play',b=>b.disabled),false);
  assert.equal(await page.$eval('#weekly-rankings',el=>el.getBoundingClientRect().height>0),true);
  assert.equal(await page.$('#weekly-history'),null);
  assert.equal(await page.$eval('#weekly-account',el=>el.hidden),false,'guests see the weekly account offer');
  await page.setViewport({width:390,height:844});
  assert.ok(await page.$eval('#weekly-account',el=>el.getBoundingClientRect().right<=window.innerWidth),'the weekly account offer fits on mobile');
  // Center the button so the fixed page edges do not intercept the mobile click.
  await page.$eval('#weekly-account',b=>b.scrollIntoView({block:'center'}));
  await page.click('#weekly-account');
  await page.waitForFunction(()=>document.querySelector('#auth-dialog')?.open===true);
  assert.equal(await page.$eval('#auth-title',el=>el.textContent),'Create an account');
  assert.equal(await page.$eval('#auth-submit',el=>el.textContent),'Create account');
  await page.click('#auth-cancel');
  await page.waitForFunction(()=>document.querySelector('#auth-dialog')?.open===false);
  await page.setViewport({width:1100,height:800});
  await page.$eval('#weekly-play',b=>b.click());
  await page.waitForFunction(()=>document.querySelector('#frame').contentWindow.__boredSnapshot?.().slug==='circuit');
  assert.equal(await page.evaluate(()=>document.querySelector('#frame').contentWindow.__boredSnapshot().trackIndex),1);
  await page.evaluate(()=>closeGame());
  await page.waitForFunction(()=>document.querySelector('#player').hidden);
  await page.evaluate(()=>openGame('snake'));
  await page.waitForFunction(()=>!document.querySelector('#player').hidden&&document.querySelector('#frame').contentWindow.__boredSnapshot?.().slug==='snake');
  await page.evaluate(()=>closeGame());
  await page.waitForFunction(()=>document.querySelector('#player').hidden);
  await page.click('#feedback-open');
  await page.waitForFunction(()=>!document.querySelector('#feedback').hidden);
  assert.equal(await page.$('#feedback-roadmap'),null);
  assert.equal(await page.$eval('#feedback-dialog',el=>el.open),false);
  assert.ok(await page.$eval('#feedback',el=>el.getBoundingClientRect().width<=621));
  assert.ok(await page.$eval('#feedback-page-form',el=>el.getBoundingClientRect().top<document.querySelector('#feedback-history').getBoundingClientRect().top));
  await page.setViewport({width:390,height:844});
  assert.ok(await page.$eval('#feedback',el=>el.getBoundingClientRect().right<=window.innerWidth));
  assert.ok(await page.$eval('#feedback-page-text',el=>el.getBoundingClientRect().right<=window.innerWidth));
  await page.click('#home-nav');
  await page.waitForFunction(()=>document.querySelector('#feedback').hidden);
  assert.deepEqual(errors,[]);
});

test('in-page dialogs work when browser modals are disallowed',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH to run browser verification');
  const site=await serve(path.join(__dirname,'../src'));
  const browser=await puppeteer.launch({executablePath,headless:true});
  t.after(async()=>{try{await browser.close();}finally{await site.close();}});
  const page=await browser.newPage();
  let nativeDialogs=0;
  page.on('dialog',async dialog=>{nativeDialogs++;await dialog.dismiss();});
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(site.origin)||!/^https?:/.test(r.url())?r.continue():r.abort());
  await page.goto(site.url,{waitUntil:'domcontentloaded'});
  await page.evaluate(url=>{
    const frame=document.createElement('iframe');
    frame.id='dialog-test-frame';frame.sandbox='allow-scripts';
    frame.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:99999';
    frame.srcdoc='<body><button id="original">Open</button><script src="'+url+'hub/dialogs.js"></script></body>';
    document.body.append(frame);
  },site.origin+'/');
  const frame=await (await page.waitForSelector('#dialog-test-frame')).contentFrame();
  await frame.waitForFunction(()=>!!window.BoredDialogs);
  await frame.evaluate(()=>{document.querySelector('#original').focus(); window.result=BoredDialogs.confirm('Remove saved items?');});
  await frame.waitForSelector('dialog[open]');
  await frame.click('dialog button[type="button"]');
  assert.equal(await frame.evaluate(()=>window.result),false);
  assert.equal(await frame.evaluate(()=>document.activeElement.id),'original');
  await frame.evaluate(()=>{window.result=BoredDialogs.prompt('Name','Old');});
  await frame.waitForSelector('dialog input');
  await page.keyboard.type('New');
  await page.keyboard.press('Enter');
  assert.equal(await frame.evaluate(()=>window.result),'New');
  await frame.evaluate(()=>{window.result=BoredDialogs.confirm('Continue?');});
  await frame.waitForSelector('dialog[open]');
  await page.keyboard.press('Escape');
  assert.equal(await frame.evaluate(()=>window.result),false);
  await frame.evaluate(()=>{window.result=BoredDialogs.alert('Error');});
  await frame.waitForSelector('dialog[open]');
  await frame.click('dialog button[type="submit"]');
  assert.equal(await frame.evaluate(()=>window.result),true);
  assert.equal(nativeDialogs,0);
});

test('a campaign victory travels to a clean browser on the same account',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH to run browser verification');
  const site=await serve(path.join(__dirname,'../src'));
  const browser=await puppeteer.launch({executablePath,headless:true});
  t.after(async()=>{await browser.close();await site.close();});
  const rows=new Map();
  const account=id=>{if(!rows.has(id))rows.set(id,new Map());return rows.get(id);};
  const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,DELETE,OPTIONS'};
  async function freshBrowser(id, {slow=false}={}){
    let releaseRestore;
    const restoreGate=new Promise(resolve=>{releaseRestore=resolve});
    const ctx=await browser.createBrowserContext(),page=await ctx.newPage();
    if(id) await page.evaluateOnNewDocument(id=>{
      localStorage.setItem('bored.session',JSON.stringify({access_token:id,refresh_token:'fixture',expires_at:Math.floor(Date.now()/1000)+3600,user:{id,email:'fixture@example.test',is_anonymous:false}}));
    },id);
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const url=new URL(req.url());
      if(url.origin===site.origin||!/^https?:/.test(req.url()))return req.continue();
      if(url.hostname!=='djdpttltfmwkofdrvkem.supabase.co')return req.abort();
      const reply=body=>req.respond({status:200,headers,contentType:'application/json',body:JSON.stringify(body)});
      if(req.method()==='OPTIONS')return req.respond({status:204,headers});
      if(url.pathname==='/rest/v1/profiles')return reply([{handle:'CampaignFixture'}]);
      if(url.pathname!=='/rest/v1/player_storage')return reply([]);
      const owner=req.headers().authorization?.replace('Bearer ','');
      assert.ok(id&&owner===id);
      const stored=account(owner);
      if(req.method()==='POST'){
        const batch=JSON.parse(req.postData());
        const inserted=[];
        for(const row of batch){
          assert.equal(row.user_id,owner);assert.match(row.key,/^bored\./);
          if(req.headers().prefer?.includes("ignore-duplicates")&&stored.has(row.key))continue;
          stored.set(row.key,{key:row.key,value:row.value,updated_at:new Date().toISOString()});
          inserted.push(row);
        }
        return reply(inserted.map(row=>({key:row.key,updated_at:stored.get(row.key).updated_at})));
      }
      const select=url.searchParams.get('select');
      if(select==='key,updated_at')return reply([...stored.values()].map(({key,updated_at})=>({key,updated_at})));
      if(select==='key,value'){
        const snapshot=[...stored.values()].map(({key,value})=>({key,value}));
        if(slow)return restoreGate.then(()=>reply(snapshot)).catch(()=>{});
        return reply(snapshot);
      }
      return reply([]);
    });
    await page.goto(site.url);
    await page.waitForFunction(()=>window.__boredHubReady&&typeof window.openGame==='function');
    await page.evaluate(()=>window.openGame('bo-kingdom'));
    await page.waitForFunction(()=>document.querySelector('#frame')?.contentDocument?.querySelector('[data-level="1"]'));
    return {ctx,page,releaseRestore,frame:await(await page.$('#frame')).contentFrame()};
  }
  const first=await freshBrowser('fixture-owner');
  assert.equal(await first.frame.$eval('[data-level="1"]',e=>e.disabled),true);
  await first.frame.evaluate(()=>{document.querySelector('[data-level="0"]').click();state.life=20;finish(true)});
  const key='bored.bo-kingdom.save.v1', until=Date.now()+25000;
  while(!account('fixture-owner').has(key)&&Date.now()<until)await new Promise(r=>setTimeout(r,100));
  assert.ok(account('fixture-owner').has(key),'an unscored game uploads progress while left open');
  await first.ctx.close();
  const stored=account('fixture-owner');
  stored.get(key).value=JSON.stringify({
    stars:{0:3,1:2},upgrades:{bow:1},difficulty:'normal',hero:'ranger',muted:false
  });
  const slow=await freshBrowser('fixture-owner',{slow:true});
  assert.equal(await slow.frame.$eval('[data-level="1"]',e=>e.disabled),true);
  const settingsAttempt=slow.page.waitForResponse(response=>response.request().method()==='POST'
    && response.url().includes('/rest/v1/player_storage')
    && JSON.parse(response.request().postData()).some(row=>row.key===key));
  await slow.frame.select('#difficulty','hard');
  // Keep the fetch paused past the first upload. The placeholder must never
  // replace the account save, even if the player leaves before restore.
  await settingsAttempt;
  assert.equal(JSON.parse(stored.get(key).value).stars[1],2);
  slow.releaseRestore();
  await slow.frame.waitForFunction(()=>!document.querySelector('[data-level="2"]').disabled);
  assert.deepEqual(await slow.frame.evaluate(()=>({stars:save.stars,upgrades:save.upgrades,difficulty:save.difficulty,hero:save.hero})),{
    stars:{0:3,1:2},upgrades:{bow:1},difficulty:'hard',hero:'ranger'
  });
  const settingsSynced=Date.now()+25000;
  while(JSON.parse(stored.get(key).value).difficulty!=='hard'&&Date.now()<settingsSynced)
    await new Promise(r=>setTimeout(r,100));
  assert.equal(JSON.parse(stored.get(key).value).difficulty,'hard');
  assert.equal(JSON.parse(stored.get(key).value).upgrades.bow,1);
  await slow.ctx.close();

  for(const [id,locked] of [['fixture-owner',false],['fixture-other',true],[null,true]]){
    const next=await freshBrowser(id);
    assert.equal(await next.frame.$eval('[data-level="1"]',e=>e.disabled),locked);
    await next.ctx.close();
  }
});
