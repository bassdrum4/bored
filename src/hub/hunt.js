// One definition, one progress counter. Game adapters expose mechanics, not clues.
export const HUNT_ID = 'game-zero-v1';
export const HUNT_KEY = 'bored.hunt.' + HUNT_ID;
export const ROMAN = ['','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII'];
export const STAGES = Object.freeze([
  {game:'library',event:'start',fragment:'G',next:'Among kings and queens, a knight begins with a taste for salt.'},
  {game:'chess',event:'opening',fragment:'A',next:'Far beyond the familiar fleet, a forgotten vessel awaits a pilot who has lost their way. Seek the islands where the world is never quite the same.',config:{from:57,to:40,ply:0}},
  {game:'f-14',event:'land',fragment:'M',next:'The battlefield hides something older than the war. Beneath a glint of gold, the earth remembers.',config:{x:10000,z:-28000}},
  {game:'tank2',event:'land',fragment:'E',next:'Where the road rises above the earth, another path lies beyond its shadow. Only those willing to leave the road behind will find it.',config:{burialDepth:18}},
  {game:'trackbound',event:'land',fragment:'Z',next:'Where words cross and answers meet, the darkest corner keeps a secret of its own.',config:{track:'overpass',link:3,side:1,offset:22,drop:9}},
  {game:'crossword',event:'corner',fragment:'E',next:'In a world where everything comes in pairs, one forgotten face waits alone.'},
  {game:'memory',event:'orphan',fragment:'R',next:'When the quickest hand usually wins, patience may be the only weapon that matters.'},
  {game:'quickdraw',event:'hold',fragment:'O',next:'Three notes from the creator whisper a letter each: first the fleets at war, then the winding road above the earth, and finally the two paddles of old. Together they name what the library has lost.'},
  {game:'library',event:'terminal',fragment:'0',next:'I speak without a mouth and answer without a voice. In the library, seek the name of what comes back to you.'},
  {game:'library',event:'echo',fragment:'X',next:'The answer has returned, but its reflection is wrong. In the place that remembers your discoveries, find the reversed word RORRIM.'},
  {game:'library',event:'mirror',fragment:'I',next:'Two to the power of eleven. The creator left a note there, written three letters ahead of the truth.'},
  {game:'library',event:'signal',fragment:'V',next:'Twelve marks now remain. Read them in Roman-numeral order, then enter the whole key in the recovery terminal.'},
  {game:'library',event:'unlock',fragment:null,next:'You found it. I wondered how long it would take.'}
]);
const NOTES = {battleship:'N',trackbound:'U',pong:'L'};
const SEARCH = Object.values(NOTES).join('').toLowerCase();
export const ACCESS_KEY = STAGES.map(s=>s.fragment||'').join('');
// Preserve the old completion code 10. New progress skips that code.
export const HUNT_FINISH = STAGES.length + 1;
export const normalizeProgress = value => Number.isInteger(value) && value >= 0 && value <= HUNT_FINISH ? value : 0;
export const huntUnlocked = (n=readHunt()) => n===10 || n===HUNT_FINISH;
const count = n => n>10?n-1:n===10?9:n;
const stageAt = n => huntUnlocked(n)?null:STAGES[count(n)];

export function advanceProgress(progress,game,event) {
  const n=normalizeProgress(progress),stage=stageAt(n);
  return stage?.game===game&&stage.event===event?(n===9?11:n+1):n;
}
export function readHunt() { try{return normalizeProgress(JSON.parse(localStorage.getItem(HUNT_KEY)||'0'));}catch{return 0;} }
function storeHunt(n){try{localStorage.setItem(HUNT_KEY,JSON.stringify(n));}catch{}}
export function mergeHunt(n){const old=readHunt(),next=huntUnlocked(old)?old:huntUnlocked(normalizeProgress(n))?normalizeProgress(n):Math.max(old,normalizeProgress(n));if(next!==old)storeHunt(next);return next!==old;}
export function huntConfig(slug,ordinary=true){const n=readHunt(),s=stageAt(n);return ordinary&&s?.game===slug&&slug!=='library'?{...s.config,game:slug,stage:n+1}:null;}
export function huntNote(slug){if(readHunt()===12&&slug==='2048')return ' · [Archive: VLJQDO]';return readHunt()===8&&NOTES[slug]?' · [Archive: '+NOTES[slug]+']':'';}

