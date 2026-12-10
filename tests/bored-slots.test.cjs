const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync('src/games/content/bored-slots.html','utf8').split('<script>')[1].split('</script>')[0];
const logic=script.split('const $=')[0],ctx=vm.createContext({Math});vm.runInContext(logic,ctx);
test('all 625 four-reel outcomes have the advertised score',()=>{for(let a=0;a<5;a++)for(let b=0;b<5;b++)for(let c=0;c<5;c++)for(let d=0;d<5;d++){const row=[a,b,c,d],counts=[...new Set(row)].map(x=>row.filter(y=>y===x).length).sort((a,b)=>b-a);const expected=counts[0]===4?[40,50,60,80,100][a]:counts[0]===3?30:counts[0]===2?counts[1]===2?20:10:0;assert.equal(vm.runInContext('scoreReels('+JSON.stringify(row)+')',ctx),expected)}});
test('each physical strip stops on its requested center cell and fits the rendered strip',()=>{assert.equal(vm.runInContext('STRIPS.every((s,i)=>Array.from({length:5},(_,a)=>a).every(start=>s.every((v,slot)=>{const p=stopPlan(s,start,slot,3+i);return p>start&&p<=s.length*REPEATS&&landed(s,p)===v})))',ctx),true)});
test('maximum score remains 1200',()=>assert.equal(vm.runInContext('TOTAL*scoreReels([4,4,4,4])',ctx),1200));
test('a near miss is a triple with the fourth exactly one face off',()=>{
  const near=row=>Array.from(vm.runInContext('nearMiss('+JSON.stringify(row)+')',ctx));
  assert.deepEqual(near([1,1,1,2]),[0,1,2]);
  assert.deepEqual(near([0,0,0,1]),[0,1,2]);
  assert.deepEqual(near([3,4,3,3]),[0,2,3]);
  assert.deepEqual(near([1,1,1,3]),[]);
  assert.deepEqual(near([4,4,4,2]),[]);
  assert.deepEqual(near([1,1,2,3]),[]);
  assert.deepEqual(near([0,1,2,3]),[]);
});
test('the first spin of a fresh run is planned to pay exactly one pair',()=>{
  let seed=1;const rand=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
  const rows=vm.runInContext('(function(rand){const out=[];for(let i=0;i<400;i++)out.push(planRow(true,rand));return out})',ctx)(rand);
  for(const row of rows){
    assert.equal(vm.runInContext('scoreReels('+JSON.stringify(row)+')',ctx),10);
    assert.equal(new Set(row).size,3);
  }
  assert.ok(new Set(rows.map(r=>r.join(''))).size>1,'the rig should still shuffle the reels');
});
test('a win is still open after the first three reels of any planned row',()=>{
  const rows=vm.runInContext('(function(){const out=[];for(let a=0;a<5;a++)for(let b=0;b<5;b++)for(let c=0;c<5;c++)out.push([a,b,c]);return out})()',ctx);
  for(const first of rows) assert.equal(vm.runInContext('winStillOpen('+JSON.stringify(first)+')',ctx),true);
});

