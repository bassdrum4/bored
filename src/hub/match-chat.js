import { FIREBASE_CONFIG, FIREBASE_SDK } from './presence-firebase-config.js';
import { ANON_TOKEN, freshSession, getSession } from './backend.js';
import { sendFeedback } from './feedback.js';

const URL='https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/firebase-match-chat-token';
// Games leave different corners empty, so the control is placed per game. `menu`
// is the slot under Bored's own game menu, for HUDs that reach into every corner.
const SPOTS=Object.freeze({
  '8ball':'bottom-left',
  checkers:'top-right',
  chess:'top-right',
  scrabble:'top-right',
  'dungeon-deal':'bottom-right',
  battleship:'bottom-left',
  risk:'menu',
  tank2:'menu',
  ashcrown:'bottom-right',
  'shotgun-roulette':'top-right'
});
let current=null, sdkPromise;
function sdkLoad(){
  if(!sdkPromise) sdkPromise=Promise.all(['firebase-app.js','firebase-auth.js','firebase-database.js'].map(file=>import(/* @vite-ignore */ FIREBASE_SDK+file))).then(parts=>Object.assign({},...parts)).catch(error=>{sdkPromise=null;throw error;});
  return sdkPromise;
}
const element=(tag,content,className)=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;if(className)n.className=className;return n;};
const valid=c=>current===c && getSession()?.user?.id===c.owner;
const button=()=>document.getElementById('match-chat-open');
// The white control turns red while the opponent has said something it has not shown.
function paintButton(c){
  const b=button();if(!b)return;
  const unread=!c.panel && c.items.some(m=>m.uid!==c.uid&&m.at>c.lastRead);
  b.classList.toggle('has-unread',unread);
  b.setAttribute('aria-expanded',c.panel?'true':'false');
  b.setAttribute('aria-label',unread?'Match chat, new message':'Match chat');
}
export function closeMatchChat(){
  const c=current;current=null;
  if(!c)return;
  c.abort.abort();clearTimeout(c.timer);c.off?.();c.panel?.panel.remove();
  if(c.db&&c.sdk)c.sdk.goOffline(c.db);
  if(c.app&&c.sdk)void c.sdk.deleteApp(c.app).catch(()=>{});
  const b=button();
  if(b){b.classList.remove('has-unread');b.setAttribute('aria-expanded','false');b.setAttribute('aria-label','Match chat');}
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
function problem(c,message){
  if(!valid(c))return;
  c.status=message;
  refresh(c);
}
function refresh(c){
  paintButton(c);
  const p=c.panel;if(!p)return;
  const ready=!!c.db&&!!c.uid;
  const follow=p.list.scrollHeight-p.list.scrollTop-p.list.clientHeight<70;
  p.list.replaceChildren();
  for(const m of c.items){
    const row=element('div','','match-chat-message');
    const header=element('div','','match-chat-meta');
    header.append(element('strong',m.handle),element('time',new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})));
    if(m.uid!==c.uid){
      const report=element('button','Report');report.type='button';report.onclick=async()=>{
        if(!valid(c)||!confirm('Report this message to Bored admins?'))return;
        try{await sendFeedback({message:'Match chat report ('+c.kind+' '+c.id+')\n'+m.handle+': '+m.text+'\n'+new Date(m.at).toISOString(),game:c.game});report.textContent='Reported';report.disabled=true;}catch{if(valid(c))p.status.textContent='Report failed. Try again.';}
      };header.append(report);
    }
    row.append(header,element('p',m.text));p.list.append(row);
  }
  if(!c.items.length)p.list.append(element('p','No messages yet.'));
  if(follow)p.list.scrollTop=p.list.scrollHeight;
  p.status.textContent=c.status||'';
  p.input.disabled=!ready;
  p.send.disabled=!ready||p.coolUntil>Date.now();
}
function receive(c,snapshot){
  if(!valid(c))return;
  const items=[];
  snapshot.forEach(person=>person.child('messages').forEach(slot=>{
    const m=slot.val();if(m&&typeof m.text==='string'&&typeof m.handle==='string'&&Number.isFinite(m.at))items.push({...m,uid:person.key});
  }));
  items.sort((a,b)=>a.at-b.at);
  c.items=items;
  // Everything in the list is read once it has been shown open.
  if(c.panel)c.lastRead=items.length?items[items.length-1].at:0;
  refresh(c);
}
async function authorize(c){
  const t=await ticket(c);if(!valid(c))return;
  await c.sdk.signInWithCustomToken(c.auth,t.token);
  if(!valid(c))return;
  c.uid=t.uid;c.handle=t.handle;c.status='';
  clearTimeout(c.timer);
  c.timer=setTimeout(()=>void authorize(c).catch(()=>problem(c,'Chat access expired. Close and reopen to reconnect.')),Math.max(1000,t.expires-Date.now()-60000));
  refresh(c);
}
async function connect(c){
  try{
    c.sdk=await sdkLoad();if(!valid(c))return;
    c.app=c.sdk.initializeApp(FIREBASE_CONFIG,'match-chat-'+crypto.randomUUID());
    c.auth=c.sdk.initializeAuth(c.app,{persistence:c.sdk.inMemoryPersistence});
    await authorize(c);if(!valid(c))return;
    c.db=c.sdk.getDatabase(c.app);
    c.off=c.sdk.onValue(c.sdk.ref(c.db,'matchChats/'+c.kind+'_'+c.id.toLowerCase()),snap=>receive(c,snap),()=>problem(c,'Match chat is no longer available.'));
  }catch{
    // Closed while the SDK was still loading: nothing here is used any more.
    if(!valid(c)){if(c.app&&c.sdk)void c.sdk.deleteApp(c.app).catch(()=>{});return;}
    problem(c,'Could not connect to match chat. Close and try again.');
  }
}
function showPanel(c){
  if(c.panel){c.panel.input.focus();return;}
  const panel=element('aside');panel.id='match-chat';panel.setAttribute('aria-label','Match chat');
  panel.dataset.spot=button()?.dataset.spot||'top-right';
  const top=element('header');top.append(element('strong','Match chat'));
  const close=element('button','Close');close.type='button';close.onclick=()=>hideMatchChat();top.append(close);
  const list=element('div','','match-chat-list');list.setAttribute('role','log');list.setAttribute('aria-live','polite');
  const status=element('p','Connecting...','match-chat-status');status.setAttribute('role','status');
  const form=element('form'),input=element('input'),send=element('button','Send');
  input.placeholder='Message your opponent';input.setAttribute('aria-label','Message');input.maxLength=500;input.autocomplete='off';send.type='submit';
  input.disabled=true;send.disabled=true;form.append(input,send);
  panel.append(top,list,status,form);
  c.panel={panel,list,status,input,send,coolUntil:0};
  const view=document.getElementById('player');
  (view&&!view.hidden?view:document.body).append(panel);
  c.lastRead=c.items.length?c.items[c.items.length-1].at:0;
  form.onsubmit=async e=>{
    e.preventDefault();
    const text=input.value.trim();
    if(!text||!valid(c)||!c.db||!c.uid||!c.panel||c.panel.coolUntil>Date.now())return;
    c.panel.coolUntil=Date.now()+1000;
    refresh(c);
    try{
      const path=c.sdk.ref(c.db,'matchChats/'+c.kind+'_'+c.id.toLowerCase()+'/'+c.uid);
      const result=await c.sdk.runTransaction(path,old=>{
        const slot=Number.isInteger(old?.nextSlot)&&old.nextSlot>=0&&old.nextSlot<25?old.nextSlot:0;
        const at=c.sdk.serverTimestamp();
        return {lastSent:at,nextSlot:(slot+1)%25,messages:{...(old?.messages||{}),[slot]:{handle:c.handle,text,at}}};
      },{applyLocally:false});
      if(!result.committed)throw Error('Not sent');
      if(valid(c)){input.value='';c.status='';}
    }catch{if(valid(c))c.status='Could not send. Wait a second and try again.';}
    finally{if(valid(c)){setTimeout(()=>{if(valid(c))refresh(c);},1000);refresh(c);input.focus();}}
  };
  refresh(c);
  input.focus();
}
export function watchMatchChat(id,owner,kind='turn',game=null){
  if(current?.id===id&&current?.kind===kind&&valid(current))return;
  closeMatchChat();
  if(!owner||getSession()?.user?.id!==owner)return;
  const c=current={id,kind,owner,game,uid:'',handle:'',items:[],lastRead:0,panel:null,status:'Connecting...',abort:new AbortController()};
  const b=button();
  if(b){b.dataset.spot=SPOTS[game]||'top-right';b.classList.remove('has-unread');b.setAttribute('aria-expanded','false');}
  void connect(c);
}
export function hideMatchChat(){
  const c=current;if(!c?.panel)return;
  c.panel.panel.remove();c.panel=null;
  paintButton(c);
}
export function openMatchChat(id,owner,kind='turn',game=null){
  if(!owner||getSession()?.user?.id!==owner)return;
  watchMatchChat(id,owner,kind,game);
  const c=current;
  if(!c||c.id!==id||c.kind!==kind)return;
  showPanel(c);
}
export function toggleMatchChat(id,owner,kind='turn',game=null){
  if(current?.id===id&&current?.kind===kind&&valid(current)&&current.panel){hideMatchChat();return;}
  openMatchChat(id,owner,kind,game);
}
globalThis.window?.addEventListener('bored:identity',()=>{if(current&&!valid(current))closeMatchChat();});
