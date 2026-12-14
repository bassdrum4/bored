// The Poké Center (#poke): one page for the arcade's Pokémon games and the player's progress across them.
// Tabs: Home, Collection, Quests, Locker and Secrets (#poke, #poke/collection, #poke/quests, #poke/locker,
// #poke/secrets).
//
// It reads what the games already keep in this browser (their own saves) and the wallet ledger
// (src/hub/rewards.js), the same copy the account syncs. A save that is missing, broken or from another version
// reads as null, and the page shows "-" for what it would have said. It writes in three places only, each
// through the ledger code the games already use, so nothing can pay twice: the Locker (the buddy through
// gacha.js setBuddy, everything else through src/hub/locker.js), the day's token claim (src/hub/claims.js),
// and its own first-seen dates for secrets (bored.poke-center.seen.v1) and the hints toggle
// (bored.poke-center.prefs.v1), which no game reads.
import { ORDER, LAUNCHED } from '../games/catalog.js';
import { isNewGame } from './popularity.js';
import { PREVIEWS, POKEMON_GAMES } from '../games/discovery.js';
import { dailyDate, dailyStreak } from '../daily.js';
import { readStored, writeStored, readStoredPrefix } from './store.js';
import { element } from './dom.js';
import { readWallet, writeWallet, walletBalance, walletTrophies, walletTrophyList, DOKU_MODES } from './rewards.js';
import { gachaState, collectorState, setBuddy, skinById, mon, lineOf } from './gacha.js';
import { tdState, STAGES } from './td.js';
import { rouletteGames, rouletteStreak, rouletteWonOn, ROULETTE } from './roulette.js';
import { magmaGames, magmaStreak } from './magma.js';
import { getHandle, hasIdentity } from './backend.js';
import { buddyPicture } from './buddy-picture.js';
import { readSecrets } from './secrets.js';
import { readEquipped, equip, TITLES, HATS, NOTE_SKINS, SHOWCASE_SIZE } from './locker.js';
import { addMedal } from './invites.js';
import { createCollection } from './poke-center-collection.js';
import { IDLE_SP, idleSpOf } from './sp-idle.js';
import { ownedSpLooks, lockedSpLooks, spLookFor, setSpLook } from './sp-looks.js';

const SPRITES = './games/content/pokedoku/sprites/';
const SEEN_KEY = 'bored.poke-center.seen.v1', PREFS_KEY = 'bored.poke-center.prefs.v1';
export const POKE_TABS = Object.freeze([['home', 'Home'], ['collection', 'Collection'], ['quests', 'Quests'], ['locker', 'Locker'], ['secrets', 'Secrets']]);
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
// Poké Idle's special editions (poke-idle.html SPECIALS): a box entry wearing one has `special` set to its id.
// The list lives in src/hub/sp-idle.js, shared with every game that draws an SP look.
export const IDLE_LOOKS = Object.freeze(IDLE_SP.map(s => ({ ...s, art: './' + s.art })));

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
  const saves = [classic, storySave].filter(Boolean);
  return {
    present: !!(classic || storySave),
    dex: classicDex ? classicDex.size : null,
    prestige: classic ? classic.prestige || 0 : null,
    story: story ? { year: story.year || 1, chapter: storyChapter(story) } : null,
    species: [...(classicDex || []), ...storyDex],
    shinies: shinyIn(classic) + shinyIn(storySave),
    bossWon,
    cleared: { 1: !!cleared[1], 2: !!cleared[2], 3: !!cleared[3] },
    // Titles and cosmetics the Story save has earned.
    title: cleared[3] ? story.title || 'Field Researcher' : null,
    hat: !!(story && story.hatOwned),
    ach: object(storySave && storySave.ach),
    snakes: !!(story && (object(story.ch)["y3-hof"] || object(story.ch)["y2-crown"])),
    red: !!(story && (story.epilogue || cleared[1] || cleared[2] || cleared[3])),
    anyShiny: saves.some(s => Object.values(s.box).some(b => b && b.shiny) || keys(s.lifeShiny).length > 0),
    tower: Math.max(0, ...saves.map(s => Number(object(s.tower).best) || 0)),
    looks: new Set(saves.flatMap(s => Object.values(s.box).map(b => b && b.special).filter(Boolean)))
  };
}

// Pokédoku writes one summary per day and mode: bored.pokedoku.sum-<date>-<mode> = { points, finished }.
function readDoku(today) {
  const sums = readStoredPrefix('bored.pokedoku.sum-');
  const days = new Set();
  let firstDoku = null;
  for (const [key, value] of Object.entries(sums)) {
    const match = key.match(/^(\d{4}-\d{2}-\d{2})-(doku|inverse|shiny)$/);
    if (!match || object(value).finished !== true) continue;
    days.add(match[1]);
    if (match[2] === 'doku' && (!firstDoku || match[1] < firstDoku)) firstDoku = match[1];
  }
  const done = Object.fromEntries(DOKU_MODES.map(mode => [mode, object(sums[today + '-' + mode]).finished === true]));
  return { present: Object.keys(sums).length > 0, done, streak: dailyStreak([...days], today).current, firstDoku, days: [...days].sort() };
}

// Relic Song: bored.relic-song.save.v2 = { best: { 'song:diff': { rank } }, badges: { 0-3 gyms, 4 the finale },
//   hidden: { <track's hidden id>: ms }, hiddenV }: hidden tracks an event opened. A save without hiddenV is from
//   before those were kept, and keeps what it had open then (src/hub/secrets.js).
// its options (bored.relic-song.opts.v1) hold the note skin it last used.
const RANKS = ['C', 'B', 'A', 'S', 'V'];
function readRelic() {
  const save = readStored('bored.relic-song.save.v2', null);
  const ok = save && typeof save === 'object';
  const badges = ok ? [0, 1, 2, 3].filter(i => object(save.badges)[i]).length : null;
  let rank = -1;
  if (ok) for (const best of Object.values(object(save.best))) rank = Math.max(rank, RANKS.indexOf(object(best).rank));
  const opts = object(readStored('bored.relic-song.opts.v1', null));
  return { present: !!ok, badges, rank: rank >= 0 ? RANKS[rank] : null, allBadges: ok ? object(save.badges) : {},
    hidden: ok ? object(save.hidden) : {}, legacy: !!ok && save.hiddenV !== 1,
    snakesKept: ok ? save.snakesKept : null,
    skin: typeof opts.skin === 'string' ? opts.skin : null };
}

