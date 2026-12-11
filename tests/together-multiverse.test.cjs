const {test}=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');
const {database,call,as,ids,enroll,inviteCall}=require('./together-db.cjs');
const p=(l,t,x,y)=>({l,t,x,y});
const turn=(from,to)=>({moves:[{from,to,promote_to:0}]});
test('Multiverse Chess uses the original WASM and trusted turn endpoint',async()=>{
 const db=await database();let engine;
 try{
 const {default:create}=await import('../src/games/content/multiverse-chess/wasm/engine.js');
 engine=await create();
 const {createMultiverseHandler}=await import('../supabase/functions/together-multiverse/handler.js');
 const {verifyMultiverseTurn}=await import('../supabase/functions/together-multiverse/rules.js');
 const a=ids[0],b=ids[1];await enroll(db,a);await enroll(db,b);
 let m=await call(db,a,'challenge',{user_id:b,game:'multiverse-chess'});
 assert.equal(m.state.ply,0);assert.equal(m.turn_user,a);
 const commitTurn=async turn=>{await db.exec('reset role; set role service_role');try{return(await db.query('select public.bt_multiverse_commit($1::jsonb) result',[JSON.stringify(turn)])).rows[0].result;}finally{await db.exec('reset role');}};
 const handle=createMultiverseHandler({engine,authorize:async auth=>({id:auth.slice(7)}),readMatch:(auth,id)=>call(db,auth.slice(7),'match',{match_id:id}),commitTurn});
 const send=async(actor,move,version=m.version,rid=randomUUID())=>{const r=await handle(new Request('https://test.invalid',{method:'POST',headers:{Authorization:'Bearer '+actor},body:JSON.stringify({match_id:m.id,version,request_id:rid,move})}));return {status:r.status,data:await r.json()};};
 const e4=turn(p(0,1,4,1),p(0,1,4,3));
 await assert.rejects(call(db,a,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),move:e4}),/verified Multiverse Chess/);
 await assert.rejects(as(db,a,()=>db.query('select public.bt_multiverse_commit($1::jsonb)',['{}'])),/permission denied/);
 assert.ok([403,409,422].includes((await send(b,e4)).status),'unrevealed match cannot be played by invitee');
 assert.equal((await send(a,turn(p(0,1,4,1),p(0,1,4,5)))).status,422);
 assert.equal((await send(a,{...e4,winner:1})).status,422);
 const version=m.version,rid=randomUUID();const first=await send(a,e4,version,rid);assert.equal(first.status,200,JSON.stringify(first.data));m=first.data;
 assert.equal(m.turn_user,b);assert.equal(m.state.ply,1);assert.equal((await send(a,e4)).status,409);assert.match(m.state.pgn,/e2e4/);
 const same=await send(a,e4,version,rid);assert.equal(same.status,200);assert.equal(same.data.version,m.version);
 assert.equal((await send(a,turn(p(0,1,3,1),p(0,1,3,3)),version,rid)).status,409);
 const second=await send(b,turn(p(0,1,4,6),p(0,1,4,4)));assert.equal(second.status,200,JSON.stringify(second.data));m=second.data;
 assert.equal(m.turn_user,a);assert.equal(m.state.ply,2);
 assert.match((await call(db,a,'match',{match_id:m.id})).state.pgn,/e7e5/);
 // The real upstream branch scenario: White knight travels from turn 3 to turn 2.
 let state={pgn:null,ply:0,turn:1,winner:null,draw:false};
 for(const [seat,move] of [[1,turn(p(0,1,6,0),p(0,1,5,2))],[2,turn(p(0,1,6,7),p(0,1,5,5))],[1,turn(p(0,2,1,0),p(0,2,2,2))],[2,turn(p(0,2,1,7),p(0,2,2,5))]])state=verifyMultiverseTurn(engine,state,move,seat).state;
 const branch=verifyMultiverseTurn(engine,state,turn(p(0,3,5,2),p(0,2,5,4)),1);
 const loaded=engine.from_pgn(branch.state.pgn,{allowIllegalHistory:false});assert.equal(loaded.success,true);
 try{assert.ok(new Set(loaded.game.get_current_boards().map(board=>board.l)).size>1);}finally{loaded.game.delete();}
 }finally{await db.close();}
});
