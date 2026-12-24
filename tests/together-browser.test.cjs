const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const puppeteer=require('puppeteer-core');
const {serve}=require('./serve.cjs');
const {watch,capture}=require('./browser-diagnostics.cjs');
const {database,call,as,ids,poolHandler,inviteCall}=require('./together-db.cjs');

test('two embedded browser accounts play, save, auto-return, resume and rematch using production SQL',async t=>{
  const executablePath=[process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH to run browser verification');
  const db=await database(), site=await serve(path.join(__dirname,'../src'));
  const browser=await puppeteer.launch({executablePath,headless:true});
  t.after(async()=>{for(const page of await browser.pages()) await capture(page,'together-browser');await browser.close();await site.close();await db.close();});
  let serial=Promise.resolve();
  const enqueue=fn=>{const pending=serial.then(fn);serial=pending.catch(()=>{});return pending;};
  const pool=await poolHandler(db,enqueue);
  const errors=[], unexpected=[], calls=[], outages=new Set(), lostReplies=new Set();
  const handles=['WackyPenguin','BananaWizard','QuietOwl','NeverJoined','FourthPlayer','FifthPlayer','Anonymous'];
  const cors={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'*'};
  async function player(user) {
    const context=await browser.createBrowserContext();const page=await context.newPage();watch(page);page.setDefaultTimeout(10000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request',async req=>{
      if(req.url().startsWith(site.origin)||!/^https?:/.test(req.url()))return req.continue();
      const url=new URL(req.url());
      const reply=(body,status=200)=>req.respond({status,headers:cors,contentType:'application/json',body:JSON.stringify(body)});
      if(req.method()==='OPTIONS')return req.respond({status:204,headers:cors});
      if(/(^|\.)(googleapis|gstatic)\.com$/.test(url.hostname))return req.abort(); // Optional font; system-font fallback is expected.
      if(url.hostname!=='djdpttltfmwkofdrvkem.supabase.co'){unexpected.push(req.url());return req.abort();}
      const identity=req.headers().authorization?.replace('Bearer ','');
      if(url.pathname==='/functions/v1/together-pool') {
        if(outages.has(identity))return req.abort('internetdisconnected');
        calls.push({identity,action:'pool-start'});
        const response=await pool(new Request(req.url(),{method:'POST',headers:{Authorization:req.headers().authorization,'Content-Type':'application/json'},body:req.postData()}));
        calls.push({identity,action:'pool-end',status:response.status});
        return req.respond({status:response.status,headers:cors,contentType:'application/json',body:await response.text()});
      }
      if (req.method() === 'POST' && url.pathname === '/rest/v1/rpc/game_creators_v1') return reply([]);
      if (req.method() === 'POST' && url.pathname === '/rest/v1/rpc/christmas_hunt_state') return reply({active:false});
      if (req.method() === 'GET' && url.pathname === '/rest/v1/qa_preview_access') return reply([]);
      if(url.pathname==='/rest/v1/rpc/my_analytics_access')return reply({admin:false,games:[]});
      if(url.pathname==='/rest/v1/rpc/bored_popular_games')return reply([{game:'trackbound',ranking:1}]);
      if(['/rest/v1/rpc/weekly_board','/rest/v1/rpc/weekly_winner','/rest/v1/rpc/badge_display_board','/rest/v1/rpc/bored_game_rating_summaries'].includes(url.pathname))return reply([]);
      if(url.pathname==='/rest/v1/rpc/traveling_badge_my_expiry')return reply(null);
      // Invite codes and recruiter medals are account-wide hub reads; the real SQL answers them, as it does the rest.
      if(url.pathname==='/rest/v1/recruiter_board'||/^\/rest\/v1\/rpc\/(my_invite|sync_invite)$/.test(url.pathname)) {
        const board=url.pathname==='/rest/v1/recruiter_board';
        const body=board?{}:JSON.parse(req.postData());
        const text=board?'select handle, credited from public.recruiter_board limit 5000'
          :url.pathname.endsWith('my_invite')?'select public.my_invite() r':'select public.sync_invite($1,$2) r';
        const pending=serial.then(()=>as(db,ids.includes(identity)?identity:null,async()=>{
          const rows=(await db.query(text,board?[]:[body.p_code,body.p_days])).rows;
          return board?rows:rows[0].r;
        }));
        serial=pending.catch(()=>{});
        try{return reply(await pending);}catch(e){return reply({message:e.message,code:e.code},400);}
      }
      if(url.pathname==='/rest/v1/rpc/bt_invite_rpc') {
        if(outages.has(identity))return req.abort('internetdisconnected');
        const {action,args}=JSON.parse(req.postData());calls.push({identity,action:'invite:'+action});
        const pending=serial.then(()=>inviteCall(db,ids.includes(identity)?identity:null,action,args));
        serial=pending.catch(()=>{});
        try{return reply(await pending);}catch(e){return reply({message:e.message,code:e.code},400);}
      }
      if(url.pathname==='/rest/v1/rpc/bt_live_rpc') {
        // Live rooms: the list is read with every refresh, so an account with none gets an empty one.
        if(outages.has(identity))return req.abort('internetdisconnected');
        const {action,args}=JSON.parse(req.postData());
        const pending=serial.then(()=>as(db,ids.includes(identity)?identity:null,async()=>(await db.query('select public.bt_live_rpc($1,$2::jsonb) result',[action,JSON.stringify(args)])).rows[0].result));
        serial=pending.catch(()=>{});
        try{return reply(await pending);}catch(e){return reply({message:e.message,code:e.code},400);}
      }
      if(url.pathname==='/rest/v1/rpc/bt_rpc') {
        if(outages.has(identity))return req.abort('internetdisconnected');
        const {action,args}=JSON.parse(req.postData());calls.push({identity,action});
        const pending=serial.then(()=>call(db,ids.includes(identity)?identity:null,action,args));
        serial=pending.catch(()=>{});
        try{const result=await pending;if(action==='move'&&lostReplies.delete(identity))return req.abort('internetdisconnected');return reply(result);}catch(e){return reply({message:e.message,code:e.code},400);}
      }
      // Role checks are authenticated, RLS-scoped reads; all other unknown requests fail.
      if(url.pathname==='/rest/v1/analytics_admins'||url.pathname==='/rest/v1/game_analytics_readers') {
        assert.equal(req.method(),'GET','analytics roles are read-only');
        assert.equal(url.searchParams.get('user_id'),'eq.'+identity,'analytics roles are scoped to this account');
        return reply([]);
      }
      if(url.pathname==='/rest/v1/profiles')return reply([{handle:handles[ids.indexOf(identity)]}]);
      if(url.pathname==='/auth/v1/logout')return reply(null);
      // Signed-in bootstrap also reads the analytics entitlement tables; like
      // the other account-wide reads they answer empty for these mock users.
      if(['/rest/v1/announcements','/rest/v1/announcement_reads','/rest/v1/announcement_responses','/rest/v1/score_rules','/rest/v1/leaderboard','/rest/v1/leaderboard_top','/rest/v1/buddy_board','/rest/v1/scores','/rest/v1/player_state','/rest/v1/player_storage','/rest/v1/play_events','/rest/v1/product_events','/rest/v1/feedback_entries','/rest/v1/analytics_admins','/rest/v1/game_analytics_readers'].includes(url.pathname))return reply(req.method()==='GET'?[]:null);
      unexpected.push(req.method()+' '+url.pathname);return req.abort();
    });
    await page.goto(site.url);await page.waitForFunction(()=>document.querySelectorAll('#grid .card').length>0);
    if(user){
      await page.evaluate(u=>{
        // These returning multiplayer accounts already saw their seasonal promo.
        localStorage.setItem('bored.wrapped.promo.'+u,'true');
        localStorage.setItem('bored.session',JSON.stringify({access_token:u,refresh_token:'fixture-refresh',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:u,is_anonymous:false,email:'fixture@example.test'}}));
      },user);
      await page.reload();
    }
    return page;
  }
  async function click(page,text) {
    await page.waitForFunction(text=>!document.querySelector('#together').hasAttribute('aria-busy')&&[...document.querySelectorAll('#together button')].some(b=>b.textContent===text&&!b.disabled),{},text);
    await page.$$eval('#together button',(buttons,text)=>buttons.find(b=>b.textContent===text).click(),text);
    await page.waitForFunction(()=>!document.querySelector('#together').hasAttribute('aria-busy'));
  }
  async function open(page){await page.waitForFunction(()=>document.querySelector('#hub-loading')?.hidden===true);await page.click('#together-nav');await page.waitForFunction(()=>!document.querySelector('#together').hidden);}
  // Production refreshes automatically on reconnect; there is no manual button.
  async function refresh(page) {
    await page.waitForFunction(() => !document.querySelector('#together').hasAttribute('aria-busy'));
    await page.evaluate(() => new Promise((resolve, reject) => {
      const content = document.querySelector('#together-content');
      const reconnect = () => window.dispatchEvent(new Event('online'));
      const cleanup = () => { observer.disconnect(); clearInterval(retry); clearTimeout(timeout); };
      const observer = new MutationObserver(() => { cleanup(); resolve(); });
      observer.observe(content, { childList: true });
      const retry = setInterval(reconnect, 500);
      const timeout = setTimeout(() => { cleanup(); reject(new Error('Together did not refresh after reconnect')); }, 10000);
      reconnect();
    }));
  }
  async function frame(page,selector){
    await page.waitForFunction(selector=>document.querySelector('#frame').contentDocument?.querySelector(selector),{},selector);
    return (await page.$('#frame')).contentFrame();
  }
  async function launch(page,id){
    await page.waitForSelector(`[data-match-id="${id}"]`);
    await page.$eval(`[data-match-id="${id}"]`,row=>row.querySelector('.bt-actions>button').click());
    await page.waitForFunction(()=>!document.querySelector('#player').hidden);
  }
  async function exit(page){await page.$eval('#menu-toggle',button=>button.click());await page.waitForFunction(()=>!document.querySelector('#back').hidden);await page.$eval('#back',button=>button.click());await page.waitForFunction(()=>document.querySelector('#player').hidden);await refresh(page);}
  async function play(page,from,to,returns=true){
    const game=await frame(page,'#board');
    await game.waitForFunction(()=>document.querySelector('#setup').hidden,{timeout:20000});
    await game.evaluate((from,to)=>__test.move(from,to),from,to);
    if(returns){
      try { await page.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:15000}); }
      catch(error) {
        const state=await page.evaluate(()=>({
          playerHidden:document.querySelector('#player')?.hidden,
          status:document.querySelector('#together-status')?.textContent,
          error:document.querySelector('#frame')?.contentDocument?.querySelector('#together-error')?.textContent,
          turn:document.querySelector('#frame')?.contentWindow?.__test?.state().turn,
          canPlay:document.querySelector('#frame')?.contentWindow?.__boredTogether?.context?.canPlay
        }));
        throw new Error('Turn did not auto-return: '+JSON.stringify(state),{cause:error});
      }
      await refresh(page);
    }
  }
  // Pick a game, then a member from the directory; the challenge opens the
  // original game straight away with the first turn.
  async function chooseGame(page,game){
    await page.waitForFunction(()=>!document.querySelector('#together').hasAttribute('aria-busy'));
    const selector='#bt-game-'+game;
    await page.waitForSelector(selector);
    await page.$eval(selector,button=>button.click());
    await page.waitForSelector('.bt-start[aria-label="Choose an opponent"]');
  }
  async function challengePlayer(page,game,handle){
    await chooseGame(page,game);
    assert.equal(await page.$('#bt-game-select'),null,'game is selected only once');
    await page.waitForSelector('#bt-people .bt-person');
    await page.$$eval('#bt-people .bt-person',(rows,handle)=>{
      const row=rows.find(r=>r.querySelector('strong').textContent===handle);
      if(!row)throw new Error('member missing: '+handle);row.querySelector('button').click();
    },handle);
    try {
      await page.waitForFunction(()=>!document.querySelector('#player').hidden);
    } catch (error) {
      throw new Error('starting ' + game + ' did not open the player: ' + await page.$eval('#together-status', node => node.textContent));
    }
  }
  async function shoot(page,angle,power){
    const game=await frame(page,'#c');
    await game.waitForFunction(()=>__test.state()==='aim');
    await game.evaluate(({angle,power})=>{__test.set(angle);__test.setPower(power);},{angle,power});
    // Trigger the original game's shoot action directly; focus animations can
    // swallow synthetic Enter presses even though the shot logic is working.
    await game.evaluate(()=>__test.shoot());
  }
  const guest=await player();await open(guest);
  assert.equal(calls.length,0,'guest makes no multiplayer requests');
  // Check that enrollment discloses what other members can see, without tying consent to exact copy.
  const disclosure=await guest.$eval('#together-content .bt-enrollment .bt-caption',e=>e.textContent);
  assert.match(disclosure,/\bname\b/i,'enrollment notice must disclose the member name');
  assert.match(disclosure,/\bemail\b/i,'enrollment notice must disclose the account email');
  await click(guest,'Join Bored Together');assert.ok(await guest.$eval('#auth-dialog',e=>e.open));
  const a=await player(ids[0]),b=await player(ids[1]);await open(a);await open(b);
  await click(a,'Join Bored Together');await click(b,'Join Bored Together');
  assert.equal(await a.$('[role="tablist"]'),null,'no social subnavigation');
  await challengePlayer(a,'chess','BananaWizard');
  // The picker is the directory: the member's address is how you recognise them.
  assert.equal((await call(db,ids[1],'dashboard')).matches.length,0,'nothing is sent before the first turn is saved');
  const original=await frame(a,'#board');
  assert.equal(await original.$$eval('.sq',x=>x.length),64,'the challenger starts on a full board');
  assert.equal(await a.$eval('#frame',e=>e.getBoundingClientRect().width),await a.evaluate(()=>innerWidth),'normal player fills viewport');
  assert.equal(await original.$eval('#new',e=>e.hidden),true,'a match offers no local New game');
  // A failed save leaves the original board open and offers recovery.
  let game;
  outages.add(ids[0]);await play(a,'e2','e4',false);
  game=await frame(a,'#together-error');
  assert.equal(await game.evaluate(()=>__test.state().plies),1,'the unconfirmed local move is available for retry');
  assert.equal((await db.query('select count(*)::int n from bored_together.moves')).rows[0].n,0,'failed save does not commit a move');
  assert.equal(await a.$eval('#player',e=>e.hidden),false);
  outages.delete(ids[0]);await game.click('#together-error button');
  await a.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:25000});await refresh(a);
  const first=(await call(db,ids[0],'dashboard')).matches.find(m=>m.game==='chess'&&m.status==='active');
  assert.match(await a.$eval(`[data-match-id="${first.id}"]`,e=>e.textContent),/Their turn/);
  assert.ok(!(await a.$eval(`[data-match-id="${first.id}"]`,e=>e.textContent)).includes('@'),'a game row never shows an address');
  // Now it is the other player's game, waiting for their turn.
  await refresh(b);
  assert.match(await b.$eval(`[data-match-id="${first.id}"]`,e=>e.textContent),/Your turn/);
  await a.reload();await a.waitForSelector('#bt-your-games');
  assert.equal(await a.$eval('#player',e=>e.hidden),true,'refresh returns to the list');
  await launch(b,first.id);
  game=await frame(b,'#board');assert.equal(await game.evaluate(()=>__test.state().turn),'b','other account restores saved board');
  await exit(b);await launch(b,first.id);await play(b,'e7','e5');
  await refresh(a);await launch(a,first.id);
  // A lost reply is never a second move: the turn is stored exactly once.
  lostReplies.add(ids[0]);await play(a,'g1','f3',false);
  await a.waitForFunction(()=>document.querySelector('#player').hidden || document.querySelector('#frame').contentDocument?.querySelector('#together-error'),{timeout:25000});
  assert.equal((await db.query('select count(*)::int n from bored_together.moves where match_id=$1',[first.id])).rows[0].n,3,'the lost reply never duplicates the committed move');
  if (!(await a.$eval('#player',e=>e.hidden))) {
    const retryFrame=await frame(a,'#together-error');
    await retryFrame.click('#together-error button');
    await a.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:25000});
  }
  await a.reload();await a.waitForSelector('#bt-your-games');
  await refresh(b);await launch(b,first.id);await play(b,'d7','d5');
  await refresh(a);await launch(a,first.id);
  // A finished board travels like any other turn, so the row reads the result.
  game=await frame(a,'#board');
  await game.waitForFunction(()=>document.querySelector('#setup').hidden,{timeout:20000});
  await game.evaluate(()=>{__test.place('6k1/5ppp/8/8/8/8/8/R6K','w','');__test.move('a1','a8');});
  await a.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:25000});
  await refresh(a);assert.equal(await a.$eval(`[data-match-id="${first.id}"]`,e=>e.dataset.result),'won');
  assert.ok(await a.$eval(`[data-match-id="${first.id}"]`,e=>!!e.closest('.bt-finished-section')),'completed match appears in finished section');
  // A rematch is played first as well: it opens for its creator and is sent on
  // the first saved turn.
  await click(a,'Rematch');await frame(a,'#board');await play(a,'e2','e4');
  const rematch=(await call(db,ids[0],'dashboard')).matches.find(m=>m.game==='chess'&&m.status==='active'&&m.id!==first.id);
  await refresh(b);
  assert.match(await b.$eval(`[data-match-id="${rematch.id}"]`,e=>e.textContent),/Your turn/,'the rematch reaches its opponent');
  // Pool's existing authoritative engine/Edge handler remains intact, with original controls.
  await challengePlayer(a,'8ball','BananaWizard');
  game=await frame(a,'#c');assert.equal(await game.$eval('#menu',e=>e.classList.contains('hidden')),true,'original menu bypassed for a fresh game');
  assert.ok(await game.$eval('#c',e=>e.width>300),'original pool canvas fills player');
  await shoot(a,0,.85);await a.waitForFunction(()=>document.querySelector('#player').hidden);
  const poolMatch=(await call(db,ids[0],'dashboard')).matches.find(m=>m.game==='8ball'&&m.status==='active');
  await refresh(b);await launch(b,poolMatch.id);game=await frame(b,'#c');
  assert.ok((await game.evaluate(()=>__test.balls())).some(b=>Math.abs(b.x-52.8)>1),'restored pool state');
  await exit(b);
  // Set up a legal-pot table in the isolated database to verify multi-shot turn ownership.
  const pot={balls:[{id:0,x:110,y:50},{id:1,x:110,y:20},{id:8,x:175,y:70},{id:9,x:195,y:85}],groups:['solid','stripe'],ballInHand:false,breakShot:false,shotCount:3,lastShot:null};
  await db.query("update bored_together.matches set state=$1::jsonb,turn_user=p1,version=version+1 where id=$2",[JSON.stringify(pot),poolMatch.id]);
  await refresh(a);await launch(a,poolMatch.id);await shoot(a,-Math.PI/2,.25);
  game=await frame(a,'#c');await game.waitForFunction(()=>__test.state()==='aim'&&__boredTogether.context.state.shotCount===4);
  assert.equal(await a.$eval('#player',e=>e.hidden),false,'legal pot retains original game for next shot');
  assert.equal((await call(db,ids[0],'match',{match_id:poolMatch.id})).turn_user,ids[0]);
  await a.reload();await a.waitForSelector('#bt-your-games');await launch(a,poolMatch.id);
  game=await frame(a,'#c');assert.equal(await game.evaluate(()=>__boredTogether.context.state.shotCount),4,'retained turn survives refresh');
  await shoot(a,0,.05);await a.waitForFunction(()=>document.querySelector('#player').hidden);
  // Tanks: the live game keeps the authoritative shot, and the other side
  // rebuilds the shell, the crater and the damage from it.
  await challengePlayer(a, 'tank2', 'BananaWizard');
  const tanks = (await call(db, ids[0], 'dashboard')).matches.find(m => m.game === 'tank2');
  assert.equal(tanks.mode, 'turns');
  assert.equal(tanks.rules_version, 3);
  assert.equal(tanks.turn_user, ids[0]);
  const tanksA = await frame(a, '#soloBtn');
  await tanksA.waitForFunction(() => window.tank2 && window.tank2.phase === 'aim' && window.tank2.turn === 0, { timeout: 20000 });
  assert.equal(await tanksA.evaluate(() => document.querySelector('#soloBtn').disabled), true, 'online play locks the solo buttons');
  const shotOne = await tanksA.evaluate(() => {
    const game = window.tank2;
    game.tanks[0].angle = 55; game.tanks[0].power = 80;
    game.shoot();
    // The engine's own step: replay and the live frame loop both tick at STEP,
    // and a different timestep lands shells a pixel apart.
    for (let i = 0; i < 8000 && game.phase !== 'aim' && game.phase !== 'gameover'; i++) game.tick(STEP);
    return { hp: game.tanks.map(t => t.hp), at: { x: game.tanks[0].x, y: game.tanks[0].y } };
  });
  await a.waitForFunction(() => document.querySelector('#player').hidden, { timeout: 20000 });
  const afterOne = (await call(db, ids[0], 'match', { match_id: tanks.id })).state;
  assert.equal(afterOne.shots.length, 1, 'the shot is the move');
  assert.equal(afterOne.turn, 2);
  await refresh(a); await refresh(b);
  await launch(b, tanks.id);
  const tanksB = await frame(b, '#soloBtn');
  await tanksB.waitForFunction(() => window.tank2 && window.tank2.phase === 'aim' && window.tank2.turn === 1, { timeout: 20000 });
  assert.deepEqual(await tanksB.evaluate(() => window.tank2.tanks.map(t => t.hp)), shotOne.hp, 'the opponent rebuilds the damage from the shot');
  assert.deepEqual(await tanksB.evaluate(() => ({ x: window.tank2.tanks[0].x, y: window.tank2.tanks[0].y })), shotOne.at, 'the shell leaves from the recorded launch point');
  const shotTwo = await tanksB.evaluate(() => {
    const game = window.tank2;
    game.tanks[1].angle = 125; game.tanks[1].power = 80;
    game.shoot();
    // The engine's own step: replay and the live frame loop both tick at STEP,
    // and a different timestep lands shells a pixel apart.
    for (let i = 0; i < 8000 && game.phase !== 'aim' && game.phase !== 'gameover'; i++) game.tick(STEP);
    return { hp: game.tanks.map(t => t.hp), at: { x: game.tanks[1].x, y: game.tanks[1].y } };
  });
  await b.waitForFunction(() => document.querySelector('#player').hidden, { timeout: 20000 });
  await refresh(a); await launch(a, tanks.id);
  const tanksAgain = await frame(a, '#soloBtn');
  await tanksAgain.waitForFunction(() => window.tank2 && window.tank2.turn === 0, { timeout: 20000 });
  assert.deepEqual(await tanksAgain.evaluate(() => window.tank2.tanks.map(t => t.hp)), shotTwo.hp, 'both shots replay on the first player\u2019s screen');
  assert.equal((await call(db, ids[1], 'match', { match_id: tanks.id })).state.seed, afterOne.seed, 'the same battlefield seed');
  await exit(a);
  // Ashcrown: two people, one valley, and the whole board travels with each
  // turn, so the second player resumes the first player's game.
  await challengePlayer(a, 'ashcrown', 'BananaWizard');
  const ashcrown = (await call(db, ids[0], 'dashboard')).matches.find(m => m.game === 'ashcrown');
  assert.equal(ashcrown.mode, 'turns');
  assert.equal(ashcrown.state.board ?? null, null, 'the first player opens the valley');
  const ashA = await frame(a, '#btn-end');
  await ashA.waitForFunction(() => typeof doEndTurn === 'function' && document.querySelector('#start').hidden, { timeout: 20000 });
  await ashA.evaluate(() => doEndTurn());
  await a.waitForFunction(() => document.querySelector('#player').hidden, { timeout: 30000 });
  const ashState = (await call(db, ids[0], 'match', { match_id: ashcrown.id })).state;
  assert.equal(ashState.turn, 2);
  assert.equal(ashState.board.players.length, 2);
  assert.deepEqual(ashState.board.players.map(p => p.human), [true, true], 'two people, no CPU');
  await refresh(a); await refresh(b);
  await launch(b, ashcrown.id);
  const ashB = await frame(b, '#btn-end');
  await ashB.waitForFunction(() => typeof doEndTurn === 'function' && document.querySelector('#start').hidden, { timeout: 20000 });
  await ashB.evaluate(() => doEndTurn());
  await b.waitForFunction(() => document.querySelector('#player').hidden, { timeout: 30000 });
  const ashNext = (await call(db, ids[1], 'match', { match_id: ashcrown.id })).state;
  assert.equal(ashNext.turn, 1);
  assert.equal(ashNext.board.turn, ashState.board.turn + 1, 'the second player advances the same valley');
  if (!(await a.$eval('#player', node => node.hidden))) await exit(a);
  // Chess: the position travels between two accounts, and the second seat
  // opens on the first player's board with the black pieces to move.
  const oldChessIds=new Set((await call(db,ids[0],'dashboard')).matches.map(m=>m.id));
  await challengePlayer(a,'chess','BananaWizard');
  const chess=(await call(db,ids[0],'dashboard')).matches.find(m=>m.game==='chess'&&!oldChessIds.has(m.id));
  assert.equal(chess.mode,'turns');assert.equal(chess.turn_user,ids[0]);
  const chessA=await frame(a,'#board');
  await chessA.waitForFunction(()=>document.querySelector('#setup').hidden,{timeout:20000});
  await chessA.evaluate(()=>__test.move('e2','e4'));
  await a.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:20000});
  const afterWhite=(await call(db,ids[0],'match',{match_id:chess.id})).state;
  assert.equal(afterWhite.turn,2);
  assert.equal(afterWhite.game.board[36],'P','the white pawn moved to e4');
  await refresh(b);
  await launch(b,chess.id);
  const chessB=await frame(b,'#board');
  await chessB.waitForFunction(()=>document.querySelector('#setup').hidden,{timeout:20000});
  assert.equal(await chessB.evaluate(()=>__test.state().turn),'b','black to move on the restored board');
  await chessB.evaluate(()=>__test.move('e7','e5'));
  await b.waitForFunction(()=>document.querySelector('#player').hidden,{timeout:20000});
  const afterBlack=(await call(db,ids[1],'match',{match_id:chess.id})).state;
  assert.equal(afterBlack.turn,1);
  assert.equal(afterBlack.game.board[28],'p','the black pawn moved to e5');
  assert.equal(afterBlack.game.board[36],'P','white still holds e4');
  if (!(await a.$eval('#player', node => node.hidden))) await exit(a);
  // Mixed list: attention first, no separate people/history/settings/feed.
  await call(db,ids[2],'enroll',{consent_version:'2026-10-26-v3'});
  const fromC=await call(db,ids[2],'challenge',{user_id:ids[0]});
  await refresh(a);
  assert.equal((await call(db,ids[0],'dashboard')).matches.some(m=>m.id===fromC.id),false,'an unplayed game is not listed for its opponent');
  await call(db,ids[2],'move',{match_id:fromC.id,version:fromC.version,move:{game:{board:new Array(64).fill(''),turn:'w'}},request_id:randomUUID()});
  await refresh(a);
  assert.ok(await a.$eval('#bt-your-games .bt-match-row',e=>e.classList.contains('bt-ready')),'a match needing attention is first');
  assert.ok(await a.$eval('#bt-your-games .bt-match-grid',e=>getComputedStyle(e).display==='grid'),'ongoing matches use a compact grid');
  assert.ok(await a.$eval('#bt-your-games',e=>{const priority=e.querySelector('.bt-turn-priority'),start=e.querySelector('.bt-start-panel');return priority?.nextElementSibling===start && !!priority.querySelector('.bt-ready') && [...e.querySelectorAll('.bt-match-group')].every(group=>!!(start.compareDocumentPosition(group)&Node.DOCUMENT_POSITION_FOLLOWING));}),'your turns precede the launcher, which precedes passive games');
  for(const selector of ['.bt-tabs','.bt-sidebar','.bt-board','.bt-activity','#bt-email-visibility','input[aria-label="Review move number"]'])assert.equal(await a.$(selector),null,selector+' removed');
  fs.mkdirSync(path.join(__dirname,'../_build/together'),{recursive:true});
  for(const width of [1100,375,320]){
    await a.setViewport({width,height:850});await a.evaluate(()=>scrollTo(0,0));
    await a.screenshot({path:path.join(__dirname,`../_build/together/simple-${width}.png`),fullPage:true});
    assert.ok(await a.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'list no overflow '+width);
    // Only the player whose turn it is gets a button on the row.
    const active=(await call(db,ids[0],'dashboard')).matches.find(m=>m.status==='active'&&m.turn_user===ids[0]&&m.game==='chess');
    await launch(a,active.id);game=await frame(a,'#board');
    assert.ok(await game.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'original board no overflow '+width);
    await a.screenshot({path:path.join(__dirname,`../_build/together/original-${width}.png`)});await exit(a);
    await launch(a,poolMatch.id);game=await frame(a,'#c');
    assert.ok(await game.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'original pool no overflow '+width);
    await a.screenshot({path:path.join(__dirname,`../_build/together/pool-original-${width}.png`)});await exit(a);
  }
  // Google Sites equivalent: nested frame with normal script/same-origin sandbox permissions.
  await a.setContent('<iframe title="Google Sites embed" style="width:100%;height:750px;border:0" sandbox="allow-scripts allow-same-origin allow-forms allow-popups" src="'+site.url+'#together"></iframe>');
  const embed=await (await a.$('iframe')).contentFrame();await embed.waitForSelector('#bt-your-games');
  const active=(await call(db,ids[0],'dashboard')).matches.find(m=>m.status==='active'&&m.turn_user===ids[0]&&m.game==='chess');
  await embed.$eval(`[data-match-id="${active.id}"]`,e=>e.querySelector('button').click());
  await embed.waitForFunction(()=>document.querySelector('#frame').contentDocument?.querySelector('#board'));
  assert.ok(await embed.$eval('#player',e=>!e.hidden),'full player works within embedded site');
  await embed.$eval('#menu-toggle',button=>button.click());await embed.$eval('#back',button=>button.click());await embed.waitForFunction(()=>document.querySelector('#player').hidden);
  await a.goto(site.url+'?after-embed#together');await a.waitForSelector('#bt-your-games');
  await chooseGame(a,'chess');await a.waitForSelector('#bt-people .bt-person');await refresh(a);
  assert.ok(await a.$('#bt-people'),'polling preserves the member list');
  await click(a,'Change game');
  // Player controls are collapsed until requested; deleting affects both accounts,
  // and blocking is reversible from the account's own dashboard.
  await db.query('delete from bored_together.limits');
  await call(db,ids[4],'enroll',{consent_version:'2026-10-26-v3'});
  const disposable=await call(db,ids[0],'challenge',{user_id:ids[4],game:'chess'});
  await refresh(a);
  const disposableRow='[data-match-id="'+disposable.id+'"]';
  await a.$eval(disposableRow+' summary',e=>e.click());
  await a.$eval(disposableRow+' .bt-player-options',e=>[...e.querySelectorAll('button')].find(b=>b.textContent==='Delete game').click());
  await a.waitForFunction(sel=>!document.querySelector(sel),{},disposableRow);
  assert.ok(!(await call(db,ids[0],'dashboard')).matches.some(m=>m.id===disposable.id));
  await chooseGame(a,'chess');
  await a.waitForFunction(()=>[...document.querySelectorAll('#bt-people strong')].some(e=>e.textContent==='FourthPlayer'));
  await a.$$eval('#bt-people .bt-person',rows=>rows.find(r=>r.querySelector('strong').textContent==='FourthPlayer').querySelector('summary').click());
  await a.$$eval('#bt-people .bt-person',rows=>[...rows.find(r=>r.querySelector('strong').textContent==='FourthPlayer').querySelectorAll('button')].find(b=>b.textContent==='Block player').click());
  await a.waitForFunction(()=>[...document.querySelectorAll('summary')].some(e=>e.textContent==='Blocked players (1)'));
  assert.ok((await call(db,ids[0],'dashboard')).blocks.some(p=>p.id===ids[4]));
  await a.$$eval('summary',els=>els.find(e=>e.textContent==='Blocked players (1)').click());
  await a.$$eval('button',els=>els.find(e=>e.textContent==='Unblock').click());
  await a.waitForFunction(()=>![...document.querySelectorAll('summary')].some(e=>e.textContent.startsWith('Blocked players')));
  assert.ok(!(await call(db,ids[0],'dashboard')).blocks.length);
  // Switching identities while an original game is open closes it synchronously.
  await db.query('delete from bored_together.limits');
  await launch(a,active.id);await frame(a,'#board');
  await a.evaluate(()=>document.querySelector('#account-signout').click());
  await a.waitForFunction(()=>document.querySelector('#player').hidden);
  await a.waitForFunction(()=>document.querySelector('#together-content').textContent.includes('Join Bored Together'));
  assert.ok(!(await a.$eval('#together-content',e=>e.textContent)).includes('BananaWizard'));
  assert.equal(await a.$eval('#together-home',e=>e.hidden),true);
  // Ordinary single-player still launches with its CPU/local selector.
  await a.click('#together-back');await a.evaluate(()=>openGame('connect-four'));
  game=await frame(a,'.connect');assert.equal(await game.$eval('#actions',e=>e.hidden),false);
  await game.select('select[aria-label="Opponent"]','friend');
  // The iframe can render before the hub's loading overlay releases pointer input.
  await a.waitForFunction(() => document.querySelector('#getaway-loading').hidden);
  await game.locator('button[aria-label="Drop in column 1"]').click();
  await game.waitForFunction(() => document.querySelectorAll('.disc.p1').length === 1);
  assert.equal(await game.$$eval('.disc.p1',x=>x.length),1);
  assert.deepEqual(errors,[]);assert.deepEqual(unexpected,[]);
});
