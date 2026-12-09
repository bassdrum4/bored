const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');const code=fs.readFileSync('src/games/content/bored-slots.html','utf8').split('<script>')[1].split('</script>')[0].split('const $=')[0];const ctx=vm.createContext({Math});vm.runInContext(code,ctx);test('all 125 reel results obey score bounds and matching rules',()=>{for(let a=0;a<5;a++)for(let b=0;b<5;b++)for(let c=0;c<5;c++){const s=vm.runInContext('scoreReels(['+a+','+b+','+c+'])',ctx);assert.equal(s,a===b&&b===c?[100,80,60,40,30][a]:new Set([a,b,c]).size===2?10:0);assert.ok(s>=0&&s<=100)}});test('12 spins cap the score at 1200',()=>assert.equal(vm.runInContext('TOTAL*scoreReels([0,0,0])',ctx),1200));
test('a completed run is published only after 12 manual spins, and resets cleanly',()=>{
  const nodes=new Map(),timers=[];
  function node(){return {textContent:'',className:'',disabled:false,children:[],classList:{add(){}},append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x},addEventListener(k,f){this[k]=f}}}
  const body=node(),document={body,createElement:node,getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},addEventListener(){}};
  const window={matchMedia:()=>({matches:false})};
  const math=Object.create(Math);math.random=()=>0;
  const context=vm.createContext({document,window,Math:math,setTimeout:f=>timers.push(f)});
  const script=fs.readFileSync('src/games/content/bored-slots.html','utf8').split('<script>')[1].split('</script>')[0];
  vm.runInContext(script,context);
  const button=nodes.get('spin');
  for(let i=0;i<12;i++){button.click();button.click();assert.equal(timers.length,1);timers.shift()();const snap=window.__boredSnapshot();assert.equal(snap.points,(i+1)*100);assert.equal(snap.finished,i===11)}
  assert.equal(button.textContent,'New run');button.click();assert.equal(window.__boredSnapshot().points,0);assert.equal(window.__boredSnapshot().finished,false);
});