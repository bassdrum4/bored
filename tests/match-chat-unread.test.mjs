import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../src/hub/match-chat.js',import.meta.url),'utf8')
  .replace(/^import .*;\r?\n/gm,'').replace(/export function /g,'function ');
function fixture(){
  const stored=new Map();
  const node=()=>({dataset:{},children:[],attrs:{},classes:new Set(),append(...children){this.children.push(...children);},replaceChildren(){this.children=[];},setAttribute(k,v){this.attrs[k]=v;},remove(){this.removed=true;},focus(){this.focused=true;}});
  const button=node(), player=node();
  button.classList={toggle(k,v){if(v)button.classes.add(k);else button.classes.delete(k);},remove(k){button.classes.delete(k);}};
  let listen, stopped=0;
  const uid='c_'+'a'.repeat(64), other='c_'+'b'.repeat(64);
  const sdk={initializeApp:()=>({}),initializeAuth:()=>({}),signInWithCustomToken:async()=>{},initializeFirestore:()=>({}),doc:()=>({}),onSnapshot(ref,options,callback){assert.equal(options.includeMetadataChanges,true);listen=callback;return ()=>{stopped++;};},terminate:async()=>{},deleteApp:async()=>{}};
  const ctx=vm.createContext({readStored:(k,f)=>stored.get(k)??f,writeStored:(k,v)=>stored.set(k,v),getSession:()=>({user:{id:'owner'}}),freshSession:async()=>({user:{id:'owner'},access_token:'token'}),fetch:async()=>({ok:true,json:async()=>({room:'turn_match',uid,token:'ticket',expires:Date.now()+3600000})}),FIREBASE_CONFIG:{},ANON_TOKEN:'anon',document:{createElement:node,getElementById:id=>id==='player'?player:button},AbortController,crypto:{randomUUID:()=> 'uuid'},setTimeout:()=>0,clearTimeout:()=>{},mockSDK:sdk});
  vm.runInContext(source+'\nsdkPromise=Promise.resolve(mockSDK); globalThis.api={armMatchChat,toggleMatchChat,closeMatchChat};',ctx);
  const open=async(yourTurn=true)=>{const c=ctx.api.armMatchChat({id:'match',owner:'owner',game:'chess',kind:'turn',yourTurn});await new Promise(setImmediate);assert.equal(typeof listen,'function');return c;};
  const message=(author=other,at=Date.now())=>({id:String(at),uid:author,handle:'Player',text:'hello',at});
  const snapshot=(messages,fromCache=false)=>listen({data:()=>({messages}),metadata:{fromCache}});
  return {open,message,snapshot,button,api:ctx.api,uid,stored,get stopped(){return stopped;}};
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
