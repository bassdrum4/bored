const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const source = stripTypeScriptTypes(readFileSync('supabase/functions/krillion/index.ts', 'utf8'));
const date = '2026-11-25';
const prompts = Array.from({ length: 7 }, (_, i) => ({ id: `p${i + 1}`, text: `Name something ${i + 1}` }));
const reveal = {
  date,
  prompts: prompts.map(prompt => ({
    id: prompt.id,
    text: prompt.text,
    answers: [
      { answer: 'Nanda Devi', tier: 'krillion', score: 100 },
      { answer: 'Mercury', tier: 'schooler', score: 30, aliases: ['mercury planet'] }
    ]
  }))
};
const corpus = { date, dayNumber: 133, resetsAt: Date.parse(date + 'T05:00:00.000Z'), prompts };

function harness({ failInsert = 0, revealStatus = 200, todayStatus = 200 } = {}) {
  let handler, now = Date.parse(date + 'T12:00:00Z'), inserts = 0, upstream = 0;
  const rows = new Map();
  class Clock extends Date {
    static now() { return now; }
  }
  const json = (data, status = 200) => Response.json(data, { status });
  const fetch = async (input, init = {}) => {
    const url = new URL(input), path = url.pathname, method = init.method || 'GET', q = url.searchParams;
    if (url.hostname === 'krillion.io') {
      upstream++;
      if (path === '/api/today') return todayStatus === 200 ? json(corpus) : json({}, todayStatus);
      if (path === '/api/reveal') {
        assert.equal(q.get('date'), date);
        return revealStatus === 200 ? json(reveal) : json({ error: 'That answer sheet is not publicly available.' }, revealStatus);
      }
    }
    if (path.endsWith('/krillion_runs')) {
      const id = q.get('id')?.slice(3);
      if (method === 'GET') return json(rows.has(id) ? [rows.get(id)] : []);
      const body = JSON.parse(init.body);
      if (method === 'POST') {
        inserts++;
        if (rows.has(body.id)) return json([]);
        rows.set(body.id, body);
        if (failInsert-- > 0) return json({}, 522); // committed, but the response was lost
        return json([body], 201);
      }
      if (method === 'PATCH') {
        const row = rows.get(id);
        if (!row || q.has('round') && row.round !== Number(q.get('round').slice(3))) return json([]);
        Object.assign(row, body);
        return json([row]);
      }
    }
    throw new Error('Unexpected URL ' + url);
  };
  vm.runInNewContext(source, {
    Deno: { env: { get: () => 'https://db.test' }, serve: fn => { handler = fn; } },
    fetch, Date: Clock, Intl, URL, Response, Headers, AbortSignal, crypto: { randomUUID }, console,
    setTimeout: fn => fn()
  });
  return {
    rows,
    advance: ms => { now += ms; },
    stats: () => ({ inserts, upstream }),
    call: async (path, body) => {
      const req = new Request('https://db.test/functions/v1/krillion/' + path, body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
      const res = await handler(req);
      const text = await res.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* the reveal is JSON too */ }
      return { status: res.status, body: parsed, text, headers: res.headers };
    }
  };
}

test('today reads the reference site once and never exposes answers', async () => {
  const h = harness();
  const first = await h.call('today');
  assert.equal(first.status, 200);
  assert.equal(first.body.date, date);
  assert.equal(first.body.dayNumber, 133);
  assert.equal(first.body.prompts.length, 7);
  assert.ok(!('answers' in first.body.prompts[0]));
  assert.equal(h.stats().upstream, 1);
  const again = await h.call('today');
  assert.equal(again.status, 200);
  assert.equal(h.stats().upstream, 1);
});

test('the reveal is streamed through with CORS, because the reference has none', async () => {
  const h = harness();
  const res = await h.call('reveal?date=' + date);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
  assert.equal(JSON.parse(res.text).prompts[6].answers[0].answer, 'Nanda Devi');
});

test('a reveal the reference will not publish keeps its own error', async () => {
  const h = harness({ revealStatus: 403 });
  const res = await h.call('reveal?date=' + date);
  assert.equal(res.status, 403);
  assert.match(res.body.error, /not publicly available/);
});

