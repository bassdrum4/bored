const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(process.env.BORED_SLOTS_TEST_HTML||'src/games/content/bored-slots.html','utf8').split('<script>')[1].split('</script>')[0];
const logic=script.split('const $=')[0],ctx=vm.createContext({Math});
vm.runInContext(logic,ctx);
const run=expr=>vm.runInContext(expr,ctx);
const STRIPS=Array.from(run('STRIPS'),strip=>Array.from(strip));
const PAY=run('PAY'), MOODS=Array.from(run('MOODS')), WILD=run('WILD');
const rowRands=row=>row.map((value,reel)=>(STRIPS[reel].indexOf(value)+.5)/STRIPS[reel].length);
const riggedRands=()=>Array(MOODS.length+3).fill(.5);

// Independent reference: substitute every wild and keep the best concrete row.
function concreteValue(row){
  const counts=Array(MOODS.length).fill(0);for(const value of row)counts[value]++;
  const sorted=[...counts].sort((a,b)=>b-a);
  if(sorted[0]===5)return PAY.five;
  if(sorted[0]===4)return PAY.four;
  if(sorted[0]===3)return PAY.three;
  if(sorted[0]===2&&sorted[1]===2)return PAY.two;
  if(sorted[0]===2)return PAY.pair;
  return 0;
}
function referenceScore(row){
  const wilds=[];row.forEach((value,i)=>{if(value===WILD)wilds.push(i)});
  const pick=[];let best=0;
  (function assign(k){
    if(k===wilds.length){
      const concrete=row.slice();wilds.forEach((index,j)=>{concrete[index]=pick[j]});
      best=Math.max(best,concreteValue(concrete));return;
    }
    for(let face=0;face<MOODS.length;face++){pick[k]=face;assign(k+1)}
  })(0);
  return best;
}

test('every five-reel outcome scores the advertised value, with wilds substituted',()=>{
  let checked=0;
  for(let n=0;n<(MOODS.length+1)**5;n++){
    let rest=n,row=[];
    for(let i=0;i<5;i++){row.push(rest%(MOODS.length+1));rest=Math.floor(rest/(MOODS.length+1))}
    assert.equal(run('scoreReels('+JSON.stringify(row)+')'),referenceScore(row),'row '+row.join(','));
    checked++;
  }
  assert.equal(checked,(MOODS.length+1)**5);
});
test('named wild combinations pay as the player expects',()=>{
  const value=row=>run('scoreReels('+JSON.stringify(row)+')');
  assert.equal(value([0,1,2,3,4]),0);
  assert.equal(value([0,0,1,2,3]),2);
  assert.equal(value([0,0,1,1,2]),4);
  assert.equal(value([0,0,0,1,2]),8);
  assert.equal(value([0,0,0,0,1]),20);
  assert.equal(value([0,0,0,0,0]),250);
  assert.equal(value([0,0,WILD,1,2]),8,'two faces plus a wild are three');
  assert.equal(value([0,0,0,WILD,1]),20,'a wild completes four');
  assert.equal(value([0,0,0,0,WILD]),250);
  assert.equal(value([0,0,0,WILD,WILD]),250);
  assert.equal(value([WILD,WILD,WILD,WILD,WILD]),250);
  assert.equal(value([0,1,WILD,2,3]),2);
  assert.equal(value([0,1,2,WILD,WILD]),8,'two wilds turn a single into three');
  assert.equal(value([WILD,WILD,0,0,1]),20);
});
test('each reel strip has exactly one wild and two of every familiar face',()=>{
  STRIPS.forEach((strip,reel)=>{
    assert.equal(strip.length,MOODS.length*2+1,'reel '+reel);
    assert.equal(strip.filter(value=>value===WILD).length,1,'one wild on reel '+reel);
    for(let face=0;face<MOODS.length;face++)assert.equal(strip.filter(value=>value===face).length,2,'face '+face+' on reel '+reel);
  });
});
test('each physical strip stops on its requested center cell and fits the rendered strip',()=>{
  assert.equal(run('STRIPS.every((s,i)=>Array.from({length:s.length},(_,a)=>a).every(start=>s.every((v,slot)=>{const p=stopPlan(s,start,slot,2+i);return p>start&&p<=s.length*REPEATS&&landed(s,p)===v})))'),true);
});
test('heat pays ×1 to ×3 and stops at the cap',()=>{
  assert.deepEqual([0,1,2,3,4,5,9].map(h=>run('heatMultiplier('+h+')')),[1,1.5,2,2.5,3,3,3]);
  assert.equal(run('PAY.five*heatMultiplier(HEAT_CAP)'),750,'a capped jackpot stays 750 before the bonus');
});
test('the first spin of a fresh run is rigged to exactly one pair',()=>{
  let seed=1;const rand=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
  const rows=run('(function(rand){const out=[];for(let i=0;i<400;i++)out.push(planRow(true,rand));return out})')(rand);
  for(const row of rows){
    assert.equal(run('scoreReels('+JSON.stringify(row)+')'),PAY.pair);
    assert.equal(new Set(row).size,4,'one pair and three different faces');
    assert.equal(row.includes(WILD),false,'the rig never needs a wild');
  }
  assert.ok(new Set(rows.map(row=>row.join(''))).size>1,'the rig still shuffles the reels');
});
test('the last reel can still make three of a kind when it is worth waiting for',()=>{
  const open=first=>run('bigStillOpen('+JSON.stringify(first)+')');
  assert.equal(open([0,1,2,3]),false);
  assert.equal(open([0,0,1,2]),true);
  assert.equal(open([0,WILD,1,2]),true);
  assert.equal(open([WILD,WILD,1,2]),true);
});

