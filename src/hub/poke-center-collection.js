// The Poké Center's Collection and Quests tabs (src/hub/poke-center.js draws the page around them).
//
// Collection is the Collector that used to live in Poké TD (Poké Gacha): token pulls, dust, extras, the Full Dex
// with its filters and detail panel, the sets, the dust shop and the pull history. Every action goes through the
// same door Poké TD used, parent.__boredGacha (gachaBridge in src/hub/gacha.js): the same functions, costs, odds
// and ledger entries, and each write claims any trophy it meets, as before. Trades stay in Poké TD for now: they
// talk to the server through its own screen.
//
// Quests is Poké TD's quest board: Daily, Weekly, Starter and Trophies, with their reset clocks, read from the
// same ledger (tdState, gachaState, walletTrophyList). Missions and trophies pay themselves when done, as they
// always have; the one claim on the board is the daily login, through the same bridge call Poké TD makes when it
// opens (claimLogin, once a day by its ledger id). Pokédoku's dailies are listed with the Daily missions.
import { DOKU_MODES, DOKU, CHIPS } from './rewards.js';
import { STARTER_MISSIONS, LOGIN, mon, colTier, collectorSets, COLLECTOR, COL_TIERS, RARITY_PITY, SHINY_ODDS } from './gacha.js';
import { DAILY_REWARD, DAILY_ALL, WEEKLY_REWARD, WEEKLY_ALL } from './td.js';
import { DEX, DEX_TYPES } from './gacha-dex.js';
import { pixelScale } from './buddy-picture.js';
import { spLookFor } from './sp-looks.js';

const SPRITES = './games/content/pokedoku/sprites/';
const GENS = [[1, 151], [152, 251], [252, 386], [387, 493], [494, 649], [650, 721], [722, 809], [810, 905], [906, 1025]];
const TIER_PAY = { S: { plus: 1 }, M: { premium: 1 }, B: { gold: 1 } };
const DOKU_NAMES = { doku: 'Pokédoku daily', inverse: 'Inverse Doku daily', shiny: 'Shiny Hunt daily' };
const CURRENCY = { coins: ['coin', 'coins'], waves: ['wave', 'waves'], regular: ['Regular', 'Regular'], plus: ['Plus', 'Plus'], premium: ['Premium', 'Premium'],
  gold: ['Gold', 'Gold'], shards: ['shard', 'shards'], chips: ['token', 'tokens'], dust: ['dust', 'dust'] };
const fmt = n => Number(n).toLocaleString('en-US');
/** A grant as words: { coins: 50, waves: 5 } -> "50 coins · 5 waves". */
export const rewardText = grant => Object.entries(grant || {}).map(([k, n]) => fmt(n) + ' ' + (CURRENCY[k] ? CURRENCY[k][n === 1 ? 0 : 1] : k)).join(' · ');

