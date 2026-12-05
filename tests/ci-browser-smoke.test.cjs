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
    if(r.url().includes('/rest/v1/rpc/weekly_board')){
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
