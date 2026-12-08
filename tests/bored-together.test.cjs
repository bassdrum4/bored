const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {database,call,as,ids,consent,enroll,dashboard,challenge,move,inviteCall}=require('./together-db.cjs');

test('Together production SQL: consent, directory, blocks, moves, new turn games and retention',async t=>{
  const db=await database(); t.after(()=>db.close());
  const [a,b,c,non,d,e,anonymous]=ids;
  await t.test('guests and anonymous accounts cannot use the API; no automatic enrollment',async()=>{
    await assert.rejects(call(db,null,'dashboard'),/permission denied/);
    await assert.rejects(enroll(db,anonymous),/Sign in/);
    assert.deepEqual(await dashboard(db,a),{enrolled:false});
    await assert.rejects(call(db,a,'people'),/Join/);
    await assert.rejects(call(db,a,'enroll',{}),/enrollment notice/);
    assert.equal((await db.query('select count(*) n from bored_together.members')).rows[0].n,0);
    for(const u of [a,b,c,d,e])await enroll(db,u);
    const member=(await db.query('select * from bored_together.members where user_id=$1',[a])).rows[0];
    assert.equal(member.consent_version,consent.consent_version);assert.ok(member.consent_at);
    // An older consent is asked for once, because the notice now covers the
    // member directory and its email column.
    await db.query("update bored_together.members set consent_version='2026-10-25-v2' where user_id=$1",[a]);
    assert.deepEqual(await dashboard(db,a),{enrolled:false,renew:true});
    await enroll(db,a);
    assert.equal((await dashboard(db,a)).enrolled,true);
  });
  await t.test('the directory lists members by name and address and nothing else does',async()=>{
    const people=await call(db,a,'people');
    assert.deepEqual(people.map(p=>p.handle),['BananaWizard','FifthPlayer','FourthPlayer','QuietOwl']);
    assert.equal(people.find(p=>p.id===b).email,'student2@example.test');
    assert.equal(people.some(p=>p.id===a),false,'the viewer is not in their own list');
    assert.equal(people.some(p=>p.id===non),false,'nonmembers are never listed');
    // The friend list, notifications and search are gone from the surface.
    for(const action of ['search','friend_request','friend_accept','read_notifications','settings','accept','decline','cancel']) {
      await assert.rejects(call(db,a,action,{query:'Ban',user_id:b}),/Unknown operation/,action+' is retired');
    }
    // The dashboard carries no addresses, and game payloads never do either.
    const mine=await dashboard(db,a);
    assert.deepEqual(Object.keys(mine).sort(),['blocks','enrolled','matches','queue','user_id']);
    assert.ok(!JSON.stringify(mine).includes('@example.test'));
    await assert.rejects(call(db,a,'challenge',{user_id:non}),/unavailable/);
    await assert.rejects(call(db,a,'challenge',{user_id:a}),/another player/);
  });
  await t.test('all private tables and internal helpers deny direct reads/writes even to members',async()=>{
    for(const table of ['members','blocks','matches','moves','queue','limits','invites']) {
      await assert.rejects(as(db,a,()=>db.query('select * from bored_together.'+table)),/permission denied/);
      await assert.rejects(as(db,a,()=>db.query('delete from bored_together.'+table)),/permission denied/);
    }
    await assert.rejects(as(db,a,()=>db.query('select bored_together.person($1)',[non])),/permission denied/);
    await assert.rejects(as(db,a,()=>db.query('select bored_together.finish($1,$2,$3)',[randomUUID(),a,'fake win'])),/permission denied/);
    const rows=(await db.query("select relname,relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='bored_together' and relkind='r'")).rows;
    assert.equal(rows.length,7);assert.ok(rows.every(r=>r.relsecurity||r.relrowsecurity));
  });
  await t.test('blocking hides both ways, stops challenges and cancels open games',async()=>{
    const live=await move(db,await challenge(db,a,c),a,0);
    await call(db,a,'block',{user_id:c});
    assert.equal((await call(db,a,'people')).some(p=>p.id===c),false,'blocked members leave the directory');
    assert.equal((await call(db,c,'people')).some(p=>p.id===a),false,'blocking works both ways');
    await assert.rejects(call(db,c,'challenge',{user_id:a}),/unavailable/);
    assert.equal((await call(db,a,'match',{match_id:live.id})).status,'cancelled','an open game is cancelled');
    await call(db,a,'unblock',{user_id:c});
    assert.ok((await call(db,a,'people')).some(p=>p.id===c));
  });
  let finished;
  await t.test('a game starts with the challenger\'s turn and reaches the opponent on save',async()=>{
    const started=await call(db,a,'challenge',{user_id:b});
    assert.equal(started.status,'active');assert.equal(started.turn_user,a);assert.equal(started.mode,'turns');
    // Nothing has been sent yet: the opponent has no row and cannot open it.
    assert.equal((await dashboard(db,b)).matches.some(x=>x.id===started.id),false);
    await assert.rejects(call(db,b,'match',{match_id:started.id}),/unavailable/);
    await assert.rejects(call(db,c,'match',{match_id:started.id}),/unavailable/);
    await assert.rejects(move(db,started,b,0),/unavailable/);
    // Both directions can start independent games of the same type.
    const parallel=await call(db,a,'challenge',{user_id:b});
    const reverse=await call(db,b,'challenge',{user_id:a});
    assert.equal(new Set([started.id,parallel.id,reverse.id]).size,3);
    assert.equal(parallel.turn_user,a);assert.equal(reverse.turn_user,b);
    await call(db,b,'delete',{match_id:parallel.id});
    await call(db,a,'delete',{match_id:reverse.id});
    let m=await move(db,started,a,0);
    const delivered=(await dashboard(db,b)).matches.find(x=>x.id===m.id);
    assert.equal(delivered.status,'active');assert.equal(delivered.turn_user,b);
    await assert.rejects(move(db,m,b,undefined,{move:{game:'not-an-object'}}),/Invalid turn/);
    await assert.rejects(move(db,m,b,undefined,{move:{}}),/Invalid turn/);
    // A retry of the original request is safe even when the log omits the board.
    const rid=randomUUID(), before=m;
    m=await move(db,before,b,1,{request_id:rid});
    assert.deepEqual(await move(db,before,b,1,{request_id:rid}),m);
    await assert.rejects(move(db,m,b,1,{request_id:rid}),/already used/);
    await assert.rejects(move(db,m,a,2,{version:0}),/board changed/);
    m=await move(db,m,a,3);m=await move(db,m,b,4);
    // Chess carries the position and the mover claims the result, so a finished
    // board ends the match and names the winner rather than the caller.
    m=await move(db,m,a,5,{move:{game:{board:new Array(64).fill(''),turn:null},winner:1}});
    assert.equal(m.winner,a);assert.equal(m.status,'completed');assert.equal(m.turn_user,null);
    await assert.rejects(move(db,m,b,6),/not your turn|over/);
    assert.ok(!JSON.stringify(m).includes('@example.test'),'a match never carries an address');
    const reopened=await call(db,a,'match',{match_id:m.id});
    assert.deepEqual(reopened.state,m.state);assert.equal(reopened.moves.length,5);
    assert.equal(reopened.moves.filter(x=>x.actor===a).length,3);
    finished=m;
  });
  await t.test('the retired duels are gone and the new turn games carry a position',async()=>{
    for (const game of ['2048','mahjong','connect-four']) {
      await assert.rejects(call(db,a,'challenge',{user_id:b,game}),/Game unavailable/,game+' is retired from new matches');
      await assert.rejects(call(db,a,'queue_join',{game}),/Game unavailable/);
      await assert.rejects(inviteCall(db,a,'send',{user_id:c,game}),/Game unavailable/,game+' cannot be invited');
    }
    // Each arrival is an ordinary turn-based match, opened for the challenger.
    for (const game of ['chess','scrabble','risk']) {
      const started=await call(db,a,'challenge',{user_id:b,game});
      assert.equal(started.mode,'turns',game+' is played turn by turn');
      assert.equal(started.turn_user,a);
      assert.equal(started.state.game,null);
      if (game==='scrabble') assert.ok(Number.isInteger(started.state.seed)&&started.state.seed>0,'Scrabble deals from a server seed');
      await call(db,a,'delete',{match_id:started.id});
    }
    // A chess position travels with the move, and the mover's result claim is
    // honoured even when it names the other seat.
    const started=await call(db,a,'challenge',{user_id:b,game:'chess'});
    await assert.rejects(move(db,started,a,undefined,{move:{game:'not-an-object'}}),/Invalid turn/);
    const passed=await move(db,started,a,undefined,{move:{game:{board:new Array(64).fill(''),turn:'b'},winner:null}});
    assert.equal(passed.status,'active');assert.equal(passed.turn_user,b);
    assert.deepEqual(passed.state.game.board,new Array(64).fill(''));
    const logged=(await call(db,b,'match',{match_id:passed.id})).moves[0].move;
    assert.equal(logged.game,undefined,'the large position is not duplicated into the move log');
    assert.ok(JSON.stringify(logged).length<100);
    const finishedChess=await move(db,passed,b,undefined,{move:{game:{board:new Array(64).fill(''),turn:null},winner:1}});
    assert.equal(finishedChess.status,'completed');
    assert.equal(finishedChess.winner,a,'winnerSeat names the winner, not the caller');
    // A draw completes without a winner.
    const drawn=await move(db,await call(db,a,'challenge',{user_id:b,game:'risk'}),a,undefined,
      {move:{game:{territories:{},turn:null},winner:null,draw:true}});
    assert.equal(drawn.status,'completed');assert.equal(drawn.winner,null);assert.match(drawn.reason,/Draw/);
    const scrabble=await call(db,a,'challenge',{user_id:b,game:'scrabble'});
    await assert.rejects(call(db,a,'submit_run',{match_id:scrabble.id,version:scrabble.version,value:1,request_id:randomUUID()}),/played by moves/);
  });
  await t.test('Tanks keeps the live shot and bounds what one may say',async()=>{
    const started=await call(db,a,'challenge',{user_id:b,game:'tank2'});
    assert.equal(started.mode,'turns');assert.equal(started.turn_user,a);
    assert.ok(Number.isInteger(started.state.seed)&&started.state.seed>0,'the map seed comes from the server');
    assert.deepEqual(started.state.shots,[]);
    assert.equal((await call(db,b,'dashboard')).matches.some(m=>m.id===started.id),false,'an unplayed board stays private');
    // The live game sends the exact shot: aim, power, weapon, launch point, the
    // engine's random state and the wind, so both clients can replay it.
    assert.equal(started.rules_version,3,'tank2 matches stamp at rules version 3');
    const shot=extra=>({match_id:started.id,version:started.version,request_id:randomUUID(),
      move:{seat:1,angle:55,power:70,weapon:'standard',at:{x:145,y:351,attach:'ground'},rng:123456,wind:4,...extra}});
    await assert.rejects(call(db,a,'move',shot({angle:200})),/circle/);
    await assert.rejects(call(db,a,'move',shot({power:10})),/Power/);
    await assert.rejects(call(db,a,'move',shot({weapon:'nuke'})),/Unknown weapon/);
    await assert.rejects(call(db,a,'move',shot({at:null})),/launch point/);
    await assert.rejects(call(db,a,'move',shot({rng:'x'})),/Invalid shot/);
    await assert.rejects(call(db,a,'move',shot({won:3})),/Invalid result/);
    await assert.rejects(call(db,a,'move',shot({seat:2})),/Invalid shot/);
    let m=await call(db,a,'move',shot({}));
    assert.equal(m.turn_user,b);assert.equal(m.state.shots.length,1);
    assert.deepEqual(m.state.shots[0],{seat:1,angle:55,power:70,weapon:'standard',at:{x:145,y:351,attach:'ground'},rng:123456,wind:4},'the won claim never mixes into the shot list');
    assert.equal(m.state.seed,started.state.seed,'the battlefield seed survives the shot');
    const same=await call(db,b,'match',{match_id:m.id});assert.deepEqual(same.state.shots,m.state.shots);
    await assert.rejects(call(db,a,'move',shot({version:m.version})),/not your turn/);
    const won=await call(db,b,'move',{match_id:m.id,version:m.version,request_id:randomUUID(),
      move:{seat:2,angle:125,power:80,weapon:'standard',at:{x:800,y:351,attach:'ground'},rng:999,wind:-3,won:2}});
    assert.equal(won.status,'completed');assert.equal(won.winner,b);assert.equal(won.reason,'One box, one survivor');
    assert.equal(won.state.winner,2);assert.equal(won.state.shots.length,2);
    await assert.rejects(call(db,a,'move',{match_id:m.id,version:won.version,request_id:randomUUID(),
      move:{seat:1,angle:55,power:70,weapon:'standard',at:{x:145,y:351,attach:'ground'},rng:1,wind:0}}),/not your turn|over/);
    assert.deepEqual(await call(db,b,'delete',{match_id:m.id}),{ok:true});
    // A round whose result never reached the server can be settled from either
    // screen: the loser resigns, and the survivor claims the win its replay sees.
    const stuck=await call(db,a,'challenge',{user_id:b,game:'tank2'});
    await call(db,a,'move',{match_id:stuck.id,version:stuck.version,request_id:randomUUID(),
      move:{seat:1,angle:55,power:70,weapon:'standard',at:{x:145,y:351,attach:'ground'},rng:7,wind:0}});
    const claimed=await call(db,a,'claim',{match_id:stuck.id});
    assert.equal(claimed.status,'completed');assert.equal(claimed.winner,a);
    assert.equal(claimed.state.turn,null);assert.equal(claimed.reason,'Last tank standing');
    await assert.rejects(call(db,b,'claim',{match_id:stuck.id}),/no longer active/);
    await assert.rejects(call(db,a,'claim',{match_id:randomUUID()}),/unavailable/);
    await call(db,e,'queue_join',{game:'tank2'});
    assert.deepEqual((await call(db,e,'dashboard')).queue,['tank2'],'the random queue offers it too');
    await call(db,e,'queue_cancel',{game:'tank2'});
  });
  await t.test('rematches are played first too, and either player can delete a match',async()=>{
    const rematch=await call(db,b,'rematch',{match_id:finished.id});
    assert.equal(rematch.status,'active');assert.equal(rematch.p1,b);assert.equal(rematch.turn_user,b);
    assert.equal((await call(db,a,'rematch',{match_id:finished.id})).id,rematch.id,'a rematch is created once');
    await assert.rejects(call(db,a,'match',{match_id:rematch.id}),/unavailable/,'an unplayed rematch is private');
    await move(db,rematch,b,0);
    const resigned=await call(db,a,'resign',{match_id:rematch.id});
    assert.equal(resigned.winner,b);assert.equal(resigned.reason,'Resigned');
    // Removing a game removes it for both sides and awards nothing.
    const live=await move(db,await call(db,d,'challenge',{user_id:e}),d,0);
    assert.ok((await dashboard(db,e)).matches.some(x=>x.id===live.id));
    assert.deepEqual(await call(db,e,'delete',{match_id:live.id}),{ok:true});
    assert.equal((await dashboard(db,d)).matches.some(x=>x.id===live.id),false);
    assert.equal((await db.query('select count(*) n from bored_together.matches where id=$1',[live.id])).rows[0].n,0);
    assert.equal((await db.query('select count(*) n from bored_together.moves where match_id=$1',[live.id])).rows[0].n,0);
    await assert.rejects(call(db,c,'delete',{match_id:live.id}),/unavailable/);
    // Abandoning the first turn leaves nothing behind, on either list.
    const draft=await call(db,e,'challenge',{user_id:d});
    assert.deepEqual(await call(db,e,'resign',{match_id:draft.id}),{ok:true});
    await assert.rejects(call(db,d,'match',{match_id:draft.id}),/unavailable/);
    assert.equal((await dashboard(db,e)).matches.some(x=>x.id===draft.id),false);
  });
  await t.test('random queue pairing excludes self, blocked pairs and duplicate active pairs',async()=>{
    assert.deepEqual(await call(db,c,'queue_join'),{queued:true});
    assert.deepEqual(await call(db,c,'queue_join'),{queued:true});
    await call(db,c,'block',{user_id:d});
    assert.deepEqual(await call(db,d,'queue_join'),{queued:true});
    const random=await call(db,e,'queue_join');
    assert.equal(random.p1,c);assert.equal(random.p2,e);assert.equal(random.status,'active');
    assert.ok(!JSON.stringify(random).includes('email'));
    assert.equal((await dashboard(db,c)).queue.length,0);
    assert.equal((await dashboard(db,d)).queue.length,1);
    await call(db,d,'queue_cancel');assert.equal((await dashboard(db,d)).queue.length,0);
    await call(db,c,'queue_join');await call(db,e,'queue_join');
    const count=(await db.query("select count(*) n from bored_together.matches where source='random' and status='active'")).rows[0].n;
    assert.equal(count,1);
    await call(db,c,'queue_cancel');await call(db,e,'queue_cancel');
    await call(db,c,'block',{user_id:e});
    assert.equal((await call(db,c,'match',{match_id:random.id})).status,'cancelled');
    await call(db,c,'unblock',{user_id:d});await call(db,c,'unblock',{user_id:e});
  });
  await t.test('optimistic concurrency: a duplicate version cannot commit two moves',async()=>{
    let m=await challenge(db,a,c);
    const first=await move(db,m,a,0);
    await assert.rejects(move(db,m,a,1),/not your turn|board changed/);
    assert.equal((await call(db,a,'match',{match_id:m.id})).moves.length,1);
    m=await move(db,first,c,1);
    await assert.rejects(move(db,first,a,2),/board changed/);
    assert.equal((await call(db,a,'match',{match_id:m.id})).moves.length,2);
    await call(db,a,'resign',{match_id:m.id});
  });
  await t.test('leaving drops unseen games, forfeits the rest and leaves the directory',async()=>{
    const unseen=await call(db,d,'challenge',{user_id:b});
    const active=await move(db,await challenge(db,a,d),a,0);
    await call(db,d,'queue_join');
    await call(db,d,'leave');
    assert.deepEqual(await dashboard(db,d),{enrolled:false});
    assert.deepEqual(await call(db,a,'people'),(await call(db,a,'people')).filter(p=>p.id!==d),'a departed member is unlisted');
    await assert.rejects(call(db,a,'challenge',{user_id:d}),/unavailable/);
    await assert.rejects(call(db,b,'match',{match_id:unseen.id}),/unavailable/,'an unplayed game vanishes with the player');
    assert.equal((await db.query('select count(*) n from bored_together.matches where id=$1',[unseen.id])).rows[0].n,0);
    const ended=await call(db,a,'match',{match_id:active.id});
    assert.equal(ended.status,'completed');assert.equal(ended.winner,a);
    assert.equal((await db.query('select count(*) n from bored_together.queue where user_id=$1',[d])).rows[0].n,0);
    await enroll(db,d);assert.equal((await dashboard(db,d)).enrolled,true);
  });
  await t.test('a member invites a nonmember from the picker; joining opens the game on their first turn',async()=>{
    // The picker's second list is a short set of accounts outside Together.
    const candidates=await inviteCall(db,a,'candidates',{game:'tank2'});
    assert.deepEqual(candidates.map(p=>p.handle),['NeverJoined']);
    assert.equal(candidates.some(p=>p.id===a),false,'the inviter is not a candidate');
    assert.equal(candidates.some(p=>p.id===b),false,'members are not candidates');
    const sent=await inviteCall(db,a,'send',{user_id:non,game:'tank2'});
    assert.equal(sent.game,'tank2');assert.equal(sent.handle,'NeverJoined');
    // Nothing is on either list yet: the game exists only after they join.
    assert.equal((await inviteCall(db,non,'list')).invites.length,1);
    assert.equal((await inviteCall(db,non,'list')).invites[0].inviter,'WackyPenguin');
    assert.equal((await inviteCall(db,non,'list')).invites[0].game,'tank2');
    // Selecting a member in the first list still challenges directly; the
    // invite endpoint refuses them rather than duplicating a route in.
    await assert.rejects(inviteCall(db,a,'send',{user_id:b,game:'tank2'}),/already in Bored Together/);
    // Accepting keeps it, and joining turns it into a visible game.
    const accept=await inviteCall(db,non,'accept',{id:sent.id});
    assert.equal(accept.ok,true);
    await enroll(db,non);
    const claimed=await inviteCall(db,non,'claim');
    assert.equal(claimed.claimed,1);
    assert.equal(claimed.matches[0].game,'tank2');
    // The invitation is a promise of a turn: the new member starts.
    assert.equal(claimed.matches[0].p1,non);
    assert.equal(claimed.matches[0].turn_user,non);
    const waiting=(await dashboard(db,non)).matches.find(m=>m.id===claimed.matches[0].id);
    assert.ok(waiting,'the accepted invite is in the new member\u2019s games');
    assert.equal(waiting.opponent.handle,'WackyPenguin');
    assert.equal((await inviteCall(db,non,'list')).invites.length,0);
    assert.equal((await inviteCall(db,a,'candidates',{game:'tank2'})).some(p=>p.id===non),false,'a joined account leaves the invite list');
    await call(db,non,'delete',{match_id:waiting.id});
    await call(db,non,'leave');
  });
  await t.test('expiry, retention and stale unplayed boards',async()=>{
    const m=await move(db,await challenge(db,a,b),a,0);
    const draft=await challenge(db,c,b);
    await db.query("update bored_together.matches set created_at=now()-interval '8 days' where id=$1",[draft.id]);
    await db.query('select bored_together.cleanup()');
    await assert.rejects(call(db,c,'match',{match_id:draft.id}),/unavailable/);
    await db.query("update bored_together.matches set updated_at=now()-interval '31 days' where id=$1",[m.id]);
    await db.query('select bored_together.cleanup()');
    const expired=await call(db,a,'match',{match_id:m.id});assert.equal(expired.status,'expired');assert.equal(expired.winner,null);
    await db.query("update bored_together.matches set updated_at=now()-interval '91 days' where id=$1",[m.id]);
    await db.query('select bored_together.cleanup()');await assert.rejects(call(db,a,'match',{match_id:m.id}),/unavailable/);
  });
  await t.test('the directory has its own server-enforced budget',async()=>{
    // The budget is a clock-aligned 60 s window. If the 31 calls straddle a minute
    // boundary they fall into two windows and the 31st is correctly allowed, which
    // failed this test about 1 run in 500 (run #334). Start just after a boundary.
    const left=60-(Date.now()/1000)%60;
    if(left<5)await new Promise(r=>setTimeout(r,(left+0.5)*1000));
    await db.query("delete from bored_together.limits where user_id=$1",[e]);
    for(let n=0;n<30;n++)await call(db,e,'people');
    await assert.rejects(call(db,e,'people'),/Too many/);
    await db.query("delete from bored_together.limits where user_id=$1",[e]);
  });
});

