// Same-origin handshake for the real WebAssembly document. The hub owns auth,
// request IDs, match identity and retries. No credentials enter the game.
export function connectMultiverseMatch() {
 if(new URLSearchParams(location.search).get('together')!=='1')return Promise.resolve(null);
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{window.removeEventListener('message',receive);reject(Error('Could not open the saved match. Return to Bored Together and try again.'));},15000);
  let channel, pending=null, serial=0, bridge;
  const send=(type,extra={})=>parent.postMessage({type,channel,...extra},location.origin);
  function receive(event){
   if(event.source!==parent||event.origin!==location.origin)return;
   const msg=event.data;
   if(!channel && msg?.type==='bored:together-init' && typeof msg.channel==='string' && msg.context){
    channel=msg.channel;clearTimeout(timer);
    bridge={context:msg.context,submit(move){
     if(pending)return Promise.reject(Error('A turn is already saving.'));
     return new Promise((resolve,reject)=>{const id=++serial;pending={id,resolve,reject};send('bored:together-move',{id,move});});
    },finish(){send('bored:together-done');},reload(){send('bored:together-reload');}};
    resolve(bridge);
   } else if(channel && msg?.channel===channel && msg.type==='bored:together-result' && pending && pending.id===msg.id){
    const task=pending;pending=null;
    if(msg.error)task.reject(Error(msg.error));else{bridge.context=msg.context;task.resolve(msg.context);}
   }
  }
  window.addEventListener('message',receive);parent.postMessage({type:'bored:together-connect'},location.origin);
 });
}
export function showSaveError(error,retry,reload){
 document.getElementById('multiverse-save-error')?.remove();
 const box=document.createElement('div');box.id='multiverse-save-error';box.setAttribute('role','alert');
 box.style.cssText='position:fixed;z-index:1000;left:12px;right:12px;bottom:12px;padding:12px;background:#fff9ed;color:#222;border:1px solid #b3261e;font:14px system-ui';
 const p=document.createElement('p');p.textContent='Turn not confirmed. '+String(error?.message||'Please retry.');box.append(p);
 for(const [label,action] of [['Retry save',retry],['Reload saved match',reload]]){
  const b=document.createElement('button');b.textContent=label;b.onclick=()=>{box.remove();action();};box.append(b);
 }
 document.body.append(box);
}
