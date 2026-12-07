// Shotgun Roulette in Bored Together: the whole table travels with each turn, and
// the mover says whether the turn stayed with them. A kept turn never reaches the
// other seat; a passed one, or a finished game, does.
const {test}=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {database,call,ids,enroll,inviteCall}=require('./together-db.cjs');
test('Shotgun Roulette hands the table over turn by turn',async()=>{const db=await database();try{
await enroll(db,ids[0]);await enroll(db,ids[1]);
let m=await call(db,ids[0],'challenge',{user_id:ids[1],game:'shotgun-roulette'});
assert.ok(Number.isSafeInteger(m.state.seed)&&m.state.seed>0,'the table is seeded once');
assert.equal(m.state.game,null);assert.equal(m.state.turn,1);assert.equal(m.state.winner,null);
const pack=(actions,extra={})=>({game:{v:1,seats:['WackyPenguin','BananaWizard'],seed:m.state.seed,cfg:{rounds:1,hp:3,timer:0},actions},...extra});
const raw=(u,mv)=>call(db,u,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),move:mv});
const send=(u,actions,extra={})=>raw(u,pack(actions,extra));
// The table has to be an action log, and it has to be a two-seat one.
await assert.rejects(raw(ids[0],{game:'load'}),/Invalid turn/);
await assert.rejects(raw(ids[0],{game:{v:1,seats:['One'],actions:[]}}),/Invalid table/);
await assert.rejects(raw(ids[0],{game:{v:1,seats:['One','Two'],actions:'load'}}),/Invalid turn/);
await assert.rejects(raw(ids[0],{game:{v:1,seats:['One','Two'],actions:[1]}}),/Invalid turn/);
const load={seat:0,type:'load',args:{round:1,n:1,shells:[1,0,0],items:[['band'],['pot']]}};
const hit={seat:0,type:'shoot',args:{turn:1,target:1}};
m=await send(ids[0],[load],{keep:true});
assert.equal(m.turn_user,ids[0],'a kept turn never reaches the other seat');
assert.deepEqual(m.state.game.actions,[load]);
m=await send(ids[0],[load,hit],{keep:false});
assert.equal(m.turn_user,ids[1],'a passed turn hands the table over');
assert.equal(m.state.game.actions.length,2);
const theirs=await call(db,ids[1],'match',{match_id:m.id});
assert.deepEqual(theirs.state.game.seats,['WackyPenguin','BananaWizard']);
await assert.rejects(send(ids[0],[load]),/not your turn/i);
m=await send(ids[1],[load,hit,{seat:1,type:'shoot',args:{turn:2,target:0}}],{winner:2});
assert.equal(m.state.winner,2);assert.equal(m.state.turn,null);
await assert.rejects(send(ids[1],[load]),/not your turn|over/i,'a finished table takes no more turns');
assert.ok(Array.isArray(await inviteCall(db,ids[0],'candidates',{game:'shotgun-roulette'})));
}finally{await db.close()}});
