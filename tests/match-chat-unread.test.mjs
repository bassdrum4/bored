import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

const source=readFileSync(new URL('../src/hub/match-chat.js',import.meta.url),'utf8')
  .replace(/^import .*;\r?\n/gm,'').replace(/export function /g,'function ');
function fixture({initialOutbox,initialOwner='owner',refreshForSend,sendResponse}={}){
  const stored=new Map();
  const key='bored.matchChat.outbox';
  if(initialOutbox)stored.set(key,initialOutbox);
  const handlers=new Map(),sent=[],timers=new Map();
  let nextTimer=0;
  let owner=initialOwner,refreshCount=0;
  const account=()=>owner?{user:{id:owner},access_token:owner}:null;
  const node=()=>({dataset:{},children:[],attrs:{},classes:new Set(),append(...children){this.children.push(...children);},replaceChildren(){this.children=[];},setAttribute(k,v){this.attrs[k]=v;},remove(){this.removed=true;},focus(){this.focused=true;}});
  const button=node(), player=node();
  button.classList={toggle(k,v){if(v)button.classes.add(k);else button.classes.delete(k);},remove(k){button.classes.delete(k);}};
  let listen, stopped=0;
  const uid='c_'+'a'.repeat(64), other='c_'+'b'.repeat(64);
  const sdk={initializeApp:()=>({}),initializeAuth:()=>({}),signInWithCustomToken:async()=>{},initializeFirestore:()=>({}),doc:()=>({}),onSnapshot(ref,options,callback){assert.equal(options.includeMetadataChanges,true);listen=callback;return ()=>{stopped++;};},terminate:async()=>{},deleteApp:async()=>{}};
  const ctx=vm.createContext({readStored:(k,f)=>stored.get(k)??f,writeStored:(k,v)=>stored.set(k,v),getSession:account,freshSession:async()=>refreshForSend?refreshForSend(account,++refreshCount):account(),fetch:async(url,options)=>{const data=JSON.parse(options.body);if(data.action==='send'){sent.push([options.headers.Authorization,data.text]);return sendResponse?sendResponse(data):{ok:true,json:async()=>({id:'sent-id'})};}return {ok:true,json:async()=>({room:'turn_match',uid,token:'ticket',expires:Date.now()+3600000})};},window:{addEventListener:(event,handler)=>{handlers.set(event,handler);}},FIREBASE_CONFIG:{},ANON_TOKEN:'anon',document:{createElement:node,getElementById:id=>id==='player'?player:button},AbortController,crypto:{randomUUID:()=> 'uuid'},setTimeout:(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clearTimeout:id=>timers.delete(id),mockSDK:sdk});
  vm.runInContext(source+'\nsdkPromise=Promise.resolve(mockSDK); globalThis.api={armMatchChat,toggleMatchChat,closeMatchChat};',ctx);
  const open=async(yourTurn=true)=>{const c=ctx.api.armMatchChat({id:'match',owner:'owner',game:'chess',kind:'turn',yourTurn});await new Promise(setImmediate);assert.equal(typeof listen,'function');return c;};
  const message=(author=other,at=Date.now())=>({id:String(at),uid:author,handle:'Player',text:'hello',at});
  const snapshot=(messages,fromCache=false)=>listen({data:()=>({messages}),metadata:{fromCache}});
  return {open,message,snapshot,button,api:ctx.api,uid,stored,sent,runRetry(){const timer=[...timers].find(([,t])=>t.ms<=30000);if(timer){timers.delete(timer[0]);timer[1].fn();}},setOwner(value){owner=value;handlers.get('bored:identity')();},get stopped(){return stopped;}};
}
test('opens on your turn for unread opponent messages and does not steal focus or reopen after closing',async()=>{
  const f=fixture(),c=await f.open();
  f.snapshot([],true);assert.equal(c.panel,null);
  const m=f.message();f.snapshot([m]);assert.ok(c.panel);assert.equal(c.panel.input.focused,undefined);
  f.api.toggleMatchChat();assert.equal(c.panel,null);assert.equal(f.button.classes.has('has-unread'),false);
  f.snapshot([m,f.message(undefined,m.at+1)]);assert.equal(c.panel,null);assert.equal(f.button.classes.has('has-unread'),true);
  f.api.closeMatchChat();assert.equal(f.stopped,1);
});
test('own and already-read messages do not open chat, waiting turns only show unread',async()=>{
  const f=fixture(),c=await f.open(),m=f.message();
  f.snapshot([f.message(f.uid,m.at-1)]);assert.equal(c.panel,null);
  f.snapshot([m]);assert.equal(f.button.classes.has('has-unread'),true);
  f.api.toggleMatchChat();assert.ok(c.panel);f.api.closeMatchChat();
  const reopened=await f.open();f.snapshot([m]);assert.equal(reopened.panel,null);assert.equal(f.button.classes.has('has-unread'),false);
  f.api.closeMatchChat();const waiting=await f.open(false);f.snapshot([f.message(undefined,m.at+1)]);assert.equal(waiting.panel,null);assert.equal(f.button.classes.has('has-unread'),true);
});

test('Escape from the focused game dismisses an auto-opened chat before the normal exit',async()=>{
  const main=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const frameEscape=main.match(/'((?:if\(e\.key==="Escape"\))[^']+)'/)[1];
  const route=main.slice(main.indexOf("    case 'bored:escape':"),main.indexOf("    case 'bored:analytics':"));
  const f=fixture(),c=await f.open();
  f.snapshot([f.message()]);
  assert.ok(c.panel);
  let exits=0,fullscreen=false;
  const dispatch=vm.runInNewContext('(type)=>{switch(type){'+route+'}}',{
    matchChatOpen:()=>Boolean(c.panel),toggleMatchChat:f.api.toggleMatchChat,
    fullscreenElement:()=>fullscreen,leaveFullscreen:()=>{fullscreen=false;},closeGame:()=>{exits++;}
  });
  const escape=vm.runInNewContext('(e)=>{'+frameEscape+'}',{parent:{postMessage:({type})=>dispatch(type)}});
  const key={key:'Escape',preventDefault(){},stopImmediatePropagation(){}};
  fullscreen=true;
  escape(key);
  assert.equal(c.panel,null);assert.equal(exits,0);assert.equal(fullscreen,true);
  escape({...key,repeat:true});assert.equal(fullscreen,true);
  escape(key);assert.equal(exits,0);assert.equal(fullscreen,false);
  escape(key);assert.equal(exits,1);
  f.api.toggleMatchChat();
  dispatch('bored:close');assert.equal(exits,2,'explicit Back to Bored still leaves');
});

