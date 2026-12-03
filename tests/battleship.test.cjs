const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const {database,call,enroll,ids}=require('./together-db.cjs');
test('Battleship validates fleets and shots; neither opponent fleet nor placement log leaks',async()=>{
 const db=await database();try{
 const [a,b]=ids;await enroll(db,a);await enroll(db,b);
 let m=await call(db,a,'challenge',{game:'battleship',user_id:b});
 const fleet=[[0,1,2,3,4],[10,11,12,13],[20,21,22],[30,31,32],[40,41]];
 const other=[[50,51,52,53,54],[60,61,62,63],[70,71,72],[80,81,82],[90,91]];
 const move=(u,x,p)=>call(db,u,'move',{match_id:x.id,version:x.version,request_id:randomUUID(),move:p});
 await assert.rejects(move(a,m,{fleet:[[9,10,11,12,13],...fleet.slice(1)]}),/straight/);
 m=await move(a,m,{fleet});assert.equal(m.state.ready,false);
 let v=await call(db,b,'match',{match_id:m.id});assert.deepEqual(v.state.fleet,[]);assert.equal(v.moves.length,0);
 m=await move(b,v,{fleet:other});assert.equal(m.state.ready,true);assert.deepEqual(m.state.fleet,other);
 v=await call(db,a,'match',{match_id:m.id});assert.deepEqual(v.state.fleet,fleet);assert.equal(v.moves.some(x=>x.actor===b&&x.move.fleet),false);
 const targets=other.flat();
 for(let i=0;i<targets.length;i++){
  v=await move(a,v,{fire:targets[i]});assert.equal(v.state.outgoing.at(-1).hit,true);
  const expected=other.map((cells,index)=>({index,cells})).filter(ship=>ship.cells.every(cell=>targets.slice(0,i+1).includes(cell)));
  assert.deepEqual(v.state.sunk,expected,'only fully hit ships may be revealed');
  if(i===targets.length-1)break;
  let w=await call(db,b,'match',{match_id:m.id});w=await move(b,w,{fire:99-i});v=await call(db,a,'match',{match_id:m.id});
  await assert.rejects(move(a,v,{fire:targets[i]}),/Already fired/);
 }
 assert.equal(v.status,'completed');assert.equal(v.winner,a);
 }finally{await db.close();}
});
test('Battleship variants: the first fleet picks the rule, and until-miss and salvo keep the turn',async()=>{
 const db=await database();try{
 const [a,b]=ids;await enroll(db,a);await enroll(db,b);
 const fleet=[[0,1,2,3,4],[10,11,12,13],[20,21,22],[30,31,32],[40,41]];
 const other=[[50,51,52,53,54],[60,61,62,63],[70,71,72],[80,81,82],[90,91]];
 const move=(u,x,p)=>call(db,u,'move',{match_id:x.id,version:x.version,request_id:randomUUID(),move:p});
 const fire=(u,x,cell)=>move(u,x,{fire:cell});
 let m=await call(db,a,'challenge',{game:'battleship',user_id:b});
 m=await move(a,m,{fleet,variant:'until-miss'});
 let v=await call(db,b,'match',{match_id:m.id});
 assert.equal(v.state.variant,'until-miss');assert.equal(v.state.variantLocked,true);
 await assert.rejects(move(b,v,{fleet:other,variant:'salvo'}),/rules were already chosen/);
 m=await move(b,v,{fleet:other,variant:'until-miss'});
 v=await call(db,a,'match',{match_id:m.id});
 assert.equal(v.state.ready,true);assert.equal(v.state.variant,'until-miss');
 v=await fire(a,v,50);assert.equal(v.turn_user,a,'a hit keeps the turn');
 v=await fire(a,v,99);assert.equal(v.turn_user,b,'a miss ends it');
 // Salvo: one shot per ship still afloat, then the turn passes.
 let s=await call(db,a,'challenge',{game:'battleship',user_id:b});
 s=await move(a,s,{fleet,variant:'salvo'});
 let t=await call(db,b,'match',{match_id:s.id});
 s=await move(b,t,{fleet:other});
 t=await call(db,a,'match',{match_id:s.id});
 assert.equal(t.state.variant,'salvo');assert.equal(t.state.afloat,5);
 for(const cell of [0,1,2,3]){t=await fire(a,t,cell);assert.equal(t.turn_user,a,'salvo spends its shots first');}
 t=await fire(a,t,4);assert.equal(t.turn_user,b);assert.equal(t.state.turnShots,0);
 // A rule the game does not know is refused before any fleet is stored.
 const bad=await call(db,a,'challenge',{game:'battleship',user_id:b});
 await assert.rejects(move(a,bad,{fleet,variant:'torpedo'}),/Unknown rules/);
 }finally{await db.close();}
});

