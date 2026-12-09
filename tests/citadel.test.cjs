const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const html = fs.readFileSync(path.join(__dirname, '../src/games/content/candy-kart.html'), 'utf8');
const slice = (a,b) => {
  const start=html.indexOf(a), end=html.indexOf(b,start);
  assert.ok(start>=0 && end>start, a);
  return html.slice(start,end);
};
class Geometry {
  constructor(){this.attributes={uv:{getX:()=>0,getY:()=>0,setXY(){}}}}
  setAttribute(){} setIndex(){} computeVertexNormals(){}
}
const context = vm.createContext({
  PI: Math.PI, A:104, T:{BufferGeometry:Geometry,Float32BufferAttribute:Geometry,ConeGeometry:Geometry,RepeatWrapping:1},
  tex:()=>({}), mesh:()=>({}), mat:()=>({}), box:()=>new Geometry(), cyl:()=>new Geometry(),
  batch:()=>{}, arenaProps:{}, terrain:{}, obstacles:[], hazards:[],
  clamp:(v,a,b)=>Math.max(a,Math.min(b,v)), carrying:()=>false, skid:()=>{}, spawn:()=>{throw Error('Unexpected respawn')}, me:-1
});
vm.runInContext(slice('const CITADEL=','// speed pads')+slice('function ground(','let mapId=')+slice('function moveKart(','function collideKarts(')+'\nbuildCitadel()',context);
const run = code => vm.runInContext(code,context);
test('dungeon, courtyard and bridge coexist at the same horizontal coordinates',()=>{
  assert.deepEqual(Array.from(run('[ground(0,0,-12),ground(0,0,0),ground(0,0,12)]')),[-12,0,12]);
  assert.equal(run('blockedRay(0,-10,0,0,2,0)'),true);
  assert.equal(run('blockedRay(0,2,0,0,14,0)'),true);
  assert.equal(run('blockedRay(0,-10,-10,0,-10,10)'),false);
  assert.equal(run('masonry.filter(w=>Math.abs(Math.abs(w.x)-66.035)<.1).every(w=>w.hi<-.9)'),true);
  assert.ok(Math.abs(run('masonry.find(w=>w.x===-65&&w.z===-65).hi')-27.1)<1e-6);
});
test('all authored roads and the navigation graph connect',()=>{
  assert.equal(run('routes.every(r=>r.slice(1).every((b,i)=>driveLine(r[i],b)&&driveLine(b,r[i])))'),true);
  assert.equal(run('(()=>{const seen=new Set([0]),q=[0];for(let i=0;i<q.length;i++)for(const [j] of nav[q[i]].links)if(!seen.has(j)){seen.add(j);q.push(j)}return seen.size===nav.length})()'),true);
});
function testDriving(){
  assert.equal(run('('+function(){
    function follow(path){
      const first=path[0], k={x:first.x,z:first.z,y:first.y,a:0,vx:0,vz:0,v:0,air:false,vy:0,steer:0,yaw:0,boost:0,frozen:0,skidT:100,i:0};
      for(const dst of path.slice(1)){
        let i=0;
        for(;i<800&&Math.hypot(k.x-dst.x,k.z-dst.z)>.35;i++){
          const dx=dst.x-k.x,dz=dst.z-k.z,d=Math.hypot(dx,dz);
          k.a=Math.atan2(dx,dz);k.vx=dx/d*Math.min(10,d*30);k.vz=dz/d*Math.min(10,d*30);
          moveKart(k,{gas:.4,turn:0},1/60);
        }
        if(i===800||Math.abs(k.y-dst.y)>1.3)return false;
      }
      return true;
    }
    return routes.filter(r=>r[0].y!==r.at(-1).y).every(r=>follow(r)&&follow([...r].reverse()));
  }.toString()+')()'),true);
}
test('production kart motion follows every Citadel elevation route in either direction',testDriving);


test('both new arenas and the roster support ten opponents',()=>{
  const roster=vm.runInNewContext(slice('const COLORS=',';')+';[COLORS.length,NAMES.length,new Set(NAMES).size]');
  assert.deepEqual(Array.from(roster),[11,11,11]);
  const options=html.match(/<select id="bots">([\s\S]*?)<\/select>/)[1];
  assert.deepEqual(Array.from(options.matchAll(/value="(\d+)"/g),m=>Number(m[1])),Array.from({length:10},(_,i)=>i+1));
  assert.deepEqual(Array.from(run('ARENAS.map(a=>a.id)')),['citadel','downtown']);
  assert.equal(run('ground(65,65,28)'),28);
});

