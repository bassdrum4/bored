const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function load() {
  const noop = () => {};
  const style = () => ({ setProperty: noop });
  function node() {
    return { style: style(), classList: { add: noop }, setAttribute: noop,
      appendChild: noop, replaceChildren: noop, addEventListener: noop };
  }
  const canvas = Object.assign(node(), {
    getContext: () => new Proxy({}, { get: (o,k) => o[k] ?? noop }),
    getBoundingClientRect: () => ({ width: 960, height: 640 })
  });
  const nodes = new Map([['#map', canvas]]);
  const ctx = vm.createContext({
    URL, document: { baseURI: 'https://example.test/games/content/paper-io.html',
      querySelector(s) { if (!nodes.has(s)) nodes.set(s,node()); return nodes.get(s); },
      createElement: node, createElementNS: node },
    window: { devicePixelRatio: 1 }, localStorage: { getItem: () => null, setItem: noop },
    Path2D: class { moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame: noop, addEventListener: noop
  });
  const html = fs.readFileSync(path.join(__dirname,'../src/games/content/paper-io.html'),'utf8');
  vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
  return code => vm.runInContext(code,ctx);
}

test('Ink Claim tests actual intersections rather than shared grid cells', () => {
  const run = load();
  run('reset(true); globalThis.r=racers[0]');
  run('r.inkPoints=[[10.1,10.1],[10.9,10.1],[12,10.1],[13,11],[13,12],[12,12],[11,12]]');
  assert.equal(run('crossesTrail(r,10.2,10.8,10.8,10.8)'),false);
  assert.equal(run('crossesTrail(r,10.5,10.8,10.5,9.8)'),true);
  assert.equal(run('crossesTrail(r,11,12,10.2,12)'),false);
  assert.equal(run(`owner.fill(0); r.x=48; r.y=32; r.fx=48.2; r.fy=32.8;
    r.line=[index(48,32),index(49,32)]; trail.set(index(49,32),ME);
    visit(r,49,32,49,32.8)&&running`),true);
});

test('Ink Claim retains valid captures and the legacy leaderboard scale', () => {
  const run=load();
  assert.equal(run(`reset(true); globalThis.r=racers[0]; globalThis.n=countOwner(ME);
    for(const [dx,dy,k] of [[0,-1,6],[1,0,6],[0,1,6],[-1,0,6]])
      for(let i=0;i<k;i++)travel(r,r.fx+dx,r.fy+dy);
    running&&countOwner(ME)>n&&r.line.length===0&&normalized(PAPER)===1536`),true);
});

test('Full territory unlocks a harder stage without losing the score', () => {
  const run=load();
  assert.equal(run('reset(true); owner.fill(ME); tick(); stageReady&&finished&&peakCells===1536&&stage===1'),true);
  assert.equal(run("$('#again').onclick(); stage===2&&running&&!finished&&racers.length===8&&peakCells===1536"),true);
  assert.equal(run('owner.fill(ME); tick(); stageReady&&peakCells===3072&&window.__boredSnapshot().finished'),true);
  // A death restarts the same stage, preserving the run peak.
  assert.equal(run("$('#again').onclick(); die(racers[0],'Cut'); running&&!finished&&!racers[0].active&&countOwner(ME)===0&&peakCells===3072"),true);
  assert.equal(run('for(let i=0;i<25;i++)tick(); racers[0].active&&countOwner(ME)>0&&running&&peakCells===3072'),true);
  assert.equal(run("$('#again').onclick(); stage===1&&running&&peakCells<1536"),true);
});
test('Partial territory never rounds up to a clear, and bot counts are bounded', () => {
  const run=load();
  assert.equal(run('normalized(AREA-1)===1535&&pct(AREA-1)!=="100.0%"&&normalized(AREA)===1536&&botCount(1)===6&&botCount(99)===12'),true);
});

test('Bo heading interpolates smoothly through the angle seam', () => {
  const run=load();
  assert.equal(run('Math.abs(headingAt({prevAngle:Math.PI-.1,angle:-Math.PI+.1},.5)-Math.PI)<1e-8'),true);
  assert.equal(run('reset(true); globalThis.r=racers[0]; held.add("d"); stepPlayer(r); headingAt(r,0)===r.prevAngle&&Math.abs(headingAt(r,1)-r.angle)<1e-8'),true);
});
test('New trail stays hidden until the rendered head reaches its origin', () => {
  const run=load();
  assert.equal(run('globalThis.r={px:1,py:2,fx:2,fy:2,inkPoints:[[1.75,2],[2,2]]}; !trailVisibleAt(r,.5)&&trailVisibleAt(r,.9)'),true);
});

test('the arena is a round disc, not the rectangle of its grid',()=>{
  const run=load();
  assert.equal(run('inBounds(64,64)&&inBounds(126,64)&&!inBounds(127,64)&&!inBounds(64,0)&&!inBounds(0,64)&&!inBounds(127,32)&&!inBounds(64,127)'),true);
  assert.equal(run('arena.r===63&&arena.x===64&&arena.y===64&&AREA>12000&&AREA<PAPER&&pct(AREA)==="100.0%"'),true);
});

test('a loop closed against the wall never claims the corners of the grid',()=>{
  const run=load();
  assert.equal(run(`reset(true);globalThis.r=racers[0];
    for(const [dx,dy,k] of [[1,0,4],[0,1,4],[-1,0,4],[0,-1,4]])
      for(let i=0;i<k;i++)travel(r,r.fx+dx,r.fy+dy);
    let stolen=0;for(let i=0;i<PAPER;i++)if(owner[i]&&!PLAYABLE[i])stolen++;
    stolen===0&&countOwner(ME)>21&&r.line.length===0`),true);
});

test('respawns stay fully inside the round arena',()=>{
  const run=load();
  assert.equal(run(`reset(true);globalThis.b=racers[1];let ok=true;
    for(let i=0;i<30;i++){retire(b);respawn(b);if(!b.active)continue;
      for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++)if(!inBounds(b.x+dx,b.y+dy))ok=false}
    ok`),true);
});

test('browser simulation is byte-identical to the canonical server engine',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../src/games/content/paper-io.html'),'utf8').replace(/\r\n/g,'\n');
  const source=fs.readFileSync(path.join(__dirname,'../server/papio-engine.mjs'),'utf8').replace(/\r\n/g,'\n');
  const embedded=html.split('// BEGIN SHARED PAPIO ENGINE (mirrored from server/papio-engine.mjs)\n')[1].split('// END SHARED PAPIO ENGINE')[0];
  assert.equal(embedded,source.slice(source.indexOf('export function')+7));
});