/** What src/hub/secrets.js checks, from the saves above and the ledger. */
function secretContext({ idle, doku, relic, penguin, entries, games }) {
  const hard = games.filter(game => game.mode === 'hard' && game.won);
  let tenPull = false;
  for (const entry of Object.values(entries)) {
    const x = object(entry.x);
    if (Array.isArray(x.e) && x.e.length >= 10 && entry.g && Object.values(entry.g).some(n => n < 0)) {
      const at = (Number(entry.at) || 0) * 1000;
      if (!tenPull || at < tenPull) tenPull = at || true;
    }
  }
  return {
    cleared: idle.cleared, idleAch: idle.ach, idleRed: idle.red, idleShiny: idle.anyShiny, idleTower: idle.tower,
    idleSnakes: idle.snakes, relicSnakesKept: relic.snakesKept,
    relicBadges: relic.allBadges, relicHidden: relic.hidden, relicLegacy: relic.legacy, penguin, tenPull,
    originWin: hard.length ? (hard[0].at * 1000 || true) : false,
    dokuSolved: doku.firstDoku ? Date.parse(doku.firstDoku + 'T12:00:00Z') : false,
    // The rest read these directly (src/hub/secrets.js): the wallet ledger (Poké TD runs, Shotgun Roulette's and
    // Magma Storm's Story endings and secrets), the days a Pokédoku daily was finished, and Pokédoku's own secrets.
    entries, dokuDays: doku.days, dokuSecrets: object(readStored('bored.pokedoku.secrets', null))
  };
}

// Found secrets the saves don't date are dated the first time the Center sees them.
function datedSecrets(ctx) {
  const seen = object(readStored(SEEN_KEY, null));
  const list = readSecrets(ctx, seen);
  let changed = false;
  for (const s of list) if (s.found && !seen[s.id]) { seen[s.id] = s.at || Date.now(); changed = true; }
  if (changed) writeStored(SEEN_KEY, seen);
  return list.map(s => s.found && !s.at ? { ...s, at: seen[s.id] } : s);
}

/** Everything the page shows, read once. Pure apart from reading storage (and the secrets' first-seen dates). */
export function readPokeProgress(today = dailyDate()) {
  const wallet = readWallet(), entries = wallet.entries, balance = walletBalance(wallet);
  const active = !!entries.on;
  const idle = readIdle(today, entries);
  const doku = readDoku(today);
  let gacha = null, collector = null, td = null;
  try { gacha = gachaState(wallet, today); collector = collectorState(wallet, today); td = tdState(wallet, today); } catch {}
  const games = rouletteGames(wallet);
  const relic = readRelic();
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
  const secrets = datedSecrets(secretContext({ idle, doku, relic, penguin, entries, games }));
  const equipped = readEquipped(wallet);
  const trophies = walletTrophies(wallet);
  return {
    today, active,
    wallet: { tokens: balance.chips || 0, coins: balance.coins || 0, vouchers, dust: balance.dust || 0 },
    buddy: gacha ? gacha.buddy : null,
    idle, doku, relic, roulette, magma, gachaState: gacha, collector, equipped, td,
    trophyList: (() => { try { return walletTrophyList(wallet, today); } catch { return []; } })(),
    gacha: active && gacha ? {
      collection: collector ? collector.count : 0, total: collector ? collector.total : 0,
      stages: stagesCleared, stageTotal: STAGES.length, badges: td ? td.badges.length : 0,
      eggs: gacha.eggs.length, ready: gacha.eggs.filter(egg => egg.ready).length, skins
    } : null,
    checklist: {
      tokenClaimed: !!entries['chips:login:' + today],
      missions: active && td ? { done: td.daily.filter(m => m.done).length, total: td.daily.length } : null
    },
    totals: {
      shinies: idle.shinies + shinyLines + (collector ? collector.shiny.length : 0),
      species: species.size,
      tokensEarned,
      trophies: trophies.length
    },
    trophies,
    secrets
  };
}

/* ── The Locker's inventory ──────────────────────────────────────────────── */

/** Every cosmetic the Locker lists, with whether it's unlocked and what to show while it isn't. */
export function lockerItems(p) {
  const y3 = p.idle.cleared[3];
  const lock = (have, gate, hint) => have ? { have: true } : gate === 'story' && !y3 ? { have: false, hint: 'Finish the story first.' } : { have: false, hint };
  return {
    titles: TITLES.map(t => ({ ...t, ...lock(t.id === 'field-researcher' && !!p.idle.title, 'story', '') })),
    hats: HATS.map(h => ({ ...h, ...lock(h.id === 'golden-top-hat' && p.idle.hat, 'story', '') })),
    notes: NOTE_SKINS.map(s => ({ ...s,
      ...(s.id === 'classic' ? { have: true } : s.id === 'charm' ? lock(p.idle.cleared[1], null, 'Finish a year of Poké Idle\'s Story.')
        : lock(p.idle.cleared[2], null, 'Finish a second year of Poké Idle\'s Story.')) })),
    looks: IDLE_LOOKS.map(l => ({ ...l, ...lock(p.idle.looks.has(l.id), l.gate, l.hint || '') })),
    // Every SP look, Poké Gacha skin or Poké Idle special (src/hub/sp-looks.js): the owned ones, and the rest, locked,
    // with the same hints and the same Story rule as everything else here.
    sp: p.gachaState ? {
      owned: ownedSpLooks(p.gachaState),
      locked: lockedSpLooks(p.gachaState).map(l => ({ ...l, ...lock(false, l.gate, l.hint) }))
    } : { owned: [], locked: [] }
  };
}
// The note skin Relic Song draws: the shared store's, else the one its own options last saved.
export function noteSkinOf(p) {
  const id = p.equipped.note || p.relic.skin || 'classic';
  const item = lockerItems(p).notes.find(s => s.id === id);
  return item && item.have ? id : 'classic';
}
// Every species the player owns, for the buddy and showcase picker: TD lines' species and the Full Dex.
function ownedSpecies(p) {
  const out = new Map();
  const gs = p.gachaState, col = p.collector;
  if (gs) for (const n of gs.owned) out.set(n, { td: true, shiny: !!(gs.lines[lineOf(n)] || {}).shiny });
  if (col) for (const n of col.owned) {
    const was = out.get(n);
    out.set(n, { td: !!was?.td, shiny: !!was?.shiny || col.shiny.includes(n), full: true });
  }
  return [...out].map(([species, o]) => ({ species, ...o })).sort((a, b) => a.species - b.species);
}
// The looks one owned species can wear as the buddy: normal, shiny, and each SP skin its line owns that covers it.
function buddyLooks(p, species) {
  const gs = p.gachaState, held = gs && gs.lines[lineOf(species)];
  const own = ownedSpecies(p).find(o => o.species === species);
  if (!own) return [];
  const out = [{ id: 'normal', name: 'Normal' }];
  if (own.shiny) out.push({ id: 'shiny', name: 'Shiny', shiny: true });
  // A granted skin (gacha.js cfg:grant:sp) is worn by a Full Dex buddy too, not only a TD line.
  for (const id of new Set([...((held && held.skins) || []), ...((gs && gs.granted) || [])])) {
    const skin = skinById(id);
    if (skin && skin.forms.includes(species)) out.push({ id, name: skin.name + ' (SP)', skin: id });
  }
  // A Poké Idle special the player owns, on its own species (a look only outside Poké Idle).
  for (const sp of IDLE_SP) if (sp.species === species && ((gs && gs.idleOwned) || []).includes(sp.id)) out.push({ id: 'idle-' + sp.id, name: sp.name + ' (SP)', skin: 'idle-' + sp.id });
  return out;
}

