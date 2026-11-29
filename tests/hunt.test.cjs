const test=require('node:test'), assert=require('node:assert/strict');
const load=()=>import('../src/hub/hunt.js');
test('fragments unlock sequentially; skipping, duplicates and wrong games cannot advance',async()=>{
  const {STAGES,advanceProgress,normalizeProgress,ACCESS_KEY}=await load();
  let n=0;
  for(const [i,stage] of STAGES.entries()){
    assert.equal(advanceProgress(n,'wrong',stage.event),n);
    if(i+1<STAGES.length)assert.equal(advanceProgress(n,STAGES[i+1].game,STAGES[i+1].event),n);
    n=advanceProgress(n,stage.game,stage.event);assert.equal(n,i+1);
    assert.equal(advanceProgress(n,stage.game,stage.event),n);
  }
  assert.equal(ACCESS_KEY,'GAMEZERO0');assert.equal(normalizeProgress(11),0);
});
test('each Game Zero room is solvable by real legal moves',async()=>{
  const {ROOMS,parseRoom,moveRoom,roomSolved}=await load();
  for(const [i,rows] of ROOMS.entries()){
    assert.ok(rows.every(r=>r.length===rows[0].length));
    const start=parseRoom(rows),q=[start],seen=new Set();
    let won=false;
    for(let j=0;j<q.length;j++){
      const s=q[j],key=s.player+':'+[...s.boxes].sort((a,b)=>a-b).join(',');
      if(seen.has(key))continue;seen.add(key);
      if(roomSolved(s)){won=true;break;}
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){const n=moveRoom(s,dx,dy);if(n!==s)q.push(n);}
    }
    assert.ok(won,'room '+(i+1)+' must be solvable');
  }
});
test('progress persists locally and cloud merge cannot roll it back',async()=>{
  const {HUNT_KEY,readHunt,mergeHunt,huntConfig}=await load();
  const m=new Map();global.localStorage={getItem:k=>m.get(k),setItem:(k,v)=>m.set(k,v)};
  try{assert.equal(readHunt(),0);assert.equal(huntConfig('chess'),null);mergeHunt(1);assert.equal(readHunt(),1);assert.equal(huntConfig('chess').from,57);assert.equal(huntConfig('chess',false),null);mergeHunt(4);mergeHunt(1);assert.equal(readHunt(),4);assert.equal(JSON.parse(m.get(HUNT_KEY)),4);}
  finally{delete global.localStorage;}
});
