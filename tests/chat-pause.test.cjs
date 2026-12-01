const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..','src');
const games=["snake","tetris","asteroids","qbert","squaretato","transit-chaos","trackbound"];
test('solo games expose an explicit guarded native pause hook',()=>{
  for(const name of games){const source=fs.readFileSync(path.join(root,'games','content',name+'.html'),'utf8');const line=source.split('\n').find(s=>s.startsWith('window.__boredPauseForChat ='));assert.ok(line,name);new vm.Script(line);}
});
test('hub skips multiplayer, external and sandboxed games and does not resume on close',()=>{
  const source=fs.readFileSync(path.join(root,'main.js'),'utf8');const start=source.indexOf("window.addEventListener('bored:chat-open'");const end=source.indexOf('\n});',start)+4;assert.ok(start>=0);let handler,calls=0;const context={window:{addEventListener:(name,fn)=>handler=fn},activeSlug:'snake',activeTogether:null,EXTERNS:{external:true},SANDBOXED_GAMES:['sandboxed'],gameFrame:{contentWindow:{__boredPauseForChat:()=>calls++}}};vm.runInNewContext(source.slice(start,end),context);handler({detail:true});handler({detail:false});assert.equal(calls,1);context.activeTogether={};handler({detail:true});context.activeTogether=null;for(const slug of ['external','sandboxed',null]){context.activeSlug=slug;handler({detail:true});}assert.equal(calls,1);
});
