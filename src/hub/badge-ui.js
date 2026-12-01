import {request, freshSession, hasIdentity, getSession, getHandle} from './backend.js';
import {BADGES, collectibleNodes} from './badge-catalog.js';
import {NAME_STYLES} from './invites.js';

export function initBadgeCollection(onChange) {
  const dialog=document.querySelector('#badge-dialog'), open=document.querySelector('#badge-open');
  const cards=dialog.querySelector('.badge-collection-grid'), status=dialog.querySelector('.badge-collection-status');
  const effect=dialog.querySelector('#badge-effect'), preview=dialog.querySelector('#badge-preview');
  const save=dialog.querySelector('#badge-save'), count=dialog.querySelector('#badge-count');
  let data=null, selected=[], selection='auto', busy=false, epoch=0, uid='';
  const current=()=>getSession()?.user?.id||'';
  function render() {
    count.textContent=data ? data.owned.length+' / '+BADGES.length+' collected' : 'Collection';
    effect.replaceChildren();
    const options=[['auto','Best unlocked effect'],['none','Plain name']];
    for(let i=1;i<=Number(data?.tier||0);i++)options.push([String(i),['','Plus One','Enabler','Bad Influence'][i]]);
    if(data?.style && Object.hasOwn(NAME_STYLES,data.style))options.push(['personal',NAME_STYLES[data.style].label]);
    for(const [value,label] of options){const option=document.createElement('option');option.value=value;option.textContent=label;effect.append(option);}
    effect.value=selection;
    effect.disabled=busy||!data;
    const tier=selection==='none'?0:selection==='auto'||selection==='personal'?Number(data?.tier||0):Number(selection);
    const name=document.createElement('span');name.textContent=getHandle()||'Player';
    if(tier){const style=(selection==='auto'||selection==='personal')&&data?.style;name.className=NAME_STYLES[style]?.className||'inv-name inv-name-'+tier;}
    preview.replaceChildren(name,collectibleNodes(document,selected));
    cards.replaceChildren();
    for(const badge of BADGES) {
      const owned=data?.owned.includes(badge.id), equipped=selected.includes(badge.id);
      const button=document.createElement('button');button.type='button';button.className='badge-collection-card';
      button.disabled=busy||!owned||(!equipped&&selected.length>=2);
      button.setAttribute('aria-pressed',String(equipped));button.classList.toggle('badge-owned',Boolean(owned));button.classList.toggle('badge-equipped',equipped);
      const symbol=document.createElement('span');symbol.className='badge-collection-symbol';symbol.style.color=badge.color;symbol.textContent=badge.glyph;symbol.setAttribute('aria-hidden','true');
      const label=document.createElement('strong');label.textContent=badge.name;
      const rarity=document.createElement('small');rarity.textContent=badge.rarity+' · '+(equipped?'Equipped':owned?'Collected':'Locked');
      const description=document.createElement('span');description.className='badge-description';description.textContent=badge.description;
      button.append(symbol,label,rarity,description);
      button.addEventListener('click',()=>{selected=equipped?selected.filter(id=>id!==badge.id):[...selected,badge.id];render();});
      cards.append(button);
    }
    const changed=data&&(selection!==data.effect||selected.join(',')!==data.equipped.join(','));
    save.disabled=busy||!changed;
    dialog.querySelector('#badge-slots').textContent=selected.length+' / 2 equipped';
  }
  async function load(body={}) {
    const ticket=++epoch, account=current();busy=true;render();status.textContent='Checking your collection…';
    try{
      const session=await freshSession();if(!session||account!==current())throw new Error('Sign in first.');
      const next=await request('/rest/v1/rpc/my_badge_collection',{method:'POST',body,token:session.access_token});
      if(ticket!==epoch||account!==current())return;
      if(!next||!Array.isArray(next.owned)||!Array.isArray(next.equipped))throw new Error('Collection unavailable.');
      data=next;selected=[...next.equipped];selection=next.effect;uid=account;
      status.textContent=Object.keys(body).length?'Saved.':'Choose up to two collected badges and one name effect.';
      if(Object.keys(body).length)await onChange();
    }catch(err){if(ticket===epoch&&account===current())status.textContent='Could not load or save badges. '+(err?.message||'Try again.');}
    finally{if(ticket===epoch){busy=false;render();}}
  }
  function show(){
    if(!hasIdentity())return;
    if(uid!==current()){data=null;selected=[];selection='auto';}
    if(!dialog.open)dialog.showModal();
    document.querySelector('#profile-menu')?.removeAttribute('open');
    void load();
  }
  function identity(){
    open.hidden=!hasIdentity();
    if(uid&&uid!==current()){epoch++;data=null;selected=[];selection='auto';busy=false;uid='';if(dialog.open)dialog.close();}
  }
  open.addEventListener('click',show);
  dialog.querySelector('#badge-close').addEventListener('click',()=>dialog.close());
  dialog.querySelector('#badge-refresh').addEventListener('click',()=>{if(!busy)void load();});
  effect.addEventListener('change',()=>{selection=effect.value;render();});
  save.addEventListener('click',()=>{if(!busy&&data)void load({p_equip:selected,p_effect:selection});});
  window.addEventListener('bored:identity',identity);identity();render();
}