test('a daily start stores the prompts it was served and is idempotent', async () => {
  const h = harness({ failInsert: 1 }), runId = randomUUID();
  const first = await h.call('start', { runId });
  assert.equal(first.status, 200);
  assert.equal(first.body.runId, runId);
  assert.equal(first.body.prompts.length, 7);
  assert.equal(first.body.dayNumber, 133);
  const again = await h.call('start', { runId });
  assert.equal(again.body.runId, runId);
  assert.equal(h.rows.size, 1);
  assert.equal(h.stats().inserts, 2);
  assert.equal(h.rows.get(runId).prompts[3].text, 'Name something 4');
});

test('practice replays the day with the prompts in a different order', async () => {
  const h = harness();
  const res = await h.call('start', { practice: true });
  assert.equal(res.status, 200);
  assert.equal(res.body.mode, 'practice');
  assert.deepEqual(res.body.prompts.map(prompt => prompt.id).sort(), prompts.map(prompt => prompt.id).sort());
});

test('a browser-matched answer is scored from the tier and a retry never scores twice', async () => {
  const h = harness(), runId = randomUUID();
  await h.call('start', { runId });
  h.advance(4000);
  const payload = { runId, round: 0, answer: 'mercury', result: { answer: 'Mercury', tier: 'schooler' } };
  const first = await h.call('answer', payload), second = await h.call('answer', payload);
  assert.equal(first.body.result.score, 30);
  assert.equal(first.body.result.answer, 'Mercury');
  assert.equal(second.body.alreadyScored, true);
  assert.equal(second.body.state.score, 30);
  assert.equal(h.rows.get(runId).results.length, 1);
});

test('an unknown tier or a late answer scores nothing', async () => {
  const h = harness(), runId = randomUUID();
  await h.call('start', { runId });
  h.advance(4000);
  const unknown = await h.call('answer', { runId, round: 0, answer: 'x', result: { answer: 'x', tier: 'boss' } });
  assert.equal(unknown.body.result.score, 0);
  h.advance(2000);
  await h.call('next', { runId });
  h.advance(40_000);
  const late = await h.call('answer', { runId, round: 1, answer: 'nanda devi', result: { answer: 'Nanda Devi', tier: 'krillion' } });
  assert.equal(late.body.result.score, 0);
  assert.equal(late.body.result.tier, null);
});

test('the finished dive asks the sounding for its own run', async () => {
  const { createRevealRun } = await import('../src/games/content/krillion/reveal-run.mjs');
  const bookPrompts = Array.from({ length: 7 }, (_, i) => ({
    id: `p${i + 1}`,
    text: `Name something ${i + 1}`,
    answers: [
      { answer: 'Nanda Devi', tier: 'krillion' },
      { answer: 'Mercury', tier: 'schooler' }
    ]
  }));
  const publicPrompts = bookPrompts.map(({ id, text }) => ({ id, text }));
  const state = extra => ({
    date,
    runId: 'run-1',
    mode: 'daily',
    completed: false,
    round: 0,
    roundStart: Date.parse(date + 'T12:00:00Z'),
    results: [],
    prompts: publicPrompts,
    ...extra
  });
  const calls = [];
  const api = createRevealRun({
    call: async (path, data) => {
      calls.push(path);
      if (path === 'today') return { date };
      if (path.startsWith('reveal?date=')) return { date, prompts: bookPrompts };
      if (path === 'start') return state();
      if (path === 'answer') {
        assert.equal(data.result.tier, 'krillion');
        return {
          result: { round: 0, answer: 'Nanda Devi', tier: 'krillion', score: 100 },
          state: state({ completed: true, round: 7, results: [{ round: 0, answer: 'Nanda Devi', tier: 'krillion', score: 100 }] })
        };
      }
      if (path === 'population?run=run-1') return { population: 12, betterThan: 50, dist: Array(71).fill(0) };
      throw new Error('Unexpected request ' + path);
    }
  });
  await api('start', { runId: 'run-1' });
  await api('answer', { runId: 'run-1', round: 0, answer: 'Nanda Devi' });
  const review = await api('review?run=run-1');
  assert.equal(review.population, 12);
  assert.equal(review.betterThan, 50);
  assert.equal(review.prompts.length, 7);
  assert.equal(calls.filter(path => path === 'population?run=run-1').length, 1);
});

