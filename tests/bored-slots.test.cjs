const test=require('node:test'), assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync('src/games/content/bored-slots.html','utf8').split('<script>')[1].split('</script>')[0];
const logic=script.split('const $=')[0],ctx=vm.createContext({Math});vm.runInContext(logic,ctx);
test('all 625 four-reel outcomes have the advertised score',()=>{for(let a=0;a<5;a++)for(let b=0;b<5;b++)for(let c=0;c<5;c++)for(let d=0;d<5;d++){const row=[a,b,c,d],counts=[...new Set(row)].map(x=>row.filter(y=>y===x).length).sort((a,b)=>b-a);const expected=counts[0]===4?[40,50,60,80,100][a]:counts[0]===3?30:counts[0]===2?counts[1]===2?20:10:0;assert.equal(vm.runInContext('scoreReels('+JSON.stringify(row)+')',ctx),expected)}});
test('each physical strip stops on its requested center cell and fits the rendered strip',()=>{assert.equal(vm.runInContext('STRIPS.every((s,i)=>Array.from({length:5},(_,a)=>a).every(start=>s.every((v,slot)=>{const p=stopPlan(s,start,slot,3+i);return p>start&&p<=s.length*REPEATS&&landed(s,p)===v})))',ctx),true)});
test('maximum score remains 1200',()=>assert.equal(vm.runInContext('TOTAL*scoreReels([4,4,4,4])',ctx),1200));
test('12 spins, staggered stops, duplicate click ignored and finished snapshot',()=>{
 const nodes=new Map(),timers=[];let next=0;
 function node(){const classes=new Set();return {children:[],style:{},textContent:'',className:'',disabled:false,classList:{add(...xs){xs.forEach(x=>classes.add(x))},remove(...xs){xs.forEach(x=>classes.delete(x))},toggle(x,v){v?classes.add(x):classes.delete(x)}},setAttribute(){},append(...xs){this.children.push(...xs)},addEventListener(k,f){this[k]=f}}}
 const body=node(),document={baseURI:'https://example.com/bored/',body,createElement:node,createElementNS:node,getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id)},addEventListener(){}};
 const window={matchMedia:()=>({matches:false})};const math=Object.create(Math);math.random=()=>[.61,.21,.81,.01][next++%4];
 const context=vm.createContext({document,window,URL,Math:math,setTimeout:(f,ms)=>timers.push({f,ms})});vm.runInContext(script,context);
 const button=nodes.get('spin');for(let i=0;i<12;i++){button.click();button.click();assert.equal(timers.length,4);assert.deepEqual(timers.map(x=>x.ms),[620,815,1010,1205]);for(let j=0;j<3;j++){timers.shift().f();assert.equal(window.__boredSnapshot().points,i*100)}timers.shift().f();assert.equal(window.__boredSnapshot().points,(i+1)*100);assert.equal(window.__boredSnapshot().finished,i===11)}
 button.click();assert.equal(window.__boredSnapshot().points,0);assert.equal(window.__boredSnapshot().finished,false)
});
