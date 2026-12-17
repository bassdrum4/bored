import { seedNumber, seedCode } from '../daily.js';
export function createGameDocument(challengeDate) {
/* ── Game document plumbing ───────────────────────────────────────────────── */

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

// Shown in the frame while a document is downloading, and again when it never
// arrives, so the player gets a reason instead of a white rectangle.
function frameStandIn(message, detail) {
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Game</title><style>' +
    '*{box-sizing:border-box}html,body{min-height:100%;margin:0}body{min-height:100vh;display:grid;place-content:center;gap:12px;background:#f5f2ea;' +
    'color:#191713;text-align:center;padding:28px;font:13px/1.5 ui-monospace,monospace}' +
    'p{margin:0;font:700 clamp(24px,6vw,44px)/1.1 Georgia,serif;overflow-wrap:anywhere}span{color:#6b6558}</style></head><body>' +
    '<p>' + escapeHtml(message) + '</p><span>' + escapeHtml(detail) + '</span></body></html>';
}

// Only the shared paper-style UI palette changes; gameplay colors, JS and assets are untouched.
function winterDocument(html) {
  const mode=globalThis.document?.documentElement?.dataset.winter;
  if(!mode)return html;
  const palette={'#f5f2ea':'#eaf3f8','#f5f2e9':'#eaf3f8','#fffdf7':'#f8fcff','#faf7f0':'#f0f7fa','#eee9de':'#dceaf2','#fbf6ec':'#f8f6f0','#fff9ed':'#f9fcff','#e7e2d6':'#d4e4ed','#ede5d7':'#e0edf4','#e5d9c7':'#cfe2ed','#d8d2c4':'#b6cbd8','#191713':'#21384c','#6b6558':'#506b7e'};
  const paper=/#(?:f5f2ea|f5f2e9|fffdf7)\b/i;
  return html.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,block=>{
    if(!paper.test(block))return block;
    return block.replace(/(--[\w-]+\s*:\s*|(?:background(?:-color)?|border(?:-[\w-]+)?|color)\s*:\s*)(#[\da-f]{6})\b/gi,(full,prefix,hex)=>prefix+(palette[hex.toLowerCase()]||hex));
  });
}
function injectHead(html, extra) {
  html=winterDocument(html);
  return html.replace(/<head([^>]*)>/i, (match, attrs) => '<head' + attrs + '>' + extra);
}

// Every game document learns the day's shared seed before its own script runs,
// so anything board-generated can be the same for everyone on the first run of
// the day. Games that ignore it behave exactly as before.
function injectSeed(html) {
  const date = challengeDate();
  const seed = seedNumber(date);
  const script = '<scr' + 'ipt>window.__boredSeed={date:' + JSON.stringify(date) +
    ',seed:' + seed + ',code:' + JSON.stringify(seedCode(seed)) + '};<\/scr' + 'ipt>';
  // The last closing tag is the document's; a game may well contain the text
  // "</body>" earlier as data (shadow-net's fake web pages do).
  const at = html.toLowerCase().lastIndexOf('</body>');
  return at < 0 ? html + script : html.slice(0, at) + script + html.slice(at);
}


return { escapeHtml, frameStandIn, injectHead, injectSeed };
}
