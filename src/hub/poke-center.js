// The Poké Center (#poke): one page for the arcade's Pokémon games and the player's progress across them.
//
// It only reads. Every number comes from what the games already keep in this browser (their own saves) or
// from the wallet ledger (src/hub/rewards.js), the same copy the account syncs. Nothing here writes a save,
// grants, spends or claims. A save that is missing, broken or from another version reads as null, and the
// page shows "-" for what it would have said.
import { ORDER, FRESH_GAMES, LAUNCHED } from '../games/catalog.js';
import { PREVIEWS, POKEMON_GAMES } from '../games/discovery.js';
import { CHANGELOG } from '../changelog-data.js';
import { dailyDate, dailyStreak } from '../daily.js';
import { readStored, readStoredPrefix } from './store.js';
import { readWallet, walletBalance, walletTrophies, DOKU_MODES } from './rewards.js';
import { gachaState, collectorState, storedBuddy, SKIN_DIR, skinFile, mon } from './gacha.js';
import { tdState, STAGES } from './td.js';
import { rouletteGames, rouletteStreak, rouletteWonOn, ROULETTE } from './roulette.js';
import { magmaGames, magmaStreak } from './magma.js';
import { getHandle, hasIdentity } from './backend.js';

const SPRITES = './games/content/pokedoku/sprites/';
const object = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const keys = value => Object.keys(object(value));
// Species numbers only (forms such as 10007 are not a species of their own).
const speciesOf = list => list.map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= 1025);

/* ── Reading each game ───────────────────────────────────────────────────── */

// Poké Idle keeps Classic and Story in two slots (poke-idle.html, "Save"); both are { v: 1, … }.
function idleSlot(key) {
  const save = readStored(key, null);
  return save && save.v === 1 && save.box && typeof save.box === 'object' ? save : null;
}
// Story chapters finished this year: Year 1's ids are bare, later years' start with "y2-", "y3-" (CHAPTERS).
function storyChapter(story) {
  const year = story.year || 1;
  return keys(story.ch).filter(id => year === 1 ? !/^y\d+-/.test(id) : id.startsWith('y' + year + '-')).length;
}

function readIdle(today, entries) {
  const classic = idleSlot('bored.poke-idle.save');
  const storySave = idleSlot('bored.poke-idle.story');
  const story = storySave && storySave.mode === 'story' && storySave.story ? storySave.story : null;
  const classicDex = classic ? new Set(speciesOf([...keys(classic.lifeDex), ...keys(classic.box)])) : null;
  const storyDex = storySave ? speciesOf([...keys(storySave.lifeDex), ...keys(story && story.lifeDex), ...keys(storySave.box)]) : [];
  const shinyIn = save => save ? Object.values(save.box).filter(b => b && b.shiny).length : 0;
  // The daily boss: either save's own record for today, or the arcade's once-a-day payout for it.
  const bossWon = [classic, storySave].some(s => s && s.daily && s.daily.date === today && s.daily.won) || !!entries['pi:boss:' + today];
  const cleared = object(story && story.cleared);
  return {
    present: !!(classic || storySave),
    dex: classicDex ? classicDex.size : null,
    prestige: classic ? classic.prestige || 0 : null,
    story: story ? { year: story.year || 1, chapter: storyChapter(story) } : null,
    species: [...(classicDex || []), ...storyDex],
    shinies: shinyIn(classic) + shinyIn(storySave),
    bossWon,
    // Titles and cosmetics the Story save has earned.
    title: cleared[3] ? story.title || 'Field Researcher' : null,
    hat: !!(story && story.hatOwned),
    year3: !!(story && (story.year || 1) >= 3),
    yearOneDone: !!(cleared[1] || (story && story.epilogue))
  };
}

// Pokédoku writes one summary per day and mode: bored.pokedoku.sum-<date>-<mode> = { points, finished }.
function readDoku(today) {
  const sums = readStoredPrefix('bored.pokedoku.sum-');
  const days = new Set();
  for (const [key, value] of Object.entries(sums)) {
    const match = key.match(/^(\d{4}-\d{2}-\d{2})-(doku|inverse|shiny)$/);
    if (match && object(value).finished === true) days.add(match[1]);
  }
  const done = Object.fromEntries(DOKU_MODES.map(mode => [mode, object(sums[today + '-' + mode]).finished === true]));
  return { present: Object.keys(sums).length > 0, done, streak: dailyStreak([...days], today).current };
}

