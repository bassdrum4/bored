import { ORDER, EXTERNS, NEW_GAMES, FEATURED_UNTIL, LAUNCHED, META, PAYLOAD_SLUGS, TOGETHER_GAMES } from '../games/catalog.js';
import { DISCOVERY, PREVIEWS, inCollection } from '../games/discovery.js';
import { DEVELOPER_NOTES } from '../games/developer-notes.js';
import { LB_GAMES, boardLeaders, boardTop, TRACKBOUND_PACE_ID, bestValue, formatScore, formatBoardScore } from './scores.js';
import { readStored, writeStored } from './store.js';
import { element } from './dom.js';
import { backendReady, request, ANON_TOKEN, hasIdentity, getHandle, safeHandle } from './backend.js';
import { createGameRatings } from './game-ratings.js';
import { popularityRanks, sortPopularGames, isFeatured, isNewGame, popularityCacheDay, pinNewGames, nextLaunchExpiry, launchTime } from './popularity.js';

const onLaunchShelf = (slug, now = Date.now()) => isNewGame(slug, LAUNCHED, now);
import { addMedal } from './invites.js';
import { huntSearchCard, mancalaPreviewPresent } from './hunt.js';

export function createLibraryView({ state, openGame, saveLibrary, track = () => {} }) {
const $ = selector => document.querySelector(selector);
const searchInput = $('#q');
const gameGrid = $('#grid');
const gameRatings = createGameRatings();
function arenaCountLabel(n){return Number.isInteger(n)?n+' '+(n===1?'player':'players')+' in arena':'Public arena';}
function arenaCountNode(){return element('span','arena-player-count',arenaCountLabel(window.__boredArenaCount));}
window.addEventListener('bored:arena-count',e=>{for(const node of document.querySelectorAll('.arena-player-count'))node.textContent=arenaCountLabel(e.detail);});

// Popularity is a public, aggregated seven-day ranking — never raw analytics.
// The database only recalculates on Mondays. Keep the last known ranks on
// screen while checking the cheap snapshot daily, including on failed requests.
const POPULARITY_CACHE_KEY = 'bored.popularity.v3';
const cachedPopularity = readStored(POPULARITY_CACHE_KEY, null);
let popularRankings = popularityRanks(cachedPopularity?.rows);
let popularityCheckedDay = cachedPopularity?.day;

async function loadPopularity() {
  if ((popularRankings.size && popularityCheckedDay === popularityCacheDay()) || !backendReady()) return;
  try {
    // A SECURITY DEFINER RPC returns only game names and aggregate ranks.
    // It cannot expose player identifiers or the protected analytics table.
    const snapshotDay = popularityCacheDay();
    const rows = await request('/rest/v1/rpc/bored_popular_games', {
      method: 'POST', body: {}, token: ANON_TOKEN
    });
    if (!Array.isArray(rows)) return;
    const nextRanks = popularityRanks(rows);
    if (!nextRanks.size) return;
    const changed = nextRanks.size !== popularRankings.size ||
      [...nextRanks].some(([slug, rank]) => popularRankings.get(slug) !== rank);
    popularRankings = nextRanks;
    popularityCheckedDay = snapshotDay;
    writeStored(POPULARITY_CACHE_KEY, { day: snapshotDay, rows });
    if (!changed) return;
    // Preserve focus: never shuffle a card out from under a keyboard user.
    if (popularRankings.size && $('#sort').value === 'popular' &&
        !document.activeElement?.closest('#grid')) renderLibrary();
    if (popularRankings.size && !document.activeElement?.closest('#recent, #favorites')) renderRecent();
  } catch {
    // Keep the last known order. With no cached ranks, use catalog-newest.
  }
}

// These notes are separate from the regular game descriptions.
function closeDeveloperNotes() {
  document.querySelectorAll('.note-host.note-open').forEach(host => {
    host.classList.remove('note-open');
    host.querySelector('.developer-note-toggle')?.setAttribute('aria-expanded', 'false');
  });
}
function addDeveloperNote(host, slug, name) {
  const note = DEVELOPER_NOTES[slug] || '';
  if (!note) return;
  host.classList.add('note-host');
  const id = 'developer-note-' + slug + (host.classList.contains('shelf-entry') ? '-shelf' : '');
  const toggle = element('button', 'developer-note-toggle', 'i');
  toggle.type = 'button';
  toggle.setAttribute('aria-label', 'Read developer note for ' + name);
  toggle.setAttribute('aria-controls', id);
  toggle.setAttribute('aria-expanded', 'false');
  const tip = element('span', 'developer-note-tip');
  tip.id = id;
  tip.setAttribute('role', 'tooltip');
  tip.append(element('span', 'developer-note-label', 'Dev note'),
    element('span', 'developer-note-copy', note));
  // Keep information and play as separate buttons, including on phones.
  host.querySelector('.card, .shelf-play')?.setAttribute('aria-describedby', id);
  toggle.onclick = () => {
    const wasOpen = host.classList.contains('note-open');
    closeDeveloperNotes();
    if (!wasOpen) {
      host.classList.add('note-open');
      toggle.setAttribute('aria-expanded', 'true');
    }
  };
  host.append(toggle, tip);
}
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.developer-note-toggle')) closeDeveloperNotes();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  const wasOpen = !!document.querySelector('.note-host.note-open');
  closeDeveloperNotes();
  if (wasOpen && document.activeElement?.classList.contains('developer-note-toggle')) {
    document.activeElement.blur();
  }
});
const POKE_CENTER = 'poke-center';
const CENTER_NAME = 'Poké Center';
function previewFor(slug, priority = false) {
  const preview = element('span', 'game-preview');
  preview.setAttribute('aria-hidden', 'true');
  if (slug === POKE_CENTER || PREVIEWS[slug]) {
    const image = element('img');
    image.alt = '';
    image.width = 384;
    image.height = 240;
    image.loading = priority ? 'eager' : 'lazy';
    image.decoding = 'auto';
    image.fetchPriority = priority ? 'high' : 'auto';
    image.src = slug === POKE_CENTER ? './games/previews/poke-center.webp' : PREVIEWS[slug];
    preview.appendChild(image);
  } else {
    preview.classList.add('external-preview');
    preview.append(element('span', 'external-mark', '↗'), element('span', '', 'PLAY'));
  }
  return preview;
}

