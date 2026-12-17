import { WEEKS,weeklyDate,weeklyEvent,weeklyValue,weeklyFormat,better } from '../weekly.js';
import { request,ANON_TOKEN,hasIdentity,getSession,freshSession,ensureProfile,getHandle,safeHandle } from './backend.js';
import { readStored,writeStored } from './store.js';
import { addMedal } from './invites.js';
const $=id=>document.getElementById(id);
const key=(w)=>'bored.weekly.'+w.id;
const pending=new Map(), cache=new Map(), inflight=new Map();
let selected='', generation=0;
const BOARD_TTL=600000, WINNER_TTL=600000;
// Board rows are public, except for the player's own rank. Keep the copy under
// an account-scoped key so a guest or another account never reads it. The
// cache prefix is not part of the synced player storage.
const BOARD_KEY='bored.cache.weekly-board.v1.';
const SENT_KEY='bored.cache.weekly-sent.v1';
function readSent(id,w){
 const all=readStored(SENT_KEY,{}), value=all&&typeof all==='object'?all[id+'|'+w.id]:null;
 return Number.isInteger(value)?value:null;
}
function rememberSent(id,w,value){
 const all=readStored(SENT_KEY,{}), next=all&&typeof all==='object'?{...all}:{};
 next[id+'|'+w.id]=value;
 writeStored(SENT_KEY,next);
}
function readBoard(stamp){
 try{const hit=JSON.parse(localStorage.getItem(BOARD_KEY+stamp)||'null');return hit&&Array.isArray(hit.rows)&&Date.now()>=hit.at&&Date.now()-hit.at<BOARD_TTL?hit:null;}catch{return null;}
}
function rememberBoard(stamp,hit){
 try{localStorage.setItem(BOARD_KEY+stamp,JSON.stringify(hit));}catch{}
}
export function createWeekly({previewFor,openGame,openAuth=()=>{}}) {
 function local(w){return readStored(key(w),null);}
 function draw(w,rows){
  const list=$('weekly-board');list.replaceChildren();
  const mine=hasIdentity()&&rows?.find(row=>row.handle===getHandle());
  const held=local(w), own=mine&&better(w,Number(mine.value),held)?Number(mine.value):held;
  if(mine&&better(w,own,held))writeStored(key(w),own);
  $('weekly-personal').textContent=Number.isInteger(own)?'Your best: '+weeklyFormat(w,own)+(mine?' · #'+mine.rank:hasIdentity()?' · not ranked yet':' · practice only'):(hasIdentity()?'No result yet.':'Guests can practice; sign in to enter the leaderboard.');
  $('weekly-count').textContent=rows?(rows.length?rows[0].participants+' participants':'No entries yet'):'Leaderboard unavailable';
  if(w.id===weeklyEvent()?.id)$('weekly-summary').textContent=rows?(rows.length?rows[0].participants+' competing'+(mine?' · You #'+mine.rank:''):'Be the first to enter'):'Leaderboard unavailable';
  if(!rows){list.textContent='Try again shortly.';return;}
  if(!rows.length){list.textContent='No scores yet. Be the first.';return;}
  for(const row of rows){
   const li=document.createElement('li'), name=document.createElement('span'), score=document.createElement('strong');
   const shown=safeHandle(row.handle);
   name.textContent=shown;name.dataset.boredHandle=row.handle;addMedal(name,shown);
   score.textContent=weeklyFormat(w,Number(row.value));
   li.append(document.createTextNode('#'+row.rank+' '),name,score);list.append(li);
   if(row.rank<=3)li.dataset.podium=String(row.rank);
  }
  if(w.end<=weeklyDate()&&rows.length){const champ=document.createElement('span');const shown=safeHandle(rows[0].handle);champ.textContent=' · Champion: '+shown;addMedal(champ,shown);$('weekly-count').append(champ);}
 }
 async function load(w,force=false){
  const seq=++generation, token=getSession()?.access_token||ANON_TOKEN;
  const stamp=w.id+'|'+(getSession()?.user?.id||'guest');
  const hit=cache.get(stamp)||readBoard(stamp);
  if(!force&&!inflight.has(stamp)&&hit&&Date.now()>=hit.at&&Date.now()-hit.at<BOARD_TTL){draw(w,hit.rows);return;}
  try{
   let task=inflight.get(stamp);
   if(force||!task){
    task=request('/rest/v1/rpc/weekly_board',{method:'POST',body:{p_event:w.id},token}).finally(()=>{if(inflight.get(stamp)===task)inflight.delete(stamp);});
    inflight.set(stamp,task);
   }
   const rows=await task;
   if(!Array.isArray(rows))throw Error('Invalid board');
   if(seq!==generation||selected!==w.id||stamp!==w.id+'|'+(getSession()?.user?.id||'guest'))return;
   const entry={at:Date.now(),rows};cache.set(stamp,entry);rememberBoard(stamp,entry);draw(w,rows);
  }catch{if(seq===generation&&selected===w.id&&stamp===w.id+'|'+(getSession()?.user?.id||'guest'))draw(w,hit?.rows||null);}
 }
 // A completed board is public and changes rarely; refresh at most every five minutes.
 let previousId='', previousChecked=0, previousBusy=false;
 function showWinner(previous,winner){
  const box=$('weekly-winner');if(!winner){box.hidden=true;return;}
  const name=$('weekly-winner-name');const shown=safeHandle(winner.handle);name.textContent=shown;name.dataset.boredHandle=winner.handle;addMedal(name,shown);
  $('weekly-winner-score').textContent=weeklyFormat(previous,Number(winner.value));
  $('weekly-winner-event').textContent=previous.title;box.hidden=false;
 }
 async function loadPrevious(date){
  const previous=WEEKS.filter(x=>x.end<=date&&Date.parse(date)-Date.parse(x.end)<7*86400000).sort((a,b)=>b.end.localeCompare(a.end))[0];
  const box=$('weekly-winner'), id=previous?.id||'';
  if(previousId!==id){
   previousId=id;previousChecked=0;previousBusy=false;box.hidden=true;
   const saved=readStored('bored.weekly.winner.v1',null);
   if(previous&&saved?.id===id&&Date.now()>=saved.at&&Date.now()-saved.at<WINNER_TTL){previousChecked=saved.at;showWinner(previous,saved.winner);}
  }
  if(!previous||previousBusy||Date.now()-previousChecked<WINNER_TTL)return;
  previousBusy=true;
  try{
   const rows=await request('/rest/v1/rpc/weekly_winner',{method:'POST',body:{p_event:id},token:ANON_TOKEN});
   if(previousId!==id)return;
   if(!Array.isArray(rows))throw Error('Invalid board');
   previousChecked=Date.now();
   const winner=rows.find(row=>Number(row.rank)===1&&typeof row.handle==='string'&&Number.isInteger(Number(row.value)));
   writeStored('bored.weekly.winner.v1',{id,at:previousChecked,winner:winner||null});
   showWinner(previous,winner);
  }catch{
   // Keep an already loaded winner if a refresh fails; retry after one minute.
   if(previousId===id)previousChecked=Date.now()-WINNER_TTL+60000;
   return;
  }finally{
   if(previousId===id)previousBusy=false;
  }
 }
 function render(){
  const date=weeklyDate(),w=weeklyEvent(date);
  void loadPrevious(date);
  const next=WEEKS.find(x=>x.start>date);
  const shown=w||next;
  $('weekly-state').textContent=w?'Ends '+new Date(w.end+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/Detroit'})+' at midnight':next?'Starts '+next.start:'Season complete';
  $('weekly-heading').textContent=shown?shown.title:'The Weekly';
  $('weekly-goal').textContent=shown?shown.goal:'More events coming soon.';
  $('weekly-play').disabled=!w;
  if(shown&&$('weekly-preview').dataset.slug!==shown.slug){$('weekly-preview').replaceChildren(previewFor(shown.slug));$('weekly-preview').dataset.slug=shown.slug;}
  if(selected!==w?.id){
   selected=w?.id||'';generation++;
   $('weekly-board').textContent=w?'Loading rankings…':'';
   $('weekly-personal').textContent='';$('weekly-count').textContent='';$('weekly-summary').textContent='';
  }
  $('weekly-rankings').hidden=!w;
  $('weekly-account').hidden=!w||hasIdentity();
  if(w)void load(w);
  if(w&&hasIdentity()&&Number.isInteger(local(w)))void send(w,local(w));
 }
 $('weekly-play').onclick=()=>{const w=weeklyEvent();if(w)openGame(w.slug,w,$('weekly-play'));};
 $('weekly-account').onclick=()=>{if(!hasIdentity())openAuth('signup');};
 window.addEventListener('bored:identity',render);
 async function send(w,v){
  const id=getSession()?.user?.id;
  if(!id||!hasIdentity())return;
  const k=id+'|'+w.id;
  const prev=pending.get(k);
  const sent=prev?.sent??readSent(id,w);
  if(prev?.busy||prev?.retryAt>Date.now()||!better(w,v,sent))return;
  const state={busy:true,sent,retryAt:0};pending.set(k,state);
  try{
   if(!await freshSession()||getSession()?.user?.id!==id||!await ensureProfile()||getSession()?.user?.id!==id){state.retryAt=Date.now()+15000;return;}
   const best=await request('/rest/v1/rpc/submit_weekly',{method:'POST',body:{p_event:w.id,p_value:v}});
   if(getSession()?.user?.id!==id)return;
   state.sent=Number.isInteger(best)?best:v;
   rememberSent(id,w,state.sent);
   if(selected===w.id)void load(w,true);
  }catch{state.retryAt=Date.now()+15000;}finally{state.busy=false;}
 }
 function poll(w,s){
  if(!w||weeklyEvent()?.id!==w.id)return;
  const v=weeklyValue(w,s);
  if(v===null)return;
  if(better(w,v,local(w)))writeStored(key(w),v);
  $('challenge-progress').textContent='Weekly best: '+weeklyFormat(w,local(w)??v);
  if(hasIdentity())void send(w,local(w)??v);
 }
 return {render,poll};
}
