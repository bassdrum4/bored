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

vm.runInContext(slice('const LOBBERS=','function fire(k,')+slice('function stepLobber(','function step(dt)')+`

let karts=[], blasts=[];
function boom(...args){blasts.push(args)}
function disposeEffect(){}
function sameTeam(a,b){return a.team===b.team}
function projectile(type,x,y,z,vx=0,vy=0,vz=0){return {type,own:{team:0},t:LOBBERS[type].life,g:LOBBERS[type].gravity,vx,vy,vz,m:{position:{x,y,z,set(x,y,z){Object.assign(this,{x,y,z})}}}}}
function advance(s,n=300){for(let i=0;i<n;i++)if(!stepLobber(s,1/60))return false;return true}
`,context);
test('cannon range grows with hold time and exceeds grenade range',()=>{
  assert.equal(run('lobberRange("cannon",1.2)>lobberRange("cannon",0)*2'),true);
  assert.equal(run('Math.abs(lobberRange("cannon",1.2)/lobberRange("lob",1.2)-2.1)<.2'),true);
});
test('cannon explodes on first deck contact without bouncing or reaching a lower level',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('cannon',0,18,0,0,-8,0);return !advance(s)&&blasts.length===1&&Math.abs(blasts[0][8]-12.785)<.1})()`),true);
});
test('grenuke settles on its own deck, ignores teammates and lower-floor karts, and triggers on a nearby opponent',()=>{
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('lob',0,18,0,0,-8,0);if(!advance(s,45)||!s.armed||Math.abs(s.m.position.y-12.685)>.1)return false;
  karts=[{x:0,z:0,y:0,hp:100,team:1},{x:0,z:0,y:12,hp:100,team:0}];
  if(!stepLobber(s,1/60)||blasts.length)return false;
  karts.push({x:4.6,z:0,y:12,hp:100,team:1});return !stepLobber(s,1/60)&&blasts.length===1&&!blasts[0][6]})()`),true);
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


// Exercise the real firing functions with lightweight render and scene doubles.
const weaponContext=vm.createContext({
  PI:Math.PI,me:0,keys:{},shots:[],mines:[],allKarts:[{i:0,team:0}],scene:{add(){}},
  ball:()=>({}),box:()=>({}),cyl:()=>({}),glow:color=>({color}),mat:()=>({}),ground:()=>12,
  sameTeam:(a,b)=>a.team===b.team,beep:()=>{},
  mesh:(g,m,x=0,y=0,z=0,parent={})=>({parent,material:m,position:{x,y,z,set(x,y,z){Object.assign(this,{x,y,z})}},rotation:{set(){}}})
});
vm.runInContext(slice('const WEAP=',';')+';'+slice('const VOLLEY=','function boom(')+slice('function playerFire(','const clamp=')+`
function armed(w){return {i:0,team:0,w,ammo:WEAP[w][1],x:0,y:12,z:0,a:0,cool:0,fireHeld:0,bursting:false,burstCharge:0}}
function tick(k,seconds,moving=false){for(let i=0;i<Math.round(seconds*60);i++){playerFire(k,1/60);k.cool-=1/60;updateWeaponBurst(k);if(moving)k.z+=.3}}
`,weaponContext);
const wr=code=>vm.runInContext(code,weaponContext);
test('one rocket activation fires exactly three spreading rockets and exhausts the pickup',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('rocket');keys.Space=1;tick(k,2);return shots.length===3&&!k.w&&k.ammo===0&&shots[0].vx<shots[1].vx&&shots[1].vx<shots[2].vx})()`),true);
});
test('one tap starts nine bullet volleys that continue without holding Space',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('bullet');keys.Space=1;tick(k,1/60);if(shots.length!==3||!k.bursting)return false;keys.Space=0;k.a=Math.PI/2;tick(k,2);return shots.length===27&&!k.w&&!k.bursting&&shots[3].vx>60})()`),true);
});
test('holding or tapping repeatedly cannot duplicate an active bullet burst',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('bullet');keys.Space=1;tick(k,3);return shots.length===27&&!k.w&&!k.bursting})()`),true);
});
test('one tap lays three spaced mines behind a moving kart',()=>{
  assert.equal(wr(`(()=>{mines.length=0;const k=armed('mine');keys.Space=1;tick(k,1/60,true);if(mines.length!==1)return false;keys.Space=0;tick(k,1,true);return mines.length===3&&!k.w&&!k.bursting&&mines.every((n,i)=>n.y===12&&n.light.material.color===0x38d67b&&(!i||n.m.position.z>mines[i-1].m.position.z))})()`),true);
});
test('interrupted weapons cannot continue firing after removal',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('bullet');fire(k);k.w=null;k.ammo=0;k.bursting=false;keys.Space=0;tick(k,2);return shots.length===3})()`),true);
});