// A cached copy of an older discovery.js can lag a game that has just landed in
// the catalog. Read it defensively so one unknown slug cannot blank the grid.
function gameMeta(slug) {
  const game = DISCOVERY[slug] || {};
  return [game.minutes, game.pace, game.players].filter(Boolean).join(' · ');
}

// The scored games, and the leaders of the rows the leaderboard last fetched.
// Rows are cached by array identity so typing in the search box does not walk a
// whole board on every keystroke.
const scoredGames = new Map(LB_GAMES.map(game => [game.id, game]));
let leaderRows = null;
let leaders = new Map();
let topThrees = new Map();
// The byline and its tooltip read the same rows the leaderboard fetched, and
// the per-game top list is derived once per fetch rather than per card.
function boardData(slug) {
  // The hub reads only the top three of each board; the page reads the rest.
  const rows = state.lbCache.get('top')?.rows || [];
  if (rows !== leaderRows) {
    leaderRows = rows;
    leaders = boardLeaders(rows);
    topThrees = new Map();
  }
  if (!topThrees.has(slug)) topThrees.set(slug, boardTop(rows, slug, 3));
  return { leader: leaders.get(slug) || null, top: topThrees.get(slug) };
}

const personalBoards = new Map();
async function personalBoard(slug) {
  const complete = state.lbCache.get('overall');
  if (complete && !complete.error && Date.now() - complete.at < 30000) return complete.rows;
  const cached = personalBoards.get(slug);
  if (cached && Date.now() - cached.at < 30000) return cached.promise;
  const promise = (async () => {
    const rows = [];
    const game = slug === 'trackbound' ? 'in.(' + slug + ',' + TRACKBOUND_PACE_ID + ')' : 'eq.' + slug;
    for (let offset = 0; offset < 50000; offset += 1000) {
      const params = new URLSearchParams({select:'game,handle,value,updated_at', game, order:'game.asc,handle.asc', limit:'1000', offset:String(offset)});
      const page = await request('/rest/v1/leaderboard?' + params, {token: ANON_TOKEN});
      if (!Array.isArray(page)) throw new Error('Invalid board');
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
    throw new Error('Board too large');
  })();
  personalBoards.set(slug, {at:Date.now(), promise});
  try { return await promise; }
  catch (error) { if (personalBoards.get(slug)?.promise === promise) personalBoards.delete(slug); throw error; }
}

// One quiet byline: the posted high score and who holds it, or the best this
// browser has when the game has not reached the shared board. Hovering or
// keyboard-focusing it lists the top three players on that board.
function cardBest(slug) {
  const spec = scoredGames.get(slug);
  if (!spec) return null;
  const line = element('span', 'card-best');
  const { leader, top } = boardData(slug);
  const own = bestValue(spec);
  if (leader) {
    const tiedRaw = leader.handles || [leader.handle];
    const tied = tiedRaw.map(safeHandle);
    if (tied.length === 1) {
      line.textContent = 'Best ' + formatBoardScore(leader, spec) + ' · ' + tied[0];
      addMedal(line, tied[0]);
    } else {
      line.textContent = 'Best ' + formatBoardScore(leader, spec) + ' · ' + tied.length + ' tied leaders';
      line.title = 'Tied: ' + tied.join(', ');
    }
  }
  else if (Number.isFinite(own) && own > 0) line.textContent = 'Your best ' + formatScore(own, spec);
  else line.textContent = 'No score yet';
  // Keep the personal result separate from the public top three.
  const mine = hasIdentity() ? String(getHandle() || '').toLowerCase() : '';
  const mancalaSlot = slug === 'mancala';
  if (!top.length && !(own > 0) && !mancalaSlot) return line;
  const wrap = element('span', 'card-best-wrap');
  const tip = element('span', 'card-best-tip');
  tip.setAttribute('role', 'tooltip');
  if (top.length) tip.append(element('span', 'card-best-tip-title', 'Top ' + top.length + ' · ' + spec.name));
  else if (mancalaSlot) tip.append(element('span', 'card-best-tip-title', spec.name));
  top.forEach((row, index) => {
    const item = element('span', 'card-best-tip-row');
    const shownName = safeHandle(row.handle);
    const tipName = element('span', 'card-best-tip-name', shownName);
    addMedal(tipName, shownName);
    item.append(element('span', 'card-best-tip-rank', String(index + 1)),
      tipName,
      element('span', 'card-best-tip-value', formatBoardScore(row, spec)));
    tip.append(item);
  });
  const personal = element('span', 'card-best-tip-personal');
  personal.hidden = true;
  tip.append(personal);
  if (mancalaSlot) {
    // The Mancala present hides inside this preview leaderboard.
    const slot = element('span', 'hunt-mancala-slot');
    slot.dataset.huntMancalaSlot = '1';
    const present = mancalaPreviewPresent();
    if (present) slot.append(present);
    else slot.hidden = true;
    tip.append(slot);
  }
  const showPersonal = (rank, score) => {
    personal.textContent = (rank ? '#' + rank + ' - You' : 'Your best (not ranked)') + ' - ' + score;
    personal.hidden = false;
  };
  const topIndex = top.findIndex(row => row.handle.toLowerCase() === mine);
  if (topIndex >= 0) showPersonal(topIndex + 1, formatBoardScore(top[topIndex], spec));
  else if (own > 0) showPersonal(null, formatScore(own, spec));
  const reveal = async () => {
    if (!mine || !backendReady() || topIndex >= 0 || !top.length) return;
    try {
      const ranked = boardTop(await personalBoard(slug), slug, Infinity);
      if (!wrap.isConnected || !hasIdentity() || String(getHandle() || '').toLowerCase() !== mine) return;
      const index = ranked.findIndex(row => row.handle.toLowerCase() === mine);
      if (index >= 0) showPersonal(index + 1, formatBoardScore(ranked[index], spec));
    } catch { /* Local best remains visible when the board is unavailable. */ }
  };
  wrap.addEventListener('pointerenter', reveal);
  wrap.addEventListener('focus', reveal);
  wrap.tabIndex = 0;
  wrap.append(line, tip);
  return wrap;
}

function shelfGame(slug, note) {
  const name = slug === POKE_CENTER ? CENTER_NAME : ORDER.find(([id]) => id === slug)[1];
  const button = element('button', 'shelf-play');
  button.type = 'button';
  button.dataset.slug = slug;
  button.classList.toggle('vettel-game', inCollection(slug, 'vettel'));
  button.appendChild(previewFor(slug, true));
  const text = element('span', 'shelf-copy');
  text.append(element('span', 'shelf-name', name + '\u00a0↗'), element('span', 'shelf-note', note));
  if(slug==='paper-io')text.appendChild(arenaCountNode());
  button.appendChild(text);
  button.onclick = () => openGame(slug);
  return button;
}

// Favorites are pinned independently of the recent history.
const SHELF_LIMIT = 4;

function renderRecent() {
  const publicSlugs = new Set(ORDER.map(([slug]) => slug));
  const saved = [...state.favorites].filter(slug => slug === POKE_CENTER || publicSlugs.has(slug));
  const recent = state.recentGames.filter(slug => (slug === POKE_CENTER || publicSlugs.has(slug)) && !state.favorites.has(slug));
  const hasHistory = state.recentGames.length > 0 || saved.length > 0;
  const isHome = !document.body.dataset.boredView || ['home', 'library'].includes(document.body.dataset.boredView);
  const favoriteList = $('#favorite-list');
  const current = [...favoriteList.querySelectorAll('.shelf-play')].map(card => card.dataset.slug);
  if (current.join('|') !== saved.join('|')) favoriteList.replaceChildren(...saved.map(slug => shelfGame(slug, 'Favorite')));
  // More than six pins is a collection, not a shortcut row: Favorites takes the
  // whole shelf and Jump Back In steps aside.
  const favoritesTakeOver = saved.length > 6;
  $('#favorites').hidden = !isHome || !saved.length;
  // New visitors get four playable starting points rather than an empty history shelf.
  // Rankings are aggregated, never individual player histories. Offline has a fixed fallback.
  // Every NEW-badged launch belongs here even before it has a rank.
  const popular = sortPopularGames(
    [[POKE_CENTER, CENTER_NAME], ...ORDER].filter(([slug]) =>
      (popularRankings.has(slug) || onLaunchShelf(slug) || isFeatured(slug, FEATURED_UNTIL))),
    popularRankings, { featuredUntil: FEATURED_UNTIL, launches: LAUNCHED }
  ).slice(0, SHELF_LIMIT).map(([slug]) => slug);
  const starterGames = [...new Set([...popular, 'clicker', 'block-blast', 'quickdraw', '2048'])].slice(0, SHELF_LIMIT);
  const shown = hasHistory ? recent.slice(0, SHELF_LIMIT) : starterGames;
  $('#recent').dataset.shelf = !shown.length ? 'empty' : hasHistory ? 'history' : 'discover';
  $('#recent').hidden = !isHome || favoritesTakeOver || !shown.length;
  $('#recent-heading').textContent = hasHistory ? 'Jump Back In' : 'Start playing';
  if ([...$('#recent-list').querySelectorAll('.shelf-play')].map(card => card.dataset.slug).join('|') !== shown.join('|')) $('#recent-list').replaceChildren(...shown.map(slug => shelfGame(slug, hasHistory ? 'Recently played' : (onLaunchShelf(slug) ? 'Just added' : popularRankings.has(slug) ? 'Popular right now' : 'Easy to jump into'))));
  $('#recent-empty').hidden = true;
  $('#recent-empty').closest('.empty-note').hidden = true;
}

// All Games sorts independently of the welcome/history shelf; Popular uses the
// same weekly rankings; retain the last known order when offline.

let launchExpiryTimer;
function renderLibrary() {
  const now = Date.now();
  clearTimeout(launchExpiryTimer);
  const expiry = nextLaunchExpiry(LAUNCHED, now);
  if (Number.isFinite(expiry)) launchExpiryTimer = setTimeout(() => { renderLibrary(); renderRecent(); }, Math.max(1, expiry - now));
  const filter = searchInput.value.trim().toLowerCase();
  const nextGrid = document.createDocumentFragment();
  const existingPreviews = new Map([...gameGrid.querySelectorAll('.card[data-slug]')].map(card => [card.dataset.slug, card.querySelector('.game-preview')]));
  const shelf = ORDER;
  state.visibleGames = shelf.filter(([slug, name]) => {
    const meta = META[slug];
    return (EXTERNS[slug] || PAYLOAD_SLUGS.includes(slug) || NEW_GAMES.includes(slug)) &&
      (!filter || [name, slug, ...meta, gameMeta(slug), ...(DISCOVERY[slug]?.inputs || [])].join(' ').toLowerCase().includes(filter)) &&
      (state.category === 'All' || (state.category === 'Favorites' ? state.favorites.has(slug) :
        state.category === 'Vettel' ? inCollection(slug, 'vettel') :
        state.category === 'Pokemon' ? inCollection(slug, 'pokemon') :
        state.category === 'Friends' ? (Boolean(TOGETHER_GAMES[slug]) ||
          (DISCOVERY[slug]?.players || '').includes('2 local')) :
        state.category === 'Puzzle' ? ['Puzzle', 'Strategy'].includes(meta[0]) : meta[0] === state.category));
  });
  const sortMode = $('#sort').value;
  if (sortMode === 'oldest') state.visibleGames.reverse();
  else if (sortMode === 'az') state.visibleGames.sort((a, b) => a[1].localeCompare(b[1]));
  else if (sortMode === 'popular') sortPopularGames(state.visibleGames, popularRankings, { featuredUntil: FEATURED_UNTIL, launches: LAUNCHED, now });

  // A collection hub participates in discovery and release order, but not
  // the playable random pool or weekly challenges.
  const entries = [...state.visibleGames];
  const showCenter = (!filter || 'poké center poke pokemon pokémon collection trainer dashboard progress vettel'.includes(filter)) &&
    (['All', 'Pokemon'].includes(state.category) ||
      (state.category === 'Vettel' && inCollection(POKE_CENTER, 'vettel')) ||
      (state.category === 'Favorites' && state.favorites.has(POKE_CENTER)));
  if (showCenter) {
    if (sortMode === 'original' || sortMode === 'oldest') {
      const centerDate = launchTime(POKE_CENTER, LAUNCHED);
      const index = entries.findIndex(([slug]) => sortMode === 'oldest'
        ? launchTime(slug, LAUNCHED) > centerDate
        : launchTime(slug, LAUNCHED) < centerDate);
      entries.splice(index < 0 ? entries.length : index, 0, [POKE_CENTER, CENTER_NAME]);
    } else entries.unshift([POKE_CENTER, CENTER_NAME]);
    if (sortMode === 'az') entries.sort((a, b) => a[1].localeCompare(b[1]));
    else if (sortMode === 'popular') sortPopularGames(entries, popularRankings, { featuredUntil: FEATURED_UNTIL, launches: LAUNCHED, now });
  }
  if (sortMode !== 'popular') pinNewGames(entries, LAUNCHED, now);
  for (const [index, [slug, name]] of entries.entries()) {
    const row = element('div', 'row');
    const card = element('button', 'card');
    card.type = 'button';
    card.dataset.slug = slug;
    card.classList.toggle('vettel-game', inCollection(slug, 'vettel'));
    const preview = existingPreviews.get(slug) || previewFor(slug, index < 3);
    card.appendChild(preview);
    const text = element('span', 'text');
    const title = element('span', 'name', name);
    if (onLaunchShelf(slug, now)) title.appendChild(element('span', 'badge', 'NEW'));
    text.append(title, element('span', 'detail', (slug === POKE_CENTER ? 'Collection hub · daily activities and progress' : META[slug][1]).replace(/\s*[^\w\s]?\s*internet required\.?$/i, '').trim()));
    if(slug==='paper-io')text.appendChild(arenaCountNode());
    const best = cardBest(slug);
    if (best) card.addEventListener('focus', () => best.dispatchEvent(new Event('focus')));

    card.appendChild(text);
    card.onclick = () => openGame(slug);

    const star = element('button', 'star');
    star.type = 'button';
    const updateStar = () => {
      const saved = state.favorites.has(slug);
      star.textContent = saved ? '★' : '☆';
      star.setAttribute('aria-pressed', String(saved));
      star.setAttribute('aria-label', (saved ? 'Remove ' : 'Add ') + name + (saved ? ' from' : ' to') + ' favorites');
    };
    updateStar();
    star.onclick = () => {
      if (state.favorites.has(slug)) state.favorites.delete(slug);
      else state.favorites.add(slug);
      state.favoriteEvents[slug] = { saved: state.favorites.has(slug), at: Date.now() };
      track('favorite_change', { game: slug, surface: 'library', action: state.favorites.has(slug) ? 'add' : 'remove' });
      writeStored('bored.favoriteEvents', state.favoriteEvents);
      saveLibrary();
      updateStar();
      renderRecent();
      if (state.category === 'Favorites') {
        const index = entries.findIndex(([id]) => id === slug);
        renderLibrary();
        const next = gameGrid.children[Math.min(index, gameGrid.children.length - 1)];
        (next?.querySelector('.star') || $('#filters [data-filter="Favorites"]')).focus();
      }
    };
    row.append(card, star);
    if (TOGETHER_GAMES[slug]) {
      row.classList.add('has-together');
      const together = element('button', 'catalog-together', 'Play with a friend →');
      together.type = 'button';
      together.setAttribute('aria-label', 'Play ' + name + ' with a friend');
      together.onclick = () => window.dispatchEvent(new CustomEvent('bored:together-open', { detail: { game: slug } }));
      row.append(together);
    }
    if (slug !== POKE_CENTER) row.append(gameRatings.control(slug, name));
    if (best) {
      const footer = element('div', 'card-leaderboard');
      footer.append(best);
      row.append(footer);
    }
    addDeveloperNote(row, slug, name);
    nextGrid.appendChild(row);
  }

  const huntCard = huntSearchCard(filter, state.category);
  if (huntCard) {
    const huntRow = element('div', 'row hunt-search-row');
    huntRow.append(huntCard);
    nextGrid.appendChild(huntRow);
  }
  gameGrid.replaceChildren(nextGrid);
  $('#empty').hidden = gameGrid.children.length > 0;
  $('#empty').textContent = state.category === 'Favorites' && !state.favorites.size
    ? 'No favorites yet. Tap the star on any game and it lands here.'
    : 'Nothing matches that. Try another search, or clear the filters and start over.';
  $('#results').textContent = (entries.length + (huntCard ? 1 : 0)) + ' of ' + (ORDER.length + 1) + ' entries';
  $('#count').textContent = ORDER.length;
  $('#random').disabled = !state.visibleGames.length;
  void gameRatings.load();
}

function showLibraryMessage() {
  $('#results').textContent = 'No games match your search.';
}


return { previewFor, gameMeta, renderRecent, renderLibrary, loadPopularity, showLibraryMessage };
}
