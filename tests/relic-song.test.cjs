const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('./serve.cjs');
const { watch, capture } = require('./browser-diagnostics.cjs');
const puppeteer = require('puppeteer-core');
const root = path.join(__dirname, '../src');
// The moving line's readability rules, checked from a built chart and its line script at 1.0x:
//  R1 every note is on screen (below the HUD) and its line solid for 0.6 s or a beat (the longer) before its hit, at its line's real place;
//  R2 its line never turns faster than 180 degrees a beat in the beat before it;
//  R3 its line doesn't jump (60 px in a 32nd of a beat) in the half beat before it, unless the jump lands on a hit;
//  R4 its line is up a whole bar before it.
const READABLE = '// The readability rules, checked from the built chart and its line script (1.0x scroll speed).\n// Returns a list of problems for one chart.\nfunction readable(R, B) {\n  const out = [], song = B.song, spb = B.spb, px = 520, L = B.lanes;\n  if (!B.lines) return out;\n  const laneW = L === 6 ? 180 : 240, laneX = l => (l - (L - 1) / 2) * laneW;\n  const state = (k, rel) => rel < 0 ? (k ? null : { x: 640, y: 540, rot: 0, a: 1 }) : R.lineAt(B.lines[k], rel, k);\n  const byLine = [0, 1, 2, 3].map(k => B.chart.filter(n => n.rel >= 0 && n.line === k).map(n => n.rel));\n  for (const n of B.chart) {\n    if (n.rel < 0) continue;\n    const k = n.line, fl = B.floors[k], tag = song.id + " " + B.diff + " beat " + n.rel.toFixed(2) + " line " + k + ": ";\n    // R1: on screen and solid for 0.6 s or a beat before the hit, at the line\'s real place.\n    for (let dt = 0; dt <= Math.max(0.6, spb) + 0.0001; dt += 0.04) {\n      const rel = n.rel - dt / spb, s = state(k, rel);\n      if (!s || s.a < 0.25) { out.push(tag + "R1 line not there " + dt.toFixed(2) + "s before"); break; }\n      const d = (n.mode === "line" ? R.floorAt(fl, n.rel) - R.floorAt(fl, rel) : n.rel - rel) * spb * px;\n      const lx = n.mode === "line" ? n.lx : laneX(n.lane), ly = -n.side * d, th = s.rot * Math.PI / 180;\n      const x = s.x + lx * Math.cos(th) - ly * Math.sin(th), y = s.y + lx * Math.sin(th) + ly * Math.cos(th);\n      if (x < 10 || x > 1270 || y < 160 || y > 712) { out.push(tag + "R1 off screen " + dt.toFixed(2) + "s before at " + Math.round(x) + "," + Math.round(y)); break; }\n    }\n    // R2 and R3, over the beat before the hit, in 32nds.\n    let prev = state(k, n.rel - 1);\n    for (let j = 1; j <= 32; j++) {\n      const rel = n.rel - 1 + j / 32 - (j === 32 ? 1e-3 : 0), s = state(k, rel);\n      if (prev && s) {\n        if (Math.abs(s.rot - prev.rot) > 180 / 32 + 0.6) { out.push(tag + "R2 turns " + Math.round(Math.abs(s.rot - prev.rot) * 32) + " deg/beat at " + rel.toFixed(2)); break; }\n        const jump = Math.hypot(s.x - prev.x, s.y - prev.y);\n        if (j > 16 && jump > 60 && !byLine[k].some(x => x >= rel - 1 / 32 - 1e-3 && x <= rel + 1e-3)) { out.push(tag + "R3 jumps " + Math.round(jump) + "px at " + rel.toFixed(2)); break; }\n      }\n      prev = s;\n    }\n    // R4: its line is up for a bar before it.\n    for (let b = n.rel - song.bar; b <= n.rel; b += 0.125) { const s = state(k, b); if (!s || s.a < 0.25) { out.push(tag + "R4 line not up at " + b.toFixed(2)); break; } }\n  }\n  return out;\n}';
test('Relic Song boots, has playable charts and uses the shared leaderboard contract', async t => {
  const html = fs.readFileSync(path.join(root,'games/content/relic-song.html'),'utf8');
  assert.doesNotThrow(() => new Function(html.match(/<script>([\s\S]*?)<\/script>/)[1]));
  const rules = JSON.parse(fs.readFileSync(path.join(root,'games/score-rules.json'),'utf8'));
  const { scoreValue } = await import('../src/hub/scores.js');
  const sql = fs.readFileSync(path.join(root, '../sql/relic-song.sql'), 'utf8');
  const sqlCap = Number(sql.match(/values\s*\('relic-song',\s*'[^']+',\s*'high',\s*(\d+)\)/i)?.[1]);
  assert.ok(Number.isSafeInteger(sqlCap) && sqlCap > 50000000);
  assert.equal(rules['relic-song'].max_value, sqlCap);
  const completed = total => ({slug:'relic-song',total,real:true,finished:true});
  assert.equal(scoreValue('relic-song',completed(70_000_000)),70_000_000);
  assert.equal(scoreValue('relic-song',completed(sqlCap)),sqlCap);
  assert.equal(scoreValue('relic-song',completed(sqlCap+1)),0);
  assert.equal(scoreValue('relic-song',{slug:'relic-song',total:900000,real:true,finished:true}),900000);
  assert.equal(scoreValue('relic-song',{slug:'relic-song',total:900000,real:false,finished:true}),0);
  const executablePath = [process.env.CHROME_PATH,'/usr/bin/google-chrome','/usr/bin/chromium'].filter(Boolean).find(p=>fs.existsSync(p));
  assert.ok(executablePath,'Set CHROME_PATH to run browser verification');
  const site = await serve(root);
  let browser, page;
  t.after(async()=>{try{if(page) await capture(page,'relic-song'); await browser?.close();}finally{await site.close();}});
  browser=await puppeteer.launch({executablePath,headless:true});
  page=await browser.newPage(); watch(page);
  const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1100,height:800});
  await page.setRequestInterception(true);
  page.on('request',r=>r.url().startsWith(site.origin)||!/^https?:/.test(r.url())?r.continue():r.abort());
  await page.goto(site.origin+'/games/content/relic-song.html');
  await page.waitForFunction(()=>typeof window.__boredSnapshot==='function' && typeof window.__relicSong?.songs==='function');
  const state=await page.evaluate(()=>({snapshot:window.__boredSnapshot(), songs:window.__relicSong.songs(), menu:!!document.querySelector('#map')}));
  assert.equal(state.snapshot.slug,'relic-song');
  assert.equal(state.snapshot.total,0);
  assert.equal(state.snapshot.finished,false);
  assert.ok(state.menu);
  assert.ok(state.songs.length>=1);
  assert.ok(state.songs.every(s=>s.notes>0&&s.seconds>0));
  // Every chart: a level measured from the chart, inside its band, rising EZ < HD < IN < AT,
  // six lanes on IN/AT, never more than four notes at one moment.
  const charts=await page.evaluate(()=>window.__relicSong.charts());
  const band={ez:[1,6],hd:[1,11],in:[8,15],at:[11,16]};
  for(const c of charts){
    assert.ok(c.level>=band[c.diff][0]&&c.level<=band[c.diff][1],c.id+' '+c.diff+' Lv.'+c.level);
    assert.equal(c.lanes,c.diff==='in'||c.diff==='at'?6:4);
    assert.ok(c.chord<=Math.min(4,{ez:2,hd:2,in:3,at:4}[c.diff]),c.id+' '+c.diff+' chord '+c.chord);
  }
  for(const id of new Set(charts.map(c=>c.id))){const lv=charts.filter(c=>c.id===id).map(c=>c.level);assert.ok(lv.every((v,i)=>!i||v>lv[i-1]),id+' '+lv);}
  // The playtested levels show as played, in half steps, up to 16; boss damage is 50% on EZ, 70% on HD.
  const lv=await page.evaluate(()=>{const R=window.__relicSong;return {bad:Object.entries(R.LEVEL_ANCHORS).filter(([k,v])=>{const [id,d]=k.split(':');return R.built(R.SONGS.find(s=>s.id===id),d).level!==v;}),half:R.SONGS.every(s=>s.diffs.every(d=>{const l=R.built(s,d).level;return l*2===Math.round(l*2)&&l<=16;})),hurt:R.HURT};});
  assert.deepEqual(lv,{bad:[],half:true,hurt:{ez:0.5,hd:0.7,in:1,at:1}});
  assert.equal(charts.find(c=>c.id==='its-started-go'&&c.diff==='hd').level,1);
  // The moving line's readability rules, chart by chart (see readable() below).
  const unreadable=await page.evaluate(src=>{eval(src);const R=window.__relicSong;return [...R.SONGS.filter(s=>s.line),R.ADVANCED()].flatMap(s=>s.diffs.flatMap(d=>readable(R,R.built(s,d))));},READABLE);
  assert.deepEqual(unreadable.slice(0,5),[]);
  // The line on the beat: every move starts and lands on a whole beat (a teleport jumps on one), a big one on an accent
  // when one is the beat before, and one big spin (half a turn or more) a chart at most.
  const sync=await page.evaluate(()=>{const R=window.__relicSong,out=[],on=x=>Math.abs(x-Math.round(x))<1e-6;
    for(const s of R.SONGS.filter(s=>s.line))for(const d of s.diffs){const B=R.built(s,d),acc=R.accentsOf(B);let spins=0;
      for(const g of B.lines.flat()){if(!R.BEAT_MOVES.has(g.kind)||g.at<0)continue;const land=R.landOf(g),tag=s.id+' '+d+' '+g.kind+' at '+g.at;
        if(!on(land)||(g.kind!=='teleport'&&!on(g.at)))out.push(tag+' off the beat');
        else if(R.BIG_MOVES.has(g.kind)&&!acc.has(land)&&acc.has(land-1)&&g.at>=1)out.push(tag+' off an accent');
        if(g.kind==='spin'&&Math.abs(g.perBeat*g.len)>=179.9)spins++;}
      if(spins>1)out.push(s.id+' '+d+' '+spins+' big spins');}
    return out;});
  assert.deepEqual(sync.slice(0,5),[]);
  // A steep line has two zones above EZ, the hands' halves; a flat one its columns.
  assert.deepEqual(await page.evaluate(()=>{const R=window.__relicSong;return [R.zoneAt(640,250,80,4).k,R.zoneAt(640,600,80,4).k,R.zoneAt(640,600,80,2).k,R.zoneAt(200,500,10,4).k];}),[0,2,1,0]);
  // EZ: the line charts as much of the melody as the highway (any key hits a line note there).
  const ezBal=await page.evaluate(()=>{const R=window.__relicSong;return R.SONGS.filter(s=>s.line&&s.diffs.includes('ez')).map(s=>{const B=R.built(s,'ez'),nps=m=>{const ns=B.chart.filter(n=>n.mode===m);return ns.length/Math.max(1,(ns[ns.length-1].b-ns[0].b)*B.spb);};
    return {id:s.id,r:+(nps('line')/nps('highway')).toFixed(2)};}).filter(x=>x.r<0.95);});
  assert.deepEqual(ezBal,[]);
  // EZ stays tame: one line, no flips, spins, speed changes or shakes.
  const ez=await page.evaluate(()=>{const R=window.__relicSong;return R.SONGS.filter(s=>s.line).map(s=>{const B=R.built(s,'ez');return {id:s.id,lines:B.lines.slice(1).filter(l=>l.length).length,turns:B.lines[0].filter(g=>g.kind==='flip'||g.kind==='spin').length,speeds:B.floors.flat().length-4,shakes:B.fx.filter(f=>f.kind==='shake').length};});});
  for(const c of ez) assert.deepEqual([c.lines,c.turns,c.speeds,c.shakes],[0,0,0,0],c.id);
  // Onix Rising is the first boss: on EZ and HD its line only stomps (one line, no flips or spins, one
  // speed, every note from above). The stomp flip is IN and AT's.
  const onix=await page.evaluate(()=>{const R=window.__relicSong,s=R.SONGS.find(x=>x.id==='onix-rising');return s.diffs.map(d=>{const B=R.built(s,d);
    return {d,lines:B.lines.slice(1).filter(l=>l.length).length,turns:B.lines[0].filter(g=>g.kind==='flip'||g.kind==='spin').length,speeds:B.floors.flat().length-4,
      below:B.chart.filter(n=>n.mode==='line'&&n.side*Math.cos(R.lineAt(B.lines[n.line],n.rel,n.line).rot*Math.PI/180)<0).length};});});
  for(const c of onix.filter(c=>c.d==='ez'||c.d==='hd')) assert.deepEqual([c.lines,c.turns,c.speeds,c.below],[0,0,0,0],'onix '+c.d);
  assert.ok(onix.find(c=>c.d==='in').turns>0,'onix IN keeps its stomp flip');
  // Meloetta's Lesson: six practices, every note on a sound, and the line one never turns.
  const lesson=await page.evaluate(()=>{const R=window.__relicSong;return R.LESSON_STEPS.filter(s=>s.part).map(s=>{const B=R.lessonPart(s);
    return {n:s.n,notes:B.chart.length,seconds:B.seconds,silent:B.chart.filter(n=>!B.ev.some(e=>Math.abs(e.b-n.b)<0.02)).length,kinds:[...new Set(B.chart.map(n=>n.kind))].sort().join(),
      turns:B.lines?B.lines[0].filter(g=>g.kind==='flip'||g.kind==='spin').length:0,line:B.chart.some(n=>n.mode==='line')};});});
  assert.deepEqual(lesson.map(l=>l.n),[1,2,3,4,5,6]);
  for(const l of lesson){assert.equal(l.silent,0,'lesson '+l.n);assert.equal(l.turns,0,'lesson '+l.n);}
  assert.ok(lesson.find(l=>l.n===2).kinds.includes('hold')&&lesson.find(l=>l.n===5).kinds.includes('drag')&&lesson.find(l=>l.n===4).line);
  const lessonSecs=lesson.reduce((t,l)=>t+l.seconds,0);
  assert.ok(lessonSecs>=55&&lessonSecs<=95,'lesson music '+lessonSecs+'s');
  // A fresh save: the sound question, then the lesson; Pewter Steps waits for it; Esc skips it and opens it.
  const pewter=()=>page.evaluate(()=>document.querySelector('.gym .row').classList.contains('off'));
  assert.equal(await page.evaluate(()=>!document.querySelector('#first').hidden),true);
  assert.equal(await pewter(),true);
  await page.click('#f-sound');
  assert.equal(await page.evaluate(()=>!document.querySelector('#lesson').hidden),true);
  await page.keyboard.press('Escape');
  assert.deepEqual(await page.evaluate(()=>[document.querySelector('#lesson').hidden,window.__relicSong.opts.lesson]),[true,1]);
  assert.equal(await pewter(),false);
  // The first moving line: identical scored charts with or without the one-time cue.
  const first=await page.evaluate(()=>{const R=window.__relicSong;R.start('onix-rising','hd');const card=!document.querySelector('#bosscard').hidden;
    document.querySelector('#bc-go').click();const P=R.play,firstChart=P.notes.map(n=>[n.b,n.lane,n.kind,n.len]),judged=P.judged,cue=P.cue&&P.cue.to;
    R.opts.tips.flip=1;document.querySelector('#b-quit').click();R.start('onix-rising','hd');const again=[!document.querySelector('#bosscard').hidden,R.play.cue,JSON.stringify(R.play.notes.map(n=>[n.b,n.lane,n.kind,n.len]))===JSON.stringify(firstChart),R.play.judged===judged];
    document.querySelector('#b-quit').click();return {card,cue,again};});
  assert.deepEqual(first,{card:true,cue:8,again:[false,null,true,true]});
  // Tips: queued once each, before the thing they're about.
  const tips=await page.evaluate(()=>{const R=window.__relicSong,s=R.SONGS.find(x=>x.id==='starmie-undertow'),B=R.built(s,'in');const notes=B.chart.map(n=>({...n,t:n.b*B.spb}));
    const t=R.tipsFor(s,B,notes,3);for(const x of t)R.opts.tips[x.id]=1;return {ids:t.map(x=>x.id).sort(),again:R.tipsFor(s,B,notes,3).length};});
  assert.deepEqual(tips,{ids:['below','hold','lines','six','speed','steep'],again:0});
  // The map: a Play button on every row; picking a chip lights that row alone; a double-click on a chip plays.
  const rows=await page.evaluate(()=>{const R=window.__relicSong;R.opts.test=1;R.region('kanto');const rs=[...document.querySelectorAll('.gym .row')],open=rs.filter(r=>!r.classList.contains('off'));
    const play=open.every(r=>[...r.querySelectorAll('button.go')].some(b=>b.textContent==='Play'));
    open[1].querySelector('.pick button:not(.lock):not(.auto)').click();
    document.querySelectorAll('.gym .row')[0].querySelector('.pick button:not(.lock):not(.auto)').click();
    const out={play,sel:document.querySelectorAll('.gym .row.sel').length,on:[...document.querySelectorAll('.gym .row')].filter(r=>r.querySelector('.pick button.on')).length};
    R.opts.test=0;R.region('kanto');return out;});
  assert.deepEqual(rows,{play:true,sel:1,on:1});
  await page.evaluate(()=>{document.querySelector('.gym .row .pick button:not(.lock):not(.auto)').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}));});
  assert.equal(await page.evaluate(()=>{const p=window.__relicSong.play,ok=!document.querySelector('#play').hidden&&p&&!p.done;document.querySelector('#b-quit').click();return ok;}),true);
  // Practice: a section, a speed, a loop; no score, no save, no fainting, no feedback row.
  const practice=await page.evaluate(()=>{const R=window.__relicSong,s=R.SONGS.find(x=>x.id==='onix-rising'),secs=R.sectionsOf(s,'hd');
    const best=JSON.stringify(R.save.best);
    document.querySelectorAll('.gym .row')[0].querySelectorAll('button.go')[1].click();
    const card=!document.querySelector('#practice').hidden;
    document.querySelectorAll('#pr-from button')[1].click();document.querySelector('#pr-speed button[data-v="0.5"]').click();document.querySelector('#pr-loop button[data-v="1"]').click();
    document.querySelector('#pr-go').click();const P=R.play,from=P.practice&&P.practice.from;
    const out={card,names:secs.map(x=>x.name).join(' ').slice(0,3),rising:secs.every((x,i)=>!i||x.from>secs[i-1].from),from:from>0,rate:P.rate,loop:P.practice.loop,early:P.notes.filter(n=>n.b<from-1e-6).length};
    R.finish(false);
    return {...out,tag:document.querySelector('#r-auto').textContent,shown:!document.querySelector('#r-auto').hidden,fb:document.querySelector('#r-fb').hidden,same:JSON.stringify(R.save.best)===best};});
  assert.deepEqual(practice,{card:true,names:'I H',rising:true,from:true,rate:0.5,loop:true,early:0,tag:'Practice',shown:true,fb:true,same:true});
  // Fainted: "Practice this part" opens Practice at the section it happened in.
  const faint=await page.evaluate(()=>{const R=window.__relicSong,s=R.SONGS.find(x=>x.id==='onix-rising');R.start('onix-rising','hd');const P=R.play;P.battle.youHp=0;P.faintBeat=40;R.finish(false);
    const shown=!document.querySelector('#r-prac').hidden;document.querySelector('#r-prac').click();const secs=R.sectionsOf(s,'hd'),on=document.querySelector('#pr-from button.on');
    const want=secs.reduce((k,x,i)=>x.from<=40?i:k,0);const out={shown,card:!document.querySelector('#practice').hidden,at:on&&+on.dataset.v===want};document.querySelector('#pr-cancel').click();return out;});
  assert.deepEqual(faint,{shown:true,card:true,at:true});
  // Meloetta's Advanced Lessons: a steep stretch and a two-line stretch, each line a hand's.
  const adv=await page.evaluate(()=>{const R=window.__relicSong,B=R.built(R.ADVANCED(),'hd');return {steep:B.chart.some(n=>n.mode==='line'&&R.steepAt(R.lineAt(B.lines[n.line],n.rel,n.line).rot)),own:B.chart.some(n=>n.lc&&n.line===1)&&B.chart.some(n=>n.lc&&n.line===0)};});
  assert.deepEqual(adv,{steep:true,own:true});
  // Boss sprites: one height for every single boss (Metagross no smaller than the rest).
  // Level order (shown, whole levels): a gym's highway songs under its boss, a champion at or over its region's gym
  // bosses, the final and The Dealer at 16. Prints what was thinned to fit.
  const order=await page.evaluate(()=>{const R=window.__relicSong,L=(s,d)=>R.shown(R.built(s,d).level),bad=[],rows=[];
    for(const r of R.REGIONS){const champ=R.SONGS.find(s=>s.champion&&(s.region||'kanto')===r.id);
      for(const g of r.gyms){const list=R.SONGS.filter(s=>s.gym===g),boss=list.find(s=>s.boss);
        for(const s of list.filter(x=>x!==boss))for(const d of s.diffs.filter(d=>boss.diffs.includes(d)))if(L(s,d)>=L(boss,d))bad.push(s.id+' '+d+' '+L(s,d)+' >= '+boss.id+' '+L(boss,d));
        if(champ)for(const d of boss.diffs.filter(d=>champ.diffs.includes(d)))if(L(champ,d)<L(boss,d))bad.push(champ.id+' '+d+' < '+boss.id);}}
    for(const id of ['relic-song','the-dealer'])if(L(R.SONGS.find(s=>s.id===id),'at')!==16)bad.push(id+' at not 16');
    for(const s of R.SONGS)for(const d of s.diffs){const B=R.built(s,d),t=B.stats.thinned;if(t)rows.push([s.id,d,R.shown(t.from),R.shown(B.level),'thinned x'+t.thin+': '+t.notes+' -> '+B.chart.length+' notes']);}
    return {bad,rows,whole:R.SONGS.every(s=>s.diffs.every(d=>Number.isInteger(R.shown(R.built(s,d).level))))};});
  console.log('song | diff | old shown | new shown | what changed\n'+order.rows.map(r=>r.join(' | ')).join('\n'));
  assert.deepEqual(order.bad,[]);
  assert.equal(order.whole,true);
  assert.match(await page.evaluate(()=>{const R=window.__relicSong;R.opts.test=1;R.region('kanto');return [...document.querySelectorAll('.gym .pick button')].map(b=>b.textContent).join(' ');}),/^[^.]*$/);
  // Prompt 4: signature gimmicks, Sssssssnakes / Magma Storm unlocks, the final's lock.
  const sig=await page.evaluate(()=>{const R=window.__relicSong,arts=id=>[...new Set(R.built(R.SONGS.find(s=>s.id===id),'hd').arts.map(a=>a.art))].sort().join(',');
    return {blue:arts('champion-blue'),lance:arts('champion-lance'),steven:arts('champion-steven'),cynthia:arts('champion-cynthia'),dealer:arts('the-dealer'),snakes:arts('sssssssnakes'),magma:arts('magma-storm'),
      magmaDiffs:R.SONGS.find(s=>s.id==='magma-storm').diffs.join(','),hydrapple:R.SONGS.find(s=>s.id==='sssssssnakes').foe.name};});
  assert.deepEqual(sig,{blue:'dive,gust',lance:'beam',steven:'magnet,meteor',cynthia:'slash',dealer:'cyl',snakes:'apples,caption,sand',magma:'vortex',magmaDiffs:'ez,hd,in,at',hydrapple:'Mega Hydrapple'});
  const locks=await page.evaluate(()=>{const R=window.__relicSong,find=id=>R.SONGS.find(s=>s.id===id),snakes=find('sssssssnakes'),magma=find('magma-storm'),fin=find('relic-song');R.opts.test=0;
    const out={};localStorage.clear();R.loadSave();R.save.badges[4]=1;R.save.champion=1;out.snakesNew=R.hiddenOpen(snakes);out.magma=R.hiddenOpen(magma);out.final=R.open(fin);
    localStorage.setItem('bored.poke-idle.story',JSON.stringify({story:{ch:{'y3-hof':1}}}));out.snakesHof=R.hiddenOpen(snakes);
    localStorage.setItem('bored.wallet',JSON.stringify({entries:{'ms:story:end:secret':{at:1}}}));out.magmaSecret=R.hiddenOpen(magma);
    localStorage.clear();localStorage.setItem('bored.relic-song.save.v2',JSON.stringify({best:{},badges:{4:1},champs:{},ranks:2}));R.loadSave();out.snakesKept=R.hiddenOpen(snakes);
    R.save.best['relic-song:hd']={score:900000,rank:'A'};out.finalKept=R.open(fin);out.total=R.REGIONS_TOTAL;localStorage.clear();R.loadSave();return out;});
  assert.deepEqual(locks,{snakesNew:false,magma:false,final:false,snakesHof:true,magmaSecret:true,snakesKept:true,finalKept:true,total:9});
  const finale = await page.evaluate(() => {
    const R = window.__relicSong, counts = { Perfect: 1 };
    const max = R.SONGS.reduce((sum, song) => sum + song.diffs.length *
      (R.scoreOf(counts, 1, 1, !!song.boss) + (song.shiny ? 10_000 : 0)), 0);
    const playFinal = () => [...document.querySelectorAll('#finale .row')].find(row =>
      row.querySelector('.t').textContent === 'Final: Relic Song');
    const say = () => document.querySelector('#say-text').textContent;
    R.save.champion = 1;
    for (const region of R.REGIONS) if (!['kanto', 'paldea'].includes(region.id)) R.save.champs[region.id] = 1;
    R.region('paldea');
    const locked = !playFinal();
    R.save.champs.paldea = 1;
    R.region('paldea');
    const row = playFinal(), playable = !row?.querySelector('.go').disabled && !!row;
    row?.querySelector('.go').click();
    const launched = R.play?.song.id === 'relic-song';
    document.querySelector('#b-quit').click();
    R.region('kanto');
    const before = say();
    R.save.badges[4] = 1;
    R.region('kanto');
    const after = say();
    const result = { max, locked, playable, launched, before, after };
    localStorage.clear(); R.loadSave();
    return result;
  });
  assert.deepEqual(finale, {
    max: sqlCap, locked: true, playable: true, launched: true,
    before: "That's all nine verses. Ready to sing the whole song?",
    after: 'All nine verses, sung together. Thank you for helping me find my song.'
  });
  const tall=await page.evaluate(async()=>{const R=window.__relicSong,ids=['onix-rising','champion-steven','champion-blue'];const out=[];
    for(const id of ids){R.start(id,'hd');const img=document.querySelector('#boss-img');for(let i=0;i<50&&!img.style.height;i++)await new Promise(r=>setTimeout(r,40));out.push(parseFloat(img.style.height));document.querySelector('#b-quit').click();}
    return out;});
  assert.ok(tall.every(h=>h>=120&&h<=170),'boss heights '+tall);
  // Battle and story text stay in the band above every note (y < 160 on the 720 stage).
  assert.ok(await page.evaluate(()=>{const b=document.querySelector('#btext'),st=getComputedStyle(b);return parseFloat(st.top)+parseFloat(st.maxHeight)<=160;}));
  assert.deepEqual(errors,[]);
});