test('cannon holds all four rounds until Space is released, then fires all four simultaneously with increasing strength',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('cannon');keys.Space=1;tick(k,.8);if(shots.length||k.ammo!==4)return false;
  const vs=cannonVolley(k.fireHeld);keys.Space=0;tick(k,1/60);return shots.length===4&&!k.w&&!k.bursting&&shots.every((s,i)=>s.s===vs[i].s&&s.vy===vs[i].vy&&(!i||s.s>shots[i-1].s)&&s.vx===0&&s.m.position.z===shots[0].m.position.z)})()`),true);
});
test('grenuke launches exactly once on release and respects charge',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('lob');keys.Space=1;tick(k,.7);if(shots.length)return false;
  const v=lobberLaunch('lob',k.fireHeld);keys.Space=0;tick(k,1);return shots.length===1&&!k.w&&shots[0].s===v.s&&shots[0].vy===v.vy})()`),true);
});
test('charged release during cooldown is retained, and holding again cannot change a committed burst',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('cannon');k.cool=.8;keys.Space=1;tick(k,.25);const vs=cannonVolley(k.fireHeld);keys.Space=0;tick(k,.1);if(shots.length||!k.bursting)return false;
  keys.Space=1;tick(k,2);return shots.length===4&&shots.every((s,i)=>s.s===vs[i].s)&&!k.w})()`),true);
});
test('bots discharge all four cannonballs with their chosen charge',()=>{
  assert.equal(wr(`(()=>{shots.length=0;const k=armed('cannon');k.fireHeld=.6;const vs=cannonVolley(.6);fire(k);return shots.length===4&&shots.every((s,i)=>s.s===vs[i].s)})()`),true);
});

test('grenuke gets a full four-second grounded fuse after a long flight',()=>{
  run('buildCitadel()');
  assert.equal(run(`(()=>{blasts=[];karts=[];let s=projectile('lob',0,20,0,0,4,0);for(let i=0;i<240&&!s.armed;i++){if(!stepLobber(s,1/60))return false}
  if(!s.armed||Math.abs(s.t-4)>1e-8)return false;
  if(!advance(s,230)||blasts.length)return false;
  return !advance(s,20)&&blasts.length===1})()`),true);
});
test('four cannonballs land in an advancing line, with longer charge pushing the line farther away',()=>{
  const flat=vm.createContext({CITADEL:{dungeon:0},deckHeights:()=>[0],masonry:[],obstacles:[],inArena:()=>true,solidAt:()=>false,wallAt:()=>false,karts:[],boom:()=>{},disposeEffect:()=>{}});
  vm.runInContext(slice('const LOBBERS=','function fire(k,')+slice('function stepLobber(','function step(dt)'),flat);
  const distances=held=>Array.from(vm.runInContext(`cannonVolley(${held}).map(v=>{const p={x:0,y:v.y,z:2.4,set(x,y,z){Object.assign(this,{x,y,z})}},s={type:'cannon',own:{},vx:0,vz:v.s,vy:v.vy,g:v.g,t:v.t,m:{position:p}};let i=0;while(stepLobber(s,1/60)&&++i<300){};return p.z})`,flat));
  const short=distances(0),long=distances(1.2);
  for(const ds of [short,long])assert.ok(ds.every((d,i)=>!i||d-ds[i-1]>2),String(ds));
  assert.ok(long.every((d,i)=>d>short[i]*2));
});

test('snowball package launches three spreading projectiles in a single activation',()=>{
  assert.equal(wr("(()=>{shots.length=0;const k=armed('snow');fire(k);return shots.length===3&&!k.w&&k.ammo===0&&shots[0].vx<shots[1].vx&&shots[1].vx<shots[2].vx&&COMBAT.snow.freeze===3&&COMBAT.snow.damage*3===21})()"),true);
});
test('weapon packages and drop weights retain all eleven original weapons without a sentry',()=>{
  assert.equal(wr("(()=>{const pool=weaponPool('all'),count=w=>pool.filter(x=>x===w).length;return Object.keys(WEAP).length===11&&new Set(pool).size===11&&pool.every(w=>WEAP[w])&&count('star')<count('fake')&&count('gun')<count('bullet')&&weaponPool('gun').every(w=>w==='gun')&&!weaponPool('nogun').includes('gun')&&weaponPool('explosive').every(w=>['rocket','cannon','nuke','lob','mine','fake'].includes(w))})()"),true);
});
test('researched damage values distinguish direct hits from splash and minor fake-box damage',()=>{
  assert.equal(wr("COMBAT.bullet===7&&COMBAT.rocket.direct===50&&COMBAT.rocket.splash===25&&COMBAT.nuke.direct===100&&COMBAT.nuke.splash===50&&COMBAT.mine.direct===100&&COMBAT.mine.splash===40&&COMBAT.fake.direct===100&&COMBAT.fake.splash===5&&LOBBERS.cannon.splash===45&&LOBBERS.lob.splash===80"),true);
  const ctx=vm.createContext({karts:[],allKarts:[{x:100,z:100}],me:0,shake:0,rings:[],burst(){},beep(){},mesh:()=>({}),ball:()=>({}),T:{MeshBasicMaterial:class{}},ground:()=>0,blockedRay:()=>false,sameTeam:(a,b)=>a.team===b.team,hurt:(k,d)=>{if(!k.star)k.hp=Math.max(0,k.hp-d)}});
  vm.runInContext(slice('const VOLLEY=','const LOBBERS=')+slice('function boom(','function powers('),ctx);
  const result=vm.runInContext("(()=>{const own={team:0},kart=(x,extra={})=>({x,z:0,y:0,hp:100,team:1,vx:0,vz:0,sh:0,star:0,...extra});const a=kart(0),b=kart(2.25),c=kart(1,{star:1}),d=kart(1,{team:0});karts=[a,b,c,d];const w=COMBAT.rocket;boom(0,0,w.radius,w.splash,own,0,a,w.direct,1);const first=[a.hp,b.hp,c.hp,d.hp];boom(0,0,w.radius,w.splash,own,0,a,w.direct,1);return [...first,a.hp]})()",ctx);
  assert.deepEqual(Array.from(result),[50,87.5,100,100,0]);
});


// Use production physics with a tiny controlled two-level arena so the edge
// cases are reproducible independently of map art or AI steering.
function setupLedge(){
  run(`decks.length=0;masonry.length=0;obstacles.length=0;hazards.length=0;
    deckRect(-100,100,-100,100,0);deckRect(0,10,-10,10,8);
    globalThis.ledgeKart=(extra={})=>({x:-.1,z:0,y:11.6,a:PI/2,vx:23,vz:0,v:23,
      air:true,vy:-1,steer:0,yaw:0,boost:0,frozen:0,skidT:100,i:0,...extra})`);
}
test('airborne karts cannot climb into the side of a slab even during a long frame',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    const k=ledgeKart({boost:1,vx:36});
    moveKart(k,{gas:1,turn:0},.05);
    return k.x<0&&k.y<11.6&&k.air&&!stuckAt(k.x,k.z,k.y)
  })()`),true);
});
test('a real landing on top of the same slab is still possible',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    const k=ledgeKart({x:5,y:15,a:0,vx:0,v:0,vy:-30});
    for(let i=0;i<4;i++)moveKart(k,{gas:0,turn:0},.05);
    return k.y===12&&!k.air&&k.vy===0&&!stuckAt(k.x,k.z,k.y)
  })()`),true);
});
test('a kart driving off a lip falls onto the lower deck instead of teleporting',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    const k=ledgeKart({x:9.9,y:12,air:false,vy:0});
    moveKart(k,{gas:1,turn:0},.05);
    if(!(k.x>10&&k.y>11.8&&k.y<12&&k.air))return false;
    for(let i=0;i<30;i++)moveKart(k,{gas:1,turn:0},.05);
    return k.y===0&&!k.air&&!stuckAt(k.x,k.z,k.y)
  })()`),true);
});
test('upward motion hits the underside of a deck without crossing it',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    const k=ledgeKart({x:5,y:8.8,a:0,vx:0,v:0,vy:25});
    for(let i=0;i<12;i++){
      moveKart(k,{gas:0,turn:0},.05);
      if(k.y+2.1>11.101||stuckAt(k.x,k.z,k.y))return false;
    }
    return k.y<8.8&&k.vy<0
  })()`),true);
});
test('overlap recovery recognizes the interior of a slab, not just its underside',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    const k=ledgeKart({x:.1,y:11.6});
    if(!stuckAt(k.x,k.z,k.y)||!unstick(k))return false;
    return k.x<0&&k.y===11.6&&!stuckAt(k.x,k.z,k.y)
  })()`),true);
});
test('high-speed knockback cannot tunnel through a narrow wall',()=>{
  setupLedge();
  assert.equal(run(`(()=>{
    wallBox(-20,0,.2,20,0,8);
    const k=ledgeKart({x:-24,y:0,air:true,vx:150,v:150,vy:0});
    moveKart(k,{gas:0,turn:0},.05);
    return k.x<-21.4&&!stuckAt(k.x,k.z,k.y)
  })()`),true);
});
