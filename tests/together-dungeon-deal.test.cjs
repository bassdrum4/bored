const {test}=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {database,call,ids,enroll,as,inviteCall}=require('./together-db.cjs');
test('Dungeon Deal keeps cards private and referees the entire encounter',async()=>{const db=await database();try{
await enroll(db,ids[0]);await enroll(db,ids[1]);
let m=await call(db,ids[0],'challenge',{user_id:ids[1],game:'dungeon-deal'});
assert.equal(m.state.players[0].hand.length,5);assert.ok(m.state.players[0].hand.every(x=>typeof x==='string'));assert.deepEqual(m.state.players[1].hand,[null,null,null,null,null]);assert.ok(!('rooms' in m.state)&&!('loot' in m.state));
const move=(u,action,extra={})=>call(db,u,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),move:{action,...extra}});
await assert.rejects(move(ids[0],'start',{arg:99}));m=await move(ids[0],'start',{arg:5});assert.equal(m.turn_user,ids[0]);
await db.query("update bored_together.matches set state=jsonb_set(jsonb_set(jsonb_set(state,'{rooms}','[\"m0\"]'::jsonb),'{players,0,hand}','[\"g0\",\"t3\"]'::jsonb),'{players,1,hand}','[\"t8\"]'::jsonb) where id=$1",[m.id]);
m=await move(ids[0],'play',{arg:0});assert.equal(m.turn_user,ids[0]);assert.equal(m.state.players[0].hand.length,1);
m=await move(ids[0],'explore');assert.equal(m.state.phase,'react');assert.equal(m.turn_user,ids[1]);
const other=await call(db,ids[1],'match',{match_id:m.id});assert.ok(other.state.players[1].hand.every(x=>typeof x==='string'));assert.ok(!('rooms' in other.state)&&!('loot' in other.state));
await assert.rejects(move(ids[0],'win'),'the explorer waits for the reaction');
m=await move(ids[1],'play',{arg:0});assert.equal(m.state.phase,'combat');assert.equal(m.state.fight.sabotage,2);assert.equal(m.turn_user,ids[0]);
await assert.rejects(move(ids[1],'win'),'only the seat whose turn it is fights the room');assert.equal(m.state.players[0].level,1);
m=await move(ids[0],'play',{arg:0});assert.equal(m.state.fight.boost,3);assert.equal(m.turn_user,ids[0]);
m=await move(ids[0],'win');assert.equal(m.state.phase,'cleanup');assert.ok(m.state.players[0].level>1);
m=await move(ids[0],'end');assert.equal(m.turn_user,ids[1]);assert.equal(m.state.phase,'prep');assert.ok(m.state.players[1].hand.every(x=>x===null));
await assert.rejects(as(db,ids[0],()=>db.query('select bored_together.dd_initial()')));
assert.ok(Array.isArray(await inviteCall(db,ids[0],'candidates',{game:'dungeon-deal'})));
}finally{await db.close()}});

test('room loot and non-pursuit are enforced by the referee',async()=>{const db=await database();try{
 let s=(await db.query("select bored_together.dd_initial() s")).rows[0].s;
 const move=async(action,extra={})=>{s=(await db.query("select bored_together.dd_move($1::jsonb,$2::jsonb,1) r",[JSON.stringify(s),JSON.stringify({action,...extra})])).rows[0].r.state;return s};
 await move('start',{arg:10});
 s.players[0].hand=[];s.players[0].gear={};s.rooms=['t3','g0','m24','q'];
 await move('explore');assert.equal(s.phase,'room');assert.deepEqual(s.players[0].hand,['t3']);
 await move('loot');assert.equal(s.phase,'cleanup');assert.deepEqual(s.players[0].hand,['t3','g0']);
 await assert.rejects(move('loot'));
 s.phase='prep';s.rooms=['m24'];await move('explore');assert.equal(s.phase,'react');assert.deepEqual(s.queue,[1]);
 s=(await db.query("select bored_together.dd_move($1::jsonb,$2::jsonb,2) r",[JSON.stringify(s),JSON.stringify({action:'pass'})])).rows[0].r.state;assert.equal(s.phase,'combat');
 const before=structuredClone(s.players[0]);await move('retreat');assert.deepEqual(s.players[0],before);assert.equal(s.phase,'cleanup');
 s.phase='prep';s.rooms=['q'];s.players[0].hand=['m24','c0'];s.players[1].level=3;
 await move('explore');await move('curse',{arg:1,target:1});assert.equal(s.players[1].level,2);
 await move('trouble',{arg:0});assert.equal(s.fight.id,'m24');assert.equal(s.phase,'react');assert.deepEqual(s.queue,[1]);
}finally{await db.close()}});
