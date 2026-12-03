import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {createRoster} from './core.mjs';
import {createEventPresence} from './event-presence.mjs';
const origin='https://bassdrum4.github.io';
async function fixture(t,admin=false,arenaCount=null){
  const roster=createRoster(), id=randomUUID(), otherId=randomUUID();
  const jwt='x.'+Buffer.from(JSON.stringify({exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.x';
  const otherJwt=jwt.replace(/^x\./,'y.');
  let checks=0,visible=true,events;
  const reply=(res,code,value)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(value));};
  events=createEventPresence({roster,verify:async token=>{assert.ok(token===jwt||token===otherJwt);checks++;return {id:token===jwt?id:otherId,visible,handle:token===jwt?'Penguin':'Other'};},isAdmin:async token=>admin&&token===jwt,changed:()=>queueMicrotask(()=>events.flush()),hideAccount:who=>{visible=false;events.evict(who);},reply,readBody:async req=>{let s='';for await(const c of req)s+=c;return s;},origins:new Set([origin]),clientSource:()=> 'test',waitMs:100,ttlMs:2000,keepaliveMs:50,streamMs:5000,arenaCount});
  const server=http.createServer((req,res)=>void events.handle(req,res));
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  t.after(()=>{events.close();server.closeAllConnections();server.close();});
  const post=(body,signal)=>fetch(url,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body),signal});
  const guest={t:'guest',id:randomUUID(),sid:randomUUID()},account={t:'auth',jwt,sid:randomUUID()};
  return {post,guest,account,other:{t:'auth',jwt:otherJwt,sid:randomUUID()},roster,events,id,checks:()=>checks};
}
test('SSE sends counts and roster changes; guest receives no names',async t=>{
  const f=await fixture(t),ac=new AbortController();
  t.after(()=>ac.abort());
  const stream=await f.post({...f.guest,mode:'sse',watch:true},ac.signal);
  assert.match(stream.headers.get('content-type'),/text\/event-stream/);
  const reader=stream.body.getReader(), decoder=new TextDecoder();
  let buffer='';
  async function frame(){
    while(true){
      const i=buffer.indexOf('\n\n');
      if(i>=0){const part=buffer.slice(0,i);buffer=buffer.slice(i+2);if(part.startsWith('data: '))return JSON.parse(part.slice(6));continue;}
      const {value,done}=await reader.read();assert.equal(done,false);buffer+=decoder.decode(value,{stream:true});
    }
  }
  assert.deepEqual(Object.keys(await frame()).sort(),['a','cursor','g','t']);
  const p=await (await f.post({...f.account,mode:'poll',watch:true})).json();
  assert.deepEqual(p.n,['Penguin']);assert.equal(p.g,1);
  assert.equal((await frame()).a,1);
  await f.post({...f.account,mode:'leave'});
  assert.equal((await frame()).a,0);
});
test('a watch toggle adds and drops names on the held stream without a reconnect',async t=>{
  const f=await fixture(t),ac=new AbortController();t.after(()=>ac.abort());
  const stream=await f.post({...f.account,mode:'sse'},ac.signal);
  const reader=stream.body.getReader(),decoder=new TextDecoder();let buffer='';
  async function frame(){
    while(true){
      const i=buffer.indexOf('\n\n');
      if(i>=0){const part=buffer.slice(0,i);buffer=buffer.slice(i+2);if(part.startsWith('data: '))return JSON.parse(part.slice(6));continue;}
      const {done,value}=await reader.read();assert.equal(done,false);buffer+=decoder.decode(value,{stream:true});
    }
  }
  assert.equal((await frame()).n,undefined);
  const watched=await f.post({...f.account,mode:'watch',watch:true});
  assert.equal(watched.status,200);
  const on=await frame();
  assert.deepEqual(on.n,['Penguin']);assert.equal(on.a,1);
  const off=await f.post({...f.account,mode:'watch',watch:false});
  assert.equal(off.status,200);
  assert.equal((await frame()).n,undefined);
  assert.equal((await f.post({...f.guest,mode:'watch',watch:true})).status,200);
});

 test('long poll returns on change, otherwise idle; account auth cached and names on demand',async t=>{
  const f=await fixture(t);
  const first=await (await f.post({...f.account,mode:'poll'})).json();
  assert.equal(first.n,undefined);
  const idle=await (await f.post({...f.account,mode:'poll',cursor:first.cursor})).json();
  assert.equal(idle.t,'idle');assert.equal(f.checks(),1);
  const pending=f.post({...f.account,mode:'poll',cursor:first.cursor});
  await new Promise(r=>setTimeout(r,10));
  await f.post({...f.guest,mode:'poll'});
  const update=await (await pending).json();
  assert.equal(update.g,1);assert.equal(update.t,'ok');
  const names=await (await f.post({...f.account,mode:'poll',watch:true,cursor:update.cursor})).json();
  assert.deepEqual(names.n,['Penguin']);assert.equal(f.checks(),1);
  const second={...f.account,sid:randomUUID()};
  await f.post({...second,mode:'poll'});
  assert.equal(f.roster.counts().a,1);
  await f.post({...f.account,mode:'hide'});
  assert.equal(f.roster.counts().a,0);
  const off=await (await f.post({...second,mode:'poll'})).json();
  assert.equal(off.t,'off');
});

