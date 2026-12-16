// Package an already-built, pinned CE browser distribution into the Bored
// branch, and register its score via the standard scaffolder.
import { cpSync, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const upstream=resolve(process.argv[2] || '');
if (!process.argv[2]) throw new Error('Usage: node scripts/package-shapez.mjs <upstream-checkout>');
const dist=join(upstream,'build_output/web');
for(const f of ['index.html','bundle.js','main.css','res']) if(!existsSync(join(dist,f))) throw new Error('Incomplete Shapez build: '+f);
const dest=resolve('src/games/content/shapez');
if(existsSync(dest)) throw new Error('Refusing to overwrite an existing Shapez build');
execFileSync(process.execPath,['scripts/games.mjs','add','shapez','Shapez','Strategy','Build a factory, automate shapes, and see how far you get.','--unit','levels','--metric','levelsCompleted','--label','Levels completed','--max','1000'],{stdio:'inherit'});
mkdirSync(dest,{recursive:true});
cpSync(dist,dest,{recursive:true});
cpSync(join(upstream,'LICENSE'),join(dest,'LICENSE.txt'));
const bridge=`/* Bored browser integration. Escape stays with the game. */
(() => {
  const token=Number(new URLSearchParams(location.search).get('boredToken'));
  const embedded=parent!==window&&Number.isSafeInteger(token)&&token>0;
  const send=(type,extra={})=>{if(embedded)parent.postMessage({type,token,...extra},location.origin)};
  window.__boredSnapshot=()=>({slug:'shapez',levelsCompleted:0,finished:false});
  window.__boredLaunchReady=()=>send('bored:document-loaded');
  window.__boredLaunchFailed=()=>send('bored:document-failed');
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
`;
writeFileSync(join(dest,'bored-bridge.js'),bridge);
const indexPath=join(dest,'index.html');
const index=readFileSync(indexPath,'utf8');
if(!/<head(?:\s[^>]*)?>/i.test(index))throw new Error('Unexpected upstream HTML');
const patched=index.replace(/<head(?:\s[^>]*)?>/i,m=>m+'<script src="bored-bridge.js"></script>');
writeFileSync(indexPath,patched);
writeFileSync('src/games/content/shapez.html',`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Shapez</title></head>
<body><p><a href="./shapez/index.html">Open Shapez</a></p>
<script>window.__boredSnapshot=()=>({slug:'shapez',levelsCompleted:0,finished:false});
if(window.location.protocol==='http:'||window.location.protocol==='https:')location.replace(new URL('./shapez/index.html'+location.search,location.href));</script></body></html>
`);
writeFileSync('src/games/previews/shapez.svg',`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 384 240" width="384" height="240"><rect width="384" height="240" fill="#e6e7e9"/><defs><pattern id="g" width="24" height="24" patternUnits="userSpaceOnUse"><path d="M24 0H0V24" fill="none" stroke="#cfd1d4"/></pattern></defs><rect width="384" height="240" fill="url(#g)"/><path d="M32 120H352" stroke="#7a8088" stroke-width="28"/><path d="M32 120H352" stroke="#414953" stroke-width="18" stroke-dasharray="4 5"/><g fill="#f2c24b" stroke="#666" stroke-width="2"><circle cx="56" cy="120" r="12"/><circle cx="94" cy="120" r="12"/><circle cx="282" cy="120" r="12"/><circle cx="318" cy="120" r="12"/></g><rect x="132" y="86" width="120" height="68" rx="8" fill="#9babb6" stroke="#444" stroke-width="4"/><path d="M192 98a22 22 0 1 0 0 44z" fill="#f2c24b" stroke="#444" stroke-width="2"/><path d="M192 98a22 22 0 0 1 0 44z" fill="#e86464" stroke="#444" stroke-width="2"/><text x="192" y="49" text-anchor="middle" font-family="system-ui,sans-serif" font-weight="700" font-size="30" fill="#30343a">Shapez</text><text x="192" y="205" text-anchor="middle" font-family="monospace" font-size="14" fill="#444">FACTORY AUTOMATION</text></svg>`);
function patch(path,before,after) {
  const c=readFileSync(path,'utf8');
  if(c.split(before).length!==2)throw new Error('Unexpected Bored source: '+path);
  writeFileSync(path,c.replace(before,after));
}
patch('src/games/discovery.js','"shapez": info(\'1–3 min\', \'Competitive\', [\'Mouse\', \'Touch\'], { quick: true })','"shapez": info(\'30+ min\', \'Relaxed\', [\'Mouse\', \'Keyboard\'])');
patch('src/main.js',"const OWNS_ESCAPE = new Set([","const OWNS_ESCAPE = new Set(['shapez', ");
patch('src/main.js',"const EXPLICIT_GAME_READY = new Set([","const EXPLICIT_GAME_READY = new Set(['shapez', ");
patch('src/main.js',"  if (slug === 'multiverse-chess') {\n    // Keep module workers",`  if (slug === 'shapez') {
    getawayLoaderText.textContent = 'Starting Shapez…';
    documentLoaderTimer = setTimeout(() => {
      if (token === documentLoaderToken && token === loadToken)
        getawayLoaderText.textContent = 'Still loading. Use the menu to restart or go back.';
    }, 15000);
    gameFrame.removeAttribute('srcdoc');
    const url = new URL('./games/content/shapez/index.html', document.baseURI);
    url.searchParams.set('boredToken', String(token));
    gameFrame.src = url.href;
    showHint('Esc opens the game menu · Menu → Back to Bored leaves');
  } else if (slug === 'multiverse-chess') {
    // Keep module workers`);
console.log('Packaged Shapez and registered its catalog, discovery and leaderboard spec.');