test('opponent land is traversable; only exposed trails are dangerous',()=>{
  const run=load();
  assert.equal(run(`reset(true); globalThis.r=racers[0]; owner.fill(0); trail.clear();
    owner[index(r.x,r.y)]=ME;owner[index(r.x+1,r.y)]=2;
    travel(r,r.fx+1,r.fy)&&running&&r.line.length===1&&owner[index(r.x,r.y)]===2`),true);
});
test('bots have one life per stage; humans can still respawn safely',()=>{
  const run=load();
  assert.equal(run(`reset(true);globalThis.b=racers[1];die(b,'cut');
    for(const r of racers.slice(2))retire(r);
    for(let i=0;i<100;i++){const h=racers[0];h.x=64;h.y=64;h.fx=64.5;h.fy=64.5;h.angle=0;tick()}
    racers[0].active&&!b.active&&countOwner(b.id)===0&&running`),true);
  assert.equal(run(`owner.fill(ME);tick();$('#again').onclick();racers[1].active&&racers[1]!==b`),true);
  assert.equal(run(`globalThis.h=racers[0];die(h,'cut');respawn(h);h.active&&Array.from({length:49},(_,i)=>index(h.x+i%7-3,h.y+Math.floor(i/7)-3)).every(c=>(owner[c]===0||owner[c]===h.id)&&!trail.has(c))`),true);
  assert.equal(run(`retire(h);owner.fill(2);respawn(h);!h.active&&countOwner(h.id)===0`),true);
});
test('a head-on wall collision turns into a slide without ending the run',()=>{
  const run=load();
  // A direct outward heading follows the wall instead of stalling.
  assert.equal(run(`reset(true); globalThis.r=racers[0]; r.x=126; r.y=64; r.fx=126.5; r.fy=64; r.px=126.5; r.py=64; r.angle=0; r.dir=1;
    for(let i=0;i<10;i++)stepPlayer(r); running&&r.active&&!finished&&r.fy>68&&inBounds(r.x,r.y)`),true);
});
test('renderer does not draw future network trail points ahead of the head',()=>{
  const run=load();
  assert.equal(run(`visibleTrailEnd({px:2,py:2,fx:5,fy:2,renderStart:1,inkPoints:[[2,2],[3,2],[4,2],[5,2]]},.5)`),1);
});

test('player death restores all opponents and clears the current arena',()=>{
  const run=load();
  assert.equal(run(`reset(true);owner.fill(ME);tick();$('#again').onclick();
    globalThis.old=racers[1];die(old,'cut');die(racers[0],'cut');
    for(let i=0;i<RESPAWN;i++)tick();
    stage===2&&peakCells===1536&&racers.length===8&&racers.every(r=>r.active)&&racers[1]!==old&&countOwner(ME)===21&&trail.size===0`),true);
});
test('angled steering slides along the wall without stepping outside or dying',()=>{
  const run=load();
  assert.equal(run(`reset(true);globalThis.r=racers[0];r.x=126;r.y=64;r.fx=126.5;r.fy=64.5;r.angle=Math.PI/4;
    let moved=0;for(let i=0;i<10;i++){const x=r.fx,y=r.fy;stepPlayer(r);moved+=Math.hypot(r.fx-x,r.fy-y)}
    moved>3&&r.fy>67&&r.active&&inBounds(r.x,r.y)&&r.x===Math.floor(r.fx)&&r.y===Math.floor(r.fy)`),true);
});

