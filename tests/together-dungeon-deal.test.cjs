const {test}=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {database,call,ids,enroll,as,inviteCall}=require('./together-db.cjs');
test('Dungeon Deal keeps cards private and referees the entire encounter',async()=>{const db=await database();try{
await enroll(db,ids[0]);await enroll(db,ids[1]);
let m=await call(db,ids[0],'challenge',{user_id:ids[1],game:'dungeon-deal'});
assert.equal(m.state.players[0].hand.length,5);assert.ok(m.state.players[0].hand.every(x=>typeof x==='string'));assert.deepEqual(m.state.players[1].hand,[null,null,null,null,null]);assert.ok(!('rooms' in m.state)&&!('loot' in m.state));
const move=(u,action,extra={})=>call(db,u,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),move:{action,...extra}});
await assert.rejects(move(ids[0],'start',{arg:99}));m=await move(ids[0],'start',{arg:5});assert.equal(m.turn_user,ids[0]);
await db.query("update bored_together.matches set state=jsonb_set(jsonb_set(state,'{rooms}','[\"m0\"]'::jsonb),'{players,0,hand}','[\"g0\"]'::jsonb) where id=$1",[m.id]);
m=await move(ids[0],'play',{arg:0});assert.equal(m.turn_user,ids[0]);assert.equal(m.state.players[0].hand.length,0);
m=await move(ids[0],'explore');assert.equal(m.state.phase,'react');assert.equal(m.turn_user,ids[1]);
const other=await call(db,ids[1],'match',{match_id:m.id});assert.ok(other.state.players[1].hand.every(x=>typeof x==='string'));assert.ok(!('rooms' in other.state)&&!('loot' in other.state));
await assert.rejects(move(ids[0],'win'));m=await move(ids[1],'offer',{arg:1});assert.equal(m.turn_user,ids[0]);m=await move(ids[0],'accept',{arg:1});assert.equal(m.state.fight.helper,1);
m=await move(ids[0],'win');assert.equal(m.state.phase,'cleanup');assert.ok(m.state.players[0].level>1);
m=await move(ids[0],'end');assert.equal(m.turn_user,ids[1]);assert.equal(m.state.phase,'prep');assert.ok(m.state.players[1].hand.every(x=>x===null));
await assert.rejects(as(db,ids[0],()=>db.query('select bored_together.dd_initial()')));
assert.ok(Array.isArray(await inviteCall(db,ids[0],'candidates',{game:'dungeon-deal'})));
}finally{await db.close()}});