// Daily things reset at midnight in Detroit, weekly ones at midnight starting Monday (Poké TD's resetIn).
export function resetIn(weekly, now = new Date()) {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hourCycle: 'h23', weekday: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(now).map(x => [x.type, x.value]));
    const left = (24 * 3600 - (Number(p.hour) * 3600 + Number(p.minute) * 60 + Number(p.second))) * 1000;
    const dow = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday);
    return left + (weekly ? (6 - dow) * 86400000 : 0);
  } catch { return 0; }
}
const clockText = ms => { const m = Math.max(1, Math.ceil(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60); return d ? d + 'd ' + h + 'h' : h ? h + 'h ' + (m % 60) + 'm' : (m % 60) + 'm'; };

/**
 * Every quest row, by sub-tab: { id, group, label, have, need, reward, done, game, claim?, note? }. The same
 * missions, progress and rewards Poké TD's board showed (its questItems and trophyItems), plus Pokédoku's dailies.
 * `p` is readPokeProgress(): gachaState, td (tdState), trophyList, doku.
 */
export function questRows(p) {
  const gs = p.gachaState, td = p.td;
  const rows = [];
  if (gs) rows.push({ id: 'login', group: 'daily', label: 'Daily login', have: gs.login ? 1 : 0, need: 1, reward: LOGIN, done: !!gs.login, game: 'poke-gacha',
    claim: !gs.login && p.active, note: p.active ? 'Pays when you open Poké TD, or claim it here.' : 'Open Poké TD once to start your wallet.' });
  for (const mode of DOKU_MODES) rows.push({ id: 'doku-' + mode, group: 'daily', label: DOKU_NAMES[mode], have: p.doku.done[mode] ? 1 : 0, need: 1,
    reward: DOKU.daily, done: !!p.doku.done[mode], game: 'pokedoku', doneText: 'Done ✓', note: 'Pays in Pokédoku when you finish the grid.' });
  if (td) {
    const daily = td.daily.map(m => ({ id: 'td-' + m.id, group: 'daily', label: m.label, have: m.done ? 1 : 0, need: 1, reward: DAILY_REWARD, done: m.done, game: 'poke-gacha' }));
    rows.push(...daily, { id: 'td-all', group: 'daily', label: 'All ' + daily.length + ' Poké TD daily missions', have: daily.filter(m => m.done).length, need: daily.length,
      reward: DAILY_ALL, done: !!td.dailyAll, game: 'poke-gacha' });
    const weekGame = { boss5: 'poke-idle', doku10: 'pokedoku' };
    const weekly = td.weekly.map(m => ({ id: 'wk-' + m.id, group: 'weekly', label: m.label, have: m.later ? 0 : m.have ?? (m.done ? 1 : 0), need: m.need ?? 1,
      reward: WEEKLY_REWARD, done: m.done, off: !!m.later, game: weekGame[m.id] || 'poke-gacha' }));
    rows.push(...weekly, { id: 'wk-all', group: 'weekly', label: 'All ' + weekly.length + ' weekly missions', have: weekly.filter(m => m.done).length, need: weekly.length,
      reward: WEEKLY_ALL, done: !!td.weeklyAll, off: weekly.some(m => m.off), game: 'poke-gacha' });
  }
  if (gs) rows.push(...STARTER_MISSIONS.map(m => ({ id: 'start-' + m.id, group: 'starter', label: m.label, have: gs.missions[m.id] ? 1 : 0, need: 1,
    reward: { regular: 2 }, done: !!gs.missions[m.id], game: 'poke-gacha' })));
  rows.push(...(p.trophyList || []).map(t => ({ id: 'ach-' + t.id, group: 'trophies', label: t.name, have: t.have, need: t.need, reward: TIER_PAY[t.tier] || {},
    done: t.done, game: t.game })));
  return rows;
}
export const QUEST_TABS = Object.freeze([['daily', 'Daily'], ['weekly', 'Weekly'], ['starter', 'Starter'], ['trophies', 'Trophies']]);

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}
function button(className, text, onClick, label) {
  const b = el('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.onclick = onClick;
  return b;
}
function select(label, value, options, onChange) {
  const wrap = el('label', 'pc-filter');
  wrap.append(el('span', '', label));
  const s = el('select');
  for (const [v, text] of options) { const o = el('option', '', text); o.value = String(v); s.append(o); }
  s.value = String(value);
  s.onchange = () => onChange(s.value);
  wrap.append(s);
  return wrap;
}
// A sprite in a fixed cell, at a whole-number scale or an exact divisor (src/hub/buddy-picture.js pixelScale).
function cellSprite(num, { shiny = false, dark = false, room = 44, art = null } = {}) {
  const img = el('img', 'pc-cell-img' + (dark ? ' dark' : ''));
  img.alt = ''; img.decoding = 'async'; img.loading = 'lazy';
  img.onload = () => {
    const s = pixelScale(img.naturalWidth, img.naturalHeight, room);
    img.style.width = Math.round(img.naturalWidth * s) + 'px';
    img.style.height = Math.round(img.naturalHeight * s) + 'px';
  };
  img.onerror = () => { if (shiny && !img.src.endsWith('/' + num + '.png')) img.src = SPRITES + num + '.png'; else img.hidden = true; };
  // An owned species wearing an SP look shows its art (src/hub/sp-looks.js); falls back to the plain sprite.
  if (art) img.onerror = () => { img.onerror = null; img.src = SPRITES + num + '.png'; };
  img.src = art ? './' + art : SPRITES + (shiny ? 'shiny/' : '') + num + '.png';
  return img;
}

/**
 * The Collection and Quests tabs. `ui` is { gacha (parent.__boredGacha), claims, openGame, render, setTab, view },
 * where `view` is a small object the page keeps between renders (filters, the picked species, the last pull).
 */
export function createCollection(ui) {
  const v = ui.view;
  Object.assign(v, { gen: 0, type: '', own: 'all', tier: -1, set: '', sort: 'num', q: '', page: 0, at: null, pane: 'dex', last: null, msg: '', qtab: 'daily', ...v });
  const C = () => ui.gacha && ui.gacha.collector;
  // The SP look an owned species wears, for its cell and detail (read once per render).
  let spState = null;
  const spArtOf = n => { try { return spState ? spLookFor(spState, n)?.art || null : null; } catch { return null; } };
  const say = text => { v.msg = text; ui.render(); };
  const REASONS = { chips: 'Not enough tokens.', dust: 'Not enough dust.', inactive: 'Open Poké TD once to start your wallet.', owned: 'Already in your collection.',
    limit: 'That limit is reached for now.', none: 'No extras to turn into dust.', unknown: 'Not now.' };
  // Every write: the bridge applies it to the ledger, pays any trophy it meets and syncs (main.js onChange).
  function act(run, done) {
    let r;
    try { r = run(); } catch { r = { ok: false, reason: 'unknown' }; }
    if (!r || !r.ok) return say(REASONS[r && r.reason] || 'Not now.');
    const sets = (r.sets || []).map(s => s.name + ' +' + fmt(s.chips) + ' tokens').join(', ');
    say(done(r) + (sets ? ' Set complete: ' + sets + '.' : ''));
  }

  /* ── Collection ── */

  const dustNoticeKey = 'bored.poke-center.dust-note';
  const dustDay = day => new Date(day + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  function dustNotice(cs) {
    const r = cs.rates;
    if (!r?.soon || v.dustNote === r.switchDay) return null;
    try {
      if (localStorage.getItem(dustNoticeKey) === r.switchDay || JSON.parse(localStorage.getItem('bored.poke-gacha.ui') || '{}').dustNote === r.switchDay) return null;
    } catch {}
    const box = el('section', 'pc-col-msg'); box.id = 'pc-dust-notice'; box.setAttribute('role', 'status');
    box.append(el('h3', '', 'Dust rates are changing on ' + dustDay(r.switchDay)),
      el('p', '', 'Dust spare copies now to get the old rate. Existing dust and owned Pokémon stay unchanged.'),
      el('p', '', 'Per tier (Common / Rare / Epic / Legendary): dust per pull ' + r.now.pullDust.join(' / ') + ' → ' + r.next.pullDust.join(' / ') + '; spare copy ' + r.now.extra.join(' / ') + ' → ' + r.next.extra.join(' / ') + '; buy price ' + r.now.price.join(' / ') + ' → ' + r.next.price.join(' / ') + '.'),
      el('p', '', fmt(cs.extras) + ' spare copies currently worth ' + fmt(cs.extraDust) + ' dust.'));
    const dismiss = button('pc-go', 'Got it', () => { v.dustNote = r.switchDay; try { localStorage.setItem(dustNoticeKey, r.switchDay); } catch {} ui.render(); });
    dismiss.id = 'pc-dust-dismiss'; box.append(dismiss); return box;
  }
  function machine(cs) {
    const R = cs.rates?.now || COLLECTOR;
    const box = el('section', 'pc-col-machine');
    box.setAttribute('aria-labelledby', 'pc-col-machine-h');
    const head = el('div', 'pc-panel-head');
    const h = el('h3', '', 'The Collector'); h.id = 'pc-col-machine-h';
    head.append(h, el('span', 'pc-panel-note', cs.count + ' / ' + cs.total + ' in your collection'));
    const purse = el('dl', 'pc-col-purse');
    const stat = (label, value, note) => { const d = el('div', 'pc-stat'); d.append(el('dt', '', label)); const dd = el('dd'); dd.append(el('span', 'pc-num', value)); if (note) dd.append(el('span', 'pc-stat-note', note)); d.append(dd); return d; };
    let casino = null;
    try { casino = ui.gacha.casino && ui.gacha.casino.today ? ui.gacha.casino.today() : null; } catch {}
    purse.append(stat('Tokens', fmt(cs.chips)), stat('Dust', fmt(cs.dust)), stat('Extras', fmt(cs.extras), cs.extras ? '+' + fmt(cs.extraDust) + ' dust' : null));
    const pulls = el('div', 'pc-col-pulls');
    const one = button('pc-equip', '1 pull · ' + R.pull + ' tokens', () => pull(1), 'Pull once for ' + R.pull + ' tokens');
    const ten = button('pc-equip', '10 pulls · ' + R.ten + ' tokens', () => pull(10), 'Pull ten times for ' + R.ten + ' tokens');
    one.id = 'pc-col-pull1'; ten.id = 'pc-col-pull10';
    one.disabled = !cs.active || cs.chips < R.pull; ten.disabled = !cs.active || cs.chips < R.ten;
    pulls.append(one, ten);
    // Tokens: the day's claim and the bailout (src/hub/claims.js), and the casino.
    const claims = el('div', 'pc-col-claims');
    let st = null;
    try { st = ui.claims ? ui.claims.state() : null; } catch {}
    if (st) {
      const d = st.daily;
      const c = button('pc-go', !st.signedIn ? 'Sign in to claim ' + d.amount + ' tokens' : d.claimed ? 'Daily tokens claimed' : 'Claim ' + d.amount + ' daily tokens', () => claim('daily'));
      c.id = 'pc-col-claim'; c.disabled = st.signedIn && d.claimed;
      claims.append(c);
      if (st.signedIn && (st.bailout.open || st.bailout.claimed)) {
        const b = button('pc-go', st.bailout.claimed ? 'Bailout claimed today' : 'Bailout: ' + st.bailout.amount + ' tokens', () => claim('bailout'));
        b.disabled = !st.bailout.open; claims.append(b);
      }
    }
    const g = button('pc-go', 'Get tokens: Shotgun Roulette ›', null, 'Open Shotgun Roulette');
    g.onclick = () => ui.openGame('shotgun-roulette', null, g);
    claims.append(g);
    const note = el('p', 'pc-choice-hint', 'Every pull pays dust. ' + (casino ? 'Shotgun Roulette today: ' + (casino.net < 0 ? '−' : '+') + fmt(Math.abs(casino.net)) + ' of ' + fmt(casino.cap) + ' net. ' : '')
      + 'Collection only: nothing here joins your Poké TD squad.');
    box.append(head, purse, pulls, claims, note);
    if (!cs.active) box.append(el('p', 'pc-col-msg', REASONS.inactive));
    // The pity and the rates, folded.
    const rates = el('details', 'pc-col-rates');
    rates.append(el('summary', '', 'Rates and pity'));
    const dl = el('dl', 'pc-col-ratelist');
    const pct = n => (100 * n / 256).toFixed(n < 3 ? 2 : 1) + '%';
    COL_TIERS.forEach((t, i) => { dl.append(el('dt', '', t), el('dd', '', pct(R.rates[i]) + ' · +' + R.pullDust[i] + ' dust · buy for ' + R.price[i])); });
    dl.append(el('dt', '', 'Shiny'), el('dd', '', '1 in ' + SHINY_ODDS.shiny), el('dt', '', 'Wishlist'), el('dd', '', R.wish.boost + '× in its tier, up to ' + R.wish.max));
    const p = cs.pity;
    rates.append(dl, el('p', 'pc-choice-hint', 'Pity: Rare ' + p.rare + '/' + RARITY_PITY[0] + ' · Epic ' + p.epic + '/' + RARITY_PITY[1] + ' · Legendary ' + p.legendary + '/' + RARITY_PITY[2]
      + '. Ten pulls always hold a Rare or better.'));
    box.append(rates);
    return box;
  }
  function pull(count) {
    act(() => C().pull({ count }), r => {
      v.last = r.mons;
      const fresh = r.mons.filter(m => m.fresh).length;
      return (r.mons.length === 1 ? (mon(r.mons[0].species)?.name || '#' + r.mons[0].species) + (r.mons[0].fresh ? ', new.' : r.mons[0].newShiny ? ', now shiny.' : '.') : fresh + ' new.') + ' +' + r.dust + ' dust.';
    });
  }
  async function claim(kind) {
    if (!ui.claims) return;
    const st = ui.claims.state();
    if (!st.signedIn) { ui.signIn(); return; }
    say('Claiming…');
    let r;
    try { r = await ui.claims.claim(kind); } catch { r = { ok: false, reason: 'server' }; }
    say(r.ok ? '+' + fmt(r.tokens) + ' tokens.' : r.reason === 'claimed' ? 'Already claimed today.' : r.reason === 'balance' ? 'The bailout is only for a balance under ' + CHIPS.bailoutBelow + '.' : 'The claim didn\'t go through. Try again in a moment.');
  }
  function lastPull() {
    if (!v.last || !v.last.length) return null;
    const box = el('section', 'pc-col-last');
    box.setAttribute('aria-label', 'Your last pull');
    box.append(el('p', 'pc-mini-head', v.last.length === 1 ? 'Your pull' : 'Your ' + v.last.length + ' pulls'));
    const row = el('div', 'pc-col-last-row');
    for (const m of v.last) {
      const c = el('div', 'pc-col-got t' + m.tier);
      c.title = (mon(m.species)?.name || '#' + m.species) + ' · ' + COL_TIERS[m.tier];
      c.append(cellSprite(m.species, { shiny: m.shiny, room: 52 }), el('span', 'pc-col-got-tag', m.wish ? 'Wish · new' : m.fresh ? 'New' : m.newShiny ? 'Now shiny' : m.shiny ? 'Shiny' : COL_TIERS[m.tier]));
      row.append(c);
    }
    box.append(row);
    return box;
  }

  // The Full Dex: Poké TD's filters (gen, type, caught, rarity, set or wishlist, sort, search), as menus.
  function dexList(cs) {
    const have = new Set(cs.owned), wish = new Set(cs.wish);
    const inSet = v.set && v.set !== 'wish' ? new Set((collectorSets().find(x => x.id === v.set) || { nums: [] }).nums) : null;
    const q = v.q.trim().toLowerCase();
    const name = n => mon(n)?.name || '';
    let list = Array.from({ length: cs.total }, (_, i) => i + 1).filter(n =>
      (!v.gen || (n >= GENS[v.gen - 1][0] && n <= GENS[v.gen - 1][1])) &&
      (!v.type || DEX[n - 1][1].split('/').includes(v.type)) &&
      (v.own === 'all' || (v.own === 'have') === have.has(n)) &&
      (v.tier < 0 || colTier(n) === v.tier) &&
      (v.set !== 'wish' || wish.has(n)) && (!inSet || inSet.has(n)) &&
      // Search finds only what you own by name (the rest stay ???), or any number.
      (!q || (/^\d+$/.test(q) ? String(n).startsWith(q.replace(/^0+/, '')) : have.has(n) && name(n).toLowerCase().includes(q))));
    const c = cs.copies, shown = n => have.has(n) ? name(n) : '???';
    if (v.sort === 'name') list.sort((a, b) => shown(a).localeCompare(shown(b)) || a - b);
    if (v.sort === 'rarity') list.sort((a, b) => colTier(b) - colTier(a) || a - b);
    if (v.sort === 'count') list.sort((a, b) => (c[b] || 0) - (c[a] || 0) || a - b);
    return list;
  }
  const PER_PAGE = 120;
  function fullDex(cs) {
    const box = el('section', 'pc-col-dex');
    box.setAttribute('aria-label', 'Full Dex');
    const set = key => value => { v[key] = key === 'gen' || key === 'tier' ? Number(value) : value; v.page = 0; ui.render(); };
    const bar = el('div', 'pc-col-filters');
    bar.append(
      select('Gen', v.gen, [[0, 'All'], ...GENS.map((_, i) => [i + 1, 'Gen ' + (i + 1)])], set('gen')),
      select('Type', v.type, [['', 'All'], ...DEX_TYPES.map(t => [t, t])], set('type')),
      select('Caught', v.own, [['all', 'All'], ['have', 'Have'], ['missing', 'Missing']], set('own')),
      select('Rarity', v.tier, [[-1, 'All'], ...COL_TIERS.map((t, i) => [i, t])], set('tier')),
      select('Set', v.set, [['', 'Any'], ['wish', 'Wishlist'], ...cs.sets.filter(s => s.id !== 'all').map(s => [s.id, s.name])], set('set')),
      select('Sort', v.sort, [['num', 'No.'], ['name', 'Name'], ['rarity', 'Rarity'], ['count', 'Count']], set('sort')));
    const search = el('input', 'pc-search');
    search.type = 'search'; search.placeholder = 'Name (owned) or No.'; search.value = v.q; search.id = 'pc-col-search';
    search.setAttribute('aria-label', 'Search the Full Dex');
    search.oninput = () => { v.q = search.value; v.page = 0; ui.render(); const s = document.getElementById('pc-col-search'); if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } };
    bar.append(search);
    const list = dexList(cs), pages = Math.max(1, Math.ceil(list.length / PER_PAGE));
    v.page = Math.min(v.page, pages - 1);
    if (v.at === null || !list.includes(v.at)) v.at = list[0] ?? null;
    const have = new Set(cs.owned), shiny = new Set(cs.shiny), wish = new Set(cs.wish);
    const grid = el('div', 'pc-grid pc-col-grid');
    grid.setAttribute('role', 'listbox'); grid.setAttribute('aria-label', 'Full Dex');
    for (const n of list.slice(v.page * PER_PAGE, (v.page + 1) * PER_PAGE)) {
      const own = have.has(n);
      const cell = el('button', 'pc-cell' + (n === v.at ? ' on' : '') + (own ? '' : ' missing'));
      cell.type = 'button'; cell.dataset.num = n;
      cell.setAttribute('role', 'option'); cell.setAttribute('aria-selected', String(n === v.at));
      cell.title = 'No. ' + n + ' ' + (own ? mon(n)?.name : '???');
      cell.append(cellSprite(n, { shiny: shiny.has(n), dark: !own, art: own ? spArtOf(n) : null }));
      if ((cs.copies[n] || 0) > 1) cell.append(el('span', 'pc-cell-n', '×' + cs.copies[n]));
      if (shiny.has(n)) cell.append(el('span', 'pc-cell-star', '★'));
      if (wish.has(n)) cell.append(el('span', 'pc-cell-wish', '♥'));
      cell.onclick = () => { v.at = n; ui.render(); };
      grid.append(cell);
    }
    if (!list.length) grid.append(el('p', 'pc-empty', 'Nothing matches. Clear a filter.'));
    const pager = el('div', 'pc-col-pager');
    const prev = button('pc-look', '‹ Prev', () => { v.page--; ui.render(); }), next = button('pc-look', 'Next ›', () => { v.page++; ui.render(); });
    prev.disabled = v.page <= 0; next.disabled = v.page >= pages - 1;
    pager.append(prev, el('span', 'pc-panel-note', 'Page ' + (v.page + 1) + ' of ' + pages + ' · ' + fmt(list.length) + ' shown'), next);
    const wrap = el('div', 'pc-col-dexwrap');
    wrap.append(grid, detail(cs));
    box.append(bar, wrap, pager);
    return box;
  }
  function detail(cs) {
    const box = el('aside', 'pc-col-detail');
    box.setAttribute('aria-live', 'polite');
    const n = v.at;
    if (!n) { box.append(el('p', 'pc-choice-hint', 'Pick a Pokémon.')); return box; }
    const R = cs.rates?.now || COLLECTOR, own = cs.owned.includes(n), shiny = cs.shiny.includes(n), tier = colTier(n), m = mon(n), price = R.price[tier];
    const pic = el('div', 'pc-col-pic');
    pic.append(cellSprite(n, { shiny, dark: !own, room: 120, art: own ? spArtOf(n) : null }));
    const name = el('h3', '', own ? m.name : '???');
    const facts = el('p', 'pc-panel-note', 'No. ' + String(n).padStart(4, '0') + ' · ' + COL_TIERS[tier] + ' · ' + (own ? m.types.join('/') + ' · ×' + (cs.copies[n] || 1) + (shiny ? ' · shiny' : '') : price + ' dust'));
    // An uncaught one's type sets would give its type away.
    const sets = collectorSets().filter(s => s.id !== 'all' && s.nums.includes(n) && (own || !s.id.startsWith('type-')))
      .map(s => { const st = cs.sets.find(x => x.id === s.id); return st ? st.name + ' ' + st.have + '/' + st.need : s.name; });
    box.append(pic, name, facts, el('p', 'pc-choice-hint', 'Sets: ' + (sets.join(' · ') || '-')));
    const acts = el('div', 'pc-col-acts');
    if (!own) {
      const buy = button('pc-equip', cs.dust < price ? 'Need ' + price + ' dust' : 'Buy for ' + price + ' dust', () => act(() => C().buy({ species: n }), r => 'Bought for ' + r.price + ' dust.'));
      buy.disabled = !cs.active || cs.dust < price;
      const wished = cs.wish.includes(n);
      const w = button('pc-go', wished ? 'Take off the wishlist' : 'Add to wishlist (' + cs.wish.length + '/' + R.wish.max + ')', () => act(() => C().wish({ species: n }), r => r.on ? 'On the wishlist: twice as likely in its tier.' : 'Off the wishlist.'));
      w.disabled = !wished && cs.wish.length >= R.wish.max;
      acts.append(buy, w);
    } else {
      const buddy = button('pc-equip', 'Set as buddy', () => act(() => ui.gacha.setBuddy({ species: n }), () => m.name + ' is your buddy.'));
      acts.append(buddy);
      if (shiny) acts.append(button('pc-go', 'Set as buddy (shiny)', () => act(() => ui.gacha.setBuddy({ species: n, shiny: true }), () => 'Shiny ' + m.name + ' is your buddy.')));
      const extra = (cs.copies[n] || 1) - 1;
      if (extra) acts.append(button('pc-go', 'Dust ' + extra + ' extra (+' + extra * R.extra[tier] + ')', () => act(() => C().dustExtras({ species: n }), r => '+' + r.dust + ' dust.')));
    }
    box.append(acts);
    return box;
  }
  function setsPane(cs) {
    const box = el('section', 'pc-col-sets');
    box.setAttribute('aria-label', 'Sets');
    const groups = [...new Set(cs.sets.map(s => s.group))];
    for (const g of groups) {
      const of = cs.sets.filter(s => s.group === g).sort((a, b) => (a.complete - b.complete) || (a.need - a.have) - (b.need - b.have));
      const sec = el('div', 'pc-col-setgroup');
      sec.append(el('p', 'pc-mini-head', g + ' · ' + of.filter(s => s.claimed).length + '/' + of.length));
      const ul = el('ul', 'pc-col-setlist');
      for (const s of of) {
        const li = el('li', s.claimed ? 'done' : '');
        const bar = el('span', 'pc-bar'), fill = el('i'); fill.style.width = Math.round(100 * s.have / s.need) + '%'; bar.append(fill);
        li.append(el('span', 'pc-col-setname', s.name), bar, el('span', 'pc-num', s.have + '/' + s.need), el('span', 'pc-col-setpay', s.claimed ? 'Paid ✓' : '+' + fmt(s.chips)));
        li.title = s.claimed ? 'Complete: its badge is on your trainer card.' : 'Pays ' + fmt(s.chips) + ' tokens once, when complete.';
        ul.append(li);
      }
      sec.append(ul);
      box.append(sec);
    }
    return box;
  }
  function shopPane(cs) {
    const R = cs.rates?.now || COLLECTOR, sh = R.shards, left = cs.shop.shardsLeft;
    const box = el('section', 'pc-col-shop');
    box.setAttribute('aria-label', 'Dust shop');
    const row = (title, about, b) => { const r = el('div', 'pc-choice'); const t = el('div', 'pc-choice-text'); t.append(el('p', 'pc-choice-name', title), el('p', 'pc-choice-hint', about)); r.append(t, b); return r; };
    const cheap = button('pc-equip', 'Buy', () => act(() => C().buyCheap(), r => 'Bought ' + r.bought.length + ' for ' + fmt(r.dust) + ' dust.'));
    cheap.disabled = !cs.active || cs.dust < R.price[0];
    const extras = button('pc-equip', '+' + fmt(cs.extraDust) + ' dust', () => act(() => C().dustExtras(), r => r.copies + ' extras → +' + fmt(r.dust) + ' dust.'));
    extras.disabled = !cs.extras;
    const shards = button('pc-equip', sh.dust + ' dust', () => act(() => C().buyShards(), () => '+' + sh.shards + ' shards.'));
    shards.disabled = !cs.active || left < sh.shards || cs.dust < sh.dust;
    const grid = el('div', 'pc-choices pc-col-shoplist');
    grid.append(
      row('Buy all cheap missing', 'Every missing Common, then Rare, while your ' + fmt(cs.dust) + ' dust lasts.', cheap),
      row('Dust all extras', cs.extras + ' extra ' + (cs.extras === 1 ? 'copy' : 'copies') + '. One of each always stays.', extras),
      row(sh.shards + ' shards', 'For SP skins in Poké TD\'s Shop. ' + left + ' of ' + sh.perWeek + ' left this week.', shards));
    if (cs.rates?.soon) { const banner = el('p', 'pc-col-msg', 'New dust rates on ' + dustDay(cs.rates.switchDay) + '. Dust spare copies now for the old rate.'); banner.id = 'pc-dust-banner'; box.append(banner); }
    box.append(grid);
    return box;
  }
  function historyPane(cs) {
    const box = el('section', 'pc-col-history');
    box.setAttribute('aria-label', 'Pull history');
    const ol = el('ol', 'pc-col-histlist');
    for (const pull of cs.history) for (const m of pull.mons) {
      const li = el('li');
      li.append(el('span', 'pc-news-date', (pull.day || '').slice(5) || '-'), cellSprite(m.species, { shiny: m.shiny, room: 28 }),
        el('span', '', mon(m.species)?.name || '#' + m.species), el('span', 'pc-panel-note', COL_TIERS[m.tier] + (m.fresh ? ' · new' : '') + (m.shiny ? ' · shiny' : '')));
      ol.append(li);
    }
    if (!cs.history.length) ol.append(el('li', 'pc-empty', 'No Collector pulls yet.'));
    box.append(el('p', 'pc-choice-hint', 'Your last ' + COLLECTOR.history + ' pulls, newest first.'), ol);
    return box;
  }

  function collectionTab(p) {
    const cs = p.collector;
    spState = p.gachaState;
    if (!cs || !C()) return [el('p', 'pc-tab-intro', 'The Collection needs the latest Bored. Reload the page.')];
    const panes = [['dex', 'Full Dex'], ['sets', 'Sets · ' + cs.badges.length + '/' + cs.sets.length], ['shop', 'Dust shop'], ['history', 'History']];
    const sub = el('div', 'pc-subtabs');
    sub.setAttribute('role', 'tablist'); sub.setAttribute('aria-label', 'Collection');
    for (const [id, label] of panes) {
      const b = button('pc-subtab' + (v.pane === id ? ' on' : ''), label, () => { v.pane = id; ui.render(); });
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(v.pane === id)); b.id = 'pc-col-pane-' + id;
      sub.append(b);
    }
    const msg = v.msg ? el('p', 'pc-col-msg', v.msg) : null;
    v.msg = '';
    const pane = v.pane === 'sets' ? setsPane(cs) : v.pane === 'shop' ? shopPane(cs) : v.pane === 'history' ? historyPane(cs) : fullDex(cs);
    const trades = el('p', 'pc-tab-foot');
    const t = button('pc-go', 'Trades are in Poké TD ›', null, 'Open Poké TD for trades');
    t.onclick = () => ui.openGame('poke-gacha', null, t);
    trades.append(t);
    const notice = dustNotice(cs);
    return [...(notice ? [notice] : []), machine(cs), ...(msg ? [msg] : []), ...(lastPull() ? [lastPull()] : []), sub, pane, trades];
  }

  /* ── Quests ── */

  function questsTab(p) {
    const rows = questRows(p);
    const sub = el('div', 'pc-subtabs');
    sub.setAttribute('role', 'tablist'); sub.setAttribute('aria-label', 'Quests');
    for (const [id, label] of QUEST_TABS) {
      const of = rows.filter(r => r.group === id);
      if (!of.length) continue;
      const b = button('pc-subtab' + (v.qtab === id ? ' on' : ''), '', () => { v.qtab = id; ui.render(); });
      b.id = 'pc-quest-tab-' + id;
      b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(v.qtab === id));
      b.append(label + ' ', el('span', 'pc-num', of.filter(r => r.done).length + '/' + of.length));
      if (id === 'daily' || id === 'weekly') { const c = el('span', 'pc-clock', clockText(resetIn(id === 'weekly'))); c.title = 'Resets in'; b.append(c); }
      sub.append(b);
    }
    const list = rows.filter(r => r.group === v.qtab);
    // Open first, in order; done last. Trophies are grouped by game.
    const sorted = list.filter(r => !r.done).concat(list.filter(r => r.done));
    const box = el('section', 'pc-quests');
    const when = v.qtab === 'daily' ? 'Resets in ' + clockText(resetIn(false)) + ' (midnight Detroit time).' : v.qtab === 'weekly' ? 'Resets in ' + clockText(resetIn(true)) + ' (Monday).' : v.qtab === 'starter' ? 'Once each.' : 'Each trophy pays once, when you reach it.';
    box.append(el('p', 'pc-choice-hint', when + ' Rewards pay themselves when a quest is done.'));
    const nameOf = ui.nameOf;
    const games = v.qtab === 'trophies' ? [...new Set(sorted.map(r => r.game))] : [null];
    for (const g of games) {
      if (g) box.append(el('p', 'pc-mini-head pc-quest-group', nameOf(g) + ' · ' + list.filter(r => r.game === g && r.done).length + '/' + list.filter(r => r.game === g).length));
      const ul = el('ul', 'pc-quest-list');
      for (const r of sorted.filter(x => !g || x.game === g)) {
        const li = el('li', 'pc-quest' + (r.done ? ' done' : '') + (r.off ? ' off' : ''));
        li.dataset.quest = r.id;
        const text = el('div', 'pc-quest-text');
        text.append(el('p', 'pc-quest-label', r.label));
        if (r.note) text.append(el('p', 'pc-choice-hint', r.note));
        const prog = el('div', 'pc-quest-prog');
        const bar = el('span', 'pc-bar'), fill = el('i'); fill.style.width = Math.round(100 * Math.min(1, r.need ? r.have / r.need : 0)) + '%'; bar.append(fill);
        prog.append(el('span', 'pc-num', r.off ? 'later' : r.have + '/' + r.need), bar);
        const reward = el('span', 'pc-quest-reward', rewardText(r.reward));
        const side = el('div', 'pc-quest-side');
        if (r.done) side.append(el('span', 'pc-quest-paid', r.doneText || 'Paid ✓'));
        else if (r.claim) { const c = button('pc-equip', 'Claim', () => act(() => ui.gacha.claimLogin(), () => '+' + rewardText(LOGIN) + '.'), 'Claim the daily login'); c.id = 'pc-quest-claim-' + r.id; side.append(c); }
        if (!r.done && r.game) { const go = button('pc-go', 'Go › ' + nameOf(r.game), null, 'Go to ' + nameOf(r.game)); go.onclick = () => ui.openGame(r.game, null, go); side.append(go); }
        li.append(text, prog, reward, side);
        ul.append(li);
      }
      box.append(ul);
    }
    if (!list.length) box.append(el('p', 'pc-empty', 'Nothing here yet.'));
    const msg = v.msg ? el('p', 'pc-col-msg', v.msg) : null;
    v.msg = '';
    return [sub, ...(msg ? [msg] : []), box];
  }

  return { collectionTab, questsTab };
}
