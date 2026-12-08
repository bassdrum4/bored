import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {randomUUID} from 'node:crypto';
import {createChat,cleanMessage,moderate,createChatStore} from './chat.mjs';
import {chatClosed} from './chat-hours.mjs';
const origin='https://bassdrum4.github.io';
test('local checks reject contact details, links, oversize and profanity',()=>{
  for(const s of ['https://example.com','me@example.com','123-456-7890','a'.repeat(301),'fuck','  '])assert.equal(cleanMessage(s),'');
  assert.equal(cleanMessage('  Anyone   up for chess? '),'Anyone up for chess?');
});
test('OpenAI request is text-only and moderation fails closed',async()=>{
  let request;
  assert.equal(await moderate('hello',{key:'test',fetcher:async(url,opts)=>{request={url,body:JSON.parse(opts.body)};return {ok:true,json:async()=>({results:[{flagged:false}]})};}}),true);
  assert.equal(request.url,'https://api.openai.com/v1/moderations');
  assert.deepEqual(request.body,{model:'omni-moderation-latest',input:'hello'});
  assert.equal(await moderate('bad',{key:'test',fetcher:async()=>({ok:true,json:async()=>({results:[{flagged:true}]})})}),false);
  await assert.rejects(moderate('hello',{key:'',fetcher:async()=>{throw Error('must not call');}}));
  await assert.rejects(moderate('hello',{key:'test',fetcher:async()=>({ok:false})}));
  await assert.rejects(moderate('hello',{key:'test',fetcher:async()=>({ok:true,json:async()=>({results:[]})})}));
});
async function fixture(t,configured=true,closedNow=()=>false){
  const uid=randomUUID(),mod=randomUUID();
  const jwt=id=>'x.'+Buffer.from(JSON.stringify({sub:id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.x';
  let enabled=true,bans={},reports=[],checks=0,reportAlerts=0,notifications=[],published=[],transfers=[];
  const chat=createChat({configured,verify:async token=>{const id=JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub;return {id,handle:id===mod?'Admin':'Penguin'};},isAdmin:async token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub===mod,store:async(action,args)=>{
    if(action==='pass_traveling_badge'){transfers.push(args);return {ok:true};}
    if(action==='state')return {enabled,bans:{...bans}};
    if(action==='report')reports.push(args);
    if(action==='reports')return reports;
    if(action==='enable')enabled=args.enabled;
    if(action==='ban')bans[args.user]=new Date(Date.now()+600000).toISOString();
    if(action==='unban')delete bans[args.user];
    return {ok:true};
  },moderateText:async text=>{checks++;if(text==='offline')throw Error('offline');return text!=='flagged';},reply:(r,code,v)=>{r.writeHead(code,{'content-type':'application/json'});r.end(JSON.stringify(v));},readBody:async req=>{let s='';for await(const c of req)s+=c;return s;},origins:new Set([origin]),source:()=> 'test',onMessage:m=>published.push(m),onReport:()=>reportAlerts++,onMention:(m,parent)=>notifications.push({m,parent}),waitMs:500,keepaliveMs:1000,closedNow,matchAllowed:async(_jwt,_id,kind)=>kind==='turn'});
  const server=http.createServer((req,res)=>void chat.handle(req,res));await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>{chat.close();server.closeAllConnections();server.close();});
  const post=(body,signal)=>fetch('http://127.0.0.1:'+server.address().port,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body),signal});
  return {post,user:jwt(uid),admin:jwt(mod),uid,reports,notifications,published,transfers,reportAlerts:()=>reportAlerts,checks:()=>checks};
}
test('chat verifies authors, moderates before delivery, persists reports and enforces admin bans',async t=>{
  const f=await fixture(t);
  assert.equal((await f.post({mode:'send',text:'hi'})).status,401);
  const initial=await (await f.post({mode:'poll'})).json();
  assert.equal(initial.messages.length,0);
  assert.equal((await f.post({mode:'send',jwt:f.user,text:'flagged'})).status,422);
  assert.equal((await f.post({mode:'send',jwt:f.user,text:'offline'})).status,503);
  const pending=f.post({mode:'poll',cursor:initial.cursor});
  const sent=await (await f.post({mode:'send',jwt:f.user,text:'hello',handle:'fake'})).json();
  const got=await (await pending).json();
  assert.equal(got.events[0].message.handle,'Penguin');assert.equal(got.events[0].message.text,'hello');
  assert.notEqual(got.events[0].message.author,f.uid);
  assert.equal(f.checks(),3);
  assert.deepEqual(f.published.map(m=>m.id),[sent.id]);
  assert.equal((await f.post({mode:'report',jwt:f.user,id:sent.id})).status,200);
  assert.equal(f.reports[0].text,'hello');
  assert.equal((await f.post({mode:'admin',jwt:f.user,action:'ban',id:sent.id})).status,403);
  assert.equal((await f.post({mode:'admin',jwt:f.admin,action:'ban',id:sent.id})).status,200);
  assert.equal((await f.post({mode:'send',jwt:f.user,text:'again'})).status,403);
  assert.equal((await f.post({mode:'admin',jwt:f.admin,action:'enable',enabled:false})).status,200);
  assert.equal((await f.post({mode:'poll'})).status,403);
});
test('chat hours are Detroit weekdays 7:40 AM to 3:25 PM',()=>{
  assert.equal(chatClosed(new Date('2026-12-02T12:39:00Z')),false);
  assert.equal(chatClosed(new Date('2026-12-02T12:40:00Z')),true);
  assert.equal(chatClosed(new Date('2026-12-02T20:24:59Z')),true);
  assert.equal(chatClosed(new Date('2026-12-02T20:25:00Z')),false);
  assert.equal(chatClosed(new Date('2026-12-05T15:00:00Z')),false);
});
test('the server closes the room outside its hours without trusting the client',async t=>{
  let shut=true;
  const f=await fixture(t,true,()=>shut);
  const status=await (await f.post({mode:'status',jwt:f.user})).json();
  assert.equal(status.enabled,false);assert.equal(status.hours,true);
  assert.equal((await f.post({mode:'poll'})).status,403);
  assert.equal((await f.post({mode:'send',jwt:f.user,text:'hi'})).status,403);
  shut=false;
  const open=await (await f.post({mode:'status'})).json();
  assert.equal(open.enabled,true);assert.equal(open.hours,false);
  assert.equal((await f.post({mode:'poll'})).status,200);
});
test('missing keys leave chat closed',async t=>{
  const f=await fixture(t,false);
  assert.equal((await f.post({mode:'status'})).status,503);
});
test('SSE broadcasts moderated messages and nothing on rejection',async t=>{
  const f=await fixture(t),ac=new AbortController();t.after(()=>ac.abort());
  const r=await f.post({mode:'sse'},ac.signal);assert.match(r.headers.get('content-type'),/text\/event-stream/);
  const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='';
  async function frame(){while(true){const i=buffer.indexOf('\n\n');if(i>=0){const part=buffer.slice(0,i);buffer=buffer.slice(i+2);if(part.startsWith('data: '))return JSON.parse(part.slice(6));continue;}const {done,value}=await reader.read();assert.equal(done,false);buffer+=decoder.decode(value,{stream:true});}}
  assert.equal((await frame()).messages.length,0);
  assert.equal((await f.post({mode:'send',jwt:f.user,text:'flagged'})).status,422);
  await f.post({mode:'send',jwt:f.user,text:'chess?'});
  assert.equal((await frame()).events[0].message.text,'chess?');
});

