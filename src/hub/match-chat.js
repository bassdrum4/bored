import { FIREBASE_CONFIG, FIREBASE_SDK } from './presence-firebase-config.js';
import { ANON_TOKEN, freshSession, getSession } from './backend.js';
import { sendFeedback } from './feedback.js';

const URL='https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/firebase-match-chat-token';
let current=null, sdkPromise;
function sdkLoad(){
  if(!sdkPromise) sdkPromise=Promise.all(['firebase-app.js','firebase-auth.js','firebase-database.js'].map(file=>import(/* @vite-ignore */ FIREBASE_SDK+file))).then(parts=>Object.assign({},...parts)).catch(error=>{sdkPromise=null;throw error;});
  return sdkPromise;
}
const element=(tag,content)=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;return n;};
const valid=c=>current===c && getSession()?.user?.id===c.owner;
// The corner control lives in the game view, so it says whether the panel is out.
const expanded=open=>document.getElementById('match-chat-open')?.setAttribute('aria-expanded',open?'true':'false');
export function closeMatchChat(){
  const c=current;current=null;expanded(false);
  if(!c)return;
  c.abort.abort();clearTimeout(c.timer);c.off?.();c.panel.remove();
  if(c.db)c.sdk.goOffline(c.db);
  if(c.app)void c.sdk.deleteApp(c.app).catch(()=>{});
}
async function ticket(c){
  const session=await freshSession();
  if(!valid(c)||session?.user?.id!==c.owner)throw Error('Sign in first');
  const response=await fetch(URL,{method:'POST',headers:{apikey:ANON_TOKEN,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({id:c.id,kind:c.kind}),cache:'no-store',signal:c.abort.signal});
  if(!response.ok)throw Error('Match chat is not available.');
  const t=await response.json();
  if(t.room!==c.kind+'_'+c.id.toLowerCase()||!/^c_[a-f0-9]{64}$/.test(t.uid)||typeof t.token!=='string'||typeof t.handle!=='string'||!Number.isFinite(t.expires))throw Error('Invalid match ticket');
  return t;
}
function fail(c,message){if(valid(c)){c.status.textContent=message;c.send.disabled=true;c.input.disabled=true;}}
function render(c,snapshot){
  if(!valid(c))return;
  const items=[];
  snapshot.forEach(person=>person.child('messages').forEach(slot=>{
    const m=slot.val();if(m&&typeof m.text==='string'&&typeof m.handle==='string'&&Number.isFinite(m.at))items.push({...m,uid:person.key});
  }));
  items.sort((a,b)=>a.at-b.at);
  const follow=c.list.scrollHeight-c.list.scrollTop-c.list.clientHeight<70;
  c.list.replaceChildren();
  for(const m of items){
    const row=element('div');row.className='match-chat-message';
    const header=element('div');header.className='match-chat-meta';
    header.append(element('strong',m.handle),element('time',new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})));
    if(m.uid!==c.uid){
      const report=element('button','Report');report.type='button';report.onclick=async()=>{
        if(!valid(c)||!confirm('Report this message to Bored admins?'))return;
        try{await sendFeedback({message:'Match chat report ('+c.kind+' '+c.id+')\n'+m.handle+': '+m.text+'\n'+new Date(m.at).toISOString(),game:c.game});if(valid(c)){report.textContent='Reported';report.disabled=true;}}catch{if(valid(c))c.status.textContent='Report failed. Try again.';}
      };header.append(report);
    }
    row.append(header,element('p',m.text));c.list.append(row);
  }
  if(!items.length)c.list.append(element('p','No messages yet.'));
  if(follow)c.list.scrollTop=c.list.scrollHeight;
}
async function authorize(c){
  const t=await ticket(c);if(!valid(c))return;
  await c.sdk.signInWithCustomToken(c.auth,t.token);
  if(!valid(c))return;
  c.uid=t.uid;c.handle=t.handle;c.send.disabled=false;c.input.disabled=false;c.status.textContent='';
  clearTimeout(c.timer);
  c.timer=setTimeout(()=>void authorize(c).catch(()=>fail(c,'Chat access expired. Close and reopen to reconnect.')),Math.max(1000,t.expires-Date.now()-60000));
}
export async function openMatchChat(id,owner,kind='turn',game=null){
  if(current?.id===id&&current?.kind===kind&&valid(current)){current.input.focus();return;}
  closeMatchChat();
  if(!owner||getSession()?.user?.id!==owner)return;
  const panel=element('aside');panel.id='match-chat';panel.setAttribute('aria-label','Match chat');
  const top=element('header');top.append(element('strong','Match chat'));
  const close=element('button','Close');close.type='button';close.onclick=closeMatchChat;top.append(close);
  const list=element('div');list.className='match-chat-list';list.setAttribute('role','log');list.setAttribute('aria-live','polite');
  const status=element('p','Connecting...');status.className='match-chat-status';status.setAttribute('role','status');
  const form=element('form'),input=element('input'),send=element('button','Send');input.placeholder='Message your opponent';input.setAttribute('aria-label','Message');input.maxLength=500;input.autocomplete='off';input.disabled=true;send.disabled=true;form.append(input,send);
  panel.append(top,list,status,form);
  // Match chat belongs to the game on screen, not to the page behind it.
  const view=document.getElementById('player');
  (view&&!view.hidden?view:document.body).append(panel);
  expanded(true);
  const c=current={id,kind,owner,game,panel,list,status,input,send,abort:new AbortController()};
  form.onsubmit=async e=>{
    e.preventDefault();
    const text=input.value.trim();if(!text||!valid(c)||send.disabled)return;
    send.disabled=true;
    try{
      const path=c.sdk.ref(c.db,'matchChats/'+c.kind+'_'+c.id.toLowerCase()+'/'+c.uid);
      const result=await c.sdk.runTransaction(path,old=>{
        const slot=Number.isInteger(old?.nextSlot)&&old.nextSlot>=0&&old.nextSlot<25?old.nextSlot:0;
        const at=c.sdk.serverTimestamp();
        return {lastSent:at,nextSlot:(slot+1)%25,messages:{...(old?.messages||{}),[slot]:{handle:c.handle,text,at}}};
      },{applyLocally:false});
      if(!result.committed)throw Error('Not sent');
      if(valid(c)){input.value='';status.textContent='';}
    }catch{if(valid(c))status.textContent='Could not send. Wait a second and try again.';}
    finally{if(valid(c)&&!input.disabled){setTimeout(()=>{if(valid(c)&&!input.disabled)send.disabled=false;},1000);input.focus();}}
  };
  try{
    c.sdk=await sdkLoad();if(!valid(c))return;
    c.app=c.sdk.initializeApp(FIREBASE_CONFIG,'match-chat-'+crypto.randomUUID());
    c.auth=c.sdk.initializeAuth(c.app,{persistence:c.sdk.inMemoryPersistence});
    await authorize(c);if(!valid(c))return;
    c.db=c.sdk.getDatabase(c.app);
    c.off=c.sdk.onValue(c.sdk.ref(c.db,'matchChats/'+kind+'_'+id.toLowerCase()),snap=>render(c,snap),()=>fail(c,'Match chat is no longer available.'));
    input.focus();
  }catch{fail(c,'Could not connect to match chat. Close and try again.');}
}
export function toggleMatchChat(id,owner,kind='turn',game=null){
  if(current?.id===id&&current?.kind===kind&&valid(current)){closeMatchChat();return;}
  return openMatchChat(id,owner,kind,game);
}
globalThis.window?.addEventListener('bored:identity',()=>{if(current&&!valid(current))closeMatchChat();});
