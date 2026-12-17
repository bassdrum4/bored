import './dialogs.js';
import { request, freshSession, getSession } from './backend.js';
import { FEEDBACK_STATES } from './feedback.js';
import { createAnnouncementAdmin } from './announcement-admin.js';
import { createFirebaseAdmin } from './firebase-admin.js';
import { ORDER } from '../games/catalog.js';
import { summarizeEvents, summarizeEngagement, eventsCSV, excludeAdmins, featureEventLabel } from './analytics-data.js';
const $ = selector => document.querySelector(selector);
const announcementAdmin = createAnnouncementAdmin();
const firebaseAdmin = createFirebaseAdmin();
let adminFeedbackRows = [], adminFeedbackEpoch = 0, feedbackAssignments = new Map();
const creatorNames = {vettel:'Vettel',carston:'Carston',uracar:'uracar',marcus:'Marcus (Ohio21)'};
let creatorRows = [], creatorEpoch = 0, creatorSaving = false, creatorLoaded = false;
function renderCreators() {
  const filter = $('#creator-search').value.trim().toLowerCase();
  const assignments = new Map(creatorRows.map(row => [row.game,row.creator]));
  const games = [...ORDER,['poke-center','Poké Center']].sort((a,b) => a[1].localeCompare(b[1]));
  table('#creator-list',['Game','Owner'],games.filter(([slug,title]) =>
    (slug+' '+title+' '+(creatorNames[assignments.get(slug)] || 'Bored')).toLowerCase().includes(filter)
  ).map(([slug,title]) => {
    const select = el('select');
    select.setAttribute('aria-label','Owner of '+title);
    select.append(new Option('Bored / unassigned',''), ...Object.entries(creatorNames).map(([id,name]) => new Option(name,id)));
    const previous = assignments.get(slug) || '';
    select.value = previous;
    select.onchange = async () => {
      if (creatorSaving) { select.value = previous; return; }
      const selected = select.value, owner = getSession()?.user?.id;
      creatorSaving = true;
      $('#creator-search').disabled = $('#creator-refresh').disabled = true;
      for (const input of document.querySelectorAll('#creator-list select')) input.disabled = true;
      try {
        const session = await freshSession();
        if (!owner || session?.user?.id !== owner) throw new Error('Sign in again.');
        await request('/rest/v1/rpc/set_game_creator_v1',{method:'POST',token:session.access_token,
          body:{p_game:slug,p_creator:selected || null,p_title:title}});
        if (getSession()?.user?.id !== owner || !select.isConnected) return;
        creatorRows = creatorRows.filter(row => row.game !== slug);
        if (selected) creatorRows.push({game:slug,creator:selected});
        $('#creator-status').textContent = title+' assigned to '+(creatorNames[selected] || 'Bored')+'.';
        renderCreators();
      } catch (error) { select.value = previous; $('#creator-status').textContent = error.message || 'Could not save owner.'; }
      finally {
        creatorSaving = false;
        if ($('#creator-search')) {
          $('#creator-search').disabled = $('#creator-refresh').disabled = false;
          for (const input of document.querySelectorAll('#creator-list select')) input.disabled = false;
        }
      }
    };
    return [title,select];
  }));
}
async function loadCreators() {
  if (creatorSaving) return;
  creatorLoaded = false;
  const seq = ++creatorEpoch, owner = getSession()?.user?.id;
  $('#creator-status').textContent = 'Loading game owners...';
  $('#creator-list').replaceChildren();
  try {
    const session = await freshSession();
    if (!owner || session?.user?.id !== owner) throw new Error('Sign in again.');
    const token = session.access_token;
    const admin = await request('/rest/v1/analytics_admins?select=user_id&user_id=eq.'+encodeURIComponent(owner),{token});
    if (!admin?.length) throw new Error('Admin access required.');
    const rows = await request('/rest/v1/rpc/game_creators_v1',{method:'POST',body:{},token});
    if (seq !== creatorEpoch || getSession()?.user?.id !== owner) return;
    creatorRows = rows; creatorLoaded = true; renderCreators();
    $('#creator-status').textContent = rows.length+' assigned games.';
  } catch (error) { if (seq === creatorEpoch) $('#creator-status').textContent = error.message || 'Could not load owners.'; }
}
$('#creator-search').oninput = () => { if (creatorLoaded && !creatorSaving) renderCreators(); };
$('#creator-refresh').onclick = () => void loadCreators();
let events = [], previousEvents = [], productEvents = [], feedbackRows = [], togetherSummary = null, popularitySummary = null, aggregateSummary = null, aggregateCohorts = [], inviteSummary = null, usersSummary = null, handles = {}, report = null, previousReport = null, page = 0, userPage = 0, loading = false, epoch = 0, currentRange = null, previousRange = null, eventsCapped = false, comparisonCapped = false, activeView = 'overview';
const names = { ...Object.fromEntries(ORDER), 'f-14': 'F-14 Simulator', 'poke-center': 'Poké Center' }, PAGE_SIZE = 40, USER_PAGE_SIZE = 25, MAX_EVENTS = 20000;
const duration = ms => ms >= 3600000 ? (ms / 3600000).toFixed(1) + ' h' : ms >= 60000 ? (ms / 60000).toFixed(1) + ' min' : Math.round(ms / 1000) + ' s';
const dateTime = iso => new Date(iso).toLocaleString([], { timeZone: 'America/Detroit', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// Date filters are Detroit calendar days even though timestamps are stored in UTC.
const DETROIT = 'America/Detroit';
const detroitDay = date => new Intl.DateTimeFormat('en-CA', { timeZone: DETROIT, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
const shiftDay = (day, days) => { const d = new Date(day + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
function detroitOffset(ts) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: DETROIT, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ts)).map(part => [part.type, part.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(ts / 1000) * 1000;
}
// Midnight in Detroit for a YYYY-MM-DD day, as an instant, honoring EST/EDT.
function detroitMidnight(day) {
  const base = Date.parse(day + 'T00:00:00Z');
  let ts = base;
  for (let i = 0; i < 3; i++) {
    const next = base - detroitOffset(ts);
    if (next === ts) break;
    ts = next;
  }
  return new Date(ts);
}
function el(tag, text) { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; return n; }
function table(target, columns, rows, emptyText = 'No activity in this selection.') {
  const wrapper = el('div'); wrapper.className = 'analytics-table-wrap';
  const table = el('table'), head = el('tr'), body = el('tbody');
  columns.forEach(c => { const th = el('th', c); th.scope = 'col'; head.append(th); });
  const thead = el('thead'); thead.append(head); table.append(thead, body);
  rows.forEach(values => { const tr = el('tr'); values.forEach(value => { const td = el('td'); value instanceof Node ? td.append(value) : td.textContent = value; tr.append(td); }); body.append(tr); });
  wrapper.append(table); $(target).replaceChildren(rows.length ? wrapper : el('p', emptyText));
}
function renderStats(target, stats) {
  const host = $(target);
  if (!host) return;
  host.replaceChildren(...stats.map(([label, value, note, help]) => {
    const n = el('div'); n.className = 'analytics-stat';
    const strong = el('strong', String(value));
    n.append(strong, el('span', label));
    if (note) n.append(el('small', note));
    if (help) n.title = help;
    return n;
  }));
}
function percentText(numerator, denominator) {
  return denominator ? Math.round(numerator / denominator * 100) + '%' : '—';
}
function changeNote(current, previous) {
  if (!previousRange || previous == null) return '';
  if (!previous) return current ? 'Up from zero in the previous period' : 'No change vs previous period';
  const change = Math.round((current - previous) * 100 / previous);
  return (change > 0 ? '+' : '') + change + '% vs previous period';
}
function action(label, fn) { const b = el('button', label); b.type = 'button'; b.onclick = fn; return b; }
function bars(target, rows, label) {
  const max = Math.max(1, ...rows.map(r => r.active));
  $(target).replaceChildren(...rows.map(row => {
    const n = el('div'); n.className = 'analytics-bar-row';
    const title = el('span', label(row)); title.className = 'analytics-bar-label'; title.title = label(row);
    const track = el('div'); track.className = 'analytics-bar-track'; track.setAttribute('aria-hidden', 'true');
    const bar = el('div'); bar.className = 'analytics-bar'; bar.style.width = 100 * row.active / max + '%'; track.append(bar);
    const value = el('span', duration(row.active)); value.className = 'analytics-bar-value'; n.append(title, track, value); return n;
  }));
  if (!rows.length) $(target).append(el('p', 'No activity recorded yet.'));
}
// Proportions are more readable as a donut than as a long list of small bars.
// Keep the raw numbers alongside percentages and exclude zero-only categories.
function donut(target, rows, label, value, format = n => n.toLocaleString()) {
  const entries = rows.map(row => ({ name: String(label(row)), amount: Math.max(0, Number(value(row)) || 0) }))
    .filter(row => row.amount > 0).sort((a, b) => b.amount - a.amount);
  const total = entries.reduce((sum, row) => sum + row.amount, 0);
  const host = $(target);
  if (!host) return;
  if (!total) { host.replaceChildren(el('p', 'No activity recorded yet.')); return; }
  // Tiny categories remain represented, but get grouped to keep the key readable.
  const kept = entries.slice(0, 7);
  if (entries.length > 7) kept.push({ name: 'Other', amount: entries.slice(7).reduce((sum, row) => sum + row.amount, 0) });
  const palette = ['#456653','#bd694b','#d1a04b','#648da5','#8a75a5','#779a6d','#b67c94','#8b8b80'];
  let cursor = 0;
  const stops = kept.map((row, i) => {
    const start = cursor / total * 100;
    cursor += row.amount;
    return `${palette[i]} ${start}% ${cursor / total * 100}%`;
  });
  const figure = el('div'); figure.className = 'analytics-donut-layout';
  const wheel = el('div'); wheel.className = 'analytics-donut';
  wheel.style.background = 'conic-gradient(' + stops.join(',') + ')';
  wheel.setAttribute('role', 'img');
  wheel.setAttribute('aria-label', kept.map(row => row.name + ': ' + format(row.amount) + ' (' + Math.round(row.amount / total * 100) + '%)').join('; '));
  const middle = el('div'); middle.className = 'analytics-donut-middle';
  middle.append(el('strong', format(total)), el('span', 'Total'));
  wheel.append(middle);
  const legend = el('div'); legend.className = 'analytics-donut-legend';
  kept.forEach((row, i) => {
    const line = el('div'); line.className = 'analytics-donut-key';
    const dot = el('i'); dot.style.backgroundColor = palette[i]; dot.setAttribute('aria-hidden', 'true');
    const name = el('span', row.name); name.title = row.name;
    const number = el('strong', format(row.amount) + ' · ' + (row.amount / total * 100).toFixed(1) + '%');
    line.append(dot, name, number); legend.append(line);
  });
  figure.append(wheel, legend); host.replaceChildren(figure);
}

function rankedChart(target, rows, label, value, limit = 12, format = n => n.toLocaleString()) {
  const host = $(target); if (!host) return;
  const data = rows.map(row => ({ label: String(label(row)), value: Math.max(0, Number(value(row)) || 0) }))
    .filter(row => row.value > 0).sort((a,b) => b.value - a.value).slice(0,limit);
  const maximum = Math.max(1,...data.map(row => row.value));
  host.replaceChildren(...data.map(row => {
    const line = el('div'); line.className = 'analytics-bar-row';
    const name = el('span',row.label); name.className = 'analytics-bar-label'; name.title = row.label;
    const track = el('div'); track.className = 'analytics-bar-track'; track.setAttribute('aria-hidden','true');
    const fill = el('div'); fill.className = 'analytics-bar'; fill.style.width = 100 * row.value / maximum + '%'; track.append(fill);
    const count = el('span', format(row.value)); count.className = 'analytics-bar-value';
    line.append(name,track,count); return line;
  }));
  if (!data.length) host.append(el('p','No activity recorded yet.'));
}
function stackedDays(target, rows, key, first, second, labels = ['New','Returning']) {
  const host = $(target); if (!host) return;
  const data = [...rows].sort((a,b) => String(key(a)).localeCompare(String(key(b))));
  const max = Math.max(1,...data.map(row => Math.max(0,Number(first(row))||0) + Math.max(0,Number(second(row))||0)));
  host.replaceChildren(...data.map(row => {
    const a = Math.max(0,Number(first(row))||0), b = Math.max(0,Number(second(row))||0);
    const line = el('div'); line.className = 'analytics-bar-row';
    const name = el('span',String(key(row))); name.className = 'analytics-bar-label';
    const track = el('div'); track.className = 'analytics-bar-track analytics-stacked'; 
    track.setAttribute('aria-label',labels[0]+': '+a+'; '+labels[1]+': '+b);
    const left = el('div'); left.className = 'analytics-stack-first'; left.style.width = 100*a/max+'%';
    const right = el('div'); right.className = 'analytics-stack-second'; right.style.width = 100*b/max+'%';
    track.append(left,right);
    const count = el('span',(a+b).toLocaleString()); count.className = 'analytics-bar-value';
    line.append(name,track,count); return line;
  }));
  if (!data.length) host.append(el('p','No activity recorded yet.'));
}
function gameRows(games) {
  return games.map(g => [names[g.id] || g.id, g.sessions, g.users.size, duration(g.active), duration(g.visible), duration(g.active / g.sessions), g.errors, g.sessions ? Math.round(g.errors * 100 / g.sessions) + '%' : '—']);
}
const gameColumns = ['Game','Sessions','Signed-in accounts','Active play','Visible time','Avg active / session','Errors','Error rate'];
function renderGameplayDetail() {
  if (!report) return;
  table('#games-table', gameColumns, gameRows(report.games), 'No gameplay sessions in this selection.');
}
function renderOverviewTopGames() {
  const host = $('#overview-top-games');
  if (!host) return;
  if (!Array.isArray(popularitySummary?.games)) {
    host.replaceChildren(el('p', 'Launch ranking is unavailable.'));
    return;
  }
  const rows = [...popularitySummary.games].sort((a, b) => Number(b.standalone_launches || 0) - Number(a.standalone_launches || 0));
  rankedChart('#overview-top-games', rows, r => names[r.game] || r.game, r => r.standalone_launches, 5);
  if (!rows.length) host.append(el('p', 'No launches recorded yet.'));
}
function renderGameDemand() {
  const chart = $('#history-games-chart'), host = $('#history-games'), picker = $('#history-game-metric');
  if (!chart || !host || !picker) return;
  const popularGames = Array.isArray(popularitySummary?.games) ? popularitySummary.games : null;
  const summaryGames = Array.isArray(aggregateSummary?.games) ? aggregateSummary.games : null;
  if (!popularGames && !summaryGames) {
    chart.replaceChildren(el('p', 'Game demand is unavailable.'));
    host.replaceChildren(el('p', 'No server totals available.'));
    picker.disabled = true;
    return;
  }
  picker.disabled = false;
  const byGame = new Map((summaryGames || []).map(g => [g.game, g]));
  const percentage = (numerator, denominator) => denominator ? Math.round(numerator * 100 / denominator) + '%' : '—';
  if (popularGames) {
    const ordered = [...popularGames].sort((a, b) => Number(b.standalone_launches || 0) - Number(a.standalone_launches || 0));
    table('#history-games', ['Game','Standalone launches','Standalone browsers','Together opens',
      'Organic matches','Organic turns','Meaningful · all modes','Active · all modes'], ordered.map(g => {
        const detail = byGame.get(g.game) || {};
        return [names[g.game] || g.game, g.standalone_launches, g.standalone_browsers,
          g.together_opens, g.matches_started, g.turns_played,
          detail.meaningful || 0, duration(detail.active_ms || 0)];
      }), 'No game demand recorded in this range.');
  } else {
    table('#history-games', ['Game','All-mode opens','Meaningful','Meaningful rate',
      'Browser IDs','Active time','Median active','Errors'], summaryGames.map(g => [
        names[g.game] || g.game, g.launches, g.meaningful,
        percentage(g.meaningful, g.sessions), g.browsers, duration(g.active_ms),
        duration(g.median_active_ms), g.errors
      ]), 'No game demand recorded in this range.');
  }
  const drawGameComparison = () => {
    const metric = picker.value;
    const rows = popularGames || summaryGames || [];
    const value = r => {
      const detail = byGame.get(r.game) || {};
      switch (metric) {
        case 'browsers': return popularGames ? r.standalone_browsers : r.browsers;
        case 'meaningful': return detail.meaningful ?? r.meaningful ?? 0;
        case 'active': return detail.active_ms ?? r.active_ms ?? 0;
        case 'together': return popularGames ? r.together_opens : 0;
        case 'matches': return popularGames ? r.matches_started : 0;
        case 'turns': return popularGames ? r.turns_played : 0;
        default: return popularGames ? r.standalone_launches : r.launches;
      }
    };
    rankedChart('#history-games-chart', rows, r => names[r.game] || r.game, value, 15, metric === 'active' ? duration : n => n.toLocaleString());
  };
  for (const option of picker.options) {
    if (['together','matches','turns'].includes(option.value)) option.disabled = !popularGames;
    if (option.value === 'launches') option.textContent = popularGames ? 'Standalone launches' : 'All-mode opens';
    if (option.value === 'browsers') option.textContent = popularGames ? 'Standalone browsers' : 'Browser IDs';
  }
  if (!popularGames && ['together','matches','turns'].includes(picker.value)) picker.value = 'launches';
  picker.onchange = drawGameComparison;
  drawGameComparison();
}
function renderFeatureUsage() {
  const chart = $('#history-ui-chart'), host = $('#history-ui');
  if (!chart || !host) return;
  if (!aggregateSummary) {
    chart.replaceChildren(el('p', 'Feature use is unavailable.'));
    host.replaceChildren(el('p', 'No feature data available.'));
    return;
  }
  const actions = (aggregateSummary.ui_events || [])
    .filter(e => featureEventLabel(e.kind) && !e.kind.startsWith('bt_'))
    .sort((a,b) => b.events-a.events || a.kind.localeCompare(b.kind))
    .slice(0,100);
  rankedChart('#history-ui-chart', actions, e => [featureEventLabel(e.kind),e.action_name,names[e.game] || e.game].filter(Boolean).join(' · '), e => e.events);
  table('#history-ui',['Feature','Game','Surface','Action','Actions / impressions','Browser IDs'], actions.map(e => [
    featureEventLabel(e.kind), names[e.game] || e.game || '—',e.surface || '—',e.action_name || '—',e.events,e.browsers
  ]), 'No feature use recorded in this range.');
}
function renderCohorts() {
  const chart = $('#history-cohorts-chart'), host = $('#history-cohorts');
  if (!chart || !host) return;
  const percentage = (numerator, denominator) => denominator ? Math.round(numerator * 100 / denominator) + '%' : '—';
  stackedDays('#history-cohorts-chart', aggregateCohorts.filter(c => c.d1_returned != null), c => c.first_day, c => c.d1_returned, c => Math.max(0, c.cohort - c.d1_returned), ['D1 returned','Did not return D1']);
  table('#history-cohorts',['First play','Browsers','D1 returns','D7 returns','Next school day','School-day returns'],
    aggregateCohorts.map(c => [c.first_day,c.cohort,
      c.d1_returned == null ? 'Not mature' : c.d1_returned + ' (' + percentage(c.d1_returned,c.cohort) + ')',
      c.d7_returned == null ? 'Not mature' : c.d7_returned + ' (' + percentage(c.d7_returned,c.cohort) + ')',
      c.next_school || '—',
      c.school_returned == null ? 'Not mature' : c.school_returned + ' (' + percentage(c.school_returned,c.cohort) + ')'
    ]), 'No cohorts in this range.');
}
function renderEngagement(rows) {
  const selected = $('#person').value;
  const products = productEvents; // Together's server summary covers all players.
  const feedback = feedbackRows.filter(e => !selected || (selected === 'guest' ? !e.user_id : e.user_id === selected));
  const data = summarizeEngagement(rows, products, feedback, new Date(detroitMidnight(shiftDay($('#through').value, 1)) - 1));
  const rate = (returned, eligible, notReadyReason) => eligible
    ? [percentText(returned, eligible), returned + ' of ' + eligible + ' eligible', true]
    : ['Not ready', notReadyReason, false];
  const retention = rate(data.retention.returned, data.retention.eligible, 'No cohort is old enough yet');
  const repeat = rate(data.repeatGame.returned, data.repeatGame.eligible, 'No player is 7 days old yet');
  const stats = [
    ['Tracked players', data.uniqueVisitors, 'Accounts and browser IDs with a game start', 'Counts each account or browser ID once in this selection.'],
    ['Meaningful sessions', data.meaningful, '60+ seconds active or a round finished', 'A meaningful session lasts at least 60 seconds or completes a round.'],
    ['Engaged players', data.identifiedEngaged, 'Had a meaningful session', 'Counts each tracked player once.'],
    ['Next-school-week retention', retention[0], retention[1], 'Share of matured first-time browsers that played in the next school week.'],
    ['Repeat-game rate', repeat[0], repeat[1], 'Share of players whose first game session is at least 7 days old and who played it again.'],
    ['Average enjoyment rating', data.survey.average === null ? 'No ratings yet' : data.survey.average.toFixed(1) + ' / 5', data.survey.responses + ' rating' + (data.survey.responses === 1 ? '' : 's'), 'Average star rating from 1 to 5.']
  ];
  renderStats('#engagement-kpis', stats);
  rankedChart('#engagement-games-chart', data.games, g => names[g.game] || g.game, g => g.meaningful);
  table('#engagement-games',
    ['Game','Opens','Meaningful sessions','Engaged players','Repeat players (matured)'],
    data.games.map(g => [names[g.game]||g.game,g.sessions,g.meaningful,g.engagedPlayers,g.repeatPlayers]), 'No game sessions in this selection.');
  stackedDays('#engagement-visitors-chart', data.visitorsByDay, d => d.day, d => d.new, d => d.returning);
  table('#engagement-visitors',['Detroit date','New tracked players','Returning tracked players'],
    data.visitorsByDay.map(d=>[d.day,d.new,d.returning]), 'No tracked players in this selection.');
  const match = togetherSummary && !Array.isArray(togetherSummary) ? togetherSummary : {};
  const multiplayer = [
    ['Matches created (all)',match.all_matches??'—'],
    ['Organic matches',match.organic_matches??'—'],
    ['Organic matches with both players moving',match.organic_both_played??'—'],
    ['Organic completed matches',match.organic_completed??'—'],
    ['Organic moves',match.organic_moves??'—'],
    ['Avg organic opponent turn delay',match.organic_turn_delay_minutes==null?'—':match.organic_turn_delay_minutes+' min']
  ];
  // Client funnel counts explain intent and dropoff; match outcomes above
  // remain authoritative even when the sender closes the browser early.
  const labels = {
    bt_enroll:'Members enrolled',bt_challenge:'Direct challenges sent',
    bt_random:'Random-match requests',
    bt_rematch:'Rematch requests',bt_delete:'Matches deleted',bt_leave:'Members leaving'
  };
  const counts = new Map();
  for (const e of products) if (labels[e.kind]) counts.set(e.kind,(counts.get(e.kind)||0)+1);
  for (const [kind,label] of Object.entries(labels)) multiplayer.push([label,counts.get(kind)||0]);
  rankedChart('#engagement-together-chart', [
    {label:'Matches started',count:match.organic_matches},
    {label:'Both players moved',count:match.organic_both_played},
    {label:'Matches completed',count:match.organic_completed}
  ].filter(r => r.count != null),r=>r.label,r=>r.count);
  table('#engagement-together',['Measure','Value'],multiplayer, 'Together totals are unavailable.');
  const sentiment = [['Responses',data.survey.responses],
    ['Positive (4 or 5)',data.survey.positive],
    ['Positive share',percentText(data.survey.positive,data.survey.responses)]];
  donut('#engagement-feedback-chart', [{id:'Positive (4–5)',count:data.survey.positive},{id:'Other ratings',count:Math.max(0,data.survey.responses-data.survey.positive)}],r=>r.id,r=>r.count);
  table('#engagement-feedback',['Measure','Value'],sentiment, 'No ratings in this selection.');
}

// Every status write goes through one helper so the queue row and the counts
// always speak the same words about the same note.
async function saveFeedbackStatus(row, status, reply) {
  const owner = getSession()?.user?.id;
  const note = String(reply || '').trim() || null;
  if (status === 'declined' && !note) throw new Error('Add a reason before declining.');
  const session = await freshSession();
  if (!owner || session?.user?.id !== owner) throw new Error('Account changed. Reload this page.');
  if (!session?.access_token) throw new Error('Sign in again.');
  await request('/rest/v1/rpc/set_feedback_status', { method: 'POST', token: session.access_token,
    body: { p_id: row.id, p_status: status, p_note: note, p_roadmap_title: row.roadmap_title || null } });
  for (const item of [row, ...adminFeedbackRows, ...feedbackRows]) {
    if (item.id === row.id) Object.assign(item, { status, status_note: note });
  }
  return { status, note };
}

function feedbackAssignmentEditor(row) {
  const group = el('fieldset'); group.className = 'feedback-assignment-editor';
  group.append(el('legend','Manually assign this note (optional)'));
  for (const [creator,name] of Object.entries(creatorNames)) {
    const label = el('label'), check = el('input');
    check.type = 'checkbox'; check.value = creator;
    check.checked = feedbackAssignments.get(row.id)?.has(creator) || false;
    label.append(check, document.createTextNode(name)); group.append(label);
    check.onchange = async () => {
      const assigned = check.checked, owner = getSession()?.user?.id;
      check.disabled = true;
      try {
        const session = await freshSession();
        if (!owner || session?.user?.id !== owner || !session.access_token) throw new Error('Sign in again.');
        await request('/rest/v1/rpc/set_feedback_assignee_v1',{method:'POST',token:session.access_token,
          body:{p_id:row.id,p_creator:creator,p_assigned:assigned}});
        if (getSession()?.user?.id !== owner) return;
        const current = feedbackAssignments.get(row.id) || new Set();
        if (assigned) current.add(creator); else current.delete(creator);
        feedbackAssignments.set(row.id,current);
        const notice = $('#admin-feedback-status');
        if (notice) notice.textContent = assigned ? 'Assigned to '+name+'.' : 'Manual assignment to '+name+' removed.';
        if (!$('#feedback-view')?.hidden) applyAdminFeedbackFilters({ quiet: true });
      } catch (error) {
        check.checked = !assigned;
        const notice = $('#admin-feedback-status');
        if (notice) notice.textContent = error.message || 'Could not save assignment.';
      } finally { check.disabled = false; }
    };
  }
  return group;
}
// "Not addressed" is the working queue: everything a note can be except
// released and declined. It deliberately ignores whether the thing was really
// built or only marked as shipped, so a note that was closed too early still
// shows up until its status says released or declined. A bare star rating is
// "noted" (read, nothing to build) and is not outstanding work either.
const UNADDRESSED = row => !['released', 'declined', 'noted'].includes(row.status);

// ── Feedback inbox ──────────────────────────────────────────────────────────
// A work queue, not an archive. Notes nobody has answered come first, oldest
// first, because those have waited longest; answered notes follow, newest
// first. The count buttons are also the filters, so the number and the list
// cannot disagree. Rows stay in the page and are shown or hidden in place,
// which keeps the scroll position while the owner works down the queue.
const feedbackStatusOf = row => row.status || 'under_consideration';
const feedbackReplyOf = row => String(row.status_note || '').trim();
const feedbackNeedsReply = row => UNADDRESSED(row) && !feedbackReplyOf(row);
const feedbackAgeDays = iso => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
function feedbackAgeLabel(row) {
  const days = feedbackAgeDays(row.created_at);
  return days === 0 ? 'Today' : days === 1 ? '1 day old' : days + ' days old';
}
const FEEDBACK_FILTERS = () => [
  ['unaddressed', 'Outstanding'],
  ['needs_reply', 'Needs reply'],
  ...Object.entries(FEEDBACK_STATES),
  ['all', 'All notes']
];
let feedbackRowNodes = new Map(), feedbackSearchTimer = 0;

function feedbackFilterMatches(row, filter) {
  if (!filter || filter === 'all') return true;
  if (filter === 'unaddressed') return UNADDRESSED(row);
  if (filter === 'needs_reply') return feedbackNeedsReply(row);
  return feedbackStatusOf(row) === filter;
}

function syncFeedbackSummary() {
  const box = $('#admin-feedback-summary');
  if (!box) return;
  const total = adminFeedbackRows.length;
  const counts = new Map();
  let outstanding = 0, needsReply = 0, old = 0;
  for (const row of adminFeedbackRows) {
    const status = feedbackStatusOf(row);
    counts.set(status, (counts.get(status) || 0) + 1);
    if (UNADDRESSED(row)) {
      outstanding++;
      if (feedbackAgeDays(row.created_at) >= 7) old++;
    }
    if (feedbackNeedsReply(row)) needsReply++;
  }
  const filter = $('#admin-feedback-filter')?.value || 'unaddressed';
  box.replaceChildren(...FEEDBACK_FILTERS().map(([value, label]) => {
    const count = value === 'unaddressed' ? outstanding
      : value === 'needs_reply' ? needsReply
      : value === 'all' ? total : (counts.get(value) || 0);
    const button = el('button');
    button.type = 'button'; button.className = 'feedback-count'; button.dataset.status = value;
    button.append(el('strong', String(count)), el('span', label));
    button.setAttribute('aria-pressed', String(filter === value));
    button.title = count + ' ' + label.toLowerCase() + ' — show only these';
    button.onclick = () => {
      const select = $('#admin-feedback-filter');
      if (select) select.value = value;
      applyAdminFeedbackFilters();
    };
    return button;
  }));
  const headline = $('#admin-feedback-headline');
  if (headline) {
    headline.textContent = !total ? 'No notes yet.'
      : outstanding + ' of ' + total + ' notes still need work'
        + (needsReply ? ', ' + needsReply + ' with no reply yet' : '')
        + (old ? ', ' + old + ' older than a week' : '') + '.';
  }
}

function fillFeedbackGameFilter() {
  const select = $('#admin-feedback-game');
  if (!select) return;
  const current = select.value;
  const games = [...new Set(adminFeedbackRows.map(row => row.game).filter(Boolean))]
    .sort((a, b) => (names[a] || a).localeCompare(names[b] || b));
  select.replaceChildren(new Option('All games', ''),
    ...games.map(slug => new Option(names[slug] || slug, slug)));
  select.value = games.includes(current) ? current : '';
}

// Show or hide the rows already in the page. Nothing is re-fetched and no row
// is rebuilt, so typing in the search box never loses an open reply draft.
function applyAdminFeedbackFilters(options = {}) {
  if (!$('#admin-feedback-list')) return;
  const filter = $('#admin-feedback-filter')?.value || 'all';
  const assignee = $('#admin-feedback-assignee')?.value || '';
  const game = $('#admin-feedback-game')?.value || '';
  const query = ($('#admin-feedback-search')?.value || '').trim().toLowerCase();
  let shown = 0;
  for (const row of adminFeedbackRows) {
    const tr = feedbackRowNodes.get(row.id);
    if (!tr) continue;
    const assigned = feedbackAssignments.get(row.id) || new Set();
    const assigneeMatch = !assignee || (assignee === 'unassigned' ? !assigned.size : assigned.has(assignee));
    const visible = feedbackFilterMatches(row, filter) && assigneeMatch &&
      (!game || row.game === game) && (!query || (tr.dataset.search || '').includes(query));
    tr.hidden = !visible;
    if (visible) shown++;
  }
  const empty = $('#admin-feedback-empty');
  if (empty) {
    empty.textContent = shown ? '' : 'No matching feedback.';
    empty.hidden = shown > 0;
  }
  for (const button of document.querySelectorAll('#admin-feedback-summary [data-status]')) {
    button.setAttribute('aria-pressed', String(button.dataset.status === filter));
  }
  if (!options.quiet && adminFeedbackRows.length) {
    const note = $('#admin-feedback-status');
    if (note) note.textContent = shown + ' of ' + adminFeedbackRows.length + ' notes shown.';
  }
}

function feedbackQueueRow(row) {
  const tr = el('tr');
  tr.dataset.id = row.id;
  tr.dataset.search = [row.handle, row.user_id, row.game, names[row.game], row.body, row.status_note]
    .filter(Boolean).join(' ').toLowerCase();
  const playerName = row.user_id
    ? (handles[row.user_id] || row.handle || row.user_id.slice(0, 8))
    : (row.handle || 'Guest');
  const waiting = el('td');
  const age = el('div', feedbackAgeLabel(row));
  age.className = 'feedback-age';
  if (UNADDRESSED(row) && feedbackAgeDays(row.created_at) >= 7) age.classList.add('is-old');
  const pill = el('span', FEEDBACK_STATES[feedbackStatusOf(row)] || 'Outstanding');
  pill.className = 'feedback-pill';
  waiting.append(el('div', dateTime(row.created_at)), age, pill);

  const player = el('td', playerName);
  const game = el('td', row.game ? (names[row.game] || row.game) : '—');

  const feedback = el('td');
  feedback.append(el('div', row.body || ''), feedbackAssignmentEditor(row));

  const controls = el('td');
  const editor = el('div'); editor.className = 'feedback-status-editor';
  const select = el('select'); select.setAttribute('aria-label', 'Status for this note');
  for (const [value, label] of Object.entries(FEEDBACK_STATES)) select.append(new Option(label, value));
  select.value = feedbackStatusOf(row);
  const reply = el('textarea'); reply.rows = 3; reply.maxLength = 500;
  reply.placeholder = 'Reply the player will read'; reply.setAttribute('aria-label', 'Reply to this player');
  reply.value = row.status_note || '';
  const saved = el('span'); saved.className = 'feedback-saved';
  saved.setAttribute('role', 'status'); saved.setAttribute('aria-live', 'polite');
  let busy = false;
  async function commit(status, message) {
    if (busy) return false;
    busy = true;
    select.disabled = reply.disabled = true;
    const notice = $('#admin-feedback-status');
    try {
      const result = await saveFeedbackStatus(row, status, reply.value);
      select.value = result.status;
      reply.value = result.note || '';
      pill.textContent = FEEDBACK_STATES[result.status] || 'Outstanding';
      const overdue = UNADDRESSED(row) && feedbackAgeDays(row.created_at) >= 7;
      age.classList.toggle('is-old', overdue);
      saved.textContent = message + '.';
      if (notice) notice.textContent = message + '.';
      syncFeedbackSummary();
      applyAdminFeedbackFilters({ quiet: true });
      return true;
    } catch (error) {
      select.value = feedbackStatusOf(row);
      saved.textContent = '';
      if (notice) notice.textContent = error.message || 'Could not save feedback.';
      return false;
    } finally {
      busy = false;
      select.disabled = reply.disabled = false;
    }
  }
  select.onchange = () => { void commit(select.value, 'Status saved'); };
  const rowOfButtons = el('div'); rowOfButtons.className = 'feedback-reply-actions';
  rowOfButtons.append(
    action('Save reply', () => void commit(feedbackStatusOf(row), 'Reply saved')),
    action('Reply + planned', () => void commit('planned', 'Reply saved and marked planned')),
    action('Reply + released', () => void commit('released', 'Reply saved and marked released')),
    action('Reply + declined', () => void commit('declined', 'Reply saved and marked declined')),
    action('Delete', () => void deleteFeedback(row))
  );
  editor.append(select, reply, rowOfButtons, saved);
  controls.append(editor);
  tr.append(waiting, player, game, feedback, controls);
  return tr;
}

function feedbackQueueOrder(a, b) {
  const aOpen = UNADDRESSED(a), bOpen = UNADDRESSED(b);
  if (aOpen !== bOpen) return aOpen ? -1 : 1;
  const aAt = new Date(a.created_at).getTime(), bAt = new Date(b.created_at).getTime();
  return aOpen ? aAt - bAt : bAt - aAt;
}

function renderAdminFeedback() {
  const list = $('#admin-feedback-list');
  if (!list) return;
  feedbackRowNodes = new Map();
  fillFeedbackGameFilter();
  const wrapper = el('div'); wrapper.className = 'analytics-table-wrap';
  const table = el('table'), thead = el('thead'), head = el('tr'), body = el('tbody');
  for (const label of ['Waiting', 'Player', 'Game', 'Feedback / manual assignment', 'Status / reply']) {
    const th = el('th', label); th.scope = 'col'; head.append(th);
  }
  thead.append(head); table.append(thead, body); wrapper.append(table);
  for (const row of [...adminFeedbackRows].sort(feedbackQueueOrder)) {
    const tr = feedbackQueueRow(row);
    feedbackRowNodes.set(row.id, tr);
    body.append(tr);
  }
  const empty = el('p'); empty.id = 'admin-feedback-empty'; empty.className = 'analytics-note';
  list.replaceChildren(wrapper, empty);
  syncFeedbackSummary();
  applyAdminFeedbackFilters({ quiet: true });
}
async function loadAdminFeedback() {
  const seq = ++adminFeedbackEpoch, owner = getSession()?.user?.id;
  const notice = $('#admin-feedback-status'), refresh = $('#admin-feedback-refresh');
  refresh.disabled = true;
  notice.textContent = 'Loading feedback...';
  adminFeedbackRows = []; feedbackAssignments = new Map();
  $('#admin-feedback-summary').replaceChildren();
  $('#admin-feedback-headline').replaceChildren();
  $('#admin-feedback-list').replaceChildren();
  try {
    const session = await freshSession();
    if (!owner || session?.user?.id !== owner || !session.access_token) throw new Error('Sign in again.');
    const options = { token: session.access_token };
    const membership = await request('/rest/v1/analytics_admins?select=user_id&user_id=eq.' + encodeURIComponent(owner), options);
    if (!membership?.length) throw new Error('Admin access required.');
    const rows = [];
    for (let offset = 0; ; offset += 100) {
      const batch = await request('/rest/v1/feedback_entries?select=id,created_at,user_id,handle,game,body,status,status_note,roadmap_title&kind=eq.note&order=created_at.desc,id.desc&limit=100&offset=' + offset, options);
      if (seq !== adminFeedbackEpoch || getSession()?.user?.id !== owner) return;
      rows.push(...batch);
      if (batch.length < 100) break;
    }
    const assignments = await request('/rest/v1/rpc/admin_feedback_assignments_v1',{...options,method:'POST',body:{}});
    if (seq !== adminFeedbackEpoch || getSession()?.user?.id !== owner) return;
    feedbackAssignments = new Map();
    for (const item of assignments) {
      if (!feedbackAssignments.has(item.feedback_id)) feedbackAssignments.set(item.feedback_id,new Set());
      feedbackAssignments.get(item.feedback_id).add(item.creator);
    }
    adminFeedbackRows = rows;
    renderAdminFeedback();
    const outstanding = rows.filter(UNADDRESSED).length;
    notice.textContent = rows.length + ' notes loaded · ' + outstanding + ' outstanding.';
  } catch (error) {
    if (seq !== adminFeedbackEpoch) return;
    adminFeedbackRows = [];
    $('#admin-feedback-summary').replaceChildren();
    $('#admin-feedback-headline').replaceChildren();
    $('#admin-feedback-list').replaceChildren();
    notice.textContent = error.message || 'Could not load feedback.';
  } finally { if (seq === adminFeedbackEpoch) refresh.disabled = false; }
}
$('#admin-feedback-filter').replaceChildren(...FEEDBACK_FILTERS().map(([value, label]) => new Option(label, value)));
// The queue opens on outstanding work, which is the reason to open it at all.
$('#admin-feedback-filter').value = 'unaddressed';
$('#admin-feedback-filter').onchange = () => applyAdminFeedbackFilters();
$('#admin-feedback-search')?.addEventListener('input', () => {
  clearTimeout(feedbackSearchTimer);
  feedbackSearchTimer = setTimeout(() => applyAdminFeedbackFilters({ quiet: true }), 120);
});
$('#admin-feedback-game')?.addEventListener('change', () => applyAdminFeedbackFilters());
for (const [value,label] of Object.entries(creatorNames)) $('#admin-feedback-assignee').append(new Option(label,value));
$('#admin-feedback-assignee').onchange = () => applyAdminFeedbackFilters();
$('#admin-feedback-refresh').onclick = () => void loadAdminFeedback();

// Deletion is admin-only in the database too: the delete policy asks
// is_analytics_admin(), so this button cannot remove a row for anyone else.
async function deleteFeedback(row) {
  if (!(await BoredDialogs.confirm('Delete this feedback? This cannot be undone.'))) return;
  try {
    const session = await freshSession();
    if (!session?.access_token) throw new Error('Sign in again to delete feedback.');
    await request('/rest/v1/feedback_entries?id=eq.' + encodeURIComponent(row.id), {
      method: 'DELETE', token: session.access_token
    });
    feedbackRows = feedbackRows.filter(item => item.id !== row.id);
    adminFeedbackRows = adminFeedbackRows.filter(item => item.id !== row.id);
    feedbackRowNodes.get(row.id)?.remove();
    feedbackRowNodes.delete(row.id);
    if (!$('#feedback-view')?.hidden) { syncFeedbackSummary(); applyAdminFeedbackFilters({ quiet: true }); }
    render();
    $('#status').textContent = 'Feedback deleted.';
  } catch (error) {
    $('#status').textContent = error.message || 'Could not delete that feedback.';
  }
}

/** Flight-specific aggregates use the same admin-protected events as Bored.
 * A sortie is a session ID, not a raw event count. */
function renderF14(rows) {
  const chosen = $('#game').value;
  $('#f14-section').hidden = chosen !== 'f-14';
  if ($('#f14-section').hidden) return;
  const sessions = new Map();
  for (const e of rows) {
    if (e.game !== 'f-14') continue;
    if (!sessions.has(e.session_id)) sessions.set(e.session_id, {
      mode: 'Unknown', aircraft: 'Unknown', active: 0, visible: 0, interacted: false,
      finished: false, outcome: 'Unfinished', kills: 0
    });
    const s = sessions.get(e.session_id), d = e.details || {};
    s.active += e.active_ms || 0;
    s.visible += e.visible_ms || 0;
    if (typeof d.mode === 'string') s.mode = d.mode;
    if (typeof d.aircraft === 'string') s.aircraft = d.aircraft;
    if (Number.isFinite(d.kills)) s.kills = Math.max(s.kills, d.kills);
    if (e.kind === 'end') {
      s.finished = true;
      s.outcome = ({
        success: 'Mission success', failure: 'Mission failure',
        crash: 'Crashed', recovered: 'Recovered'
      })[d.outcome] || 'Quit / unfinished';
    }
  }
  const flights = [...sessions.values()];
  const active = flights.reduce((sum, s) => sum + s.active, 0);
  const engaged = flights.filter(s => s.active >= 60000).length;
  const recovered = flights.filter(s => s.outcome === 'Recovered').length;
  const successes = flights.filter(s => s.outcome === 'Mission success').length;
  const crashes = flights.filter(s => s.outcome === 'Crashed').length;
  const stats = [
    ['Sorties', flights.length], ['Active flight time', duration(active)],
    ['Engaged sorties', engaged], ['Mission victories', successes],
    ['Recoveries', recovered], ['Crashes', crashes]
  ];
  $('#f14-totals').replaceChildren(...stats.map(([label,value]) => {
    const n = el('div'); n.className = 'analytics-stat';
    n.append(el('strong', value), el('span', label)); return n;
  }));
  const group = field => {
    const map = new Map();
    for (const s of flights) {
      const key = s[field];
      if (!map.has(key)) map.set(key, { id: key, count: 0, active: 0 });
      const g = map.get(key); g.count++; g.active += s.active;
    }
    return [...map.values()].sort((a,b) => b.count-a.count || b.active-a.active);
  };
  donut('#f14-modes', group('mode'), s => s.id, s => s.count);
  donut('#f14-aircraft', group('aircraft'), s => s.id, s => s.count);
  donut('#f14-outcomes', group('outcome'), s => s.id, s => s.count);
}
// The Users tab is an account roster, not a dated report: its totals are
// all-time, its rows are every non-staff profile, and its one action is the
// name-change hold that the player sees the next time they open Bored.
let accountBans = null;
function renderUsers() {
  const host = $('#user-totals');
  if (!host) return;
  const users = Array.isArray(usersSummary?.users) ? usersSummary.users : null;
  if (!users) {
    host.replaceChildren(el('p', 'User accounts are unavailable.'));
    $('#users-table').replaceChildren(el('p', 'No user accounts loaded.'));
    const count = $('#user-count'); if (count) count.textContent = 'Accounts are unavailable.';
    const label = $('#user-page-label'); if (label) label.textContent = '';
    return;
  }
  const totals = usersSummary.totals || {};
  const stats = [
    ['Total accounts', Number(totals.users || 0).toLocaleString(), 'Player accounts, staff left out'],
    ['New · 7 days', Number(totals.new_7d || 0).toLocaleString(), 'Accounts created in the last 7 days'],
    ['New · 30 days', Number(totals.new_30d || 0).toLocaleString(), 'Accounts created in the last 30 days'],
    ['Active · 7 days', Number(totals.active_7d || 0).toLocaleString(), 'Accounts that played in the last 7 days'],
    ['Tracked browsers', Number(totals.tracked_browsers || 0).toLocaleString(), 'Browser IDs, not people or accounts'],
    ['Name changes required', Number(totals.name_change_pending || 0).toLocaleString(), 'Accounts asked to pick a new name'],
    ['Account bans', (accountBans?.size ?? 0).toLocaleString(), 'Accounts blocked from leaderboards']
  ];
  renderStats('#user-totals', stats);
  const query = ($('#user-search')?.value || '').trim().toLowerCase();
  const filter = $('#user-filter')?.value || '';
  const matching = users.filter(user => {
    if (query && ![user.handle, user.email, user.id].filter(Boolean).join(' ').toLowerCase().includes(query)) return false;
    if (filter === 'banned' && !(accountBans && accountBans.has(user.id))) return false;
    if (filter === 'name_hold' && !user.name_change_required) return false;
    return true;
  });
  const pages = Math.max(1, Math.ceil(matching.length / USER_PAGE_SIZE));
  userPage = Math.min(userPage, pages - 1);
  const start = userPage * USER_PAGE_SIZE;
  const shown = matching.slice(start, start + USER_PAGE_SIZE);
  // Newest account first; the RPC already orders rows that way.
  table('#users-table', ['Account','Email','Joined','Last seen','Sessions','Play time','Games','Name','','Account ban',''], shown.map(user => [
    user.handle || '—',
    user.email || '—',
    user.created_at ? dateTime(user.created_at) : '—',
    user.last_seen ? dateTime(user.last_seen)
      : user.last_sign_in_at ? 'Signed in ' + dateTime(user.last_sign_in_at) : 'Never',
    Number(user.sessions) || 0,
    duration(Number(user.active_ms) || 0),
    Number(user.games) || 0,
    user.name_change_required ? 'Change required' : 'OK',
    action(user.name_change_required ? 'Release requirement' : 'Require name change',
      () => void setNameRequirement(user, !user.name_change_required)),
    accountBans === null ? 'Unavailable' : accountBans.has(user.id) ? 'Banned from leaderboards' : 'OK',
    accountBans === null ? '—' : action(accountBans.has(user.id) ? 'Lift account ban' : 'Account ban',
      () => void setAccountBan(user, !accountBans.has(user.id)))
  ]), users.length ? 'No accounts match these filters.' : 'No accounts yet.');
  const count = $('#user-count');
  if (count) count.textContent = matching.length
    ? 'Showing ' + (start + 1) + '–' + (start + shown.length) + ' of ' + matching.length + ' accounts (' + users.length + ' total).'
    : 'No accounts match (' + users.length + ' total).';
  const label = $('#user-page-label'); if (label) label.textContent = (userPage + 1) + ' / ' + pages;
  const previous = $('#user-previous'), next = $('#user-next');
  if (previous) previous.disabled = userPage === 0;
  if (next) next.disabled = userPage + 1 >= pages;
}

async function loadUsers() {
  try {
    usersSummary = await request('/rest/v1/rpc/analytics_users_v1', { method: 'POST', body: {} });
  } catch {
    usersSummary = null;
  }
  try {
    const rows = await request('/rest/v1/rpc/admin_account_bans', { method: 'POST', body: {} });
    accountBans = Array.isArray(rows) ? new Set(rows.map(row => row.user_id)) : null;
  } catch { accountBans = null; }
  renderUsers();
  renderTotals();
}

async function setAccountBan(user, banned) {
  const name = user.handle || 'this account';
  if (!(await BoredDialogs.confirm(banned
    ? 'Account ban for ' + name + '? Existing scores will be hidden, not deleted. New leaderboard submissions will be blocked; personal progress and the account stay available.'
    : 'Lift the account ban for ' + name + '? Existing scores will become public again.'))) return;
  try {
    const session = await freshSession();
    if (!session?.access_token) throw new Error('Sign in again to update that account.');
    await request('/rest/v1/rpc/admin_set_account_ban', {
      method: 'POST', token: session.access_token, body: { p_user: user.id, p_banned: banned }
    });
    $('#status').textContent = (banned ? 'Account banned from leaderboards: ' : 'Account ban lifted: ') + name;
    await loadUsers();
  } catch (error) { $('#status').textContent = error.message || 'Could not update account ban.'; }
}

async function setNameRequirement(user, required) {
  if (required && !(await BoredDialogs.confirm('Ask ' + (user.handle || 'this account') +
    ' to pick a new name? They will be prompted the next time they open Bored.'))) return;
  try {
    const session = await freshSession();
    if (!session?.access_token) throw new Error('Sign in again to update that account.');
    await request('/rest/v1/rpc/admin_set_name_change', {
      method: 'POST', body: { p_user: user.id, p_required: required }
    });
    $('#status').textContent = (required ? 'Name change required for ' : 'Name change requirement lifted for ') +
      (user.handle || user.email || 'that account') + '.';
    await loadUsers();
  } catch (error) {
    $('#status').textContent = error.message || 'Could not update that account.';
  }
}

// Invite totals come from one admin-only aggregate over invite_codes and
// recruits; the raw tables are readable by no client role at all.
function renderInvitesView() {
  const host = $('#invite-totals');
  if (!host) return;
  const data = inviteSummary;
  if (!data || typeof data !== 'object') {
    host.replaceChildren(el('p', 'Invite totals are unavailable.'));
    for (const id of ['#invite-day-chart','#invite-table','#invite-recruiters'])
      $(id)?.replaceChildren(el('p', 'No invite data available.'));
    return;
  }
  const number = value => Number(value) || 0;
  const issued = number(data.codes_total), redeemed = number(data.codes_redeemed_total);
  const stats = [
    ['Codes issued', issued], ['Codes redeemed', redeemed],
    ['Redemption rate', issued ? Math.round(redeemed * 100 / issued) + '%' : '—'],
    ['Pending recruits', number(data.pending_total)], ['Credited recruits', number(data.credited_total)],
    ['Redeemed in range', number(data.redemptions)]
  ];
  host.replaceChildren(...stats.map(([label, value]) => {
    const n = el('div'); n.className = 'analytics-stat';
    n.append(el('strong', typeof value === 'number' ? value.toLocaleString() : value), el('span', label)); return n;
  }));
  const days = Array.isArray(data.days) ? data.days : [];
  stackedDays('#invite-day-chart', days, d => d.day, d => d.redemptions, d => d.credited, ['Redeemed','Credited']);
  table('#invite-table', ['Detroit date','Codes issued','Redeemed','Credited'],
    days.map(d => [d.day, d.issued, d.redemptions, d.credited]));
  const recruiters = Array.isArray(data.recruiters) ? data.recruiters : [];
  table('#invite-recruiters', ['Recruiter','Credited','Pending'],
    recruiters.map(r => [r.handle, r.credited, r.pending]));
}
function selectedEvents(list) {
  const selected = $('#person').value;
  return list.filter(e => !selected || (selected === 'guest' ? !e.user_id : e.user_id === selected));
}
function accountsInRange(range, selected) {
  if (!range || !Array.isArray(usersSummary?.users)) return 0;
  return usersSummary.users.filter(user => {
    if (!['', 'guest'].includes(selected || '') && user.id !== selected) return false;
    if (selected === 'guest') return false;
    const joined = Date.parse(user.created_at || '');
    return Number.isFinite(joined) && joined >= +range.start && joined < +range.end;
  }).length;
}
// The Overview totals always use the selected range. Today's numbers stay in
// one clearly labelled block so they cannot be mistaken for range totals.
function renderTotals() {
  if (!report) return;
  const selected = $('#person').value;
  const rows = selectedEvents(events);
  const t = report.totals, pt = previousReport?.totals || null;
  const newAccounts = accountsInRange(currentRange, selected);
  const newPrevious = accountsInRange(previousRange, selected);
  renderStats('#totals', [
    ['Active play time', duration(t.active), changeNote(t.active, pt?.active), 'Time with the game visible and focused, the menu closed, and input in the last minute.'],
    ['Visible time', duration(t.visible), changeNote(t.visible, pt?.visible), 'Time with the game visible. Includes idle time.'],
    ['Sessions', Number(t.sessions || 0).toLocaleString(), changeNote(t.sessions, pt?.sessions), 'Sessions in the selected date range and filters.'],
    ['Signed-in players', Number(t.accounts || 0).toLocaleString(), changeNote(t.accounts, pt?.accounts), 'Signed-in accounts with at least one recorded event.'],
    ['Guest sessions', Number(t.guests || 0).toLocaleString(), changeNote(t.guests, pt?.guests), 'Sessions with no signed-in account. This counts sessions, not people.'],
    ['New accounts', newAccounts.toLocaleString(), changeNote(newAccounts, newPrevious), 'Accounts created in the selected date range. This follows signup date, not game play.'],
    ['Errors', Number(t.errors || 0).toLocaleString(), changeNote(t.errors, pt?.errors), 'Recorded game errors in this selection.']
  ]);
  const today = detroitDay(new Date());
  const includesToday = !currentRange || (currentRange.from <= today && today <= currentRange.through);
  const todaySection = $('#today-section');
  if (todaySection) todaySection.hidden = !includesToday;
  const todayRows = rows.filter(e => detroitDay(new Date(e.received_at)) === today);
  const browsersToday = new Set(todayRows.map(e => e.visitor_id).filter(Boolean)).size;
  const usersToday = new Set(todayRows.map(e => e.user_id).filter(Boolean)).size;
  const newUsersToday = Number(usersSummary?.totals?.new_today) || 0;
  renderStats('#today-totals', [
    ['Tracked browsers today', browsersToday.toLocaleString(), 'Browser IDs, not people', 'Browser IDs with at least one event today.'],
    ['New accounts today', newUsersToday.toLocaleString(), 'All games', 'Accounts created today.'],
    ['Signed-in players today', usersToday.toLocaleString(), 'With a recorded event today', 'Distinct signed-in accounts with at least one event today.']
  ]);
  const coverage = $('#coverage-inline');
  if (coverage && currentRange) {
    const parts = ['Showing ' + currentRange.from + ' to ' + currentRange.through + ' (' + currentRange.days + ' day' + (currentRange.days === 1 ? '' : 's') + ', Detroit time).'];
    if (previousRange) parts.push('Compared with ' + previousRange.from + ' to ' + previousRange.through + '.');
    if (eventsCapped) parts.push('Detailed events reached the 20,000 cap. Narrow the date range for exact session totals.');
    if (comparisonCapped) parts.push('The comparison range reached the 20,000 cap.');
    coverage.textContent = parts.join(' ');
  }
}
function render() {
  const rows = selectedEvents(events);
  report = summarizeEvents(rows, handles);
  previousReport = previousRange ? summarizeEvents(selectedEvents(previousEvents), handles) : null;
  renderTotals();
  bars('#day-chart', report.days, r => r.id);
  donut('#source-chart', report.sources, r => r.id, r => r.active, duration);
  table('#source-table', ['Source','Sessions','Signed-in accounts','Active play'],
    report.sources.map(r => [r.id, r.sessions, r.users.size, duration(r.active)]), 'No source recorded in this selection.');
  donut('#device-chart', report.devices, r => r.id, r => r.active, duration);
  donut('#embed-chart', report.embeds, r => r.id, r => r.active, duration);
  donut('#mode-chart', report.modes, r => r.id, r => r.active, duration);
  const maxHour = Math.max(1, ...report.hours.map(h => h.active));
  $('#hour-chart').replaceChildren(...report.hours.map(h => {
    const n = el('div'); n.className = 'analytics-hour';
    n.style.backgroundColor = `rgba(69,102,83,${(h.active / maxHour * .2).toFixed(3)})`;
    n.append(el('span', h.id + ':00'), el('strong', duration(h.active))); return n;
  }));
  renderOverviewTopGames();
  renderGameplayDetail();
  renderGameDemand();
  renderFeatureUsage();
  renderCohorts();
  renderF14(rows);
  renderEngagement(rows);
  renderSessions();
  $('#export').disabled = !rows.length;
}
function errorLabel(event) {
  const d = event.details || {};
  const parts = [];
  if (typeof d.error_name === 'string' && d.error_name) parts.push(d.error_name);
  if (typeof d.error_kind === 'string' && d.error_kind) parts.push(d.error_kind);
  if (!parts.length && typeof d.code === 'string' && d.code) parts.push(d.code);
  return parts.join(' · ') || 'Unknown error';
}
function sessionTimeline(session) {
  const list = el('ol'); list.className = 'session-timeline';
  for (const event of session.events) {
    const details = event.details || {};
    let text = dateTime(event.received_at) + ' · ' + event.kind;
    if (event.active_ms || event.visible_ms) text += ' · active ' + duration(event.active_ms || 0) + ' · visible ' + duration(event.visible_ms || 0);
    if (event.kind === 'error') text += ' · ' + errorLabel(event);
    if (event.kind === 'end' && details.reason) text += ' · ' + details.reason;
    const score = details.best_score || details.score;
    if (score > 0) text += ' · score ' + score;
    list.append(el('li', text));
  }
  return list;
}
function renderSessions() {
  $('#session-detail').hidden = true;
  const sessions = report.sessions.filter(s => !$('#errors-only').checked || s.errors);
  const errorsByGame = new Map(), errorsByType = new Map();
  for (const session of sessions) {
    if (session.errors) errorsByGame.set(session.game,(errorsByGame.get(session.game)||0)+session.errors);
    const sessionKey = session.id + ':' + (session.user || 'guest');
    for (const event of session.events) {
      if (event.kind !== 'error') continue;
      const label = errorLabel(event), key = session.game + '\u0000' + label;
      if (!errorsByType.has(key)) errorsByType.set(key, { game: session.game, label, count: 0, sessions: new Set() });
      const item = errorsByType.get(key);
      item.count++;
      item.sessions.add(sessionKey);
    }
  }
  rankedChart('#sessions-errors-chart',[...errorsByGame].map(([game,count])=>({game,count})),r=>names[r.game]||r.game,r=>r.count);
  table('#errors-table', ['Game','Error type','Errors','Affected sessions'],
    [...errorsByType.values()].sort((a, b) => b.count - a.count || (names[a.game] || a.game).localeCompare(names[b.game] || b.game)).map(item => [
      names[item.game] || item.game, item.label, item.count, item.sessions.size
    ]), 'No errors recorded in this selection.');
  const pages = Math.max(1, Math.ceil(sessions.length / PAGE_SIZE)); page = Math.min(page, pages - 1);
  const withErrors = sessions.filter(s => s.errors).length;
  $('#session-note').textContent = sessions.length + ' sessions · ' + withErrors + ' with errors (' + percentText(withErrors, sessions.length) + ') · latest first · Detroit time';
  table('#sessions-table', ['Player','Game','First received','Active','Visible','Status','Result','Device','Errors','Detail'], sessions.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map(s => [
    s.handle, names[s.game] || s.game, dateTime(s.start), duration(s.active), duration(s.visible),
    (!s.hasStart ? 'Partial · ' : '') + (s.ended ? s.events.findLast(e => e.kind === 'end')?.details?.reason || 'Ended' : 'No end received'),
    (s.latest?.details?.best_score || s.latest?.details?.score) > 0 ? String(s.latest.details.best_score || s.latest.details.score) : '—',
    (s.latest?.details?.device || '—') + (s.latest?.details?.embedded ? ' · embedded' : ' · direct'), s.errors,
    action('Inspect', () => {
      $('#session-detail').hidden = false; $('#session-detail').open = true;
      $('#session-heading').textContent = s.handle + ' · ' + (names[s.game] || s.game);
      $('#session-timeline').replaceChildren(sessionTimeline(s));
      $('#session-json').textContent = JSON.stringify(s.events, null, 2);
      $('#session-detail').scrollIntoView({ block: 'nearest' });
    })
  ]), 'No sessions in this selection.');
  $('#page-label').textContent = (page + 1) + ' / ' + pages;
  $('#previous').disabled = page === 0; $('#next').disabled = page + 1 >= pages;
}
async function fetchPlayRange(start, end, cutoff) {
  const base = '/rest/v1/play_events?select=*&received_at=gte.' + start.toISOString() + '&received_at=lt.' + end.toISOString() +
    ($('#game').value ? '&game=eq.' + encodeURIComponent($('#game').value) : '');
  const rows = []; let cursor = null, capped = false;
  // Keyset paging remains stable while new telemetry arrives; timestamps are server-owned.
  while (rows.length < MAX_EVENTS) {
    const next = cursor ? '&or=' + encodeURIComponent('(received_at.gt.' + cursor.received_at + ',and(received_at.eq.' + cursor.received_at + ',id.gt.' + cursor.id + '))') : '';
    const batch = await request(base + '&received_at=lte.' + cutoff + next + '&order=received_at.asc,id.asc&limit=1000');
    rows.push(...batch);
    if (batch.length < 1000) break;
    cursor = batch.at(-1);
    if (rows.length >= MAX_EVENTS) capped = true;
  }
  return { rows, capped };
}
async function fetchF14Range(start, end, cutoff) {
  const rows = []; let cursor = null, capped = false;
  if ($('#game').value && $('#game').value !== 'f-14') return { rows, capped };
  // Live flight telemetry lives in an isolated table and is read through the admin-only RPC.
  while (rows.length < MAX_EVENTS) {
    const batch = await request('/rest/v1/rpc/analytics_f14_events', {
      method: 'POST',
      body: {
        p_from: start.toISOString(), p_to: end.toISOString(),
        p_cutoff: cutoff, p_after_at: cursor?.received_at ?? null,
        p_after_id: cursor?.id ?? null, p_limit: 1000
      }
    });
    rows.push(...batch);
    if (batch.length < 1000) break;
    cursor = batch.at(-1);
    if (rows.length >= MAX_EVENTS) capped = true;
  }
  return { rows, capped };
}
async function load() {
  if (loading) return;
  const seq = ++epoch; let authorized = false; loading = true; $('#refresh').disabled = true; $('#export').disabled = true;
  $('#session-detail').hidden = true;
  try {
    const user = await freshSession();
    if (!user) throw new Error('Sign in to your admin account first.');
    const membership = await request('/rest/v1/analytics_admins?select=user_id&user_id=eq.' + user.user.id);
    if (!membership?.length) throw new Error('This account does not have analytics admin access.');
    authorized = true;
    announcementAdmin.init();
    $('#access').hidden = true; $('#dashboard').hidden = false; applyViewChrome();
    const start = detroitMidnight($('#from').value), end = detroitMidnight(shiftDay($('#through').value, 1));
    if (!Number.isFinite(+start) || !Number.isFinite(+end) || start >= end || end - start > 90 * 86400000) throw new Error('Choose a valid date range of at most 90 days.');
    const span = +end - +start, days = Math.round(span / 86400000);
    const previousStart = new Date(+start - span);
    currentRange = { start, end, from: $('#from').value, through: $('#through').value, days };
    previousRange = {
      start: previousStart, end: start,
      from: shiftDay($('#from').value, -days), through: shiftDay($('#from').value, -1), days
    };
    $('#status').textContent = 'Loading activity…';
    const cutoff = new Date().toISOString();
    const [currentPlay, currentFlight, previousPlay, previousFlight] = await Promise.all([
      fetchPlayRange(start, end, cutoff), fetchF14Range(start, end, cutoff),
      fetchPlayRange(previousStart, start, cutoff), fetchF14Range(previousStart, start, cutoff)
    ]);
    const loaded = currentPlay.rows, flightLoaded = currentFlight.rows;
    const previousLoaded = previousPlay.rows, previousFlightLoaded = previousFlight.rows;
    eventsCapped = Boolean(currentPlay.capped || currentFlight.capped);
    comparisonCapped = Boolean(previousPlay.capped || previousFlight.capped);
    // Feature usage and feedback do not inflate gameplay session totals.
    const [productLoaded,feedbackLoaded,authoritativeTogether,serverRollup,serverCohorts,serverPopularity,serverInvites] = await Promise.all([
      request('/rest/v1/product_events?select=*&received_at=gte.' + start.toISOString() +
        '&received_at=lt.' + end.toISOString() + '&order=received_at.asc&limit=20000'),
      request('/rest/v1/feedback_entries?select=*&created_at=gte.' + start.toISOString() +
        '&created_at=lt.' + end.toISOString() + '&order=created_at.asc&limit=20000'),
      request('/rest/v1/rpc/analytics_together_summary',{method:'POST',
        body:{p_from:start.toISOString(),p_to:end.toISOString()}}),
      request('/rest/v1/rpc/analytics_rollup_v1',{method:'POST',
        body:{p_from:start.toISOString(),p_to:end.toISOString()}}).catch(() => null),
      request('/rest/v1/rpc/analytics_retention_cohorts_v1',{method:'POST',
        body:{p_from:start.toISOString(),p_to:end.toISOString()}}).catch(() => []),
      request('/rest/v1/rpc/analytics_game_popularity_v1',{method:'POST',
        body:{p_from:start.toISOString(),p_to:end.toISOString()}}).catch(() => null),
      request('/rest/v1/rpc/analytics_invites_v1',{method:'POST',
        body:{p_from:start.toISOString(),p_to:end.toISOString()}}).catch(() => null)
    ]);
    const profiles = await request('/rest/v1/profiles?select=id,handle&order=id&limit=1000');
    // Admin accounts are staff, not players: their events never enter a report.
    const roster = await request('/rest/v1/analytics_admins?select=user_id');
    if (seq !== epoch || getSession()?.user?.id !== user.user.id) throw new Error('Account changed. Reload this page.');
    handles = Object.fromEntries(profiles.map(p => [p.id, p.handle]));
    const adminIds = roster.map(row => row.user_id);
    const cleaned = excludeAdmins([...loaded,...flightLoaded,...previousLoaded,...previousFlightLoaded,...productLoaded,...feedbackLoaded], adminIds);
    const allowed = new Set(cleaned);
    events = [...loaded,...flightLoaded].filter(e => allowed.has(e))
      .sort((a,b) => a.received_at.localeCompare(b.received_at) || a.id.localeCompare(b.id));
    previousEvents = [...previousLoaded,...previousFlightLoaded].filter(e => allowed.has(e))
      .sort((a,b) => a.received_at.localeCompare(b.received_at) || a.id.localeCompare(b.id));
    productEvents = productLoaded.filter(e => allowed.has(e) && featureEventLabel(e.kind));
    feedbackRows = feedbackLoaded.filter(e => allowed.has(e));
    togetherSummary = authoritativeTogether;
    popularitySummary = serverPopularity;
    inviteSummary = serverInvites;
    aggregateSummary = serverRollup;
    aggregateCohorts = Array.isArray(serverCohorts) ? serverCohorts : [];
    const excluded = loaded.length + flightLoaded.length - events.length;
    const previous = $('#person').value;
    $('#person').replaceChildren(new Option('All players', ''), new Option('Unidentified guests', 'guest'),
      ...[...new Set(events.map(e => e.user_id).filter(Boolean))].map(id => new Option(handles[id] || id.slice(0, 8), id)));
    $('#person').value = [...$('#person').options].some(o => o.value === previous) ? previous : '';
    page = 0; render(); renderInvitesView(); void loadUsers();
    const emptyReason = events.length ? '' : loaded.length + flightLoaded.length
      ? ' · Player report is empty because every recorded event in this selection was staff/admin activity.'
      : ' · No telemetry was received in this selection.';
    $('#status').textContent = (eventsCapped ? 'DETAILED EVENT LIMIT REACHED — Games and Retention server totals still cover the full range. Narrow the date range for exact sessions. ' : '') +
      events.length.toLocaleString() + ' player events loaded · refreshed ' + dateTime(cutoff) + emptyReason +
      (excluded ? ' · ' + excluded.toLocaleString() + ' staff/admin events recorded and excluded' : '');
  } catch (error) {
    events = []; previousEvents = []; productEvents = []; feedbackRows = []; togetherSummary = null; popularitySummary = null; aggregateSummary = null; aggregateCohorts = []; inviteSummary = null; usersSummary = null; report = null; previousReport = null; currentRange = null; previousRange = null; eventsCapped = false; comparisonCapped = false; $('#dashboard').hidden = !authorized; $('#access').hidden = authorized;
    if (authorized) { render(); applyViewChrome(); }
    $('#status').textContent = error.message || 'Could not load analytics. Try again.';
  } finally { loading = false; $('#refresh').disabled = false; }
}
const VIEW_FILTERS = {
  overview: ['date', 'game', 'player', 'export'],
  games: ['date', 'game', 'player', 'export'],
  engagement: ['date', 'game', 'player'],
  sessions: ['date', 'game', 'player', 'export'],
  invites: ['date']
};
const VIEW_SCOPES = {
  overview: 'These filters apply to every chart and table on Overview. "Today at a glance" always means today.',
  games: 'Date, game and player apply to Gameplay detail and F-14. Game demand uses the dates and covers all players and games.',
  engagement: 'Date, game and player apply to session measures and the survey. Server totals (cohorts, Together and feature use) use the dates and cover all players and games.',
  sessions: 'These filters apply to sessions and errors.',
  invites: 'Only the date range applies on Invites. All players and games are included.'
};
function applyViewChrome() {
  const allowed = VIEW_FILTERS[activeView];
  const form = $('#filters-form');
  if (form) {
    form.hidden = !allowed;
    for (const node of form.querySelectorAll('[data-filter]')) {
      node.hidden = !allowed || !allowed.includes(node.dataset.filter);
    }
  }
  const scope = $('#filter-scope');
  if (scope) {
    scope.hidden = !allowed;
    scope.textContent = allowed ? (VIEW_SCOPES[activeView] || '') : '';
  }
  const refresh = $('#refresh');
  if (refresh) refresh.hidden = $('#dashboard').hidden || !allowed;
}
function openView(name) {
  activeView = name;
  for (const tab of document.querySelectorAll('[data-view]')) {
    const active = tab.dataset.view === name;
    tab.setAttribute('aria-pressed', String(active));
    const section = $('#' + tab.dataset.view + '-view');
    if (section) section.hidden = !active;
  }
  applyViewChrome();
  if (name === 'feedback') void loadAdminFeedback();
  if (name === 'creators') void loadCreators();
  if (name === 'firebase') firebaseAdmin.init();
}
// Open on today only: the dashboard loads the smallest useful slice first, and
// both fields stay editable so any range up to the 90-day cap can be picked.
const today = detroitDay(new Date());
$('#from').value = today;
$('#through').value = today;
[...ORDER, ['poke-center', 'Poké Center']].forEach(([id, name]) => $('#game').append(new Option(name, id)));
$('#filters-form').onsubmit = event => { event.preventDefault(); void load(); };
$('#refresh').onclick = () => void load();
$('#person').onchange = () => { page = 0; render(); };
$('#errors-only').onchange = () => { page = 0; renderSessions(); };
$('#previous').onclick = () => { page--; renderSessions(); };
$('#next').onclick = () => { page++; renderSessions(); };
$('#user-search').oninput = () => { userPage = 0; renderUsers(); };
$('#user-filter').onchange = () => { userPage = 0; renderUsers(); };
$('#user-previous').onclick = () => { userPage--; renderUsers(); };
$('#user-next').onclick = () => { userPage++; renderUsers(); };
$('#open-feedback-from-engagement').onclick = () => openView('feedback');
$('#overview-games-link').onclick = () => openView('games');
for (const button of document.querySelectorAll('[data-view]')) button.onclick = () => openView(button.dataset.view);
$('#export').onclick = () => {
  const rows = selectedEvents(events);
  const url = URL.createObjectURL(new Blob([eventsCSV(rows, handles)], { type: 'text/csv;charset=utf-8' }));
  const link = el('a'); link.href = url; link.download = 'bored-activity.csv'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
};
// Clear sensitive DOM when a different tab signs out or switches account.
window.addEventListener('storage', event => { if (event.key === 'bored.session') { epoch++; creatorEpoch++; creatorLoaded = false; creatorRows = []; adminFeedbackEpoch++; adminFeedbackRows = []; feedbackAssignments = new Map(); events = []; previousEvents = []; productEvents = []; feedbackRows = []; togetherSummary = null; popularitySummary = null; aggregateSummary = null; aggregateCohorts = []; inviteSummary = null; usersSummary = null; report = null; previousReport = null; currentRange = null; previousRange = null; $('#dashboard').replaceChildren(); $('#dashboard').hidden = true; $('#status').textContent = 'Account changed. Reload to check access again.'; } });
openView('overview');
void load();
