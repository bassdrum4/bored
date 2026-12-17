const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const puppeteer=require('puppeteer-core');
const {serve}=require('./serve.cjs');

test('QA preview denies unapproved accounts and persists owner testing results',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH');
  const site=await serve(path.join(__dirname,'../src'));
  let browser;
  t.after(async()=>{try{await browser?.close();}finally{await site.close();}});
  browser=await puppeteer.launch({executablePath,headless:true});
  const page=await browser.newPage(), errors=[];
  let nativeDialogs=0;
  page.on('dialog',async dialog=>{nativeDialogs++;await dialog.dismiss();});
  page.on('pageerror',e=>errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(site.origin)||!/^https?:/.test(r.url())?r.continue():r.abort());
  await page.evaluateOnNewDocument(()=>{
    const account=new URL(location.href).searchParams.get('account');
    if(account)localStorage.setItem('bored.session',JSON.stringify({user:{id:account},access_token:account,expires_at:Date.now()/1000+3600}));
    else localStorage.removeItem('bored.session');
    window.qaCalls=[];
    const realFetch=window.fetch;
    const respond=data=>Promise.resolve(new Response(JSON.stringify(data),{status:200,headers:{'Content-Type':'application/json'}}));
    window.fetch=(input,options={})=>{
      const url=new URL(input,location.href);
      if(!url.pathname.startsWith('/rest/v1/'))return realFetch(input,options);
      const resource=url.pathname.split('/').pop(), method=options.method||'GET';
      window.qaCalls.push({resource,method});
      if(resource==='qa_preview_access')return respond(['owner','tester'].includes(account)?[{user_id:account}]:[]);
      if(resource==='analytics_admins')return respond(account==='owner'?[{user_id:'owner'}]:[]);
      if(resource==='profiles')return respond([{id:'tester',handle:'brody'}]);
      if(account!=='owner'&&!(account==='tester'&&resource==='qa_preview_tasks'))throw Error('Non-owner tried to read private data');
      if(resource==='feedback_entries'){
        if(method!=='GET')throw Error('Testing must not mutate feedback');
        return respond([{id:'report',game:'shapez',body:'Level ends with a blank screen',status:'released',created_at:'2026-12-16T00:00:00Z'}]);
      }
      if(resource==='qa_preview_tasks'){
        let tasks=JSON.parse(localStorage.getItem('qa-mock-tasks')||'[]');
        if(method==='GET')return respond(account==='owner'?tasks:tasks.filter(t=>t.owner_id===account));
        const body=options.body?JSON.parse(options.body):{};
        let result;
        if(method==='POST'){result={id:'task-'+(tasks.length+1),owner_id:account,status:'needs_testing',priority:'normal',notes:'',instructions:'',tester_notes:'',...body};tasks.push(result);}
        else if(method==='PATCH'){const id=url.searchParams.get('id').slice(3);result=tasks.find(x=>x.id===id);Object.assign(result,body);}
        else if(method==='DELETE'){const id=url.searchParams.get('id').slice(3);result=tasks.find(x=>x.id===id);tasks=tasks.filter(x=>x.id!==id);}
        else throw Error('Unexpected method '+method);
        localStorage.setItem('qa-mock-tasks',JSON.stringify(tasks));
        return respond([result]);
      }
      throw Error('Unexpected resource '+resource);
    };
  });
  const base=site.origin+'/testing-admin.html';
  await page.goto(base);
  await page.waitForFunction(()=>document.querySelector('#qa-status').textContent.includes('Sign in'));
  assert.deepEqual(await page.evaluate(()=>window.qaCalls),[]);
  assert.equal(await page.$eval('#qa-dashboard',x=>x.hidden),true);
  await page.goto(base+'?account=other');
  await page.waitForFunction(()=>document.querySelector('#qa-status').textContent.includes('private'));
  assert.deepEqual(await page.evaluate(()=>window.qaCalls.map(c=>c.resource)),['qa_preview_access']);
  await page.goto(base+'?account=owner');
  await page.waitForFunction(()=>!document.querySelector('#qa-dashboard').hidden);
  await page.select('#qa-feedback-filter','released');
  await page.click('#qa-feedback button');
  await page.waitForFunction(()=>document.querySelector('#qa-tasks article select')?.value==='verify_fix');
  await page.select('#qa-tasks article select','passed');
  await page.type('#qa-tasks textarea','Verified level transition');
  await page.click('#qa-tasks button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('#qa-counts').textContent.includes('1Passed'));
  await page.select('#qa-filter','passed');
  assert.equal(await page.$eval('#qa-tasks textarea',x=>x.value),'Verified level transition');
  await page.reload();
  await page.waitForFunction(()=>!document.querySelector('#qa-dashboard').hidden);
  await page.select('#qa-filter','passed');
  assert.equal(await page.$eval('#qa-tasks textarea',x=>x.value),'Verified level transition');
  // Reopen the task for the tester, keeping admin notes intact.
  await page.select('#qa-tasks article select','verify_fix');
  await page.click('#qa-tasks button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('#qa-status').textContent==='Testing task saved.');
  const tester=site.origin+'/testing.html';
  await page.goto(tester+'?account=other');
  await page.waitForFunction(()=>document.querySelector('#tester-status').textContent.includes('private'));
  assert.deepEqual(await page.evaluate(()=>window.qaCalls.map(c=>c.resource)),['qa_preview_access']);
  await page.goto(tester+'?account=owner');
  await page.waitForFunction(()=>!document.querySelector('#tester-dashboard').hidden);
  assert.equal(await page.$('#qa-feedback'),null);
  assert.equal(await page.$('#qa-form'),null);
  assert.equal(await page.$eval('#tester-tasks a',a=>a.getAttribute('href')),'./index.html#shapez');
  assert.ok(await page.$eval('#tester-tasks',el=>el.textContent.includes('Verified level transition')));
  assert.deepEqual(await page.evaluate(()=>window.qaCalls.map(c=>c.resource)),['qa_preview_access','qa_preview_tasks']);
  await page.select('#tester-tasks select','passed');
  await page.type('#tester-tasks textarea','Tester: fix confirmed');
  await page.click('#tester-tasks button[type=submit]');
  await page.waitForFunction(()=>document.querySelector('#tester-status').textContent==='Result submitted.');
  assert.equal(await page.$('#tester-tasks form'),null);
  assert.ok(await page.$eval('#tester-results',el=>el.textContent.includes('Tester: fix confirmed')));
  await page.reload();
  await page.waitForFunction(()=>!document.querySelector('#tester-dashboard').hidden);
  assert.ok(await page.$eval('#tester-results',el=>el.textContent.includes('Tester: fix confirmed')));
  await page.goto(base+'?account=owner');
  await page.waitForFunction(()=>!document.querySelector('#qa-dashboard').hidden);
  await page.select('#qa-filter','passed');
  assert.ok(await page.$eval('#qa-tasks',el=>el.textContent.includes('Tester: fix confirmed')));
  assert.equal(await page.$eval('#qa-tasks textarea',x=>x.value),'Verified level transition');
  // Confirmations must work in sandboxed embeds without allow-modals.
  // Cancel must leave the task alone and confirm must remove it.
  await page.evaluate(url=>{
    const frame=document.createElement('iframe');
    frame.id='qa-embedded';frame.sandbox='allow-scripts allow-same-origin';
    frame.src=url+'?account=owner';frame.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:99999';
    document.body.append(frame);
  },base);
  const frame=await (await page.waitForSelector('#qa-embedded')).contentFrame();
  await frame.waitForFunction(()=>!document.querySelector('#qa-dashboard').hidden);
  await frame.select('#qa-filter','passed');
  await frame.click('#qa-tasks button[type=button]');
  await frame.waitForSelector('dialog.bored-embed-dialog[open]');
  await frame.click('dialog button[type=button]');
  await frame.waitForFunction(()=>!document.querySelector('dialog[open]'));
  assert.equal(await frame.$$eval('#qa-tasks article',items=>items.length),1);
  assert.equal(await frame.evaluate(()=>window.qaCalls.filter(c=>c.method==='DELETE').length),0);
  await frame.click('#qa-tasks button[type=button]');
  await frame.waitForSelector('dialog.bored-embed-dialog[open]');
  await frame.click('dialog button[type=submit]');
  await frame.waitForFunction(()=>document.querySelector('#qa-status').textContent==='Task removed.');
  assert.equal(await frame.$$eval('#qa-tasks article',items=>items.length),0);
  assert.equal(nativeDialogs,0);
  await page.goto(tester+'?account=owner');
  await page.waitForFunction(()=>!document.querySelector('#tester-dashboard').hidden);
  await page.evaluate(()=>window.dispatchEvent(new StorageEvent('storage',{key:'bored.session'})));
  assert.equal(await page.$eval('#tester-dashboard',x=>x.hidden),true);
  assert.equal(await page.$eval('#tester-tasks',x=>x.childElementCount),0);
  assert.equal(await page.$eval('#tester-results',x=>x.childElementCount),0);
  await page.goto(base+'?account=tester');
  await page.waitForFunction(()=>document.querySelector('#qa-status').textContent.includes('for admins'));
  assert.equal(await page.$eval('#qa-dashboard',x=>x.hidden),true);
  await page.goto(tester+'?account=tester');
  await page.waitForFunction(()=>!document.querySelector('#tester-dashboard').hidden);
  assert.equal(await page.$eval('#tester-preview-list a',a=>a.getAttribute('href')),'./index.html#candidate-previews');
  await page.type('#tester-preview-list textarea','Brody: candidate controls feel good');
  await page.click('#tester-preview-list button');
  await page.waitForFunction(()=>document.querySelector('#tester-status').textContent==='Feedback sent.');
  assert.ok(await page.$eval('#tester-results',el=>el.textContent.includes('Brody: candidate controls feel good')));
  await page.goto(base+'?account=owner');
  await page.waitForFunction(()=>!document.querySelector('#qa-dashboard').hidden);
  await page.select('#qa-filter','reviewed');
  assert.ok(await page.$eval('#qa-tasks',el=>el.textContent.includes('Brody: candidate controls feel good')&&el.textContent.includes('brody')));
  assert.deepEqual(errors,[]);
});

test('tester can launch candidate previews without analytics privileges',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH');
  const site=await serve(path.join(__dirname,'../src'));
  const browser=await puppeteer.launch({executablePath,headless:true});
  t.after(async()=>{try{await browser.close();}finally{await site.close();}});
  for(const id of ['tester','ordinary']){
    const context=await browser.createBrowserContext(),page=await context.newPage();
    await page.evaluateOnNewDocument(id=>{
      if(window===top)localStorage.setItem('bored.session',JSON.stringify({access_token:id,refresh_token:'fixture',expires_at:Date.now()/1000+3600,user:{id,is_anonymous:false}}));
    },id);
    await page.setRequestInterception(true);
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS'};
    page.on('request',req=>{
      const url=new URL(req.url());
      if(url.origin===site.origin||!/^https?:/.test(req.url()))return req.continue();
      if(url.hostname!=='djdpttltfmwkofdrvkem.supabase.co')return req.abort();
      if(req.method()==='OPTIONS')return req.respond({status:204,headers});
      const body=url.pathname.endsWith('/my_analytics_access')?{admin:false,games:[]}:url.pathname.endsWith('/qa_preview_access')&&id==='tester'?[{user_id:id}]:url.pathname.endsWith('/profiles')?[{id,handle:id}]:[];
      return req.respond({status:200,headers,contentType:'application/json',body:JSON.stringify(body)});
    });
    await page.goto(site.origin+'/index.html#candidate-previews');
    await page.waitForFunction(()=>window.__boredHubReady&&typeof window.__boredAdminPreviewAllowed==='function');
    if(id==='tester'){
      await page.waitForFunction(()=>window.__boredAdminPreviewAllowed('candidate-previews')&&!document.querySelector('#tester-link').hidden);
      await page.waitForFunction(()=>document.querySelector('#frame').title==='Candidate Previews'&&!document.querySelector('#player').hidden);
      assert.match(await page.$eval('#frame',el=>el.getAttribute('sandbox')),/allow-scripts/);
    }else{
      await new Promise(resolve=>setTimeout(resolve,500));
      assert.equal(await page.evaluate(()=>window.__boredAdminPreviewAllowed('candidate-previews')),false);
      assert.equal(await page.$eval('#tester-link',el=>el.hidden),true);
      assert.equal(await page.$eval('#player',el=>el.hidden),true);
    }
    assert.equal(await page.$eval('#admin-preview-link',el=>el.hidden),true);
    assert.equal(await page.$eval('#admin-analytics-link',el=>el.hidden),true);
    await context.close();
  }
});
