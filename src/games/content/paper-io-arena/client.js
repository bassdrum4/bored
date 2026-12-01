/* Public Arena network adapter. The actual game renderer is paper-io.html. */
(()=>{
'use strict';
const leave=document.createElement('button');
leave.id='leave-arena';leave.textContent='Leave arena';leave.type='button';leave.style.cssText='position:absolute;right:12px;bottom:12px;z-index:4;background:#504e45;color:white;border:0;border-radius:20px;padding:8px 13px;font:700 12px system-ui;cursor:pointer';
document.body.append(leave);
const cover=$('#over'),retry=$('#again');
$('#faces').hidden=true;$('#public-arena').hidden=true;$('#stage').textContent='Public arena';
let endpoint='',session='',active=false,closed=false,ctl=null,epoch=0,netMs=100,lastFrame=0,desired=0,sent=null,sending=false,retryMs=200,timer=0,raf=0,notice='',noticeUntil=0,lastHud=0;
const roster=new Map();
function overlay(title,detail,canRetry=false){$('#over-title').textContent=title;$('#over-detail').textContent=detail;retry.textContent='Try again';retry.hidden=!canRetry;cover.hidden=false}
function auth(){try{return parent.parent.__boredArenaToken?.()||null}catch{return null}}
const body=value=>({method:'POST',headers:{'content-type':'text/plain;charset=UTF-8'},body:JSON.stringify(value),cache:'no-store'});
function hud(){
  if(performance.now()-lastHud<200)return;lastHud=performance.now();
  const counts=new Uint16Array(17);for(const id of owner)counts[id]++;
  const me=racers.find(r=>r.id===arenaSelf&&r.active),humans=[...roster.values()].filter(r=>!r.bot).length;
  $('#stage').textContent='Public arena · '+humans+' '+(humans===1?'player':'players');
  $('#area').textContent=pct(counts[arenaSelf]||0);
  $('#best').textContent=noticeUntil>performance.now()?notice:me?me.kills+' cuts':'Respawning…';
  const ordered=racers.filter(r=>r.active).sort((a,b)=>counts[b.id]-counts[a.id]||a.id-b.id);
  const signature=JSON.stringify(ordered.map(r=>[r.id,r.name,counts[r.id]]));
  if(signature===hudHTML)return;hudHTML=signature;
  const list=$('#standings');list.replaceChildren();
  for(const r of ordered){const row=document.createElement('div'),dot=document.createElement('i'),name=document.createElement('span'),value=document.createElement('b');
    dot.style.background=INK[r.id];name.textContent=r.id===arenaSelf?'You':r.name;value.textContent=pct(counts[r.id]);row.append(dot,name,value);list.append(row)}
}
function receiveRoster(data){
  const old=new Map(racers.map(r=>[r.id,r]));roster.clear();
  for(const p of JSON.parse(data))if(Number.isInteger(p.id)&&p.id>0&&p.id<17){roster.set(p.id,p)}
  racers=[...roster.values()].map(p=>{
    const before=old.get(p.id);
    if(before&&before.name===p.name&&before.bot===p.bot&&before.mood===p.mood)return before;
    return {id:p.id,name:String(p.name||'Player'),bot:!!p.bot,mood:MOODS.includes(p.mood)?p.mood:'bored',active:false,fx:W/2,fy:H/2,px:W/2,py:H/2,angle:0,prevAngle:0,line:[],inkPoints:[],kills:0};
  });rebuildAvatars();hudHTML='';
}
function receiveFrame(data){
  const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0)),v=new DataView(bytes.buffer);
  if(bytes.length<8)throw Error('Invalid arena frame');
  const full=!!bytes[0],count=bytes[5],n=v.getUint16(6,true),headers=8+count*10,cellEnd=headers+n*(full?1:3);
  if(count>16||n>PAPER||(full&&n!==PAPER)||cellEnd>bytes.length)throw Error('Invalid arena frame');
  const updates=[],seen=new Set();let k=8;
  for(let j=0;j<count;j++){
    const id=bytes[k++],pos=bytes[k]|bytes[k+1]<<8|bytes[k+2]<<16,x=(pos&2047)/16,y=(pos>>11)/16,angle=bytes[k+3]/255*2*Math.PI-Math.PI,kills=bytes[k+4];k+=5;
    const start=v.getUint16(k,true),length=v.getUint16(k+2,true);k+=4;
    const r=racers.find(r=>r.id===id);if(!r||seen.has(id))throw Error('Arena roster out of sync');seen.add(id);
    const snap=!r.active||Math.hypot(x-r.fx,y-r.fy)>4;
    r.px=snap?x:r.fx;r.py=snap?y:r.fy;r.prevAngle=snap?angle:r.angle;
    r.fx=x;r.fy=y;r.angle=angle;r.kills=kills;r.active=true;updates.push({r,start,length});
  }
  const changedIds=new Set();
  for(let j=0;j<n;j++){const packed=full?bytes[k]:bytes[k]|bytes[k+1]<<8|bytes[k+2]<<16,i=full?j:packed&8191,value=full?packed:packed>>13;k+=full?1:3;
    if(i>=PAPER)throw Error('Invalid territory');
    const next=value&31,prior=owner[i];if(next!==prior){if(prior)changedIds.add(prior);if(next)changedIds.add(next);owner[i]=next;}
  }
  for(const {r,start,length} of updates){
    if(start>r.inkPoints.length||k+length*3>bytes.length)throw Error('Arena trail out of sync');
    r.renderStart=start;
    // A replaced trail is a new lifecycle, not a continuation of an old path.
    if(start===0&&r.inkPoints.length&&length){const p=bytes[k]|bytes[k+1]<<8|bytes[k+2]<<16;const x=(p&2047)/16,y=(p>>11)/16;if(Math.hypot(x-r.px,y-r.py)>3){r.px=r.fx;r.py=r.fy;r.prevAngle=r.angle}}
    r.inkPoints.length=start;
    for(let j=0;j<length;j++){const p=bytes[k]|bytes[k+1]<<8|bytes[k+2]<<16;k+=3;r.inkPoints.push([(p&2047)/16,(p>>11)/16])}
    r.line=r.inkPoints.length?[1]:[];
  }
  if(k!==bytes.length)throw Error('Invalid trail payload');
  const self=racers.find(r=>r.id===arenaSelf);
  const wasActive=!!self?.active;
  for(const r of racers)if(!seen.has(r.id)){r.active=false;r.line=[];r.inkPoints=[]}
  if(wasActive&&self&&!self.active){notice='Your land was taken — respawning…';noticeUntil=performance.now()+4000;lastHud=0}
  if(changedIds.size)rebuildLand(changedIds);
  lastFrame=performance.now();const first=!active;active=true;cover.hidden=true;hud();
  if(first)void sendInput();
}
function event(kind,data){
  if(kind==='hello'){const x=JSON.parse(data);if(x.version!==2)throw Error('Arena server is updating. Please retry.');session=x.session;arenaSelf=x.id;netMs=x.step;sent=null}
  else if(kind==='roster')receiveRoster(data);
  else if(kind==='frame')receiveFrame(data);
  else if(kind==='winner'){notice=JSON.parse(data)+' conquered the arena!';noticeUntil=performance.now()+5000}
}
async function sendInput(heartbeat=false){
  if(!active||!session||sending||(!heartbeat&&desired===sent))return;
  const token=session,value=desired;sending=true;
  try{const response=await fetch(endpoint+'/arena/input',{...body({session:token,turn:value}),signal:AbortSignal.timeout(5000)});
    if(response.ok&&token===session){sent=value;retryMs=200}
    else if(response.status===404&&token===session)ctl?.abort();
    // 429 means "not more than 45ms apart": the turn was fine to send, so try
    // again right away. Doubling the delay here is what made steering stick.
    else if(response.status===429&&token===session)retryMs=20;
    else retryMs=Math.min(2000,retryMs*2);
  }catch{retryMs=Math.min(2000,retryMs*2)}
  finally{sending=false;if(active&&token===session&&desired!==sent)setTimeout(()=>sendInput(),retryMs)}
}
function input(){desired=steering();void sendInput()}
async function connect(){
  const mine=++epoch;ctl?.abort();ctl=new AbortController();const current=ctl;
  session='';active=false;arenaSelf=0;owner=new Int8Array(PAPER);racers=[];roster.clear();rebuildLand();rebuildAvatars();hudHTML='';sent=null;retryMs=200;
  overlay('Joining arena…','Connecting to Bored’s game server.');
  const timeout=setTimeout(()=>current.abort(),80000);
  try{
    const response=await fetch(endpoint+'/arena/join',{...body({v:2,jwt:auth(),mood:chosen}),signal:current.signal});
    if(!response.ok){const err=await response.json().catch(()=>({}));throw Error(err.error||'Arena unavailable')}
    const reader=response.body.getReader(),decoder=new TextDecoder();let pending='';
    while(mine===epoch&&!closed){
      const {value,done}=await reader.read();if(done)break;
      if(mine!==epoch||closed)return;pending+=decoder.decode(value,{stream:true});let at;
      while((at=pending.indexOf('\n\n'))>=0){const block=pending.slice(0,at);pending=pending.slice(at+2);
        const lines=block.split('\n'),kind=lines.find(x=>x.startsWith('event: '))?.slice(7),data=lines.find(x=>x.startsWith('data: '))?.slice(6);
        if(kind&&data)event(kind,data);
      }
      if(active)clearTimeout(timeout);
      if(pending.length>262144)throw Error('Oversized arena frame');
    }
    throw Error('Connection ended');
  }catch(error){if(mine!==epoch||closed)return;active=false;current.abort();overlay('Arena disconnected',error.message||'Try reconnecting.',true)}
  finally{clearTimeout(timeout)}
}
function exit(){
  closed=true;epoch++;clearInterval(timer);cancelAnimationFrame(raf);
  if(session)navigator.sendBeacon?.(endpoint+'/arena/input',JSON.stringify({session,turn:0,leave:true}));
  ctl?.abort();
  try{if(parent!==window&&typeof parent.__papioLeaveArena==='function'){parent.__papioLeaveArena();return}}catch{}
  location.href=new URL('games/content/paper-io.html',BO_URL).href;
}
leave.onclick=exit;retry.onclick=connect;
addEventListener('pagehide',()=>{closed=true;ctl?.abort();clearInterval(timer);cancelAnimationFrame(raf)});
addEventListener('keydown',e=>{const k=key(e);if(e.shiftKey||e.ctrlKey||e.metaKey||!['ArrowLeft','ArrowRight','a','d'].includes(k))return;e.preventDefault();held.add(k);input()});
addEventListener('keyup',e=>{held.delete(key(e));input()});addEventListener('blur',()=>{held.clear();touches.clear();input()});
canvas.addEventListener('pointerdown',e=>{canvas.setPointerCapture?.(e.pointerId);touches.set(e.pointerId,e.clientX<canvas.getBoundingClientRect().width/2?-1:1);input()});
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>{touches.delete(e.pointerId);input()});
if(window.matchMedia?.('(pointer: coarse)').matches)$('#note').textContent='Hold left or right side to steer';
function render(now){if(closed)return;raf=requestAnimationFrame(render);draw(Math.max(0,Math.min(1,(now-lastFrame)/netMs)))}
raf=requestAnimationFrame(render);
timer=setInterval(()=>{void sendInput(true);if(active&&performance.now()-lastFrame>12000)ctl?.abort()},8000);
import(new URL('hub/presence-endpoint.js',BO_URL).href).then(m=>{endpoint=m.PRESENCE_ORIGIN;return connect()}).catch(()=>overlay('Arena unavailable','Could not load connection settings.'));
})();
