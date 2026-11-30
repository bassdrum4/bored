// Build one immutable daily snapshot, with a browser round file and small
// server-verifiable lookup shards. No service role key or database is needed.
import { mkdir, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { TIERS, normalize, stripArticle, numberValue, etDate } from '../src/games/content/krillion/rules.mjs';
import { alignDay, datasetDay } from '../src/games/content/krillion/dataset.mjs';

const keyOf = value => normalize(stripArticle(value));
const common = { mashedpotatoes: ['mashed','mash'], frenchfries: ['fries'], bakedpotato: ['baked potato','jacket potato'] };
export function bucket(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) % 128;
}
export function compileRound(raw) {
  const entries = new Map(), labels = new Set(), review = [], rows = [];
  let deepest = null, last = null;
  for (const item of raw) {
    if (typeof item?.answer !== 'string' || !item.answer.trim() || !Object.hasOwn(TIERS,item.tier)) continue;
    const answer = item.answer.trim(), own = keyOf(answer);
    if (!own) continue;
    const row = { answer, tier: item.tier, ...(typeof item.quip === 'string' && item.quip ? { quip: item.quip } : {}), ...(Array.isArray(item.aliases) ? { aliases: item.aliases.filter(x=>typeof x==='string') } : {}) };
    rows.push(row);
    last = answer;
    if (row.tier === 'krillion' && !deepest) deepest = answer;
    if (!labels.has(answer)) { labels.add(answer); review.push({ answer, tier: row.tier, ...(row.quip ? {quip:row.quip} : {}), score: TIERS[row.tier].score }); }
    for (const word of [answer,...(row.aliases||[]),...(Object.hasOwn(common,own)?common[own]:[])]) {
      const key = keyOf(word);
      if (!key || key.length > 256) continue;
      const value = [answer,row.tier,row.quip||null,key!==own];
      if (!entries.has(key)) entries.set(key,value);
      const num = numberValue(key);
      if (Number.isInteger(num) && !entries.has('#'+num)) entries.set('#'+num,[answer,row.tier,row.quip||null,true]);
    }
  }
  if (!rows.length) throw new Error('An answer bank was empty');
  const shards = Array.from({length:128},()=>Object.create(null));
  for (const [key,value] of entries) shards[bucket(key)][key]=value;
  review.sort((a,b)=>b.score-a.score||a.answer.localeCompare(b.answer));
  return { rows, shards, sheet:{total:labels.size,count:labels.size,deepest:deepest||last,answers:review.slice(0,200)} };
}
async function fetchJson(url, maxBytes) {
  const response = await fetch(url,{headers:{'User-Agent':'BoredKrillion/1.0 (+https://bassdrum4.github.io/bored/)'},signal:AbortSignal.timeout(150000)});
  if (!response.ok) throw new Error('Upstream HTTP '+response.status);
  if (!response.body) throw new Error('Missing upstream response');
  const reader=response.body.getReader(), chunks=[];
  let bytes=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if(done)break;
      bytes+=value.byteLength;
      if(bytes>maxBytes)throw new Error('Upstream response exceeds safe size');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks,bytes).toString('utf8'));
  } finally { await reader.cancel().catch(()=>{}); }
}
export async function build(root, date, today, reveal) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || (today.date && today.date !== date) || (reveal.date && reveal.date !== date) || !Number.isSafeInteger(Number(today.dayNumber)) || Number(today.dayNumber)<1 || today.prompts?.length !== 7 || reveal.prompts?.length !== 7) throw new Error('Daily snapshot does not match the requested date');
  const ids=today.prompts.map(p=>String(p.id||'')), revealIds=reveal.prompts.map(p=>String(p.id||''));
  if(ids.some(id=>!id)||new Set(ids).size!==7||new Set(revealIds).size!==7||ids.some(id=>!revealIds.includes(id)))throw new Error('Prompt IDs do not match');
  if(reveal.prompts.some(p=>!Array.isArray(p.answers))||reveal.prompts.reduce((sum,p)=>sum+p.answers.length,0)>1000000)throw new Error('Daily answer count exceeds safe limit');
  const dir=join(root,date);
  await mkdir(dir,{recursive:true});
  const manifest={date,dayNumber:Number(today.dayNumber),source:'Mirror of the krillion.io reveal sheet',staticAnswers:true,prompts:[]};
  for (let i=0;i<7;i++) {
    const prompt=today.prompts[i], source=reveal.prompts.find(p=>String(p.id)===String(prompt.id));
    if (!source || !Array.isArray(source.answers) || typeof prompt.text!=='string' || !prompt.text.trim() || !prompt.id) throw new Error('Missing prompt '+i);
    const {rows,shards,sheet}=compileRound(source.answers);
    const round=String(i);
    await mkdir(join(dir,round),{recursive:true});
    await writeFile(join(dir,round,'answers.json.gz'),gzipSync(JSON.stringify(rows),{level:6}));
    await writeFile(join(dir,round,'sheet.json'),JSON.stringify(sheet));
    // Empty shards are written too: a 404 means missing data, not a wrong answer.
    await Promise.all(shards.map((s,j)=>writeFile(join(dir,round,j+'.json.gz'),gzipSync(JSON.stringify(s),{level:6}))));
    manifest.prompts.push({id:String(prompt.id),text:prompt.text});
  }
  // Manifest is the commit marker; never publish a partial day.
  await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));
  return manifest;
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const root=process.argv[2], date=process.argv[3]||etDate();
  if (!root) throw new Error('Usage: node scripts/krillion-static.mjs OUTPUT [YYYY-MM-DD]');
  const [today,day]=await Promise.all([fetchJson('https://krillion.io/api/today',1024*1024),datasetDay(date)]);
  await build(root,date,today,alignDay(today,day));
  console.log('Built static Krillion snapshot '+date);
}