/* ── News ────────────────────────────────────────────────────────────────── */

const GAME_WORDS = {
  'poke-idle': /pok[eé] ?idle|pokeclicker|story mode|battle tower|prestige/i,
  pokedoku: /pok[eé]doku|inverse doku|shiny hunt/i,
  'poke-gacha': /pok[eé] ?gacha|pok[eé] ?td|tower defen[cs]e|team rocket|collector/i,
  'shotgun-roulette': /shotgun roulette|roulette|giratina/i,
  'relic-song': /relic song|meloetta/i,
  'magma-storm': /magma storm|heatran/i
};
// Entries that would name or point at a secret stay off this page; the full changelog still has them.
const SPOILERS = /secret|hidden|easter|egg hunt|year 3|the thaw|penguin|dealer|origin forme/i;
// The generated changelog is 56 kB of commit history, and this page is the only
// hub screen that reads it. It loads when the page opens instead of on every
// visit to the arcade; the page repaints itself once it arrives.
let changelog = null, changelogLoading = null, newsHook = null;
function changelogEntries() {
  if (changelog) return changelog;
  if (!changelogLoading) {
    changelogLoading = import('../changelog-data.js')
      .then(mod => { changelog = Array.isArray(mod.CHANGELOG) ? mod.CHANGELOG : []; return changelog; })
      .catch(() => (changelog = []))
      .finally(() => { changelogLoading = null; try { newsHook?.(); } catch { /* the page is closed */ } });
  }
  return changelog || [];
}
export function onChangelogLoaded(fn) { newsHook = fn; }
export function changelogReady() { return changelog !== null; }
// Housekeeping commits (tests, CI, docs) are not news to a player.
const CHORES = /\b(CI|tests?|assertions?|lint|docs?|refactor|telemetry|analytics)\b/i;
export function pokeNews(limit = 5) {
  const out = [];
  for (const entry of changelogEntries()) {
    if (out.length >= limit) break;
    const subject = String(entry.subject || '');
    if (SPOILERS.test(subject) || CHORES.test(subject)) continue;
    const game = Object.keys(GAME_WORDS).find(slug => GAME_WORDS[slug].test(subject));
    if (game) out.push({ date: entry.date, subject, game });
  }
  return out;
}
function lastUpdate(slug) {
  return changelogEntries().find(entry => GAME_WORDS[slug]?.test(String(entry.subject || '')) && !SPOILERS.test(String(entry.subject || '')))?.date || null;
}

/* ── The page ────────────────────────────────────────────────────────────── */

// Each game's colour on this page, the type it wears as a tag, and how much its preview is evened out so the
// five read as one set (bright boards are toned down, dark scenes lifted).
const GAME_LOOK = {
  'poke-idle': { accent: 'idle', type: 'Grass', line: 'Idle battles, a Pokédex and a three-year Story.', tone: 'bright' },
  pokedoku: { accent: 'doku', type: 'Water', line: 'Three new puzzles every day.', tone: 'bright' },
  'poke-gacha': { accent: 'gacha', type: 'Electric', line: 'Hatch a squad and hold off Team Rocket.', tone: 'bright' },
  'shotgun-roulette': { accent: 'roulette', type: 'Ghost', line: 'Bet tokens against Giratina.', tone: 'dark' },
  'relic-song': { accent: 'relic', type: 'Psychic', line: 'Win Meloetta\'s song back from its gyms.', tone: 'dark' },
  'magma-storm': { accent: 'magma', type: 'Fire', line: 'Keep the fire off your shrine. Bet tokens against Heatran.', tone: 'dark' }
};
const DOKU_NAMES = { doku: 'Pokédoku', inverse: 'Inverse Doku', shiny: 'Shiny Hunt' };
const DASH = '-';
const fmt = n => Number.isFinite(n) ? n.toLocaleString('en-US') : DASH;
const dayText = (ms, year = false) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'America/Detroit' });

