import './dialogs.js';
import { request, freshSession, getSession } from './backend.js';
import { ORDER, ADMIN_PREVIEWS } from '../games/catalog.js';
import { FEEDBACK_STATES } from './feedback.js';

const $ = id => document.getElementById(id);
const games = new Map([...ORDER,...Object.entries(ADMIN_PREVIEWS)]);
const states = { needs_testing:'Needs testing', reproduced:'Reproduced', cannot_reproduce:'Cannot reproduce', needs_info:'Needs information', verify_fix:'Verify fix', passed:'Passed', failed:'Failed verification', reviewed:'Preview feedback' };
const priorities = { high:'High', normal:'Normal', low:'Low' };
const closed = task => task.status === 'passed';
const table = '/rest/v1/qa_preview_tasks';
let testerNames = new Map();
let owner = null, generation = 0, tasks = [], feedback = [], visible = 30, busy = false, feedbackLimited = false;
const el = (tag, text, cls) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (cls) node.className = cls; return node; };
function notice(message, error = false) { $('qa-status').textContent = message; $('qa-status').classList.toggle('qa-error',error); }
function stillCurrent(epoch) { return epoch === generation && owner && getSession()?.user?.id === owner; }
function lock(message) {
  generation++; owner = null; tasks = []; feedback = [];
  $('qa-dashboard').hidden = true; $('qa-refresh').hidden = true;
  $('qa-tasks').replaceChildren(); $('qa-feedback').replaceChildren(); $('qa-counts').replaceChildren();
  $('qa-form').reset(); notice(message,true);
}
async function credentials() {
  const session = await freshSession();
  if (!owner || session?.user?.id !== owner || getSession()?.user?.id !== owner || !session.access_token) throw new Error('Account changed. Sign in again.');
  return { token:session.access_token };
}
async function rows(path, options, epoch, cap) {
  const result = [];
  for (let offset=0; offset<cap; offset+=100) {
    const batch = await request(path+'&limit=100&offset='+offset,options);
    if (!stillCurrent(epoch)) throw new Error('Account changed.');
    if (!Array.isArray(batch)) throw new Error('Could not load the queue.');
    result.push(...batch);
    if (batch.length<100) return { result, limited:false };
  }
  return { result, limited:true };
}
function matches(query,...values) { return values.some(value=>String(value||'').toLowerCase().includes(query)); }
function select(options, value) { const node=el('select'); for (const [key,label] of Object.entries(options)) node.add(new Option(label,key)); node.value=value; return node; }
function label(text, control) { const node=el('label',text); node.append(control); return node; }
function button(text, click) { const b=el('button',text); b.type='button'; b.onclick=click; return b; }
function gameName(game) { return games.get(game) || game || 'Bored'; }
function renderCounts() {
  const counts = [['Needs testing',tasks.filter(t=>t.status==='needs_testing').length],['Reproduced',tasks.filter(t=>t.status==='reproduced').length],['Verify fixes',tasks.filter(t=>t.status==='verify_fix'||t.status==='failed').length],['Passed',tasks.filter(closed).length]];
  $('qa-counts').replaceChildren(...counts.map(([name,count])=>{const n=el('div',undefined,'analytics-stat');n.append(el('strong',String(count)),el('span',name));return n;}));
}
function taskCard(task) {
  const card=el('article',undefined,'qa-card');
  card.append(el('h3',task.title),el('p',gameName(task.game)+(task.feedback_id?' · From feedback':''),'analytics-note'));
  const source=feedback.find(f=>f.id===task.feedback_id);
  if (source) card.append(el('p',source.body,'qa-body'));
  if (task.tester_notes) {card.append(el('p','Tester report'+(testerNames.get(task.owner_id)?' · '+testerNames.get(task.owner_id):''),'analytics-note'),el('p',task.tester_notes,'qa-body'));}
  const form=el('form',undefined,'qa-card');form.style.border='0';form.style.padding='0';
  const status=select(states,task.status), priority=select(priorities,task.priority);
  const fields=el('div',undefined,'qa-fields');fields.append(label('Result',status),label('Priority',priority));
  const notes=el('textarea');notes.rows=3;notes.maxLength=4000;notes.value=task.notes||'';
  const actions=el('div',undefined,'qa-actions');const save=el('button','Save result','qa-primary');save.type='submit';
  const remove=button('Remove task',async()=>{
    const epoch=generation;
    if(await globalThis.BoredDialogs.confirm('Remove this testing task? Player feedback will stay unchanged.')) {
      if(stillCurrent(epoch)&&tasks.some(item=>item.id===task.id)) await mutate('DELETE',task.id);
    }
  });
  actions.append(save,remove);form.append(fields,label('Steps or notes',notes),actions);
  form.onsubmit=e=>{e.preventDefault();void mutate('PATCH',task.id,{status:status.value,priority:priority.value,notes:notes.value,updated_at:new Date().toISOString()});};
  card.append(form);return card;
}
function renderTasks() {
  renderCounts();const filter=$('qa-filter').value,q=$('qa-search').value.trim().toLowerCase();
  const shown=tasks.filter(t=>(filter==='all'||(filter==='open'?!closed(t):t.status===filter))&&matches(q,t.title,gameName(t.game),t.notes));
  $('qa-tasks').replaceChildren(...(shown.length?shown.map(taskCard):[el('p','No matching tasks.','analytics-note')]));
}
function feedbackCard(row) {
  const card=el('article',undefined,'qa-card');
  card.append(el('h3',gameName(row.game)),el('p',(FEEDBACK_STATES[row.status]||'Under consideration')+' · '+new Date(row.created_at).toLocaleDateString(),'analytics-note'),el('p',row.body,'qa-body'));
  const existing=tasks.find(t=>t.feedback_id===row.id);
  const add=button(existing?'Already in queue':'Add to testing queue',()=>void mutate('POST',null,{feedback_id:row.id,game:row.game||'',title:(row.body||'Feedback').trim().slice(0,200)||'Feedback',instructions:(row.body||'').slice(0,4000),status:row.status==='released'?'verify_fix':'needs_testing'}));
  add.disabled=!!existing;card.append(add);return card;
}
function renderFeedback() {
  const filter=$('qa-feedback-filter').value,q=$('qa-feedback-search').value.trim().toLowerCase();
  const shown=feedback.filter(f=>(filter==='all'||(filter==='released'?f.status==='released':!['released','declined','noted'].includes(f.status)))&&matches(q,f.body,gameName(f.game)));
  $('qa-feedback-count').textContent=shown.length+' matching reports'+(feedbackLimited?' · Latest 1,000 loaded':'');
  $('qa-feedback').replaceChildren(...(shown.length?shown.slice(0,visible).map(feedbackCard):[el('p','No matching feedback.','analytics-note')]));
  $('qa-more').hidden=shown.length<=visible;
}
function render(){renderTasks();renderFeedback();}
function disableControls(disabled) { for (const node of $('qa-dashboard').querySelectorAll('button,input,select,textarea')) {if(disabled){node.dataset.qaWasDisabled=String(node.disabled);node.disabled=true;}else if('qaWasDisabled' in node.dataset){node.disabled=node.dataset.qaWasDisabled==='true';delete node.dataset.qaWasDisabled;}} $('qa-refresh').disabled=disabled; }
async function mutate(method,id,body) {
  if(busy||!owner)return;busy=true;disableControls(true);const epoch=generation;
  try {
    const options=await credentials();
    const result=await request(table+(id?'?id=eq.'+encodeURIComponent(id):''),{...options,method,body,prefer:'return=representation'});
    if(!stillCurrent(epoch))return;
    if(!Array.isArray(result)||result.length!==1)throw new Error('The task was not saved. Refresh and try again.');
    if(method==='POST')tasks.unshift(result[0]);else if(method==='PATCH')tasks=tasks.map(t=>t.id===id?result[0]:t);else tasks=tasks.filter(t=>t.id!==id);
    if(method==='POST'&&!body.feedback_id){$('qa-form').reset();$('qa-create').open=false;}
    disableControls(false);render();notice(method==='DELETE'?'Task removed.':'Testing task saved.');
  } catch(error){if(stillCurrent(epoch))notice(error.message||'Could not save the task.',true);}
  finally {busy=false;if(stillCurrent(epoch))disableControls(false);}
}
async function load() {
  if(busy)return;busy=true;const epoch=++generation;owner=null;
  $('qa-dashboard').hidden=true;$('qa-refresh').disabled=true;notice('Checking access…');
  try {
    const session=await freshSession();
    if(epoch!==generation)return;
    if(!session?.user?.id||!session.access_token)throw new Error('Sign in with your preview account.');
    owner=session.user.id;
    const options={token:session.access_token};
    const membership=await request('/rest/v1/qa_preview_access?select=user_id&user_id=eq.'+encodeURIComponent(owner),options);
    if(!stillCurrent(epoch))return;
    if(!Array.isArray(membership)||!membership.some(m=>m.user_id===owner))throw new Error('The testing dashboard is private for now.');
    const admin=await request('/rest/v1/analytics_admins?select=user_id&user_id=eq.'+encodeURIComponent(owner),options);
    if(!stillCurrent(epoch))return;
    if(!Array.isArray(admin)||!admin.some(m=>m.user_id===owner))throw new Error('Testing management is for admins.');
    const taskRows=await rows(table+'?select=*&order=created_at.desc,id.desc',options,epoch,1000);
    if(taskRows.limited)throw new Error('Too many testing tasks to load safely.');
    const otherIds=[...new Set(taskRows.result.map(t=>t.owner_id).filter(id=>id&&id!==owner))];
    testerNames=new Map();
    if(otherIds.length){
      const names=await request('/rest/v1/profiles?select=id,handle&id=in.('+otherIds.map(encodeURIComponent).join(',')+')',options).catch(()=>[]);
      if(Array.isArray(names))testerNames=new Map(names.map(p=>[p.id,p.handle]));
    }
    const feedbackRows=await rows('/rest/v1/feedback_entries?select=id,game,body,status,created_at&kind=eq.note&order=created_at.desc,id.desc',options,epoch,1000);
    if(!stillCurrent(epoch))return;
    tasks=taskRows.result;feedback=feedbackRows.result;feedbackLimited=feedbackRows.limited;visible=30;
    render();$('qa-dashboard').hidden=false;$('qa-refresh').hidden=false;notice('Testing queue loaded.');
  } catch(error){if(epoch===generation)lock(error.message||'Could not load testing.');}
  finally{busy=false;$('qa-refresh').disabled=false;}
}
$('qa-game').append(new Option('Bored / site-wide',''),...[...games].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>new Option(name,id)));
$('qa-form').onsubmit=e=>{e.preventDefault();const title=$('qa-title').value.trim();if(!title){notice('Enter a task title.',true);return;}void mutate('POST',null,{title,game:$('qa-game').value,priority:$('qa-priority').value,notes:$('qa-notes').value});};
$('qa-refresh').onclick=()=>void load();
$('qa-filter').onchange=renderTasks;$('qa-search').oninput=renderTasks;
$('qa-feedback-filter').onchange=$('qa-feedback-search').oninput=()=>{visible=30;renderFeedback();};
$('qa-more').onclick=()=>{visible+=30;renderFeedback();};
window.addEventListener('storage',event=>{if(event.key==='bored.session')lock('Account changed. Reload to check access.');});
void load();