// Runs in the game's own document before game code, with no access to hub credentials.
export function installHuntFrame(config,token){
  if(!config)return;
  let sent=false;
  const complete=event=>{if(sent)return;sent=true;parent.postMessage({type:'bored:hunt-found',token,game:config.game,event},'*');};
  window.__boredHunt={...config,complete,
    // A relic inside ordinary terrain; the arena and combat are unchanged.
    tankTarget(world,cell){
      const x=(Math.floor(world.width/2)+.5)*cell;
      for(let y=100;y<world.height*cell-40;y+=cell)
        if(world.solid(x,y))return {x,y:y+config.burialDepth};
      return null;
    },
    trackTarget(frame){return {x:frame.p[0]+frame.x[0]*config.offset,y:frame.p[1]-config.drop,z:frame.p[2]+frame.x[2]*config.offset};}
  };
  if(config.game!=='crossword')return;
  // Handcrafted interlocking crossword, independent of the daily generator.
  const rows=['######A#T','CARRIER#A','#R####C#N','#C##TRACK','#H####D##','#I##CHESS','#V#P####C','MEMORY##O','###N####R','KNIGHT##E'];
  const hints={ARCADE:'A room full of coin-operated games',TANK:'Armored military vehicle with tracks',CARRIER:'Warship from which aircraft take off',ARCHIVE:'Collection of preserved records',TRACK:'Course around which cars race',CHESS:'Board game with kings and queens',SCORE:'Points earned in a game',PONG:'Classic arcade game with two paddles',MEMORY:'Ability to recall information',KNIGHT:'Chess piece that moves in an L shape'};
  const width=rows[0].length,height=rows.length,solution=rows.join('');
  const white=i=>i>=0&&i<solution.length&&solution[i]!=='#';
  const entries=[],numbers=new Map(),membership=new Map();
  let number=0;
  for(let i=0;i<solution.length;i++){
    if(!white(i))continue;
    const across=(i%width===0||!white(i-1))&&i%width<width-1&&white(i+1);
    const down=!white(i-width)&&white(i+width);
    if(!across&&!down)continue;
    numbers.set(i,++number);
    for(const [dir,starts] of [['across',across],['down',down]]){
      if(!starts)continue;
      const cells=[];let j=i;
      while(white(j)){cells.push(j);if(dir==='across'&&j%width===width-1)break;j+=dir==='across'?1:width;}
      const answer=cells.map(k=>solution[k]).join('');
      const entry={number,dir,cells,hint:hints[answer]};entries.push(entry);
      for(const k of cells){if(!membership.has(k))membership.set(k,{});membership.get(k)[dir]=entry;}
    }
  }
  document.addEventListener('DOMContentLoaded',()=>{
    const pane=document.createElement('section');pane.id='archive-crossword';
    pane.style.cssText='position:fixed;inset:0;z-index:10000;background:#f5f2ea;color:#29251e;overflow:auto;padding:clamp(12px,3vw,28px);font:15px/1.45 system-ui;user-select:none';
    document.querySelector('#app')?.setAttribute('hidden','');
    const heading=document.createElement('h2');heading.textContent='Archive crossword';
    const desc=document.createElement('p');desc.textContent='Complete the grid. Then look where words cannot go.';desc.style.margin='4px 0 16px';
    const content=document.createElement('div');content.style.cssText='display:flex;justify-content:center;align-items:flex-start;gap:24px;flex-wrap:wrap;max-width:850px;margin:auto';
    const board=document.createElement('div');board.style.cssText='flex:0 1 390px;min-width:0;width:100%;max-width:390px';
    const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat('+width+',minmax(0,1fr));gap:1px;background:#29251e;border:1px solid #29251e;width:100%';
    const current=document.createElement('p');current.style.cssText='min-height:44px;margin:0 0 6px;font-weight:600';board.append(current,grid);
    const fields=new Map(),clueButtons=new Map();let active=-1,dir='across',corner=null;
    const entryAt=i=>membership.get(i)?.[dir]||membership.get(i)?.across||membership.get(i)?.down;
    function paint(){
      const e=entryAt(active);if(e)dir=e.dir;
      for(const [i,f] of fields)f.style.background=i===active?'#bdd0dc':e?.cells.includes(i)?'#e4eaee':'#fffdf7';
      for(const [clue,b] of clueButtons){b.style.background=clue===e?'#e4eaee':'transparent';b.setAttribute('aria-pressed',String(clue===e));}
      if(e)current.textContent=e.number+' '+(e.dir==='across'?'Across':'Down')+' — '+e.hint;
    }
    function go(i,d=dir){const f=fields.get(i);if(!f)return;active=i;dir=d;f.focus({preventScroll:true});f.select();paint();}
    function step(i,delta){const e=entryAt(i),j=e?.cells[e.cells.indexOf(i)+delta];if(j!==undefined)go(j,e.dir);}
    function check(){
      const solved=[...fields].every(([i,f])=>f.value===solution[i]);
      corner.disabled=!solved;corner.style.background=solved?'#8f7138':'#29251e';corner.textContent=solved?'◇':'';
      corner.setAttribute('aria-label',solved?'Investigate the dark corner':'Black square');
      desc.textContent=solved?'The dark corner has changed.':'Complete the grid. Then look where words cannot go.';
    }
    function put(i,letters){
      const e=entryAt(i);if(!e)return;let j=e.cells.indexOf(i);
      for(const ch of letters.toUpperCase().replace(/[^A-Z]/g,'')){
        const k=e.cells[j];if(k===undefined)break;fields.get(k).value=ch;j++;
      }
      go(e.cells[Math.min(j,e.cells.length-1)],e.dir);check();
    }
    function erase(i,back){const f=fields.get(i);if(f.value||!back)f.value='';else{step(i,-1);fields.get(active).value='';}check();}
    function choose(e){go(e.cells.find(i=>!fields.get(i).value)??e.cells[0],e.dir);}
    for(let i=0;i<solution.length;i++){
      if(!white(i)){
        if(i===0){corner=document.createElement('button');corner.type='button';corner.disabled=true;corner.setAttribute('aria-label','Black square');corner.style.cssText='aspect-ratio:1;background:#29251e;color:white;border:0;font-size:20px;padding:0';corner.onclick=()=>{if(!corner.disabled)complete('corner');};grid.append(corner);}
        else{const block=document.createElement('div');block.style.cssText='aspect-ratio:1;background:#29251e';block.setAttribute('aria-hidden','true');grid.append(block);}
        continue;
      }
      const cell=document.createElement('div');cell.style.cssText='position:relative;aspect-ratio:1;min-width:0';
      const f=document.createElement('input');f.type='text';f.maxLength=1;f.autocomplete='off';f.autocapitalize='characters';f.spellcheck=false;
      f.setAttribute('aria-label','Row '+(Math.floor(i/width)+1)+', column '+(i%width+1));
      f.style.cssText='display:block;width:100%;height:100%;min-width:0;text-align:center;font:bold clamp(14px,4vw,22px) monospace;border:0;border-radius:0;padding:6px 0 0;background:#fffdf7;color:#29251e;outline:none;user-select:text';
      fields.set(i,f);cell.append(f);grid.append(cell);
      if(numbers.has(i)){const n=document.createElement('span');n.textContent=numbers.get(i);n.style.cssText='position:absolute;left:2px;top:0;font:10px system-ui;pointer-events:none';cell.append(n);}
      f.onfocus=()=>{active=i;f.select();paint();};
      f.onpointerdown=()=>{if(document.activeElement===f&&membership.get(i)?.across&&membership.get(i)?.down){dir=dir==='across'?'down':'across';paint();}};
      f.oninput=()=>{const value=f.value.toUpperCase().replace(/[^A-Z]/g,'');if(value)put(i,value);else{f.value='';check();}};
      f.onpaste=e=>{e.preventDefault();put(i,e.clipboardData?.getData('text')||'');};
      f.onkeydown=e=>{
        if(e.ctrlKey||e.metaKey||e.altKey)return;
        const k=e.key;
        if(/^[a-z]$/i.test(k)){e.preventDefault();put(i,k);return;}
        if(k==='Backspace'||k==='Delete'){e.preventDefault();erase(i,k==='Backspace');return;}
        if(k==='Enter'||k===' '){e.preventDefault();const m=membership.get(i);if(m?.across&&m?.down){dir=dir==='across'?'down':'across';paint();}return;}
        if(k==='Tab'){e.preventDefault();const n=entries.indexOf(entryAt(i));choose(entries[(n+(e.shiftKey?-1:1)+entries.length)%entries.length]);return;}
        const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-width,ArrowDown:width}[k];
        if(delta){e.preventDefault();const d=Math.abs(delta)===1?'across':'down';let j=i+delta;while(j>=0&&j<solution.length&&(d==='down'||Math.floor(j/width)===Math.floor(i/width))){if(white(j)){go(j,d);return;}j+=delta;}dir=d;paint();}
      };
    }
    // Do not let the normal crossword's document-wide shortcuts consume input.
    pane.addEventListener('keydown',e=>e.stopPropagation());
    const clues=document.createElement('div');clues.style.cssText='flex:1 1 270px;max-width:410px;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;font-size:13px';
    for(const d of ['across','down']){
      const col=document.createElement('div'),title=document.createElement('strong');title.textContent=d==='across'?'Across':'Down';col.append(title);
      for(const e of entries.filter(x=>x.dir===d)){
        const b=document.createElement('button');b.type='button';b.textContent=e.number+'. '+e.hint;
        b.setAttribute('aria-label',e.number+' '+title.textContent+': '+e.hint);
        b.style.cssText='display:block;width:100%;text-align:left;border:0;border-radius:3px;background:transparent;color:#29251e;padding:6px 3px;margin-top:3px;font:inherit;cursor:pointer';
        b.onclick=()=>choose(e);clueButtons.set(e,b);col.append(b);
      }clues.append(col);
    }
    const help=document.createElement('p');help.textContent='Click a clue to select its word. Use arrow keys to move, Enter to switch direction, and Backspace or Delete to erase.';help.style.cssText='font-size:12px;color:#6b6558;max-width:850px;margin:12px auto 0';
    content.append(board,clues);pane.append(heading,desc,content,help);document.body.append(pane);check();choose(entries.find(e=>e.dir==='across'));
  },{once:true});
}
export function huntFrameHead(config,token){return config?'<script>('+installHuntFrame.toString()+')('+JSON.stringify(config)+','+JSON.stringify(token)+');</'+'script>':'';}