function fakeEnv({reduced=false,storage='ok'}={}){
  const nodes=new Map(),timers=[],animations=[];let clock=0;
  function make(){
    const classes=new Set(),el={children:[],style:{},textContent:'',hidden:false,disabled:false,className:'',
      classList:{add(...xs){xs.forEach(x=>classes.add(x))},remove(...xs){xs.forEach(x=>classes.delete(x))},
        toggle(x,v){const on=v===undefined?!classes.has(x):!!v;on?classes.add(x):classes.delete(x)},
        contains:x=>classes.has(x)},
      setAttribute(k,v){el['@'+k]=v},getAttribute(k){return el['@'+k]},
      append(...xs){el.children.push(...xs)},
      addEventListener(k,f){el['on:'+k]=f},
      click(){if(el['on:click'])el['on:click']()},
      remove(){},
      animate(frames,options){
        const animation={onfinish:null,cancel(){}};
        animations.push({el:el,at:clock,options:options});
        timers.push({at:clock+(options.duration||0),f:()=>{if(animation.onfinish)animation.onfinish()}});
        return animation;
      }};
    return el;
  }
  const document={baseURI:'https://example.com/bored/games/content/bored-slots.html',body:make(),createElement:make,createElementNS:make,
    getElementById(id){if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)},
    addEventListener(k,f){document['on:'+k]=f}};
  const store={data:{},getItem(k){if(storage==='blocked')throw new Error('blocked');return Object.hasOwn(this.data,k)?this.data[k]:null},
    setItem(k,v){if(storage==='blocked')throw new Error('blocked');this.data[k]=String(v)}};
  const listeners={};
  const window={matchMedia:()=>({matches:reduced}),addEventListener:(key,fn)=>{listeners[key]=fn}};
  const math=Object.create(Math);let draw=()=>0.1;math.random=()=>draw();
  const env={nodes:nodes,timers:timers,animations:animations,window:window,document:document,store:store,
    setRandom(fn){draw=fn},
    click(id){nodes.get(id).click()},
    key(k,code){if(document['on:keydown'])document['on:keydown']({key:k,code:code||'',target:document.body,repeat:false,preventDefault(){}})},
    snapshot(){return window.__boredSnapshot()},
    changed(key){listeners.storage({key,storageArea:store})},
    advance(ms){
      const to=clock+ms;let guard=0;
      while(guard++<5000){
        let pick=-1;
        timers.forEach((timer,i)=>{if(timer.at<=to&&(pick<0||timer.at<timers[pick].at))pick=i});
        if(pick<0)break;
        const timer=timers.splice(pick,1)[0];clock=timer.at;timer.f();
      }
      clock=to;
    }};
  const context=vm.createContext({document:document,window:window,localStorage:store,Math:math,URL:URL,JSON:JSON,
    setTimeout:(f,ms)=>{timers.push({at:clock+(ms||0),f:f});return timers.length}});
  vm.runInContext(script,context);
  return env;
}
const queueEnv=(values,options)=>{
  const env=fakeEnv(options),queue=values.slice();
  env.setRandom(()=>queue.length?queue.shift():0.1);
  env.queue=queue;
  return env;
};
const bankNow=env=>{assert.equal(env.nodes.get('choice').hidden,false,'a win waits for a choice');env.click('bank')};