test('mentions use existing presence frames and never reach guests or self',async t=>{
  const f=await fixture(t);
  await f.post({...f.account,mode:'poll'});
  const g=await (await f.post({...f.guest,mode:'poll'})).json();
  const base=await (await f.post({...f.account,mode:'poll'})).json();
  const cursor=base.cursor;
  for(const text of ['@Penguins','email@Penguin','@@Penguin'])f.events.mention({text,author:randomUUID(),id:randomUUID(),at:Date.now()});
  f.events.mention({text:'@Penguin',author:f.id,id:randomUUID(),at:Date.now()});
  assert.equal((await (await f.post({...f.account,mode:'poll',cursor})).json()).t,'idle');
  const pending=f.post({...f.account,mode:'poll',cursor});
  const id=randomUUID();
  const at=Date.now();
  f.events.mention({text:'Hi @pEnGuIn!',handle:'Sender',author:randomUUID(),id,at});
  const frame=await (await pending).json();
  assert.equal(frame.mention,id);
  assert.deepEqual(frame.mentionDetail,{id,at,handle:'Sender',text:'Hi @pEnGuIn!',kind:'mention'});
  const guest=await (await f.post({...f.guest,mode:'poll',cursor:g.cursor})).json();
  assert.equal(guest.mention,undefined);
  assert.equal(guest.mentionDetail,undefined);
  assert.equal((await (await f.post({...f.account,mode:'poll',cursor:frame.cursor})).json()).t,'idle');
});

test('record notifications reach visible and anonymous offline players without counting observers',async t=>{
  const f=await fixture(t);
  const observer={t:'observer',id:randomUUID(),sid:randomUUID()};
  const o=await (await f.post({...observer,mode:'poll',watch:true})).json();
  const g=await (await f.post({...f.guest,mode:'poll'})).json();
  assert.deepEqual(f.roster.counts(),{a:0,g:1});
  assert.equal(o.a,0);assert.equal(o.g,0);assert.equal(o.n,undefined);
  const pending=f.post({...observer,mode:'poll',cursor:o.cursor});
  const record={id:randomUUID(),game:'snake',handle:'Penguin',value:23,at:Date.now()};
  f.events.announce(record);
  assert.deepEqual((await (await pending).json()).record,record);
  assert.deepEqual((await (await f.post({...f.guest,mode:'poll',cursor:g.cursor})).json()).record,record);
  const latest=await (await f.post({...observer,mode:'poll'})).json();
  f.events.announce(record);
  assert.equal((await (await f.post({...observer,mode:'poll',cursor:latest.cursor})).json()).t,'idle');
});

test('replies notify their recipient without a mention; report alerts are admin-only',async t=>{
  const f=await fixture(t,true);
  const a=await (await f.post({...f.account,mode:'poll'})).json();
  const g=await (await f.post({...f.guest,mode:'poll'})).json();
  const u=await (await f.post({...f.other,mode:'poll',watch:true})).json();
  const id=randomUUID();
  f.events.mention({text:'Thanks!',handle:'Sender',author:randomUUID(),id,at:Date.now()},f.id);
  const reply=await (await f.post({...f.account,mode:'poll',cursor:a.cursor})).json();
  assert.equal(reply.mention,id);
  assert.equal(reply.mentionDetail.kind,'reply');
  f.events.mention({text:'Self reply',author:f.id,id:randomUUID(),at:Date.now()},f.id);
  const reportMessage=randomUUID(),reporter=randomUUID();
  f.events.report(reportMessage,reporter);
  const alert=await (await f.post({...f.account,mode:'poll',cursor:reply.cursor})).json();
  assert.equal(alert.report,f.events.reportMarker());
  assert.equal(alert.mention,id);
  f.events.report(reportMessage,reporter);
  assert.equal(f.events.reportMarker(),alert.report);
  const guest=await (await f.post({...f.guest,mode:'poll'})).json();
  const other=await (await f.post({...f.other,mode:'poll',watch:true})).json();
  for(const frame of [guest,other]){assert.equal(frame.report,undefined);assert.equal(frame.mention,undefined);assert.equal(frame.mentionDetail,undefined);}
});

