import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../src/games/content/dungeon-deal.html',import.meta.url),'utf8');
function game(){
 const dom=new Map(),store=new Map();
 const context=vm.createContext({document:{getElementById(id){if(!dom.has(id))dom.set(id,{innerHTML:'',addEventListener(){},hidden:false});return dom.get(id)}},localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},setTimeout:()=>1,clearTimeout(){},window:{},confirm:()=>true});
 vm.runInContext(html.match(/<script>([\s\S]+?)<\/script>/)[1],context);
 return {run:code=>vm.runInContext(code,context),dom,store};
}
test('original deck, setup and complete matches with 2–6 bots in both modes',()=>{
 const {run}=game();
 assert.equal(run('Object.keys(CARDS).length'),103);
 for(const goal of [5,10])for(const count of [2,3,4,5,6])for(let n=0;n<10;n++){
  const result=run(`init(${count},0,${goal});let steps=0;while(s.phase!=='won'&&steps++<5000)botStep();JSON.stringify({phase:s.phase,winner:s.winner,steps,levels:s.players.map(p=>p.level),coins:s.players.map(p=>p.coins)})`.replace('let steps=0','var steps=0'));
  const r=JSON.parse(result);assert.equal(r.phase,'won');assert.equal(r.levels[r.winner],goal);assert.ok(r.levels.every(l=>l>=1&&l<=goal));assert.ok(r.coins.every(c=>c>=0));
 }
});
test('combat ties lose, only combat can win, helper earns treasure, and reactions advance',()=>{
 const {run}=game();
 run("init(3,3,5);s.players.forEach(p=>{p.gear={};p.hand=[];p.level=1});s.players[0].level=4;s.players[0].coins=20;buy();gain(P(),2);");
 assert.equal(run('P().level'),4);
 run("s.rooms=['m1'];explore();offer(1);nextReaction()");
 assert.equal(run('s.phase'),'combat');assert.equal(run('total()'),run('enemy()'));
 run('resolve(false)');assert.equal(run('s.phase'),'combat');
 run('accept(1);resolve(false)');
 assert.equal(run('s.phase'),'won');assert.equal(run('s.players[1].hand.length'),1);
});
test('pass-and-play privacy and local save',()=>{
 const {run,dom,store}=game();run('init(3,2,5);');
 assert.match(dom.get('app').innerHTML,/Pass to Player 1/);
 assert.doesNotMatch(dom.get('app').innerHTML,/Your hand/);
 assert.ok(store.get('dungeon-deal.save.v1'));
 run('covered=false;update()');assert.match(dom.get('app').innerHTML,/Your hand/);
 run("s.rooms=['m0'];explore();update()");assert.match(dom.get('app').innerHTML,/Pass to Player 2/);
});

test('sabotage in the reaction step adds strength to the monster',()=>{
 const {run}=game();
 run("init(2,2,5);s.players[0].hand=[];s.players[1].hand=['t0'];s.rooms=['m0'];explore();covered=false;update()");
 assert.equal(run('s.phase'),'react');
 assert.equal(run('enemy()'),2);
 assert.equal(run('play(0)'),true);
 assert.equal(run('s.fight.sabotage'),4);
 assert.equal(run('enemy()'),6);
});

test('setup keeps player choices valid and starts the chosen match',()=>{
 const {run,dom}=game();
 assert.match(dom.get('app').innerHTML,/Play solo/);
 assert.match(dom.get('app').innerHTML,/1 person \+ 3 computer opponents/);
 for(const h of [2,3,4,5,6]){
  run("changeSetup('setup-mode','friends')");
  run("changeSetup('setup-humans','"+h+"')");
  for(let b=0;b<=6-h;b++){
   run("changeSetup('setup-bots','"+b+"')");
   assert.equal(run('setup.humans'),h);
   assert.equal(run('setup.bots'),b);
   assert.match(dom.get('app').innerHTML,new RegExp(h+' people \\+ '+b+' computer opponent'));
  }
 }
 run("changeSetup('setup-mode','solo')");
 assert.equal(run('setup.humans'),1);
 assert.equal(run('setup.bots'),1);
 run("changeSetup('setup-bots','5');changeSetup('setup-goal','10')");
 assert.match(dom.get('app').innerHTML,/1 person \+ 5 computer opponents · Level 10 to win/);
 run('init(setup.humans+setup.bots,setup.humans,setup.goal)');
 assert.equal(run('s.players.length'),6);
 assert.equal(run('s.players.filter(p=>!p.bot).length'),1);
 assert.equal(run('s.goal'),10);
});

test('door draws, looting, trouble, curses and high-level monster escape',()=>{
 const {run,dom}=game();
 run("init(2,1,10);P().hand=[];P().gear={};s.rooms=['m24','g0','t3'];explore();update()");
 assert.equal(run("s.phase"),"room");
 assert.equal(run("P().hand[0]"),"t3");
 assert.match(dom.get('app').innerHTML,/Loot the room/);
 run("lootRoom()");
 assert.equal(run("P().hand[1]"),"g0");
 assert.equal(run("s.phase"),"cleanup");
 run("s.phase='prep';P().hand=['m24'];s.rooms=['q'];explore();trouble(0);nextReaction()");
 assert.equal(run("s.phase"),"combat");
 const before=run("JSON.stringify(P())");
 run("resolve(true)");
 assert.equal(run("JSON.stringify(P())"),before);
 assert.equal(run("s.phase"),"cleanup");
 assert.match(run("s.log[0]"),/Escaped safely/);
 run("s.phase='prep';P().hand=['c0'];s.players[1].level=3;curse(0,1)");
 assert.equal(run("s.players[1].level"),2);
 assert.equal(run("P().hand.length"),0);
 run("update()");
 assert.match(dom.get('app').innerHTML,/Turn: You/);
});
