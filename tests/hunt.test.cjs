const test=require('node:test'), assert=require('node:assert/strict');
const load=()=>import('../src/hub/hunt.js');
test('fragments unlock sequentially; skipping, duplicates and wrong games cannot advance',async()=>{
  const {STAGES,advanceProgress,normalizeProgress,ACCESS_KEY}=await load();
  let n=0;
  for(const [i,stage] of STAGES.entries()){
    assert.equal(advanceProgress(n,'wrong',stage.event),n);
    if(i+1<STAGES.length)assert.equal(advanceProgress(n,STAGES[i+1].game,STAGES[i+1].event),n);
    n=advanceProgress(n,stage.game,stage.event);assert.equal(n,i<9?i+1:i+2);
    assert.equal(advanceProgress(n,stage.game,stage.event),n);
  }
  assert.equal(ACCESS_KEY,'GAMEZERO0XIV');assert.equal(normalizeProgress(15),0);
});
test('all Game Zero sectors are solvable by actual legal moves',async()=>{
  const {ZERO_ROOMS,zeroRoom,zeroMove,zeroWon}=await import('../src/hub/game-zero.js');
  assert.equal(ZERO_ROOMS.length,19);
  for(const [name,,rows] of ZERO_ROOMS){
    const room=zeroRoom(rows),start=room.start,q=[start],seen=new Set();
    assert.ok(rows.split('|').every(r=>r.length===room.w));
    const key=s=>JSON.stringify([s.p,s.cores,s.shards,s.switched,s.phase,s.key,s.sequence]);
    seen.add(key(start));let won=false;
    for(let j=0;j<q.length;j++){
      const s=q[j];if(zeroWon(room,s)){won=true;break;}
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[0,0]]){const n=zeroMove(room,s,dx,dy),k=key(n);if(!seen.has(k)){seen.add(k);q.push(n);}}
    }
    assert.ok(won,name+' must be solvable');
  }
});
test('progress persists locally and cloud merge cannot roll it back',async()=>{
  const {HUNT_KEY,readHunt,mergeHunt,huntConfig}=await load();
  const m=new Map();global.localStorage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
  try{assert.equal(readHunt(),0);assert.equal(huntConfig('chess'),null);mergeHunt(1);assert.equal(readHunt(),1);assert.equal(huntConfig('chess').from,57);assert.equal(huntConfig('chess',false),null);mergeHunt(4);mergeHunt(1);assert.equal(readHunt(),4);assert.equal(JSON.parse(m.get(HUNT_KEY)),4);}
  finally{delete global.localStorage;}
});

test('new sector mechanics obey switches, slide, pulse, portal, key and sequence rules',async()=>{
 const {zeroRoom,zeroMove,zeroWon}=await import('../src/hub/game-zero.js');
 const play=(rows,steps)=>{const room=zeroRoom(rows);let s=room.start;for(const [dx,dy] of steps)s=zeroMove(room,s,dx,dy);return {room,s};};
 const R=[1,0],L=[-1,0],W=[0,0];
 let v=play('#######|#@!% E#|#######',[R,R]);assert.equal(v.s.switched,true);assert.equal(v.room.tiles[v.s.p],'%');
 v=play('########|#@iii E#|########',[R]);assert.equal(v.s.p%v.room.w,5);
 v=play('######|#@1 E#|######',[R]);assert.equal(v.s.moves,0);
 v=play('######|#@1 E#|######',[W,R]);assert.equal(v.room.tiles[v.s.p],'1');
 v=play('########|#@o#o E#|########',[R]);assert.equal(v.s.p%v.room.w,4);
 v=play('########|#@kK  E#|########',[R,R]);assert.equal(v.s.key,true);assert.equal(v.room.tiles[v.s.p],'K');
 v=play('#########|#@ABC  E#|#########',[R,R,R,R,R,R]);assert.equal(zeroWon(v.room,v.s),true);
});