test('a restart can restore the latest stored report marker without overriding a new one',async t=>{
  const f=await fixture(t,true),latest={message_id:randomUUID(),reporter:randomUUID()},older={message_id:randomUUID(),reporter:randomUUID()};
  f.events.seedReports([latest,older]);
  const first=f.events.reportMarker();
  assert.ok(first);
  f.events.report(latest.message_id,latest.reporter);
  f.events.report(older.message_id,older.reporter);
  assert.equal(f.events.reportMarker(),first);
  f.events.report(randomUUID(),randomUUID());
  const newer=f.events.reportMarker();
  f.events.seedReports([latest,older]);
  assert.notEqual(newer,first);
  assert.equal(f.events.reportMarker(),newer);
});

test('hunt discoveries go to currently connected players once and never replay',async t=>{
  const f=await fixture(t);
  const guest=await (await f.post({...f.guest,mode:'poll'})).json();
  const account=await (await f.post({...f.account,mode:'poll'})).json();
  const g=await (await f.post({...f.guest,mode:'poll'})).json();
  const stream=await f.post({...f.account,mode:'sse'});
  const reader=stream.body.getReader();
  t.after(()=>reader.cancel().catch(()=>{}));
  await reader.read();
  const pending=f.post({...f.guest,mode:'poll',cursor:g.cursor});
  await new Promise(r=>setTimeout(r,15));
  const res=await f.post({...f.account,mode:'hunt',clue:6});
  assert.equal(res.status,200);
  const frame=await (await pending).json();
  assert.equal(frame.hunt.clue,6);assert.equal(frame.hunt.handle,'Penguin');
  const duplicate=await f.post({...f.account,mode:'hunt',clue:6});
  assert.equal(duplicate.status,200);
  assert.equal((await (await f.post({...f.guest,mode:'poll'})).json()).hunt,undefined);
  const invalid=await f.post({...f.account,mode:'hunt',clue:14});assert.equal(invalid.status,400);
  const offline=await f.post({...f.other,mode:'hunt',clue:1});assert.equal(offline.status,400);
});


test('arena count is included in the existing presence updates, even for observers',async t=>{
  let count=0;
  const f=await fixture(t,false,()=>count);
  const guest=await (await f.post({...f.guest,mode:'poll'})).json();
  assert.equal(guest.arena,0);
  const observer={t:'observer',id:randomUUID(),sid:randomUUID()};
  const o=await (await f.post({...observer,mode:'poll'})).json();
  assert.equal(o.arena,0);
  const pending=f.post({...observer,mode:'poll',cursor:o.cursor});
  await new Promise(r=>setTimeout(r,15));count=2;f.events.flush();
  const update=await (await pending).json();
  assert.equal(update.arena,2);assert.equal(update.a,0);assert.equal(update.g,0);
  count=1;f.events.flush();
  assert.equal((await (await f.post({...f.guest,mode:'poll',cursor:guest.cursor})).json()).arena,1);
});

test('regular chat markers reach guests, accounts and observers over presence without exposing text',async t=>{
  const f=await fixture(t);
  const observer={t:'observer',id:randomUUID(),sid:randomUUID()};
  const before=await (await f.post({...observer,mode:'poll'})).json();
  const pending=f.post({...observer,mode:'poll',cursor:before.cursor});
  const at=Date.now(),first={id:randomUUID(),author:f.id,at,text:'hello'};
  f.events.chatMessage(first);
  const update=await (await pending).json();
  assert.deepEqual(Object.keys(update.chatMessages[0]).sort(),['at','author','id']);
  assert.equal(update.chatMessages[0].id,first.id);
  assert.notEqual(update.chatMessages[0].author,f.id);
  const second={id:randomUUID(),author:randomUUID(),at:at+1};
  const third={id:randomUUID(),author:second.author,at:at+2};
  f.events.chatMessage(second);f.events.chatMessage(third);
  for(const who of [f.guest,f.account,observer]){
    const frame=await (await f.post({...who,mode:'poll'})).json();
    assert.deepEqual(frame.chatMessages.map(m=>m.id),[third.id,first.id]);
  }
});
