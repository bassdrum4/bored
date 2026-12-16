// Inject the read-only snapshot accessor into a game's own scope; original
// base64 payloads remain untouched. Used for high scores, weekly challenges and
// analytics.
export const SNAPSHOT_ADAPTERS = {
  tetris: { expression: '({lines:game.lines,score:game.score||0})' },
  snake: { closure: true, expression: '({apples:score})' },
  wordle: { expression: '({guesses:row,solved:gameOver && solved})' },
  'space-invaders': { expression: '({waves:Math.max(0,lvN-1)+(st==="levelclear"?1:0),score:sc||0})' },
  simon: { closure: true, expression: '({rounds:Math.max(0,round-(state==="paused"?0:1))})' },
  breakout: { expression: '({layouts:currentLevel||0,score:score||0})' },
  frogger: { expression: '({homes:level>1?5:filled.size,score:score||0})' },
  asteroids: { expression: '({waves:Math.max(0,(level||1)-1),score:score||0})' },
  'pac-man': { expression: '({score:score||0})' },
  qbert: { expression: '({levels:Math.max(0,gameLvl-1)+(state==="win"?1:0),score:score||0})' },
  minesweeper: { setup: 'let boredHints=0;const boredHint=game.getHint;game.getHint=function(...a){boredHints++;return boredHint.apply(this,a)};const boredInit=game.init;game.init=function(...a){boredHints=0;return boredInit.apply(this,a)};', expression: '({seconds:game.timer,won:game.state==="WON",standard:["beginner","intermediate","expert"].includes(game.difficulty),hints:boredHints})' },
  pong: { expression: '({points:score1||0,cpu:mode==="ai"})' },
  sumo: { expression: '({wins:p1.score||0,cpu:cpuMode===true})' },
  poker: { expression: '((G.variant==="holdem"||G.variant==="draw")&&G.settings.stack===1000&&G.settings.sb===5&&G.settings.bb===10&&G.settings.ante===0?{profit:human()?human().stack-G.settings.stack:0,handOver:G.phase==="handOver"}:{profit:0,handOver:false})' },
  tank: { setup: 'let boredCpuOnly=true;document.addEventListener("keydown",e=>{if(e.key.toLowerCase()==="e"&&!aiEnabled)boredCpuOnly=false});', expression: '((!aiEnabled&&(boredCpuOnly=false)),({wins:scores[0],cpu:aiEnabled&&boredCpuOnly}))' },
  'void-runner': { closure: true, expression: '({score})' },
  solitaire: { closure: true, expression: '({cards:G.foundations.reduce((n,p)=>n+p.length,0),moves:G.moves,won:won===true,seconds:won?Math.ceil(timerNow()/1000):0,draw:drawCount})' },
  commanders: { closure: true, expression: '({waves:Math.max(0,wn-1),score:P&&P.sc?P.sc:0})' },
  lava: { expression: '({points:sc?sc[0]:0,cpu:cpuMode===true})' },
  volletball: { expression: '({points:sc[0],cpu:cpuMode===true})' },
  'gun-mayhem': { expression: '({wins:pls[0]?pls[0].wins:0,cpu:mode==="1p"})' },
  'shadow-net': { expression: '({files:state.downloadCount,score:shadowScore(),won:shadowWon()})' },
  sand: { closure: true, expression: '({cells:grid.reduce((n,v)=>n+(v!==EMPTY),0),materials:new Set(grid.filter(v=>v!==EMPTY)).size})' },
  eco: { closure: true, expression: '({plants:plants.length,herbs:herbs.length,predators:preds.length,seconds:gTime})' }
};
export function installSnapshotAdapter(html, slug) {
  const adapter = SNAPSHOT_ADAPTERS[slug];
  if (!adapter) return html;
  const code = '\n' + (adapter.setup || '') + 'window.__boredSnapshot=()=>Object.assign({slug:' + JSON.stringify(slug) + '},' + adapter.expression + ');\n';
  let installed = false;
  const variable = adapter.expression.match(/\b(game|score|row|lvN|round|currentLevel|filled|level|gameLvl|score1|p1|G|scores|wn|sc|mode|pls|state|grid|plants)\b/)?.[0];
  html = html.replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (whole, start, body, end) => {
    if (installed || !variable || !new RegExp('\\b' + variable + '\\b').test(body)) return whole;
    if (/type=["'](?:importmap|application\/json)/i.test(start)) return whole;
    if (adapter.closure) {
      const index = body.lastIndexOf('})();');
      if (index < 0) throw new Error('Snapshot adapter scope not found: ' + slug);
      const close = body.lastIndexOf('}', index);
      body = body.slice(0, close) + code + body.slice(close);
    } else body += code;
    installed = true;
    return start + body + end;
  });
  if (!installed) throw new Error('Snapshot adapter script not found: ' + slug);
  return html;
}