test('the hint is spent once and the sounding follows the finished dive', async () => {
  const h = harness(), runId = randomUUID();
  await h.call('start', { runId });
  h.advance(4000);
  const hint = await h.call('hint', { runId, round: 0 });
  assert.equal(hint.status, 200);
  assert.equal(hint.body.used, true);
  assert.equal(hint.body.state.hintUsed, true);
  const again = await h.call('hint', { runId, round: 0 });
  assert.equal(again.status, 409);
  for (let round = 0; round < 7; round++) {
    if (round) { await h.call('next', { runId }); h.advance(4000); }
    await h.call('answer', { runId, round, answer: 'mercury', result: { answer: 'Mercury', tier: 'schooler' } });
  }
  assert.equal(h.rows.get(runId).completed, true);
  const sounding = await h.call('population?run=' + runId);
  assert.equal(sounding.status, 200);
  assert.equal(sounding.body.dist.length, 71);
  assert.equal(sounding.body.population, 0);
});


test('missing upstream reveal is explained and a later retry can start', async () => {
  const { createRevealRun } = await import('../src/games/content/krillion/reveal-run.mjs');
  let unavailable = true, starts = 0;
  const api = createRevealRun({ call: async path => {
    if (path === 'today') return { date };
    if (path.startsWith('reveal?date=')) {
      if (unavailable) throw Object.assign(new Error('Not found'), { status: 404 });
      return reveal;
    }
    if (path === 'start') { starts++; return { runId: 'test', prompts }; }
    throw new Error('Unexpected request ' + path);
  } });
  await assert.rejects(api('start'), error => error.status === 404 && /Krillion\.io/.test(error.message));
  assert.equal(starts, 0);
  unavailable = false;
  assert.equal((await api('start')).runId, 'test');
  assert.equal(starts, 1);
});

test('the daily sheet comes from the sheets repo before the community mirror', async () => {
  const { datasetDay } = await import('../src/games/content/krillion/dataset.mjs');
  const urls = [];
  const day = await datasetDay('2026-12-02', async url => {
    urls.push(url);
    return {
      ok: true,
      text: async () => JSON.stringify({
        date: '2026-12-02',
        prompts: Array.from({ length: 7 }, (_, i) => ({
          text: `Name something ${i + 1}`,
          answers: [['Zutano', 'krillion'], ['Bata', 'plankton'], ['Not A Real Tier', 'boss']]
        }))
      })
    };
  });
  assert.equal(urls.length, 1);
  assert.match(urls[0], /bored-krillion-sheets/);
  assert.equal(day.prompts.length, 7);
  assert.deepEqual(day.prompts[0].answers, [
    { answer: 'Zutano', tier: 'krillion' },
    { answer: 'Bata', tier: 'plankton' }
  ]);
});

test('current estimated sheets require one gem per round and never fall back to the old mirror', async () => {
  const { datasetDay } = await import('../src/games/content/krillion/dataset.mjs');
  const date = '2026-12-03';
  const sheet = () => ({date, scoringVersion:2, prompts:Array.from({length:7}, (_,i)=>({
    text:'Prompt '+i, answers:[['Gem','krillion'],['Rare','deepcut']]
  }))});
  const urls = [];
  const request = value => async url => {
    urls.push(url);
    return {ok:true,text:async()=>JSON.stringify(value)};
  };
  assert.equal((await datasetDay(date,request(sheet()))).prompts.length,7);
  const bad = sheet(); bad.prompts[1].answers.push(['Other','krillion']);
  await assert.rejects(datasetDay(date,request(bad)), /Invalid rarity/);
  const legacy = sheet(); delete legacy.scoringVersion;
  await assert.rejects(datasetDay(date,request(legacy)), /Unverified/);
  const empty = sheet(); empty.prompts[0].answers[0][1]='rare';
  await assert.rejects(datasetDay(date,request(empty)), /Invalid rarity/);
  assert.equal(urls.length,4);
  assert.ok(urls.every(url=>url.includes('bored-krillion-sheets')));
});