test('Relic Song pays its PAY table once, and tops up old payouts once', async () => {
  const { payRelicSong, topUpRelicSong, RELIC } = await import('../src/hub/relic-song.js');
  const { walletBalance, grantOnce, mergeWallet } = await import('../src/hub/rewards.js');
  const table = { clear: { ez: 50, hd: 100, in: 200, at: 400 }, rank: { b: 25, a: 50, s: 100 }, mult: { ez: 0.5, hd: 1, in: 2, at: 4 }, badge: 250, finale: 500 };
  const bosses = { 'onix-rising': 0 }, final = 'relic-song', coins = w => walletBalance(w).coins || 0;
  let r = payRelicSong(mergeWallet({}), { song: 'relic-song', diff: 'at', rank: 's', table, finale: true, bosses, final });
  assert.equal(r.paid.total, 1600);
  assert.ok(RELIC.maxPay >= 1600);
  assert.equal(payRelicSong(r.wallet, { song: 'relic-song', diff: 'at', rank: 's', table, finale: true, bosses, final }).paid.total, 0);
  let old = mergeWallet({});
  for (const [id, c] of [['rs:clear:onix-rising:hd', 12], ['rs:rank:onix-rising:hd:b', 3]]) old = grantOnce(old, id, { coins: c }).wallet;
  const t = topUpRelicSong(old, { table, bosses, final });
  assert.equal(t.paid, (100 - 12) + (25 - 3) + 250);
  assert.equal(coins(t.wallet), 100 + 25 + 250);
  assert.equal(topUpRelicSong(t.wallet, { table, bosses, final }).paid, 0);
});