// Relic Song: bored.relic-song.save.v2 = { best: { 'song:diff': { rank } }, badges: { 0-3 gyms, 4 the finale } }.
const RANKS = ['C', 'B', 'A', 'S', 'V'];
function readRelic(idle, originWin) {
  const save = readStored('bored.relic-song.save.v2', null);
  const ok = save && typeof save === 'object';
  const badges = ok ? [0, 1, 2, 3].filter(i => object(save.badges)[i]).length : null;
  let rank = -1;
  if (ok) for (const best of Object.values(object(save.best))) rank = Math.max(rank, RANKS.indexOf(object(best).rank));
  // Its hidden tracks open on the same conditions as relic-song.html's hiddenOpen: counted, never named.
  const hidden = [originWin, idle.yearOneDone, !!(ok && object(save.badges)[4])];
  return { present: !!ok, badges, rank: rank >= 0 ? RANKS[rank] : null, hidden };
}

/** Everything the page shows, read once. Pure apart from reading storage. */
export function readPokeProgress(today = dailyDate()) {
  const wallet = readWallet(), entries = wallet.entries, balance = walletBalance(wallet);
  const active = !!entries.on;
  const idle = readIdle(today, entries);
  const doku = readDoku(today);
  let gacha = null, collector = null, td = null;
  try { gacha = gachaState(wallet, today); collector = collectorState(wallet, today); td = tdState(wallet, today); } catch {}
  const games = rouletteGames(wallet);
  const originWin = games.some(game => game.mode === 'hard' && game.won);
  const relic = readRelic(idle, originWin);
  // Poké Idle's Story writes these for Shotgun Roulette's table (poke-idle.html shareRoulette).
  const penguin = object(readStored('bored.poke-idle.roulette.v1', null));
  const vouchers = (balance.regular || 0) + (balance.plus || 0) + (balance.premium || 0) + (balance.gold || 0);
  let tokensEarned = 0;
  for (const entry of Object.values(entries)) if (entry.g && entry.g.chips > 0) tokensEarned += entry.g.chips;
  const roulette = {
    present: games.length > 0,
    normal: games.filter(g => g.mode === 'normal' && g.won).length,
    hard: games.filter(g => g.mode === 'hard' && g.won).length,
    streak: Math.max(rouletteStreak(wallet, 'normal').best, rouletteStreak(wallet, 'hard').best),
    capLeft: Math.max(0, ROULETTE.dailyCap - Math.max(0, rouletteWonOn(wallet, today)))
  };
  // Magma Storm Quick Play. Its cap is the same casino cap as Shotgun Roulette's.
  const magmaPlayed = magmaGames(wallet);
  const magma = {
    present: magmaPlayed.length > 0,
    normal: magmaPlayed.filter(g => g.mode === 'normal' && g.won).length,
    hard: magmaPlayed.filter(g => g.mode === 'hard' && g.won).length,
    streak: Math.max(magmaStreak(wallet, 'normal').best, magmaStreak(wallet, 'hard').best),
    capLeft: roulette.capLeft
  };
  const gachaOwned = gacha ? gacha.owned : [];
  const fullDex = collector ? collector.owned : [];
  const species = new Set([...idle.species, ...speciesOf(gachaOwned), ...speciesOf(fullDex)]);
  const shinyLines = gacha ? Object.values(gacha.lines).filter(l => l.shiny).length : 0;
  const skins = gacha ? new Set(Object.values(gacha.lines).flatMap(l => l.skins)).size : 0;
  const stagesCleared = td ? Object.values(td.best).filter(stars => stars > 0).length : 0;
  // The secrets, in no particular order and with no names: Story Year 3, Relic Song's hidden tracks,
  // and the Shotgun Roulette chain (Penguin's chair, his debt paid, Origin Giratina beaten).
  const secrets = [idle.year3, ...relic.hidden, !!penguin.hat, !!penguin.paid, originWin];
  return {
    today, active,
    wallet: { tokens: balance.chips || 0, coins: balance.coins || 0, vouchers },
    buddy: storedBuddy(),
    titles: [
      idle.title && { kind: 'title', text: idle.title },
      idle.hat && { kind: 'cosmetic', text: 'Golden top hat' },
      idle.prestige > 0 && { kind: 'rank', text: 'Prestige ' + idle.prestige },
      skins > 0 && { kind: 'cosmetic', text: skins === 1 ? '1 SP skin' : skins + ' SP skins' },
      collector && collector.badges.length > 0 && { kind: 'rank', text: collector.badges.length + (collector.badges.length === 1 ? ' Collector set' : ' Collector sets') }
    ].filter(Boolean),
    idle, doku, relic, roulette, magma,
    gacha: active && gacha ? {
      collection: collector ? collector.count : 0, total: collector ? collector.total : 0,
      stages: stagesCleared, stageTotal: STAGES.length, badges: td ? td.badges.length : 0,
      eggs: gacha.eggs.length, ready: gacha.eggs.filter(egg => egg.ready).length
    } : null,
    checklist: {
      tokenClaimed: !!entries['chips:login:' + today],
      missions: active && td ? { done: td.daily.filter(m => m.done).length, total: td.daily.length } : null
    },
    totals: {
      shinies: idle.shinies + shinyLines + (collector ? collector.shiny.length : 0),
      species: species.size,
      tokensEarned,
      trophies: walletTrophies(wallet).length
    },
    secrets: { found: secrets.filter(Boolean).length, total: secrets.length }
  };
}

