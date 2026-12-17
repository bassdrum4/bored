import { FIREBASE_CONFIG, FIREBASE_SDK, FIREBASE_PRESENCE_ENABLED } from './presence-firebase-config.js';
import { initialPreference, presencePaths, hideAccount, rosterView, replacePresence, presenceSessionId, PRESENCE_REFRESH_MS } from './presence-firebase-core.js';
import { ANON_TOKEN, backendReady, freshSession, getSession, hasIdentity } from './backend.js';
import { addMedal, loadMedals } from './invites.js';
import { readRaw, writeRaw } from './store.js';

const GUEST = 'guest';
const PREF = 'bored.presence.guest.visible';
const TOKEN_URL = 'https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/firebase-presence-token';
const id = () => hasIdentity() ? getSession()?.user?.id || GUEST : GUEST;
const pausedKey = owner => 'bored.presence.pending-hide.' + owner;

function liveSite() {
  return location.protocol === 'https:' && location.hostname === 'bassdrum4.github.io' &&
    /^\/bored(?:\/|$)/.test(location.pathname);
}
let sdkPromise;
function loadSDK() {
  if (!sdkPromise) sdkPromise = Promise.all([
    import(/* @vite-ignore */ FIREBASE_SDK + 'firebase-app.js'),
    import(/* @vite-ignore */ FIREBASE_SDK + 'firebase-auth.js'),
    import(/* @vite-ignore */ FIREBASE_SDK + 'firebase-database.js')
  ]).then(parts => {
    const sdk = Object.assign({}, ...parts);
    // The supported HTTPS transport also works on networks which block sockets.
    sdk.forceLongPolling();
    return sdk;
  }).catch(error => { sdkPromise = null; throw error; });
  return sdkPromise;
}
async function accountTicket(owner, signal) {
  const session = await freshSession();
  if (session?.user?.id !== owner || id() !== owner || !session.access_token) throw Error('Account changed');
  // This optional service must not trip backend.js's global outage state.
  const response = await fetch(TOKEN_URL, {
    method: 'POST', headers: { apikey: ANON_TOKEN, Authorization: 'Bearer ' + session.access_token,
      'Content-Type': 'application/json' }, body: '{}', cache: 'no-store', signal
  });
  if (!response.ok) throw Error('Presence authentication unavailable');
  const ticket = await response.json();
  if (typeof ticket.token !== 'string' || !/^a_[a-f0-9]{64}$/.test(ticket.uid) ||
      typeof ticket.handle !== 'string' || !ticket.handle.trim() || ticket.handle.length > 160 ||
      typeof ticket.visible !== 'boolean') throw Error('Invalid presence identity');
  return ticket;
}