// A pair written with a comma or semicolon is how players type it. These rows are
// the 2026-12-09 sheet's own (bored-krillion-sheets), verbatim, for the prompt
// "Name two countries that share a land border (like USA, Mexico)".
test('a comma or semicolon pair scores the 2026-12-09 border answer', async () => {
  const { matchAnswer } = await import('../src/games/content/krillion/rules.mjs');
  const border = 'Name two countries that share a land border (like USA, Mexico)';
  const answers = [
    ['Mexico and United States', 'plankton'],
    ['Ethiopia and South Sudan', 'krillion'],
    ['Guinea-Bissau and Senegal', 'rare'],
    ['Guinea and Guinea-Bissau', 'rare'],
    ['Iraq and Jordan', 'rare'],
    ['Iraq and Kuwait', 'rare'],
    ['Iraq and Turkey', 'rare'],
    ['Iran and Iraq', 'schooler'],
    ['South Sudan and Sudan', 'schooler'],
    ['Indonesia and Papua New Guinea', 'plankton']
  ].map(([answer, tier]) => ({ answer, tier }));
  for (const input of ['Iran and Iraq', 'Iran & Iraq', 'Iran, Iraq', 'Iraq, Iran', 'Iran; Iraq']) {
    const match = matchAnswer(input, answers, border);
    assert.equal(match?.answer, 'Iran and Iraq', input);
    assert.equal(match.tier, 'schooler', input);
  }
  assert.equal(matchAnswer('Jordan, Iraq', answers, border)?.answer, 'Iraq and Jordan');
  assert.equal(matchAnswer('Senegal; Guinea-Bissau', answers, border)?.answer, 'Guinea-Bissau and Senegal');
  assert.equal(matchAnswer('USA, Mexico', answers, border)?.answer, 'Mexico and United States');
  assert.equal(matchAnswer('Iran and Iraq and Jordan', answers, border), null);
  assert.equal(matchAnswer('Iran, Ireland', answers, border), null);
  assert.equal(matchAnswer('Tyler the Creator', [{answer:'Tyler, the Creator',tier:'rare'}], 'Name a musician')?.answer, 'Tyler, the Creator');
  // Half a pair is not the pair, and a multi-word name is still one country.
  assert.equal(matchAnswer('Iran', answers, border), null);
  assert.equal(matchAnswer('South Sudan', answers, border), null);
  assert.equal(matchAnswer('Guinea-Bissau', answers, border), null);
  assert.equal(matchAnswer('Guinea, Guinea-Bissau', answers, border).answer, 'Guinea and Guinea-Bissau');
});

test('an inflated current official reveal fallback cannot start a run', async () => {
  const { createRevealRun } = await import('../src/games/content/krillion/reveal-run.mjs');
  const date = '2026-12-03';
  const prompts = Array.from({length:7}, (_,i)=>({id:'p'+i,text:'Prompt '+i,answers:Array.from({length:4}, (_,j)=>({answer:'Gem '+j,tier:'krillion'}))}));
  let starts = 0;
  const api = createRevealRun({call:async path=>{
    if(path==='today')return {date,prompts};
    if(path.startsWith('reveal?'))return {date,prompts};
    if(path==='start')starts++;
  },sheet:async()=>{throw new Error('Missing current sheet')}});
  await assert.rejects(api('start'), /invalid rarity tiers/);
  assert.equal(starts,0);
});

test('every round must align before the sheet can score, even if six are unchanged', async () => {
  const { alignDay } = await import('../src/games/content/krillion/dataset.mjs');
  const date = '2026-12-31';
  const prompts = Array.from({length:7}, (_,i) => ({id:'round-'+i, text:'Name something '+i+'!'}));
  const today = {date,prompts};
  const sheet = () => ({date,prompts:prompts.map((p,i) => ({
    text: ' NAME SOMETHING '+i+'? ', answers:[{answer:'Answer '+i,tier:'krillion'}]
  }))});
  const aligned = alignDay(today,sheet());
  assert.deepEqual(aligned.prompts.map(p=>p.id),prompts.map(p=>p.id));
  assert.deepEqual(aligned.prompts.map(p=>p.text),prompts.map(p=>p.text));
  assert.deepEqual(aligned.prompts.map(p=>p.answers[0].answer),prompts.map((_,i)=>'Answer '+i));
  const replacement = sheet();
  replacement.prompts[6].text = 'Name a completely different thing';
  assert.throws(()=>alignDay(today,replacement), /not this dive/);
  const expanded = sheet();
  expanded.prompts[6].text += ' (including another category)';
  assert.throws(()=>alignDay(today,expanded), /not this dive/);
  const swapped = sheet();
  [swapped.prompts[1],swapped.prompts[5]]=[swapped.prompts[5],swapped.prompts[1]];
  assert.throws(()=>alignDay(today,swapped), /not this dive/);
  const wrongId = sheet();
  wrongId.prompts[6].id = 'wrong-round';
  assert.throws(()=>alignDay(today,wrongId), /not this dive/);
  const missing = sheet();
  missing.prompts[6].text = '';
  const blankToday = {date,prompts:prompts.map((p,i)=>i===6?{...p,text:''}:p)};
  assert.throws(()=>alignDay(blankToday,missing), /not this dive/);
});