/* ── News ────────────────────────────────────────────────────────────────── */

const GAME_WORDS = {
  'poke-idle': /pok[eé] ?idle|pokeclicker|story mode|battle tower|prestige/i,
  pokedoku: /pok[eé]doku|inverse doku|shiny hunt/i,
  'poke-gacha': /pok[eé] ?gacha|tower defen[cs]e|team rocket|collector/i,
  'shotgun-roulette': /shotgun roulette|roulette|giratina/i,
  'relic-song': /relic song|meloetta/i,
  'magma-storm': /magma storm|heatran/i
};
// Entries that would name or point at a secret stay off this page; the full changelog still has them.
const SPOILERS = /secret|hidden|easter|egg hunt|year 3|the thaw|penguin|dealer|origin forme/i;
// Housekeeping commits (tests, CI, docs) are not news to a player.
const CHORES = /\b(CI|tests?|assertions?|lint|docs?|refactor|telemetry|analytics)\b/i;
export function pokeNews(limit = 5) {
  const out = [];
  for (const entry of CHANGELOG) {
    if (out.length >= limit) break;
    const subject = String(entry.subject || '');
    if (SPOILERS.test(subject) || CHORES.test(subject)) continue;
    const game = Object.keys(GAME_WORDS).find(slug => GAME_WORDS[slug].test(subject));
    if (game) out.push({ date: entry.date, subject, game });
  }
  return out;
}
function lastUpdate(slug) {
  return CHANGELOG.find(entry => GAME_WORDS[slug]?.test(String(entry.subject || '')) && !SPOILERS.test(String(entry.subject || '')))?.date || null;
}

/* ── The page ────────────────────────────────────────────────────────────── */

// Each game's colour on this page, and the type it wears as a tag.
const GAME_LOOK = {
  'poke-idle': { accent: 'idle', type: 'Grass', line: 'Idle battles, a Pokédex and a three-year Story.' },
  pokedoku: { accent: 'doku', type: 'Water', line: 'Three new puzzles every day.' },
  'poke-gacha': { accent: 'gacha', type: 'Electric', line: 'Hatch eggs, then hold off Team Rocket.' },
  'shotgun-roulette': { accent: 'roulette', type: 'Ghost', line: 'Bet tokens against Giratina.' },
  'relic-song': { accent: 'relic', type: 'Psychic', line: 'Win Meloetta\'s song back from Kanto\'s gyms.' },
  'magma-storm': { accent: 'magma', type: 'Fire', line: 'Keep the fire off your shrine. Bet tokens against Heatran.' }
};
const DOKU_NAMES = { doku: 'Pokédoku', inverse: 'Inverse Doku', shiny: 'Shiny Hunt' };
const DASH = '-';
const fmt = n => Number.isFinite(n) ? n.toLocaleString('en-US') : DASH;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}
// A number that counts up once when the page opens; the final value is always in the text.
function num(value, className = 'pc-num') {
  const node = el('span', className, fmt(value));
  if (Number.isFinite(value) && value > 0) node.dataset.count = String(value);
  return node;
}
function typeChip(type) {
  const chip = el('span', 'pc-type', type);
  chip.dataset.type = type.toLowerCase();
  return chip;
}
// Pixel sprites stay crisp: drawn at a whole multiple of their own size, never stretched.
function sprite(src, alt, box) {
  const img = el('img', 'pc-sprite');
  img.alt = alt;
  img.decoding = 'async';
  img.onload = () => {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return;
    const scale = Math.max(1, Math.floor(Math.min(box / w, box / h)));
    img.style.width = w * scale + 'px';
    img.style.height = h * scale + 'px';
  };
  img.onerror = () => { img.hidden = true; };
  img.src = src;
  return img;
}
function stat(label, value, note) {
  const row = el('div', 'pc-stat');
  row.append(el('dt', '', label));
  const dd = el('dd');
  dd.append(value instanceof Node ? value : el('span', 'pc-num', value === null || value === undefined ? DASH : String(value)));
  if (note) dd.append(el('span', 'pc-stat-note', note));
  row.append(dd);
  return row;
}