test('modern chat storage sends secret only as apikey and rejects legacy credentials',async()=>{
  let seen;
  const store=createChatStore('https://example.supabase.co','sb_secret_test',async(url,opts)=>{
    seen={url,opts};return {ok:true,json:async()=>({enabled:false,bans:{}})};
  });
  assert.deepEqual(await store('state',{}),{enabled:false,bans:{}});
  assert.equal(seen.url,'https://example.supabase.co/rest/v1/rpc/bored_chat_control');
  assert.deepEqual(seen.opts.headers,{apikey:'sb_secret_test','content-type':'application/json'});
  assert.equal(seen.opts.redirect,'error');
  assert.deepEqual(JSON.parse(seen.opts.body),{action:'state',args:{}});
  for(const key of [undefined,'','sb_publishable_test','eyJ.legacy.jwt'])assert.equal(createChatStore('https://example.supabase.co',key),null);
  const denied=createChatStore('https://example.supabase.co','sb_secret_test',async()=>({ok:false}));
  await assert.rejects(denied('state',{}),/Chat storage unavailable/);
});

test('only the author may delete their messages; deletion scrubs replay but preserves reports',async t=>{
  const f=await fixture(t);
  const start=await (await f.post({mode:'poll'})).json();
  const sent=await (await f.post({mode:'send',jwt:f.user,text:'hello'})).json();
  const status=await (await f.post({mode:'status',jwt:f.user})).json();
  const before=await (await f.post({mode:'poll',cursor:start.cursor})).json();
  assert.equal(status.author,before.events[0].message.author);
  assert.equal((await f.post({mode:'delete',id:sent.id})).status,401);
  assert.equal((await f.post({mode:'delete',jwt:f.admin,id:sent.id})).status,403);
  assert.equal((await f.post({mode:'report',jwt:f.admin,id:sent.id})).status,200);
  assert.equal(f.reportAlerts(),1);
  assert.equal((await f.post({mode:'delete',jwt:f.user,id:sent.id})).status,200);
  const replay=await (await f.post({mode:'poll',cursor:start.cursor})).json();
  assert.ok(replay.events.every(e=>e.type==='delete'&&e.id===sent.id));
  assert.equal((await (await f.post({mode:'poll'})).json()).messages.length,0);
  assert.equal(f.reports[0].text,'hello');
  assert.equal((await f.post({mode:'report',jwt:f.user,id:sent.id})).status,404);
  assert.equal(f.reportAlerts(),1);
});
test('reply recipient comes from the original server-side message',async t=>{
  const f=await fixture(t);
  const sent=await (await f.post({mode:'send',jwt:f.user,text:'hello'})).json();
  await f.post({mode:'send',jwt:f.admin,text:'hi',reply:sent.id,replyAuthor:'fake'});
  assert.equal(f.notifications[1].parent,f.uid);
  assert.equal(f.notifications[1].m.reply.id,sent.id);
  await f.post({mode:'send',jwt:f.admin,text:'another',reply:randomUUID()});
  assert.equal(f.notifications[2].parent,undefined);
});

