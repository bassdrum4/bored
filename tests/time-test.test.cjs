const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const script=fs.readFileSync(path.join(__dirname,'../src/games/content/time-test.html'),'utf8').split('<script>')[1].split('</script>')[0];
function game(){
  const classes=new Set(), nodes=new Map(), listeners={}; let now=0;
  function element(){return {textContent:'',children:[],style:{setProperty(){}},addEventListener(k,f){this[k]=f},replaceChildren(){this.children=[]},append(x){this.children.push(x)}}}
  const doc={hidden:false,getElementById(id){if(!nodes.has(id))nodes.set(id,element());return nodes.get(id)},createElement:element,body:{classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)}},addEventListener(k,f){listeners[k]=f}};
  const window={matchMedia:()=>({matches:false}),addEventListener(k,f){listeners[k]=f}};
  vm.runInNewContext(script,{window,document:doc,performance:{now:()=>now},setTimeout:()=>1,clearTimeout(){}});
  const click=(t, trusted=true)=>{now=t;nodes.get('action').click({timeStamp:t,isTrusted:trusted})};
  const space=(t,{repeat=false,trusted=true,ctrlKey=false}={})=>{now=t;let prevented=false;listeners.keydown({code:'Space',key:' ',timeStamp:t,isTrusted:trusted,repeat,ctrlKey,preventDefault(){prevented=true}});return prevented;};
  return {click,space,classes,nodes,listeners,doc,snapshot:()=>window.__boredSnapshot()};
}
test('blind timer, early and late errors, lower best, and perfect celebration',()=>{
  const g=game(); assert.equal(g.snapshot().finished,false);
  g.click(100);assert.equal(g.nodes.get('time').textContent,'—.———');
  g.click(4900);assert.equal(g.nodes.get('time').textContent,'4.800');assert.equal(g.snapshot().errorTicks,2000001);
  assert.match(g.nodes.get('status').textContent,/early/);
  g.click(6000);g.click(11050);assert.match(g.nodes.get('status').textContent,/late/);assert.equal(g.snapshot().errorTicks,500001);
  g.click(12000);g.click(17000);assert.equal(g.snapshot().errorTicks,1);assert.equal(g.nodes.get('time').textContent,'5.000');assert.ok(g.classes.has('perfect'));assert.equal(g.nodes.get('party').children.length,160);
  g.click(18000);assert.equal(g.classes.has('perfect'),false);assert.equal(g.snapshot().errorTicks,1);
});
test('untrusted input and leaving an attempt do not score',()=>{
  const g=game();g.click(0,false);assert.equal(g.snapshot().finished,false);
  g.click(100);g.listeners.blur();g.click(5100);assert.equal(g.snapshot().finished,false);
  g.doc.hidden=true;g.listeners.visibilitychange();assert.equal(g.nodes.get('action').textContent,'Start');
});

test('Space starts and stops without focus, ignores held keys and supports mixed input',()=>{
  const g=game();assert.equal(g.space(100),true);assert.equal(g.nodes.get('action').textContent,'Stop');
  assert.equal(g.space(200,{repeat:true}),true);assert.equal(g.snapshot().finished,false);
  assert.equal(g.space(400,{ctrlKey:true}),false);assert.equal(g.snapshot().finished,false);
  g.space(5100);assert.equal(g.snapshot().errorTicks,1);
  g.click(6000);g.space(11000);assert.equal(g.snapshot().errorTicks,1);
  assert.equal(g.nodes.get('action').textContent,'Try again');
});

test('milliseconds determine the displayed result and new score',()=>{
  const g=game();g.click(100);g.click(5099.4);
  assert.equal(g.nodes.get('time').textContent,'4.999');
  assert.equal(g.nodes.get('status').textContent,'0.001 s early');
  assert.equal(g.snapshot().errorTicks,10001);
  g.click(6000);g.click(11000.4);
  assert.equal(g.nodes.get('time').textContent,'5.000');
  assert.equal(g.nodes.get('best').textContent,'Best error: 0.000 s');
  assert.equal(g.snapshot().errorTicks,1);assert.ok(g.classes.has('perfect'));
});