test('Meloetta\'s Advanced Lessons pay their own bonus once', async () => {
  const { payRelicLesson } = await import('../src/hub/relic-song.js');
  const { walletBalance, mergeWallet } = await import('../src/hub/rewards.js');
  const table = { lesson: 50, lesson2: 50, unit: 'chips' };
  const first = payRelicLesson(mergeWallet({}), { table });
  const adv = payRelicLesson(first.wallet, { table, advanced: true });
  assert.equal(adv.paid, 50);
  assert.equal(walletBalance(adv.wallet).chips, 100);
  assert.equal(payRelicLesson(adv.wallet, { table, advanced: true }).paid, 0);
  const forged = payRelicLesson(mergeWallet({}), { table: { lesson2: 1600 }, advanced: true });
  assert.equal(forged.paid, 50);
  assert.equal(walletBalance(forged.wallet).chips, 50);
  assert.equal(payRelicLesson(forged.wallet, { table: { lesson2: 1600, unit: 'chips' }, advanced: true }).paid, 0);
});

test('Meloetta\'s Lesson pays its bonus once', async () => {
  const { payRelicLesson } = await import('../src/hub/relic-song.js');
  const { walletBalance, mergeWallet } = await import('../src/hub/rewards.js');
  const first = payRelicLesson(mergeWallet({}), { table: { lesson: 50 } });
  assert.equal(first.paid, 50);
  assert.equal(walletBalance(first.wallet).coins, 50);
  assert.equal(payRelicLesson(first.wallet, { table: { lesson: 50 } }).paid, 0);
});
