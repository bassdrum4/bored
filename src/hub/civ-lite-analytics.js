import { request, freshSession, getSession } from './backend.js';
import { getAnalyticsAccess } from './analytics-access.js';
import { featureEventLabel, growthSummary } from './analytics-data.js';
import { FEEDBACK_STATES } from './feedback.js';

import { ORDER } from '../games/catalog.js';

const GAME_NAMES = { ...Object.fromEntries(ORDER), ashcrown: 'Civ Lite (Ashcrown)', 'poke-center': 'Poké Center' };
const gameName = game => GAME_NAMES[game] || game;
const $ = selector => document.querySelector(selector);
const formatNumber = value => Number(value || 0).toLocaleString();
const formatTime = value => {
  const ms = Number(value || 0);
  if (ms >= 3600000) return (ms / 3600000).toFixed(1) + ' h';
  if (ms >= 60000) return (ms / 60000).toFixed(1) + ' min';
  return Math.round(ms / 1000) + ' s';
};
const formatDay = date => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Detroit', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(date);
const shiftDay = (day, days) => {
  const date = new Date(day + 'T12:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const parseDay = day => {
  const ms = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day ? ms : NaN;
};
const validRange = (from, through) => {
  const start = parseDay(from || ''), end = parseDay(through || '');
  return Number.isFinite(start) && Number.isFinite(end) && start <= end &&
    Math.round((end - start) / 86400000) + 1 <= 180;
};
const RANGE_ERROR = 'Choose an inclusive date range of 1 to 180 days.';
function makeCell(tag, value) {
  const node = document.createElement(tag);
  node.textContent = String(value ?? '');
  return node;
}
function renderTable(target, headings, rows) {
  const root = $(target);
  root.replaceChildren();
  if (!rows?.length) {
    root.append(makeCell('p', 'No recorded activity for this period.'));
    return;
  }
  const wrapper = document.createElement('div');
  wrapper.className = 'analytics-table-wrap';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  headings.forEach(label => headRow.append(makeCell('th', label)));
  head.append(headRow);
  const body = document.createElement('tbody');
  rows.forEach(values => {
    const row = document.createElement('tr');
    values.forEach(value => row.append(makeCell('td', value)));
    body.append(row);
  });
  table.append(head, body); wrapper.append(table); root.append(wrapper);
}

function scopedBars(target,rows,label,value,limit=12) {
  const root=$(target), data=rows.map(r=>({name:String(label(r)),count:Math.max(0,Number(value(r))||0)}))
    .filter(r=>r.count>0).sort((a,b)=>b.count-a.count).slice(0,limit);
  const max=Math.max(1,...data.map(r=>r.count));
  root.replaceChildren(...data.map(r=>{
    const line=document.createElement('div');line.className='analytics-bar-row';
    const name=makeCell('span',r.name);name.className='analytics-bar-label';name.title=r.name;
    const track=document.createElement('div');track.className='analytics-bar-track';track.setAttribute('aria-hidden','true');
    const fill=document.createElement('div');fill.className='analytics-bar';fill.style.width=100*r.count/max+'%';track.append(fill);
    const count=makeCell('span',formatNumber(r.count));count.className='analytics-bar-value';
    line.append(name,track,count);return line;
  }));
  if(!data.length)root.append(makeCell('p','No recorded activity for this period.'));
}
function scopedDaily(target,rows) {
  const root=$(target),data=[...rows].sort((a,b)=>a.date.localeCompare(b.date));
  const max=Math.max(1,...data.map(r=>Number(r.sessions)||0));
  root.replaceChildren(...data.map(r=>{
    const line=document.createElement('div');line.className='analytics-bar-row';
    const name=makeCell('span',r.date);name.className='analytics-bar-label';
    const track=document.createElement('div');track.className='analytics-bar-track';track.setAttribute('aria-hidden','true');
    const fill=document.createElement('div');fill.className='analytics-bar';fill.style.width=100*(Number(r.sessions)||0)/max+'%';track.append(fill);
    const count=makeCell('span',formatNumber(r.sessions));count.className='analytics-bar-value';
    line.append(name,track,count);return line;
  }));
  if(!data.length)root.append(makeCell('p','No recorded activity for this period.'));
}
function scopedStacked(target,rows) {
  const root=$(target), data=[...rows].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
  const max=Math.max(1,...data.map(r=>Math.max(0,Number(r.newPlayers)||0)+Math.max(0,Number(r.returningPlayers)||0)));
  root.replaceChildren(...data.map(r=>{
    const fresh=Math.max(0,Number(r.newPlayers)||0), returning=Math.max(0,Number(r.returningPlayers)||0);
    const line=document.createElement('div');line.className='analytics-bar-row';
    const name=makeCell('span',r.date);name.className='analytics-bar-label';
    const track=document.createElement('div');track.className='analytics-bar-track analytics-stacked';
    track.setAttribute('aria-label','New: '+fresh+'; Returning: '+returning);
    const first=document.createElement('div');first.className='analytics-stack-first';first.style.width=100*fresh/max+'%';
    const second=document.createElement('div');second.className='analytics-stack-second';second.style.width=100*returning/max+'%';
    track.append(first,second);
    const count=makeCell('span',formatNumber(fresh+returning));count.className='analytics-bar-value';
    line.append(name,track,count);return line;
  }));
  if(!data.length)root.append(makeCell('p','No recorded activity for this period.'));
}
function scopedDonut(target,rows) {
  const root=$(target);
  const data=rows.map(r=>({name:String(r.label),count:Math.max(0,Number(r.count)||0)}))
    .filter(r=>r.count>0).sort((a,b)=>b.count-a.count);
  const total=data.reduce((sum,r)=>sum+r.count,0);
  if(!total){root.replaceChildren(makeCell('p','No recorded activity for this period.'));return;}
  const kept=data.slice(0,7);
  if(data.length>7)kept.push({name:'Other',count:data.slice(7).reduce((n,r)=>n+r.count,0)});
  const palette=['#456653','#bd694b','#d1a04b','#648da5','#8a75a5','#779a6d','#b67c94','#8b8b80'];
  let offset=0;
  const stops=kept.map((r,i)=>{const start=100*offset/total;offset+=r.count;return palette[i]+' '+start+'% '+100*offset/total+'%';});
  const layout=document.createElement('div');layout.className='analytics-donut-layout';
  const wheel=document.createElement('div');wheel.className='analytics-donut';wheel.style.background='conic-gradient('+stops.join(',')+')';
  wheel.setAttribute('role','img');wheel.setAttribute('aria-label',kept.map(r=>r.name+': '+r.count).join('; '));
  const center=document.createElement('div');center.className='analytics-donut-middle';
  center.append(makeCell('strong',formatNumber(total)),makeCell('span','Total'));wheel.append(center);
  const legend=document.createElement('div');legend.className='analytics-donut-legend';
  kept.forEach((r,i)=>{
    const line=document.createElement('div');line.className='analytics-donut-key';
    const square=document.createElement('i');square.style.backgroundColor=palette[i];square.setAttribute('aria-hidden','true');
    const name=makeCell('span',r.name),value=makeCell('strong',formatNumber(r.count)+' · '+(100*r.count/total).toFixed(1)+'%');
    line.append(square,name,value);legend.append(line);
  });
  layout.append(wheel,legend);root.replaceChildren(layout);
}
function statCards(target, metrics) {
  $(target).replaceChildren(...metrics.map(([label, value]) => {
    const item = document.createElement('div');
    item.className = 'analytics-stat';
    item.append(makeCell('strong', value), makeCell('span', label));
    return item;
  }));
}
function renderGameBreakdown(report) {
  const games = Array.isArray(report.games) ? report.games : [];
  scopedBars('#games-chart', games, r => gameName(r.game), r => r.estimatedPlayers, Math.max(1, games.length));
  renderTable('#games-table',
    ['Game','Sessions','Estimated players','Signed-in accounts','Active time','Engaged sessions','Completed sessions','Errors'],
    games.map(g => [gameName(g.game), formatNumber(g.sessions), formatNumber(g.estimatedPlayers),
      formatNumber(g.signedInAccounts), formatTime(g.activeMs), formatNumber(g.engagedSessions),
      formatNumber(g.completedSessions), formatNumber(g.errors)]));
}
function render(report) {
  const t = report?.totals || {};
  const metrics = [
    ['Sessions', formatNumber(t.sessions)],
    ['Estimated players', formatNumber(t.estimatedPlayers)],
    ['Signed-in accounts', formatNumber(t.signedInAccounts)],
    ['Guest sessions', formatNumber(t.guestSessions)],
    ['Active time', formatTime(t.activeMs)],
    ['Avg active / session', formatTime(Number(t.activeMs) / Math.max(1, Number(t.sessions)))],
    ['Engaged sessions', formatNumber(t.engagedSessions)],
    ['Ended sessions', formatNumber(t.endedSessions)],
    ['Sessions with completion', formatNumber(t.completedSessions)],
    ['Recorded errors', formatNumber(t.errors)]
  ];
  statCards('#totals', metrics);
  const allGames = $('#game').value === 'all';
  $('#games-breakdown').hidden = !allGames;
  if (allGames) renderGameBreakdown(report);
  scopedDaily('#daily-chart',report.daily||[]);
  scopedDonut('#sources-chart',report.sources||[]);
  scopedBars('#actions-chart',report.actions||[],r=>r.label,r=>r.count);
  const features = (report.discovery || []).filter(d => featureEventLabel(d.label));
  scopedBars('#discovery-chart',features,r=>featureEventLabel(r.label),r=>r.count);
  renderTable('#daily', ['Date','Sessions','Players','Active time','Errors'],
    (report.daily || []).map(d => [d.date,formatNumber(d.sessions),formatNumber(d.players),formatTime(d.activeMs),formatNumber(d.errors)]));
  renderTable('#sources', ['Source','Launches'],
    (report.sources || []).map(d => [d.label,formatNumber(d.count)]));
  renderTable('#actions', ['Event','Count'],
    (report.actions || []).map(d => [d.label,formatNumber(d.count)]));
  renderTable('#discovery', ['Event','Count'],
    features.map(d => [featureEventLabel(d.label),formatNumber(d.count)]));
}
function renderSite(report) {
  const t = report?.totals || {}, previous = report?.previous || {}, peaks = report?.peaks || {};
  const growth = growthSummary(t.estimatedPlayers, previous.estimatedPlayers);
  const metrics = [
    ['Estimated players', formatNumber(t.estimatedPlayers)],
    ['New players in range', formatNumber(t.newPlayers)],
    ['Returning players', formatNumber(t.returningPlayers)],
    ['Growth vs previous period', growth.text],
    ['Sessions', formatNumber(t.sessions)],
    ['Game launches', formatNumber(t.launches)],
    ['Signed-in accounts', formatNumber(t.signedInAccounts)],
    ['Active play time', formatTime(t.activeMs)],
    ['Avg active / session', formatTime(Number(t.activeMs) / Math.max(1, Number(t.sessions)))],
    ['Games played', formatNumber(t.gamesPlayed)]
  ];
  statCards('#site-totals', metrics);
  const day = peaks.day || null, hour = peaks.hour || null;
  statCards('#site-peaks', [
    ['Peak daily players' + (day?.date ? ' · ' + day.date : ''), formatNumber(day?.players)],
    ['Sessions on peak day', formatNumber(day?.sessions)],
    ['Peak concurrent sessions', formatNumber(peaks.concurrentSessions)],
    ['Peak hour players' + (hour?.hour ? ' · ' + (hour.date ? hour.date + ' ' : '') + hour.hour + ':00' : ''), formatNumber(hour?.players)]
  ]);
  const previousPlayers = Number(previous.estimatedPlayers) || 0;
  $('#site-growth-note').textContent = 'Growth: ' + growth.detail + '. Previous period: ' +
    (previous.from || '—') + ' through ' + (previous.through || '—') +
    (previousPlayers ? '' : ' (no recorded play)') + '.';
  scopedStacked('#site-daily-chart', report?.daily || []);
  renderTable('#site-daily', ['Date','Players','New','Returning','Sessions','Active time','Errors'],
    (report?.daily || []).map(d => [d.date, formatNumber(d.players), formatNumber(d.newPlayers),
      formatNumber(d.returningPlayers), formatNumber(d.sessions), formatTime(d.activeMs), formatNumber(d.errors)]));
}
function syncGames(games) {
  const select = $('#game');
  const current = select.value;
  const options = [];
  if (games.length > 1) options.push({ value: 'all', label: 'All my games' });
  games.forEach(game => options.push({ value: game, label: gameName(game) }));
  select.replaceChildren(...options.map(item => {
    const option = document.createElement('option');
    option.value = item.value;
    option.textContent = item.label;
    return option;
  }));
  const values = options.map(item => item.value);
  select.value = values.includes(current) ? current : games.length > 1 ? 'all' : (games[0] || '');
  select.disabled = games.length < 2;
  const feedbackGame = $('#scoped-feedback-game'), previousFeedback = feedbackGame.value;
  feedbackGame.replaceChildren(...games.map(game => {
    const option = document.createElement('option');
    option.value = game;
    option.textContent = gameName(game);
    return option;
  }));
  feedbackGame.value = games.includes(previousFeedback) ? previousFeedback
    : games.includes(select.value) && select.value !== 'all' ? select.value
    : games.includes('ashcrown') ? 'ashcrown' : (games[0] || '');
  feedbackGame.disabled = games.length < 1;
}
let accessState = null, activeView = 'site', accessBusy = false, accessEpoch = 0;
let activityBusy = false, activityEpoch = 0;
let siteBusy = false, siteEpoch = 0;
let feedbackEpoch = 0, feedbackRows = [], feedbackGame = '', feedbackBusy = false, scopeInitialized = false;
const feedbackScope = () => $('#scoped-feedback-scope').value === 'assigned'
  ? 'assigned' : ($('#scoped-feedback-game').value || '');
function renderFeedback() {
  const filter = $('#scoped-feedback-filter').value;
  const rows = feedbackRows.filter(row => !filter || row.status === filter);
  renderTable('#scoped-feedback-list', ['Date','Matched by','Feedback','Status'], rows.map(row => [
    formatDay(new Date(row.created_at)), row.matched_by === 'assigned' ? ('Assigned to you' + (row.game ? ' · '+gameName(row.game) : '')) : row.matched_by === 'label' ? 'Game label' : 'Game mention',
    row.body, FEEDBACK_STATES[row.status] || row.status || 'Under consideration'
  ]));
  if (!rows.length) $('#scoped-feedback-list').replaceChildren(makeCell('p','No matching feedback.'));
}
async function loadFeedback(more = false) {
  if (more && feedbackBusy) return;
  const seq = ++feedbackEpoch, game = feedbackScope(), owner = getSession()?.user?.id;
  if (!more || game !== feedbackGame) { feedbackRows = []; feedbackGame = game; renderFeedback(); }
  if (game !== 'assigned' && !game) {
    $('#scoped-feedback-status').textContent = 'No game selected.';
    return;
  }
  feedbackBusy = true;
  $('#scoped-feedback-refresh').disabled = true;
  $('#scoped-feedback-more').hidden = true;
  $('#scoped-feedback-status').textContent = 'Loading feedback...';
  try {
    const session = await freshSession();
    if (!owner || session?.user?.id !== owner) throw new Error('Sign in again.');
    const assigned = game === 'assigned';
    const rows = await request('/rest/v1/rpc/'+(assigned ? 'assigned_feedback_v1' : 'game_feedback_v1'), { method:'POST', token:session.access_token,
      body:{...(assigned ? {} : {p_game:game}),p_limit:100,p_offset:feedbackRows.length} });
    if (seq !== feedbackEpoch || getSession()?.user?.id !== owner || feedbackScope() !== game) return;
    feedbackRows.push(...rows);
    renderFeedback();
    $('#scoped-feedback-status').textContent = feedbackRows.length + ' notes loaded.';
    $('#scoped-feedback-more').hidden = rows.length < 100;
  } catch (error) {
    if (seq !== feedbackEpoch) return;
    $('#scoped-feedback-status').textContent = error.message || 'Could not load feedback.';
  } finally {
    if (seq === feedbackEpoch) { feedbackBusy = false; $('#scoped-feedback-refresh').disabled = false; }
  }
}
function updateView(view, runLoad = true) {
  activeView = view;
  for (const tab of document.querySelectorAll('[data-scoped-view]')) tab.setAttribute('aria-pressed', String(tab.dataset.scopedView === view));
  $('#scoped-site').hidden = view !== 'site';
  $('#scoped-activity').hidden = view !== 'activity';
  $('#scoped-feedback').hidden = view !== 'feedback';
  $('#scoped-feedback-game-label').hidden = view !== 'feedback' || $('#scoped-feedback-scope').value !== 'game';
  $('#game-filter-label').hidden = view !== 'activity';
  if (!runLoad) return;
  if (view === 'site') void loadSite();
  else if (view === 'feedback') void loadFeedback();
  else if (accessState?.games?.length) void loadActivity();
}
async function loadActivity() {
  if (activityBusy) return;
  const from = $('#from').value, through = $('#through').value, game = $('#game').value || 'all';
  if (!validRange(from, through)) { $('#status').textContent = RANGE_ERROR; return; }
  const owner = getSession()?.user?.id, current = ++activityEpoch;
  activityBusy = true; $('#refresh').disabled = true;
  $('#status').textContent = 'Loading activity…';
  try {
    const session = await freshSession();
    if (!owner || session?.user?.id !== owner) throw new Error('Account changed. Reload this page.');
    const report = await request('/rest/v1/rpc/game_analytics_v1', {
      method: 'POST', body: { p_game: game, p_from: from, p_through: through }
    });
    if (current !== activityEpoch || getSession()?.user?.id !== owner) return;
    render(report);
    $('#status').textContent = (game === 'all' ? 'All my games' : gameName(game)) + ' · ' + from + ' through ' + through + ' · updated ' +
      new Date().toLocaleTimeString([], { timeZone: 'America/Detroit', hour: 'numeric', minute: '2-digit' });
  } catch (error) {
    if (current !== activityEpoch) return;
    if (error?.code === '42501') { accessState = null; $('#dashboard').hidden = true; $('#access').hidden = false; }
    $('#status').textContent = error?.code === '42501'
      ? 'This account has not been granted analytics access.'
      : (error.message || 'Could not load analytics.');
  } finally {
    if (current === activityEpoch) { activityBusy = false; $('#refresh').disabled = false; }
  }
}
async function loadSite() {
  if (siteBusy) return;
  const from = $('#from').value, through = $('#through').value;
  if (!validRange(from, through)) { $('#status').textContent = RANGE_ERROR; return; }
  const owner = getSession()?.user?.id, current = ++siteEpoch;
  siteBusy = true; $('#refresh').disabled = true;
  $('#status').textContent = 'Loading site overview…';
  try {
    const session = await freshSession();
    if (!owner || session?.user?.id !== owner) throw new Error('Account changed. Reload this page.');
    const report = await request('/rest/v1/rpc/site_analytics_v1', {
      method: 'POST', body: { p_from: from, p_through: through }
    });
    if (current !== siteEpoch || getSession()?.user?.id !== owner) return;
    renderSite(report);
    $('#status').textContent = 'Bored site overview · ' + from + ' through ' + through + ' · updated ' +
      new Date().toLocaleTimeString([], { timeZone: 'America/Detroit', hour: 'numeric', minute: '2-digit' });
  } catch (error) {
    if (current !== siteEpoch) return;
    if (error?.code === '42501') { accessState = null; $('#dashboard').hidden = true; $('#access').hidden = false; }
    $('#status').textContent = error?.code === '42501'
      ? 'This account has not been granted analytics access.'
      : (error.message || 'Could not load the site overview.');
  } finally {
    if (current === siteEpoch) { siteBusy = false; $('#refresh').disabled = false; }
  }
}
for (const [value,label] of Object.entries(FEEDBACK_STATES)) $('#scoped-feedback-filter').append(new Option(label,value));
$('#scoped-feedback-filter').onchange = renderFeedback;
$('#scoped-feedback-scope').onchange = () => {
  $('#scoped-feedback-game-label').hidden = $('#scoped-feedback-scope').value !== 'game';
  void loadFeedback();
};
$('#scoped-feedback-game').onchange = () => void loadFeedback();
$('#scoped-feedback-refresh').onclick = () => void loadFeedback();
$('#scoped-feedback-more').onclick = () => void loadFeedback(true);
for (const tab of document.querySelectorAll('[data-scoped-view]')) tab.onclick = () => updateView(tab.dataset.scopedView);
async function load() {
  if (accessBusy) return;
  accessBusy = true;
  const current = ++accessEpoch;
  $('#refresh').disabled = true;
  $('#status').textContent = 'Checking analytics access…';
  try {
    const session = await freshSession();
    if (!session) throw new Error('Sign in to your Bored account first.');
    const access = await getAnalyticsAccess();
    if (current !== accessEpoch || getSession()?.user?.id !== session.user.id) {
      throw new Error('Account changed. Reload this page.');
    }
    if (!access.games.length && !access.creator) {
      const error = new Error('This account has not been granted analytics access.');
      error.code = '42501';
      throw error;
    }
    accessState = access;
    syncGames(access.games);
    const scope = $('#scoped-feedback-scope');
    scope.querySelector('[value="assigned"]').disabled = !access.creator;
    scope.querySelector('[value="game"]').disabled = !access.games.length;
    if (!scopeInitialized || !access.games.length || (!access.creator && scope.value === 'assigned')) {
      scope.value = access.creator ? 'assigned' : 'game';
      scopeInitialized = true;
    }
    $('#filters').hidden = false;
    const activityTab = document.querySelector('[data-scoped-view="activity"]');
    activityTab.hidden = !access.games.length;
    $('#idle-progress-link').hidden = !access.games.includes('poke-idle') || access.userId !== 'da33b6a3-0eae-48b9-9bd0-82d49f36c8c6';
    $('#dashboard').hidden = false; $('#access').hidden = true; $('#refresh').hidden = false;
    if (!access.games.length) {
      updateView('feedback', false);
      $('#status').textContent = 'Assigned feedback';
      void loadFeedback();
      return;
    }
    if (!$('#scoped-feedback').hidden) void loadFeedback();
    if (activeView === 'feedback') activeView = 'activity';
    updateView(activeView === 'site' ? 'site' : 'activity', false);
    if (activeView === 'site') await loadSite();
    else await loadActivity();
  } catch (error) {
    accessState = null;
    feedbackEpoch++; feedbackRows = []; feedbackGame = ''; $('#scoped-feedback-list').replaceChildren();
    $('#dashboard').hidden = true;
    $('#access').hidden = false;
    $('#status').textContent = error?.code === '42501'
      ? 'This account has not been granted analytics access.'
      : (error.message || 'Could not load analytics.');
  } finally {
    accessBusy = false;
    if (current === accessEpoch) $('#refresh').disabled = false;
  }
}
const today = formatDay(new Date());
$('#from').value = shiftDay(today, -13);
$('#through').value = today;
$('#filters').onsubmit = event => {
  event.preventDefault();
  if (activeView === 'site') void loadSite();
  else if (activeView === 'activity') void loadActivity();
  else if (accessState?.games?.length) void loadActivity();
  else void loadSite();
};
for (const button of document.querySelectorAll('[data-range-days]')) {
  button.onclick = () => {
    const days = Math.min(180, Math.max(1, Number(button.dataset.rangeDays) || 14));
    $('#through').value = formatDay(new Date());
    $('#from').value = shiftDay($('#through').value, -(days - 1));
    $('#filters').requestSubmit();
  };
}
$('#game').onchange = () => {
  const game = $('#game').value;
  if (game && game !== 'all') {
    const feedbackGameSelect = $('#scoped-feedback-game');
    if ([...feedbackGameSelect.options].some(option => option.value === game)) feedbackGameSelect.value = game;
  }
  feedbackEpoch++; feedbackRows = []; feedbackGame = ''; renderFeedback();
  if (!$('#scoped-feedback').hidden) void loadFeedback();
  else if (activeView === 'activity') void loadActivity();
};
$('#refresh').onclick = () => {
  if (activeView === 'site') void loadSite();
  else if (activeView === 'feedback') void loadFeedback();
  else if (accessState?.games?.length) void loadActivity();
  else void load();
};
window.addEventListener('storage', event => {
  if (event.key !== 'bored.session') return;
  accessEpoch++; activityEpoch++; siteEpoch++; feedbackEpoch++;
  accessBusy = activityBusy = siteBusy = feedbackBusy = false;
  accessState = null; feedbackRows = []; feedbackGame = '';
  $('#scoped-feedback-list').replaceChildren();
  $('#dashboard').hidden = true;
  $('#access').hidden = false;
  $('#status').textContent = 'Account changed. Reload to check access.';
});
void load();
