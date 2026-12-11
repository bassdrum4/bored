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
