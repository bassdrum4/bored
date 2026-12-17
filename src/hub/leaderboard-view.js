import { backendReady, request, getHandle, hasIdentity, authErrorMessage, ANON_TOKEN, safeHandle } from './backend.js';
import { LB_GAMES, TRACKBOUND_PACE_ID, accountStandings, rankPoints, bestValue, formatScore, compareTrackbound, formatBoardScore } from './scores.js';
import { addMedal, loadMedals } from './invites.js';
import { buddyPicture } from './buddy-picture.js';
import { storedBuddy } from './gacha.js';
import { element } from './dom.js';
import { readStored, writeStored } from './store.js';
const TOP_CACHE_KEY = 'bored.cache.leaderboard-top.v1';
const BOARD_TTL = 120_000;
export function createLeaderboardView({ state, openGame, onBoard = () => {} }) {
const $ = selector => document.querySelector(selector);
/* ── Leaderboard ──────────────────────────────────────────────────────────── */

// The catalog keeps its own order for the hub; the scoreboard lists its games
// A–Z so one is easy to find by name.
const byGameName = (a, b) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/**
 * The viewer's own best on one game. The posted score comes first so a best set
 * on another device still shows up; a guest, or a game that has not reached the
 * board yet, falls back to the best this browser holds.
 */
function ownValue(spec, all, mineKey) {
  const posted = mineKey
    ? all.find(row => row.game === spec.id && String(row.handle || '').toLowerCase() === mineKey)
    : null;
  const onBoard = posted ? Number(posted.value) : 0;
  return Number.isFinite(onBoard) && onBoard > 0 ? onBoard : bestValue(spec);
}

/**
 * A player's Trackbound career pace in basis points — hundredths of a percent
 * of author time — or 0 when they have not synced all fifteen tracks. Trackmania
 * prints the pace rather than the career total, which caps at 65 for every full
 * career and stops telling players apart.
 */
function careerPace(all, key) {
  const row = key && all.find(entry => entry.game === TRACKBOUND_PACE_ID &&
    String(entry.handle || '').toLowerCase() === key);
  const basisPoints = Number(row?.value);
  return Number.isInteger(basisPoints) && basisPoints > 0 ? basisPoints : 0;
}

const paceText = basisPoints => (basisPoints / 100).toFixed(2) + '%';

function renderLeaderboard() {
  const list = $('#lb-list');
  const empty = $('#lb-empty');
  list.replaceChildren();

  if (!backendReady()) {
    $('#lb-note').textContent = 'The leaderboard is down. Everything else still works.';
    empty.hidden = false;
    empty.textContent = 'Playing as a guest? Your local bests still work.';
    $('#lb-mine').textContent = '';
    return;
  }

  const cached = state.lbCache.get('overall');
  const all = cached?.rows || [];
  const rows = accountStandings(all);
  const played = new Set(all.map(row => row.game).filter(id => LB_GAMES.some(entry => entry.id === id))).size;
  // The whole board is only read when the page opens, so until it lands the note
  // must not claim a count of players it has not seen.
  $('#lb-note').textContent = !cached
    ? (lbLoading ? 'Ranking every board…' : 'Rankings load when you open the board.')
    : 'Players ranked across ' + LB_GAMES.length + ' games · ' + rows.length +
      (rows.length === 1 ? ' account' : ' accounts') + ' · ' + played + ' with scores. ' + rankPoints(1) +
      ' points for a first place, 1 for fifth. Tap a name for their games.';

  if (cached?.error) {
    empty.hidden = false;
    empty.textContent = 'Could not load rankings: ' + cached.error;
  } else if (!rows.length) {
    empty.hidden = false;
    empty.textContent = cached ? 'Nobody is on the board yet. Embarrassing. Be first.'
      : lbLoading ? 'Loading rankings…' : 'Rankings load when you open the board.';
  } else {
    empty.hidden = true;
  }

  const handle = getHandle();
  const mineKey = handle && hasIdentity() ? handle.toLowerCase() : '';
  rows.slice(0, 10).forEach((row, index) => {
    const rawName = String(row.handle || 'player');
    const name = safeHandle(rawName);
    const key = rawName.toLowerCase();
    const mine = Boolean(mineKey) && key === mineKey;
    const item = element('li', mine ? 'you' : '');
    const button = element('button', 'lb-row');
    button.type = 'button';
    const rank = element('span', 'lb-rank', String(index + 1).padStart(2, '0'));
    const label = element('span', 'lb-name', name + (mine ? ' (you)' : ''));
    addMedal(label, rawName);
    label.prepend(avatar(key, name));
    const score = element('span', 'lb-score');

    label.appendChild(element('small', 'lb-player-meta', row.gamesRanked + ' of ' + row.gamesPlayed + ' games scoring'));
    score.textContent = row.points + ' pts';
    const open = state.lbOpenPlayer === key;
    button.setAttribute('aria-expanded', String(open));
    button.onclick = () => {
      state.lbOpenPlayer = open ? '' : key;
      renderLeaderboard();
    };
    const detail = element('ul', 'lb-breakdown');
    detail.hidden = !open;
    if (open) {
      const specOf = id => LB_GAMES.find(game => game.id === id) || { id, name: id };
      const own = all
        .filter(entry => String(entry.handle || '').toLowerCase() === key)
        .sort((a, b) => byGameName(specOf(a.game), specOf(b.game)));
      for (const entry of own) {
        const spec = LB_GAMES.find(g => g.id === entry.game);
        if (!spec) continue;
        const line = element('li', 'lb-line');
        if (spec.id === 'trackbound') {
          const theirs = { value: Number(entry.value), pace: careerPace(all, key) };
          const mine = { value: ownValue(spec, all, mineKey), pace: careerPace(all, mineKey) };
          const shown = key === mineKey ? theirs : mine;
          const score = element('span', 'lb-line-score', shown.value || shown.pace
            ? formatBoardScore(shown, spec) : 'no score');
          if (shown.pace) score.setAttribute('aria-label', paceText(shown.pace) + ' of author time');
          line.append(element('span', 'lb-line-name', spec.name), score);
          if (key !== mineKey) {
            const comparison = compareTrackbound(mine, theirs);
            const verdict = !mine.value && !mine.pace ? '' : comparison === 0 ? ' · tied'
              : comparison < 0 ? " · you're ahead" : " · you're behind";
            const versus = element('span', 'lb-line-versus');
            versus.append('them ', element('b', '', formatBoardScore(theirs, spec)), verdict);
            line.append(versus);
          }
          if (!shown.pace) {
            line.appendChild(element('span', 'lb-career-pace',
              'Complete and sync the campaign to rank by pace'));
          }
        } else {
          // The number on the row is the viewer's own best, since that is the one
          // they can act on; the other player's best reads under it, with the
          // verdict, so the row is still one game wide at 320px.
          // A stored best can be the string '0', and Minesweeper reads Infinity
          // until a board is cleared; neither is a run to print.
          const value = Number(entry.value);
          const raw = Number(key === mineKey ? value : ownValue(spec, all, mineKey));
          const mine = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
          const score = mine ? element('span', 'lb-line-score', formatScore(mine, spec))
            : element('span', 'lb-line-score empty', 'no score');
          line.append(element('span', 'lb-line-name', spec.name), score);
          if (key !== mineKey) {
            const verdict = !mine ? ''
              : mine === value ? ' · tied'
                : (spec.lower ? mine < value : mine > value) ? " · you're ahead" : " · you're behind";
            const versus = element('span', 'lb-line-versus');
            versus.append('them ', element('b', '', formatScore(value, spec)), verdict);
            line.append(versus);
          }
        }
        const play = element('button', 'lb-play', 'Play');
        play.type = 'button';
        play.setAttribute('aria-label', 'Play ' + spec.name);
        // A second board inside a game (the Battle Tower) plays its page.
        play.onclick = event => openGame(spec.page || spec.id, null, event.currentTarget);
        line.append(play);
        detail.appendChild(line);
      }
      if (!detail.children.length) detail.appendChild(element('li', '', 'No saved scores yet.'));
    }
    item.append(button, detail);

    button.append(rank, label);
    button.append(score);
    list.appendChild(item);
  });

  const myRank = handle ? rows.findIndex(row => row.handle.toLowerCase() === mineKey) : -1;
  const me = myRank < 0 ? null : rows[myRank];
  $('#lb-mine').textContent = me
    ? 'Your account: #' + (myRank + 1) + ' · ' + me.points + ' points · ' + me.gamesRanked + ' games scoring.'
    : (hasIdentity() ? 'Play a game to put your account on the board.' : 'Sign in to put your account on the board.');
}

function shownHandles() {
  const rows = state.lbCache.get('overall')?.rows || [];
  return [...new Set(accountStandings(rows).slice(0, 10)
    .map(row => String(row.handle || '').trim()).filter(Boolean))];
}

// Poké Gacha buddies, shown beside handles. Optional: if the view is not
// deployed yet, or the request fails, the board simply has no sprites.
async function loadBuddies(force, handles = []) {
  const stamp = handles.join('|').toLowerCase();
  if (!force && state.buddies && state.buddies.stamp === stamp && Date.now() - state.buddies.at < 60000) return;
  const map = new Map();
  if (handles.length) {
    try {
      // A sprite is printed beside those ten names only, so the whole gacha board
      // is not read to find them.
      const query = new URLSearchParams({ select: 'handle,species,shiny,skin', handle: inList(handles) });
      const rows = await request('/rest/v1/buddy_board?' + query, { token: ANON_TOKEN });
      for (const row of Array.isArray(rows) ? rows : []) {
        const species = Number(row.species);
        if (row.handle && Number.isInteger(species) && species >= 1 && species <= 1025)
          map.set(String(row.handle).toLowerCase(), { species, shiny: row.shiny === true,
            skin: typeof row.skin === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(row.skin) ? row.skin : null });
      }
    } catch {}
  }
  state.buddies = { map, at: Date.now(), stamp };
}

// A PostgREST in-list of handles. Handles may hold commas, dots, colons and
// brackets, which end an unquoted value, so one such name used to fail the whole
// read and leave every row on the board without a sprite or streak. Each name
// is quoted, with backslashes and quotes escaped.
function inList(handles) {
  return 'in.(' + handles.map(h => '"' + String(h).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') + ')';
}

// The player's picture: their Poké Gacha buddy, drawn by the same component as the
// header's and the Poké Center's (src/hub/buddy-picture.js). A player with no buddy,
// or a sprite that fails to load (an SP skin the species no longer wears falls back
// to the plain sprite first), gets the default: their initial in an empty circle.
// The signed-in player's own row draws the header's buddy (storedBuddy, src/main.js renderBuddy), so the
// look they equipped shows here at once instead of whatever buddy_board last received.
function avatar(key, name) {
  const own = hasIdentity() && key === String(getHandle() || '').toLowerCase() ? storedBuddy() : null;
  const buddy = own || state.buddies?.map.get(key) || null;
  const box = buddyPicture(buddy, { px: 28, name });
  box.classList.add('lb-avatar');
  if (!buddy) box.classList.add('none');
  box.setAttribute('aria-hidden', 'true');
  box.removeAttribute('role'); box.removeAttribute('aria-label'); box.removeAttribute('title');
  return box;
}

// A full read is in flight only when the board is actually open; the hub's own
// top-of-each-board read must not make the page claim it is loading.
let lbLoading = false;
function boardPageOpen() {
  const page = $('#leaderboard');
  return Boolean(page) && !page.hidden;
}

// Every row, paged. PostgREST projects commonly cap individual responses at
// 1,000 records, so one request misses players.
async function readWholeBoard() {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; offset < 50000; offset += pageSize) {
    const query = new URLSearchParams({
      select: 'game,handle,value,updated_at',
      order: 'game.asc,handle.asc',
      limit: String(pageSize),
      offset: String(offset)
    });
    const page = await request('/rest/v1/leaderboard?' + query, { token: ANON_TOKEN });
    if (!Array.isArray(page)) throw new Error('Invalid leaderboard response.');
    rows.push(...page);
    if (page.length < pageSize) break;
    if (offset + pageSize >= 50000) throw new Error('Too many scores to rank right now.');
  }
  return rows;
}

