import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createWorld,createArena,MAX,TARGET,SIZE,STEP,NET_MS} from './arena.mjs';
function unpack(data,board=new Uint16Array(SIZE)){
 const b=Buffer.from(data,'base64'),full=b[0],n=b.readUInt16LE(6);let k=8+b[5]*10;
 for(let j=0;j<n;j++){const packed=full?b[k]:b.readUIntLE(k,3),i=full?j:packed&16383;board[i]=full?packed:packed>>14;k+=full?1:3}
 let points=0;for(let i=0;i<b[5];i++)points+=b.readUInt16LE(8+i*10+8);assert.equal(k+points*3,b.length);return board;
}
test('public world maintains bounded bot counts and reconstructable compact deltas',()=>{
 const world=createWorld();world.add(1,false,'One');world.bots();assert.equal(world.actors.size,TARGET);
 world.remove(2);world.add(2,false,'Two');world.bots();assert.equal([...world.actors.values()].filter(a=>!a.bot).length,2);
 let previous=world.packet(),board=unpack(previous.data),bytes=0;
 for(let i=0;i<350;i++){world.step();if(i%3===0)world.step();const frame=world.packet(previous.packed,previous.paths);unpack(frame.data,board);assert.deepEqual(board,frame.packed);bytes+=frame.data.length+21;previous=frame}
 console.log('Average SSE frame bytes:',Math.round(bytes/350));
 assert.ok(bytes/350<1600,'deltas should be compact');world.remove(1);world.bots();assert.ok(world.actors.size<=TARGET);
});
test('two HTTP clients share one room, send controls, and leave',async()=>{
 const origin='https://example.test',arena=createArena({origins:new Set([origin]),readBody:async req=>{let s='';for await(const c of req)s+=c;return s},reply:(res,code,m)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(m))},verify:async jwt=>({id:jwt,handle:'Verified '+jwt})});
 const server=http.createServer((req,res)=>{void arena.handle(req,res)});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base='http://127.0.0.1:'+server.address().port,headers={origin,'content-type':'text/plain'},controllers=[];
 async function join(jwt){const controller=new AbortController();controllers.push(controller);const res=await fetch(base+'/arena/join',{method:'POST',headers,body:JSON.stringify({jwt,v:3}),signal:controller.signal});assert.equal(res.status,200);const reader=res.body.getReader(),decoder=new TextDecoder();let buf='';async function next(kind){for(;;){let i;while((i=buf.indexOf('\n\n'))!==-1){const event=buf.slice(0,i);buf=buf.slice(i+2);if(event.startsWith('event: '+kind+'\n'))return event.split('\ndata: ')[1]}const r=await reader.read();assert.ok(!r.done);buf+=decoder.decode(r.value,{stream:true})}}
 return {hello:JSON.parse(await next('hello')),next,controller};}
 try{const a=await join('alpha');await a.next('frame');const b=await join('beta');await b.next('frame');let roster=JSON.parse(await a.next('roster'));if(roster.filter(x=>!x.bot).length===1)roster=JSON.parse(await a.next('roster'));assert.equal(roster.filter(x=>!x.bot).length,2);assert.ok(roster.some(x=>x.name==='Verified beta'));
 const input=await fetch(base+'/arena/input',{method:'POST',headers,body:JSON.stringify({session:a.hello.session,turn:1})});assert.equal(input.status,200);assert.equal(arena.world.actors.get(a.hello.id).input,1);
 assert.equal(a.hello.step,NET_MS);assert.equal(a.hello.tick,STEP);assert.equal(a.hello.sequences,true);
 await new Promise(r=>setTimeout(r,25));
 const send=async(seq,turn)=>fetch(base+'/arena/input',{method:'POST',headers,body:JSON.stringify({session:a.hello.session,turn,seq})});
 assert.equal((await send(3,-1)).status,200);
 assert.equal((await send(2,1)).status,200);
 assert.equal(arena.world.actors.get(a.hello.id).input,-1,'stale request must not overwrite current steering');
 let ack;do{ack=JSON.parse(await a.next('ack'));}while(ack.seq<3);assert.equal(ack.seq,3);assert.equal(ack.turn,-1);
 await new Promise(r=>setTimeout(r,25));
 assert.equal((await send(4,0)).status,200);assert.equal(arena.world.actors.get(a.hello.id).input,0);
 await fetch(base+'/arena/input',{method:'POST',headers,body:JSON.stringify({session:b.hello.session,leave:true})});assert.equal([...arena.world.actors.values()].filter(x=>!x.bot).length,1);
 a.controller.abort();await new Promise(r=>setTimeout(r,100));assert.equal(arena.world.actors.size,0);
 }finally{for(const c of controllers)c.abort();arena.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
});