const make=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
let callbacks={};
export function initHunt(options){callbacks=options;renderArchive();}
export function completeHunt(game,event,crashed=false){
  const old=readHunt(),next=advanceProgress(old,game,event);if(next===old)return false;
  storeHunt(next);renderArchive();callbacks.changed?.();callbacks.announce?.(count(next));
  if(game!=='library'||['echo','mirror','signal'].includes(event))showFragment(count(next),game==='f-14'&&crashed===true);
  return true;
}
function modal(title){document.getElementById('hunt-dialog')?.remove();const d=make('dialog');d.id='hunt-dialog';d.style.cssText='max-width:min(540px,92vw);max-height:88vh;overflow:auto;background:#f5f2ea;color:#29251e;border:1px solid #b8ad95;border-radius:12px;padding:24px;font:15px/1.5 system-ui;z-index:2147483646';const close=make('button','Close');close.style.cssText='float:right';close.onclick=()=>d.close();d.append(close,make('h2',title));d.addEventListener('close',()=>d.remove(),{once:true});(document.fullscreenElement||document.webkitFullscreenElement||document.body).append(d);d.showModal();return d;}
function showFragment(n,crashed=false){const d=modal('Fragment '+ROMAN[n]);if(crashed)d.append(make('p','Close enough.'));if(STAGES[n-1].fragment){const s=make('p',STAGES[n-1].fragment);s.style.cssText='font:700 44px monospace;text-align:center;color:#8f7138';d.append(s);}d.append(make('p',STAGES[n-1].next),make('p','Your discoveries are saved in Settings → The Archive.'));}
export function renderArchive(){
  const panels=document.querySelector('#settings .settings-panels');if(!panels)return;
  let panel=document.getElementById('hunt-archive');const raw=readHunt(),n=count(raw),unlocked=huntUnlocked(raw);
  if(!n){panel?.remove();return;}
  if(!panel){panel=make('section',undefined,'settings-panel');panel.id='hunt-archive';panels.append(panel);}
  panel.replaceChildren(make('h3','The Archive'),make('p',n+' / '+STAGES.length+' fragments recovered'));
  const symbols=make('div');symbols.style.cssText='display:flex;gap:6px;flex-wrap:wrap;margin:12px 0';
  for(let i=0;i<STAGES.length;i++){const s=make('span',ROMAN[i+1]+(i<n&&STAGES[i].fragment?' · '+STAGES[i].fragment:''));s.style.cssText='padding:5px 8px;border:1px solid #b8ad95;border-radius:4px;'+(i>=n?'opacity:.4':'');symbols.append(s);}
  panel.append(symbols,make('p',unlocked?'Game Zero has been restored.':STAGES[n-1].next));
  const details=make('details');details.append(make('summary','Recovered clues'));for(let i=0;i<n;i++)details.append(make('p',ROMAN[i+1]+' — '+STAGES[i].next));panel.append(details);
  if(raw===13){const open=make('button','Open recovery terminal');open.onclick=terminal;panel.append(open);}
  if(raw===11){const mirror=make('button','RORRIM');mirror.type='button';mirror.onclick=()=>completeHunt('library','mirror');panel.append(mirror);}
  if(unlocked){const play=make('button','Play Game Zero');play.onclick=playZero;panel.append(play);}
}
export function renderHuntLibrary(grid,filter,category){
  const n=readHunt();if(category!=='All'&&!(huntUnlocked(n)&&category==='Puzzle'))return;
  let name,detail,action;
  if(n===0&&!filter){name='—';detail='An entry without a name.';action=()=>{if(completeHunt('library','start'))showFragment(1);};}
  else if((n===8||n===9||n===13)&&filter===SEARCH){name='[NULL]';detail='Recovered entry';action=()=>{if(n===8){completeHunt('library','terminal');showFragment(9);}else if(n===13)terminal();else showFragment(9);};}
  else if(n===9&&filter==='echo'){name='[ECHO]';detail='A returning signal.';action=()=>completeHunt('library','echo');}
  else if(n===12&&filter==='signal'){name='[SIGNAL]';detail='Decoded transmission.';action=()=>completeHunt('library','signal');}
  else if(huntUnlocked(n)&&(!filter||'game zero'.includes(filter))){name='Game Zero';detail='Restore the Archive across nineteen sectors.';action=playZero;}
  if(!action)return;
  const row=make('div',undefined,'row'),card=make('button',undefined,'card'),art=make('span','0','preview');art.style.cssText='display:grid;place-items:center;background:#25251f;color:#bba46d;min-width:72px;font:38px monospace';
  const content=make('span',undefined,'text');content.append(make('span',name,'name'),make('span',detail,'detail'));card.type='button';if(huntUnlocked(n))card.dataset.slug='game-zero';card.append(art,content);card.onclick=action;row.append(card);grid.append(row);
}
function terminal(){if(readHunt()!==13)return;const d=modal('BORED RECOVERY TERMINAL');d.append(make('p',STAGES[11].next));const f=make('form'),input=make('input'),submit=make('button','Restore'),status=make('p');input.required=true;input.autocomplete='off';input.setAttribute('aria-label','Access key');submit.type='submit';f.append(input,submit,status);f.onsubmit=e=>{e.preventDefault();if(input.value.trim().toUpperCase()!==ACCESS_KEY){status.textContent='Key rejected. Check the Archive.';return;}if(completeHunt('library','unlock')){d.close();showFragment(STAGES.length);}};d.append(f);}

function playZero(){if(huntUnlocked())callbacks.playZero?.();}
