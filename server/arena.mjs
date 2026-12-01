import { randomBytes } from 'node:crypto';
export const W=96,H=64,SIZE=W*H,STEP=72,MAX=16,TARGET=12,NET_MS=100;
const dx=[0,1,0,-1],dy=[-1,0,1,0],idx=(x,y)=>y*W+x;
const inside=(x,y)=>x>=0&&y>=0&&x<W&&y<H;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
export function createWorld(random=Math.random){
  const owner=new Uint8Array(SIZE),trail=new Uint8Array(SIZE),actors=new Map();
  let sequence=0;
  function erase(a){for(let i=0;i<SIZE;i++){if(owner[i]===a.id)owner[i]=0;if(trail[i]===a.id)trail[i]=0}a.line=[];a.points=[];}
  function spawn(a){
    const free=(x,y)=>{for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)if(owner[idx(x+i,y+j)]||trail[idx(x+i,y+j)])return false;
      return ![...actors.values()].some(b=>b!==a&&b.live&&Math.hypot(b.x-x,b.y-y)<7);};
    let pos=null;
    for(let n=0;n<120&&!pos;n++){const x=4+Math.floor(random()*(W-8)),y=4+Math.floor(random()*(H-8));if(free(x,y))pos=[x,y]}
    if(!pos)outer:for(let y=4;y<H-4;y++)for(let x=4;x<W-4;x++)if(free(x,y)){pos=[x,y];break outer}
    if(!pos){a.live=false;a.respawn=sequence+15;return false}
    const [x,y]=pos;a.x=x+.5;a.y=y+.5;a.dir=Math.floor(random()*4);a.angle=Math.atan2(dy[a.dir],dx[a.dir]);a.live=true;a.line=[];a.points=[];
    for(let j=-2;j<=2;j++)for(let i=-2;i<=2;i++)if(i*i+j*j<=5)owner[idx(x+i,y+j)]=a.id;
    return true;
  }
  function add(id,bot,name,mood='bored'){
    const a={id,bot,name,mood,live:false,line:[],points:[],kills:0,input:0,respawn:0};actors.set(id,a);spawn(a);return a;
  }
  function remove(id){const a=actors.get(id);if(a){erase(a);actors.delete(id)}}
  function bots(){
    const humans=[...actors.values()].filter(a=>!a.bot).length,desired=Math.max(0,TARGET-humans);
    let list=[...actors.values()].filter(a=>a.bot);
    while(list.length>desired)remove(list.pop().id);
    while(list.length<desired){let id=1;while(actors.has(id))id++;const a=add(id,true,'Bo '+id,['bored','asleep','pleased','shrug','surprised'][id%5]);list.push(a)}
  }
  function kill(a,killer){if(!a?.live)return;if(killer&&killer!==a)killer.kills=Math.min(255,killer.kills+1);erase(a);a.live=false;a.respawn=sequence+(a.bot?7:20);}
  function claim(a){
    const blocked=new Uint8Array(SIZE),outside=new Uint8Array(SIZE),q=new Uint16Array(SIZE);let end=0;
    for(let i=0;i<SIZE;i++)if(owner[i]===a.id||trail[i]===a.id)blocked[i]=1;
    const push=i=>{if(!blocked[i]&&!outside[i]){outside[i]=1;q[end++]=i}};
    for(let x=0;x<W;x++){push(x);push(idx(x,H-1))}for(let y=0;y<H;y++){push(idx(0,y));push(idx(W-1,y))}
    for(let n=0;n<end;n++){const i=q[n],x=i%W,y=Math.floor(i/W);if(x>0)push(i-1);if(x<W-1)push(i+1);if(y>0)push(i-W);if(y<H-1)push(i+W)}
    for(let i=0;i<SIZE;i++)if(!outside[i])owner[i]=a.id;
    for(const i of a.line)if(trail[i]===a.id)trail[i]=0;a.line=[];a.points=[];
  }
  function visit(a,x,y){
    if(!inside(x,y)){kill(a);return false}const c=idx(x,y),t=trail[c];
    if(t===a.id&&a.bot){kill(a);return false}
    if(t&&t!==a.id)kill(actors.get(t),a);
    if(owner[c]===a.id){if(a.line.length)claim(a)}
    else if(t!==a.id){trail[c]=a.id;a.line.push(c)}
    return true;
  }
  function crosses(a,x,y,nx,ny){
    if(a.bot||a.points.length<3)return false;
    const p=a.points,orient=(ax,ay,bx,by,cx,cy)=>(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
    let distance=0;
    for(let i=p.length-1;i>0;i--){
      let [cx,cy]=p[i-1],[dx,dy]=p[i],len=Math.hypot(dx-cx,dy-cy);
      if(distance+len<=2.25){distance+=len;continue}
      if(distance<2.25&&len>0){const k=(2.25-distance)/len;dx+=(cx-dx)*k;dy+=(cy-dy)*k}
      if(Math.max(x,nx)>=Math.min(cx,dx)&&Math.max(cx,dx)>=Math.min(x,nx)&&Math.max(y,ny)>=Math.min(cy,dy)&&Math.max(cy,dy)>=Math.min(y,ny)&&orient(x,y,nx,ny,cx,cy)*orient(x,y,nx,ny,dx,dy)<=0&&orient(cx,cy,dx,dy,x,y)*orient(cx,cy,dx,dy,nx,ny)<=0)return true;
      distance+=len;
    }return false;
  }
  function move(a,nx,ny){
    let x=Math.floor(a.x),y=Math.floor(a.y),ex=Math.floor(nx),ey=Math.floor(ny);
    const vx=nx-a.x,vy=ny-a.y,sx=Math.sign(vx),sy=Math.sign(vy);
    if(a.line.length&&crosses(a,a.x,a.y,nx,ny)){kill(a);return}
    while(x!==ex||y!==ey){
      const tx=x===ex?Infinity:((sx>0?x+1:x)-a.x)/vx,ty=y===ey?Infinity:((sy>0?y+1:y)-a.y)/vy;
      if(tx<=ty)x+=sx;else y+=sy;if(!visit(a,x,y))return;
    }if(a.line.length&&!a.bot){if(!a.points.length)a.points.push([a.x,a.y]);a.points.push([nx,ny])}a.x=nx;a.y=ny;
  }
  function bot(a){
    const x=Math.floor(a.x),y=Math.floor(a.y),options=[0,1,2,3].filter(d=>d!==(a.dir+2)%4&&inside(x+dx[d],y+dy[d])&&trail[idx(x+dx[d],y+dy[d])]!==a.id);
    if(!options.length){kill(a);return}
    let home=null,dist=Infinity;
    if(a.line.length>13)for(let i=0;i<SIZE;i++)if(owner[i]===a.id){const n=Math.abs(x-i%W)+Math.abs(y-Math.floor(i/W));if(n<dist){dist=n;home=i}}
    let best=-Infinity,choice=options[0];
    for(const d of options){const nx=x+dx[d],ny=y+dy[d],c=idx(nx,ny);let score=random()*2+(d===a.dir?2:0)+(owner[c]!==a.id?1:0)+(trail[c]?5:0);
      if(home!==null)score-=4*(Math.abs(nx-home%W)+Math.abs(ny-Math.floor(home/W)));
      if(score>best){best=score;choice=d}}
    a.dir=choice;a.angle=Math.atan2(dy[choice],dx[choice]);move(a,a.x+dx[choice],a.y+dy[choice]);
  }
  function step(){
    sequence++;
    for(const a of actors.values())if(a.live){if(a.bot)bot(a);else{a.angle=wrap(a.angle+a.input*STEP*.0038);move(a,a.x+Math.cos(a.angle)*.96,a.y+Math.sin(a.angle)*.96)}}
    const counts=new Uint16Array(MAX+1);for(const id of owner)counts[id]++;
    let winner=null;
    for(const a of actors.values()){if(a.live&&!counts[a.id])kill(a);if(counts[a.id]===SIZE)winner=a;if(!a.live&&sequence>=a.respawn)spawn(a)}
    if(winner){owner.fill(0);trail.fill(0);for(const a of actors.values()){a.live=false;a.line=[]}for(const a of actors.values())spawn(a)}
    return winner?.name||null;
  }
  function packet(previous=null){
    const live=[...actors.values()].filter(a=>a.live),cells=[];
    const packed=new Uint16Array(SIZE);
    for(let i=0;i<SIZE;i++){packed[i]=owner[i]|trail[i]<<5;if(!previous||previous[i]!==packed[i])cells.push(i)}
    if(previous&&cells.length>SIZE*2/3){previous=null;cells.length=0;for(let i=0;i<SIZE;i++)cells.push(i)}
    const buf=Buffer.allocUnsafe(8+live.length*6+(previous?cells.length*3:SIZE*2));
    buf[0]=previous?0:1;buf.writeUInt32LE(sequence,1);buf[5]=live.length;buf.writeUInt16LE(cells.length,6);let k=8;
    for(const a of live){buf[k++]=a.id;const pos=Math.round(a.x*16)|(Math.round(a.y*16)<<11);buf.writeUIntLE(pos,k,3);k+=3;buf[k++]=Math.round((wrap(a.angle)+Math.PI)/(2*Math.PI)*255);buf[k++]=a.kills}
    for(const i of cells){if(previous){buf.writeUIntLE(i|(packed[i]<<13),k,3);k+=3}else{buf.writeUInt16LE(packed[i],k);k+=2}}
    return {data:buf.toString('base64'),packed};
  }
  return {owner,trail,actors,add,remove,bots,step,packet,kill,get sequence(){return sequence}};
}
export function createArena({origins,readBody,reply,verify}){
  const world=createWorld(),sessions=new Map();let timer=null,frameTimer=null,previous=null,joining=0;
  const moods=new Set(['bored','asleep','pleased','shrug','surprised']);
  const roster=()=>JSON.stringify([...world.actors.values()].map(({id,name,mood,bot})=>({id,name,mood,bot})));
  function send(s,kind,data){if(s.res.destroyed||s.res.writableEnded||s.res.writableLength>32768){s.res.destroy();return false}try{return s.res.write('event: '+kind+'\ndata: '+data+'\n\n')||true}catch{s.res.destroy();return false}}
  function broadcast(kind,data){for(const s of sessions.values())send(s,kind,data)}
  function drop(token){const s=sessions.get(token);if(!s)return;sessions.delete(token);world.remove(s.id);
    if(!sessions.size){clearInterval(timer);clearInterval(frameTimer);timer=frameTimer=null;previous=null;for(const id of [...world.actors.keys()])world.remove(id);return}
    world.bots();broadcast('roster',roster());
  }
  function tick(){const now=Date.now();for(const [token,s] of sessions){if(now-s.last>35000){s.res.end();drop(token)}else if(now-s.inputAt>12000){const a=world.actors.get(s.id);if(a)a.input=0}}
    if(!sessions.size)return;const winner=world.step();if(winner)broadcast('winner',JSON.stringify(winner));
  }
  function publish(){if(!sessions.size)return;const frame=world.packet(previous);previous=frame.packed;broadcast('frame',frame.data);
  }
  async function handle(req,res){
    const origin=req.headers.origin;if(!origins.has(origin)){reply(res,403,{error:'Forbidden'},origin);return}
    if(req.method==='OPTIONS'){res.writeHead(204,{'access-control-allow-origin':origin,'access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type','access-control-max-age':'86400','vary':'Origin'});res.end();return}
    let m;try{m=JSON.parse(await readBody(req))}catch{reply(res,400,{error:'Bad request'},origin);return}
    if(req.url==='/arena/input'){
      const s=sessions.get(m?.session);if(!s){reply(res,404,{error:'Session ended'},origin);return}
      const now=Date.now();if(now-s.inputAt<45){reply(res,429,{error:'Too fast'},origin);return}
      s.last=s.inputAt=now;const a=world.actors.get(s.id);if(a&&[-1,0,1].includes(m.turn))a.input=m.turn;
      if(m.leave===true){s.res.end();drop(m.session)}reply(res,200,{ok:true},origin);return;
    }
    if(req.url!=='/arena/join'){reply(res,404,{error:'Not found'},origin);return}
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
    const s={id,res,last:Date.now(),inputAt:0,account:profile?.id||null};sessions.set(token,s);
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache, no-transform','access-control-allow-origin':origin,'vary':'Origin','x-accel-buffering':'no'});
    res.on('close',()=>drop(token));send(s,'hello',JSON.stringify({session:token,id,step:NET_MS}));
    broadcast('roster',roster());send(s,'frame',world.packet().data);
    // Existing clients receive changes relative to their last broadcast; a new
    // client has a full map and can also apply that delta idempotently.
    if(!timer){previous=world.packet().packed;timer=setInterval(tick,STEP);timer.unref?.();frameTimer=setInterval(publish,NET_MS);frameTimer.unref?.()}
    else{const frame=world.packet(previous);previous=frame.packed;broadcast('frame',frame.data)}
  }
  function close(){clearInterval(timer);clearInterval(frameTimer);timer=frameTimer=null;for(const s of sessions.values())s.res.end();sessions.clear()}
  return {handle,close,world};
}
