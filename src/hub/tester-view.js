import { request, freshSession, getSession } from './backend.js';
import { ORDER, ADMIN_PREVIEWS } from '../games/catalog.js';

const $=id=>document.getElementById(id);
const games=new Map([...ORDER,...Object.entries(ADMIN_PREVIEWS)]);
const table='/rest/v1/qa_preview_tasks';
const fields='id,game,title,instructions,notes,status,priority,tester_notes,created_at';
const states={needs_testing:'Needs testing',verify_fix:'Verify fix',reproduced:'Bug reproduced',cannot_reproduce:'Could not reproduce',needs_info:'Need more information',passed:'Fix works',failed:'Still broken',reviewed:'Preview feedback'};
const reproduce={reproduced:states.reproduced,cannot_reproduce:states.cannot_reproduce,needs_info:states.needs_info};
const verify={passed:states.passed,failed:states.failed,needs_info:states.needs_info};
const pending=t=>t.status==='needs_testing'||t.status==='verify_fix';
const priority={high:0,normal:1,low:2};
let owner=null, epoch=0, tasks=[], busy=false;
const el=(tag,text,cls)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
function message(text,error=false){$('tester-status').textContent=text;$('tester-status').classList.toggle('tester-error',error);}
function current(seq){return seq===epoch&&owner&&getSession()?.user?.id===owner;}
function lock(text){epoch++;owner=null;tasks=[];$('tester-dashboard').hidden=true;$('tester-refresh').hidden=true;$('tester-tasks').replaceChildren();$('tester-results').replaceChildren();$('tester-done').hidden=true;message(text,true);}
async function credentials(){const session=await freshSession();if(!owner||session?.user?.id!==owner||!session.access_token||getSession()?.user?.id!==owner)throw Error('Account changed. Sign in again.');return {token:session.access_token};}
function label(text,control){const node=el('label',text);node.append(control);return node;}
function card(task){
  const node=el('article',undefined,'tester-task');
  const game=games.get(task.game)||task.game||'Bored';
  node.append(el('p',game+' · '+(task.status==='verify_fix'?'Check a fix':pending(task)?'Check a report':states[task.status]||task.status),'tester-note'),el('h3',task.title));
  if(!pending(task)){
    if(task.tester_notes)node.append(el('p',task.tester_notes,'tester-instructions'));
    return node;
  }
  if(task.priority==='high')node.append(el('p','High priority','tester-priority'));
  if(task.instructions&&task.instructions.trim()!==task.title.trim())node.append(el('p',task.instructions,'tester-instructions'));
  if(task.notes)node.append(el('p',task.notes,'tester-instructions'));
  if(games.has(task.game)){const link=el('a','Open '+game,'tester-game');link.href='./index.html#'+encodeURIComponent(task.game);link.target='_blank';link.rel='noopener';node.append(link);}
  const form=el('form'), result=el('select'), notes=el('textarea'), submit=el('button','Submit result','tester-submit');
  const outcomes=task.status==='verify_fix'?verify:reproduce;
  const placeholder=new Option('Choose a result…','',true,true);placeholder.disabled=true;result.add(placeholder);
  for(const [key,value] of Object.entries(outcomes))result.add(new Option(value,key));
  result.required=true;notes.rows=3;notes.maxLength=4000;notes.placeholder='What happened? Include steps if something broke.';submit.type='submit';
  form.append(label('What happened?',result),label('Notes',notes),submit);node.append(form);
  form.onsubmit=event=>{event.preventDefault();if(Object.hasOwn(outcomes,result.value))void save(task,result.value,notes.value,form);};
  return node;
}
function renderPreviews(){
  const previews=Object.entries(ADMIN_PREVIEWS);
  $('tester-previews').hidden=!previews.length;
  $('tester-preview-list').replaceChildren(...previews.map(([slug,name])=>{
    const node=el('article',undefined,'tester-task'),link=el('a','Play '+name,'tester-game');
    link.href='./index.html#'+encodeURIComponent(slug);link.target='_blank';link.rel='noopener';
    const form=el('form'),notes=el('textarea'),submit=el('button','Send feedback','tester-submit');
    notes.required=true;notes.maxLength=4000;notes.rows=4;
    notes.placeholder='Which game did you try? What was fun, confusing, or broken?';
    submit.type='submit';form.append(label('Your thoughts',notes),submit);
    form.onsubmit=event=>{event.preventDefault();if(notes.value.trim())void sendReview(slug,name,notes.value.trim(),form);};
    node.append(el('h3',name),link,form);return node;
  }));
}
async function sendReview(game,name,notes,form){
  if(busy||!owner)return;busy=true;const seq=epoch;
  const controls=[...form.elements];for(const c of controls)c.disabled=true;
  $('tester-refresh').disabled=true;
  try{
    const auth=await credentials();
    const result=await request(table+'?select='+fields,{...auth,method:'POST',prefer:'return=representation',body:{game,title:'Preview feedback: '+name,status:'reviewed',tester_notes:notes}});
    if(!current(seq))return;
    if(!Array.isArray(result)||result.length!==1)throw Error('Could not send feedback.');
    tasks.unshift(result[0]);form.reset();render();message('Feedback sent.');
  }catch(error){if(current(seq))message(error.message||'Could not send feedback.',true);}
  finally{busy=false;for(const c of controls)c.disabled=false;$('tester-refresh').disabled=false;}
}
function render(){
  const open=tasks.filter(pending).sort((a,b)=>(priority[a.priority]??1)-(priority[b.priority]??1)||String(a.created_at).localeCompare(String(b.created_at)));
  const done=tasks.filter(t=>!pending(t));
  $('tester-heading').textContent='To test ('+open.length+')';
  $('tester-tasks').replaceChildren(...(open.length?open.map(card):[el('p','Nothing to test right now. Check back later.','tester-note')]));
  $('tester-done').hidden=!done.length;$('tester-done-heading').textContent='Submitted results ('+done.length+')';
  $('tester-results').replaceChildren(...done.map(card));
}
async function save(task,status,notes,form){
  if(busy||!owner||!pending(task))return;busy=true;const seq=epoch;
  const controls=[...form.elements];for(const control of controls)control.disabled=true;
  $('tester-refresh').disabled=true;
  try{
    const auth=await credentials();
    const result=await request(table+'?id=eq.'+encodeURIComponent(task.id)+'&status=eq.'+encodeURIComponent(task.status)+'&select='+fields,{...auth,method:'PATCH',prefer:'return=representation',body:{status,tester_notes:notes.trim(),updated_at:new Date().toISOString()}});
    if(!current(seq))return;
    if(!Array.isArray(result)||result.length!==1)throw Error('This task changed. Refresh and try again.');
    tasks=tasks.map(t=>t.id===task.id?result[0]:t);render();message('Result submitted.');
  }catch(error){if(current(seq))message(error.message||'Could not submit the result.',true);}
  finally{busy=false;for(const control of controls)control.disabled=false;$('tester-refresh').disabled=false;}
}
async function load(){
  if(busy)return;busy=true;const seq=++epoch;owner=null;
  $('tester-dashboard').hidden=true;$('tester-refresh').disabled=true;message('Checking access…');
  try{
    const session=await freshSession();if(seq!==epoch)return;
    if(!session?.user?.id||!session.access_token)throw Error('Sign in with your preview account.');
    owner=session.user.id;const auth={token:session.access_token};
    const access=await request('/rest/v1/qa_preview_access?select=user_id&user_id=eq.'+encodeURIComponent(owner),auth);
    if(!current(seq))return;
    if(!Array.isArray(access)||!access.some(a=>a.user_id===owner))throw Error('The testing dashboard is private for now.');
    const loaded=[];
    for(let offset=0;;offset+=100){
      const batch=await request(table+'?select='+fields+'&owner_id=eq.'+encodeURIComponent(owner)+'&order=created_at.desc,id.desc&limit=100&offset='+offset,auth);
      if(!current(seq))return;
      if(!Array.isArray(batch))throw Error('Could not load testing tasks.');
      loaded.push(...batch);if(batch.length<100)break;
      if(offset>=900)throw Error('Too many testing tasks to load. Ask an admin.');
    }
    tasks=loaded;renderPreviews();render();$('tester-dashboard').hidden=false;$('tester-refresh').hidden=false;message('');
  }catch(error){if(seq===epoch)lock(error.message||'Could not load testing.');}
  finally{busy=false;$('tester-refresh').disabled=false;}
}
$('tester-refresh').onclick=()=>void load();
window.addEventListener('storage',event=>{if(event.key==='bored.session')lock('Account changed. Reload to check access.');});
void load();