test('a mismatched estimated sheet cannot start; a matching official fallback can', async () => {
  const { createRevealRun } = await import('../src/games/content/krillion/reveal-run.mjs');
  const date = '2026-12-31';
  const prompts = Array.from({length:7}, (_,i)=>({id:'p'+i,text:'Prompt '+i}));
  const today = {date,prompts};
  const book = () => ({date,prompts:prompts.map((p,i)=>({...p,answers:[{answer:'Gem '+i,tier:'krillion'}]}))});
  const wrong = book();
  wrong.prompts[6].text = 'Replacement question';
  let starts = 0, fallback = wrong;
  const api = createRevealRun({
    sheet:async()=>wrong,
    call:async path=>{
      if(path==='today')return today;
      if(path.startsWith('reveal?'))return fallback;
      if(path==='start'){starts++;return {date,runId:'fixture',prompts};}
      throw new Error('Unexpected request '+path);
    }
  });
  await assert.rejects(api('start'), /not this dive/);
  assert.equal(starts,0);
  fallback=book();
  assert.equal((await api('start')).runId,'fixture');
  assert.equal(starts,1);
});

test('a matching estimated sheet still scores the correct round in a shuffled practice dive', async () => {
  const { createRevealRun } = await import('../src/games/content/krillion/reveal-run.mjs');
  const date = '2026-12-31';
  const prompts = Array.from({length:7}, (_,i)=>({id:'p'+i,text:'Prompt '+i}));
  const shuffled = [...prompts].reverse();
  const state = {date,runId:'practice',mode:'practice',prompts:shuffled};
  const api = createRevealRun({
    sheet:async()=>({date,prompts:prompts.map((p,i)=>({
      text:p.text,answers:[{answer:'Gem '+i,tier:'krillion'}]
    }))}),
    call:async (path,data)=>{
      if(path==='today')return {date,prompts};
      if(path==='start')return state;
      if(path==='answer'){
        assert.deepEqual(data.result,{answer:'Gem 6',tier:'krillion',quip:null});
        return {state,result:{score:100}};
      }
      throw new Error('Unexpected request '+path);
    }
  });
  await api('start',{practice:true});
  assert.equal((await api('answer',{round:0,answer:'Gem 6'})).result.score,100);
});

test('daily canary accepts presentation-only revisions and requires all seven matching rounds', async () => {
  const { checkDaily } = await import('../scripts/krillion-check-today.mjs');
  const date = '2027-01-01';
  const today = {date,stale:false,prompts:Array.from({length:7},(_,i)=>({id:'p'+i,text:'Name something '+i+'!'}))};
  const sheet = () => ({date,scoringVersion:2,prompts:today.prompts.map(({text},i)=>({text:' NAME SOMETHING '+i+'? ',answers:[['Gem','krillion']]}))});
  assert.equal(checkDaily(today,sheet(),date),true);
  for (const edit of [
    s=>s.prompts[6].text+=' (including another category)',
    s=>s.prompts[6].text='Name something else',
    s=>[s.prompts[0],s.prompts[6]]=[s.prompts[6],s.prompts[0]],
    s=>s.prompts[6].text='',
    s=>s.prompts[6].id='other',
    s=>s.prompts[6].answers=[],
    s=>s.prompts[6].answers.push(['Extra','krillion']),
    s=>s.scoringVersion=1,
    s=>s.date='2026-12-31'
  ]) {
    const bad=sheet();edit(bad);
    assert.throws(()=>checkDaily(today,bad,date));
  }
  assert.throws(()=>checkDaily({...today,stale:true},sheet(),date),/freshness/);
  const symbols = sheet();
  const special = {...today,prompts:today.prompts.map((p,i)=>i===6?{...p,text:'Name a 3+ letter word'}:p)};
  symbols.prompts[6].text='Name a 3 letter word';
  assert.throws(()=>checkDaily(special,symbols,date),/round 7/);
});
