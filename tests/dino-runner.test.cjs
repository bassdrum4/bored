const test=require('node:test'), assert=require('node:assert/strict'), path=require('node:path'), fs=require('node:fs');
const puppeteer=require('puppeteer-core');
const {serve}=require('./serve.cjs');
test('Dino loads in Bored, runs, crashes, records the displayed score and restarts',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH');
  const site=await serve(path.join(__dirname,'../src'));
  let browser;
  t.after(async()=>{try{await browser?.close()}finally{await site.close()}});
  browser=await puppeteer.launch({executablePath,headless:true});
  const page=await browser.newPage();
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1100,height:800});
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(site.origin)||!/^https?:/.test(r.url())?r.continue():r.abort());
  await page.goto(site.url);
  await page.waitForFunction(()=>document.querySelector('#hub-loading')?.hidden&&document.querySelectorAll('#grid .card').length>0);
  await page.evaluate(()=>openGame('dino-runner'));
  await page.waitForFunction(()=>document.querySelector('#frame').contentWindow.Runner?.instance_?.tRex);
  const frame=await (await page.$('#frame')).contentFrame();
  assert.equal(await frame.evaluate(()=>__boredSnapshot().score),0);
  // The frame may initialize before Bored's minimum-duration loading overlay clears.
  await page.waitForFunction(()=>document.querySelector('#getaway-loading').hidden);
  await page.evaluate(()=>document.querySelector('#frame').focus());
  await frame.evaluate(()=>{document.body.tabIndex=-1;document.body.focus()});
  assert.equal(await frame.evaluate(()=>document.hasFocus()),true,'game frame has focus');
  await page.keyboard.press('Space',{delay:100});
  try {
    await frame.waitForFunction(()=>Runner.instance_.playing && Runner.instance_.activated,{timeout:8000});
  } catch (err) {
    console.error('Dino start diagnostics',await frame.evaluate(()=>{const r=Runner.instance_;return {playing:r.playing,activated:r.activated,jumping:r.tRex.jumping,jumpCount:r.tRex.jumpCount,playingIntro:r.playingIntro,focused:document.hasFocus(),visible:document.visibilityState}}),errors);
    throw err;
  }
  await frame.waitForFunction(()=>Runner.instance_.crashed,{timeout:25000});
  const result=await frame.evaluate(()=>({snapshot:__boredSnapshot(),actual:Runner.instance_.distanceMeter.getActualDistance(Math.ceil(Runner.instance_.distanceRan))}));
  assert.equal(result.snapshot.slug,'dino-runner');
  assert.equal(result.snapshot.finished,true);
  assert.ok(result.actual>0);
  assert.equal(result.snapshot.score,result.actual);
  await page.keyboard.press('Enter');
  await frame.waitForFunction(()=>Runner.instance_.playing&&!Runner.instance_.crashed);
  assert.equal(await frame.evaluate(()=>__boredSnapshot().score),result.actual);
  await page.evaluate(()=>closeGame());
  await page.waitForFunction(()=>document.querySelector('#player').hidden);
  assert.deepEqual(errors,[]);
});

test('Dino restores the same account’s displayed best in fresh browsers without resubmitting it',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH');
  const site=await serve(path.join(__dirname,'../src'));
  let browser;
  t.after(async()=>{try{await browser?.close()}finally{await site.close()}});
  browser=await puppeteer.launch({executablePath,headless:true});
  const posts=[], errors=[];
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET, POST, PATCH, OPTIONS'};
  async function device(owner, best, slow=false) {
    const context=await browser.createBrowserContext(),page=await context.newPage();
    page.on('pageerror', e=>errors.push(e.message));
    await page.setViewport({width:1100,height:800});
    let release,restore;
    const saved=new Promise(r=>{release=r;});
    if (!slow) release();
    await page.evaluateOnNewDocument((o,serverBest)=>{
      if(!o || window!==top)return;
      localStorage.setItem('bored.session',JSON.stringify({access_token:'tok-'+o,refresh_token:'r',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:o,is_anonymous:false}}));
      // This fixture represents a best the shared board already confirmed.
      localStorage.setItem('bored.submitted.'+o,JSON.stringify({'dino-runner':serverBest}));
    },owner,best);
    await page.setRequestInterception(true);
    page.on('request',async req=>{
      if(req.url().startsWith(site.origin)||!/^https?:/.test(req.url()))return req.continue();
      const addr=new URL(req.url());
      if(addr.hostname!=='djdpttltfmwkofdrvkem.supabase.co')return req.abort();
      const reply=body=>req.respond({status:200,headers:cors,contentType:'application/json',body:JSON.stringify(body)});
      if(req.method()==='OPTIONS')return req.respond({status:204,headers:cors});
      if(addr.pathname==='/rest/v1/profiles')return reply([{id:owner,handle:'TestDriver'}]);
      if(addr.pathname==='/rest/v1/score_rules')return reply([{game:'dino-runner',max_value:9999999,better:'high',label:'Score'}]);
      if(addr.pathname==='/rest/v1/player_state'&&req.method()==='GET'){
        restore=req;await saved;
        const data={bests:{'dino-runner':best}};
        return reply(req.headers().authorization==='Bearer tok-'+owner?[{data,updated_at:'2026-12-10T00:00:00Z'}]:[]);
      }
      if(/(?:score_submit|submit_score|\/scores)$/.test(addr.pathname)&&req.method()!=='GET')posts.push(req.postData());
      if(addr.pathname.startsWith('/auth/v1/'))return reply({id:owner,is_anonymous:false});
      return reply([]);
    });
    await page.goto(site.url);
    await page.waitForFunction(()=>document.querySelector('#hub-loading')?.hidden&&document.querySelectorAll('#grid .card').length>0);
    await page.evaluate(()=>openGame('dino-runner'));
    await page.waitForFunction(()=>document.querySelector('#frame').contentWindow.Runner?.instance_?.tRex);
    const frame=await (await page.$('#frame')).contentFrame();
    if(slow) {
      assert.equal(await frame.evaluate(()=>Runner.instance_.displayedBest),0);
      assert.ok(restore,'account score restore is pending');
      release();
    }
    await frame.waitForFunction(s=>Runner.instance_.displayedBest===s,{},best);
    assert.equal(await frame.evaluate(()=>Runner.instance_.distanceMeter.highScore.slice(3).join('')),best?String(best).padStart(5,'0'):'');
    const snapshot=await frame.evaluate(()=>__boredSnapshot());
    assert.deepEqual(snapshot,{slug:'dino-runner',score:0,finished:false});
    await page.evaluate(()=>closeGame());
    await page.waitForFunction(()=>document.querySelector('#player').hidden);
    await context.close();
  }
  await device('account-a',123456,true);
  await device('account-a',123456);
  await device('account-b',8);
  await device(null,0);
  assert.deepEqual(posts,[]);
  assert.deepEqual(errors,[]);
});
