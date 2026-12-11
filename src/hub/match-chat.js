import { readStored, writeStored } from './store.js';
import { isChatShortcut } from './chat-shortcut.js';
import { FIREBASE_CONFIG, FIREBASE_SDK } from './presence-firebase-config.js';
import { ANON_TOKEN, freshSession, getSession } from './backend.js';
const URL='https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/firebase-match-chat-token';
let sdkPromise;
const loadSDK=()=>sdkPromise||=(Promise.all(['firebase-app.js','firebase-auth.js','firebase-firestore.js'].map(name=>import(/* @vite-ignore */ FIREBASE_SDK+name))).then(parts=>Object.assign({},...parts)).catch(e=>{sdkPromise=null;throw e;}));
const valid=c=>session===c&&getSession()?.user?.id===c.owner;
async function command(c,action,args={}){
  const account=await freshSession();
  if(!valid(c)||account?.user?.id!==c.owner)throw Error('Sign in first.');
  const r=await fetch(URL,{method:'POST',headers:{apikey:ANON_TOKEN,Authorization:'Bearer '+account.access_token,'Content-Type':'application/json'},body:JSON.stringify({id:c.id,kind:c.kind,action,...args}),signal:c.abort.signal,cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(!r.ok)throw Error(data?.error||'Chat unavailable. Please try again.');
  return data;
}
async function authorize(c){
  const t=await command(c,'ticket');
  if(!valid(c))return;
  if(t.room!==c.kind+'_'+c.id.toLowerCase()||typeof t.token!=='string'||!/^c_[a-f0-9]{64}$/.test(t.uid)||!Number.isFinite(t.expires))throw Error('Invalid match ticket.');
  await c.sdk.signInWithCustomToken(c.auth,t.token);
  if(!valid(c))return;
  c.uid=t.uid;c.admin=t.admin===true;c.muted=t.muted===true;c.ready=true;c.error='';
  clearTimeout(c.timer);
  c.timer=setTimeout(()=>void authorize(c).catch(e=>fail(c,e)),Math.max(1000,t.expires-Date.now()-60000));
  render(c);
}
function fail(c,e){if(valid(c)){c.ready=false;c.error=e?.message||'Chat unavailable.';c.off?.();c.off=null;render(c);}}
async function connect(c){
  if(c.connecting||c.off)return;
  c.connecting=true;
  try{
    c.sdk=await loadSDK();if(!valid(c))return;
    c.app=c.sdk.initializeApp(FIREBASE_CONFIG,'match-chat-'+crypto.randomUUID());
    c.auth=c.sdk.initializeAuth(c.app,{persistence:c.sdk.inMemoryPersistence});
    await authorize(c);if(!valid(c))return;
    c.db=c.sdk.initializeFirestore(c.app,{experimentalForceLongPolling:true});
    const ref=c.sdk.doc(c.db,'matchChats',c.kind+'_'+c.id.toLowerCase());
    c.off=c.sdk.onSnapshot(ref,{includeMetadataChanges:true},snap=>{
      if(!valid(c))return;
      receiveMessages(c,snap);
    },e=>fail(c,e));
  }catch(e){fail(c,e);}finally{c.connecting=false;}
}


// Firestore is read-only in the browser; moderation and writes happen server-side.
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
let session=null;
const button=()=>document.getElementById('match-chat-open');
const draftKey=id=>'bored.matchChat.draft.'+id;
const readKey=id=>'bored.matchChat.read.'+id;
// A message is shown at once and kept in a saved outbox until the server takes
// it. Closing the game, or reloading the page, does not lose it.
const OUTBOX='bored.matchChat.outbox';
const MAX_QUEUE=20;
const MAX_FAILS=5;
const RETRY_MS=[3000,8000,15000,30000];
let retryTimer=null,retryStep=0,flushing=false;
const outbox=()=>{const all=readStored(OUTBOX,{});return all&&typeof all==='object'&&!Array.isArray(all)?all:{};};
const accountId=()=>getSession()?.user?.id;
const hasOutbox=(owner=accountId())=>Boolean(owner)&&Object.values(outbox()).some(list=>Array.isArray(list)&&list.some(e=>e?.owner===owner));
function saveOutbox(id,list){
  const all=outbox(),kept=(Array.isArray(list)?list:[]).filter(e=>e&&typeof e.key==='string'&&typeof e.kind==='string'&&typeof e.owner==='string'&&typeof e.text==='string'&&Number.isFinite(e.at)&&e.at>Date.now()-86400000);
  if(kept.length)all[id]=kept.slice(-MAX_QUEUE);else delete all[id];
  writeStored(OUTBOX,all);
}
// The outbox owns its own request: it must finish even after the panel is gone.
async function deliver(entry){
  const account=await freshSession();
  if(accountId()!==entry.owner||account?.user?.id!==entry.owner)return false;
  const r=await fetch(URL,{method:'POST',headers:{apikey:ANON_TOKEN,Authorization:'Bearer '+account.access_token,'Content-Type':'application/json'},body:JSON.stringify({id:entry.id,kind:entry.kind,action:'send',text:entry.text,sendKey:entry.key}),cache:'no-store'});
  const data=await r.json().catch(()=>null);
  if(r.ok&&typeof data?.id==='string')return data.id;
  const error=Error(data?.error||'Chat unavailable. Please try again.');error.status=r.status;throw error;
}
function settle(id,entry,state,error,serverId){
  const c=session;
  if(!c||c.id!==id||c.owner!==entry.owner)return;
  const {key}=entry;
  const item=c.queue.find(x=>x.key===key);
  if(item){if(state==='sent'){item.state='sent';item.sentAt=Date.now();item.serverId=serverId;settleQueue(c);}else c.queue=c.queue.filter(x=>x.key!==key);}
  if(error)c.error=error.message||'Chat unavailable.';
  if(valid(c))render(c);
}
function scheduleFlush(){
  clearTimeout(retryTimer);retryTimer=null;
  if(!hasOutbox()){retryStep=0;return;}
  const wait=RETRY_MS[Math.min(retryStep,RETRY_MS.length-1)];retryStep++;
  retryTimer=setTimeout(()=>{retryTimer=null;if(hasOutbox())void flushOutbox();},wait);
}
const queued=id=>Array.isArray(outbox()[id])?outbox()[id]:[];
// One message at a time and in order. A message that cannot go yet stops only
// its own match, and the timer above tries again. Storage is re-read on every
// change so a message typed during a retry is never lost.
async function flushOutbox(){
  const owner=accountId();
  if(flushing||!hasOutbox(owner))return;
  flushing=true;
  let again=false;
  try{
    for(const id of Object.keys(outbox())){
      let blocked=false;
      for(const entry of [...queued(id)]){
        if(blocked||accountId()!==owner)break;
        if(entry?.owner!==owner)continue;
        try{
          const serverId=await deliver({...entry,id});
          if(!serverId){blocked=true;again=true;break;}
          saveOutbox(id,queued(id).filter(e=>e.key!==entry.key));settle(id,entry,'sent',null,serverId);
        }catch(e){
          if(accountId()!==owner){blocked=true;break;}
          const hard=e.status===400,client=e.status>=400&&e.status<500&&e.status!==429;
          if(hard||(client&&(entry.fails||0)+1>=MAX_FAILS)){
            saveOutbox(id,queued(id).filter(e=>e.key!==entry.key));settle(id,entry,'failed',e);
            continue;
          }
          if(client)saveOutbox(id,queued(id).map(e=>e.key===entry.key?{...e,fails:(entry.fails||0)+1}:e));
          const c=session;
          if(c&&c.id===id&&c.owner===owner&&valid(c)){c.error=e?.message||'Chat unavailable.';render(c);}
          blocked=true;again=true;
        }
      }
    }
  }finally{
    flushing=false;
    if(again&&accountId()===owner)scheduleFlush();
    else if(hasOutbox()){clearTimeout(retryTimer);retryTimer=setTimeout(()=>{retryTimer=null;void flushOutbox();},200);}
    else retryStep=0;
  }
}
const element=(tag,content,className)=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;if(className)n.className=className;return n;};
function messagesOf(value){
  if(!Array.isArray(value))return [];
  return value.filter(m=>m&&typeof m.id==='string'&&typeof m.uid==='string'&&typeof m.text==='string'&&typeof m.handle==='string'&&Number.isFinite(m.at)&&m.at>=Date.now()-86400000)
    .map(m=>({id:m.id,uid:m.uid,handle:m.handle,text:m.text,at:new Date(m.at).toISOString()}));
}
const latestAt=list=>list.reduce((at,m)=>(m.at>at?m.at:at),'');
const hasNews=c=>!!c&&!c.panel&&c.messages.some(m=>m.uid!==c.uid&&m.at>c.read);
// The white control turns red while the opponent has said something unread.
function paintButton(c){
  const b=button();if(!b)return;
  const news=hasNews(c);
  b.classList.toggle('has-unread',news);
  b.setAttribute('aria-expanded',c?.panel?'true':'false');
  b.setAttribute('aria-label',news?'Match chat, new message':'Match chat');
}
// Drop a sent row once the server copy reaches the snapshot.
function settleQueue(c){
  if(!c.queue.length)return;
  const now=Date.now(),own=c.messages.filter(m=>m.uid===c.uid);
  c.queue=c.queue.filter(item=>item.state!=='sent'||(now-item.sentAt<60000&&!own.some(m=>m.id===item.serverId)));
}
// Decide once on the first server snapshot; cached empty data is not evidence
// that the opponent has not sent anything. Later messages only light the button.
function receiveMessages(c,snap){
  c.messages=messagesOf(snap.data()?.messages);
  settleQueue(c);
  if(!snap.metadata.fromCache&&c.initialReadPending){
    c.initialReadPending=false;
    if(c.autoOpen&&hasNews(c))showPanel(c,{focus:false});
  }
  if(c.panel)markRead(c);
  render(c);paintButton(c);
}
function markRead(c){
  const at=latestAt(c.messages);
  if(!at||at<=c.read)return;
  c.read=at;
  writeStored(readKey(c.id),at);
}
function render(c){
  const p=c.panel;if(!p)return;
  p.list.replaceChildren();
  for(const m of c.messages){
    const row=element('div','','match-chat-message');
    const head=element('div','','match-chat-meta');
    head.append(element('strong',m.uid===c.uid?'You':m.handle),
      element('time',new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})));
    const action=(label,mode)=>{
      const b=element('button',label);b.type='button';b.onclick=async()=>{
        if(!valid(c)||!confirm(label+' this message?'))return;
        b.disabled=true;
        try{await command(c,mode,{messageId:m.id});if(valid(c)&&mode==='report')b.textContent='Reported';}
        catch(e){if(valid(c)){c.error=e.message;render(c);}}
      };head.append(b);
    };
    if(m.uid!==c.uid)action('Report','report');
    if(m.uid===c.uid||c.admin)action('Delete','delete');
    if(c.admin&&m.uid!==c.uid){action('Mute 10 min','mute');action('Ban 24h','ban');}
    row.append(head,element('p',m.text));p.list.append(row);
  }
  for(const item of c.queue){
    const row=element('div','','match-chat-message match-chat-queued');
    const head=element('div','','match-chat-meta');
    head.append(element('strong','You'),element('span',item.state==='sent'?'Sent':'Sending...'),
      element('time',new Date(item.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})));
    row.append(head,element('p',item.text));p.list.append(row);
  }
  if(!c.messages.length&&!c.queue.length)p.list.append(element('p','No messages yet.'));
  p.list.scrollTop=p.list.scrollHeight;
  p.input.disabled=!c.ready||c.muted;
  p.send.disabled=!c.ready||c.muted;
  p.note.textContent=c.error||(c.muted?'You are muted in chat.':c.ready?'Messages are moderated. No links or personal contact details.':'Connecting...');
}
function hidePanel(c){
  if(!c.panel)return;
  c.panel.panel.remove();c.panel=null;
  paintButton(c);
  // Closing hands the keyboard back to the game. Leaving focus on the control
  // made Space and Enter press it again, and the movement keys stopped moving.
  const game=document.getElementById('player'),frame=document.getElementById('frame');
  if(game?.hidden===false&&frame)frame.focus();
  else{const b=button();if(b&&!b.hidden)b.focus();}
}
function showPanel(c,{focus=true}={}){
  if(c.panel){if(focus)c.panel.input.focus();return;}
  c.autoOpen=false;
  const panel=element('aside');panel.id='match-chat';panel.setAttribute('aria-label','Match chat');
  panel.dataset.spot=SPOTS[c.game]||'top-right';
  // Escape closes this panel only; the game keeps its own Escape handling.
  panel.onkeydown=event=>{
    if(event.key!=='Escape'||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    event.preventDefault();event.stopPropagation();hidePanel(c);
  };
  const top=element('header');top.append(element('strong','Match chat'));
  const close=element('button','Close');close.type='button';close.onclick=()=>hidePanel(c);top.append(close);
  const list=element('div','','match-chat-list');list.setAttribute('role','log');list.setAttribute('aria-live','polite');
  const form=element('form','','match-chat-form');
  const input=element('textarea');input.className='match-chat-input';input.placeholder='Say something';input.setAttribute('aria-label','Message');
  input.maxLength=300;input.rows=2;input.value=c.draft||'';
  input.oninput=()=>{c.draft=input.value.slice(0,300);writeStored(draftKey(c.id),c.draft);};
  // Enter sends; Shift+Enter keeps the newline.
  input.onkeydown=event=>{
    if(event.key!=='Enter'||event.shiftKey||event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return;
    event.preventDefault();form.requestSubmit();
  };
  const note=element('p','','match-chat-note');
  const send=element('button','Send');send.type='submit';
  form.onsubmit=e=>{
    e.preventDefault();
    if(!valid(c)||!c.ready||c.muted)return;
    const text=input.value.trim();if(!text)return;
    const at=Date.now(),key=crypto.randomUUID();
    c.draft='';input.value='';writeStored(draftKey(c.id),'');
    c.error='';
    c.queue=[...c.queue,{key,text,at,state:'pending'}];
    const stored=outbox(),list=Array.isArray(stored[c.id])?stored[c.id]:[];
    saveOutbox(c.id,[...list,{key,id:c.id,kind:c.kind,owner:c.owner,text,at}]);
    render(c);
    void flushOutbox();
  };
  form.append(input,send,note);
  panel.append(top,list,form);
  c.panel={panel,list,input,note,send};
  const view=document.getElementById('player');
  (view&&!view.hidden?view:document.body).append(panel);
  markRead(c);
  render(c);paintButton(c);
  if(focus)input.focus();
  void connect(c);
}
export function armMatchChat(chat){
  if(!chat?.id)return null;
  if(session)closeMatchChat();
  const saved=outbox()[chat.id];
  const c=session={id:chat.id,owner:chat.owner,game:chat.game,kind:chat.kind||'turn',
    messages:[],queue:(Array.isArray(saved)?saved:[]).filter(e=>e&&e.owner===chat.owner&&typeof e.key==='string'&&typeof e.text==='string'&&Number.isFinite(e.at))
      .map(e=>({key:e.key,text:e.text,at:e.at,state:'pending'})),
    draft:readStored(draftKey(chat.id),''),
    read:readStored(readKey(chat.id),'')||'',panel:null,ready:false,
    autoOpen:chat.kind==='turn'&&chat.yourTurn===true,initialReadPending:true,abort:new AbortController()};
  const b=button();
  if(b)b.dataset.spot=SPOTS[c.game]||'top-right';
  paintButton(c);
  void connect(c);
  void flushOutbox();
  return c;
}
export function updateMatchChat(match){
  if(session?.id===match?.id&&match.status!=='active')closeMatchChat();
}
export function toggleMatchChat(){
  const c=session;if(!c)return;
  if(c.panel)hidePanel(c);else showPanel(c);
}
// Bored Together answers Ctrl+B itself, so the hub chat leaves the shortcut alone.
export function matchChatArmed(){return Boolean(session);}
export function matchChatOpen(){return Boolean(session?.panel);}
export function closeMatchChat(){
  const c=session;session=null;
  if(c){c.abort.abort();clearTimeout(c.timer);c.off?.();if(c.panel)c.panel.panel.remove();
    // The outbox keeps sending. It has its own request, so it outlives the panel.
    if(hasOutbox())void flushOutbox();
    if(c.app)void (async()=>{try{if(c.db)await c.sdk.terminate(c.db);}finally{await c.sdk.deleteApp(c.app);}})().catch(()=>{});
  }
  const b=button();
  if(b){b.classList.remove('has-unread');b.setAttribute('aria-expanded','false');b.setAttribute('aria-label','Match chat');}
}

globalThis.window?.addEventListener('bored:identity',()=>{if(session&&!valid(session))closeMatchChat();if(hasOutbox())void flushOutbox();});
// Unsent messages go out again on a reload, when the network returns and when
// the tab becomes visible. No match has to be open for this.
globalThis.window?.addEventListener('online',()=>{if(hasOutbox())void flushOutbox();});
globalThis.document?.addEventListener?.('visibilitychange',()=>{if(!globalThis.document.hidden&&hasOutbox())void flushOutbox();});
if(hasOutbox())void flushOutbox();
// Ctrl+B (Cmd+B on macOS) opens or closes the match chat. Every other key keeps
// its normal job in the game, and no other key opens the panel.
globalThis.window?.addEventListener('keydown',event=>{
  if(!session||!isChatShortcut(event)||event.target?.closest?.('dialog[open]'))return;
  event.preventDefault();event.stopImmediatePropagation();
  if(!event.repeat)toggleMatchChat();
},true);