test('traveling badge handoff verifies identity, moderates once, and never posts to chat',async t=>{
  const f=await fixture(t,true,()=>true);
  const body={mode:'traveling-badge-pass',recipient:'Next',message:'Keep it moving'};
  assert.equal((await f.post(body)).status,401);
  assert.equal((await f.post({...body,jwt:f.user,message:'flagged'})).status,422);
  assert.equal((await f.post({...body,jwt:f.user,message:'offline'})).status,503);
  assert.equal((await f.post({...body,jwt:f.user,message:'https://example.com'})).status,400);
  assert.equal(f.transfers.length,0);
  assert.equal((await f.post({...body,jwt:f.user,p_holder:'spoofed'})).status,200);
  assert.deepEqual(f.transfers,[{p_holder:f.uid,p_recipient:'Next',p_message:'Keep it moving'}]);
  assert.deepEqual(f.published,[]);
});
test('traveling badge storage uses the service-only RPC, not chat storage',async()=>{
  let seen;
  const store=createChatStore('https://example.supabase.co','sb_secret_test',async(url,opts)=>{
    seen={url,opts};return {ok:true,json:async()=>({history:[]})};
  });
  const args={p_holder:'uuid',p_recipient:'Next',p_message:'Hello'};
  await store('pass_traveling_badge',args);
  assert.equal(seen.url,'https://example.supabase.co/rest/v1/rpc/pass_traveling_badge');
  assert.deepEqual(JSON.parse(seen.opts.body),args);
  assert.equal(seen.opts.headers.apikey,'sb_secret_test');
});

test('match moderation works during school hours, enforces bans and never posts to public chat',async t=>{
  const f=await fixture(t,true,()=>true),id=randomUUID();
  const send=(text,kind='turn')=>f.post({mode:'match-moderate',jwt:f.user,id,kind,text});
  assert.equal((await send('https://example.com')).status,400);
  assert.equal((await send('flagged')).status,422);
  assert.equal((await send('hello','live')).status,403);
  assert.equal((await send('offline')).status,503);
  assert.deepEqual(await (await send('  good   game! ')).json(),{ok:true,text:'good game!',handle:'Penguin'});
  assert.equal(f.published.length,0);
  assert.equal((await f.post({mode:'admin',jwt:f.admin,action:'ban',user:f.uid})).status,200);
  assert.equal((await send('again')).status,403);
});
