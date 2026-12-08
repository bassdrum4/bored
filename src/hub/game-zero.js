import { readStored, writeStored, readRaw } from './store.js';

// Secret game: no public catalog entry, no network or score writes.
const ORIGINAL_ROOMS = [
 ['Wake','Something is still running. Collect the data shard and find the exit.','########|#@  * E#|#      #|########'],
 ['Power','Push the power core onto the amber socket. The exit needs power.','#########|#@      #|#  $ . E#|#       #|#########'],
 ['Airlock','Power opens the sealed passage.','##########|#@   #  E#|# $  + * #|#  . #   #|##########'],
 ['Crossfeed','Two sockets. One circuit. Both must be powered.','#########|#@      #|# $ # . #|#   #   #|# $   .E#|#       #|#########'],
 ['Cold storage','The core needs to come around the partition.','###########|#@     # E#|# $ #  + *#|#   # .#  #|#      #  #|#      #  #|###########'],
 ['Bad wiring','The station was not designed to be repaired from this side.','###########|#  .  #  E#|# $ # + * #|# @ # #   #|# $   .   #|###########'],
 ['Interference','Red interference is impassable. Route around it.','###########|#@       E#|# #~~~# # #|# $   .   #|#   *     #|###########'],
 ['Isolation','A single core controls a distant gate.','###########|#@   #  *E#|#  $ + #  #|# # .#    #|#    #    #|###########'],
 ['Deep storage','Re-route both cores before recovering the data.','###########|#@  #    E#|# $ # +####|#   #   * #|# $ . .   #|###########'],
 ['Double lock','Everything on the other side is still intact.','#############|#@    #     #|# $ . +  *  #|#   # # #   #|# $ . # +  E#|#     #     #|#############'],
 ['Zero hour','The signal is getting stronger. Find a safe route.','#############|#@        * #|# $ #~~~~ # #|#   .#      #|# $  # +##  #|#    . #  E #|#      #    #|#############'],
 ['The core','Recover the last two shards. Restore the entire system.','#############|#@    # *  E#|# $ # + #   #|#   # #  *  #|# $   .     #|#   . #~    #|#############']
];
// Keep the original rooms, but interleave new challenge types.
const NEW_ROOMS = [
 ['Phase shift','Step on the violet switch to toggle the violet gate. No cores required.','#########|#@  !   #|#####%###|# *   E #|#########'],
 ['Glacier','Blue ice carries you until solid ground or a wall stops you. Use the stopping points.','##########|#@ iii #E#|# #i#i # #|# *iii   #|#   #    #|##########'],
 ['Security sweep','Red security pulses alternate each move. Wait with Space to cross when safe.','##########|#@  1  *E#|#####2####|#   *    #|##########'],
 ['Wormhole','Enter a cyan portal to emerge at its partner. Recover the isolated data.','###########|#@  o#o *E#|#    #    #|###########'],
 ['Key exchange','Find the gold key. It opens the gold door permanently.','###########|#@ k#   *E#|#   K  #  #|#   #     #|###########'],
 ['Terminal sequence','Activate the three numbered terminals in ascending order. Skipping a number resets the sequence.','###########|#@ C    E #|# ### ### #|# A   B * #|###########'],
 ['Final transmission','Combine switches, keys, ice and the pulse field. Recover the final signal.','#############|#@  !# k   E#|#    % K#   #|# *  # i1  *#|#    # i2   #|#############']
];
export const ZERO_ROOMS = [
 ...ORIGINAL_ROOMS.slice(0,2),NEW_ROOMS[0],ORIGINAL_ROOMS[2],NEW_ROOMS[1],ORIGINAL_ROOMS[3],
 NEW_ROOMS[2],ORIGINAL_ROOMS[4],NEW_ROOMS[3],ORIGINAL_ROOMS[5],NEW_ROOMS[4],ORIGINAL_ROOMS[6],
 NEW_ROOMS[5],...ORIGINAL_ROOMS.slice(7),NEW_ROOMS[6]
];
// Old checkpoints are keyed by room identity instead of by shifted position.
const LEGACY_MAP=ORIGINAL_ROOMS.map(r=>ZERO_ROOMS.indexOf(r));
export function zeroRoom(rows){
 const lines=rows.split('|'),w=lines[0].length,h=lines.length,tiles=lines.join('');
 const positions=c=>[...tiles].flatMap((v,i)=>v===c?[i]:[]);
 return {w,h,tiles,plates:positions('.'),portals:positions('o'),terminals:positions('A').length+positions('B').length+positions('C').length,
 exit:tiles.indexOf('E'),start:{p:tiles.indexOf('@'),cores:positions('$'),shards:positions('*'),moves:0,switched:false,phase:0,key:false,sequence:0}};
}
export function zeroPowered(room,s){return room.plates.every(i=>s.cores.includes(i));}
export function zeroWon(room,s){return s.p===room.exit&&zeroPowered(room,s)&&s.shards.length===0&&s.sequence===room.terminals;}
export function zeroMove(room,s,dx,dy){
 const adj=i=>{const x=i%room.w+dx,y=Math.floor(i/room.w)+dy;return x>=0&&x<room.w&&y>=0&&y<room.h?y*room.w+x:-1;};
 const phase=(s.phase+1)%2;
 const powered=zeroPowered(room,s),pass=i=>i>=0&&!['#','~'].includes(room.tiles[i])&&(room.tiles[i]!=='+'||powered)&&(room.tiles[i]!=='%'||s.switched)&&(room.tiles[i]!=='K'||s.key)&&!(room.tiles[i]==='1'&&phase===1)&&!(room.tiles[i]==='2'&&phase===0);
 if(!dx&&!dy){if(!pass(s.p))return s;return {...s,phase,moves:s.moves+1};}
 let p=adj(s.p);if(!pass(p))return s;
 let cores=s.cores;
 if(cores.includes(p)){const to=adj(p);if(!pass(to)||cores.includes(to))return s;cores=cores.map(i=>i===p?to:i).sort((a,b)=>a-b);}
 // Ice continues in the same direction until a non-ice tile or an obstacle.
 while(room.tiles[p]==='i'){const to=adj(p);if(!pass(to)||cores.includes(to))break;p=to;}
 if(room.tiles[p]==='o'&&room.portals.length===2){const to=room.portals.find(i=>i!==p);if(!cores.includes(to))p=to;}
 const tile=room.tiles[p];
 let sequence=s.sequence;if(['A','B','C'].includes(tile)){const index='ABC'.indexOf(tile);if(index===sequence)sequence++;else if(index>=sequence)sequence=0;}
 return {p,cores,shards:s.shards.filter(i=>i!==p),moves:s.moves+1,phase,switched:tile==='!'?!s.switched:s.switched,key:s.key||tile==='k',sequence};
}
// The generated game runs in a separate document, outside this module’s scope.
function runZero(rooms,roomOf,powered,won,move,legacyMap,readStored,writeStored,readRaw){
 const key='bored.hunt.game-zero.campaign-v3',el=id=>document.getElementById(id);
 let data={unlocked:0,level:0,best:{},finished:false},history=[];
 try{const raw=readStored(key,null);if(raw&&Number.isInteger(raw.unlocked)&&raw.unlocked>=0&&raw.unlocked<rooms.length)data={...data,...raw};}catch{}
 try{if(readRaw(key)===null){const old=readStored('bored.hunt.game-zero.campaign-v2',null);if(old&&Number.isInteger(old.unlocked)&&legacyMap[old.unlocked]!==undefined){data.unlocked=legacyMap[old.unlocked];data.level=legacyMap[old.level]??0;data.best=Object.fromEntries(Object.entries(old.best||{}).filter(([i])=>legacyMap[i]!==undefined).map(([i,v])=>[legacyMap[i],v]));if(old.checkpoint)data.checkpoint={...old.checkpoint,switched:false,phase:0,key:false,sequence:0};if(old.finished)data.unlocked=Math.min(rooms.length-1,data.unlocked+1);}}}catch{}
 let level=Math.min(data.unlocked,Math.max(0,Number(data.level)||0)),room,state;
 function save(){writeStored(key,{...data,level,checkpoint:state});}
 function valid(s){return s&&Number.isInteger(s.p)&&s.p>=0&&s.p<room.tiles.length&&Array.isArray(s.cores)&&s.cores.length===room.start.cores.length&&Array.isArray(s.shards)&&s.shards.every(i=>room.start.shards.includes(i))&&Number.isInteger(s.moves)&&s.moves>=0&&[0,1].includes(s.phase)&&typeof s.switched==="boolean"&&typeof s.key==="boolean"&&Number.isInteger(s.sequence)&&s.sequence>=0&&s.sequence<=room.terminals&&[s.p,...s.cores].every(i=>Number.isInteger(i)&&i>=0&&i<room.tiles.length&&!['#','~'].includes(room.tiles[i]))&&new Set([s.p,...s.cores]).size===s.cores.length+1;}
 function load(n,restore=false){
  level=n;room=roomOf(rooms[n][2]);state=restore&&valid(data.checkpoint)?data.checkpoint:room.start;history=[];save();draw();
 }
 function draw(){
  const on=powered(room,state),finished=won(room,state);
  el('chapter').textContent='SECTOR '+String(level+1).padStart(2,'0')+' / '+rooms.length;
  el('room-name').textContent=rooms[level][0];el('brief').textContent=rooms[level][1];
  el('moves').textContent=state.moves;el('power').textContent=room.plates.filter(i=>state.cores.includes(i)).length+'/'+room.plates.length;
  el('data').textContent=(room.start.shards.length-state.shards.length)+'/'+room.start.shards.length;
  el('extra').textContent=room.terminals?'Sequence '+state.sequence+'/'+room.terminals:room.tiles.includes('1')?'Next safe field: '+(state.phase===0?'B':'A'):room.tiles.includes('!')?'Switch '+(state.switched?'ON':'OFF'):room.tiles.includes('k')?'Key '+(state.key?'FOUND':'MISSING'):'';
  el('extra').hidden=!el('extra').textContent;
  const board=el('board');board.style.setProperty('--cols',room.w);board.style.setProperty('--rows',room.h);board.replaceChildren();
  for(let i=0;i<room.tiles.length;i++){
   const tile=room.tiles[i],c=document.createElement('div');c.className='tile';
   if(tile==='#')c.classList.add('wall');if(tile==='~')c.classList.add('hazard');
   if(tile==='+')c.classList.add('gate',on?'open':'closed');
   if(tile==='.'){c.classList.add('socket');if(state.cores.includes(i))c.classList.add('charged');}
   if(tile==='E')c.classList.add('exit',on&&!state.shards.length&&state.sequence===room.terminals?'ready':'locked');
   if(tile==='!'){c.classList.add('switch');c.textContent=state.switched?'ON':'OFF';}
   if(tile==='%')c.classList.add('violet-gate',state.switched?'open':'closed');
   if(tile==='i')c.classList.add('ice');
   if(tile==='o')c.classList.add('portal');
   if(tile==='1'||tile==='2'){c.classList.add('pulse',(tile==='1'?state.phase===0:state.phase===1)?'danger':'safe');c.textContent=tile==='1'?'A':'B';}
   if(tile==='k'&&!state.key){c.classList.add('key');c.textContent='◆';}
   if(tile==='K')c.classList.add('key-gate',state.key?'open':'closed');
   if(['A','B','C'].includes(tile)){c.classList.add('terminal');if('ABC'.indexOf(tile)<state.sequence)c.classList.add('charged');c.textContent=String('ABC'.indexOf(tile)+1);}
   if(state.shards.includes(i)){const b=document.createElement('span');b.className='shard';c.append(b);}
   if(state.cores.includes(i)){const b=document.createElement('span');b.className='core';c.append(b);}
   if(i===state.p){const b=document.createElement('span');b.className='pilot';c.append(b);}
   board.append(c);
  }
  el('wait').hidden=!room.tiles.includes('1')&&!room.tiles.includes('2');el('undo').disabled=!history.length;el('next').hidden=!finished||level===rooms.length-1;
  el('result').hidden=!finished;el('result-title').textContent=level===rooms.length-1?'SYSTEM RESTORED':'SECTOR RESTORED';
  el('result-copy').textContent=level===rooms.length-1?'The Archive is whole. Signal recovered. You found Game Zero.':'Signal stable. Continue to the next sector.';
  const select=el('sectors');select.replaceChildren();
  rooms.forEach((r,i)=>{const b=document.createElement('button');b.textContent=String(i+1).padStart(2,'0');b.disabled=i>data.unlocked;b.className=i===level?'selected':data.best[i]!==undefined?'done':'';b.title=r[0];b.setAttribute('aria-label','Sector '+(i+1)+': '+r[0]);b.onclick=()=>load(i);select.append(b);});
 }
 function step(dx,dy){
  if(won(room,state))return;const next=move(room,state,dx,dy);
  if(next===state)return;history.push(state);if(history.length>500)history.shift();state=next;
  if(won(room,state)){data.best[level]=Math.min(data.best[level]??Infinity,state.moves);data.unlocked=Math.max(data.unlocked,Math.min(rooms.length-1,level+1));if(level===rooms.length-1)data.finished=true;}
  save();draw();
 }
 function undo(){if(history.length){state=history.pop();save();draw();}}
 el('wait').onclick=()=>step(0,0);el('undo').onclick=undo;el('reset').onclick=()=>load(level);el('next').onclick=()=>{if(won(room,state)&&level<rooms.length-1)load(level+1);};
 for(const b of document.querySelectorAll('[data-move]'))b.onclick=()=>step(...b.dataset.move.split(',').map(Number));
 addEventListener('keydown',e=>{if(e.ctrlKey||e.metaKey||e.altKey)return;const k=e.key.toLowerCase(),d={arrowleft:[-1,0],a:[-1,0],arrowright:[1,0],d:[1,0],arrowup:[0,-1],w:[0,-1],arrowdown:[0,1],s:[0,1]}[k];if(d){e.preventDefault();step(...d);}else if(k===' '){e.preventDefault();step(0,0);}else if(k==='z'){e.preventDefault();undo();}else if(k==='r'&&!e.shiftKey){e.preventDefault();load(level);}else if(k==='enter'&&won(room,state)&&level<rooms.length-1){e.preventDefault();load(level+1);}});
 load(level,true);
}
export function gameZeroHTML(){return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Game Zero</title><style>
*{box-sizing:border-box} [hidden]{display:none!important} html,body{margin:0;min-height:100%;background:#12191d;color:#e4eee9;font:15px/1.45 system-ui,sans-serif} body{background:radial-gradient(ellipse at 45% 20%,#213536,#11181c 70%)} button{font:inherit;color:inherit;background:#1c292e;border:1px solid #465d60;border-radius:5px;padding:9px 13px;cursor:pointer}button:hover:not(:disabled){background:#30464a;border-color:#83ccb9}button:disabled{opacity:.3;cursor:default}button:focus-visible{outline:2px solid #92edd2}main{max-width:1100px;margin:auto;padding:clamp(16px,3vw,36px)}header{display:flex;justify-content:space-between;align-items:center;gap:16px;border-bottom:1px solid #3b5354;padding-bottom:12px;margin-bottom:18px}.wordmark{font:800 clamp(24px,4vw,40px)/1 monospace;letter-spacing:.15em;color:#9be3cd}.sub{font:11px monospace;letter-spacing:.22em;color:#8aaca7;margin-top:7px} .chapter{font:12px monospace;letter-spacing:.13em;color:#a2c7bc} .layout{display:grid;grid-template-columns:minmax(0,1fr) minmax(200px,260px);gap:24px;align-items:start} h1,h2,p{margin:0}h1{font-size:clamp(22px,4vw,32px);font-weight:600}#brief{color:#acc3bd;margin:6px 0 14px;min-height:23px}.viewport{position:relative;background:#101719;border:1px solid #3a5556;border-radius:10px;padding:clamp(7px,1.5vw,15px);box-shadow:0 16px 50px #060a0b80}.board{display:grid;grid-template-columns:repeat(var(--cols),minmax(0,1fr));width:100%;max-width:720px;margin:auto;gap:2px}.tile{aspect-ratio:1;background:#263235;border:1px solid #304145;position:relative;display:grid;place-items:center;min-width:0}.wall{background:linear-gradient(150deg,#435054,#303c40);border:1px solid #607175;box-shadow:inset 0 -4px #222e32}.socket{background:#3d3728}.socket:after{content:"";position:absolute;inset:16%;border:2px dashed #d8ae69;border-radius:50%}.charged{background:#2b4d43}.charged:after{border-color:#80e5b6}.core{z-index:2;width:76%;height:76%;background:linear-gradient(145deg,#c1a575,#806138);border:2px solid #e7c98a;border-radius:13%;box-shadow:inset 0 0 0 4px #725739,0 4px 0 #111a1c}.core:after{content:"";display:block;width:30%;height:30%;background:#f6dc9a;margin:35%;border-radius:50%}.pilot{z-index:3;width:70%;height:70%;background:#80dac2;border:2px solid #c7fff0;border-radius:25% 25% 35% 35%;box-shadow:0 0 14px #75e6b665,inset 0 -5px #3c9f8c}.pilot:before{content:"";position:absolute;left:32%;right:32%;top:31%;height:15%;border-radius:4px;background:#172e32}.shard{width:40%;height:40%;background:#b5deff;transform:rotate(45deg);box-shadow:0 0 14px #6fbefc;z-index:1}.gate.closed{background:repeating-linear-gradient(90deg,#5a4540 0 8%,#a66c55 8% 13%,#4b3837 13% 24%)}.gate.open{border:2px solid #7bd3b6;background:#253d35}.exit{border:2px solid #856f57;background:#3b342d}.exit:after{content:"↗";font:700 clamp(10px,3vw,26px) monospace;color:#a48d72}.exit.ready{background:#244c3e;border-color:#7ce5b0;box-shadow:inset 0 0 12px #67d5a955}.exit.ready:after{color:#b8ffd1}.hazard{background:repeating-linear-gradient(135deg,#472e31 0 8px,#a85353 8px 10px,#472e31 10px 16px)}aside{display:grid;gap:14px}.panel{padding:14px;border:1px solid #405557;border-radius:8px;background:#1a2629}.panel h2{font:600 12px monospace;letter-spacing:.1em;color:#b2cec7;margin-bottom:12px}.stat{display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-bottom:1px solid #344447}.stat:last-child{border:0}.stat b{font-family:monospace;color:#b2f6d9}.sectors{display:grid;grid-template-columns:repeat(4,1fr);gap:5px}.sectors button{padding:7px 0;font:12px monospace}.sectors .selected{border-color:#92edd2;background:#365b53}.sectors .done{color:#8fe3b8}.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.actions #next{background:#326655;border-color:#83d4b6;font-weight:700}.pad{display:grid;grid-template-columns:repeat(3,44px);gap:5px;justify-content:center;margin:10px auto}.pad button{padding:10px 0;font-size:19px;line-height:1}.muted{color:#9db4ae;font-size:12px}.legend{display:flex;gap:8px 16px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:#aac1b8}.legend i{display:inline-block;width:10px;height:10px;margin-right:5px;border-radius:2px}.result{margin-top:14px;border:1px solid #79d5b0;background:#1e493b;padding:16px;border-radius:7px}.result h2{color:#b8ffda;font:700 17px monospace;margin-bottom:5px}@media(max-width:740px){.layout{grid-template-columns:1fr;gap:12px}aside{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.controls{grid-column:1/-1}.viewport{padding:6px}main{padding:12px}.panel{padding:10px}.legend{font-size:11px}}
.tile.switch,.tile.terminal{font:700 clamp(9px,2vw,16px) monospace;color:#ead5ff;background:#58376c}.tile.terminal.charged{background:#29654c;color:#c0ffe4}.violet-gate.closed{background:repeating-linear-gradient(90deg,#382945 0 15%,#9c73c9 15% 25%)}.violet-gate.open{border:2px solid #b98aeb;background:#3b3051}.ice{background:linear-gradient(135deg,#8bc7e5,#3a6f98);border:1px solid #b1e8ff}.portal{background:radial-gradient(ellipse,#143d47 12%,#89edff 24%,#27566d 42%,#263235 70%);box-shadow:inset 0 0 9px #9deaff}.pulse{font:700 13px monospace;color:#fff}.pulse.danger{background:repeating-linear-gradient(135deg,#6b3333 0 7px,#e65a5a 7px 10px)}.pulse.safe{background:#285b49}.key{color:#f9d278;font-size:22px;text-shadow:0 0 7px #f9d278}.key-gate.closed{background:repeating-linear-gradient(90deg,#684921 0 12%,#e0b75d 12% 20%)}.key-gate.open{border:2px solid #e0b75d;background:#3d3929}
</style></head><body><main><header><div><div class="wordmark">GAME ZERO</div><div class="sub">ARCHIVE RECOVERY SYSTEM</div></div><div class="chapter" id="chapter"></div></header><div class="layout"><section><h1 id="room-name"></h1><p id="brief"></p><div class="viewport"><div class="board" id="board" role="img" aria-label="Current puzzle room"></div></div><div class="legend"><span><i style="background:#80dac2"></i>You</span><span><i style="background:#c1a575"></i>Power core</span><span><i style="border:1px dashed #d8ae69"></i>Socket</span><span><i style="background:#b5deff"></i>Data shard</span><span><i style="background:#a85353"></i>Interference</span></div><div class="result" id="result" hidden><h2 id="result-title"></h2><p id="result-copy"></p></div><div class="actions"><button id="wait" hidden>Wait · Space</button><button id="undo">Undo · Z</button><button id="reset">Restart room · R</button><button id="next" hidden>Next sector →</button></div></section><aside><div class="panel"><h2>SYSTEM STATUS</h2><div class="stat"><span>Moves</span><b id="moves"></b></div><div class="stat"><span>Power sockets</span><b id="power"></b></div><div class="stat"><span>Data recovered</span><b id="data"></b></div><p class="muted" id="extra" hidden></p></div><div class="panel"><h2>RECOVERED SECTORS</h2><div class="sectors" id="sectors"></div></div><div class="panel controls"><h2>CONTROLS</h2><p class="muted">Arrow keys or WASD to move. Push cores onto sockets, recover data, and reach the exit. Your checkpoint saves automatically.</p><div class="pad"><span></span><button data-move="0,-1" aria-label="Move up">↑</button><span></span><button data-move="-1,0" aria-label="Move left">←</button><button data-move="0,1" aria-label="Move down">↓</button><button data-move="1,0" aria-label="Move right">→</button></div></div></aside></div></main><script>const rooms=${JSON.stringify(ZERO_ROOMS)};const roomOf=${zeroRoom.toString()},zeroPowered=${zeroPowered.toString()},zeroWon=${zeroWon.toString()},zeroMove=${zeroMove.toString()};(${runZero.toString()})(rooms,roomOf,zeroPowered,zeroWon,zeroMove,${JSON.stringify(LEGACY_MAP)},${readStored.toString()},${writeStored.toString()},${readRaw.toString()});</script></body></html>`;}
