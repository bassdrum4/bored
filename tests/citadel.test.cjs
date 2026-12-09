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
vm.runInContext(slice('const CITADEL=','// speed pads')+slice('function ground(','let settings=')+slice('function moveKart(','function collideKarts(')+'\nbuildCitadel()',context);
const run = code => vm.runInContext(code,context);
test('dungeon, courtyard and bridge coexist at the same horizontal coordinates',()=>{
  assert.deepEqual(Array.from(run('[ground(0,0,-12),ground(0,0,0),ground(0,0,12)]')),[-12,0,12]);
  assert.equal(run('blockedRay(0,-10,0,0,2,0)'),true);
  assert.equal(run('blockedRay(0,2,0,0,14,0)'),true);
  assert.equal(run('blockedRay(0,-10,-10,0,-10,10)'),false);
});
test('all authored roads and the navigation graph connect',()=>{
  assert.equal(run('routes.every(r=>r.slice(1).every((b,i)=>driveLine(r[i],b)&&driveLine(b,r[i])))'),true);
  assert.equal(run('(()=>{const seen=new Set([0]),q=[0];for(let i=0;i<q.length;i++)for(const [j] of nav[q[i]].links)if(!seen.has(j)){seen.add(j);q.push(j)}return seen.size===nav.length})()'),true);
});
test('production kart motion follows every elevation route in either direction',()=>{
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
});


test('the Citadel is the sole arena and the roster supports ten opponents',()=>{
  const roster=vm.runInNewContext(slice('const COLORS=',';')+';[COLORS.length,NAMES.length,new Set(NAMES).size]');
  assert.deepEqual(Array.from(roster),[11,11,11]);
  const options=html.match(/<select id="bots">([\s\S]*?)<\/select>/)[1];
  assert.deepEqual(Array.from(options.matchAll(/value="(\d+)"/g),m=>Number(m[1])),Array.from({length:10},(_,i)=>i+1));
  assert.doesNotMatch(html,/<select id="arena">|Next arena in/);
  assert.equal(run('ground(65,65,28)'),28);
});