const el = element;
function button(className, text, onClick, label) {
  const b = el('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  b.onclick = onClick;
  return b;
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
function stat(label, value, note) {
  const row = el('div', 'pc-stat');
  row.append(el('dt', '', label));
  const dd = el('dd');
  dd.append(value instanceof Node ? value : el('span', 'pc-num', value === null || value === undefined ? DASH : String(value)));
  if (note) dd.append(el('span', 'pc-stat-note', note));
  row.append(dd);
  return row;
}
function panelHead(text, note, id) {
  const head = el('div', 'pc-panel-head');
  const h = el('h3', '', text);
  if (id) h.id = id;
  head.append(h);
  if (note instanceof Node) head.append(note); else if (note) head.append(el('span', 'pc-panel-note', note));
  return head;
}
const nameOfSpecies = n => mon(n)?.name || '#' + n;

export function createPokeCenter({ openGame, signIn, claims = null, gacha = null, onWalletChange = () => {} }) {
  const root = document.getElementById('poke');
  const games = POKEMON_GAMES.filter(slug => ORDER.some(([id]) => id === slug));
  // The changelog arrives after the page is drawn; repaint when it does.
  onChangelogLoaded(() => { if (root && !root.hidden) render(); });
  const nameOf = slug => ORDER.find(([id]) => id === slug)?.[1] || slug;
  let tab = 'home';
  // The Locker's selection in its picker, kept while the page re-renders.
  let picked = null, filter = '', typeFilter = '', claiming = false, notice = '';
  const prefs = () => ({ hints: true, ...object(readStored(PREFS_KEY, null)) });
  // Collection and Quests (src/hub/poke-center-collection.js); `view` keeps their filters and picks between renders.
  const tabs = createCollection({ gacha: typeof gacha === 'function' ? gacha() : gacha, claims, openGame, signIn, nameOf, view: {},
    render: () => render(), setTab: (...a) => setTab(...a) });

  // Writes go through the ledger, then the hub syncs the account and redraws the header (main.js).
  function commit(result) {
    if (!result || !result.ok) return false;
    writeWallet(result.wallet);
    try { onWalletChange(); } catch {}
    render();
    return true;
  }

  /* ── Home ── */

  function trainerCard(p) {
    const card = el('section', 'pc-trainer');
    card.setAttribute('aria-labelledby', 'pc-trainer-name');
    const pad = el('div', 'pc-pad');
    const buddy = p.buddy && mon(p.buddy.species);
    const hat = p.equipped.hat === 'golden-top-hat' && p.idle.hat;
    pad.append(buddyPicture(buddy ? p.buddy : null, { px: 184, hat, label: buddy ? 'Buddy: ' + (p.buddy.shiny ? 'shiny ' : '') + buddy.name + (p.buddy.skin ? ' (SP)' : '') : '' }));
    if (!buddy) pad.append(el('span', 'pc-pad-empty', 'No buddy yet'));
    const who = el('div', 'pc-who');
    const signed = hasIdentity();
    const name = el('h3', 'pc-name', signed ? getHandle() || 'Trainer' : 'Guest trainer');
    name.id = 'pc-trainer-name';
    // The invite name treatment (or a personal style such as Prof Penguin), as everywhere else the hub prints it.
    if (signed && getHandle()) addMedal(name, getHandle());
    const title = p.equipped.title && TITLES.find(t => t.id === p.equipped.title);
    const kicker = el('p', 'pc-kicker', title && p.idle.title ? title.name : 'Trainer card');
    if (title && p.idle.title) kicker.classList.add('pc-titled');
    who.append(kicker, name);
    const line = el('p', 'pc-buddy-line');
    if (buddy) line.append(el('span', '', (p.buddy.shiny ? 'Shiny ' : '') + buddy.name + (p.buddy.skin ? ' (SP)' : '') + ' is with you'), ...buddy.types.map(typeChip));
    else line.append(el('span', '', 'Pull one in the Collection, then pick it as your buddy in the Locker.'));
    who.append(line);
    const wallet = el('dl', 'pc-wallet');
    wallet.append(stat('Tokens', num(p.wallet.tokens)), stat('Coins', num(p.wallet.coins)), stat('Vouchers', num(p.wallet.vouchers)), stat('Dust', num(p.wallet.dust)));
    who.append(wallet);
    const top = el('div', 'pc-trainer-top');
    top.append(pad, who);
    card.append(top, showcase(p), earned(p));
    if (!signed) {
      const note = el('p', 'pc-sync');
      note.append(el('span', '', 'Progress lives in this browser. Sign in to sync it to your account. '), button('action', 'Sign in', signIn));
      card.append(note);
    }
    return card;
  }

  // Three favourites, chosen in the Locker; empty slots say where to choose them.
  function showcase(p) {
    const box = el('div', 'pc-showcase');
    box.setAttribute('aria-label', 'Showcase');
    box.append(el('p', 'pc-mini-head', 'Showcase'));
    const row = el('div', 'pc-show-row');
    const list = (p.equipped.showcase || []).filter(n => ownedSpecies(p).some(o => o.species === n));
    for (let i = 0; i < SHOWCASE_SIZE; i++) {
      const n = list[i];
      const slot = el('div', 'pc-show-slot' + (n ? '' : ' empty'));
      if (n) {
        const own = ownedSpecies(p).find(o => o.species === n);
        slot.append(buddyPicture({ species: n, shiny: false, skin: null }, { px: 72, label: nameOfSpecies(n) }), el('span', 'pc-show-name', nameOfSpecies(n)));
        if (own && own.shiny) slot.title = nameOfSpecies(n) + ' (you have a shiny)';
      } else {
        slot.append(button('pc-show-add', '+', () => setTab('locker', '#pc-locker-showcase'), 'Choose a showcase Pokémon in the Locker'), el('span', 'pc-show-name', 'Empty'));
      }
      row.append(slot);
    }
    box.append(row);
    return box;
  }

  // Badges and trophies: what's been earned, as small labels; a count where there are many.
  function earned(p) {
    const box = el('div', 'pc-earned-box');
    box.append(el('p', 'pc-mini-head', 'Badges and trophies'));
    const list = el('ul', 'pc-earned');
    list.setAttribute('aria-label', 'Badges and trophies');
    const add = (kind, text, title) => { const li = el('li', 'pc-earned-' + kind, text); if (title) li.title = title; list.append(li); };
    if (p.idle.title) add('title', p.idle.title, 'Title: Poké Idle Story');
    if (p.idle.hat) add('cosmetic', 'Golden top hat', 'Poké Idle Story');
    if (p.idle.prestige > 0) add('rank', 'Prestige ' + p.idle.prestige, 'Poké Idle');
    if (p.relic.badges) add('rank', p.relic.badges + (p.relic.badges === 1 ? ' gym badge' : ' gym badges'), 'Relic Song');
    if (p.gacha && p.gacha.badges) add('rank', p.gacha.badges + ' TD ' + (p.gacha.badges === 1 ? 'badge' : 'badges'), 'Poké TD');
    if (p.gacha && p.gacha.skins) add('cosmetic', p.gacha.skins === 1 ? '1 SP skin' : p.gacha.skins + ' SP skins', 'Poké TD');
    const sets = p.collector ? p.collector.sets.filter(s => s.claimed) : [];
    for (const s of sets.slice(0, 4)) add('set', s.name, 'Collector set');
    if (sets.length > 4) add('set', '+' + (sets.length - 4) + ' more sets');
    const trophies = p.trophies.length;
    if (trophies) add('trophy', trophies + (trophies === 1 ? ' trophy' : ' trophies'), p.trophies.slice(0, 6).map(t => t.name).join(', '));
    if (!list.children.length) list.append(el('li', 'pc-earned-none', 'Nothing yet. Badges, titles and trophies from all five games land here.'));
    box.append(list);
    return box;
  }

  function todayPanel(p) {
    const panel = el('section', 'pc-today');
    panel.setAttribute('aria-labelledby', 'pc-today-heading');
    const date = new Date(p.today + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
    const list = el('ul', 'pc-checklist');
    const missions = p.checklist.missions;
    const items = [
      ...DOKU_MODES.map(mode => ({ game: 'pokedoku', text: DOKU_NAMES[mode] + ' daily', done: p.doku.done[mode], where: 'Open Pokédoku' })),
      { game: 'poke-idle', text: 'Poké Idle daily boss', done: p.idle.bossWon, where: 'Open Poké Idle' },
      { id: 'claim', text: claiming ? 'Claiming…' : p.checklist.tokenClaimed ? 'Today\'s tokens claimed' : 'Claim today\'s tokens', done: p.checklist.tokenClaimed,
        note: p.checklist.tokenClaimed ? null : hasIdentity() ? '+' + fmt(claims ? claims.state().daily.amount : 300) : 'sign in',
        where: hasIdentity() ? 'Claim them now' : 'Sign in to claim them', go: claimTokens },
      { id: 'missions', text: 'Poké TD daily missions', done: !!missions && missions.done >= missions.total,
        note: missions ? missions.done + ' of ' + missions.total : null, where: 'Open the Quests tab', go: () => setTab('quests') }
    ];
    items.forEach((item, i) => {
      const li = el('li', item.done ? 'done' : '');
      const b = el('button', 'pc-check');
      b.type = 'button';
      b.id = 'pc-today-' + (item.id || i);
      b.append(el('span', 'pc-box'), el('span', 'pc-check-text', item.text));
      if (item.note) b.append(el('span', 'pc-check-note', item.note));
      b.append(el('span', 'pc-check-go', item.id === 'claim' && !item.done && hasIdentity() ? 'Claim' : 'Go ›'));
      b.setAttribute('aria-label', item.text + (item.done ? ', done' : ', not done') + '. ' + item.where);
      b.onclick = item.go || (() => openGame(item.game, null, b));
      if (item.id === 'claim' && (item.done || claiming)) b.disabled = true;
      li.append(b);
      list.append(li);
    });
    const left = items.filter(i => !i.done).length;
    const foot = notice || (left ? left + (left === 1 ? ' thing left today.' : ' things left today.') + ' Resets at midnight Detroit time.' : 'All done for today. Resets at midnight Detroit time.');
    panel.append(panelHead('Today', date, 'pc-today-heading'), list, el('p', 'pc-panel-foot', foot));
    return panel;
  }

  async function claimTokens() {
    if (!hasIdentity()) { signIn(); return; }
    if (!claims || claiming) return;
    claiming = true; notice = ''; render();
    let result;
    try { result = await claims.claim('daily'); } catch { result = { ok: false, reason: 'server' }; }
    claiming = false;
    notice = result.ok ? fmt(result.tokens) + ' tokens claimed.' : result.reason === 'claimed' ? 'Already claimed today.' : result.reason === 'signin' ? 'Sign in again to claim.' : 'Could not reach the server. Try again in a moment.';
    render();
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
        ['Tower defense', p.gacha ? num(p.gacha.stages) : null, p.gacha ? 'of ' + p.gacha.stageTotal + ' stages' : null],
        ['Eggs waiting', p.gacha ? num(p.gacha.eggs) : null, p.gacha && p.gacha.ready ? p.gacha.ready + ' ready' : null],
        ['Collection', p.gacha ? num(p.gacha.collection) : null, p.gacha ? 'of ' + fmt(p.gacha.total) : null]];
      case 'shotgun-roulette': return [
        ['Wins', p.roulette.present ? p.roulette.normal + ' / ' + p.roulette.hard : null, p.roulette.present ? 'Normal / Hard' : null],
        ['Best streak', p.roulette.present ? num(p.roulette.streak) : null],
        ['Cap left today', p.roulette.present ? num(p.roulette.capLeft) : null, p.roulette.present ? 'tokens' : null]];
      case 'relic-song': {
        const tracks = p.secrets.filter(s => s.game === 'relic-song');
        return [
          ['Badges', p.relic.badges === null ? null : p.relic.badges + ' of 4', p.relic.present ? 'Kanto' : null],
          ['Best rank', p.relic.rank],
          ['Hidden tracks', p.relic.present ? tracks.filter(s => s.found).length + ' of ' + tracks.length : null]];
      }
      case 'magma-storm': return [
        ['Wins', p.magma.present ? p.magma.normal + ' / ' + p.magma.hard : null, p.magma.present ? 'Normal / Hard' : null],
        ['Best streak', p.magma.present ? num(p.magma.streak) : null],
        ['Cap left today', p.magma.present ? num(p.magma.capLeft) : null, p.magma.present ? 'tokens, shared' : null]];
      default: return [];
    }
  }

  function badgeFor(slug) {
    if (isNewGame(slug, LAUNCHED)) return 'New';
    const updated = lastUpdate(slug), launched = LAUNCHED[slug];
    const fresh = date => date && (Date.parse(dailyDate()) - Date.parse(date)) / 864e5 <= 7;
    if (fresh(updated) && updated !== launched?.slice(0, 10)) return 'Updated';
    return null;
  }

  function tile(slug, p) {
    const look = GAME_LOOK[slug] || { accent: 'idle', type: 'Normal', line: '', tone: 'mid' };
    const card = el('article', 'pc-tile');
    card.dataset.accent = look.accent;
    const headingId = 'pc-tile-' + slug;
    card.setAttribute('aria-labelledby', headingId);
    const preview = el('div', 'pc-preview');
    preview.dataset.tone = look.tone;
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
    const b = button('pc-continue', 'Continue', null, 'Continue ' + nameOf(slug));
    b.id = 'poke-continue-' + slug;
    b.onclick = () => openGame(slug, null, b);
    const foot = el('div', 'pc-tile-foot');
    foot.append(typeChip(look.type), b);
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

    // The secrets: the count, the last one found, and the way to the full list.
    const found = p.secrets.filter(s => s.found);
    const secrets = el('button', 'pc-secrets');
    secrets.type = 'button';
    secrets.id = 'pc-secrets-card';
    secrets.setAttribute('aria-label', found.length + ' of ' + p.secrets.length + ' secrets found. Open the Secrets tab');
    secrets.onclick = () => setTab('secrets');
    secrets.append(el('h3', 'pc-lower-head', 'Secrets'));
    const big = el('p', 'pc-secret-count');
    big.append(num(found.length, 'pc-num pc-secret-n'), el('span', 'pc-secret-of', ' / ' + p.secrets.length + ' found'));
    const pips = el('div', 'pc-pips');
    pips.setAttribute('aria-hidden', 'true');
    for (const s of p.secrets) pips.append(el('span', s.found ? 'pc-pip on' : 'pc-pip'));
    const last = found.filter(s => !s.folded).sort((a, b) => (b.at || 0) - (a.at || 0))[0];
    const lastLine = el('p', 'pc-secret-last');
    if (last) lastLine.append(el('span', 'pc-secret-kicker', 'Last found'), el('b', '', last.name), el('span', '', ' · ' + nameOf(last.game) + (last.at ? ' · ' + dayText(last.at) : '')));
    else lastLine.append(el('span', '', found.length ? 'Some games keep things to themselves.' : 'None yet. Some games keep things to themselves.'));
    secrets.append(big, pips, lastLine, el('span', 'pc-secret-more', 'See the list ›'));

    const news = el('section', 'pc-news');
    news.setAttribute('aria-label', 'News');
    const all = el('a', 'text-link', 'Full changelog');
    all.href = './changelog.html';
    const head = el('div', 'pc-panel-head');
    head.append(el('h3', 'pc-lower-head', 'News'), all);
    const list = el('ol', 'pc-news-list');
    const items = pokeNews(4);
    for (const item of items) {
      const li = el('li');
      const time = el('time', 'pc-news-date', new Date(item.date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }));
      time.dateTime = item.date;
      li.append(time, el('span', 'pc-news-text', item.subject));
      li.title = nameOf(item.game);
      list.append(li);
    }
    if (!items.length) list.append(el('li', 'pc-news-empty', changelogReady() ? 'Nothing new yet.' : 'Loading news\u2026'));
    news.append(head, list);
    wrap.append(totals, secrets, news);
    return wrap;
  }

  function home(p) {
    const top = el('div', 'pc-top');
    top.append(trainerCard(p), todayPanel(p));
    const tiles = el('div', 'pc-tiles');
    for (const slug of games) tiles.append(tile(slug, p));
    return [top, tiles, lower(p)];
  }

  /* ── Secrets ── */

  function secretsTab(p) {
    const found = p.secrets.filter(s => s.found).length;
    const hints = prefs().hints !== false;
    const head = el('div', 'pc-tab-head');
    const count = el('p', 'pc-tab-count');
    count.append(el('span', 'pc-num', found + ' / ' + p.secrets.length), ' found');
    const toggle = el('label', 'pc-toggle');
    const box = el('input');
    box.type = 'checkbox'; box.checked = hints; box.id = 'pc-hints';
    box.onchange = () => { writeStored(PREFS_KEY, { ...prefs(), hints: box.checked }); render(); };
    toggle.append(box, el('span', '', 'Show hints'));
    head.append(count, toggle);
    const intro = el('p', 'pc-tab-intro', hints ? 'Hints point the way without giving it away. Turn them off to hunt blind.' : 'Hints are off. Every unfound secret is just a question mark.');
    const groups = el('div', 'pc-secret-groups');
    for (const slug of games) {
      const rows = p.secrets.filter(s => s.game === slug);
      if (!rows.length) continue;
      const group = el('section', 'pc-secret-group');
      group.dataset.game = slug;
      group.setAttribute('aria-label', nameOf(slug) + ' secrets');
      const gh = el('div', 'pc-panel-head');
      gh.append(el('h3', '', nameOf(slug)), el('span', 'pc-panel-note', rows.filter(s => s.found).length + ' of ' + rows.length));
      const list = el('ul', 'pc-secret-list');
      for (const s of rows) {
        const li = el('li', 'pc-secret-row ' + (s.found ? 'found' : s.shown));
        li.dataset.secret = s.id;
        li.append(el('span', 'pc-secret-mark', s.found ? '✓' : '?'));
        const text = el('div', 'pc-secret-text');
        const title = el('p', 'pc-secret-name');
        title.append(el('b', '', s.name), el('span', 'pc-secret-game', ' · ' + nameOf(s.game)));
        text.append(title);
        if (s.found) text.append(el('p', 'pc-secret-about', s.about));
        else if (s.shown === 'gated') text.append(el('p', 'pc-secret-hint', 'Finish the story first.'));
        else if (hints) text.append(el('p', 'pc-secret-hint', s.hint));
        li.append(text);
        const side = el('div', 'pc-secret-side');
        if (s.found && s.at) { const t = el('time', 'pc-secret-date', 'Found ' + dayText(s.at, true)); t.dateTime = new Date(s.at).toISOString().slice(0, 10); side.append(t); }
        if (s.go) { const g = button('pc-go', s.go.label + ' ›', null, s.go.label + ': open ' + nameOf(s.go.game)); g.onclick = () => openGame(s.go.game, null, g); side.append(g); }
        li.append(side);
        list.append(li);
      }
      group.append(gh, list);
      groups.append(group);
    }
    const quiet = games.filter(slug => !p.secrets.some(s => s.game === slug)).map(nameOf);
    const foot = quiet.length ? el('p', 'pc-tab-foot', quiet.join(' and ') + (quiet.length === 1 ? ' keeps no secrets of its own' : ' keep no secrets of their own') + ' yet, but some of the ones above are found there.') : null;
    return [head, intro, groups, ...(foot ? [foot] : [])];
  }

  /* ── Locker ── */

  // A section: one heading, and under it, in plain text, where the things in it show.
  function lockerSection(id, title, sub, ...children) {
    const s = el('section', 'pc-locker-section');
    s.id = 'pc-locker-' + id;
    s.setAttribute('aria-labelledby', 'pc-locker-' + id + '-h');
    const h = el('h3', 'pc-locker-h', title);
    h.id = 'pc-locker-' + id + '-h';
    s.append(h);
    if (sub) s.append(el('p', 'pc-locker-sub', sub));
    s.append(...children);
    return s;
  }
  // One unlocked choice: a tile of one size, the whole tile the button. Equipped is filled in, with a check.
  // (Named pickTile, not tile: the Home page's game tiles are drawn by tile(slug, p) in this same scope.)
  function pickTile({ art, name, on, onPick, action = 'Equip', label }) {
    const b = el('button', 'pc-tile-pick' + (on ? ' on' : ''));
    b.type = 'button';
    b.setAttribute('aria-pressed', String(!!on));
    b.setAttribute('aria-label', label || (on ? 'Equipped: ' + name : action + ' ' + name));
    const pic = el('span', 'pc-choice-art');
    if (art) pic.append(art);
    const state = el('span', 'pc-tile-state', on ? 'Equipped' : action);
    b.append(pic, el('span', 'pc-choice-name', name), state);
    if (on) b.append(el('span', 'pc-tile-check'));
    b.onclick = on ? null : onPick;
    if (on) b.disabled = true;
    return b;
  }
  // Everything still locked in a section, folded into one small chip. Its hints (never a spoiler: Story-gated ones
  // only ever say "Finish the story first.") are listed on hover and to screen readers.
  function lockedChip(locked) {
    if (!locked.length) return null;
    const hints = [...new Set(locked.map(l => l.hint || 'Keep playing.'))];
    const chip = el('span', 'pc-locked-chip', '+' + locked.length + ' locked');
    chip.tabIndex = 0;
    chip.title = hints.join('\n');
    chip.setAttribute('aria-label', locked.length + ' locked. ' + hints.join(' '));
    return chip;
  }
  const tileRow = (...nodes) => { const r = el('div', 'pc-tile-row'); r.append(...nodes.filter(Boolean)); return r; };
  // An SP look's tile: its art on the species it dresses, its name, "SP · not tradable", and on/off. Putting it on (or
  // taking it off) also dresses the buddy when the buddy is one of the forms it covers, so the buddy matches everywhere.
  function spTile(p, look) {
    const img = el('img', 'pc-look-art');
    img.alt = ''; img.decoding = 'async'; img.src = './' + (spLookArt(look) || '');
    const b = pickTile({ art: img, name: look.name, on: look.on, action: 'Wear', label: (look.on ? 'Take off ' : 'Wear ') + look.name,
      onPick: () => toggleSp(p, look) });
    if (look.on) { b.disabled = false; b.onclick = () => toggleSp(p, look); b.querySelector('.pc-tile-state').textContent = 'Worn · tap to take off'; }
    b.append(el('span', 'pc-sp-tag', 'SP · not tradable'));
    b.dataset.sp = look.id;
    return b;
  }
  const spLookArt = look => look.kind === 'idle' ? idleSpOf(look.id)?.art : 'games/content/poke-gacha/sp/' + look.id + '-' + look.species + '.png';
  function toggleSp(p, look) {
    const r = setSpLook(readWallet(), look.line, look.on ? null : look.id);
    if (!r.ok) return;
    let wallet = r.wallet;
    const buddy = p.buddy;
    if (buddy && look.forms.includes(buddy.species)) {
      const dressed = setBuddy(wallet, buddy.species, { shiny: buddy.shiny, skin: look.on ? null : look.id });
      if (dressed.ok) wallet = dressed.wallet;
    }
    commit({ ok: true, wallet });
  }
  function noteArt(id) {
    const n = el('span', 'pc-note pc-note-' + id);
    n.append(el('i'), el('i', 'dbl'));
    return n;
  }
  function hatArt(have) { const h = el('span', 'pc-hat-art' + (have ? '' : ' dark')); h.append(el('i')); return h; }
  function titleArt(have) { return el('span', 'pc-title-art' + (have ? '' : ' dark'), have ? 'Aa' : '?'); }
  function lookArt(look) {
    const img = el('img', 'pc-look-art');
    img.alt = ''; img.decoding = 'async'; img.src = look.art;
    return img;
  }

  function lockerTab(p) {
    const items = lockerItems(p);
    const owned = ownedSpecies(p);
    const showList = (p.equipped.showcase || []).filter(n => owned.some(o => o.species === n));
    const out = [];

    // Buddy: who it is now, large, with its looks; then the picker, which the Showcase shares.
    const current = p.buddy && mon(p.buddy.species) ? p.buddy : null;
    const buddyBox = el('div', 'pc-buddy-now');
    const hat = p.equipped.hat === 'golden-top-hat' && p.idle.hat;
    buddyBox.append(buddyPicture(current, { px: 160, hat, label: current ? 'Buddy: ' + nameOfSpecies(current.species) : '' }));
    const nowText = el('div', 'pc-buddy-now-text');
    nowText.append(el('p', 'pc-buddy-now-name', current ? (current.shiny ? 'Shiny ' : '') + nameOfSpecies(current.species) + (current.skin ? ' · ' + (skinById(current.skin)?.name || idleSpOf(current.skin)?.name || 'SP') : '') : 'No buddy yet'));
    if (current) {
      const types = el('p', 'pc-buddy-now-types');
      types.append(...mon(current.species).types.map(typeChip));
      nowText.append(types);
      const looks = el('div', 'pc-looks');
      looks.setAttribute('aria-label', 'Looks');
      const wearing = current.skin || (current.shiny ? 'shiny' : 'normal');
      for (const look of buddyLooks(p, current.species)) {
        const b = button('pc-look' + (look.id === wearing ? ' on' : ''), look.name, () => commit(setBuddy(readWallet(), current.species, { shiny: !!look.shiny, skin: look.skin || null })), 'Wear the ' + look.name + ' look');
        b.setAttribute('aria-pressed', String(look.id === wearing));
        looks.append(b);
      }
      nowText.append(looks);
    } else nowText.append(el('p', 'pc-locker-sub', 'Pick one from your Pokémon.'));
    buddyBox.append(nowText);

    const picker = el('div', 'pc-picker');
    const search = el('input', 'pc-search');
    search.type = 'search'; search.placeholder = 'Find a Pokémon you own'; search.value = filter;
    search.id = 'pc-locker-search';
    search.setAttribute('aria-label', 'Find a Pokémon you own');
    search.oninput = () => { filter = search.value; drawGrid(); };
    const count = el('span', 'pc-picker-count');
    const tools = el('div', 'pc-picker-tools');
    tools.append(search, count);
    // Types: only those the player owns something of, in the dex's order.
    const ownedTypes = [...new Set(owned.flatMap(o => mon(o.species)?.types || []))];
    const types = el('div', 'pc-type-filter');
    types.setAttribute('aria-label', 'Filter by type');
    const typeButton = (value, label) => {
      const b = button('pc-type-pick' + (typeFilter === value ? ' on' : ''), '', () => { typeFilter = typeFilter === value && value ? '' : value; drawTypes(); drawGrid(); }, label === 'All' ? 'All types' : label + ' type');
      b.setAttribute('aria-pressed', String(typeFilter === value));
      if (value) { b.append(typeChip(label)); } else b.textContent = 'All';
      return b;
    };
    function drawTypes() { types.replaceChildren(typeButton('', 'All'), ...ownedTypes.map(type => typeButton(type, type))); }
    const grid = el('div', 'pc-grid');
    grid.setAttribute('role', 'listbox');
    grid.setAttribute('aria-label', 'Your Pokémon');
    const pickedBar = el('div', 'pc-picked');
    function drawGrid() {
      const q = filter.trim().toLowerCase();
      const list = owned.filter(o => (!q || nameOfSpecies(o.species).toLowerCase().includes(q) || String(o.species) === q)
        && (!typeFilter || (mon(o.species)?.types || []).includes(typeFilter)));
      count.textContent = list.length === owned.length ? owned.length + ' owned' : list.length + ' of ' + owned.length + ' owned';
      grid.replaceChildren(...list.slice(0, 400).map(o => {
        const cell = el('button', 'pc-cell' + (o.species === picked ? ' on' : '') + (current && current.species === o.species ? ' buddy' : '') + (showList.includes(o.species) ? ' shown' : ''));
        cell.type = 'button';
        cell.setAttribute('role', 'option');
        cell.setAttribute('aria-selected', String(o.species === picked));
        cell.title = nameOfSpecies(o.species) + (o.shiny ? ' (shiny owned)' : '');
        cell.append(buddyPicture({ species: o.species, shiny: false, skin: null }, { px: 52 }));
        cell.onclick = () => { picked = o.species; drawGrid(); drawPicked(); };
        return cell;
      }));
      if (!list.length) grid.append(el('p', 'pc-empty', owned.length ? 'None of yours match.' : 'No Pokémon yet. Pull some in the Collection tab or hatch eggs in Poké TD.'));
      if (list.length > 400) grid.append(el('p', 'pc-empty', 'Showing 400 of ' + list.length + '. Type a name or pick a type to find the rest.'));
    }
    function drawPicked() {
      pickedBar.replaceChildren();
      if (!picked) { pickedBar.append(el('p', 'pc-locker-sub', 'Pick one to make it your buddy or put it in your showcase.')); return; }
      const name = nameOfSpecies(picked), inShow = showList.includes(picked);
      pickedBar.append(el('b', '', name));
      // The buddy wears the SP look the species wears everywhere else, if it has one on.
      const setB = button('pc-equip', current && current.species === picked ? 'Your buddy' : 'Set as buddy', () => commit(setBuddy(readWallet(), picked, { skin: (p.gachaState && spLookFor(p.gachaState, picked)?.id) || null })), 'Set ' + name + ' as your buddy');
      setB.disabled = !!(current && current.species === picked);
      const showB = button('pc-equip', inShow ? 'Take out of showcase' : showList.length >= SHOWCASE_SIZE ? 'Showcase full' : 'Add to showcase', () => {
        const next = inShow ? showList.filter(n => n !== picked) : showList.concat(picked);
        commit(equip(readWallet(), 'showcase', next));
      }, (inShow ? 'Take ' + name + ' out of' : 'Add ' + name + ' to') + ' your showcase');
      showB.disabled = !inShow && showList.length >= SHOWCASE_SIZE;
      pickedBar.append(setB, showB);
    }
    drawTypes(); drawGrid(); drawPicked();
    picker.append(tools, types, grid, pickedBar);

    // Showcase: three frames, in order, under the buddy (both are picked from the same grid). An empty one points at
    // the picker.
    const slots = el('div', 'pc-show-frames');
    for (let i = 0; i < SHOWCASE_SIZE; i++) {
      const n = showList[i];
      if (n) {
        const slot = el('div', 'pc-show-frame filled');
        slot.append(buddyPicture({ species: n, shiny: false, skin: null }, { px: 56, label: nameOfSpecies(n) }), el('span', 'pc-show-name', nameOfSpecies(n)),
          button('pc-show-x', 'Remove', () => commit(equip(readWallet(), 'showcase', showList.filter(m => m !== n))), 'Take ' + nameOfSpecies(n) + ' out of your showcase'));
        slots.append(slot);
      } else {
        const slot = button('pc-show-frame empty', '', () => { const s = root.querySelector('#pc-locker-search'); s?.scrollIntoView({ block: 'center' }); s?.focus(); }, 'Pick a favourite: find one in your Pokémon above');
        slot.append(el('span', 'pc-show-plus'), el('span', 'pc-show-name', 'Pick a favourite'));
        slots.append(slot);
      }
    }
    const showBox = el('section', 'pc-show-box');
    showBox.id = 'pc-locker-showcase';
    showBox.setAttribute('aria-labelledby', 'pc-locker-showcase-h');
    const showH = el('h4', 'pc-show-h', 'Showcase');
    showH.id = 'pc-locker-showcase-h';
    showBox.append(showH, el('p', 'pc-locker-sub', 'Three favourites for your trainer card.'), slots);
    const left = el('div', 'pc-buddy-col');
    left.append(buddyBox, showBox);
    out.push(lockerSection('buddy', 'Buddy', 'Shows on your trainer card, beside your name, on the leaderboard, and in Poké TD and Relic Song.', left, picker));

    // Titles, hats, note skins and other looks: a two-column grid of compact cards. Each shows what's unlocked as
    // tiles of one size, and folds whatever is still locked into one chip.
    const titleOn = p.equipped.title || '';
    const titleHas = items.titles.filter(t => t.have), hatHas = items.hats.filter(h => h.have);
    const titles = lockerSection('titles', 'Titles', 'Shows on your trainer card.', tileRow(
      pickTile({ art: titleArt(true), name: 'No title', on: !titleOn || !titleHas.some(t => t.id === titleOn), onPick: () => commit(equip(readWallet(), 'title', '')) }),
      ...titleHas.map(t => pickTile({ art: titleArt(true), name: t.name, on: titleOn === t.id, onPick: () => commit(equip(readWallet(), 'title', t.id)) })),
      lockedChip(items.titles.filter(t => !t.have))));
    const hatOn = p.equipped.hat || '';
    const hats = lockerSection('hats', 'Hats', 'Worn by your buddy, here and beside your name.', tileRow(
      pickTile({ art: hatArt(true), name: 'No hat', on: !hatOn || !hatHas.some(h => h.id === hatOn), onPick: () => commit(equip(readWallet(), 'hat', '')) }),
      ...hatHas.map(h => pickTile({ art: hatArt(true), name: h.name, on: hatOn === h.id, onPick: () => commit(equip(readWallet(), 'hat', h.id)) })),
      lockedChip(items.hats.filter(h => !h.have))));
    const noteOn = noteSkinOf(p);
    const notes = lockerSection('notes', 'Note skins', 'The notes you hit in Relic Song.', tileRow(
      ...items.notes.filter(s => s.have).map(s => pickTile({ art: noteArt(s.id), name: s.name, on: noteOn === s.id, onPick: () => commit(equip(readWallet(), 'note', s.id)) })),
      lockedChip(items.notes.filter(s => !s.have))));
    // SP looks: Poké Gacha's skins and Poké Idle's specials, one list. Each is worn by its line in every game, one per
    // line at a time; tap a worn one to take it off. They stay with the account: none of them trades.
    const looks = lockerSection('looks', 'SP looks', 'Worn in every game that draws your Pokémon. One per evolution line at a time.', tileRow(
      ...items.sp.owned.map(l => spTile(p, l)),
      lockedChip(items.sp.locked)));
    const cosmetics = el('div', 'pc-locker-grid');
    cosmetics.append(titles, hats, notes, looks);
    out.push(cosmetics);
    return out;
  }

  /* ── Tabs ── */

  function tabBar() {
    const bar = el('div', 'pc-tabs');
    bar.setAttribute('role', 'tablist');
    bar.setAttribute('aria-label', 'Poké Center');
    for (const [id, label] of POKE_TABS) {
      const b = el('button', 'pc-tab' + (id === tab ? ' on' : ''), label);
      b.type = 'button';
      b.id = 'pc-tab-' + id;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === tab));
      b.setAttribute('aria-controls', 'poke-body');
      b.tabIndex = id === tab ? 0 : -1;
      b.onclick = () => setTab(id);
      b.onkeydown = event => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        event.preventDefault();
        const i = POKE_TABS.findIndex(([t]) => t === tab), next = POKE_TABS[(i + (event.key === 'ArrowRight' ? 1 : -1) + POKE_TABS.length) % POKE_TABS.length][0];
        setTab(next); root.querySelector('#pc-tab-' + next)?.focus();
      };
      bar.append(b);
    }
    return bar;
  }

  /** Switch tabs: the URL follows (#poke/<tab>) without a history entry, and the page scrolls to `focus`, if given. */
  function setTab(next, focus = null) {
    if (!POKE_TABS.some(([id]) => id === next)) next = 'home';
    const changed = next !== tab;
    tab = next;
    const hash = '#poke' + (tab === 'home' ? '' : '/' + tab);
    if (location.hash !== hash && (location.hash === '' || location.hash.startsWith('#poke'))) history.replaceState(null, '', location.pathname + location.search + hash);
    render();
    // Only a real tab change slides the underline and fades the panel in; repaints from the wallet stay still.
    if (changed) { root.querySelector('.pc-panel')?.classList.add('pc-enter'); root.querySelector('.pc-tabs')?.classList.add('pc-moved'); }
    if (focus) root.querySelector(focus)?.scrollIntoView({ block: 'start' });
    else if (changed) root.querySelector('.pc-tabs')?.scrollIntoView({ block: 'nearest' });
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
    const panel = el('div', 'pc-panel');
    panel.id = 'pc-panel-' + tab;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', 'pc-tab-' + tab);
    const content = tab === 'secrets' ? secretsTab(p) : tab === 'locker' ? lockerTab(p) : tab === 'collection' ? tabs.collectionTab(p) : tab === 'quests' ? tabs.questsTab(p) : home(p);
    panel.append(...content);
    panel.dataset.tab = tab;
    root.dataset.tab = tab;
    body.replaceChildren(tabBar(), panel);
    if (fresh && !counted && tab === 'home') { counted = true; countUp(); }
  }
  function leave() { counted = false; }
  /** The tab named in a #poke/<tab> hash (main.js and the navigation call this when the URL changes). */
  function fromHash(hash = location.hash) {
    const m = String(hash).match(/^#poke(?:\/([a-z]+))?$/);
    tab = m && POKE_TABS.some(([id]) => id === m[1]) ? m[1] : 'home';
  }
  const tabHash = () => tab === 'home' ? '' : '/' + tab;

  return { render, leave, games, setTab, fromHash, tabHash, get tab() { return tab; } };
}

