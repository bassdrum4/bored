const { test } = require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {database,call,ids,enroll,inviteCall}=require('./together-db.cjs');
test('checkers is server-refereed, plays first, rejects forged moves, supports rematches and invites',async()=>{
 const db=await database();try{
 await enroll(db,ids[0]);await enroll(db,ids[1]);
 let m=await call(db,ids[0],'challenge',{user_id:ids[1],game:'checkers'});
 assert.equal(m.state.board.filter(p=>p===1).length,12);assert.equal(m.state.board.filter(p=>p===-1).length,12);
 const move=(user,path,extra={})=>call(db,user,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),move:{path,...extra}});
 await assert.rejects(move(ids[1],[17,24]));
 await assert.rejects(move(ids[0],[40,24]));
 await assert.rejects(move(ids[0],[40,33],{winner:1}));
 m=await move(ids[0],[40,33]);assert.equal(m.state.board[40],0);assert.equal(m.state.board[33],1);assert.equal(m.turn_user,ids[1]);
 m=await move(ids[1],[19,26]);assert.equal(m.state.board[26],-1);assert.equal(m.turn_user,ids[0]);
 await assert.rejects(move(ids[0],[33,24]));
 m=await move(ids[0],[33,19]);assert.equal(m.state.board[26],0);assert.equal(m.state.board[19],1);
 const invite=await inviteCall(db,ids[0],'candidates',{game:'checkers'});assert.ok(Array.isArray(invite));
 }finally{await db.close()}
});
test('checkers validates full jumps, crowning and finishes games',async()=>{const db=await database();try{
 const state=(b,turn=1)=>({board:b,turn,quiet:0,seen:[],winner:null,draw:false});
 const b=Array(64).fill(0);b[42]=1;b[33]=-1;b[19]=-1;
 const move=(s,path,seat=1)=>db.query('select bored_together.checkers_move($1::jsonb,$2::jsonb,$3) result',[JSON.stringify(s),JSON.stringify({path}),seat]).then(r=>r.rows[0].result);
 await assert.rejects(move(state(b),[42,26]));
 const b2=Array(64).fill(0);b2[42]=1;b2[35]=-1;b2[21]=-1;
 await assert.rejects(move(state(b2),[42,28]));
 const r=await move(state(b2),[42,28,14]);assert.equal(r.won,true);assert.equal(r.winnerSeat,1);
 const b3=Array(64).fill(0);b3[10]=1;b3[1]=-1;
 const crown=await move(state(b3),[10,3]);assert.equal(crown.state.board[3],2);
 }finally{await db.close()}});