const turn=()=>new Promise(setImmediate);
const pending=(owner,text)=>({key:owner+text,owner,text,id:'match',kind:'turn',at:Date.now()});

test('match chat retries only the signed-in account’s outbox without discarding another account’s messages',async()=>{
  const a=pending('owner','first'),b=pending('other','second');
  const f=fixture({initialOutbox:{match:[a,b]},initialOwner:null});
  await turn();
  assert.deepEqual(f.sent,[]);
  f.setOwner('other');
  await turn();
  assert.deepEqual(f.sent,[['Bearer other','second']]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.stored.get('bored.matchChat.outbox'))),{match:[a]});
  f.setOwner('owner');
  await turn();
  assert.deepEqual(f.sent,[['Bearer other','second'],['Bearer owner','first']]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.stored.get('bored.matchChat.outbox'))),{});
});

test('an account switch during token refresh leaves the old message queued',async()=>{
  const a=pending('owner','first'),b=pending('other','second');
  let finish;
  const f=fixture({initialOutbox:{match:[a,b]},refreshForSend:(account,n)=>n===1?new Promise(r=>{finish=()=>r(account());}):account()});
  f.setOwner('other');
  finish();
  await turn();
  f.runRetry();
  await turn();
  assert.deepEqual(f.sent,[['Bearer other','second']]);
  assert.deepEqual(JSON.parse(JSON.stringify(f.stored.get('bored.matchChat.outbox'))),{match:[a]});
  f.setOwner('owner');
  await turn();
  assert.deepEqual(f.sent,[['Bearer other','second'],['Bearer owner','first']]);
});

test('a saved message retries with the same key and matches a snapshot already received',async()=>{
  const a=pending('owner','ready'), seen=[];
  let f;
  f=fixture({initialOutbox:{match:[a]},initialOwner:null,sendResponse(data){
    seen.push(data.sendKey);
    if(seen.length===1)throw new TypeError('Lost response after write');
    f.snapshot([{...f.message(f.uid),id:'sent-id',text:'moderated text'}]);
    return {ok:true,json:async()=>({id:'sent-id'})};
  }});
  f.setOwner('owner');
  const c=await f.open();
  assert.equal(c.queue.length,1);
  f.runRetry();
  await turn();
  assert.deepEqual(seen,[a.key,a.key]);
  assert.equal(c.messages.length,1);
  assert.equal(c.queue.length,0);
  assert.deepEqual(JSON.parse(JSON.stringify(f.stored.get('bored.matchChat.outbox'))),{});
});

