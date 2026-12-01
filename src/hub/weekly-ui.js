import { WEEKS,weeklyDate,weeklyEvent,weeklyValue,weeklyFormat,better } from '../weekly.js';
import { request,ANON_TOKEN,hasIdentity,getSession,freshSession,ensureProfile,getHandle } from './backend.js';
import { readStored,writeStored } from './store.js';
import { addMedal } from './invites.js';
const $=id=>document.getElementById(id);
const key=(w)=>'bored.weekly.'+w.id;
const pending=new Map(), cache=new Map(), inflight=new Map();
let selected='', generation=0;
export function createWeekly({previewFor,openGame}) {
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
  for(const row of rows){
   const li=document.createElement('li'), name=document.createElement('span'), score=document.createElement('strong');
   name.textContent=row.handle;name.dataset.boredHandle=row.handle;addMedal(name,row.handle);
   score.textContent=weeklyFormat(w,Number(row.value));
   li.append(document.createTextNode('#'+row.rank+' '),name,score);list.append(li);
   if(w.end<=weeklyDate()&&row.rank<=3)li.dataset.podium=String(row.rank);
  }
  if(w.end<=weeklyDate()&&rows.length)$('weekly-count').textContent+=' · Champion: '+rows[0].handle;
 }
 async function load(w,force=false){
  const seq=++generation, token=getSession()?.access_token||ANON_TOKEN;
  const stamp=w.id+'|'+(getSession()?.user?.id||'guest');
  const hit=cache.get(stamp);
  if(!force&&hit&&Date.now()-hit.at<120000){draw(w,hit.rows);return;}
  try{
   let task=inflight.get(stamp);
   if(!task){task=request('/rest/v1/rpc/weekly_board',{method:'POST',body:{p_event:w.id},token}).finally(()=>inflight.delete(stamp));inflight.set(stamp,task);}
   const rows=await task;
   if(!Array.isArray(rows))throw Error('Invalid board');
   cache.set(stamp,{at:Date.now(),rows});
   if(seq===generation&&selected===w.id)draw(w,rows);
  }catch{if(seq===generation&&selected===w.id)draw(w,hit?.rows||null);}
 }
 function render(){
  const date=weeklyDate(),w=weeklyEvent(date);
  const next=WEEKS.find(x=>x.start>date);
  const choice=$('weekly-history'),shown=w||next;
  $('weekly-state').textContent=w?'Ends '+new Date(w.end+'T12:00:00Z').toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/Detroit'})+' at midnight':next?'Starts '+next.start:'Season complete';
  $('weekly-heading').textContent=shown?shown.title:'The Weekly';
  $('weekly-goal').textContent=shown?shown.goal:'More events coming soon.';
  $('weekly-play').disabled=!w;
  if(shown&&$('weekly-preview').dataset.slug!==shown.slug){$('weekly-preview').replaceChildren(previewFor(shown.slug));$('weekly-preview').dataset.slug=shown.slug;}
  const history=WEEKS.filter(x=>x.start<=date);
  const old=choice.value;
  choice.replaceChildren(...history.map(x=>{const o=document.createElement('option');o.value=x.id;o.textContent=x.title+' · '+x.start;return o;}));
  choice.value=history.some(x=>x.id===old)?old:(w||history.at(-1))?.id||'';
  if(w&&selected!==w.id&&(!selected||old===selected&&WEEKS.find(x=>x.id===selected)?.end===w.start))choice.value=w.id;
  selected=choice.value;
  const board=WEEKS.find(x=>x.id===selected);
  if(board)void load(board);else{$('weekly-board').replaceChildren();$('weekly-personal').textContent='';$('weekly-count').textContent='';$('weekly-summary').textContent='';}
  if(w&&hasIdentity()&&Number.isInteger(local(w)))void send(w,local(w));
 }
 $('weekly-history').onchange=()=>{selected=$('weekly-history').value;const w=WEEKS.find(x=>x.id===selected);if(w)void load(w,true);};
 $('weekly-play').onclick=()=>{const w=weeklyEvent();if(w)openGame(w.slug,w,$('weekly-play'));};
 async function send(w,v){
  const id=getSession()?.user?.id;
  if(!id||!hasIdentity())return;
  const k=id+'|'+w.id;
  const prev=pending.get(k);
  if(prev?.busy||prev?.retryAt>Date.now()||!better(w,v,prev?.sent))return;
  const state={busy:true,sent:prev?.sent,retryAt:0};pending.set(k,state);
  try{
   if(!await freshSession()||getSession()?.user?.id!==id||!await ensureProfile()||getSession()?.user?.id!==id){state.retryAt=Date.now()+15000;return;}
   const best=await request('/rest/v1/rpc/submit_weekly',{method:'POST',body:{p_event:w.id,p_value:v}});
   if(getSession()?.user?.id!==id)return;
   state.sent=Number.isInteger(best)?best:v;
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