test('Connect Four is retired server-side: its board and move SQL are gone',async t=>{
  const db=await database();t.after(()=>db.close());
  const rule=(await db.query("select exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='bored_together' and p.proname='connect_four') present")).rows[0].present;
  assert.equal(rule,false,'the move helper is dropped');
  await assert.rejects(db.query("select bored_together.initial_state('connect-four',1)"),/Rules version unavailable/);
  await assert.rejects(db.query("select bored_together.apply_move('connect-four',1,'{}'::jsonb,'{\"column\":3}'::jsonb,1)"),/Rules version unavailable/);
  await assert.rejects(db.query("insert into bored_together.matches(game,mode,p1,p2,source,status,turn_user) values('connect-four','turns',$1,$2,'challenge','active',$1)",[ids[0],ids[1]]),/matches_game_check/);
});

test('Together turn chat: a message is saved with the move and read by the other player',async t=>{
  const db=await database();t.after(()=>db.close());
  const [a,b]=ids;
  await enroll(db,a);await enroll(db,b);
  const m=await challenge(db,a,b);
  const next=await move(db,m,a,2,{say:'  Good luck  '});
  assert.equal(next.chat.length,1,'the turn carries the message back');
  assert.equal(next.chat[0].text,'Good luck','the message is trimmed');
  assert.equal(next.chat[0].seat,1);
  assert.equal(next.chat[0].handle,'WackyPenguin');
  const seen=await call(db,b,'match',{match_id:m.id});
  assert.deepEqual(seen.chat,next.chat,'the opponent reads the same message');
  const list=await dashboard(db,b);
  const row=list.matches.find(x=>x.id===m.id);
  assert.ok(row);
  assert.equal('chat' in row,false,'the match list does not carry chat');
  await assert.rejects(move(db,next,b,3,{say:'x'.repeat(281)}),/280/);
});