test('arena bots are eliminated for the round, including across roster changes',()=>{
 const world=createWorld(),a=world.add(1,false,'One');world.bots();const b=world.actors.get(2);
 assert.ok(b.active);world.kill(b,'cut',a);assert.equal(b.active,false);assert.equal(world.owner.includes(b.id),false);
 for(let i=0;i<120;i++)world.step();assert.equal(b.active,false);assert.equal(world.owner.includes(b.id),false);
 world.bots();assert.ok(world.actors.size<TARGET);
 const before=[...world.actors.values()].filter(x=>x.bot&&!x.eliminated).length;
 world.add(16,false,'Two');world.bots();world.remove(16);world.bots();
 assert.equal([...world.actors.values()].filter(x=>x.bot&&!x.eliminated).length,before);
 world.engine.clearLine(a);a.active=true;world.owner.set(world.engine.playable.map(v=>v?a.id:0));assert.equal(world.step(),a.name);
 assert.equal(world.actors.size,TARGET);assert.ok([...world.actors.values()].every(x=>!x.eliminated));
});
test('arena humans retry a safe spawn after a cut',()=>{
 const world=createWorld(),a=world.add(1,false,'One'),b=world.add(2,false,'Two');
 world.kill(b,'cut',a);assert.equal(b.active,false);assert.equal(b.respawn,world.sequence+40);
 world.owner.fill(a.id);world.engine.respawn(b);assert.equal(b.active,false);assert.equal(world.owner.includes(b.id),false);
});

test('expanded map sends high-index territory deltas and a full 128-square frame',()=>{
 const world=createWorld();world.add(1,false,'One');const initial=world.packet();
 assert.equal(initial.packed.length,128*128);
 const board=unpack(initial.data);const index=120*128+64;
 assert.ok(world.engine.playable[index]);world.owner[index]=1;
 const next=world.packet(initial.packed,initial.paths);
 unpack(next.data,board);assert.equal(board[index],1);assert.deepEqual(board,next.packed);
 assert.ok(Buffer.byteLength(initial.data)<32768);
});


test('full territory frames also include complete trails, even after a large delta',()=>{
 const world=createWorld(),a=world.add(1,false,'One');
 a.inkPoints=[[60,61],[61,61],[62,61]];
 const initial=world.packet();a.inkPoints.push([63,61]);
 const delta=world.packet(initial.packed,initial.paths),d=Buffer.from(delta.data,'base64');
 assert.equal(d[0],0);assert.equal(d.readUInt16LE(14),3);assert.equal(d.readUInt16LE(16),1);
 const explicit=Buffer.from(world.packet(null,delta.paths).data,'base64');
 assert.equal(explicit[0],1);assert.equal(explicit.readUInt16LE(14),0);assert.equal(explicit.readUInt16LE(16),4);
 world.owner.fill(1);const automatic=Buffer.from(world.packet(delta.packed,delta.paths).data,'base64');
 assert.equal(automatic[0],1);assert.equal(automatic.readUInt16LE(14),0);assert.equal(automatic.readUInt16LE(16),4);
});