function fakeEnv({reduced=false,storage='ok'}={}){
  const nodes=new Map(),timers=[];let clock=0;
  function make(){
    const classes=new Set(),el={children:[],style:{},textContent:'',hidden:false,disabled:false,className:'',
      classList:{add(...xs){xs.forEach(x=>classes.add(x))},remove(...xs){xs.forEach(x=>classes.delete(x))},
        toggle(x,v){const on=v===undefined?!classes.has(x):!!v;on?classes.add(x):classes.delete(x)},
        contains:x=>classes.has(x)},
      setAttribute(k,v){el['@'+k]=v},getAttribute(k){return el['@'+k]},
      append(...xs){el.children.push(...xs)},
      addEventListener(k,f){el['on:'+k]=f},
      click(){if(el['on:click'])el['on:click']()}};
    return el;
  }
  const document={baseURI:'https://example.com/bored/games/content/bored-slots.html',body:make(),createElement:make,createElementNS:make,
    getElementById(id){if(!nodes.has(id))nodes.set(id,make());return nodes.get(id)},
    addEventListener(k,f){document['on:'+k]=f}};
  const store={data:{},getItem(k){if(storage==='blocked')throw new Error('blocked');return Object.hasOwn(this.data,k)?this.data[k]:null},
    setItem(k,v){if(storage==='blocked')throw new Error('blocked');this.data[k]=String(v)}};
  const window={matchMedia:()=>({matches:reduced})};
  const math=Object.create(Math);let draw=()=>0.1;math.random=()=>draw();
  const env={nodes:nodes,timers:timers,window:window,document:document,store:store,
    setRandom(fn){draw=fn},
    click(id){nodes.get(id).click()},
    snapshot(){return window.__boredSnapshot()},
    advance(ms){
      const to=clock+ms;let guard=0;
      while(guard++<5000){
        let pick=-1;
        timers.forEach((t,i)=>{if(t.at<=to&&(pick<0||t.at<timers[pick].at))pick=i});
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
  return env;
};

test('reels stop left to right, the last one holds, and a spin takes about two and a half seconds',()=>{
  const env=fakeEnv();env.setRandom(()=>0.1);
  env.click('spin');
  assert.deepEqual(env.timers.map(t=>t.at).sort((a,b)=>a-b),[700,900,1160,1420,1420]);
  env.advance(1420);
  assert.equal(env.snapshot().points,0,'nothing pays until the last reel lands');
  assert.equal(env.nodes.get('spin').disabled,true);
  const last=env.nodes.get('deck').children[3];
  assert.equal(last.classList.contains('hold'),true,'the last window pulses during the hold');
  env.advance(960);
  assert.equal(env.snapshot().points,10);
  assert.equal(last.classList.contains('hold'),false);
  assert.equal(last.classList.contains('stopped'),true);
  assert.equal(env.nodes.get('spin').disabled,false);
  assert.equal(env.nodes.get('left').textContent,'11 spins left');
});
test('reduced motion keeps the instant path and skips the hold',()=>{
  const env=fakeEnv({reduced:true});
  env.click('spin');
  assert.deepEqual(env.timers.map(t=>t.at),[0,0,0,0]);
  env.advance(0);
  assert.equal(env.snapshot().points,10);
  assert.equal(env.nodes.get('deck').children[3].classList.contains('hold'),false);
});
test('a fresh profile wins the first spin, then the score is a normal run',()=>{
  const env=queueEnv([.41,.01,.45,.02,.55,.75, .01,.21,.41,.61]);
  env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().points,10,'the first spin always pays a pair');
  assert.equal(env.nodes.get('message').textContent,'+10 points');
  env.click('spin');env.advance(4000);
  assert.equal(env.nodes.get('message').textContent,'No match');
  assert.equal(env.snapshot().points,10);
});
test('three matching starts three free spins at double points and they cost no run spins',()=>{
  const env=queueEnv([.41,.01,.45,.02,.55,.75]);
  env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().points,10);
  assert.equal(env.snapshot().bonus,0);
  const queue=[];
  env.setRandom(()=>queue.length?queue.shift():0.1);
  queue.push(.41,.41,.41,.01);env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().points,40,'the triggering spin pays a normal 30');
  assert.equal(env.snapshot().bonus,3);
  assert.equal(env.nodes.get('banner').hidden,false);
  assert.equal(env.nodes.get('free').textContent,'3 left');
  assert.equal(env.nodes.get('left').textContent,'10 spins left');
  for(const [left,total] of [['2 left',60],['1 left',80]]){
    queue.push(.61,.61,.21,.41);env.click('spin');env.advance(4000);
    assert.equal(env.nodes.get('free').textContent,left);
    assert.equal(env.nodes.get('left').textContent,'10 spins left','free spins do not use the twelve');
    assert.equal(env.snapshot().points,total);
  }
  queue.push(.61,.61,.21,.41);env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().bonus,0);
  assert.equal(env.nodes.get('banner').hidden,true);
  assert.equal(env.snapshot().points,100);
  assert.equal(env.nodes.get('left').textContent,'10 spins left');
  queue.push(.61,.61,.21,.41);env.click('spin');env.advance(4000);
  assert.equal(env.nodes.get('left').textContent,'9 spins left');
  assert.equal(env.snapshot().points,110);
});
test('a near miss says so and pays only its usual triple',()=>{
  const env=queueEnv([.41,.01,.45,.02,.55,.75]);
  env.click('spin');env.advance(4000);
  const queue=[.21,.21,.21,.41];
  env.setRandom(()=>queue.length?queue.shift():0.1);
  env.click('spin');env.advance(4000);
  assert.equal(env.nodes.get('message').textContent,'So close · +30 points');
  assert.equal(env.snapshot().points,40);
  assert.equal(env.nodes.get('deck').children[0].classList.contains('match'),true);
  assert.equal(env.nodes.get('deck').children[1].classList.contains('match'),true);
  assert.equal(env.nodes.get('deck').children[2].classList.contains('match'),true);
});
test('twelve spins finish a run with a best, a streak of two and a new best line',()=>{
  const env=fakeEnv();const queue=[];
  env.setRandom(()=>queue.length?queue.shift():0.1);
  const run=()=>{for(let i=0;i<12;i++){queue.push(.21,.21,.61,.81);env.click('spin');env.advance(4000)}};
  queue.push(.41,.01,.45,.02,.55,.75);
  env.click('spin');env.advance(4000);
  for(let i=0;i<11;i++){queue.push(.21,.21,.61,.81);env.click('spin');env.advance(4000)}
  assert.equal(env.snapshot().finished,true);
  assert.equal(env.snapshot().points,120);
  assert.equal(env.snapshot().streak,1);
  assert.deepEqual(JSON.parse(env.store.data['bored-slots-v1']),{best:120,streak:1,muted:false});
  assert.equal(env.nodes.get('record').textContent,'BEST 120 · STREAK 1');
  assert.equal(env.nodes.get('news').hidden,false);
  env.click('spin');env.advance(0);
  assert.equal(env.snapshot().points,0,'New run starts over');
  assert.equal(env.nodes.get('news').hidden,true);
  queue.push(.41,.01,.45,.02,.55,.75);
  env.click('spin');env.advance(4000);
  for(let i=0;i<11;i++){queue.push(.21,.21,.61,.81);env.click('spin');env.advance(4000)}
  assert.equal(env.snapshot().streak,2);
  assert.equal(JSON.parse(env.store.data['bored-slots-v1']).streak,2);
  assert.equal(env.nodes.get('news').hidden,true,'a tie is not a new best');
  env.click('spin');env.advance(0);
  for(let i=0;i<12;i++){queue.push(.01,.21,.41,.61);env.click('spin');env.advance(4000)}
  assert.equal(env.snapshot().finished,true);
  assert.equal(env.snapshot().streak,0,'a run under 30 breaks the streak');
  assert.equal(env.nodes.get('record').textContent,'BEST 120 · STREAK 0');
});
test('a blocked localStorage still plays and the mute toggle keeps working',()=>{
  const env=fakeEnv({storage:'blocked'});const queue=[.41,.01,.45,.02,.55,.75,.01,.21,.41,.61];
  env.setRandom(()=>queue.length?queue.shift():.1);
  env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().points,10);
  assert.equal(env.nodes.get('record').textContent,'BEST 0 · STREAK 0');
  assert.equal(env.nodes.get('mute').textContent,'Sound on');
  env.click('mute');
  assert.equal(env.nodes.get('mute').textContent,'Sound off');
  assert.equal(env.nodes.get('mute').getAttribute('aria-pressed'),'true');
  env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().points,10);
});
test('the spin limit still ends the run and the button becomes New run',()=>{
  const env=fakeEnv();const queue=[];
  env.setRandom(()=>queue.length?queue.shift():0.1);
  queue.push(.41,.01,.45,.02,.55,.75);
  env.click('spin');env.advance(4000);
  for(let i=0;i<10;i++){queue.push(.21,.21,.61,.81);env.click('spin');env.advance(4000)}
  assert.equal(env.snapshot().finished,false);
  queue.push(.01,.21,.41,.61);env.click('spin');env.advance(4000);
  assert.equal(env.snapshot().finished,true);
  assert.equal(env.nodes.get('spin').textContent,'New run');
  assert.equal(env.nodes.get('message').textContent,'Final score: 110');
  assert.equal(env.nodes.get('marks').children.filter(m=>m.classList.contains('used')).length,12);
});
