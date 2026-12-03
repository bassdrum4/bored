import './dialogs.js';
import {request,freshSession,hasIdentity,getSession} from './backend.js';
import {PRESENCE_ORIGIN} from './presence-endpoint.js';

const badgeSelector='[data-badge-id="traveling-badge"]';
const make=(tag,text,cls)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(cls)el.className=cls;return el;};
const date=value=>new Date(value).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'});

export function initTravelingBadge(onPassed=async()=>{}){
  const dialog=make('dialog',null,'traveling-journey');dialog.id='traveling-badge-dialog';
  dialog.setAttribute('aria-labelledby','traveling-badge-title');
  const header=make('div',null,'badge-dialog-head'),title=make('h2','✧ The Traveling Badge');
  title.id='traveling-badge-title';
  const close=make('button','Close');close.type='button';close.addEventListener('click',()=>dialog.close());
  header.append(title,close);
  const intro=make('p','Only one exists. Each holder leaves a message when they pass it to someone new.');
  const status=make('p','','traveling-status');status.setAttribute('role','status');
  const content=make('div',null,'traveling-content');
  dialog.append(header,intro,status,content);document.body.append(dialog);
  let generation=0,submitting=false;
  const identity=()=>hasIdentity()?getSession()?.user?.id||'':'';
  function render(data,ticket){
    const list=Array.isArray(data?.history)?data.history:[];
    content.replaceChildren();
    if(!list.length){content.append(make('p','The journey has not begun yet.'));return;}
    const active=list.find(row=>!row.passed_at);
    const summary=make('p',active?'Currently held by '+active.handle+' · Stop '+list.length:'Journey paused','traveling-current');
    content.append(summary);
    const timeline=make('ol',null,'traveling-timeline');
    for(const row of list){
      const item=make('li',null,'traveling-stop');
      const head=make('strong',row.handle+(row.passed_at?'':' · Current holder'));
      const dates=make('small',date(row.received_at)+(row.passed_at?' – '+date(row.passed_at):' · still traveling'));
      item.append(head,dates);
      if(row.passed_at)item.append(make('blockquote',row.message||''));
      else item.append(make('p','Their message will appear when they pass it on.','traveling-muted'));
      timeline.append(item);
    }
    content.append(timeline);
    if(!data.is_holder||!identity())return;
    const recipients=Array.isArray(data.recipients)?data.recipients:[];
    if(!recipients.length){content.append(make('p','No new recipients yet. Keep the badge until someone new joins.'));return;}
    const form=make('form',null,'traveling-form');
    form.append(make('h3','Pass it on'),make('p','Choose someone who has never held it. Your message becomes public and permanent only when the handoff succeeds. No personal details or links; messages are moderated.'));
    const recipient=make('select');recipient.id='traveling-recipient';recipient.required=true;
    const placeholder=make('option','Choose a player…');placeholder.value='';recipient.append(placeholder);
    for(const handle of recipients){const option=make('option',handle);option.value=handle;recipient.append(option);}
    const recipientLabel=make('label','Next holder');recipientLabel.htmlFor=recipient.id;
    const note=make('textarea');note.id='traveling-message';note.maxLength=240;note.required=true;note.rows=3;note.placeholder='Leave something worth remembering…';
    const noteLabel=make('label','Your message');noteLabel.htmlFor=note.id;
    const counter=make('small','0 / 240');
    const pass=make('button','Pass the badge');pass.type='submit';pass.disabled=true;
    function validate(){counter.textContent=note.value.length+' / 240';pass.disabled=submitting||!recipient.value||!note.value.trim();}
    recipient.addEventListener('change',validate);note.addEventListener('input',validate);
    form.append(recipientLabel,recipient,noteLabel,note,counter,pass);
    form.addEventListener('submit',async event=>{
      event.preventDefault();if(submitting||pass.disabled||ticket!==generation)return;
      const account=identity(),target=recipient.value,message=note.value;
      submitting=true;recipient.disabled=note.disabled=close.disabled=true;validate();
      try{
        if(!await globalThis.BoredDialogs.confirm('Pass the Traveling Badge to '+target+'? You cannot receive it again, and your message will become public.'))return;
        status.textContent='Passing the badge…';
        const session=await freshSession();if(!session||account!==identity())throw Error('Sign in again.');
        const response=await fetch(PRESENCE_ORIGIN+'/chat',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({mode:'traveling-badge-pass',jwt:session.access_token,recipient:target,message}),cache:'no-store'});
        const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||'Handoff failed.');
        note.value='';await onPassed();if(ticket===generation){await load('Passed to '+target+'. Your message is now part of the journey.');}
      }catch(err){if(ticket===generation)status.textContent=(err?.message||'Handoff failed.')+' Your message has not been saved separately. Refresh the journey if unsure.';}
      finally{submitting=false;recipient.disabled=note.disabled=close.disabled=false;validate();}
    });
    content.append(form);
  }
  async function load(message=''){
    const ticket=++generation,account=identity();content.replaceChildren();status.textContent='Loading the journey…';
    try{
      const session=account?await freshSession():null;
      const data=await request('/rest/v1/rpc/traveling_badge_history',{method:'POST',body:{},token:session?.access_token});
      if(ticket!==generation||account!==identity()||!dialog.open)return;
      status.textContent=message;render(data,ticket);
    }catch(err){if(ticket===generation)status.textContent='Could not load the journey. Close and reopen to retry.';}
  }
  function show(){if(submitting||dialog.open)return;dialog.showModal();void load();}
  dialog.addEventListener('cancel',event=>{if(submitting)event.preventDefault();});
  dialog.addEventListener('close',()=>{generation++;content.replaceChildren();status.textContent='';});
  document.addEventListener('bored:traveling-badge',show);
  function click(event){if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;if(!event.target?.closest?.(badgeSelector))return;event.preventDefault();event.stopPropagation();show();}
  document.addEventListener('click',click,true);document.addEventListener('keydown',click,true);
  window.addEventListener('bored:identity',()=>{if(dialog.open&&!submitting)dialog.close();});
  return show;
}
