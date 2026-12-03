import { createHash } from 'node:crypto';
import { UUID } from './core.mjs';

// One event protocol; both HTTP transports share the same roster and snapshots.
export function createEventPresence({roster,verify,isAdmin=async()=>false,changed,hideAccount,reply,readBody,origins,clientSource,maxClients=1000,maxIp=800,waitMs=25000,ttlMs=90000,keepaliveMs=25000,authMs=24*60000,streamMs=24*60000,arenaCount=null}) {
  const sessions=new Map(), auth=new Map(), pending=new Map();
  let generation=0, closed=false;
  const mentions=new Map();
  let record=null,latestReport=null;
  let chatMessages=[];
  const seenReports=new Set(), huntSeen=new Map();
  const tokenKey=t=>createHash('sha256').update(t).digest('hex');
  async function profile(token){
    const key=tokenKey(token),now=Date.now(),cached=auth.get(key);
    if(cached?.until>now)return cached.value;
    if(pending.has(key))return pending.get(key);
    const gen=generation;
    const task=(async()=>{
      const value=await verify(token);
      if(gen!==generation)throw Error('Identity changed');
      const exp=Number(JSON.parse(Buffer.from(token.split('.')[1],'base64url').toString()).exp)*1000;
      if(!Number.isFinite(exp)||exp<=Date.now())throw Error('Expired token');
      if(auth.size>=2048)auth.delete(auth.keys().next().value);
      const until=Math.min(exp,Date.now()+authMs);
      const admin=await isAdmin(token).catch(()=>false);
      const verified={...value,admin:admin===true,expires:exp,until};
      auth.set(key,{value:verified,until});
      return verified;
    })();
    pending.set(key,task);
    try{return await task;}finally{pending.delete(key);}
  }
  function snapshot(s){
    const value={t:'ok',...(s.identity.observer?{a:0,g:0}:roster.counts())};
    if(arenaCount)value.arena=arenaCount();
    if(chatMessages.length)value.chatMessages=chatMessages.filter(m=>Date.now()-m.at<86400000);
    if(record&&Date.now()-record.at<20000)value.record=record;
    if(!s.identity.guest&&s.watch)value.n=roster.names();
    const mention=!s.identity.guest&&mentions.get(s.identity.id);
    if(mention&&Date.now()-mention.at<86400000){value.mention=mention.id;if(mention.detail&&Date.now()-mention.at<20000)value.mentionDetail=mention.detail;}
    if(s.identity.admin&&latestReport)value.report=latestReport;
    const cursor=tokenKey(JSON.stringify(value)).slice(0,24);
    return {...value,cursor};
  }
  function detach(s,frame){
    const c=s.connection;if(!c)return;
    s.connection=null;clearTimeout(c.timer);
    if(c.mode==='sse'){
      if(frame&&!c.res.destroyed)c.res.write('data: '+JSON.stringify(frame)+'\n\n');
      c.res.end();
    }else reply(c.res,200,frame||{t:'idle',cursor:c.cursor},c.origin);
  }
  function remove(s,frame){
    if(sessions.get(s.id)!==s)return;
    sessions.delete(s.id);detach(s,frame);
    if(roster.remove(s))changed();
  }
  function evict(id){
    generation++;
    for(const [key,entry] of auth)if(entry.value.id===id)auth.delete(key);
    for(const s of sessions.values())if(!s.identity.guest&&s.identity.id===id)remove(s,{t:'off'});
  }
  function flush(){
    let countsFrame,namedFrame,observerFrame;
    for(const s of sessions.values()){
      const c=s.connection;if(!c)continue;
      const frame=s.identity.observer?(observerFrame??=snapshot(s)):!s.identity.guest&&(s.identity.admin||mentions.has(s.identity.id))?snapshot(s):s.watch?(namedFrame??=snapshot(s)):(countsFrame??=snapshot(s));
      if(frame.cursor===c.cursor)continue;
      c.cursor=frame.cursor;
      if(c.mode==='poll')detach(s,frame);
      else if(c.res.writableLength>65536){c.res.destroy();} 
      else c.res.write('data: '+JSON.stringify(frame)+'\n\n');
    }
  }
  // Two most recent distinct authors let a client ignore its own messages without losing an unread message from somebody else. Only public author hashes and opaque markers travel on presence.
  function chatMessage(message){
    const marker={id:message.id,at:message.at,author:tokenKey(message.author).slice(0,24)};
    chatMessages=[marker,...chatMessages.filter(m=>m.author!==marker.author)].slice(0,2);
    changed();
  }
  function mark(id,message,kind){
    if(mentions.size>=1000&&!mentions.has(id))mentions.delete(mentions.keys().next().value);
    mentions.set(id,{id:message.id,at:message.at,detail:typeof message.handle==='string'?{id:message.id,at:message.at,handle:message.handle,text:message.text,kind}:null});
  }
  const reportId=(message,reporter)=>tokenKey(message+':'+reporter).slice(0,32);
  function rememberReport(id){if(seenReports.has(id))return false;if(seenReports.size>=1000)seenReports.delete(seenReports.values().next().value);seenReports.add(id);return true;}
  function report(message,reporter){const id=reportId(message,reporter);if(rememberReport(id)){latestReport=id;changed();}}
  function seedReports(rows){
    if(!Array.isArray(rows))return;
    for(const r of rows)if(UUID.test(r?.message_id||'')&&UUID.test(r?.reporter||'')){const id=reportId(r.message_id,r.reporter);rememberReport(id);if(!latestReport){latestReport=id;changed();}}
  }
  function mention(message,replyAuthor){
    if(replyAuthor&&replyAuthor!==message.author)mark(replyAuthor,message,'reply');
    const text=message.text.normalize('NFKC').toLowerCase();
    if(!text.includes('@')){if(replyAuthor&&replyAuthor!==message.author)changed();return;}
    const checked=new Set();
    for(const s of sessions.values()){
      const {id,name,guest}=s.identity;
      if(guest||id===message.author||checked.has(id))continue;
      checked.add(id);
      const needle='@'+name.normalize('NFKC').toLowerCase();
      let from=0,matched=false;
      while(true){
        const at=text.indexOf(needle,from);
        if(at<0)break;
        from=at+needle.length;
        if(!/[\p{L}\p{N}_@]/u.test(text.slice(0,at).slice(-1))&&!/[\p{L}\p{N}_]/u.test(text.slice(from,from+1))){matched=true;break;}
      }
      if(!matched)continue;
      mark(id,message,'mention');
    }
    changed();
  }
  async function handle(req,res){
    const origin=req.headers.origin;
    if(req.method==='OPTIONS'){
      res.writeHead(204,{'access-control-allow-origin':origins.has(origin)?origin:'null','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'content-type','access-control-max-age':'86400','vary':'Origin'});res.end();return;
    }
    if(closed||!origins.has(origin)){reply(res,403,{t:'err'},origin);return;}
    let m;
    try{m=JSON.parse(await readBody(req));}catch{reply(res,400,{t:'err'},origin);return;}
    if(!UUID.test(m?.sid||'')||!['sse','poll','watch','leave','hide','hunt'].includes(m.mode)){reply(res,400,{t:'err'},origin);return;}
    let identity;
    if((m.t==='guest'||m.t==='observer')&&UUID.test(m.id||''))identity={guest:true,id:m.id,observer:m.t==='observer'};
    else if(m.t==='auth'&&typeof m.jwt==='string'&&m.jwt.length<=7000&&m.jwt.split('.').length===3){
      let p;try{p=await profile(m.jwt);}catch{reply(res,401,{t:'err'},origin);return;}
      if(m.mode==='hide'){hideAccount(p.id);reply(res,200,{t:'off'},origin);return;}
      if(!p.visible){hideAccount(p.id);reply(res,200,{t:'off'},origin);return;}
      if(!p.handle){reply(res,401,{t:'err'},origin);return;}
      identity={guest:false,id:p.id,name:p.handle,admin:p.admin,expires:p.expires,until:p.until};
    }else{reply(res,400,{t:'err'},origin);return;}
    if(res.destroyed)return;
    let s=sessions.get(m.sid);
    if(s&&(s.identity.id!==identity.id||s.identity.guest!==identity.guest||s.identity.observer!==identity.observer)){reply(res,403,{t:'err'},origin);return;}
    // Opening or closing chat (or the Online panel) toggles names on the stream the tab already
    // holds, so the roster stays fresh without a reconnect that drops counts and the cursor.
    if(m.mode==='watch'){
      if(!s||!s.connection){reply(res,200,{t:'idle'},origin);return;}
      s.watch=!identity.guest&&m.watch===true;
      reply(res,200,{t:'ok'},origin);
      flush();
      return;
    }
    if(m.mode==='hunt'){
      if(!s?.connection||identity.observer||!Number.isInteger(m.clue)||m.clue<1||m.clue>13){reply(res,400,{t:'err'},origin);return;}
      const key=(identity.guest?'g:':'a:')+identity.id, now=Date.now();
      const prev=huntSeen.get(key)||{mask:0,at:0};
      const bit=1<<(m.clue-1);
      if(!(prev.mask&bit)&&now-prev.at>=1500){
        if(huntSeen.size>=2048&&!huntSeen.has(key))huntSeen.delete(huntSeen.keys().next().value);
        huntSeen.set(key,{mask:prev.mask|bit,at:now});
        const hunt={id:tokenKey(key+':'+m.clue+':'+now).slice(0,32),at:now,handle:identity.guest?'A guest':identity.name,clue:m.clue};
        for(const target of sessions.values()){
          const c=target.connection;
          if(!c||target.identity.observer)continue;
          const frame={...snapshot(target),hunt};
          c.cursor=frame.cursor;
          if(c.mode==='poll')detach(target,frame);
          else if(!c.res.destroyed&&c.res.writableLength<65536)c.res.write('data: '+JSON.stringify(frame)+'\n\n');
        }
      }
      reply(res,200,{t:'ok'},origin);return;
    }
    if(m.mode==='leave'||m.mode==='hide'){
      if(s)remove(s);
      reply(res,200,{t:'ok'},origin);return;
    }
    if(!s){
      const ip=clientSource(req);
      if(sessions.size>=maxClients||roster.counts().g+roster.counts().a>=maxClients||[...sessions.values()].filter(x=>x.ip===ip).length>=maxIp){reply(res,429,{t:'err'},origin);return;}
      s={id:m.sid,identity,ip,watch:false,at:Date.now(),connection:null};sessions.set(s.id,s);
    }
    detach(s);s.identity=identity;s.watch=m.watch===true&&!identity.guest;s.at=Date.now();
    if(!identity.observer){roster.add(s,identity);changed();}
    const frame=snapshot(s);
    const cursor=typeof m.cursor==='string'?m.cursor:'';
    if(m.mode==='poll'&&cursor!==frame.cursor){reply(res,200,frame,origin);return;}
    const c={mode:m.mode,res,origin,cursor:m.mode==='sse'?frame.cursor:cursor,timer:null,created:Date.now(),last:Date.now()};
    s.connection=c;
    res.on('close',()=>{if(s.connection===c){s.connection=null;clearTimeout(c.timer);s.at=Date.now();}});
    if(c.mode==='sse'){
      res.writeHead(200,{'content-type':'text/event-stream; charset=utf-8','cache-control':'no-cache, no-transform','x-accel-buffering':'no','access-control-allow-origin':origin,'vary':'Origin'});
      res.flushHeaders();res.write('data: '+JSON.stringify(frame)+'\n\n');
      c.timer=setTimeout(()=>detach(s,{t:'renew'}),Math.max(1,Math.min(streamMs,(identity.expires||Infinity)-Date.now()-5000,(identity.until||Infinity)-Date.now())));c.timer.unref?.();
    }else{
      c.timer=setTimeout(()=>detach(s),waitMs);c.timer.unref?.();
    }
  }
  const sweep=setInterval(()=>{
    const now=Date.now();
    for(const s of sessions.values()){
      const c=s.connection;
      if(c?.mode==='sse'){
        if(c.res.writableLength>65536){c.res.destroy();continue;}
        if(now-c.last>=keepaliveMs){c.res.write(': keepalive\n\n');c.last=now;}
        s.at=now;
      }else if(now-s.at>ttlMs||(!s.identity.guest&&s.identity.expires<=now))remove(s);
    }
    for(const [key,value] of auth)if(value.until<=now)auth.delete(key);
    for(const [key,value] of huntSeen)if(now-value.at>86400000)huntSeen.delete(key);
    for(const [id,value] of mentions){if(now-value.at>=86400000)mentions.delete(id);else if(now-value.at>=20000)delete value.detail;}
  },Math.min(5000,keepaliveMs));sweep.unref?.();
  function announce(next){if(record?.id===next.id)return;record=next;flush();}
  return {handle,flush,evict,chatMessage,mention,report,seedReports,reportMarker:()=>latestReport,announce,close(){closed=true;clearInterval(sweep);for(const s of sessions.values())remove(s);auth.clear();}};
}