export function mountFirebasePresence() {
  const $ = name => document.getElementById(name);
  const details=$('online-presence'), summary=$('online-summary'), list=$('online-names'),
    status=$('online-status'), panel=$('presence-settings-panel'), setting=$('presence-enabled'),
    note=$('presence-setting-status'), privacy=$('presence-privacy-note'), link=$('presence-settings-link');
  if (!details || !summary || !list || !status || !panel || !setting || !note || !privacy || !link) return;
  if (!FIREBASE_PRESENCE_ENABLED || !backendReady() || !liveSite()) return;
  details.hidden = panel.hidden = false;
  // main.js's stamped module graph can hold its own copy of invites.js, so the
  // medal maps it fills are not the ones this module's addMedal reads.
  void loadMedals().catch(()=>{});
  let context = null, owner = null, generation = 0, retry = 0, failures = 0;
  let teardown = Promise.resolve();
  let suspended = false, chatOpen = false, guestEnabled = readRaw(PREF) !== 'off';
  const current = c => !suspended && c === context && c.owner === id();
  function chatRoster(c,names=[]) {
    if (c?.owner !== GUEST) window.dispatchEvent(new CustomEvent('bored:chat-roster', {
      detail:{account:c?.owner,names}
    }));
  }
  function paint(c, message='') {
    list.replaceChildren();
    const enabled = c?.visible ?? (owner===GUEST ? guestEnabled : null);
    summary.textContent = enabled===false ? 'Appear offline' : 'Online';
    setting.checked = enabled===true;
    setting.disabled = owner!==GUEST && (!c?.prefReady || c.saving===true);
    privacy.firstChild.textContent = enabled===false ? 'Your online status is hidden. Turn it back on in ' :
      owner===GUEST ? 'Guests are counted anonymously. Turn this off in ' :
      'Your name is visible to other participating players. Turn this off in ';
    if (enabled===false) { status.textContent='You are hidden. Turn online status back on in Settings to see the list.'; return; }
    if (!c?.connected || c.accounts===undefined || c.guests===undefined || !enabled) {
      status.textContent=message || 'Connecting…'; return;
    }
    const view=rosterView(c.accounts,c.guests,c.names);
    summary.textContent=(view.accounts+view.guests)+' online';
    status.textContent=view.accounts+view.guests ? '' : 'Nobody is online right now.';
    const row=(value,cls='',handle=false)=>{
      const li=document.createElement('li');li.textContent=value;li.className=cls;
      if(handle)try{addMedal(li,value);}catch{}
      list.append(li);
    };
    if(c.owner!==GUEST && c.names!==undefined && details.open) {
      for(const name of view.names) row(name,'',true);
      const unknown=view.accounts-view.names.length;
      if(unknown>0)row(unknown+(unknown===1?' signed-in player':' signed-in players'));
    } else if(view.accounts) row(view.accounts+(view.accounts===1?' signed-in player':' signed-in players'));
    if(view.guests) row(view.guests+(view.guests===1?' boring person':' boring people'),'online-guests');
    if(chatOpen && c.owner!==GUEST && c.names!==undefined) chatRoster(c,view.names);
  }
  function clearRoster(c) {
    for(const off of c.rosterOff.splice(0)) off();
    c.nameOff?.();c.nameOff=null;c.accounts=c.guests=c.names=undefined;
    chatRoster(c);
  }
  function watchNames(c) {
    if(!current(c)||!c.connected||c.visible!==true||c.owner===GUEST) return;
    if(!details.open&&!chatOpen){c.nameOff?.();c.nameOff=null;c.names=undefined;paint(c);return;}
    if(c.nameOff)return;
    c.nameOff=c.sdk.onValue(c.sdk.ref(c.db,'presence/names'),snap=>{
      if(current(c)&&c.visible===true){c.names=snap.val();paint(c);}
    },()=>{if(current(c)){c.names=undefined;paint(c,'Online list unavailable.');}});
  }
  function watchRoster(c) {
    if(!current(c)||!c.connected||c.visible!==true||c.rosterOff.length)return;
    for(const key of ['accounts','guests']){
      const off=c.sdk.onValue(c.sdk.ref(c.db,'presence/'+key),snap=>{
        if(current(c)&&c.visible===true){c[key]=snap.val();paint(c);}
      },()=>{if(current(c)){c[key]=undefined;paint(c,'Online list unavailable.');}});
      c.rosterOff.push(off);
    }
    watchNames(c);
  }
  const newSessionId = c => presenceSessionId(Number.isFinite(c.clockOffset) ? Math.floor(Date.now()+c.clockOffset) : NaN, crypto.randomUUID());
  async function publish(c,fresh=false) {
    if(!current(c)||!c.connected||c.visible!==true||c.publishing)return;
    c.publishing=true;
    const serial=++c.publishSerial;
    try{
      // A fresh publish moves this tab to a new session id and removes the one it
      // used before, so a badly closed tab no longer leaves a second marker behind.
      let write=c.paths.entries;
      if(fresh){
        const previous=c.paths;
        c.paths=presencePaths(c.uid,newSessionId(c),c.handle);
        write=replacePresence(previous,c.paths);
      }
      // Register server-side cleanup first; never publish a record without it.
      await c.sdk.onDisconnect(c.sdk.ref(c.db)).update(c.paths.removals);
      if(!current(c)||!c.connected||c.visible!==true||serial!==c.publishSerial)return;
      await c.sdk.update(c.sdk.ref(c.db),write);
      if(current(c)&&serial===c.publishSerial){failures=0;c.publishedAt=Date.now();note.textContent='';}
    }catch{
      if(current(c)&&serial===c.publishSerial&&c.visible===true){
        clearRoster(c);paint(c,'Online status temporarily unavailable.');
      }
    }finally{if(serial===c.publishSerial)c.publishing=false;}
  }
  function activate(c) {
    if(!current(c))return;
    if(c.connected&&c.visible===true){watchRoster(c);void publish(c,Date.now()-(c.publishedAt||0)>=PRESENCE_REFRESH_MS);}
    else {c.publishSerial++;c.publishing=false;clearRoster(c);}
    paint(c);
  }
  async function dispose(c, graceful=false) {
    if(!c)return;
    clearTimeout(c.deadline);clearInterval(c.heartbeat);c.abort.abort();c.publishSerial++;clearRoster(c);
    for(const off of c.off.splice(0))off();
    // On an explicit logout/opt-out, remove this tab's entries before closing.
    // Long-poll disconnect detection can be delayed; server cleanup remains the fallback.
    if(graceful&&c.connected&&c.db&&c.paths){
      let timer;
      try {
        await Promise.race([
          c.sdk.update(c.sdk.ref(c.db),c.paths.removals),
          new Promise(resolve=>{timer=setTimeout(resolve,1200);})
        ]);
      }catch{}finally{clearTimeout(timer);}
    }
    if(c.db)try{c.sdk.goOffline(c.db);}catch{}
    // Keep the guest app's persisted identity for this page; deleting/recreating
    // it while another tab changes the preference can stall or race auth cleanup.
    if(c.app&&c.owner!==GUEST)void c.sdk.deleteApp(c.app).catch(()=>{});
  }
  function scheduleRetry() {
    clearTimeout(retry);
    if(suspended||!owner||(owner===GUEST&&!guestEnabled))return;
    const delay=Math.min(300000,5000*2**Math.min(failures++,6));
    retry=setTimeout(()=>void restart(),delay+Math.random()*1000);
  }
  async function restart() {
    clearTimeout(retry);
    const version=++generation;
    const previous=context;context=null;
    owner=id();const identity=owner;
    paint(null);
    if(identity===GUEST&&!guestEnabled)note.textContent='Online status is off on this browser.';
    teardown=teardown.then(()=>dispose(previous,true)).catch(()=>{});
    await teardown;
    if(version!==generation||suspended||identity!==id())return;
    if(identity===GUEST&&!guestEnabled){paint(null);note.textContent='Online status is off on this browser.';return;}
    const c={owner:identity,abort:new AbortController(),off:[],rosterOff:[],nameOff:null,
      connected:false,visible:null,prefReady:false,saving:false,publishSerial:0,publishing:false,publishedAt:0};
    context=c;paint(c);note.textContent='Connecting…';
    c.deadline=setTimeout(()=>{
      if(!current(c))return;
      if(!c.prefReady){context=null;void dispose(c);paint(null,'Online status temporarily unavailable.');note.textContent='Online status temporarily unavailable.';scheduleRetry();}
      else if(!c.connected)paint(c,'Online status temporarily unavailable.');
    },20000);
    try {
      const sdk=await loadSDK();
      if(!current(c))return;
      c.sdk=sdk;
      const ticket=identity===GUEST?null:await accountTicket(identity,c.abort.signal);
      if(!current(c))return;
      // Guest auth persists locally across tabs; account auth is in-memory only.
      const appName=identity===GUEST?'bored-presence-guest':'bored-presence-account-'+version;
      const existing=sdk.getApps().find(app=>app.name===appName);
      c.app=existing||sdk.initializeApp(FIREBASE_CONFIG,appName);
      c.auth=existing?sdk.getAuth(c.app):sdk.initializeAuth(c.app,{persistence:identity===GUEST?
        [sdk.indexedDBLocalPersistence,sdk.browserLocalPersistence,sdk.inMemoryPersistence]:sdk.inMemoryPersistence});
      await c.auth.authStateReady();
      if(!current(c))return;
      const user=identity===GUEST?(c.auth.currentUser?.isAnonymous ? c.auth.currentUser :
        (await sdk.signInAnonymously(c.auth)).user):(await sdk.signInWithCustomToken(c.auth,ticket.token)).user;
      if(!current(c))return;
      if(ticket && user.uid!==ticket.uid)throw Error('Firebase identity mismatch');
      c.db=sdk.getDatabase(c.app);sdk.goOnline(c.db);
      c.uid=user.uid;c.handle=ticket?.handle ?? null;
      c.paths=presencePaths(c.uid,newSessionId(c),c.handle);
      c.off.push(sdk.onValue(sdk.ref(c.db,'.info/serverTimeOffset'),snap=>{
        if(current(c)&&typeof snap.val()==='number') c.clockOffset=snap.val();
      }));
      c.heartbeat=setInterval(()=>{if(current(c)&&c.connected&&c.visible===true&&Date.now()-(c.publishedAt||0)>=PRESENCE_REFRESH_MS)void publish(c,true);},PRESENCE_REFRESH_MS);
      if(ticket){
        c.pref=sdk.ref(c.db,'presence/preferences/'+c.uid);
        // The prior Supabase preference is imported once; RTDB is now authoritative.
        if(readRaw(pausedKey(identity))==='1'){
          await sdk.update(sdk.ref(c.db),hideAccount(c.uid));writeRaw(pausedKey(identity),'0');
        }
        const migrated=await sdk.runTransaction(c.pref,existing=>initialPreference(existing,ticket.visible),{applyLocally:false});
        if(!current(c))return;
        if(!migrated.committed)throw Error('Preference unavailable');
        c.visible=migrated.snapshot.val()===true;c.prefReady=true;
        c.off.push(sdk.onValue(c.pref,snap=>{
          if(!current(c))return;
          c.visible=snap.val()===true;
          if(!c.visible)note.textContent='Online status is off.';
          activate(c);
        },()=>{if(current(c)){c.visible=null;c.prefReady=false;activate(c);note.textContent='Online status temporarily unavailable.';}}));
      }else{c.visible=guestEnabled;c.prefReady=true;}
      c.off.push(sdk.onValue(sdk.ref(c.db,'.info/connected'),snap=>{
        if(!current(c))return;
        c.connected=snap.val()===true;
        if(c.connected){failures=0;clearTimeout(c.deadline);note.textContent=c.visible===false?'Online status is off.':'';}
        activate(c);
      }));
      paint(c);
    } catch {
      if(!current(c))return;
      context=null;await dispose(c);
      if(version!==generation||suspended)return;
      note.textContent='Online status temporarily unavailable.';paint(null,'Online status temporarily unavailable.');scheduleRetry();
    }
  }
  setting.addEventListener('change',async()=>{
    const desired=setting.checked;
    if(owner===GUEST){guestEnabled=desired;writeRaw(PREF,desired?'on':'off');void restart();return;}
    const c=context;
    if(!c||!current(c)||!c.prefReady||c.saving)return;
    c.saving=true;note.textContent='Saving…';
    if(!desired){writeRaw(pausedKey(c.owner),'1');c.visible=false;activate(c);}
    else writeRaw(pausedKey(c.owner),'0');
    paint(c);
    let timer;
    try {
      await Promise.race([
        desired?c.sdk.set(c.pref,true):c.sdk.update(c.sdk.ref(c.db),hideAccount(c.uid)),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Presence update timed out')),10000);})
      ]);
      if(!current(c))return;
      writeRaw(pausedKey(c.owner),'0');c.visible=desired;c.saving=false;
      note.textContent=desired?'Online status is on.':'Online status is off.';activate(c);
    }catch{
      if(!current(c))return;
      context=null;await dispose(c);note.textContent='Could not save. Online status is paused here.';
      paint(null,'Online status paused.');scheduleRetry();
    }finally{clearTimeout(timer);}
  });
  details.addEventListener('toggle',()=>{if(context){if(details.open)void loadMedals(true).catch(()=>{});watchNames(context);paint(context);}});
  link.addEventListener('click',()=>{details.open=false;});
  document.addEventListener('pointerdown',e=>{if(details.open&&!details.contains(e.target))details.open=false;});
  details.addEventListener('keydown',e=>{if(e.key==='Escape'){details.open=false;summary.focus();}});
  window.addEventListener('bored:chat-open',e=>{chatOpen=e.detail===true;if(context)watchNames(context);});
  window.addEventListener('bored:identity',()=>{if(id()!==owner){failures=0;void restart();}});
  window.addEventListener('storage',e=>{
    if(owner===GUEST&&(e.key===PREF||e.key===null)){
      const next=readRaw(PREF)!=='off';if(next!==guestEnabled){guestEnabled=next;void restart();}
    }
  });
  window.addEventListener('online',()=>{if(!context){failures=0;void restart();}});
  // A tab that comes back into view publishes again. A marker left behind by a
  // long-poll connection that dropped while the tab slept is restored, and the
  // tab replaces its own old session instead of carrying it, so a hidden or
  // badly closed tab does not keep counting as online.
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden||suspended)return;
    const c=context;
    if(!c||!current(c))return;
    if(!c.prefReady){failures=0;void restart();return;}
    if(Date.now()-(c.publishedAt||0)<30000)return;
    void publish(c,true);
  });
  window.addEventListener('pagehide',()=>{suspended=true;generation++;clearTimeout(retry);const c=context;context=null;void dispose(c);});
  window.addEventListener('pageshow',e=>{if(e.persisted){suspended=false;void restart();}});
  void restart();
}
if(typeof document!=='undefined')mountFirebasePresence();
