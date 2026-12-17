import {request, freshSession, hasIdentity, getSession, getHandle} from './backend.js';
import {BADGES, collectibleNodes} from './badge-catalog.js';
import {secretEndingProgress} from './badge-claims.js';
import {NAME_STYLES} from './invites.js';
import {initTravelingBadge} from './traveling-badge.js';

// A pick is saved shortly after the player stops choosing, so the collection
// needs no save button: badges and the name effect settle themselves.
const SAVE_DELAY = 350;

export function initBadgeCollection(onChange, {claim=async()=>{}}={}) {
  const dialog=document.querySelector('#badge-dialog'), open=document.querySelector('#badge-open');
  const cards=dialog.querySelector('.badge-collection-grid'), status=dialog.querySelector('.badge-collection-status');
  const effect=dialog.querySelector('#badge-effect'), preview=dialog.querySelector('#badge-preview');
  const count=dialog.querySelector('#badge-count');
  let data=null, selected=[], selection='auto', busy=false, epoch=0, uid='', timer=0, pending=false;
  const current=()=>getSession()?.user?.id||'';
  const showJourney=initTravelingBadge(async()=>{await onChange();if(dialog.open)await load();});
  function render() {
    count.textContent=data ? data.owned.length+' / '+BADGES.length+' collected' : 'Collection';
    effect.replaceChildren();
    const options=[['auto','Best unlocked effect'],['none','Plain name']];
    for(let i=1;i<=Number(data?.tier||0);i++)options.push([String(i),['','Plus One','Enabler','Bad Influence'][i]]);
    if(data?.style && Object.hasOwn(NAME_STYLES,data.style))options.push(['personal',NAME_STYLES[data.style].label]);
    if(data?.owned.includes('supporter') && data.style!=='gold')options.push(['gold',NAME_STYLES.gold.label]);
    if(data?.early_access)options.push(['early-access',NAME_STYLES['early-access'].label]);
    for(const [value,label] of options){const option=document.createElement('option');option.value=value;option.textContent=label;effect.append(option);}
    effect.value=selection;
    effect.disabled=busy||!data;
    const tier=selection==='none'?0:['auto','personal','gold','early-access'].includes(selection)?Number(data?.tier||0):Number(selection);
    const name=document.createElement('span');name.textContent=getHandle()||'Player';
    const style=selection==='early-access'?'early-access':selection==='gold'||(selection==='auto'&&data?.owned.includes('supporter'))?'gold':(selection==='auto'||selection==='personal')?data?.style:'';
    if(style&&NAME_STYLES[style])name.className=NAME_STYLES[style].className;
    else if(tier)name.className='inv-name inv-name-'+tier;
    preview.replaceChildren(name,collectibleNodes(document,selected));
    cards.replaceChildren();
    for(const badge of BADGES) {
      const owned=data?.owned.includes(badge.id), equipped=selected.includes(badge.id);
      const button=document.createElement('button');button.type='button';button.className='badge-collection-card';
      button.dataset.badge=badge.id;
      button.disabled=busy||!owned||(!equipped&&selected.length>=2);
      button.setAttribute('aria-pressed',String(equipped));button.classList.toggle('badge-owned',Boolean(owned));button.classList.toggle('badge-equipped',equipped);
      // A hidden badge keeps its secret until collected: a grey "?" card with a hint.
      const face=!owned&&badge.hidden?{...badge,...badge.hidden,color:'var(--dim,#777)'}:badge;
      if(face!==badge)button.classList.add('badge-hidden');
      const symbol=document.createElement('span');symbol.className='badge-collection-symbol';symbol.style.color=face.color;symbol.textContent=face.glyph;symbol.setAttribute('aria-hidden','true');
      const label=document.createElement('strong');label.textContent=face.name;
      const rarity=document.createElement('small');rarity.textContent=badge.rarity+' · '+(equipped?'Equipped':owned?'Collected':'Locked');
      const description=document.createElement('span');description.className='badge-description';description.textContent=face.description;
      button.append(symbol,label,rarity,description);
      if(data && !owned && badge.id==='secret-keeper'){
        const progress=document.createElement('small');
        progress.className='badge-description';
        progress.textContent=secretEndingProgress()+' / 2 hidden endings found';
        button.append(progress);
      }
      const toggle=()=>{selected=equipped?selected.filter(id=>id!==badge.id):[...selected,badge.id];render();schedule();};
      if(badge.id==='traveling-badge'){
        button.disabled=false;button.removeAttribute('aria-pressed');button.classList.add('traveling-card');
        rarity.textContent='Unique · '+(owned?'Current holder':'View journey');
        button.addEventListener('click',showJourney);
        const wrap=document.createElement('div');wrap.className='traveling-card-wrap';wrap.append(button);
        if(owned){const equip=document.createElement('button');equip.type='button';equip.textContent=equipped?'Unequip':'Equip';equip.disabled=busy||(!equipped&&selected.length>=2);equip.addEventListener('click',toggle);wrap.append(equip);}
        cards.append(wrap);
      }else{button.addEventListener('click',toggle);cards.append(button);}

    }
    dialog.querySelector('#badge-slots').textContent=selected.length+' / 2 equipped';
  }
  // Every choice is a save: debounce while the player is still clicking, then
  // let persist() compare against what the server last gave us.
  function schedule() {
    if(!data) return;
    pending=true;
    clearTimeout(timer);
    status.textContent='Saving…';
    timer=setTimeout(()=>{timer=0;void persist();},SAVE_DELAY);
  }
  async function persist() {
    if(!data||busy) return;
    pending=false;
    if(selection===data.effect&&selected.join(',')===data.equipped.join(',')){status.textContent='Saved.';return;}
    await load({p_equip:selected,p_effect:selection});
  }
  async function load(body={}) {
    const ticket=++epoch, account=current();
    const saving=Object.keys(body).length>0;
    busy=true;
    status.textContent=saving?'Saving…':'Checking your collection…';
    render();
    try{
      const session=await freshSession();if(!session||account!==current())throw new Error('Sign in first.');
      if(!saving && account===current()){try{await claim();}catch{}}
      if(account!==current())return;
      const next=await request('/rest/v1/rpc/my_badge_collection',{method:'POST',body,token:session.access_token});
      if(ticket!==epoch||account!==current())return;
      if(!next||!Array.isArray(next.owned)||!Array.isArray(next.equipped))throw new Error('Collection unavailable.');
      data=next;selected=[...next.equipped];selection=next.effect;uid=account;
      status.textContent=saving?'Saved.':'Pick up to two badges and a name effect. Changes save as you choose them.';
      if(saving)await onChange();
    }catch(err){
      if(ticket===epoch&&account===current()){
        // A failed autosave snaps the picks back to what the server kept.
        if(saving&&data){selected=[...data.equipped];selection=data.effect;}
        pending=false;
        status.textContent=(saving?'Could not save your badges. ':'Could not load your badges. ')+(err?.message||'Try again.');
      }
    }finally{if(ticket===epoch){busy=false;render();if(pending)void persist();}}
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
    if(uid&&uid!==current()){epoch++;data=null;selected=[];selection='auto';busy=false;pending=false;clearTimeout(timer);uid='';if(dialog.open)dialog.close();}
  }
  open.addEventListener('click',show);
  dialog.querySelector('#badge-close').addEventListener('click',()=>dialog.close());
  dialog.querySelector('#badge-refresh').addEventListener('click',()=>{if(!busy)void load();});
  effect.addEventListener('change',()=>{selection=effect.value;render();schedule();});
  window.addEventListener('bored:identity',identity);identity();render();
}
