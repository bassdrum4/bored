/* Bored browser integration. Escape stays with the game. */
(() => {
  const token=Number(new URLSearchParams(location.search).get('boredToken'));
  const embedded=parent!==window&&Number.isSafeInteger(token)&&token>0;
  const send=(type,extra={})=>{if(embedded)parent.postMessage({type,token,...extra},location.origin)};
  window.__boredSnapshot=()=>({slug:'shapez',levelsCompleted:0,finished:false});
  window.__boredLaunchReady=()=>send('bored:document-loaded');
  window.__boredLaunchFailed=()=>send('bored:document-failed');
  // Bo's Lost Christmas: delivered gift-shaped resources tell the hub.
  let huntGiftSent=false;
  window.__boredHuntGiftDelivered=()=>{if(huntGiftSent)return;huntGiftSent=true;try{send('bored:hunt-shapez-gift',{delivered:true});}catch{huntGiftSent=false;}};
  addEventListener('message',event=>{const m=event&&event.data;if(m&&m.type==='bored:hunt-ack'&&m.game==='shapez'&&!m.ok&&!m.already)huntGiftSent=false;});
  addEventListener('keydown',e=>{
    const target=e.target||{};
    if(e.repeat||target.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName||''))return;
    const key=e.key.toLowerCase();
    let action;
    if(e.ctrlKey&&!e.metaKey&&!e.shiftKey&&!e.altKey&&key==='b')action='bored:chat-toggle';
    else if(e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&key==='r')action='bored:restart';
    else if(e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&key==='f')action='bored:fullscreen';
    if(embedded&&action){e.preventDefault();e.stopImmediatePropagation();send(action)}
  },true);
  document.addEventListener('pointerdown',()=>send('bored:menuclose'),true);
})();