test('all reels start together, the last one spins longest, and the hold is only a pulse',()=>{
  const env=fakeEnv();env.setRandom(()=>.5);
  env.click('spin');
  assert.equal(env.animations.length,5,'all five reel animations are launched in the same tick');
  assert.deepEqual(env.animations.map(a=>a.at),[0,0,0,0,0],'no reel starts late');
  assert.deepEqual(env.animations.map(a=>a.options.duration),[800,1020,1240,1460,2130],'the last reel simply runs longer');
  env.advance(1700);
  assert.equal(env.nodes.get('deck').children[4].classList.contains('hold'),true,'the last reel pulses near the end');
  assert.equal(env.snapshot().points,0,'nothing pays before the last reel lands');
  env.advance(1000);
  assert.equal(env.nodes.get('deck').children[4].classList.contains('hold'),false);
  assert.equal(env.nodes.get('deck').children[4].classList.contains('stopped'),true);
  assert.equal(env.nodes.get('choice').hidden,false);
  bankNow(env);
  assert.equal(env.snapshot().points,2,'the rigged first spin pays one pair');
  assert.equal(env.nodes.get('left').textContent,'11 spins left');
});
test('reduced motion stays instant and skips the hold and the sweep',()=>{
  const env=fakeEnv({reduced:true});
  env.click('spin');
  assert.deepEqual(env.timers.map(t=>t.at),[0,0,0,0,0]);
  env.advance(0);
  assert.equal(env.animations.length,0);
  assert.equal(env.nodes.get('deck').children[4].classList.contains('hold'),false);
  assert.equal(env.snapshot().points,0);
  bankNow(env);
  assert.equal(env.snapshot().points,2);
});
test('two dry spins build heat and the next win cashes it',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,1,2,3,4]),...rowRands([0,1,2,3,4]),...rowRands([0,0,1,2,3])]);
  env.click('spin');env.advance(3000);bankNow(env);
  assert.equal(env.snapshot().points,2);
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'No match · heat ×1.5');
  assert.equal(env.nodes.get('heatFill').style.width,'25%');
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'No match · heat ×2');
  assert.equal(env.nodes.get('heatMult').textContent,'×2');
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'+4 (includes ×2 heat) · bank or gamble');
  assert.equal(env.nodes.get('heatFill').style.width,'0%','a win cashes the heat');
  bankNow(env);
  assert.equal(env.snapshot().points,6);
});
test('Gamble consumes the next spin and can chain wins until you bank or lose',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,0,1,1,2]),...rowRands([0,0,1,1,2]),...rowRands([0,0,1,2,3]),...rowRands([0,1,2,3,4])]);
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('bankValue').textContent,'+2');
  env.click('gamble');
  assert.equal(env.nodes.get('choice').hidden,true);
  assert.equal(env.nodes.get('spin').disabled,true);
  env.advance(3000);
  assert.equal(env.nodes.get('bankValue').textContent,'+8');
  assert.equal(env.nodes.get('gamble').disabled,false);
  assert.equal(env.nodes.get('message').textContent,'2 × 4 = +8 · bank or gamble');
  assert.equal(env.nodes.get('left').textContent,'10 spins left');
  env.click('gamble');env.advance(3000);
  assert.equal(env.nodes.get('bankValue').textContent,'+32');
  assert.equal(env.nodes.get('message').textContent,'8 × 4 = +32 · bank or gamble');
  assert.equal(env.nodes.get('left').textContent,'9 spins left');
  env.click('bank');assert.equal(env.snapshot().points,32);
  env.click('spin');env.advance(3000);
  env.click('gamble');env.advance(3000);
  assert.equal(env.nodes.get('choice').hidden,true);
  assert.match(env.nodes.get('message').textContent,/2 × 0 = 0 · gamble lost/);
  assert.equal(env.snapshot().points,32);
  assert.equal(env.nodes.get('spin').disabled,false);
});
test('a long gamble chain uses the shared board ceiling without rounding',()=>{
  const rows=[];for(let i=0;i<24;i++)rows.push(...rowRands([0,0,0,0,0]));
  const env=queueEnv([...riggedRands(),...rows],{reduced:true});
  const cap=JSON.parse(fs.readFileSync('src/games/score-rules.json','utf8'))['bored-slots'].max_value;
  assert.equal(cap,Number.MAX_SAFE_INTEGER,'leaderboard accepts the highest exact score');
  env.click('spin');env.advance(0);
  let expected=2n;
  for(let i=0;i<10;i++){
    env.click('gamble');env.advance(0);
    const value=i%4===0?250n:500n;
    const product=expected*value;
    expected=product>BigInt(cap)?BigInt(cap):product;
    assert.equal(env.nodes.get('bankValue').textContent,'+'+expected,'payout '+(i+1)+' is exact');
  }
  assert.equal(expected,BigInt(cap));
  env.click('bank');
  assert.equal(env.snapshot().points,cap,'the banked total equals the leaderboard ceiling');
  env.click('spin');env.advance(0);env.click('bank');
  assert.equal(env.snapshot().points,cap,'banking again cannot round or overflow the total');
  const key='bored.bored-slots.record.v1';
  env.store.data[key]=JSON.stringify({best:cap,streak:2});env.changed(key);
  assert.equal(env.nodes.get('record').textContent,'BEST '+cap+' · STREAK 2','an existing best restores exactly');
});
test('the hub captures and prints exact Slots scores at the ceiling',async()=>{
  const { HIGH_SCORE_GAMES, scoreValue, formatScore }=await import('../src/hub/scores.js');
  const game=HIGH_SCORE_GAMES.find(game=>game.id==='bored-slots');
  const cap=Number.MAX_SAFE_INTEGER;
  assert.equal(scoreValue(game.id,{slug:game.id,points:cap,finished:false}),0);
  for(const points of [cap-6,cap-3,cap]){
    assert.equal(scoreValue(game.id,{slug:game.id,points,finished:true}),points);
    assert.equal(formatScore(points,game),points+' points');
  }
});
test('Space banks and spins, B banks, G gambles immediately',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,0,1,2,3]),...rowRands([0,0,1,1,2])]);
  env.key(' ','Space');env.advance(3000);
  env.key(' ','Space');
  assert.equal(env.snapshot().points,2);
  assert.equal(env.nodes.get('spin').disabled,true);
  env.advance(3000);
  env.key('g');env.advance(3000);
  assert.equal(env.nodes.get('bankValue').textContent,'+8');
  env.key('b');assert.equal(env.snapshot().points,10);
});
test('gambling uses a bonus spin and its double payout',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,0,0,1,2]),...rowRands([0,0,1,2,3])]);
  env.click('spin');env.advance(3000);bankNow(env);
  env.click('spin');env.advance(3000);
  env.click('gamble');env.advance(3000);
  assert.equal(env.nodes.get('bankValue').textContent,'+32');
  assert.equal(env.snapshot().bonus,2);
  assert.equal(env.nodes.get('left').textContent,'10 spins left');
});
test('last spin can be banked with Space but cannot gamble or immediately reset',()=>{
  const rows=[];for(let i=0;i<11;i++)rows.push(...rowRands([0,0,1,2,3]));
  const env=queueEnv([...riggedRands(),...rows]);
  for(let i=0;i<11;i++){env.click('spin');env.advance(3000);bankNow(env)}
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('gamble').disabled,true);
  env.click('gamble');assert.equal(env.nodes.get('bankValue').textContent,'+2');
  env.key(' ','Space');assert.equal(env.snapshot().finished,true);
  assert.equal(env.snapshot().points,24);
});
test('three matching starts three free spins at double points and they cost no run spins',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,0,0,1,2]),...rowRands([0,0,1,2,3])]);
  env.click('spin');env.advance(3000);bankNow(env);
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'+8 · bonus · bank or gamble');
  assert.equal(env.snapshot().bonus,3);
  assert.equal(env.nodes.get('banner').hidden,false);
  assert.equal(env.nodes.get('free').textContent,'3 left');
  assert.equal(env.nodes.get('left').textContent,'10 spins left');
  bankNow(env);
  assert.equal(env.snapshot().points,10);
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'+4 · bank or gamble','free spins pay double');
  assert.equal(env.snapshot().bonus,2);
  assert.equal(env.nodes.get('free').textContent,'2 left');
  assert.equal(env.nodes.get('left').textContent,'10 spins left','a free spin does not use the twelve');
  bankNow(env);
  assert.equal(env.snapshot().points,14);
});
test('a five-of-a-kind keeps matching symbols, a jackpot glow and a bonus',()=>{
  const env=queueEnv([...riggedRands(),...rowRands([0,0,0,0,0])]);
  env.click('spin');env.advance(3000);bankNow(env);
  env.click('spin');env.advance(3000);
  assert.equal(env.nodes.get('message').textContent,'+250 · bonus · bank or gamble');
  assert.equal(env.nodes.get('deck').classList.contains('jackpot'),true);
  assert.equal(env.nodes.get('deck').classList.contains('row-win'),true);
  assert.equal(env.snapshot().bonus,3);
  const strip=env.nodes.get('deck').children[2].children[0];
  const middle=strip.children.find(cell=>cell.classList.contains('active'));
  const use=middle.children[middle.children.length-1].children[0];
  assert.match(use.getAttribute('href'),/#bored$/,'the jackpot still displays the landed face');
  bankNow(env);
  assert.equal(env.snapshot().points,252);
});
test('twelve banked spins finish the run with a best and a streak',()=>{
  const rows=[];
  for(let i=0;i<11;i++)rows.push(...rowRands([0,0,1,1,2]));
  const env=queueEnv([...riggedRands(),...rows]);
  for(let i=0;i<12;i++){
    env.click('spin');env.advance(3000);
    bankNow(env);
  }
  assert.equal(env.snapshot().finished,true);
  assert.equal(env.snapshot().points,46);
  assert.equal(env.snapshot().streak,1);
  assert.equal(env.nodes.get('message').textContent,'Final score: 46');
  assert.equal(env.nodes.get('record').textContent,'BEST 46 · STREAK 1');
  assert.equal(env.nodes.get('news').hidden,false);
  assert.equal(env.nodes.get('spin').textContent,'New run');
  assert.equal(env.nodes.get('marks').children.filter(m=>m.classList.contains('used')).length,12);
  assert.deepEqual(JSON.parse(env.store.data['bored.bored-slots.record.v1']),{best:46,streak:1});
  env.click('spin');env.advance(0);
  assert.equal(env.snapshot().points,0,'New run starts over');
  assert.equal(env.nodes.get('news').hidden,true);
});
test('a blocked localStorage still plays and the mute toggle keeps working',()=>{
  const env=queueEnv(riggedRands(),{storage:'blocked'});
  env.click('spin');env.advance(3000);bankNow(env);
  assert.equal(env.snapshot().points,2);
  assert.equal(env.nodes.get('record').textContent,'BEST 0 · STREAK 0');
  assert.equal(env.nodes.get('mute').textContent,'Sound on');
  env.click('mute');
  assert.equal(env.nodes.get('mute').textContent,'Sound off');
  assert.equal(env.nodes.get('mute').getAttribute('aria-pressed'),'true');
});
test('the spin limit still ends the run and the button becomes New run',()=>{
  const dry=[];for(let i=0;i<11;i++)dry.push(...rowRands([0,1,2,3,4]));
  const env=queueEnv([...riggedRands(),...dry]);
  env.click('spin');env.advance(3000);bankNow(env);
  for(let i=0;i<11;i++){env.click('spin');env.advance(3000)}
  assert.equal(env.snapshot().finished,true);
  assert.equal(env.snapshot().points,2);
  assert.equal(env.nodes.get('spin').textContent,'New run');
  assert.equal(env.nodes.get('message').textContent,'Final score: 2');
});

test('a pair highlights two reels without changing any landed symbols',()=>{
  const env=queueEnv(riggedRands(),{reduced:true});
  env.click('spin');env.advance(0);
  const reels=env.nodes.get('deck').children;
  assert.equal(reels.filter(r=>r.classList.contains('match')).length,2);
  for(const reel of reels){
    const active=reel.children[0].children.find(c=>c.classList.contains('active'));
    assert.equal(active.children.at(-1).children[0].getAttribute('href').split('#').at(-1),reel.getAttribute('aria-label'));
  }
});
test('a late account restore is displayed and switching accounts cancels an unfinished spin',()=>{
  const env=fakeEnv(),key='bored.bored-slots.record.v1',scope='bored.player.active';
  env.store.data[key]=JSON.stringify({best:80,streak:2});env.changed(key);
  assert.equal(env.nodes.get('record').textContent,'BEST 80 · STREAK 2');
  env.click('spin');
  env.store.data[scope]='user:new';delete env.store.data[key];env.changed(scope);
  env.advance(3000);
  assert.equal(env.nodes.get('record').textContent,'BEST 0 · STREAK 0');
  assert.equal(env.nodes.get('choice').hidden,true);
  assert.equal(env.store.data[key],undefined);
});

test('angry is a shared symbol and lands as a regular matching face',()=>{
  const angry=MOODS.indexOf('angry');assert.equal(angry,5);
  assert.match(fs.readFileSync('src/bo.svg','utf8'),/<symbol id="angry"/);
  assert.equal(run('scoreReels('+JSON.stringify([angry,angry,0,1,2])+')'),PAY.pair);
  const env=queueEnv([...riggedRands(),...rowRands([angry,angry,0,1,2])],{reduced:true});
  env.click('spin');env.advance(0);bankNow(env);env.click('spin');env.advance(0);
  const reel=env.nodes.get('deck').children[0];assert.equal(reel.getAttribute('aria-label'),'angry');assert.equal(reel.classList.contains('match'),true);
  const active=reel.children[0].children.find(c=>c.classList.contains('active'));assert.match(active.children[0].children[0].getAttribute('href'),/#angry$/);
});
