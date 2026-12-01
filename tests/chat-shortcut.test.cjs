const {test}=require('node:test');
const assert=require('node:assert/strict');
test('chat shortcut recognizes Ctrl+B and Cmd+B without claiming ordinary game keys',async()=>{
  const {isChatShortcut}=await import('../src/hub/chat-shortcut.js');
  assert.equal(isChatShortcut({key:'b',ctrlKey:true}),true);
  assert.equal(isChatShortcut({key:'B',metaKey:true}),true);
  for(const e of [{key:'b'},{key:'b',ctrlKey:true,shiftKey:true},{key:'b',ctrlKey:true,altKey:true},{key:'r',ctrlKey:true}])assert.equal(Boolean(isChatShortcut(e)),false);
});

test('injected shortcut source works without imported state',async()=>{
  const {isChatShortcut}=await import('../src/hub/chat-shortcut.js');
  const vm=require('node:vm');
  const fromFrame=vm.runInNewContext('('+isChatShortcut.toString()+')');
  assert.equal(fromFrame({key:'b',ctrlKey:true}),true);
  assert.equal(Boolean(fromFrame({key:'b'})),false);
});
