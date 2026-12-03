import './dialogs.js';
import {showMentionToast} from './record-toast.js';
import {chatUnread,chatReadThrough} from './chat-unread.js';
import {isChatShortcut} from './chat-shortcut.js';
import {addMedal} from './invites.js';
import {PRESENCE_ORIGIN} from './presence-endpoint.js';
import {freshSession,hasIdentity,getSession} from './backend.js';
import {chatClosed,chatHoursChangeIn,CHAT_HOURS} from './chat-hours.js';
const origin=(()=>{try{const u=new URL(PRESENCE_ORIGIN);return u.protocol==='https:'&&u.hostname.endsWith('.onrender.com')&&!u.username&&!u.password&&!u.port&&u.pathname==='/'&&!u.search&&!u.hash?u.origin:'';}catch{return '';}})();
const $=id=>document.getElementById(id);
const button=$('bored-chat-toggle'),panel=$('bored-chat'),close=$('bored-chat-close'),list=$('bored-chat-list'),form=$('bored-chat-form'),input=$('bored-chat-input'),send=$('bored-chat-send'),status=$('bored-chat-status'),wire=$('bored-chat-wire'),replyBar=$('bored-chat-reply'),adminBar=$('bored-chat-admin');
if(button&&panel&&origin&&location.hostname==='bassdrum4.github.io'&&/^\/bored(?:\/|$)/.test(location.pathname))mount();
function mount(){
  let opened=false,controller=null,cursor='',mode='sse',transport='',transportNote='',messages=new Map(),retry=null,failures=0,admin=false,enabled=false,negotiated=false,checkedAt=0,statusFailures=0,replyTo=null,posting=false,generation=0;
  let used=false,quiet=false,idleTimer=null,probeTimer=null,pendingSend=null,sendTimer=null;
  let mentionAccount=null,latestMention='',seenMention='',latestReport='',seenReport='',ownAuthor='';
  let chatAccount,chatMarkers=[],chatSeen=0;
  let hoursClosed=false,hoursTimer=null,focusRequested=false;
  const gameButton=$('game-chat-toggle'),menuToggle=$('menu-toggle'),frame=$('frame'),home=panel.parentElement;
  function placePanel(){
    const full=document.fullscreenElement||document.webkitFullscreenElement;
    const parent=full&&full!==frame?full:home;
    if(panel.parentElement!==parent)parent.append(panel);
  }
  document.addEventListener('fullscreenchange',placePanel);
  document.addEventListener('webkitfullscreenchange',placePanel);
  function paintMention(unread){
    const report=Boolean(latestReport&&latestReport!==seenReport);
    const general=chatUnread(chatMarkers,chatSeen,ownAuthor);
    const hasUnread=!hoursClosed&&(unread||report||general);
    for(const el of [button,gameButton,menuToggle])el?.classList.toggle('has-mention',hasUnread);
    const label=hoursClosed?'Chat opens at '+CHAT_HOURS.opensAt:report?'Chat, unread moderation report':unread?'Chat, unread reply or mention':general?'Chat, unread messages':'Chat';
    button.setAttribute('aria-label',label);
    gameButton?.setAttribute('aria-label',label);
  }
  function syncHours(){
    clearTimeout(hoursTimer);
    hoursClosed=chatClosed();
    button.hidden=false;button.disabled=hoursClosed;
    button.title=hoursClosed?'Chat opens at '+CHAT_HOURS.opensAt:'Chat (Ctrl+B)';
    if(gameButton){gameButton.hidden=false;gameButton.disabled=hoursClosed;gameButton.title=button.title;}
    if(hoursClosed&&opened)setOpen(false,{focus:false});
    paintMention(latestMention!==seenMention);paintWire();
    hoursTimer=setTimeout(syncHours,chatHoursChangeIn());
    if(hoursClosed)pause('closed','Chat is outside its open hours, so no stream is held.');
    else if(document.hidden)pause('paused','The tab is hidden, so the chat stream is released until it comes back.');
    else resume();
  }
  function receiveReport(marker){if(typeof marker!=='string')return;latestReport=marker;paintMention(latestMention!==seenMention);if(opened&&admin)renderAdmin();}
  function clearReport(marker){if(!mentionAccount||!marker)return;seenReport=marker;try{localStorage.setItem('bored.chat.report.seen.'+mentionAccount,seenReport);}catch{}paintMention(latestMention!==seenMention);}
  const chatSeenKey=()=> 'bored.chat.messages.seen.'+(chatAccount||'guest');
  function markChatRead(items=chatMarkers){
    const next=chatReadThrough(items,chatSeen);
    if(next!==chatSeen){chatSeen=next;try{localStorage.setItem(chatSeenKey(),String(chatSeen));}catch{}}
    paintMention(latestMention!==seenMention);
  }
  function syncMentionAccount(){
    const id=hasIdentity()?getSession()?.user?.id:null;
    if(id!==chatAccount){chatAccount=id;chatMarkers=[];chatSeen=0;try{chatSeen=Number(localStorage.getItem(chatSeenKey()))||0;}catch{}}
    if(id===mentionAccount)return;
    mentionAccount=id;latestMention='';seenMention='';latestReport='';seenReport='';ownAuthor='';
    try{if(id){seenMention=localStorage.getItem('bored.chat.mention.seen.'+id)||'';seenReport=localStorage.getItem('bored.chat.report.seen.'+id)||'';}}catch{}
    paintMention(false);
  }
  function clearMention(){
    if(!mentionAccount||!latestMention)return;
    seenMention=latestMention;
    try{localStorage.setItem('bored.chat.mention.seen.'+mentionAccount,seenMention);}catch{}
    paintMention(false);
  }
  window.addEventListener('bored:chat-messages',e=>{
    syncMentionAccount();
    if(e.detail?.account!==chatAccount||!Array.isArray(e.detail.markers))return;
    chatMarkers=e.detail.markers;
    if(opened&&!document.hidden)markChatRead();else paintMention(latestMention!==seenMention);
  });
  syncMentionAccount();
  syncHours();
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden)pause(hoursClosed?'closed':'paused',hoursClosed?'Chat is outside its open hours, so no stream is held.':'The tab is hidden, so the chat stream is released until it comes back.');
    else{if(opened){markChatRead();markChatRead(messages.values());}mode='sse';syncHours();}
  });
  window.addEventListener('bored:chat-mention',e=>{
    syncMentionAccount();
    if(!mentionAccount||e.detail?.account!==mentionAccount||typeof e.detail.mention!=='string')return;
    const {mention,detail}=e.detail;
    if(!opened&&!chatClosed()&&mention!==latestMention&&mention!==seenMention&&detail?.id===mention)showMentionToast(detail,()=>{if(mentionAccount===e.detail.account)openFromMention(detail);});
    latestMention=mention;
    if(opened)clearMention();else paintMention(latestMention!==seenMention);
  });
  window.addEventListener('bored:chat-report',e=>{syncMentionAccount();if(mentionAccount&&e.detail?.account===mentionAccount)receiveReport(e.detail.report);});
  window.addEventListener('storage',e=>{
    if(e.key===chatSeenKey()){chatSeen=Math.max(chatSeen,Number(e.newValue)||0);paintMention(latestMention!==seenMention);}
    if(mentionAccount&&e.key==='bored.chat.report.seen.'+mentionAccount){seenReport=e.newValue||'';paintMention(latestMention!==seenMention);if(opened&&admin)renderAdmin();}
    if(mentionAccount&&e.key==='bored.chat.mention.seen.'+mentionAccount){seenMention=e.newValue||'';paintMention(Boolean(latestMention&&latestMention!==seenMention));}
  });
  let roster=[],choices=[],selected=0,activeMention=null;
  const suggestions=document.createElement('div');
  suggestions.id='bored-chat-mentions';suggestions.className='bored-chat-mentions';suggestions.hidden=true;suggestions.setAttribute('role','listbox');suggestions.setAttribute('aria-label','Mention players');form.append(suggestions);
  input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',suggestions.id);input.setAttribute('aria-expanded','false');
  const normalize=s=>s.normalize('NFKC').toLowerCase();
  function hideSuggestions(){suggestions.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');choices=[];activeMention=null;}
  function paintSuggestions(){
    suggestions.replaceChildren();
    choices.forEach((name,i)=>{
      const option=document.createElement('div');option.id='bored-chat-option-'+i;option.setAttribute('role','option');option.setAttribute('aria-selected',String(i===selected));option.textContent='@'+name;addMedal(option,name);
      option.addEventListener('pointerdown',e=>e.preventDefault());option.addEventListener('click',()=>chooseMention(i));suggestions.append(option);
    });
    suggestions.hidden=!choices.length;input.setAttribute('aria-expanded',String(!!choices.length));
    if(choices.length){input.setAttribute('aria-activedescendant','bored-chat-option-'+selected);suggestions.children[selected]?.scrollIntoView({block:'nearest'});}else input.removeAttribute('aria-activedescendant');
  }
  function refreshSuggestions(){
    if(input.disabled||document.activeElement!==input){hideSuggestions();return;}
    const end=input.selectionStart??input.value.length,before=input.value.slice(0,end),at=before.lastIndexOf('@');
    if(at<0||/[\p{L}\p{N}_@]/u.test(before.slice(0,at).slice(-1))||/[\n,;!?]/.test(before.slice(at+1))){hideSuggestions();return;}
    const q=normalize(before.slice(at+1));
    choices=[...new Set(roster)].filter(n=>normalize(n).includes(q)).sort((a,b)=>Number(!normalize(a).startsWith(q))-Number(!normalize(b).startsWith(q))||a.localeCompare(b));
    activeMention={at,end};selected=0;paintSuggestions();
  }
  function chooseMention(i){
    if(!activeMention||!choices[i])return;
    const {at,end}=activeMention;
    const replacement='@'+choices[i]+' ';
    if(input.value.length-(end-at)+replacement.length>input.maxLength){hideSuggestions();return;}
    input.setRangeText(replacement,at,end,'end');hideSuggestions();input.focus();
  }
  function setRoster(names){roster=Array.isArray(names)?names.filter(n=>typeof n==='string'&&n.length>0&&n.length<=160):[];if(!suggestions.hidden||document.activeElement===input)refreshSuggestions();}
  // The roster outlives the panel: presence only names people while chat is watching, so the
  // last snapshot is what makes the mention list work on the next open instead of staying empty.
  window.addEventListener('bored:chat-roster',e=>{if(e.detail?.account===mentionAccount)setRoster(e.detail.names);});
  for(const event of ['input','click','keyup'])input.addEventListener(event,e=>{
    if(event==='input'&&pendingSend&&!posting&&input.value.trim()!==pendingSend.text){dropQueued();notice('Message not sent. It is still in the box.');}
    if(event!=='keyup'||!['ArrowDown','ArrowUp','Enter','Tab','Escape'].includes(e.key))refreshSuggestions();
  });
  input.addEventListener('blur',()=>hideSuggestions());
  input.addEventListener('keydown',e=>{
    if(suggestions.hidden)return;
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();selected=(selected+choices.length+(e.key==='ArrowDown'?1:-1))%choices.length;paintSuggestions();}
    else if(e.key==='Enter'||e.key==='Tab'){e.preventDefault();chooseMention(selected);}
    else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();hideSuggestions();}
  });
  function renderMessageText(body,text){
    const names=[...new Set([...roster,...Array.from(messages.values(),m=>m.handle)])].sort((a,b)=>b.length-a.length);
    let start=0;
    for(let i=0;i<text.length;i++){
      if(text[i]!=='@'||/[\p{L}\p{N}_@]/u.test(text.slice(0,i).slice(-1)))continue;
      const rest=text.slice(i+1);
      const name=names.find(n=>normalize(rest.slice(0,n.length))===normalize(n)&&!/[\p{L}\p{N}_]/u.test(rest.slice(n.length,n.length+1)));
      const length=name?.length||rest.match(/^[\p{L}\p{N}_-]+/u)?.[0].length||0;
      if(!length)continue;
      body.append(document.createTextNode(text.slice(start,i)));
      const span=document.createElement('span');span.className='bored-chat-mention';span.textContent=text.slice(i,i+1+length);if(name)addMedal(span,name);body.append(span);i+=length;start=i+1;
    }
    body.append(document.createTextNode(text.slice(start)));
  }
  function notice(text){status.textContent=text;}
  function updateForm(){input.disabled=send.disabled=!opened||!enabled||!hasIdentity()||posting;input.placeholder=hasIdentity()?'Say something…':'Sign in to send messages';if(focusRequested&&!input.disabled){focusRequested=false;input.focus();}}
  async function token(){return hasIdentity()?(await freshSession())?.access_token:null;}
  async function post(body,signal){
    const r=await fetch(origin+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal});
    if(!r.ok){let error='Chat is unavailable.';try{error=(await r.json()).error||error;}catch{}const err=Error(error);err.status=r.status;throw err;}
    return r;
  }
  function action(label,handler){const b=document.createElement('button');b.type='button';b.textContent=label;b.addEventListener('click',handler);return b;}
  function setReply(m){replyTo=m;replyBar.replaceChildren();replyBar.hidden=!m;if(m){const s=document.createElement('span');s.textContent='Replying to '+m.handle;addMedal(s,m.handle);replyBar.append(s,action('Cancel',()=>setReply(null)));input.focus();}}
  async function command(payload,success){try{const jwt=await token();if(!jwt)throw Error('Sign in first.');const r=await post({...payload,jwt},AbortSignal.timeout(12000));const result=await r.json();if(success)success(result);else notice('Done.');}catch(e){notice(e.message);}}
  function draw(){
    const follow=list.scrollHeight-list.scrollTop-list.clientHeight<90;
    const frag=document.createDocumentFragment(),now=Date.now();let previous=null;
    for(const [id,m] of messages){
      if(m.at<now-86400000){messages.delete(id);continue;}
      const grouped=previous&&previous.author===m.author&&!m.reply&&m.at-previous.at>=0&&m.at-previous.at<=120000;
      const row=document.createElement('article');row.className='bored-chat-message'+(grouped?' is-grouped':'');
      previous=m;
      const head=document.createElement('div');head.className='bored-chat-meta';
      const name=document.createElement('strong');name.textContent=m.handle;addMedal(name,m.handle);
      const time=document.createElement('time');time.dateTime=new Date(m.at).toISOString();time.textContent=new Date(m.at).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
      if(!grouped)head.append(name);head.append(time);
      if(m.reply){const q=document.createElement('small');q.textContent='↳ '+m.reply.handle;addMedal(q,m.reply.handle);row.append(q);}
      const body=document.createElement('p');renderMessageText(body,m.text);
      const menu=document.createElement('details');menu.className='bored-chat-menu';const summary=document.createElement('summary');summary.textContent='···';summary.setAttribute('aria-label','Message options');menu.append(summary);
      if(hasIdentity()){menu.append(action('Reply',()=>{menu.open=false;setReply(m);}),action('Report',async()=>{menu.open=false;if(await BoredDialogs.confirm('Report this message to Bored moderators?'))void command({mode:'report',id:m.id},()=>notice('Report submitted.'));}));}
      if(hasIdentity()&&ownAuthor&&m.author===ownAuthor)menu.append(action('Delete my message',()=>{menu.open=false;void command({mode:'delete',id:m.id});}));
      if(admin){menu.append(action('Delete',()=>void command({mode:'admin',action:'delete',id:m.id})),action('Mute 10 min',()=>void command({mode:'admin',action:'ban',id:m.id,seconds:600})),action('Ban 24h',()=>void command({mode:'admin',action:'ban',id:m.id,seconds:86400})));}
      if(hasIdentity()||admin)head.append(menu);row.append(head,body);frag.append(row);
    }
    list.replaceChildren(frag);if(follow)list.scrollTop=list.scrollHeight;
  }
  function renderAdmin(){
    adminBar.hidden=!admin;adminBar.replaceChildren();if(!admin)return;
    const readout=document.createElement('span');readout.className='bored-chat-transport';readout.textContent='Live: '+(transport||'connecting');readout.title=transportNote||'How this chat is connected right now: Server-Sent Events, long polling, or polling.';
    adminBar.append(readout,action(enabled?'Disable chat':'Enable chat',()=>void command({mode:'admin',action:'enable',enabled:!enabled},()=>{restart();})),
      action(latestReport&&latestReport!==seenReport?'Reports •':'Reports',()=>{const reviewing=latestReport;void command({mode:'admin',action:'reports'},result=>{
        const section=document.createElement('div');section.className='bored-chat-reports';
        for(const r of result.reports||[]){const item=document.createElement('p');item.textContent=r.handle+': '+r.message+' — '+new Date(r.created_at).toLocaleString();addMedal(item,r.handle);item.append(action('Ban 24h',()=>void command({mode:'admin',action:'ban',user:r.author,seconds:86400})),action('Unban',()=>void command({mode:'admin',action:'unban',user:r.author})));section.append(item);}
        panel.querySelectorAll('.bored-chat-reports').forEach(el=>el.remove());
        if(!section.childNodes.length)section.textContent='No reports.';section.prepend(action('Close reports',()=>section.remove()));list.before(section);clearReport(reviewing);renderAdmin();
      });}));
  }
  function accept(f){
    if(f.t==='idle'||f.t==='renew')return;
    if(f.t!=='chat'||typeof f.cursor!=='string')throw Error('Chat connection interrupted.');
    cursor=f.cursor;enabled=f.enabled===true;
    if(!enabled){messages.clear();notice('Chat is disabled.');setWire('off','Chat is switched off by an administrator.');cancel();}
    else{
      if(f.reset){messages.clear();for(const m of f.messages||[])messages.set(m.id,m);}
      for(const e of f.events||[]){if(e.type==='message')messages.set(e.message.id,e.message);else if(e.type==='delete')messages.delete(e.id);}
      while(messages.size>200)messages.delete(messages.keys().next().value);
      notice('');
    }
    if(opened){draw();if(!document.hidden)markChatRead(messages.values());}updateForm();renderAdmin();
    if(pendingSend&&!posting&&!sendTimer)scheduleSend(0);
  }
  function cancel(){clearTimeout(retry);retry=null;controller?.abort();controller=null;}
  // Non-admins get one quiet line when the connection is not simply working, instead of the
  // admin-only transport readout.
  function paintWire(){
    if(!wire)return;
    const text=!opened||admin||hoursClosed?'':
      transport==='server busy'?'Chat is busy. Reconnecting shortly.':
      transport==='off'?'Chat is disabled.':
      transport==='closed'?'Chat is closed.':
      transport==='Polling'?'Slow connection. Messages may arrive late.':'';
    wire.textContent=text;wire.hidden=!text;
  }
  function setWire(label,note){if(transport===label&&transportNote===(note||''))return;transport=label;transportNote=note||'';if(admin)renderAdmin();paintWire();}
  // One stream per page, not per panel: it runs while chat is open, the server says chat is on,
  // and the tab is visible. Hidden tabs release their slot so the server's peer and per-IP caps
  // are spent on people who are actually looking at the arcade.
  // A page that never opens chat holds no slot; a closed panel keeps its stream for a few
  // minutes and then releases it. Admins keep theirs so report alerts still arrive.
  function wanted(){return negotiated&&enabled&&!hoursClosed&&!document.hidden&&(admin||opened||(used&&!quiet));}
  function pause(label,note){generation++;cancel();clearTimeout(probeTimer);probeTimer=null;if(label)setWire(label,note);}
  // A room that is off or outside its hours is re-checked slowly, so an admin re-enabling chat
  // is noticed without a reload and a tab that got a 403 can come back by itself.
  function probe(delay=60000+Math.random()*60000){
    clearTimeout(probeTimer);probeTimer=null;
    if(hoursClosed||document.hidden)return;
    probeTimer=setTimeout(()=>{probeTimer=null;if(!controller&&!hoursClosed&&!document.hidden)void restart();},delay);
  }
  function planIdle(){
    clearTimeout(idleTimer);idleTimer=null;
    if(opened||!used||admin)return;
    idleTimer=setTimeout(()=>{idleTimer=null;if(opened||!used||admin||hoursClosed||document.hidden)return;quiet=true;pause(null);},180000);
  }
  function resume(){
    if(controller||retry||hoursClosed||document.hidden)return;
    if(!negotiated||(!enabled&&Date.now()-checkedAt>120000)){void restart();return;}
    if(!wanted())return;
    if(enabled){setWire('');void connect();}
  }
  async function connect(){
    if(!wanted()||controller)return;
    const g=generation,c=new AbortController();controller=c;let timer,renew=false,failed=false,busy=false;
    const active=()=>wanted()&&generation===g&&controller===c;
    const arm=ms=>{clearTimeout(timer);timer=setTimeout(()=>c.abort(),ms);};
    try{
      arm(mode==='sse'?30000:40000);
      const started=Date.now();
      const r=await post({mode,cursor},c.signal);
      if(!active())return;
      if(mode==='poll'){const f=await r.json();if(!active())return;setWire(f.t==='idle'&&Date.now()-started<5000?'Polling':'Long polling');accept(f);failures=0;}
      else{
        if(!r.body||!r.headers.get('content-type')?.includes('text/event-stream'))throw Error('Streaming unavailable');
        setWire('SSE');
        const reader=r.body.getReader(),decoder=new TextDecoder();let buffer='';
        while(active()){
          const {done,value}=await reader.read();if(done)break;
          if(!active())break;buffer+=decoder.decode(value,{stream:true});if(buffer.length>262144)throw Error('Oversized response');
          let i;while((i=buffer.indexOf('\n\n'))>=0){const part=buffer.slice(0,i);buffer=buffer.slice(i+2);if(part.startsWith(':')){arm(45000);continue;}if(!part.startsWith('data: '))continue;
            const f=JSON.parse(part.slice(6));if(f.t==='renew'){renew=true;break;}accept(f);failures=0;arm(45000);
          }if(renew)break;
        }
        if(!renew&&active())throw Error('Stream disconnected.');
      }
    }catch(e){
      if(!active())return;
      if(e?.status===403){enabled=false;negotiated=false;updateForm();setWire('off','Chat is switched off by an administrator or outside its open hours.');if(opened)notice('Chat is disabled.');probe();return;}
      if(e?.status===429){busy=true;setWire('server busy','The chat server is at its connection limit, so this stream waits for a free slot instead of queueing more requests.');if(opened)notice('Chat is busy. Retrying shortly.');}
      else{failed=true;failures++;mode='poll';setWire('','Chat lost its connection and is retrying on the fallback transport.');if(opened)notice(failures>2?'Chat reconnecting…':e.message);}
    }
    finally{
      clearTimeout(timer);
      if(controller===c){
        controller=null;c.abort();
        if(generation===g&&wanted()){
          // Renewals get a little jitter so a roomful of tabs does not reconnect in lockstep;
          // a full server is left alone for a minute rather than hammered.
          const delay=busy?60000+Math.random()*60000:failed?400+Math.random()*Math.min(1000*2**failures,30000):renew?Math.random()*1200:0;
          retry=setTimeout(()=>{retry=null;void connect();},delay);
        }
      }
    }
  }
  async function restart(){
    if(hoursClosed)return;
    const g=++generation;cancel();enabled=false;admin=false;updateForm();if(opened)notice('Connecting…');
    try{const jwt=await token();const r=await post({mode:'status',jwt},AbortSignal.timeout(30000));const s=await r.json();if(g!==generation)return;
      negotiated=true;checkedAt=Date.now();statusFailures=0;clearTimeout(probeTimer);probeTimer=null;
      enabled=s.enabled===true;admin=s.admin===true;ownAuthor=typeof s.author==='string'?s.author:'';if(admin)receiveReport(s.report);else latestReport='';paintMention(latestMention!==seenMention);if(Array.isArray(s.names))setRoster(s.names);renderAdmin();updateForm();paintWire();
      if(enabled){if(wanted())void connect();}
      else{
        setWire(s.hours===true?'closed':'off',s.hours===true?'Chat is outside its open hours, so no stream is held.':'Chat is switched off by an administrator.');
        if(opened)notice(s.hours===true?'Chat opens at '+CHAT_HOURS.opensAt:'Chat is disabled.');
        if(s.hours!==true)probe();
      }
    }catch(e){
      if(g!==generation)return;
      checkedAt=Date.now();statusFailures++;
      if(opened)notice(e.message);
      setWire('','Chat could not check whether it is open; retrying.');
      if(statusFailures<5&&!hoursClosed&&!document.hidden)retry=setTimeout(()=>{retry=null;if(!controller)void restart();},Math.min(15000*2**(statusFailures-1),120000)+Math.random()*10000);
    }
  }
  function setOpen(value,{focus=true}={}){
    if(value&&chatClosed())return;
    if(value===opened){if(value&&focus){focusRequested=true;updateForm();}return;}
    opened=value;
    if(value){placePanel();if(document.pointerLockElement)document.exitPointerLock?.();}
    panel.hidden=!value;window.dispatchEvent(new CustomEvent('bored:chat-open',{detail:value}));
    for(const el of [button,gameButton])el?.setAttribute('aria-expanded',String(value));
    if(value){
      used=true;quiet=false;clearTimeout(idleTimer);idleTimer=null;
      clearMention();markChatRead();markChatRead(messages.values());focusRequested=focus;draw();updateForm();paintWire();
      if(retry){clearTimeout(retry);retry=null;}
      if(!controller)resume();
      if(input.disabled)close.focus();
    }else{
      focusRequested=false;hideSuggestions();updateForm();paintWire();planIdle();setReply(null);
      panel.querySelectorAll('.bored-chat-reports').forEach(el=>el.remove());
      if(focus){if(document.body.classList.contains('playing'))frame?.focus();else button.focus();}
    }
  }
  function toggleChat(){if(!chatClosed())setOpen(!opened);}
  function openFromMention(detail){
    if(chatClosed())return;
    setOpen(true);
    if(hasIdentity())setReply({id:detail.id,handle:detail.handle});
  }
  button.hidden=false;button.addEventListener('click',toggleChat);close.addEventListener('click',()=>setOpen(false));
  gameButton?.addEventListener('click',()=>{const menu=$('player-actions');if(menu&&!menu.hidden)menuToggle?.click();toggleChat();});
  window.addEventListener('bored:chat-toggle',toggleChat);
  window.addEventListener('keydown',e=>{if(!isChatShortcut(e)||e.target?.closest?.('dialog[open]')||chatClosed())return;e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)toggleChat();},true);
  panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);}});
  // A message that cannot go out yet — a full server, a dropped connection — stays in the box
  // and retries instead of disappearing. Editing the text takes the decision back.
  function scheduleSend(wait){clearTimeout(sendTimer);sendTimer=setTimeout(()=>{sendTimer=null;void flushSend();},wait);}
  function dropQueued(){clearTimeout(sendTimer);sendTimer=null;pendingSend=null;}
  async function flushSend(){
    const job=pendingSend;
    if(!job||posting||!enabled||!hasIdentity())return;
    posting=true;updateForm();
    try{
      const jwt=await token();if(!jwt)throw Error('Sign in first.');
      await post({mode:'send',jwt,text:job.text,reply:job.reply},AbortSignal.timeout(15000));
      if(pendingSend===job){
        pendingSend=null;notice('');
        if(input.value.trim()===job.text){input.value='';hideSuggestions();setReply(null);}
      }
    }catch(err){
      if(pendingSend!==job)return;
      const retryable=!err?.status||err.status===429||err.status>=500;
      job.attempts++;
      if(retryable&&job.attempts<=5){
        const wait=Math.min(4000*2**(job.attempts-1),60000)+Math.random()*2000;
        notice('Message not sent yet. Retrying in '+Math.max(1,Math.round(wait/1000))+'s.');scheduleSend(wait);
      }else{pendingSend=null;notice(err.message||'Message not sent.');}
    }finally{posting=false;updateForm();if(opened&&!pendingSend)input.focus();}
  }
  form.addEventListener('submit',e=>{
    e.preventDefault();if(posting||!enabled||!hasIdentity())return;
    const text=input.value.trim();if(!text)return;
    pendingSend={text,reply:replyTo?.id,attempts:0};scheduleSend(0);
  });
  window.addEventListener('bored:identity',()=>{syncMentionAccount();setRoster([]);hideSuggestions();setReply(null);dropQueued();messages.clear();cursor='';if(!chatClosed())void restart();});
  window.addEventListener('pagehide',()=>{clearTimeout(hoursTimer);clearTimeout(idleTimer);clearTimeout(probeTimer);dropQueued();cancel();opened=false;generation++;panel.hidden=true;button.setAttribute('aria-expanded','false');});
  window.addEventListener('pageshow',e=>{if(e.persisted)syncHours();});
}