test('match chat Edge Function acknowledges a saved retry without another write',async()=>{
  const load=name=>stripTypeScriptTypes(readFileSync(new URL('../supabase/functions/firebase-match-chat-token/'+name+'.ts',import.meta.url),'utf8'))
    .replace(/^import .*;\r?\n/gm,'').replace(/export (async function)/g,'$1');
  const live=new Map();
  let request,now=Date.now(),writes=0,loseFirstAck=true;
  const user='00000000-0000-4000-8000-000000000001';
  const match='00000000-0000-4000-8000-000000000002';
  const salt='ab'.repeat(32);
  const clock=class extends Date {static now(){return now;}};
  class SignJWT {
    setProtectedHeader(){return this;} setIssuer(){return this;} setSubject(){return this;}
    setAudience(){return this;} setIssuedAt(){return this;} setExpirationTime(){return this;}
    sign(){return 'fake-signed-ticket';}
  }
  const fetch=async (url,opts)=>{
    const u=new URL(url);
    if(u.hostname==='supabase.test'){
      const uid=opts.headers.Authorization==='Bearer bob'?user.slice(0,-1)+'3':user;
      if(u.pathname==='/auth/v1/user')return Response.json({id:uid});
      const route=u.pathname.split('/').at(-1);
      return Response.json(({bt_chat_allowed:true,bored_chat_control:{enabled:true,bans:{}},
        my_analytics_access:{admin:false},bored_presence_account:{id:uid,handle:'Test'}})[route]);
    }
    if(u.hostname.endsWith('.onrender.com'))return Response.json({ok:true,text:JSON.parse(opts.body).text,handle:'Test'});
    if(u.hostname==='identitytoolkit.googleapis.com')return Response.json({idToken:'fake-writer'});
    assert.equal(u.hostname,'firestore.googleapis.com');
    const doc=live.get(u.pathname);
    if(!opts.method)return doc?Response.json(doc):new Response(null,{status:404});
    if(doc?u.searchParams.get('currentDocument.updateTime')!==doc.updateTime:u.searchParams.get('currentDocument.exists')!=='false')
      return new Response(null,{status:412});
    live.set(u.pathname,{...JSON.parse(opts.body),updateTime:String(++writes)});
    if(loseFirstAck){loseFirstAck=false;throw new TypeError('Simulated dropped response after Firestore committed');}
    return new Response(null,{status:200});
  };
  const credentials=JSON.stringify({project_id:'bored-arcade-live',client_email:'fake@bored-arcade-live.iam.gserviceaccount.com'});
  const env={SUPABASE_URL:'https://supabase.test',SUPABASE_ANON_KEY:'fake',SUPABASE_SERVICE_ROLE_KEY:'fake',
    BORED_FIREBASE_UID_SALT:salt,BORED_FIREBASE_SIGNER:credentials};
  vm.runInNewContext(load('storage')+'\n'+load('index'),{Deno:{serve:fn=>{request=fn;},env:{get:k=>env[k]}},
    fetch,SignJWT,importPKCS8:async()=>({}),Date:clock,crypto,Uint8Array,TextEncoder,URLSearchParams,AbortSignal,Response});
  const send=(key,account='alice',id=match)=>request(new Request('https://example.test',{method:'POST',
    headers:{origin:'https://bassdrum4.github.io',authorization:'Bearer '+account},
    body:JSON.stringify({action:'send',kind:'turn',id,text:'Ready?',...(key?{sendKey:key}:{})})}));
  assert.equal((await send('q_saved123')).status,503);
  assert.equal(writes,1);
  // Even within the existing per-player cooldown, an already saved retry succeeds.
  const a=await send('q_saved123');
  assert.equal(a.status,200);
  const firstId=(await a.json()).id;
  assert.match(firstId,/^[0-9a-f-]{36}$/);
  assert.equal((await (await send('q_saved123')).json()).id,firstId);
  assert.equal(writes,1);
  assert.equal((await send(crypto.randomUUID())).status,429);
  now+=2000;
  const nextKey=crypto.randomUUID();
  const [b,c]=await Promise.all([send(nextKey),send(nextKey)]);
  assert.equal(b.status,200);assert.equal(c.status,200);
  const secondId=(await b.json()).id;
  assert.equal((await c.json()).id,secondId);assert.notEqual(firstId,secondId);
  assert.equal(writes,2,'intentionally repeating the same text with a new key saves exactly once');
  const other=await send(nextKey,'bob');
  assert.equal(other.status,200);
  assert.notEqual((await other.json()).id,secondId);
  const otherMatch=await send(nextKey,'alice',user);
  assert.equal(otherMatch.status,200);
  assert.notEqual((await otherMatch.json()).id,secondId);
  now+=2000;
  assert.equal((await send()).status,200,'a cached older browser still sends without a key');
});