test('wall glide traverses the entire boundary in both directions at solo and arena speeds',async()=>{
  const {createPapioEngine}=await import('../server/papio-engine.mjs');
  const e=createPapioEngine(()=>({}),{die(){}});
  for(let y=0;y<128;y++)for(let x=0;x<128;x++){
    if(!e.inBounds(x,y)||Math.hypot(x+.5-64,y+.5-64)<61.8)continue;
    for(const side of [-1,1])for(const distance of [.96,.48,.2]){
      let p={x:x+.5,y:y+.5,angle:Math.atan2(y+.5-64,x+.5-64)+side*Math.PI/2};
      let progress=0;
      for(let i=0;i<Math.ceil(450/distance);i++){
        const q=e.wallTarget(p.x,p.y,p.angle,distance);
        assert.ok(Math.hypot(q.x-p.x,q.y-p.y)>.01,'wall stalled');
        assert.ok(e.inBounds(Math.floor(q.x),Math.floor(q.y)),'outside playable grid');
        assert.ok(Math.hypot(q.x-64,q.y-64)<=63+1e-8,'outside circular wall');
        assert.ok(Math.hypot(q.x-64,q.y-64)>60.5,'left wall without steering');
        const delta=Math.atan2(q.y-64,q.x-64)-Math.atan2(p.y-64,p.x-64);
        progress+=side*Math.atan2(Math.sin(delta),Math.cos(delta));
        p=q;
      }
      assert.ok(progress>Math.PI*2,'failed to complete a full lap: '+progress);
    }
  }
});

test('actual movement follows the entire wall without getting out of sync with the grid',()=>{
  const run=load();
  assert.equal(run(`reset(true);owner.fill(ME);globalThis.r=racers[0];r.x=126;r.y=64;r.fx=126.5;r.fy=64.5;r.angle=0;
    let progress=0,ok=true;
    for(let i=0;i<480;i++){const x=r.fx,y=r.fy;stepPlayer(r);const d=Math.atan2(r.fy-64,r.fx-64)-Math.atan2(y-64,x-64);
      progress+=Math.atan2(Math.sin(d),Math.cos(d));
      if(Math.hypot(r.fx-x,r.fy-y)<.01||!r.active||r.x!==Math.floor(r.fx)||r.y!==Math.floor(r.fy)||!inBounds(r.x,r.y))ok=false}
    ok&&Math.abs(progress)>Math.PI*2`),true);
});


test('Arena prediction corrects heading as well as position across the angle seam',()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/games/content/paper-io-arena/client.js'),'utf8');
  const fn=source.slice(source.indexOf('function predict('),source.indexOf('function scheduleInput('));
  const c=vm.createContext({racers:[{id:1,active:true}],arenaSelf:1,active:true,lastFrame:100,lastPrediction:100,arenaPrediction:{x:1,y:1,angle:Math.PI-.2},desired:0,project:()=>({x:1,y:1,angle:-Math.PI+.2}),steerPose:()=>{},wrapAngle:a=>Math.atan2(Math.sin(a),Math.cos(a))});
  vm.runInContext(fn+';predict(140)',c);
  assert.ok(Math.abs(c.wrapAngle(c.arenaPrediction.angle-(-Math.PI+.2)))<.4,'heading converges toward the authoritative angle');
});

test('Arena input retries a rejected steering command but not an acknowledged command',async()=>{
  const source=fs.readFileSync(path.join(__dirname,'../src/games/content/paper-io-arena/client.js'),'utf8');
  const fn=source.slice(source.indexOf('async function sendInput('),source.indexOf('function input()'));
  for(const acknowledged of [false,true]){
    const retries=[];const c=vm.createContext({active:true,session:'s',sending:0,sequences:true,desired:1,sent:null,lastLaunch:-Infinity,inputSeq:0,inputHistory:[{turn:1}],confirmedSeq:-1,ackSeq:-1,rtt:80,retryMs:25,endpoint:'test',performance:{now:()=>100},body:x=>x,AbortSignal,fetch:async()=>{if(acknowledged)c.ackSeq=1;return {ok:false,status:429}},scheduleInput:x=>retries.push(x)});
    await vm.runInContext(fn+';sendInput()',c);
    assert.equal(c.sent,acknowledged?1:null);
    assert.deepEqual(retries,acknowledged?[]:[25]);
  }
});