// The three best of every board, in one small read (public.leaderboard_top).
// This is all a library card prints, so the hub never asks for the whole board.
async function readTopBoards() {
  let rows;
  try {
    rows = await request('/rest/v1/leaderboard_top?select=game,handle,value,updated_at', { token: ANON_TOKEN });
  } catch (error) {
    // Older view deployments do not expose updated_at yet; the board still works.
    rows = await request('/rest/v1/leaderboard_top?select=game,handle,value', { token: ANON_TOKEN });
  }
  if (!Array.isArray(rows)) throw new Error('Invalid leaderboard response.');
  return rows;
}

// `full` is the Leaderboard page, where accounts are ranked across every board.
// Anywhere else the hub keeps only the top three of each game.
async function loadLeaderboard(force = false, full = false) {
  if (!backendReady()) { renderLeaderboard(); return; }
  await loadMedals();
  const everyone = full || boardPageOpen();
  const key = everyone ? 'overall' : 'top';
  let cached = state.lbCache.get(key);
  if (!force && !everyone && !cached) {
    const saved = readStored(TOP_CACHE_KEY, null);
    if (saved && Array.isArray(saved.rows) && Date.now() >= saved.at && Date.now() - saved.at < BOARD_TTL) {
      cached = { rows: saved.rows, at: saved.at };
      state.lbCache.set('top', cached);
    }
  }
  if (!force && cached && Date.now() - cached.at < BOARD_TTL) {
    if (everyone) { renderLeaderboard(); }
    return;
  }
  if (everyone) {
    lbLoading = true;
    const empty = $('#lb-empty');
    if (!$('#lb-list').children.length) {
      empty.hidden = false; empty.textContent = 'Loading rankings…';
      $('#lb-note').textContent = 'Ranking every board…';
    }
  }
  try {
    const rows = everyone ? await readWholeBoard() : await readTopBoards();
    const at = Date.now();
    state.lbCache.set(key, { rows, at });
    if (key === 'top') writeStored(TOP_CACHE_KEY, { rows, at });
  } catch (err) {
    // A gateway outage must not erase the last successfully loaded rankings.
    if (!(err?.transient && cached && !cached.error)) {
      state.lbCache.set(key, { rows: [], at: Date.now(), error: authErrorMessage(err) });
    }
  } finally {
    lbLoading = false;
  }
  // Buddies are decoration on the page; the hub's three-per-board
  // read does not need either request.
  if (everyone) {
    const displayed = shownHandles();
    await loadBuddies(force, displayed);
  }
  renderLeaderboard();
  // The library cards read the top of each board, so they redraw once it lands.
  onBoard();
}


return { renderLeaderboard, loadLeaderboard };
}
