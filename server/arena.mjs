import { randomBytes } from 'node:crypto';
export const W=128,H=128,SIZE=W*H,STEP=36,MAX=16,TARGET=12,NET_MS=50;
import {createPapioEngine} from './papio-engine.mjs';
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function createWorld(){
  const owner=new Int8Array(SIZE),trail=new Map(),actors=new Map();
  let sequence=0,racers=[],botDeaths=0;
  const engine=createPapioEngine(()=>({owner,trail,racers,stage:1,chosen:'bored',running:true}),{die:kill});
  function erase(a){engine.clearLine(a);for(let i=0;i<SIZE;i++)if(owner[i]===a.id)owner[i]=0}
  function spawn(a){engine.respawn(a);if(!a.active)a.respawn=sequence+30;return a.active}
  function add(id,bot,name,mood='bored'){
    if(!actors.size&&!bot)botDeaths=0;
    const a={...engine.racer(id,0,0,0,bot),id,bot,name,mood,active:false,eliminated:false,kills:0,input:0,respawn:0};
    actors.set(id,a);racers.push(a);spawn(a);return a;
  }
  function remove(id){const a=actors.get(id);if(a){erase(a);actors.delete(id);racers=racers.filter(r=>r!==a)}}
  function bots(){
    // Preserve the round's eliminated slots even when players join or leave.
    const humans=racers.filter(a=>!a.bot).length,desired=Math.max(0,TARGET-humans-botDeaths);
    for(const a of racers)if(a.bot&&a.eliminated)remove(a.id);
    let list=racers.filter(a=>a.bot);
    while(list.length>desired)remove(list.pop().id);
    while(list.length<desired){let id=1;while(actors.has(id))id++;list.push(add(id,true,'Bo '+id,['bored','asleep','pleased','shrug','surprised'][id%5]))}
  }
  function kill(a,reason,killer){
    if(!a?.active)return;
    if(killer&&killer!==a)killer.kills=Math.min(255,killer.kills+1);
    erase(a);a.active=false;
    if(a.bot){a.eliminated=true;botDeaths++}else a.respawn=sequence+40;
  }
  function step(){
    sequence++;
    // Same tick order as solo: humans move first, then the original bot AI.
    for(const a of racers)if(a.active&&!a.bot)engine.stepPlayer(a,a.input,STEP);
    if(sequence%2===0)for(const a of racers)if(a.active&&a.bot)engine.stepBot(a);
    const counts=new Uint16Array(MAX+1);for(const id of owner)counts[id]++;
    const winner=racers.find(a=>a.active&&counts[a.id]===engine.area);
    if(winner){owner.fill(0);trail.clear();botDeaths=0;for(const a of racers){a.active=false;a.eliminated=false;engine.clearLine(a)}for(const a of racers)spawn(a);bots();return winner.name}
    for(const a of racers){if(a.active&&!counts[a.id])kill(a,'Your land was taken');if(!a.active&&!a.eliminated&&sequence>=a.respawn)spawn(a)}
    return null;
  }
  function packet(previous=null,previousPaths=null){
    const live=racers.filter(a=>a.active),cells=[],paths=new Map(),segments=[];
    const packed=new Uint16Array(SIZE);
    for(let i=0;i<SIZE;i++){packed[i]=owner[i];if(!previous||previous[i]!==packed[i])cells.push(i)}
    if(previous&&cells.length>SIZE/3){previous=null;cells.length=0;for(let i=0;i<SIZE;i++)cells.push(i)}
    let pointBytes=0;
    for(const a of live){const points=a.inkPoints,old=previous&&previousPaths?.get(a.id),start=old?.ref===points&&old.length<=points.length?old.length:0;
      const n=points.length-start;segments.push({a,start,n});paths.set(a.id,{ref:points,length:points.length});pointBytes+=n*3;}
    const buf=Buffer.allocUnsafe(8+live.length*10+(previous?cells.length*3:SIZE)+pointBytes);
    buf[0]=previous?0:1;buf.writeUInt32LE(sequence,1);buf[5]=live.length;buf.writeUInt16LE(cells.length,6);let k=8;
    for(const {a,start,n} of segments){buf[k++]=a.id;const pos=Math.round(a.fx*16)|(Math.round(a.fy*16)<<11);buf.writeUIntLE(pos,k,3);k+=3;buf[k++]=Math.round((wrap(a.angle)+Math.PI)/(2*Math.PI)*255);buf[k++]=a.kills;buf.writeUInt16LE(start,k);buf.writeUInt16LE(n,k+2);k+=4}
    for(const i of cells){if(previous){buf.writeUIntLE(i|(packed[i]<<14),k,3);k+=3}else{buf[k++]=packed[i]}}
    for(const {a,start,n} of segments)for(let j=start;j<start+n;j++){const [x,y]=a.inkPoints[j];buf.writeUIntLE(Math.max(0,Math.min(2047,Math.round(x*16)))|(Math.max(0,Math.min(2047,Math.round(y*16)))<<11),k,3);k+=3}
    return {data:buf.toString('base64'),packed,paths};
  }
  return {owner,trail,actors,add,remove,bots,step,packet,kill,engine,get sequence(){return sequence}};
}
export function createArena({origins,readBody,reply,verify,onCount=()=>{}}){
  const world=createWorld(),sessions=new Map();let timer=null,frameTimer=null,previous=null,previousPaths=null,joining=0,lastFull=0;
  const moods=new Set(['bored','asleep','pleased','shrug','surprised']);
  const roster=()=>JSON.stringify([...world.actors.values()].map(({id,name,mood,bot})=>({id,name,mood,bot})));
  function send(s,kind,data){if(s.res.destroyed||s.res.writableEnded||s.res.writableLength>32768){s.res.destroy();return false}try{return s.res.write('event: '+kind+'\ndata: '+data+'\n\n')||true}catch{s.res.destroy();return false}}
  function broadcast(kind,data){for(const s of sessions.values())send(s,kind,data)}
  function drop(token){const s=sessions.get(token);if(!s)return;sessions.delete(token);world.remove(s.id);onCount();
    if(!sessions.size){clearInterval(timer);clearInterval(frameTimer);timer=frameTimer=null;previous=previousPaths=null;for(const id of [...world.actors.keys()])world.remove(id);return}
    world.bots();broadcast('roster',roster());
  }
  function tick(){const now=Date.now();for(const [token,s] of sessions){if(now-s.last>35000){s.res.end();drop(token)}else if(now-s.inputAt>12000){const a=world.actors.get(s.id);if(a)a.input=0}}
    if(!sessions.size)return;const winner=world.step();for(const s of sessions.values()){s.appliedSeq=s.seq;s.appliedTurn=world.actors.get(s.id)?.input??0;}if(winner){broadcast('roster',roster());broadcast('winner',JSON.stringify(winner));}
  }
  function publish(){if(!sessions.size)return;const now=Date.now(),full=now-lastFull>=5000;const frame=world.packet(full?null:previous,full?null:previousPaths);if(full)lastFull=now;previous=frame.packed;previousPaths=frame.paths;for(const s of sessions.values()){if(s.appliedSeq!==s.acked||s.appliedTurn!==s.ackedTurn){s.acked=s.appliedSeq;s.ackedTurn=s.appliedTurn;send(s,'ack',JSON.stringify({seq:s.appliedSeq,turn:s.appliedTurn}));}send(s,'frame',frame.data);}
  }
  async function handle(req,res){
    const origin=req.headers.origin;if(!origins.has(origin)){reply(res,403,{error:'Forbidden'},origin);return}
    if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type','access-control-max-age':'86400','vary':'Origin'});res.end();return}
    let m;try{m=JSON.parse(await readBody(req))}catch{reply(res,400,{error:'Bad request'},origin);return}
    if(req.url==='/arena/input'){
      const s=sessions.get(m?.session);if(!s){reply(res,404,{error:'Session ended'},origin);return}
      const now=Date.now();if(m.leave===true){s.res.end();drop(m.session);reply(res,200,{ok:true},origin);return}
      const sequenced=Number.isSafeInteger(m.seq)&&m.seq>=0;
      if(sequenced&&m.seq<=s.seq){reply(res,200,{ok:true,seq:s.seq},origin);return}
      if(![-1,0,1].includes(m.turn)){reply(res,400,{error:'Invalid turn'},origin);return}
      if(now-s.inputAt<20){reply(res,429,{error:'Too fast'},origin);return}
      s.last=s.inputAt=now;if(sequenced)s.seq=m.seq;const a=world.actors.get(s.id);if(a)a.input=m.turn;
      reply(res,200,{ok:true,seq:s.seq},origin);return;
    }
    if(req.url!=='/arena/join'){reply(res,404,{error:'Not found'},origin);return}
    if(m?.v!==3){reply(res,409,{error:'Reload Bored to update the arena'},origin);return}
    if(sessions.size+joining>=MAX){reply(res,503,{error:'Arena full'},origin);return}
    joining++;let profile=null;
    try{if(typeof m?.jwt==='string'&&m.jwt.length<3800){try{profile=await verify(m.jwt)}catch{}}}finally{joining--}
    if(res.destroyed||req.socket.destroyed)return;
    if(sessions.size>=MAX){reply(res,503,{error:'Arena full'},origin);return}
    if(profile?.id&&[...sessions.values()].some(s=>s.account===profile.id)){reply(res,409,{error:'Already in arena'},origin);return}
    let id=1;while(world.actors.has(id)&&id<=MAX)id++;
    if(id>MAX){const bot=[...world.actors.values()].find(a=>a.bot);if(!bot){reply(res,503,{error:'Arena full'},origin);return}id=bot.id;world.remove(id)}
    const token=randomBytes(24).toString('base64url');
    world.add(id,false,profile?.handle||'Guest '+id,moods.has(m?.mood)?m.mood:'bored');world.bots();
    const s={id,res,last:Date.now(),inputAt:0,seq:-1,acked:-1,appliedSeq:-1,appliedTurn:0,ackedTurn:0,account:profile?.id||null};sessions.set(token,s);onCount();
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache, no-transform','access-control-allow-origin':origin,'vary':'Origin','x-accel-buffering':'no'});
    res.on('close',()=>drop(token));send(s,'hello',JSON.stringify({session:token,id,step:NET_MS,tick:STEP,sequences:true,fullFrames:true,version:3}));
    broadcast('roster',roster());send(s,'frame',world.packet().data);
    // Existing clients receive changes relative to their last broadcast; a new
    // client has a full map and can also apply that delta idempotently.
    if(!timer){const initial=world.packet();lastFull=Date.now();previous=initial.packed;previousPaths=initial.paths;timer=setInterval(tick,STEP);timer.unref?.();frameTimer=setInterval(publish,NET_MS);frameTimer.unref?.()}
    else{const frame=world.packet(previous,previousPaths);previous=frame.packed;previousPaths=frame.paths;broadcast('frame',frame.data)}
  }
  function close(){clearInterval(timer);clearInterval(frameTimer);timer=frameTimer=null;for(const s of sessions.values())s.res.end();sessions.clear()}
  return {handle,close,world,count:()=>sessions.size};
}