export function createPokeCenter({ openGame, signIn }) {
  const root = document.getElementById('poke');
  const games = POKEMON_GAMES.filter(slug => ORDER.some(([id]) => id === slug));
  const nameOf = slug => ORDER.find(([id]) => id === slug)?.[1] || slug;

  function trainerCard(p) {
    const card = el('section', 'pc-trainer');
    card.setAttribute('aria-labelledby', 'pc-trainer-name');
    const pad = el('div', 'pc-pad');
    const buddy = p.buddy && mon(p.buddy.species);
    if (buddy) {
      const src = p.buddy.skin ? './' + SKIN_DIR + skinFile(p.buddy.skin, p.buddy.species)
        : SPRITES + (p.buddy.shiny ? 'shiny/' : '') + p.buddy.species + '.png';
      pad.append(sprite(src, 'Buddy: ' + (p.buddy.shiny ? 'shiny ' : '') + buddy.name, 112));
    } else pad.append(el('span', 'pc-pad-empty', 'No buddy yet'));
    const who = el('div', 'pc-who');
    const signed = hasIdentity();
    const name = el('h3', 'pc-name', signed ? getHandle() || 'Trainer' : 'Guest trainer');
    name.id = 'pc-trainer-name';
    who.append(el('p', 'pc-kicker', 'Trainer card'), name);
    if (buddy) {
      const line = el('p', 'pc-buddy-line');
      line.append(el('span', '', (p.buddy.shiny ? 'Shiny ' : '') + buddy.name + ' is with you'), ...buddy.types.map(typeChip));
      who.append(line);
    } else who.append(el('p', 'pc-buddy-line', 'Pick a buddy in Poké Gacha and it will wait here.'));
    const wallet = el('dl', 'pc-wallet');
    wallet.append(stat('Tokens', num(p.wallet.tokens)), stat('Coins', num(p.wallet.coins)), stat('Vouchers', num(p.wallet.vouchers)));
    who.append(wallet);
    const earned = el('ul', 'pc-earned');
    earned.setAttribute('aria-label', 'Titles and cosmetics');
    for (const t of p.titles) { const li = el('li', 'pc-earned-' + t.kind, t.text); earned.append(li); }
    if (p.titles.length) who.append(earned);
    if (!signed) {
      const note = el('p', 'pc-sync');
      const button = el('button', 'action', 'Sign in');
      button.type = 'button';
      button.onclick = signIn;
      note.append(el('span', '', 'Progress lives in this browser. Sign in to sync it to your account. '), button);
      who.append(note);
    }
    card.append(pad, who);
    return card;
  }

  function todayPanel(p) {
    const panel = el('section', 'pc-today');
    panel.setAttribute('aria-labelledby', 'pc-today-heading');
    const head = el('div', 'pc-panel-head');
    const h = el('h3', '', 'Today');
    h.id = 'pc-today-heading';
    const date = new Date(p.today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
    head.append(h, el('span', 'pc-panel-note', date));
    const list = el('ul', 'pc-checklist');
    const items = [
      ...DOKU_MODES.map(mode => ({ game: 'pokedoku', text: DOKU_NAMES[mode] + ' daily', done: p.doku.done[mode] })),
      { game: 'poke-idle', text: 'Poké Idle daily boss', done: p.idle.bossWon },
      { game: 'poke-gacha', text: 'Claim today\'s tokens', done: p.checklist.tokenClaimed },
      { game: 'poke-gacha', text: 'Gacha daily missions', done: !!p.checklist.missions && p.checklist.missions.done >= p.checklist.missions.total,
        note: p.checklist.missions ? p.checklist.missions.done + ' of ' + p.checklist.missions.total : null }
    ];
    for (const item of items) {
      const li = el('li', item.done ? 'done' : '');
      const button = el('button', 'pc-check');
      button.type = 'button';
      button.id = 'pc-today-' + items.indexOf(item);
      button.append(el('span', 'pc-box'), el('span', 'pc-check-text', item.text));
      if (item.note) button.append(el('span', 'pc-check-note', item.note));
      button.setAttribute('aria-label', item.text + (item.done ? ', done' : ', not done') + '. Open ' + nameOf(item.game));
      button.onclick = () => openGame(item.game, null, button);
      li.append(button);
      list.append(li);
    }
    const left = items.filter(i => !i.done).length;
    panel.append(head, list, el('p', 'pc-panel-foot', left ? left + (left === 1 ? ' thing left today.' : ' things left today.') + ' Resets at midnight Detroit time.' : 'All done for today. Resets at midnight Detroit time.'));
    return panel;
  }

  function stats(slug, p) {
    switch (slug) {
      case 'poke-idle': return [
        ['Pokédex', p.idle.dex === null ? null : num(p.idle.dex)],
        ['Prestige', p.idle.prestige === null ? null : num(p.idle.prestige)],
        ['Story', p.idle.story ? 'Year ' + p.idle.story.year + ', ch. ' + p.idle.story.chapter : null]];
      case 'pokedoku': return [
        ['Today', p.doku.present || Object.values(p.doku.done).some(Boolean) ? Object.values(p.doku.done).filter(Boolean).length + ' of 3' : null],
        ['Streak', p.doku.present ? num(p.doku.streak) : null, p.doku.present ? (p.doku.streak === 1 ? 'day' : 'days') : null]];
      case 'poke-gacha': return [
        ['Collection', p.gacha ? num(p.gacha.collection) : null, p.gacha ? 'of ' + fmt(p.gacha.total) : null],
        ['Tower defense', p.gacha ? num(p.gacha.stages) : null, p.gacha ? 'of ' + p.gacha.stageTotal + ' stages' : null],
        ['Eggs waiting', p.gacha ? num(p.gacha.eggs) : null, p.gacha && p.gacha.ready ? p.gacha.ready + ' ready' : null]];
      case 'shotgun-roulette': return [
        ['Wins', p.roulette.present ? p.roulette.normal + ' / ' + p.roulette.hard : null, p.roulette.present ? 'Normal / Hard' : null],
        ['Best streak', p.roulette.present ? num(p.roulette.streak) : null],
        ['Cap left today', p.roulette.present ? num(p.roulette.capLeft) : null, p.roulette.present ? 'tokens' : null]];
      case 'relic-song': return [
        ['Badges', p.relic.badges === null ? null : p.relic.badges + ' of 4'],
        ['Best rank', p.relic.rank],
        ['Hidden tracks', p.relic.present ? p.relic.hidden.filter(Boolean).length + ' of ' + p.relic.hidden.length : null]];
      case 'magma-storm': return [
        ['Wins', p.magma.present ? p.magma.normal + ' / ' + p.magma.hard : null, p.magma.present ? 'Normal / Hard' : null],
        ['Best streak', p.magma.present ? num(p.magma.streak) : null],
        ['Cap left today', p.magma.present ? num(p.magma.capLeft) : null, p.magma.present ? 'tokens, shared' : null]];
      default: return [];
    }
  }

  function badgeFor(slug) {
    if (FRESH_GAMES.includes(slug)) return 'New';
    const updated = lastUpdate(slug), launched = LAUNCHED[slug];
    const fresh = date => date && (Date.parse(dailyDate()) - Date.parse(date)) / 864e5 <= 7;
    if (fresh(updated) && updated !== launched) return 'Updated';
    return null;
  }

  function tile(slug, p) {
    const look = GAME_LOOK[slug] || { accent: 'idle', type: 'Normal', line: '' };
    const card = el('article', 'pc-tile');
    card.dataset.accent = look.accent;
    const headingId = 'pc-tile-' + slug;
    card.setAttribute('aria-labelledby', headingId);
    const preview = el('div', 'pc-preview');
    if (PREVIEWS[slug]) {
      const img = el('img');
      img.src = PREVIEWS[slug];
      img.alt = '';
      img.width = 384; img.height = 240;
      img.decoding = 'async';
      preview.append(img);
    }
    const badge = badgeFor(slug);
    if (badge) preview.append(el('span', 'pc-flag', badge));
    const body = el('div', 'pc-tile-body');
    const title = el('h3', 'pc-tile-name', nameOf(slug));
    title.id = headingId;
    body.append(title, el('p', 'pc-tile-line', look.line));
    const list = el('dl', 'pc-tile-stats');
    for (const [label, value, note] of stats(slug, p)) list.append(stat(label, value, note));
    body.append(list);
    const button = el('button', 'pc-continue', 'Continue');
    button.type = 'button';
    button.id = 'poke-continue-' + slug;
    button.setAttribute('aria-label', 'Continue ' + nameOf(slug));
    button.onclick = () => openGame(slug, null, button);
    const foot = el('div', 'pc-tile-foot');
    foot.append(typeChip(look.type), button);
    body.append(foot);
    card.append(preview, body);
    return card;
  }

  function lower(p) {
    const wrap = el('div', 'pc-lower');
    const totals = el('section', 'pc-totals');
    totals.setAttribute('aria-label', 'Across all five games');
    totals.append(el('h3', 'pc-lower-head', 'Across the games'));
    const grid = el('dl', 'pc-total-grid');
    grid.append(
      stat('Shinies', num(p.totals.shinies)),
      stat('Species seen', num(p.totals.species), 'no repeats'),
      stat('Tokens earned', num(p.totals.tokensEarned)),
      stat('Trophies', num(p.totals.trophies)));
    totals.append(grid);

    const secrets = el('section', 'pc-secrets');
    secrets.setAttribute('aria-label', 'Secrets');
    secrets.append(el('h3', 'pc-lower-head', 'Secrets found'));
    const big = el('p', 'pc-secret-count');
    big.append(num(p.secrets.found, 'pc-num pc-secret-n'), el('span', 'pc-secret-of', ' / ' + p.secrets.total));
    const pips = el('div', 'pc-pips');
    pips.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < p.secrets.total; i++) pips.append(el('span', i < p.secrets.found ? 'pc-pip on' : 'pc-pip'));
    secrets.append(big, pips, el('p', 'pc-secret-note', p.secrets.found >= p.secrets.total ? 'Every one of them. Nice.' : 'Some games keep things to themselves.'));

    const news = el('section', 'pc-news');
    news.setAttribute('aria-label', 'News');
    const head = el('div', 'pc-panel-head');
    const all = el('a', 'text-link', 'Full changelog');
    all.href = './changelog.html';
    head.append(el('h3', 'pc-lower-head', 'News'), all);
    const list = el('ol', 'pc-news-list');
    const items = pokeNews(5);
    for (const item of items) {
      const li = el('li');
      const time = el('time', 'pc-news-date', new Date(item.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
      time.dateTime = item.date;
      li.append(time, el('span', 'pc-news-text', item.subject), typeChip(GAME_LOOK[item.game].type));
      li.lastChild.title = nameOf(item.game);
      list.append(li);
    }
    if (!items.length) list.append(el('li', 'pc-news-empty', 'Nothing new yet.'));
    news.append(head, list);
    wrap.append(totals, secrets, news);
    return wrap;
  }

  let counted = false;
  function countUp() {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.reduceMotion === 'true';
    const nodes = [...root.querySelectorAll('[data-count]')];
    if (still || !nodes.length) return;
    const start = performance.now(), length = 700;
    const frame = now => {
      const t = Math.min(1, (now - start) / length), ease = 1 - Math.pow(1 - t, 3);
      for (const node of nodes) node.textContent = fmt(Math.round(Number(node.dataset.count) * ease));
      if (t < 1) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  /** Paint the page from storage. `fresh` is true when the player has just arrived: numbers count up once. */
  function render({ fresh = false } = {}) {
    if (!root) return;
    let p;
    try { p = readPokeProgress(); } catch (error) { console.error('Bored: the Poké Center could not read progress.', error); return; }
    const body = root.querySelector('#poke-body');
    const top = el('div', 'pc-top');
    top.append(trainerCard(p), todayPanel(p));
    const tiles = el('div', 'pc-tiles');
    for (const slug of games) tiles.append(tile(slug, p));
    body.replaceChildren(top, tiles, lower(p));
    if (fresh && !counted) { counted = true; countUp(); }
  }
  function leave() { counted = false; }

  return { render, leave, games };
}