vm.runInContext(slice('const LOBBERS=','function fire(k)')+slice('function playerFire(','const clamp=')+slice('function stepLobber(','function step(dt)')+`

let karts=[], blasts=[], keys={}, fired=[];
function boom(...args){blasts.push(args)}
function disposeEffect(){}
function sameTeam(a,b){return a.team===b.team}
function fire(k){if(k.cool>0||!k.w)return;fired.push(lobberLaunch(k.w,k.fireHeld));k.cool=.4;if(!--k.ammo)k.w=null}
function projectile(type,x,y,z,vx=0,vy=0,vz=0){return {type,own:{team:0},t:LOBBERS[type].life,g:LOBBERS[type].gravity,vx,vy,vz,m:{position:{x,y,z,set(x,y,z){Object.assign(this,{x,y,z})}}}}}
function advance(s,n=300){for(let i=0;i<n;i++)if(!stepLobber(s,1/60))return false;return true}
`,context);
test('cannon range grows with hold time and exceeds grenade range',()=>{
  assert.equal(run('lobberRange("cannon",1.2)>lobberRange("cannon",0)*2'),true);
  assert.equal(run('Math.abs(lobberRange("cannon",1.2)/lobberRange("lob",1.2)-2.1)<.2'),true);
});
test('holding cannon fires four progressively longer shots; grenade releases once',()=>{
  assert.equal(run(`(()=>{fired=[];keys.Space=1;let k={w:'cannon',ammo:4,cool:0,fireHeld:0};for(let i=0;i<100;i++){playerFire(k,1/60);k.cool-=1/60}return fired.length===4&&fired.every((v,i)=>!i||v.s>fired[i-1].s)})()`),true);
  assert.equal(run(`(()=>{fired=[];keys.Space=1;let k={w:'lob',ammo:1,cool:0,fireHeld:0};for(let i=0;i<30;i++)playerFire(k,1/60);if(fired.length)return false;keys.Space=0;playerFire(k,1/60);return fired.length===1&&fired[0].s>lobberLaunch('lob',0).s})()`),true);
});
test('cannon explodes on first deck contact without bouncing or reaching a lower level',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('cannon',0,18,0,0,-8,0);return !advance(s)&&blasts.length===1&&Math.abs(blasts[0][8]-12.785)<.1})()`),true);
});
test('grenuke settles on its own deck, ignores teammates and lower-floor karts, and triggers on a nearby opponent',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('lob',0,18,0,0,-8,0);if(!advance(s,45)||!s.armed||Math.abs(s.m.position.y-12.685)>.1)return false;
  karts=[{x:0,z:0,y:0,hp:100,team:1},{x:0,z:0,y:12,hp:100,team:0}];
  if(!stepLobber(s,1/60)||blasts.length)return false;
  karts.push({x:2.8,z:0,y:12,hp:100,team:1});return !stepLobber(s,1/60)&&blasts.length===1&&!blasts[0][6]})()`),true);
});
test('grenuke under a bridge hits the underside and falls instead of arming in midair',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('lob',0,3,0,0,30,0);return advance(s,150)&&s.armed&&Math.abs(s.m.position.y-.685)<.1})()`),true);
});
test('grenuke expires even when no opponents approach',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('lob',0,16,0);return !advance(s,310)&&blasts.length===1})()`),true);
});

test('Downtown has independent levels and a connected road network',()=>{
  run('buildDowntown()');
  assert.deepEqual(Array.from(run('[ground(-63,-55,-12),ground(-63,-55,0),ground(-63,-55,12),ground(-63,-55,28)]')),[-12,0,12,28]);
  assert.equal(run('routes.every(r=>r.slice(1).every((b,i)=>driveLine(r[i],b)&&driveLine(b,r[i])))'),true);
  assert.equal(run('(()=>{const seen=new Set([0]),q=[0];for(let i=0;i<q.length;i++)for(const [j] of nav[q[i]].links)if(!seen.has(j)){seen.add(j);q.push(j)}return seen.size===nav.length})()'),true);
});

test('production kart motion follows every Downtown elevation route in either direction',testDriving);

test('the Downtown construction jump clears the alley and lands on the next roof',()=>{
  const result=run('('+function(){
    const k={x:46,z:-48,y:28,a:Math.PI/2,vx:23,vz:0,v:23,air:false,vy:0,steer:0,yaw:0,boost:0,frozen:0,skidT:100,i:0};
    let airborne=false;
    for(let i=0;i<85;i++){moveKart(k,{gas:1,turn:0},1/60);if(k.x>59&&k.x<64&&k.air&&k.y>28)airborne=true;}
    return airborne&&k.x>70&&Math.abs(k.y-28)<.1&&!k.air;
  }.toString()+')()');
  assert.equal(result,true);
});
