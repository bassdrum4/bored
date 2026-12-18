import './hub/dialogs.js';
import { element } from './hub/dom.js';
import { isChatShortcut } from './hub/chat-shortcut.js';
import { gameZeroHTML } from './hub/game-zero.js';
import { initHunt, readHunt, huntUnlocked, mergeHunt, preparePresent, claimPresent, huntFound, setTogetherMatch, renderF14Marker, GIFT_SHAPE_KEY } from './hub/hunt.js';
import {
  ORDER, EXTERNS, NEW_GAMES, freshGames, META, PAYLOAD_SLUGS, ADMIN_PREVIEWS, SANDBOXED_GAMES, loadGameDocument
} from './games/catalog.js';
import { DISCOVERY, COLLECTIONS, PREVIEWS, inCollection, applyGameCreators } from './games/discovery.js';
import { nativeHTML } from './games/arcade.js';
import { dailyDate as defaultDailyDate } from './daily.js';
import { installSnapshotAdapter } from './hub/snapshot-adapters.js';
import { createWeekly } from './hub/weekly-ui.js';
import { weeklyEvent } from './weekly.js';
import { readStored, writeStored, writeRaw, removeStored } from './hub/store.js';
import {
  backendReady, request, getSession, getHandle, setHandle, loadRules, scoreRules, ANON_TOKEN,
  freshSession, ensureProfile, authErrorMessage, suggestedHandle,
  signIn, signUp, signOut, adoptToken, hasIdentity
} from './hub/backend.js';
import {
  LB_GAMES, HIGH_SCORE_GAMES, accountStandings, rankPoints, boardGames,
  isLocalOnly, bestValue, formatScore, recordBest, scoreValue, reportedValue, boardsOn,
  syncScores, onScoresPosted, onScoreStatus, boardLeaders, queueTrackboundCareer
} from './hub/scores.js';
import { showScoreToast } from './hub/record-toast.js';
import { pullPlayerState, pushPlayerState, cloudScoreKey } from './hub/cloud.js';
import { readWallet, walletBalance, mergeStoredWallet, observeStoredSnapshot, activateStoredWallet } from './hub/rewards.js';
import { buddyPicture } from './hub/buddy-picture.js';
import { readEquipped, equippedStore } from './hub/locker.js';
import { spBridge } from './hub/sp-looks.js';
import { createClaims } from './hub/claims.js';
import { isSyncableKey, activePlayerScope, activatePlayerStorage, capturePlayerSnapshot, stashPendingSignup, adoptSignupProgress, adoptBootSignup } from './hub/player-storage.js';
import { pullStorage, pushStorage, resetStorageSync, pendingStorageSummary } from './hub/storage-sync.js';
import { createLibraryView } from './hub/library-view.js';
import { createGameFinder } from './hub/game-finder.js';
import { createLeaderboardView } from './hub/leaderboard-view.js';
import { createAccountUI } from './hub/account-ui.js';
import { frameBadgeHead } from './hub/frame-badges.js';
import { initBadgeCollection } from './hub/badge-ui.js';
import { claimStoredBadgeFeats } from './hub/badge-claims.js';
import { initInvites, leadToInviteCode, loadMedals, medalFor, medalLookup, medalStyleLookup, collectibleLookup, recordPlayDay, renderInvites, syncInvite } from './hub/invites.js';
import { createTogetherUI } from './hub/together-ui.js';
import { createTogetherPlayer, TOGETHER_ADAPTERS } from './hub/together-player.js';
import { armMatchChat, toggleMatchChat, closeMatchChat, updateMatchChat, matchChatArmed, matchChatOpen } from './hub/match-chat.js';
import { createLivePlayer } from './hub/together-live.js';
import { createLobbyBridge } from './hub/together-lobby.js';
import { createFeedbackUI } from './hub/feedback-ui.js';
import { createAnnouncementsUI } from './hub/announcements-ui.js';
import { createWrappedPromo } from './hub/wrapped-promo.js';
import { createAnalytics, ANALYTICS_BRIDGE, ANALYTICS_FRAME_BRIDGE, runtimeErrorMetadata, isProductionTelemetryUrl, qaSession } from './hub/analytics.js';
import { getAnalyticsAccess } from './hub/analytics-access.js';
import { createEnjoymentUI } from './hub/enjoyment-ui.js';
import { createGameDocument } from './hub/game-document.js';
import { resumeScript } from './hub/resume.js';
import { createSavesBridge, SAVE_GAMES } from './hub/saves-bridge.js';
import { previewStorageHead, previewStorageKey, previewStorageValue } from './hub/preview-storage.js';
import { createF14Bridge } from './hub/f14-bridge.js';
import { createTracksBridge } from './hub/tracks-bridge.js?bored-build=20261129-community';
import { createStoryShelfBridge } from './hub/story-shelf-bridge.js';
import { initVoice } from './hub/voice.js';
import { initPreferences } from './hub/preferences.js';
import { createHubNavigation } from './hub/navigation.js';
import { setBo } from './hub/bo.js';

// Keep the original console/test surface available from the bundled file. The
// date wrapper also lets the offline Puppeteer suite pin a challenge date.
function challengeDate(...args) {
  return (window.dailyDate || defaultDailyDate)(...args);
}
if (typeof window !== 'undefined') window.dailyDate = defaultDailyDate;

// Games that use Esc themselves: Bored leaves its Esc-closes-the-game shortcut out of their document (the
// game has its own Back to Bored button, in its Menu and on its title screen). Every other game still closes on Esc.
const OWNS_ESCAPE = new Set(['shapez', 'bo-kingdom', 'ashcrown', 'poke-gacha', 'relic-song', 'shotgun-roulette', 'squaretato', 'magma-storm', 'story-shelf']);

// Games whose page calls the gacha wallet, the tower defense or a casino bridge,
// so the Poké extras must be loaded before their document is injected.
const POKE_EXTRAS_GAMES = new Set(['poke-gacha', 'poke-idle', 'pokedoku', 'bo-kingdom', 'relic-song', 'shotgun-roulette', 'magma-storm']);

/* ── DOM handles ──────────────────────────────────────────────────────────── */

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

const hubRoot = $('#hub');
const gameGrid = $('#grid');
const searchInput = $('#q');
const playerPanel = $('#player');
const gameFrame = $('#frame');
const menuButton = $('#menu-toggle');
const menuPanel = $('#player-actions');
const getawayLoader = $('#getaway-loading');
const getawayLoaderText = $('#getaway-loading-message');
const getawayLoaderTrack = $('#getaway-loading-track');
const getawayLoaderFill = $('#getaway-loading-fill');
const getawayLoaderPercent = $('#getaway-loading-percent');
let getawayLoaderTimer = 0;
let documentLoaderTimer = 0;
let documentLoaderToken = null;
let documentLoaderStarted = 0;
const EXPLICIT_GAME_READY = new Set(['shapez', 'iron-tide', 'skatepark3d']);
// The loading screens cover a fetch, they are not something to watch. A short
// floor keeps a half-painted hub or game from flashing by; two seconds here was
// a pause the player felt on every single open, even when the game was already
// on screen behind it.
const MIN_LOADING_MS = 400;

function resetGetawayLoader() {
  clearTimeout(getawayLoaderTimer);
  clearTimeout(documentLoaderTimer);
  getawayLoaderTimer = documentLoaderTimer = 0;
  documentLoaderToken = null;
  getawayLoader.hidden = true;
}

function beginGetawayLoader() {
  resetGetawayLoader();
  $('#game-loading-title').textContent = 'Getaway Shootout';
  setBo($('#game-loading-bo'), 'bored');
  getawayLoaderTrack.classList.remove('is-indeterminate');
  getawayLoaderPercent.hidden = false;
  getawayLoaderText.textContent = 'Preparing the getaway…';
  getawayLoaderTrack.setAttribute('aria-valuenow', '0');
  getawayLoaderFill.style.width = '0%';
  getawayLoaderPercent.textContent = '0%';
  getawayLoader.hidden = false;
}

// Ordinary game documents have no reliable byte-progress API. The same host
// screen stays visible through fetch and document startup, without fake percentages.
function beginDocumentLoader(name, token) {
  resetGetawayLoader();
  documentLoaderToken = token;
  documentLoaderStarted = performance.now();
  $('#game-loading-title').textContent = name;
  setBo($('#game-loading-bo'), 'bored');
  getawayLoaderText.textContent = 'Downloading the game…';
  getawayLoaderTrack.removeAttribute('aria-valuenow');
  getawayLoaderTrack.classList.add('is-indeterminate');
  getawayLoaderFill.style.width = '';
  getawayLoaderPercent.hidden = true;
  getawayLoader.hidden = false;
}

// Keep the loading view painted before parsing a large cached game document.
function beforeGamePaint() {
  return new Promise(resolve => {
    let settled = false;
    const done = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 100);
    requestAnimationFrame(() => requestAnimationFrame(done));
  });
}

function finishDocumentLoader(token) {
  if (token !== loadToken || token !== documentLoaderToken) return;
  clearTimeout(documentLoaderTimer);
  const remaining = MIN_LOADING_MS - (performance.now() - documentLoaderStarted);
  if (remaining > 0) {
    documentLoaderTimer = setTimeout(() => finishDocumentLoader(token), remaining);
    return;
  }
  resetGetawayLoader();
  if (menuPanel.hidden && !document.querySelector('dialog[open]')) gameFrame.focus();
}

function onGetawayLoading(data) {
  if (activeSlug !== 'getaway-shootout' || getawayLoader.hidden) return;
  if (data.phase === 'error') {
    clearTimeout(getawayLoaderTimer);
    getawayLoaderText.textContent = 'Could not start the game. Use the menu to restart or go back.';
    getawayLoaderTrack.removeAttribute('aria-valuenow');
    getawayLoaderPercent.textContent = 'LOAD FAILED';
    setBo($('#game-loading-bo'), 'shrug');
    return;
  }
  const progress = Number(data.progress);
  if (Number.isFinite(progress)) {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    getawayLoaderFill.style.width = pct + '%';
    getawayLoaderTrack.setAttribute('aria-valuenow', String(pct));
    getawayLoaderPercent.textContent = pct + '%';
    getawayLoaderText.textContent = pct >= 100 ? 'Putting the finishing touches on…'
      : pct >= 75 ? 'Starting the engine…'
      : pct >= 25 ? 'Unpacking the game…' : 'Preparing the getaway…';
  }
  if (data.phase === 'ready') {
    clearTimeout(getawayLoaderTimer);
    // Unity can report 100% before its first title-scene frames appear.
    // Cover that short transition rather than exposing an empty-blue canvas.
    getawayLoaderTimer = setTimeout(() => {
      if (activeSlug === 'getaway-shootout' && !getawayLoader.hidden) {
        getawayLoader.hidden = true;
        $('#hint').hidden = false;
      }
    }, 2500);
  }
}

/* ── State ────────────────────────────────────────────────────────────────── */

let activeSlug = null;
let activeF14Hunt = null;
let idleFrameOwner = null;
// Validated via the existing Supabase analytics_admins role; never inferred from a handle.
let adminPreviewAccess = false;
window.__boredAdminPreviewAllowed = slug => adminPreviewAccess && hasIdentity() && Object.hasOwn(ADMIN_PREVIEWS, slug);
let previousSlug = null;
let launchSelector = '';
// The element that opened the current game, kept as a node so a control built
// on the fly (a leaderboard row's Play button) still takes focus back on close.
let launchFocus = null;
let activeChallenge = null, activeWeeklyOwner = null;
let hintTimer = 0;
let focusTimer = 0;
// Bumped whenever the frame should stop accepting a document, so a download
// that finishes after the player moved on cannot paint over the current game.
let loadToken = 0;

let category = 'All';
let visibleGames = [];
let favorites = new Set();
let recentGames = [];
let favoriteEvents = {};

let lbOpenPlayer = '';
let lbNotice = '';
const lbCache = new Map();

// A guest's best from the run they just left, held only long enough to offer
// them an account for it.
let guestClaim = null;
let claimOffered = null;
let claimReturnFocus = null;

// Main owns mutable state; view modules read/write through these accessors.
const uiState = {
  get category() { return category; }, set category(v) { category = v; },
  get visibleGames() { return visibleGames; }, set visibleGames(v) { visibleGames = v; },
  get favorites() { return favorites; }, set favorites(v) { favorites = v; },
  get recentGames() { return recentGames; }, set recentGames(v) { recentGames = v; },
  get favoriteEvents() { return favoriteEvents; }, set favoriteEvents(v) { favoriteEvents = v; },
  get lbOpenPlayer() { return lbOpenPlayer; }, set lbOpenPlayer(v) { lbOpenPlayer = v; },
  get lbCache() { return lbCache; },
  get lbNotice() { return lbNotice; }, set lbNotice(v) { lbNotice = v; }
};

/* ── Library: grid, filters, favorites, recent ────────────────────────────── */

function loadLibrary() {
  const saved = readStored('bored.library', {}) || {};
  const valid = (list, includeCenter = false) => Array.isArray(list)
    ? [...new Set(list.filter(id => (includeCenter && id === 'poke-center') || ORDER.some(([slug]) => slug === id)))]
    : [];
  favorites = new Set(valid(saved.favorites, true));
  recentGames = valid(saved.recent, true).slice(0, 4);
  favoriteEvents = readStored('bored.favoriteEvents', {}) || {};
}

function saveLibrary() {
  writeStored('bored.library', { favorites: [...favorites], recent: recentGames });
  requestCloudPush();
}

const { previewFor, gameMeta, renderRecent, renderLibrary, loadPopularity, showLibraryMessage } =
  createLibraryView({ state: uiState, openGame, saveLibrary,
    track: (kind, details) => analytics.track(kind, details) });

/* ── Player: opening, closing, restarting, fullscreen ─────────────────────── */

function setMenu(open, { focusFirst = false, returnFocus = false } = {}) {
  if (open === !menuPanel.hidden) return;
  menuPanel.hidden = !open;
  menuButton.setAttribute('aria-expanded', String(open));
  if (open && focusFirst) menuPanel.querySelector('button')?.focus();
  else if (!open && returnFocus) menuButton.focus();
}

function closeMenu(options) {
  setMenu(false, options);
}

const analytics = createAnalytics({ frame: gameFrame, snapshot: snapshotFor, score: reportedValue, isLower: slug => !!LB_GAMES.find(g => g.id === slug)?.lower, paused: () => !menuPanel.hidden });
window.addEventListener('bored:together-telemetry', event => analytics.track(event.detail?.kind, event.detail));
const enjoyment = createEnjoymentUI({ analytics });
createGameFinder({ openGame, track: (kind, details) => analytics.track(kind, details) });
gameFrame.addEventListener('load', () => {
  if (activeSlug && EXTERNS[activeSlug]) {
    // Same-origin external games (such as F-14) do not use the injected document bridge.
    try { gameFrame.contentWindow.addEventListener('keydown', event => {
      if (!isChatShortcut(event)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      if (event.repeat) return;
      if (matchChatArmed()) toggleMatchChat(); else window.dispatchEvent(new Event('bored:chat-toggle'));
    }, true); } catch {} // Cross-origin embeds retain the game-menu action.
  }
  if (activeSlug && !SANDBOXED_GAMES.includes(activeSlug)) analytics.ready(!!EXTERNS[activeSlug]);
  if (activeSlug && EXTERNS[activeSlug] && documentLoaderToken !== null) finishDocumentLoader(documentLoaderToken);
});

function restartGame() {
  if (!activeSlug) return;
  if (activeTogether) { showHint(activeTogether.mode === 'live' ? 'A live game cannot be restarted. Leave it from the game\u2019s Menu.' : 'Your online game is saved. Exit and reopen it to reload.'); closeMenu(); return; }
  captureBest({ leaving: true });
  closeMenu();
  analytics.end('restart');
  openGame(activeSlug, activeChallenge);
}

// Fullscreen is not uniform: Safari still ships a webkit-prefixed API, phones
// cannot fullscreen a page at all, and a page embedded in another page only gets
// the feature when its host allows it. Report the real reason and offer the
// standalone tab when embedding is what blocks it.
const fullscreenElement = () => document.fullscreenElement || document.webkitFullscreenElement || null;
const fullscreenExit = () => document.exitFullscreen || document.webkitExitFullscreen;
const isEmbedded = () => { try { return window.self !== window.top; } catch { return true; } };
let leftFullscreenAt = 0;

async function leaveFullscreen() {
  const exit = fullscreenExit();
  if (!exit) return;
  try { await exit.call(document); } catch {}
  gameFrame.focus();
}

function fullscreenUnavailable() {
  if (!isEmbedded()) {
    showHint(/iPad|iPhone|iPod/.test(navigator.userAgent)
      ? 'This browser won\'t do fullscreen. Add the arcade to your home screen instead.'
      : 'This browser won\'t do fullscreen.');
    return;
  }
  void BoredDialogs.prompt('Fullscreen is blocked in this embed. Copy this address and open it in a browser tab:', location.href);
}

async function toggleFullscreen() {
  closeMenu();
  if (fullscreenElement()) { await leaveFullscreen(); return; }
  const requestFullscreen = playerPanel.requestFullscreen || playerPanel.webkitRequestFullscreen;
  if (!requestFullscreen) { fullscreenUnavailable(); return; }
  const enabled = document.fullscreenEnabled ?? document.webkitFullscreenEnabled;
  if (enabled === false) { fullscreenUnavailable(); return; }
  try {
    if (playerPanel.webkitRequestFullscreen && !playerPanel.requestFullscreen) await playerPanel.webkitRequestFullscreen();
    else await playerPanel.requestFullscreen({ navigationUI: 'hide' });
    gameFrame.focus();
  } catch {
    if (isEmbedded()) fullscreenUnavailable();
    else showHint('The browser blocked fullscreen for this page.');
  }
}

let activeTogether = null;
let returnToPoke = false;
// Civ Lite's account saves: a bridge for the one document of Civ Lite that is open and not in a match.
let activeSaves = null;
// The saves bridge of the game that just closed: it still takes that game's parting save for a moment.
let closingSaves = null;
const closeSaves = () => { if (activeSaves) { activeSaves.dispose(); closingSaves = activeSaves; activeSaves = null; } };
// Shapez must read its committed IndexedDB files before the frame disappears.
// Keep the old window and its bridge alive, but bound how long leaving can wait.
let shapezDrain = null, shapezDrainedToken = null;
function afterShapezDrain(action) {
  if (activeSlug !== 'shapez' || shapezDrainedToken === loadToken) return false;
  if (shapezDrain?.token === loadToken) { shapezDrain.action = action; return true; }
  let task;
  try { task = gameFrame.contentWindow?.__boredSaves?.leave?.(); } catch { return false; }
  if (!task?.then) return false;
  const drain = { token: loadToken, action, visibility: gameFrame.style.visibility };
  shapezDrain = drain;
  gameFrame.style.visibility = 'hidden';
  function finish() {
    clearTimeout(limit);
    if (shapezDrain !== drain) return;
    shapezDrain = null;
    if (loadToken !== drain.token) return;
    gameFrame.style.visibility = drain.visibility;
    shapezDrainedToken = drain.token;
    drain.action();
  }
  const limit = setTimeout(finish, 3000);
  Promise.resolve(task).then(finish, finish);
  return true;
}

// Trackbound's public tracks go through the hub: it is the only side holding the account.
let activeTracks = null;
const closeTracks = () => { if (activeTracks) { activeTracks.dispose(); activeTracks = null; } };
// Civ Lite's Multiplayer screen talks to the hub through this bridge whenever the game is open and is not itself a
// match or a live game. Each document gets its own, with its own channel.
let activeLobby = null;
const lobbyDeps = {
  openLive: id => togetherUI.openLive(id),
  openSignIn: () => openAuthDialog('signin'),
  // The Bored Together page sits under the player, so the game is closed first, then the page is opened as a click on its link would.
  openTogether: () => { closeGame({ force: true }); document.querySelector('#together-nav')?.click(); }
};

// Short notes shown as a fading toast when a game opens, and when the player
// comes back to the hub from it.
const GAME_OPEN_NOTES = {
  'grand-theft-auto': 'If the game freezes, try reloading.'
};
const GAME_RETURN_NOTES = {
  'grand-theft-auto': 'Keep it a secret and fool your friends.'
};

let gameToastTimer = 0;
function showGameToast(message) {
  const toast = $('#game-toast');
  if (!toast || !message) return;
  toast.textContent = message;
  toast.classList.remove('show');
  // Restart the transition when a new note lands while the last one is still fading.
  void toast.offsetWidth;
  toast.classList.add('show');
  clearTimeout(gameToastTimer);
  gameToastTimer = setTimeout(() => toast.classList.remove('show'), 4000);
}

function openGame(slug, challenge = null, origin = null, multiplayer = null) {
  if (slug === 'poke-center') {
    if (!challenge && !multiplayer && !activeSlug) {
      recentGames = [slug, ...recentGames.filter(id => id !== slug)].slice(0, 4);
      saveLibrary(); renderRecent();
      navigation.navigate('poke');
    }
    return;
  }
  const secretZero = slug === 'game-zero';
  if (secretZero ? (!huntUnlocked() || challenge || multiplayer) : (!ORDER.some(([id]) => id === slug) && !window.__boredAdminPreviewAllowed(slug))) return;
  if (afterShapezDrain(() => openGame(slug, challenge, origin, multiplayer))) return;
  if (!activeSlug) {
    const from = origin || document.activeElement;
    // A caller that hands over the control it was launched from (the board's
    // Play button is rebuilt on every render) gets focus back on that same node;
    // every other game still returns to its card, as before.
    launchFocus = origin && origin.isConnected ? origin : null;
    const shelf = from.closest?.('#favorite-list, #recent-list, #grid');
    launchSelector = shelf ? '#' + shelf.id + ' [data-slug="' + slug + '"]' : from.id ? '#' + from.id : '';
  }
  if (activeSlug) { pollWeekly(); captureBest({ leaving: true }); try { gameFrame.contentWindow?.__boredSaves?.leave?.(); } catch {} }
  $('#duel-finish').hidden = true;
  const previousTogether = activeTogether;
  activeTogether = multiplayer;
  if (!multiplayer) setTogetherMatch(null);
  closeMatchChat();
  // Match chat is part of the game screen and rides with the player's turn.
  const chat = multiplayer?.matchChat;
  const matchChatButton = $('#match-chat-toggle');
  const matchChatOpen = $('#match-chat-open');
  matchChatButton.hidden = !chat;
  matchChatOpen.hidden = !chat;
  matchChatOpen.setAttribute('aria-expanded', 'false');
  const toggleChat = () => { closeMenu(); if (chat) toggleMatchChat(); };
  matchChatButton.onclick = toggleChat;
  matchChatOpen.onclick = toggleChat;
  if (chat) armMatchChat(chat);
  if (previousTogether && previousTogether !== multiplayer) previousTogether.dispose();
  closeSaves();
  closeTracks();
  if (activeLobby) { activeLobby.dispose(); activeLobby = null; }
  // A game opened from the Poké Center goes back there (closeGame keeps the #poke page underneath).
  if (!activeSlug) returnToPoke = !multiplayer && document.body.dataset.boredView === 'poke';
  $('#back span').textContent = multiplayer ? '‹ Bored Together' : returnToPoke ? '‹ Poké Center' : '‹ All games';
  $('#restart').hidden = !!multiplayer;
  analytics.end('switch');
  closeMenu();
  activeChallenge = challenge;
  activeWeeklyOwner = activePlayerId();
  const external = EXTERNS[slug];
  const adminPreview = Object.hasOwn(ADMIN_PREVIEWS, slug);
  // Admin preview content can be updated independently by a contributor.
  // Give it an opaque origin: even an XSS inside this game cannot read the
  // parent's session, call parent functions, or modify the Poké Gacha wallet.
  // Public games on SANDBOXED_GAMES get the same opaque origin.
  const sandboxed = adminPreview || SANDBOXED_GAMES.includes(slug);
  // Admin previews may open source/new-tab links; the popup still cannot read the opaque parent.
  if (sandboxed) gameFrame.setAttribute('sandbox', adminPreview ? 'allow-scripts allow-popups allow-popups-to-escape-sandbox' : 'allow-scripts');
  else gameFrame.removeAttribute('sandbox');
  activeSlug = previousSlug = slug;
  idleFrameOwner = slug === 'poke-idle' ? activePlayerId() : null;
  const token = ++loadToken;
  // Start this game's short-lived collection session once, in the background,
  // so the present is ready the moment the player earns it.
  const huntEligible = !challenge && !multiplayer && !adminPreview;
  const huntSlugIds = { 'time-test': 'time', 'reversi': 'reversi', 'skatepark3d': 'skatepark', 'shadow-net': 'shadow', 'shapez': 'shapez', 'mancala': 'mancala' };
  if (huntEligible && huntSlugIds[slug]) void preparePresent(huntSlugIds[slug]).catch(() => {});
  // Opening a game is what "played today" means for invite credit. One write a
  // day, and one sync so a pending recruit moves to 2 of 2 without waiting.
  if (recordPlayDay()) void syncInvite().catch(() => {});
  // Ordinary games have shareable URLs; multiplayer sessions remain private.
  if (!multiplayer && location.hash !== '#' + slug) {
    history.pushState(null, '', '#' + slug);
  }
  const from = origin || document.activeElement;
  const launchSource = challenge ? 'weekly' : from?.closest?.('#recent') ? ($('#recent').dataset.shelf === 'discover' ? 'library' : 'recent') : from?.closest?.('#leaderboard') ? 'leaderboard' : from?.id === 'random' ? 'random' : from?.closest?.('#grid, #favorites') ? 'library' : 'other';
  // F-14 now tracks its own genuine flight phases, actions, and mission
  // outcomes in Supabase. A second host session would double-count every
  // Bored-launched flight, so defer to the native game for this slug.
  if (slug !== 'f-14' && !secretZero) analytics.start(slug, { source: multiplayer ? 'together' : launchSource, weekly: !!challenge, external: !!external, embedded: isEmbedded(), device: matchMedia('(pointer: coarse)').matches ? 'touch' : 'desktop' });
  // The first time a player opens Poké Gacha, the wallet starts earning and
  // pays the capped backpay for what they had already done.
  if (slug === 'poke-gacha' && !multiplayer) {
    try { if (activateStoredWallet()) requestCloudPush(); } catch {}
  }
  // The Beginner's Package, the first time a player opens the collection or the casino.
  if ((slug === 'poke-gacha' || slug === 'shotgun-roulette') && !multiplayer) void ensurePokeExtras().then(() => offerBeginnerPackage());
  // Hidden admin previews are intentionally absent from ORDER. Keep them out
  // of Jump Back In, where shelfGame requires public catalog metadata.
  if (!adminPreview && !secretZero) {
    recentGames = [slug, ...recentGames.filter(id => id !== slug)].slice(0, 4);
    saveLibrary();
    renderRecent();
  }
  const name = secretZero ? 'Game Zero' : ADMIN_PREVIEWS[slug] || ORDER.find(([id]) => id === slug)[1];
  gameFrame.title = name;
  $('#challenge-progress').hidden = !challenge;
  $('#hint').hidden = !!challenge;
  if (challenge) $('#challenge-progress').textContent = challenge.goal;
  hubRoot.inert = true;

  if (slug === 'getaway-shootout') {
    beginGetawayLoader();
    $('#hint').hidden = true;
  } else beginDocumentLoader(name, token);
  if (!multiplayer && !challenge && !adminPreview) showGameToast(GAME_OPEN_NOTES[slug]);

  if (slug === 'shapez') {
    getawayLoaderText.textContent = 'Starting Shapez…';
    documentLoaderTimer = setTimeout(() => {
      if (token === documentLoaderToken && token === loadToken)
        getawayLoaderText.textContent = 'Still loading. Use the menu to restart or go back.';
    }, 15000);
    gameFrame.removeAttribute('srcdoc');
    const url = new URL('./games/content/shapez/index.html', document.baseURI);
    url.searchParams.set('boredToken', String(token));
    activeSaves = createSavesBridge({ frame: gameFrame, game: 'shapez' });
    url.searchParams.set('boredSaveChannel', activeSaves.channel);
    gameFrame.src = url.href;
    showHint('Esc opens the game menu · Menu → Back to Bored leaves');
  } else if (slug === 'multiverse-chess') {
    // Keep module workers and relative assets in a real document, not nested srcdoc.
    getawayLoaderText.textContent = 'Starting Multiverse Chess?';
    documentLoaderTimer = setTimeout(() => finishDocumentLoader(token), 12000);
    gameFrame.removeAttribute('srcdoc');
    const chessUrl = new URL('./games/content/multiverse-chess/index.html', document.baseURI);
    chessUrl.searchParams.set('boredToken', String(token));
    if (multiplayer) chessUrl.searchParams.set('together','1');
    chessUrl.searchParams.set('v', '20261210-together1');
    gameFrame.src = chessUrl.href;
    showHint('Click a piece, then a destination. Enter submits your turn.');
  } else if (external || slug === 'getaway-shootout') {
    if (external) {
      getawayLoaderText.textContent = 'Connecting to the game…';
      documentLoaderTimer = setTimeout(() => finishDocumentLoader(token), 12000);
    }
    // Unity WebGL's loader uses its document URL and scene lifecycle. In a
    // srcdoc frame the compiled Getaway Shootout build can finish loading but
    // remain on an empty blue scene. The normal same-origin HTML document
    // works (and is how the original Unity export was built to run).
    // Keep this exception narrow: all other catalog games retain the normal
    // document injection, saving and analytics bridges.
    gameFrame.removeAttribute('srcdoc');
    const launchExternal = launchUrl => {
      const draftOwner = slug === 'f-14' && new URL(launchUrl).origin === location.origin && activePlayerId();
      if (draftOwner) {
        // The sibling Pages app reads the mission draft from the shared origin.
        // Let fresh browsers pull it before launch, without blocking offline play.
        void Promise.race([restoreGameStorage(), new Promise(resolve => setTimeout(resolve, 1500))]).then(() => {
          if (token === loadToken && activePlayerId() === draftOwner) gameFrame.src = launchUrl;
        });
      } else gameFrame.src = launchUrl;
    };
    if (slug === 'f-14') {
      const base = external + '?bored=1&release=hunt-landing-v4';
      activeF14Hunt = null;
      renderF14Marker(false);
      void (async () => {
        let session = null;
        if (huntEligible) {
          try {
            session = await Promise.race([
              preparePresent('f14'),
              new Promise(resolve => setTimeout(() => resolve(null), 3000))
            ]);
          } catch { session = null; }
        }
        if (token !== loadToken || activeSlug !== 'f-14') return;
        activeF14Hunt = session || null;
        let launchUrl = base;
        if (session) launchUrl += '&hunt=' + encodeURIComponent(JSON.stringify({ game: 'f-14', token: session.ref, x: 10000, z: -6000 }));
        renderF14Marker(Boolean(session && !huntFound('f14')));
        launchExternal(launchUrl);
      })();
    } else {
      launchExternal(external || new URL('./games/content/getaway-shootout.html?bored-build=20261122-external-logos-removed-v4', document.baseURI).href);
    }
    showHint(external ? 'Internet required · use All games to return' :
      'Getaway Shootout · Esc leaves · Shift+R restarts');
  } else {
    const native = secretZero || NEW_GAMES.includes(slug);
    const paint = async source => {
      await beforeGamePaint();
      // A game that talks to the gacha, the tower defense or a casino needs that
      // chunk before its document is injected.
      if (POKE_EXTRAS_GAMES.has(slug)) await ensurePokeExtras();
      // The player may have left, or opened another game, while this one was on
      // its way. Dropping the response keeps a late document from painting over
      // whatever is on screen now.
      if (token !== loadToken) return;
      let html = native ? source : installSnapshotAdapter(source, slug);
      // A duel brings the match's own seed instead of the day's, injected before
      // the game's script reads it; adding the shared seed afterwards would
      // overwrite it and let a re-deal reroll the shared board.
      html = multiplayer?.mode === 'duel' || challenge ? html : injectSeed(html);
      if (multiplayer) html = multiplayer.document(html);
      else if (slug === 'ashcrown' || slug === 'shotgun-roulette' || slug === 'magma-storm' || slug === 'pokedoku') { activeLobby = createLobbyBridge({ frame: gameFrame, game: slug, deps: lobbyDeps }); html = activeLobby.document(html); }
      // Civ Lite and Poké Idle keep their saves in the player's account. A live or turn-by-turn match lives on the
      // server and never touches saves, so only a solo document is offered the bridge.
      if (SAVE_GAMES[slug] && !multiplayer) { activeSaves = createSavesBridge({ frame: gameFrame, game: slug }); html = activeSaves.document(html); }
      // Public tracks: the game asks the hub for the list and for a post, so no account or token enters the page.
      if ((slug === 'trackbound' || slug === 'wallbound') && !multiplayer) { activeTracks = createTracksBridge({ frame: gameFrame, game: slug }); html = activeTracks.document(html); }
      // The Story Shelf asks the hub for its list, its writes and its moderated notes.
      if (slug === 'story-shelf' && !multiplayer) { activeTracks = createStoryShelfBridge({ frame: gameFrame }); html = activeTracks.document(html); }
      let head = '<scr' + 'ipt>(' + globalThis.installBoredDialogs.toString() + ')();addEventListener("keydown",function(e){if(window.BoredDialogs.active)return;var t=e.target||{};if((' + isChatShortcut.toString() + ')(e)){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)parent.postMessage({type:"bored:chat-toggle"},"*");return}' + (OWNS_ESCAPE.has(slug) ? '' : 'if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)parent.postMessage({type:"bored:escape"},"*");return}') + 'if(e.shiftKey&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!t.isContentEditable&&!/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName||"")){if(e.key==="R"||e.key==="r"){e.preventDefault();e.stopImmediatePropagation();parent.postMessage({type:"bored:restart"},"*")}else if(e.key==="F"||e.key==="f"){e.preventDefault();e.stopImmediatePropagation();parent.postMessage({type:"bored:fullscreen"},"*")}}},true);document.addEventListener("pointerdown",function(){parent.postMessage({type:"bored:menuclose"},"*")},true);<\/scr' + 'ipt>';
      gameFrame.removeAttribute('src');
      // The resume helper runs before the game's own script, so a game can offer a
      // saved position while it wires itself up.
      // A match keeps its position on the server, so its document gets an inert
      // helper and never touches this device's saved run for the game.
      // The packaged Unity wrapper still has an aspect-fit ResizeObserver and
      // a footer that shorten the play area. Override those from the launcher
      // instead of rebuilding the 11 MB compiled game payload.
      const gameFill = slug === 'rooftop-snipers' ? '<style>' +
        'html,body,main,#stage{margin:0!important;width:100%!important;height:100%!important;overflow:hidden!important}' +
        '#stage{position:relative!important;display:block!important;min-height:0!important}' +
        '#game{position:absolute!important;inset:0!important;left:0!important;top:0!important;transform:none!important;width:100%!important;height:100%!important}' +
        '#game canvas{display:block!important;width:100%!important;height:100%!important}' +
        '@media(max-aspect-ratio:16/9){#game{inset:auto!important;left:50%!important;top:50%!important;transform:translate(-50%,-50%)!important;width:100%!important;height:auto!important;aspect-ratio:16/9!important}}' +
        'footer{position:absolute!important;bottom:0;left:0;right:0;z-index:10;background:transparent!important;pointer-events:none}' +
        '#keys{display:none!important}#pads{pointer-events:auto}' +
        '#cover > p.muted:last-child{display:none!important}' +
        '@media(pointer:fine){footer{display:none!important}}' +
        '</style>' : '';
      // A sandboxed frame gets only the key bridge: no resume save or analytics,
      // which need same-origin storage it does not have.
      // Signal document startup from inside the frame, including opaque sandbox
      // origins. The launch token rejects messages from a superseded document.
      {
        getawayLoaderText.textContent = 'Starting the game…';
        if (EXPLICIT_GAME_READY.has(slug)) {
          head += '<script>(function(){var done=false;function send(type){if(done)return;done=true;parent.postMessage({type:type,token:' + token + '},"*")}window.__boredLaunchReady=function(){send("bored:document-loaded")};window.__boredLaunchFailed=function(){send("bored:document-failed")};addEventListener("error",function(e){if(e.error||e.message)window.__boredLaunchFailed()});})();</' + 'script>';
          documentLoaderTimer = setTimeout(() => {
            if (token === documentLoaderToken && token === loadToken) getawayLoaderText.textContent = 'Still loading the game. Press Esc to go back.';
          }, 15000);
        } else {
          head += '<script>document.addEventListener("DOMContentLoaded",function(){parent.postMessage({type:"bored:document-loaded",token:' + token + '},"*")},{once:true});</' + 'script>';
          // Legacy documents without an explicit readiness signal must not remain covered.
          documentLoaderTimer = setTimeout(() => finishDocumentLoader(token), 12000);
        }
      }
      head += frameBadgeHead(medalLookup(), document.baseURI, medalStyleLookup(), collectibleLookup());
      if(document.documentElement.dataset.winter)head += '<script>window.__boredWinter='+JSON.stringify(document.documentElement.dataset.winter)+';</'+'script>';
      if (slug === 'dino-runner') {
        const owner = activePlayerId();
        const scope = activePlayerScope();
        const record = HIGH_SCORE_GAMES.find(game => game.id === slug);
        // The runner can read only the current profile's displayed best, not a
        // token or a copy it could accidentally submit as a new run.
        window.__boredDinoBest = (frame, launch, forDisplay) => {
          if (activeSlug !== slug || frame !== gameFrame.contentWindow || launch !== token ||
              token !== loadToken || owner !== activePlayerId() || scope !== activePlayerScope()) return null;
          return forDisplay ? bestValue(record) : true;
        };
        head += '<script>window.__boredReadDinoBest=function(show){return parent.__boredDinoBest(window,' + token + ',show)};</' + 'script>';
      }
      if (slug === 'zoo-keeper' && !adminPreview && !sandboxed) head += '<script>window.__boredHubOwnsZooScore = true;</' + 'script>';
      if (challenge) head += '<script>window.__boredWeekly=' + JSON.stringify(challenge) + ';window.__boredSeed={date:' + JSON.stringify(challenge.start) + ',seed:' + challenge.seed + ',match:true};</' + 'script>';
      gameFrame.srcdoc = injectHead(html, adminPreview
        ? previewStorageHead(slug) + head
        : sandboxed ? ANALYTICS_FRAME_BRIDGE + head
        : resumeScript(slug, { online: !!multiplayer || !!challenge }) + ANALYTICS_BRIDGE + ANALYTICS_FRAME_BRIDGE + head + gameFill);
      const ownsEsc = OWNS_ESCAPE.has(slug);
      showHint(multiplayer
        ? multiplayer.mode === 'duel' ? 'One run on the same board · Esc sends it to the other player'
          : multiplayer.mode === 'live' ? 'Live game · leave from the game’s Menu (it keeps going)'
          : ownsEsc ? 'Your turn saves automatically · Menu → Back to Bored returns to Bored Together' : 'Your turn saves automatically · Esc returns to Bored Together'
        : ownsEsc ? 'Click or tap to play · Esc is the game’s own key · Menu → Back to Bored leaves · Shift+R restarts · Shift+F fullscreen'
          : 'Click or tap to play · Esc leaves · Shift+R restarts · Shift+F fullscreen');
    };
    const fail = error => {
      if (token !== loadToken) return;
      console.error('Bored: could not open ' + slug, error);
      finishDocumentLoader(token);
      gameFrame.srcdoc = frameStandIn(name + ' did not load.',
        'Couldn\'t grab that game. Check your connection and pick it again.');
      analytics.event('error', { code: 'load_failed' });
      analytics.end('load_failed');
      showHint('That game could not be downloaded.');
    };
    gameFrame.removeAttribute('src');
    // A blank white rectangle reads as "broken" while the document is in flight.
    gameFrame.srcdoc = native ? '' : frameStandIn('Loading ' + name + '…', 'Downloading the game.');
    if (native) {
      try { void paint(secretZero ? gameZeroHTML() : nativeHTML(slug)).catch(fail); } catch (error) { fail(error); }
    } else {
      const document = loadGameDocument(slug);
      // Admin previews are sandboxed too, but their own saved keys are injected
      // into the document, so wait for the account copy like any other game.
      // Together Scrabble keeps its own rack in account storage, not in the shared match.
      const waitForSave = (!multiplayer || slug === 'scrabble') && (!sandboxed || adminPreview) && activePlayerId()
        ? Promise.race([restoreGameStorage(), new Promise(resolve => setTimeout(resolve, 1500))])
        : Promise.resolve();
      Promise.all([document, waitForSave]).then(([html]) => paint(html)).catch(fail);
    }
  }

  playerPanel.hidden = false;
  document.body.classList.add('playing');
  // Opening a game is still a moment an invitation can appear (a guest who signed in on the hub,
  // say), though the page itself checks for one as soon as it loads.
  setTimeout(() => togetherUI.checkInvites(), 500);
  clearTimeout(focusTimer);
  // Do not steal focus back while the player menu is open, or Esc and the
  // arrow keys would go to the game instead of the menu — and do not take it
  // from the game itself: a drag begun in the first frame would be cancelled by
  // the blur, which loses the putt (Minigolf drops a drag on window blur).
  focusTimer = setTimeout(() => {
    if (activeSlug === slug && documentLoaderToken === null && menuPanel.hidden && document.activeElement !== gameFrame) gameFrame.focus();
  }, 60);
}

// A duel is a single run: leaving ends it, and the result goes to the opponent,
// so the player is asked first instead of losing the run to a stray Escape.
function showDuelFinish(message) {
  $('#duel-finish-text').textContent = message || 'Finish and send this run? It becomes their turn.';
  $('#duel-finish').hidden = false;
  $('#duel-send').focus();
}

function hideDuelFinish(focusGame = true) {
  $('#duel-finish').hidden = true;
  if (focusGame) gameFrame.focus();
}

function closeGame({ force = false } = {}) {
  const leaving = activeSlug;
  if (afterShapezDrain(() => closeGame({ force }))) return;
  if (!force && activeTogether?.needsConfirm?.()) {
    // Escape is also how the bar is dismissed, so it never sticks around.
    if ($('#duel-finish').hidden) {
      const run = activeTogether.pendingRun?.();
      showDuelFinish(Number.isFinite(run)
        ? 'Send your run of ' + run.toLocaleString('en-US') + '? It becomes their turn.' : undefined);
    } else hideDuelFinish();
    return;
  }
  $('#duel-finish').hidden = true;
  // A closed match stops watching its frame, so a finished run is only sent
  // while the game is still open.
  activeTogether?.stop?.();
  pollWeekly();
  // Leaving is not a pause: the run has ended as far as the player is concerned,
  // so a spec that accumulates keeps what it has reached.
  captureBest({ leaving: true });
  requestGameStoragePush();
  const engagement = analytics.end('close');
  const claim = guestClaim;
  guestClaim = null;
  closeMenu();
  loadToken++;
  clearTimeout(hintTimer);
  clearTimeout(focusTimer);
  resetGetawayLoader();
  if (fullscreenElement()) leaveFullscreen();
  playerPanel.hidden = true;
  hubRoot.inert = false;
  document.body.classList.remove('playing');
  enjoyment.maybePrompt(engagement);
  // Store the position one last time before the frame is torn down; a game's own
  // pagehide is not guaranteed to run after srcdoc is cleared.
  try { gameFrame.contentWindow?.__boredResume?.flush?.(); } catch {}
  // Likewise a game keeping saves in the account sends its last one now (the saves bridge takes it after closing).
  try { gameFrame.contentWindow?.__boredSaves?.leave?.(); } catch {}
  // Flush after the final local resume snapshot; continuous play is batched,
  // but returning to the hub should not wait for the next interval.
  void flushCloudPush(true);
  gameFrame.removeAttribute('src');
  gameFrame.srcdoc = '';
  activeSlug = null;
  activeF14Hunt = null;
  renderF14Marker(false);
  setTogetherMatch(null);
  // Keep the URL aligned with the hub, including Escape and the Back button.
  if (location.hash && (location.hash === '#game-zero' || ORDER.some(([id]) => '#' + id === location.hash) || Object.hasOwn(ADMIN_PREVIEWS, location.hash.slice(1)))) {
    history.replaceState(null, '', location.pathname + location.search + (returnToPoke ? '#poke' + (pokeExtras?.center.tabHash() || '') : ''));
  }
  // Back on the Poké Center, its numbers are read again: the game may just have moved them.
  if (returnToPoke) { navigation.setView('poke'); void ensurePokeExtras().then(() => { if (!activeSlug) pokeExtras?.center.render(); }); startPokeAnalytics(); }
  returnToPoke = false;
  const together = activeTogether;
  activeTogether = null;
  closeMatchChat();
  $('#match-chat-toggle').hidden = true;
  const chatOpen = $('#match-chat-open');
  chatOpen.hidden = true; chatOpen.classList.remove('has-unread');
  if (together) together.dispose();
  // A save the game asked for as it closed is already on its way; this only stops the bridge hearing more.
  closeSaves();
  closeTracks();
  if (activeLobby) { activeLobby.dispose(); activeLobby = null; }
  if ($('#invite-dialog')?.open) $('#invite-dialog').close();
  const wasWeekly = activeChallenge;
  activeChallenge = null;
  if (leaving && !together && !wasWeekly) showGameToast(GAME_RETURN_NOTES[leaving]);
  $('#challenge-progress').hidden = true;
  syncSharedScores();
  renderWeekly();
  // A card that was on screen when the game opened wins; a rebuilt control
  // (the leaderboard re-renders) has been replaced, so its selector is used.
  const returnTo = (launchFocus?.isConnected ? launchFocus : null) ||
    (launchSelector && $(launchSelector)) ||
    $(`#favorite-list [data-slug="${previousSlug}"]`) ||
    $(`#recent-list [data-slug="${previousSlug}"]`) ||
    $(`#grid [data-slug="${previousSlug}"]`) || searchInput;
  launchFocus = null;
  const target = wasWeekly ? $('#weekly-play') : returnTo;
  target.focus();
  // Back on the hub, a guest who just set a best is offered an account while
  // the run is still something they can keep.
  if (claim) offerClaim(claim, target);
}

function showHint(message) {
  const hint = $('#hint');
  hint.textContent = message;
  hint.classList.remove('gone');
  clearTimeout(hintTimer);
  hintTimer = setTimeout(() => hint.classList.add('gone'), 2600);
}

/* ── Best scores ──────────────────────────────────────────────────────────── */

function rawGameSnapshot() {
  try {
    return gameFrame.contentWindow.__boredSnapshot?.() || null;
  } catch {
    return null;
  }
}

function publicSnapshot(snapshot) {
  if (!snapshot || !Object.prototype.hasOwnProperty.call(snapshot, 'admin')) return snapshot;
  const { admin, ...safe } = snapshot;
  return safe;
}
function snapshotFor() { return publicSnapshot(rawGameSnapshot()); }

// Account-scoped private progress; never include it in scores, daily results,
// analytics, or cloud state. One changed snapshot at most per minute.
let idleAdminSync = { owner: null, at: 0, sent: '', busy: false };
function syncIdleAdmin(snapshot) {
  const admin = snapshot?.admin;
  const session = getSession(), owner = session?.user?.id;
  if (!owner || owner !== idleFrameOwner || !hasIdentity() || snapshot?.slug !== 'poke-idle' ||
      admin?.v !== 1 || (!admin.classic && !admin.story) ||
      readStored('bored.analytics.enabled', true) === false ||
      !isProductionTelemetryUrl(location.href, qaSession())) return;
  if (idleAdminSync.owner !== owner) idleAdminSync = { owner, at: 0, sent: '', busy: false };
  const state = idleAdminSync, now = Date.now();
  if (state.busy || now - state.at < 60000) return;
  const encoded = JSON.stringify(admin);
  state.at = now;
  if (encoded === state.sent || encoded.length > 4096) return;
  state.busy = true;
  void (async () => {
    try {
      const current = await freshSession();
      if (!current || current.user?.id !== owner || getSession()?.user?.id !== owner) return;
      await request('/rest/v1/rpc/save_poke_idle_admin_snapshot', { method: 'POST', body: { p_snapshot: admin }, token: current.access_token, keepalive: true });
      state.sent = encoded;
    } catch { /* Retry on the next eligible tick; gameplay never waits. */ }
    finally { state.busy = false; }
  })();
}

function captureBest({ leaving = false } = {}) {
  if (activeTogether || activeChallenge) return false;
  if (!activeSlug || playerPanel.hidden) return false;
  const raw = rawGameSnapshot();
  if (activeSlug === 'poke-idle') syncIdleAdmin(raw);
  const snapshot = publicSnapshot(raw);
  if (!snapshot) return false;
  // Campaign records are separate from the ordinary (small) snapshot; do not
  // send ghosts, course layouts or dozens of records through analytics/dailies.
  // The game reports its own course count, so the client's bound follows the
  // campaign instead of a number typed into the hub.
  if (activeSlug === 'trackbound' && hasIdentity()) {
    try { queueTrackboundCareer(gameFrame.contentWindow.__boredCareerRecords?.(), snapshot.campaign); }
    catch { /* The racer and the normal career score still work. */ }
  }
  // A page can feed more than one board (Poké Idle's Battle Tower); its own comes first.
  let improved = false, claimed = false;
  for (const board of boardsOn(activeSlug)) {
    if (!recordBest(board, snapshot, { leaving })) continue;
    improved = true;
    // A guest has no account to post under. Remember the run so leaving the
    // game can offer them one instead of quietly dropping the score.
    if (!hasIdentity() && !claimed) {
      const value = scoreValue(board, snapshot, { leaving });
      if (value && !isLocalOnly(board)) { guestClaim = { slug: board, value }; claimed = true; }
    }
  }
  // Poké Idle and Pokédoku also pay into the Poké Gacha wallet (a no-op until
  // the player has opened Poké Gacha once).
  let earned = false;
  try { earned = observeStoredSnapshot(activeSlug, snapshot); } catch {}
  if (improved || earned) requestCloudPush();
  return improved;
}

/* A guest's run, offered back to them on the hub. Nothing is posted until they
 * have an account, and only the score they were just shown is carried over. */

const CLAIM_KEY = 'bored.pendingClaim';
const CLAIM_PROMPT_SEEN_KEY = 'bored.claimPromptSeen';

function offerClaim(claim, returnTo) {
  // Ask only once per browser. Declining must never prompt again after later games.
  if (readStored(CLAIM_PROMPT_SEEN_KEY, false)) return;
  const spec = LB_GAMES.find(game => game.id === claim.slug);
  if (!spec || !backendReady()) return;
  claimOffered = claim;
  claimReturnFocus = returnTo;
  $('#claim-heading').textContent = 'You scored ' + formatScore(claim.value, spec) + ' in ' + spec.name + '.';
  // Bo is pleased with a new personal best, and startled when it beats the posted leader.
  // The board may not have loaded yet, in which case there is no leader to beat.
  const leader = boardLeaders(uiState.lbCache.get('top')?.rows || []).get(claim.slug);
  const beatsLeader = leader && !leader.pace && (spec.lower ? claim.value < leader.value : claim.value > leader.value);
  setBo($('#claim-bo'), beatsLeader ? 'surprised' : 'pleased');
  const dialog = $('#claim-dialog');
  if (!dialog.open) {
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
    writeStored(CLAIM_PROMPT_SEEN_KEY, true);
  }
}

function closeClaimDialog({ restoreFocus = true } = {}) {
  const dialog = $('#claim-dialog');
  if (dialog.close) dialog.close();
  else dialog.removeAttribute('open');
  claimOffered = null;
  if (restoreFocus && claimReturnFocus?.isConnected) claimReturnFocus.focus();
  claimReturnFocus = null;
}

// Sign in or sign up from the offer. The claim is saved first so the dialog can
// be dismissed, or the page reloaded, without losing which score was promised.
function startClaimAuth(mode) {
  const claim = claimOffered;
  if (claim) writeStored(CLAIM_KEY, claim);
  closeClaimDialog({ restoreFocus: false });
  openAuthDialog(mode);
}

/** Give a claimed run to the account that just signed in, if it is still better. */
function applyPendingClaim() {
  const claim = readStored(CLAIM_KEY, null);
  if (!claim || !hasIdentity() || !claim.slug || !(claim.value > 0)) return false;
  removeStored(CLAIM_KEY);
  const spec = LB_GAMES.find(game => game.id === claim.slug);
  if (!spec || !spec.key || isLocalOnly(spec.id)) return false;
  const previous = bestValue(spec);
  if (previous && (spec.lower ? previous <= claim.value : previous >= claim.value)) return false;
  if (!writeRaw(spec.key, claim.value)) return false;
  requestCloudPush();
  return true;
}

async function syncSharedScores() {
  const result = await syncScores();
  if (result && result.error) {
    lbNotice = authErrorMessage(result.error);
    renderAccount();
  }
}

/* ── Player state on the account ──────────────────────────────────────────── */

// The browser's copy is what play reads; this keeps a second copy on the
// account so it shows up again on another device. Chrome partitions third-party
// storage, so without this a student who plays inside the Google Sites embed
// starts from nothing everywhere else.

function localPlayerState() {
  return {
    library: { favorites: [...favorites], recent: recentGames, favoriteEvents },
    bests: Object.fromEntries(LB_GAMES
      .map(game => [cloudScoreKey(game.id), bestValue(game)])
      .filter(([, value]) => Number.isFinite(value) && value > 0)),
    wallet: readWallet(),
    hunt: readHunt()
  };
}

// A cloud value replaces a local one only where it is better, so two devices
// that both played offline keep the union of what they achieved rather than
// whatever happened to save last.
function mergePlayerState(data) {
  const validSlug = id => ORDER.some(([slug]) => slug === id);
  const validFavorite = id => id === 'poke-center' || validSlug(id);
  const library = data.library || {};
  let changed = false;

  const events = library.favoriteEvents || {};
  for (const [slug, event] of Object.entries(events)) {
    if (!validFavorite(slug) || !event || typeof event.saved !== 'boolean' || !Number.isFinite(event.at)) continue;
    if (!favoriteEvents[slug] || event.at >= favoriteEvents[slug].at) {
      if (!favoriteEvents[slug] || favoriteEvents[slug].at !== event.at || favoriteEvents[slug].saved !== event.saved) changed = true;
      favoriteEvents[slug] = event;
    }
  }
  const merged = new Set(
    [...favorites, ...(Array.isArray(library.favorites) ? library.favorites : [])].filter(validFavorite)
  );
  for (const [slug, event] of Object.entries(favoriteEvents)) {
    if (!validFavorite(slug)) continue;
    if (event.saved) merged.add(slug);
    else merged.delete(slug);
  }
  if (merged.size !== favorites.size || [...merged].some(slug => !favorites.has(slug))) changed = true;
  favorites = merged;
  writeStored('bored.favoriteEvents', favoriteEvents);

  const cloudRecent = [...new Set(
    (Array.isArray(library.recent) ? library.recent : []).filter(validFavorite)
  )].slice(0, 4);
  const recent = [...new Set([...recentGames, ...cloudRecent])].slice(0, 4);
  if (recent.join('|') !== recentGames.join('|')) {
    recentGames = recent;
    changed = true;
  }

  for (const game of LB_GAMES) {
    // Old cloud keys are preserved as history, but must never hydrate new
    // local score versions (e.g. three-second Solitaire, Mahjong pairs).
    const cloud = Math.round(Number(data.bests?.[cloudScoreKey(game.id)]));
    if (!Number.isFinite(cloud) || cloud <= 0 || (game.min && cloud < game.min) || (game.max && cloud > game.max)) continue;
    const local = bestValue(game);
    if (local && (game.lower ? local <= cloud : local >= cloud)) continue;
    const key = game.key || (game.id === 'minesweeper' ? 'bored.synced.minesweeper' : null);
    if (key && writeRaw(key, cloud)) changed = true;
  }

  if (data.wallet && mergeStoredWallet(data.wallet)) renderBuddy();
  if (mergeHunt(data.hunt)) changed = true;
  return changed;
}

function activePlayerId() {
  return hasIdentity() ? getSession().user.id : null;
}

// Legacy games write score keys themselves, so replace the entire set of
// player-owned keys rather than just changing the library JSON namespace.
function activateProfile() {
  const id = activePlayerId();
  const nextScope = id ? 'user:' + id : 'guest';
  if (activePlayerScope() !== nextScope) {
    if (activeSlug === 'dino-runner' || activeSlug === 'duck-life') closeGame({ force: true });
    clearTimeout(cloudTimer);
    cloudTimer = 0;
    cloudPendingOwner = null;
    cloudHubDirty = false;
    // A save already on its way belongs to the player who left, not the next one.
    resetStorageSync();
    gameStoragePull = null;
    activatePlayerStorage(nextScope);
  }
  loadLibrary();
  renderRecent();
  renderLibrary();
  renderWeekly();
  renderBuddy();
}

/* ── Poké Gacha ───────────────────────────────────────────────────────────── */

// The page calls the gacha through `parent.__boredGacha`, so the hub's wallet
// is the only copy: every pull, hatch and spend is written here and synced.
// Tokens a player claims (Beginner's Package, daily, bailout), recorded per account on the
// server; the Collector (G.claims), the casino and the Beginner's Package dialog share it.
const claims = createClaims({ onChange: () => { requestCloudPush(); renderBuddy(); } });
// Poké Idle asks this what an evolution line wears (one SP look per line, shared with the Poké Center and every other
// game, src/hub/sp-looks.js), and writes its own Look buttons back through it.
window.__boredSp = spBridge({ onChange: () => { requestCloudPush(); renderBuddy(); } });

// The gacha wallet, the tower defense, the casino bridges and the Poké Center's
// page are a third of the hub's JavaScript and none of it is needed to draw the
// game list (src/hub/poke-extras.js). The chunk loads after the first paint, and
// before a game that asks for it opens.
let pokeExtras = null, pokeExtrasLoad = null;
function ensurePokeExtras() {
  if (pokeExtras) return Promise.resolve(pokeExtras);
  if (!pokeExtrasLoad) {
    pokeExtrasLoad = import('./hub/poke-extras.js').then(({ mountPokeExtras }) => {
      pokeExtras = mountPokeExtras({
        claims,
        onChange: () => { requestCloudPush(); renderBuddy(); },
        onLoaded: () => { renderBuddy(); try { repaintPoke(); } catch {} },
        openGame,
        openCenter: tab => { closeGame({ force: true }); navigation.navigate('poke'); pokeExtras?.center.setTab(tab); },
        flushState: async () => { if (!getSession()) return; const merged = await pushPlayerState(localPlayerState()); if (merged) mergePlayerState(merged); },
        readWallet: () => readWallet(),
        today: () => defaultDailyDate(),
        signIn: () => openAuthDialog('signin')
      });
      return pokeExtras;
    }).catch(error => {
      // A failed chunk must not leave a rejected promise cached forever: the next
      // game that asks tries again.
      pokeExtrasLoad = null;
      console.error('Bored: the Poké extras did not load.', error);
      return null;
    });
  }
  return pokeExtrasLoad;
}

/* ── Beginner's Package ───────────────────────────────────────────────────── */
// Once per account: 1,000 tokens and a starter of the player's choice for the
// collection, which also becomes their buddy if they have none. Offered the
// first time a player opens Poké Gacha (the collection) or Shotgun Roulette
// (the casino) in a visit, until it is claimed; older accounts get it too.
let beginnerOffered = false;
function offerBeginnerPackage() {
  let state;
  try { state = claims.state(); } catch { return; } // still starting up
  // It's per account, so it's offered to signed-in players; guests see "Sign in to claim"
  // beside the claim buttons instead of a popup over every visit.
  if (beginnerOffered || state.beginner.claimed || !state.signedIn) return;
  beginnerOffered = true;
  const dialog = $('#beginner-dialog'), grid = $('#beginner-starters'), claim = $('#beginner-claim'), note = $('#beginner-note');
  let chosen = null;
  note.textContent = '';
  $('#beginner-blurb').textContent = state.signedIn
    ? state.rewards.beginner.toLocaleString('en-US') + ' tokens + a starter buddy. Pick your starter: it joins your collection and shows next to your name.'
    : state.rewards.beginner.toLocaleString('en-US') + ' tokens + a starter buddy, once per account. Sign in to claim it.';
  grid.hidden = !state.signedIn;
  grid.replaceChildren(...state.starters.map(num => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'starter-pick';
    button.setAttribute('aria-pressed', 'false');
    const name = pokeExtras?.mon(num)?.name || 'No. ' + num;
    button.title = name;
    button.setAttribute('aria-label', name);
    const art = document.createElement('img');
    art.src = './games/content/pokedoku/sprites/' + num + '.png';
    art.alt = '';
    art.width = art.height = 48;
    button.append(art);
    button.onclick = () => {
      chosen = num;
      for (const other of grid.children) other.setAttribute('aria-pressed', String(other === button));
      claim.disabled = false;
      note.textContent = name + '.';
    };
    return button;
  }));
  claim.textContent = state.signedIn ? 'Claim' : 'Sign in';
  claim.disabled = state.signedIn;
  claim.onclick = async () => {
    if (!state.signedIn) { dialog.close(); $('#account-action').click(); return; }
    claim.disabled = true;
    note.textContent = 'Claiming…';
    const result = await claims.claim('beginner', { species: chosen });
    if (result.ok) {
      note.textContent = 'Claimed: ' + result.tokens.toLocaleString('en-US') + ' tokens and ' + (pokeExtras?.mon(chosen)?.name || 'your starter') + '.';
      setTimeout(() => dialog.close(), 1400);
    } else {
      note.textContent = { claimed: 'This account already has its Beginner\'s Package.', signin: 'Sign in to claim it.',
        server: 'The claim didn\'t go through. Try again in a moment.' }[result.reason] || 'The claim didn\'t go through.';
      claim.disabled = result.reason === 'claimed';
    }
  };
  $('#beginner-later').onclick = () => dialog.close();
  if (!dialog.open) dialog.showModal();
}

// The equipped buddy sits beside the player's name in the header: the same picture as the Poké Center's
// trainer card (src/hub/buddy-picture.js), with the golden top hat when it's equipped.
function renderBuddy() {
  const box = $('#account-buddy');
  if (!box) return;
  // The extras carry the buddy's data; until they load there is nothing to draw.
  if (!pokeExtras) return;
  const buddy = pokeExtras.storedBuddy();
  const species = buddy && pokeExtras.mon(buddy.species);
  try { syncBuddy(); } catch {}
  box.hidden = !species;
  if (!species) { box.replaceChildren(); window.dispatchEvent(new Event('bored:buddy-rendered')); return; }
  let hat = false;
  try { hat = readEquipped(readWallet()).hat === 'golden-top-hat' && !!readStored('bored.poke-idle.story', null)?.story?.hatOwned; } catch {}
  const label = 'Buddy: ' + (buddy.shiny ? 'shiny ' : '') + species.name + (buddy.skin ? ' (SP)' : '');
  box.replaceChildren(buddyPicture(buddy, { px: 30, hat }));
  box.title = label;
  window.dispatchEvent(new Event('bored:buddy-rendered'));
}

// A signed-in player's buddy is also public on the leaderboard (set_buddy, see
// supabase/migrations/20261117000000_poke_gacha_buddies.sql). Guests never post.
let postedBuddy = null;
function syncBuddy() {
  if (!pokeExtras || !hasIdentity() || !backendReady()) return;
  const buddy = pokeExtras.storedBuddy();
  // Nothing to post until the player has equipped one.
  if (!buddy) return;
  const key = getSession().user.id + ':' + [buddy.species, buddy.shiny, buddy.skin || ''].join(',');
  if (key === postedBuddy) return;
  postedBuddy = key;
  request('/rest/v1/rpc/set_buddy', { method: 'POST', body: { p_species: buddy.species, p_shiny: buddy.shiny, p_skin: buddy.skin || null } })
    .catch(() => { postedBuddy = null; });
}

let cloudTimer = 0;
let cloudTimerDelay = 0;
let cloudPendingOwner = null;
let cloudPushFlight = null;
let cloudHubDirty = false;
let cloudLargeDeferred = false;
const CLOUD_BATCH_MS = 15_000;
const CLOUD_LARGE_BATCH_MS = 60_000;

// Kept inside the cloud block so the isolated player-state test can run this
// code without the storage module; there it treats changes as small progress.
function cloudStorageSummary() {
  return typeof pendingStorageSummary === 'function' ? pendingStorageSummary() : { small: true, large: false };
}

function scheduleCloudFlush(delay) {
  if (cloudTimer) {
    if (delay >= cloudTimerDelay) return;
    clearTimeout(cloudTimer);
  }
  cloudTimerDelay = delay;
  cloudTimer = setTimeout(() => {
    cloudTimer = 0;
    cloudTimerDelay = 0;
    void flushCloudPush(false);
  }, delay);
}

// A bounded batch, not a sliding debounce: continuous play never postpones a save
// forever. Local state is written immediately by its existing callers.
function requestCloudPush() {
  cloudHubDirty = true;
  requestGameStoragePush();
}
function requestGameStoragePush() {
  const id = activePlayerId();
  if (!id || activePlayerScope() !== 'user:' + id || !backendReady()) return;
  cloudPendingOwner = id;
  if (cloudPushFlight) return;
  if (cloudTimer) {
    // A new small change should not wait behind a deferred large save.
    if (cloudLargeDeferred && cloudStorageSummary().small) {
      cloudLargeDeferred = false;
      scheduleCloudFlush(CLOUD_BATCH_MS);
    }
    return;
  }
  cloudLargeDeferred = false;
  scheduleCloudFlush(CLOUD_BATCH_MS);
}
async function flushCloudPush(immediate = false) {
  if (cloudTimer) {
    clearTimeout(cloudTimer);
    cloudTimer = 0;
    cloudTimerDelay = 0;
  }
  const id = cloudPendingOwner;
  if (!id || getSession()?.user?.id !== id || activePlayerScope() !== 'user:' + id) return;
  if (cloudPushFlight) {
    // Closing a game or hiding the page is an explicit flush. If a batch is
    // already sending an older snapshot, send the latest one once it finishes
    // instead of making the next browser wait for another batching interval.
    await cloudPushFlight;
    if (cloudPendingOwner === id && getSession()?.user?.id === id &&
        activePlayerScope() === 'user:' + id) return flushCloudPush(immediate);
    return;
  }
  cloudPendingOwner = null;
  const hubDirty = cloudHubDirty;
  cloudHubDirty = false;
  let deferred = false;
  const job = (async () => {
    try {
      const merged = hubDirty ? await pushPlayerState(localPlayerState()) : null;
      if (merged && getSession()?.user?.id === id && mergePlayerState(merged)) {
        saveLibrary(); renderRecent(); renderLibrary(); renderWeekly();
      }
    } catch { /* Offline: the next save or login retries from durable local state. */ }
    // Game saves, resumes and records go out separately, so a failure on one
    // side never holds up the other. Large saves wait for the longer batch
    // unless the player is leaving the game or hiding the page.
    try {
      if (getSession()?.user?.id === id) {
        const pending = cloudStorageSummary();
        if (!immediate && !cloudLargeDeferred && pending.large && !pending.small) {
          deferred = true;
          cloudLargeDeferred = true;
          cloudPendingOwner = id;
          if (!cloudTimer) scheduleCloudFlush(CLOUD_LARGE_BATCH_MS);
          return;
        }
        cloudLargeDeferred = false;
        await pushStorage();
      }
    } catch { /* Retried on the next save. */ }
  })();
  cloudPushFlight = job;
  try { await job; }
  finally {
    if (cloudPushFlight === job) cloudPushFlight = null;
    if (!deferred && cloudPendingOwner && getSession()?.user?.id === cloudPendingOwner) requestGameStoragePush();
  }
}
// Game frames write their own storage without going through the hub's setters.
window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || event.oldValue === event.newValue || !isSyncableKey(event.key)) return;
  // Paper Minecraft autosaves locally while playing; its account copy waits until the player leaves.
  if (event.key === 'bored.paper-minecraft.save.v1' && activeSlug === 'paper-minecraft') return;
  requestGameStoragePush();
});
window.addEventListener('online', () => {
  // Retry a restore missed while offline before shipping any new local writes.
  void restoreGameStorage({ retry: true }).then(requestCloudPush);
});
document.addEventListener('visibilitychange', () => { if (document.hidden && activeSlug !== 'paper-minecraft') void flushCloudPush(true); });
window.addEventListener('pagehide', () => { void flushCloudPush(true); });

// Called as soon as a session exists. A table that has not been created yet, an
// unreachable network, or a token that will not refresh all resolve to "keep
// the local copy": play must never depend on the account server being up.
let gameStoragePull;
function restoreGameStorage({ retry = false } = {}) {
  const id = activePlayerId();
  if (!id) return Promise.resolve();
  if (gameStoragePull?.id === id && Date.now() - gameStoragePull.at < 15000 && (!retry || !gameStoragePull.done)) return gameStoragePull.task;
  const pull = { id, at: Date.now(), done: false };
  pull.task = pullStorage().then(changed => {
    if (changed && activePlayerId() === id) {
      renderLibrary(); renderRecent();
      requestGameStoragePush();
    }
  }).catch(() => {}).finally(() => { pull.done = true; }); // Keep the local copy when offline.
  gameStoragePull = pull;
  return pull.task;
}

async function restorePlayerState() {
  const id = getSession()?.user?.id;
  if (!id) return;
  const games = restoreGameStorage();
  try {
    const cloud = await pullPlayerState();
    if (getSession()?.user?.id !== id) return;
    if (cloud) {
      if (mergePlayerState(cloud)) {
        saveLibrary();
        renderRecent();
        renderLibrary();
        renderWeekly();
      }
      requestCloudPush();
    }
  } catch { /* Nothing to restore yet. */ }
  await games;
  if (getSession()?.user?.id === id) requestCloudPush();
}


onScoreStatus(({ game, score, status }) => {
  const message = status === 'accepted' ? 'Score saved to the leaderboard.'
    : status === 'pending' ? 'Score saved for verification.'
    : status === 'rejected' ? 'Score reviewed and not eligible for the leaderboard.'
    : 'Score sync interrupted; your local best is kept.';
  if (lbNotice !== message) { lbNotice = message; renderAccount(); }
  if (activeSlug === (game.page || game.id) || status === 'pending' || status === 'rejected')
    showScoreToast(game, score, status, message);
});

onScoresPosted(result => {
  const handle = getHandle();
  const rows = result?.rows;
  // A best is folded into whichever boards are already cached: the hub keeps the
  // top three of each game ('top'), the page keeps every row ('overall'). With
  // neither cached there is nothing to fold into, and an optimistic value is not
  // a reason to spend a board read; the ordinary load (or confirmed sync) does it.
  const boards = ['top', 'overall'].map(key => lbCache.get(key)).filter(board => board && !board.error);
  const foldable = handle && hasIdentity() &&
    boards.some(board => board.rows.length > 0 || !result?.optimistic);
  if (rows?.length && foldable) {
    for (const board of boards) {
      // The library memoizes its derived leaders by rows identity. Publish a
      // new array (and row objects) when a score changes so it invalidates.
      board.rows = board.rows.map(row => ({ ...row }));
      const own = new Map(board.rows.map(row =>
        [row.game + '|' + String(row.handle || '').toLowerCase(), row]));
      for (const { game, value } of rows) {
        const row = own.get(game + '|' + handle.toLowerCase());
        if (row) row.value = value;
        else board.rows.push({ game, handle, value });
      }
      board.at = Date.now();
    }
    renderAccount();
    renderLeaderboard();
    // The library cards carry the same board's leader, so they move with it.
    if (!document.activeElement?.closest?.('#grid, #recent, #favorites')) renderLibrary();
    return;
  }
  if (result?.optimistic) return;
  lbCache.clear();
  renderAccount();
  renderLeaderboard();
  loadLeaderboard(true);
});

/* Weekly competition */

let weekly;
function renderWeekly() { weekly?.render(); }
function pollWeekly() { if (activeChallenge && !playerPanel.hidden && activeWeeklyOwner === activePlayerId()) weekly?.poll(activeChallenge,snapshotFor()); }

const { renderLeaderboard, loadLeaderboard } = createLeaderboardView({
  state: uiState, openGame,
  // The cards carry each board's leader, so fresh rows repaint them. Never out
  // from under a game or a card the player is already on.
  onBoard: () => {
    if (activeSlug || document.activeElement?.closest?.('#grid')) return;
    renderLibrary();
  }
});

const { renderAccount, openAuthDialog, initAccount } = createAccountUI({
  state: uiState, activateProfile, applyPendingClaim, startClaimAuth, closeClaimDialog,
  loadLibrary, renderRecent, renderLibrary, renderWeekly, renderLeaderboard, loadLeaderboard,
  syncSharedScores, restorePlayerState
});

const { initFeedback, openFeedbackDialog, renderFeedbackPage } = createFeedbackUI({
  onSent: game => { if (game === activeSlug) showHint('Feedback sent. Thanks.'); }
});
const { initAnnouncements } = createAnnouncementsUI({
  track: (kind, details) => analytics.track(kind, details)
});



const { escapeHtml, frameStandIn, injectHead, injectSeed } = createGameDocument(challengeDate);

/* ── Wiring ───────────────────────────────────────────────────────────────── */

searchInput.addEventListener('input', renderLibrary);
const savedSort = readStored('bored.library.sort', 'popular');
$('#sort').value = ['popular', 'original', 'oldest', 'az'].includes(savedSort) ? savedSort : 'popular';
$('#sort').addEventListener('change', () => {
  writeStored('bored.library.sort', $('#sort').value);
  renderLibrary();
});
$('#filters').addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  category = button.dataset.filter;
  for (const el of $('#filters').children) el.setAttribute('aria-pressed', String(el === button));
  renderLibrary();
});

$('#random').onclick = () => {
  const pool = visibleGames;
  if (pool.length) openGame(pool[Math.floor(Math.random() * pool.length)][0]);
  else showLibraryMessage();
};
$('#back').onclick = closeGame;
$('#duel-send').onclick = async () => {
  const send = $('#duel-send');
  send.disabled = true;
  try { await activeTogether?.sendRun(); $('#duel-finish').hidden = true; }
  catch (error) { showDuelFinish('Run not sent. ' + error.message); }
  finally { send.disabled = false; }
};
$('#duel-cancel').onclick = () => hideDuelFinish();
$('#game-feedback').onclick = () => {
  closeMenu();
  const title = ORDER.find(([slug]) => slug === activeSlug)?.[1] || gameFrame.title || activeSlug;
  openFeedbackDialog({ slug: activeSlug, title });
};
$('#restart').onclick = restartGame;
weekly = createWeekly({previewFor,openGame,openAuth:mode=>openAuthDialog(mode)});

menuButton.onclick = event => {
  const open = menuPanel.hidden;
  setMenu(open, { focusFirst: open && event.detail === 0 });
};

menuPanel.addEventListener('keydown', event => {
  const items = [...menuPanel.querySelectorAll('button:not([hidden])')];
  const index = items.indexOf(document.activeElement);
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  } else if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    items[event.key === 'Home' ? 0 : items.length - 1].focus();
  }
});

document.addEventListener('pointerdown', event => {
  if (!menuPanel.hidden && !event.target.closest('#player-menu')) closeMenu();
});

function onFullscreenChange() {
  if (!fullscreenElement()) leftFullscreenAt = Date.now();
}
addEventListener('fullscreenchange', onFullscreenChange);
addEventListener('webkitfullscreenchange', onFullscreenChange);

// Use only explicit, opt-in pause hooks. Never freeze timers or synthesize game keys.
window.addEventListener('bored:chat-open', event => {
  if (!event.detail || !activeSlug || activeTogether || EXTERNS[activeSlug] || SANDBOXED_GAMES.includes(activeSlug)) return;
  try { gameFrame.contentWindow?.__boredPauseForChat?.(); } catch {}
});

const f14Bridge = createF14Bridge(gameFrame, () => activeSlug === 'f-14');
// Bo's Lost Christmas: game frames only send a small event; the hub builds the
// proof it trusts and the server validates it against a short-lived session.
async function handleHuntProof(presentId, proof) {
  let result;
  try { result = await claimPresent(presentId, proof); }
  catch { result = { ok: false, reason: 'error' }; }
  if (presentId === 'f14' && result?.ok) renderF14Marker(false);
  try {
    gameFrame.contentWindow?.postMessage({
      type: 'bored:hunt-ack', game: presentId, ok: Boolean(result?.ok),
      already: Boolean(result?.already), reason: result?.reason || ''
    }, '*');
  } catch {}
  return result;
}

addEventListener('message', event => {
  void f14Bridge(event);
  if (event.data?.type === 'bored:hunt-found') {
    const m = event.data;
    // External F-14 landing report. A crash does not count: the player has to
    // put the jet down safely on the carrier deck.
    if (activeSlug === 'f-14' && event.source === gameFrame.contentWindow &&
        event.origin === 'https://bassdrum4.github.io' && m.game === 'f-14' && m.event === 'land' &&
        activeF14Hunt && m.token === activeF14Hunt.ref) {
      if (m.crashed === true) {
        showGameToast('Almost! The present is still on deck — land safely to collect it.');
      } else {
        void handleHuntProof('f14', { game: 'f-14', event: 'land', ref: activeF14Hunt.ref }).then(result => {
          if (result?.ok) showHint('Present recovered. It is waiting under the tree.');
        });
      }
    }
    return;
  }
  const huntMessages = {
    'bored:hunt-time': { slug: 'time-test', id: 'time', proof: m => {
      const errorMs = Number(m.errorMs);
      return Number.isFinite(errorMs) && errorMs >= 0 ? { game: 'time-test', errorMs } : null;
    } },
    'bored:hunt-reversi': { slug: 'reversi', id: 'reversi', proof: m => {
      const corner = Number(m.corner);
      return [0, 7, 56, 63].includes(corner) ? { game: 'reversi', color: 'white', corner } : null;
    } },
    'bored:hunt-skatepark': { slug: 'skatepark3d', id: 'skatepark', proof: () => ({ game: 'skatepark3d', collectible: 'winter-present' }) },
    'bored:hunt-shadow': { slug: 'shadow-net', id: 'shadow', proof: m => m.file === 'present.exe' ? { game: 'shadow-net', file: 'present.exe' } : null },
    'bored:hunt-shapez-gift': { slug: 'shapez', id: 'shapez', token: true, proof: () => ({ game: 'shapez', shape: GIFT_SHAPE_KEY, delivered: 'true' }) },
    'bored:hunt-mancala': { slug: 'mancala', id: 'mancala', proof: m => m.entry === 'last' ? { game: 'mancala', entry: 'last' } : null }
  };
  const huntMessage = huntMessages[event.data?.type];
  if (huntMessage) {
    const m = event.data;
    const sameOrigin = event.origin === location.origin;
    const fromFrame = activeSlug === huntMessage.slug && event.source === gameFrame.contentWindow;
    const tokenOk = !huntMessage.token || m.token === loadToken;
    if (fromFrame && sameOrigin && tokenOk && !activeTogether && !activeChallenge) {
      const proof = huntMessage.proof(m);
      if (proof) void handleHuntProof(huntMessage.id, proof);
    }
    return;
  }
  // The game that just closed may still send its parting save; that bridge checks its own frame and channel.
  if (closingSaves) closingSaves.message(event);
  if (activeSlug && !EXTERNS[activeSlug] && event.source === gameFrame.contentWindow && event.data?.type === 'bored:traveling-badge' && (event.origin === location.origin || (event.origin === 'null' && SANDBOXED_GAMES.includes(activeSlug)))) { document.dispatchEvent(new Event('bored:traveling-badge')); return; }
  if (activeSlug && !EXTERNS[activeSlug] && event.source === gameFrame.contentWindow && event.data?.type === 'bored:chat-toggle' && (event.origin === location.origin || (event.origin === 'null' && SANDBOXED_GAMES.includes(activeSlug)))) {
    closeMenu();
    // A Bored Together match keeps its own chat; the hub room is for the arcade.
    if (matchChatArmed()) toggleMatchChat(); else window.dispatchEvent(new Event('bored:chat-toggle'));
    return;
  }
  if (!activeSlug || EXTERNS[activeSlug] || event.source !== gameFrame.contentWindow) return;
  if (activeTogether) activeTogether.message(event);
  if (activeSaves) activeSaves.message(event);
  if (activeTracks) activeTracks.message(event);
  if (activeLobby) activeLobby.message(event);
  switch (event.data?.type) {
    case 'bored:document-loaded':
      finishDocumentLoader(event.data.token);
      break;
    case 'bored:document-failed':
      if (event.origin === location.origin && EXPLICIT_GAME_READY.has(activeSlug) &&
          event.data.token === loadToken && documentLoaderToken === loadToken) {
        clearTimeout(documentLoaderTimer);
        getawayLoaderText.textContent = 'Sorry, the game couldn’t start. Press Shift+R to retry or Esc to go back.';
        getawayLoaderTrack.classList.remove('is-indeterminate');
        getawayLoaderFill.style.width = '0%';
        setBo($('#game-loading-bo'), 'shrug');
        analytics.event('error', { code: 'load_failed' });
      }
      break;
    case 'bored:getaway-loading':
      if (activeSlug === 'getaway-shootout' && event.origin === location.origin) onGetawayLoading(event.data);
      break;
    case 'bored:preview-storage': {
      // Sandboxed admin previews cannot use localStorage. Keep their own
      // `bored.<slug>.` keys in the hub's storage so progress survives a reload.
      if (!Object.hasOwn(ADMIN_PREVIEWS, activeSlug) || !adminPreviewAccess || !hasIdentity()) break;
      const key = previewStorageKey(activeSlug, event.data.key);
      const value = previewStorageValue(event.data.value);
      if (!key || value === null) break;
      try {
        if (localStorage.getItem(key) !== value) {
          localStorage.setItem(key, value);
          requestGameStoragePush();
        }
      } catch { /* storage blocked: the preview still plays this session */ }
      break;
    }
    case 'bored:admin-preview-wallet-request':
      // The untrusted sandbox has only this read-only, narrowly scoped bridge:
      // admin previews for an admin, and public sandboxed games for anyone.
      if ((Object.hasOwn(ADMIN_PREVIEWS, activeSlug) && adminPreviewAccess && hasIdentity()) ||
          SANDBOXED_GAMES.includes(activeSlug)) {
        event.source.postMessage({
          // Shotgun Roulette plays for casino chips; `coins` repeats them for a page from before chips.
          type: 'bored:admin-preview-wallet', chips: walletBalance(readWallet()).chips || 0, coins: walletBalance(readWallet()).chips || 0
        }, '*');
      }
      break;
    case 'bored:open-game':
      // Shotgun Roulette's "back to Poké Gacha". Only that frame, and only that one door.
      if (event.source === gameFrame.contentWindow && activeSlug === 'shotgun-roulette' && event.data.slug === 'poke-gacha') openGame('poke-gacha');
      break;
    case 'bored:roulette':
      // Shotgun Roulette's bets, payouts and board. The sandboxed frame only asks;
      // src/hub/roulette.js enforces every limit. Anyone may read the board and
      // their own balance; only a signed-in player may bet.
      if (event.source === gameFrame.contentWindow && activeSlug === 'shotgun-roulette') {
        const frame = event.source, id = event.data.id;
        const answer = ensurePokeExtras().then(extras => !extras
          ? { ok: false, reason: 'server' }
          : event.data.op === 'bet' && !hasIdentity() ? { ok: false, reason: 'signin' } : extras.roulette(event.data));
        answer.then(async reply => {
          // The in-game board prints handles itself; add the inviter's tier so a
          // name there wears the same medal as everywhere else.
          if (reply && Array.isArray(reply.rows)) {
            await loadMedals();
            reply = { ...reply, rows: reply.rows.map(row => ({ ...row, tier: medalFor(row.handle) })) };
          }
          if (gameFrame.contentWindow === frame) frame.postMessage({ type: 'bored:roulette-result', id, ...reply }, '*');
        }).catch(error => {
          console.warn('Shotgun Roulette request failed', error?.message);
          if (gameFrame.contentWindow === frame && activeSlug === 'shotgun-roulette') frame.postMessage({ type: 'bored:roulette-result', id, ok: false, reason: 'server' }, '*');
        });
      }
      break;
    case 'bored:magma':
      // Magma Storm's bets, payouts and board, answered by src/hub/magma.js. Same rules as bored:roulette.
      if (event.source === gameFrame.contentWindow && activeSlug === 'magma-storm') {
        const frame = event.source, id = event.data.id;
        const answer = ensurePokeExtras().then(extras => !extras
          ? { ok: false, reason: 'server' }
          : event.data.op === 'bet' && !hasIdentity() ? { ok: false, reason: 'signin' } : extras.magma(event.data));
        answer.then(async reply => {
          if (reply && Array.isArray(reply.rows)) {
            await loadMedals();
            reply = { ...reply, rows: reply.rows.map(row => ({ ...row, tier: medalFor(row.handle) })) };
          }
          if (gameFrame.contentWindow === frame) frame.postMessage({ type: 'bored:magma-result', id, ...reply }, '*');
        }).catch(error => {
          console.warn('Magma Storm request failed', error?.message);
          if (gameFrame.contentWindow === frame && activeSlug === 'magma-storm') frame.postMessage({ type: 'bored:magma-result', id, ok: false, reason: 'server' }, '*');
        });
      }
      break;
    case 'bored:escape':
      // An unread message can open chat without moving focus out of the game.
      if (matchChatOpen()) { toggleMatchChat(); break; }
      // Fall through to the normal frame exit when chat is closed.
    case 'bored:close':
      if (fullscreenElement()) leaveFullscreen(); else closeGame();
      break;
    case 'bored:analytics':
      // Only first-party game frames may report optional, categorical events.
      // The collector discards all unrecognized fields and free-form text.
      if (event.origin === location.origin &&
          ['game_friction','save_action'].includes(event.data?.kind)) {
        analytics.track(event.data.kind, {
          game: activeSlug, surface: 'game',
          phase: event.data.phase, issue: event.data.issue,
          step: event.data.step, action: event.data.action
        });
      }
      break;
    case 'bored:telemetry-ready':
      // srcdoc's injected bridge confirms that the real game document loaded,
      // even if its snapshot API is absent or its origin is opaque.
      if (!Object.hasOwn(ADMIN_PREVIEWS, activeSlug)) analytics.ready(false, true);
      break;
    case 'bored:telemetry-input':
      // An opaque-origin game cannot be inspected through contentDocument.
      // Accept input only from the active, explicitly sandboxed game frame.
      if (SANDBOXED_GAMES.includes(activeSlug)) analytics.frameInput();
      break;
    case 'bored:runtime-error': analytics.event('error', runtimeErrorMetadata(event.data)); break;
    case 'bored:restart': restartGame(); break;
    case 'bored:fullscreen': toggleFullscreen(); break;
    case 'bored:menuclose': closeMenu(); break;
  }
});

addEventListener('keydown', event => {
  // A modal owns the keyboard while it is open, including Escape.
  if (event.target instanceof Element && event.target.closest('dialog[open]')) return;
  const typing = event.target instanceof Element &&
    (event.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(event.target.tagName));
  if (event.key === 'Escape') {
    if (!menuPanel.hidden) { event.preventDefault(); closeMenu({ returnFocus: true }); }
    else if (matchChatOpen()) { event.preventDefault(); toggleMatchChat(); }
    else if (fullscreenElement()) { event.preventDefault(); leaveFullscreen(); }
    // Leaving a game and leaving a page both end at the hub's home. A duel asks
    // to send the run first, and that prompt must stay on its own view.
    else if (activeSlug && OWNS_ESCAPE.has(activeSlug) && getawayLoader.hidden) gameFrame.focus();   // the game's own Esc: back into it, never out
    else if (activeSlug && Date.now() - leftFullscreenAt > 500) {
      const backToPoke = returnToPoke;
      closeGame();
      if (!activeSlug && !backToPoke) navigation.goHome();
    }
    else if (!activeSlug) navigation.goHome();
  } else if (activeSlug && !typing && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
    if (event.key === 'R' || event.key === 'r') { event.preventDefault(); restartGame(); }
    else if (event.key === 'F' || event.key === 'f') { event.preventDefault(); toggleFullscreen(); }
  } else if (event.key === '/' && !activeSlug && !typing) { event.preventDefault(); searchInput.focus(); }
});

// A run ends in a burst of frames, so the weekly check and the best-score check
// run on one steady tick instead of per frame.
setInterval(() => {
  pollWeekly();
  captureBest();
}, 250);
addEventListener('focus', renderWeekly);
setInterval(() => { if (!document.hidden) renderWeekly(); }, 60000);

// Boot paints the hub once, synchronously, from whatever is already stored.
// These calls used to share one stack: a single bad stored value threw here and
// left the page on its static shell - no games, no leaderboard - until a reload.
// Isolate each step so the rest of the page still paints without it.
function bootStep(label, run) {
  try { run(); } catch (error) { console.error('Bored: ' + label + ' did not render.', error); }
}
bootStep('player storage', () => {
  const id = activePlayerId();
  const previous = activePlayerScope();
  activatePlayerStorage(id ? 'user:' + id : 'guest');
  // A signup confirmed by email can return as a stored session rather than in
  // the confirmation link, so the account adopts its pending guest profile
  // here, before the library and the cloud state are read.
  if (id) adoptBootSignup(id, previous);
});
bootStep('library state', loadLibrary);
let huntUI = null;
bootStep('hunt', () => { huntUI = initHunt({
  needAuth: () => openAuthDialog('signin'),
  toast: message => showGameToast(message),
  onClaim: detail => {
    renderLibrary();
    if (detail?.completed) void refreshMedals(true);
  }
}); });
bootStep('weekly challenge', renderWeekly);
bootStep('recent shelf', renderRecent);
bootStep('game library', renderLibrary);
bootStep('buddy', renderBuddy);
// The first screen is the library, the weekly challenge and the account strip.
// The cosmetic reads (popularity order, creator names, name medals) used to
// start beside the ninety-odd modules still downloading, on a pipe they shared.
// They now wait for the hub to paint, which is the moment the player can see it.
function afterHubPaint(run, timeout = 1200) {
  const fire = () => { try { run(); } catch (error) { console.error('Bored: a deferred boot step failed.', error); } };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fire, { timeout });
  else setTimeout(fire, 60);
}
afterHubPaint(() => void loadPopularity());
afterHubPaint(() => {
  if (!backendReady()) return;
  const cache = 'bored.cache.game-creators.v1';
  const apply = rows => { if (applyGameCreators(rows)) { renderLibrary(); renderRecent(); } };
  const saved = readStored(cache, null);
  if (saved && Array.isArray(saved.rows) && Date.now() >= saved.at && Date.now() - saved.at < 5 * 60_000) {
    apply(saved.rows);
    return;
  }
  void request('/rest/v1/rpc/game_creators_v1', { method: 'POST', body: {}, token: ANON_TOKEN })
    .then(rows => {
      if (Array.isArray(rows)) writeStored(cache, { at: Date.now(), rows });
      apply(rows);
    })
    .catch(() => {});
});
// The shell's watchdog reads this. It also clears the watchdog's one retry so a
// later reload can recover from a fresh load failure.
window.__boredArenaToken = () => activeSlug === 'paper-io' && hasIdentity() ? getSession()?.access_token || null : null;
window.__boredHubReady = true;
setTimeout(() => { $('#hub-loading').hidden = true; }, Math.max(0, MIN_LOADING_MS - (performance.now() - (window.__boredBootStarted ?? 0))));
try { sessionStorage.removeItem('bored.boot-retry'); } catch {}
const togetherUI = createTogetherUI({ openAuthDialog, playMatch(match, owner, callbacks) {
  const player = createTogetherPlayer({ match, owner, frame: gameFrame, ...callbacks, close: closeGame, notify: showHint,
    onUpdate: updateMatchChat });
  if (match.status === 'active' && match.revealed_at != null) player.matchChat = {
    id: match.id, owner, game: match.game, kind: 'turn', yourTurn: match.turn_user === owner
  };
  openGame(match.game, null, document.querySelector('#together-nav'), player);
  setTogetherMatch(match);
}, playLive(game, owner, callbacks) {
  // Leaving a live game from its Menu lands on the game's title screen, not out in Bored.
  const player = createLivePlayer({ game, owner, frame: gameFrame, ...callbacks, close: closeGame, back: () => openGame(game.game, null, document.querySelector('#together-nav')), notify: showHint });
  if (['lobby','active'].includes(game.status)) player.matchChat = { id: game.id, owner, game: game.game, kind: 'live' };
  openGame(game.game, null, document.querySelector('#together-nav'), player);
} });
// A game runs same-origin inside its frame, so the name this player goes by
// across Bored is published for it instead of every game asking again. It is
// cleared with the session, because a handle belongs to one account.
function publishPlayerName() {
  window.__boredPlayer = { name: getHandle() || '' };
}
window.addEventListener('bored:identity', publishPlayerName);
publishPlayerName();

window.addEventListener('bored:identity', () => {
  if (activeTogether && !activeTogether.isOwner()) closeGame({ force: true });
  if (activeLobby) activeLobby.accountChanged();
  if (activeSaves) activeSaves.accountChanged();
});
initAnnouncements();
initAccount();
initInvites();
createWrappedPromo().initWrappedPromo();

// Medals ride on the public recruiter list, read once and repainted wherever a
// name is printed. A new account also looks again at its own invite state.
let medalStamp = '';
let medalUser = '';
async function refreshMedals(force = false) {
  const stamp = await loadMedals(force);
  // Same-origin games (Civ Lite) print names themselves, so they get the map.
  window.__boredMedals = medalLookup();
  window.__boredMedalStyles = medalStyleLookup();
  window.__boredCollectibles = collectibleLookup();
  if (activeSlug && !EXTERNS[activeSlug]) gameFrame.contentWindow?.postMessage({type:'bored:medals', tiers:window.__boredMedals, styles:window.__boredMedalStyles, collectibles:window.__boredCollectibles}, '*');
  if (stamp === medalStamp) return;
  medalStamp = stamp;
  renderAccount();
  renderLeaderboard();
  renderLibrary();
  togetherUI.refresh?.();
}
window.addEventListener('bored:identity', () => {
  const uid = getSession()?.user?.id || '';
  if (uid === medalUser) return;
  medalUser = uid;
  void syncInvite().catch(() => {});
  // Settings loads the invite panel when it opens; only refresh it here if it
  // is already on screen and the account changed.
  if (document.body.dataset.boredView === 'settings') void renderInvites();
  // A sign-in is exactly when a credit may have landed since the last read, so
  // this is the only place the one-minute medal cache is skipped. The boot's own
  // guest identity is not a change, and repeating it bought a second read.
  void refreshMedals(true);
});
// The medal list is decorative and two requests wide; it reads after the paint too.
afterHubPaint(() => void refreshMedals(), 1600);
// The Poké extras are not on the first screen: load them once it is drawn, so the
// buddy and the Poké Center are ready before a player can reach them.
afterHubPaint(() => void ensurePokeExtras());
initBadgeCollection(()=>refreshMedals(true),{claim:async()=>{if(claimStoredBadgeFeats())requestCloudPush();await flushCloudPush(true);}});
initFeedback();
initVoice();

// The Center's Locker and its token claim write the wallet: the account syncs and the header redraws, as after
// any Poké Gacha action.
// The Poké Center's page is part of the extras chunk, so opening it waits for the
// chunk; every other navigation keeps the hub as it is.
const withPokeCenter = run => { void ensurePokeExtras().then(() => { if (pokeExtras) run(pokeExtras.center); }); };
function startPokeAnalytics() {
  if (activeSlug) return;
  analytics.start('poke-center', { source: document.activeElement?.closest?.('#grid, #favorites') ? 'library' : 'other', hub: true, weekly: false, external: false, embedded: isEmbedded(), device: matchMedia('(pointer: coarse)').matches ? 'touch' : 'desktop' });
}
// Signing in or out, or coming back to the tab, can change what the Poké Center shows.
const repaintPoke = () => { if (!activeSlug && document.body.dataset.boredView === 'poke') pokeExtras?.center.render(); };
window.addEventListener('bored:identity', repaintPoke);
addEventListener('focus', repaintPoke);
const navigation = createHubNavigation({
  togetherUI,
  onFeedback: () => void renderFeedbackPage(),
  onPoke: () => { withPokeCenter(center => { if (document.body.dataset.boredView !== 'poke') return; center.fromHash(); center.render({ fresh: true }); }); startPokeAnalytics(); },
  onLeavePoke: () => { if (!activeSlug) analytics.end('close'); pokeExtras?.center.leave(); },
  // The page itself, so it takes the whole board rather than the top of it.
  onLeaderboard: () => loadLeaderboard(true, true),
  onHunt: () => { try { huntUI?.open(); } catch {} },
  // Opening Settings is the nudge's destination: land on the invite code once.
  onSettings: () => { void renderInvites(); leadToInviteCode(); }
});

// The same footer link routes to the dashboard this account may actually use.
// RLS protects the data; the link never relies on an email or editable handle.
let analyticsLinkEpoch = 0;
async function renderAnalyticsLink() {
  const link = $('#admin-analytics-link');
  const previewLink = $('#admin-preview-link');
  const testerLink = $('#tester-link');
  if (!link || !previewLink) return;
  const epoch = ++analyticsLinkEpoch;
  link.hidden = true;
  previewLink.hidden = true;
  if (testerLink) testerLink.hidden = true;
  // A changed or revoked account must immediately lose access to its old preview.
  adminPreviewAccess = false;
  if (activeSlug && Object.hasOwn(ADMIN_PREVIEWS, activeSlug)) closeGame({ force: true });
  if (!hasIdentity()) return;
  try {
    const session = await freshSession();
    const id = session?.user?.id;
    if (!id || !session.access_token) return;
    const [access, membership] = await Promise.all([
      getAnalyticsAccess(),
      request('/rest/v1/qa_preview_access?select=user_id&user_id=eq.' + encodeURIComponent(id), {token:session.access_token}).catch(() => [])
    ]);
    if (epoch !== analyticsLinkEpoch || getSession()?.user?.id !== id) return;
    const tester = Array.isArray(membership) && membership.some(row => row.user_id === id);
    if (tester) {
      adminPreviewAccess = true;
      if (testerLink) testerLink.hidden = false;
      if (Object.hasOwn(ADMIN_PREVIEWS, location.hash.slice(1))) syncGameFromHash();
    }
    if (epoch !== analyticsLinkEpoch || getSession()?.user?.id !== access.userId) return;
    if (access.kind !== 'admin' && access.kind !== 'game-reader') return;
    link.href = access.kind === 'admin' ? './analytics.html' : './civ-lite-analytics.html';
    link.textContent = access.kind === 'admin' ? 'Admin analytics · ' : 'Game analytics · ';
    link.hidden = false;
    if (access.kind === 'admin') {
      adminPreviewAccess = true;
      // The footer link only appears while there is a game in preview.
      const preview = Object.keys(ADMIN_PREVIEWS)[0];
      previewLink.hidden = !preview;
      if (preview) {
        previewLink.href = '#' + preview;
        previewLink.textContent = ADMIN_PREVIEWS[preview] + ' (admin preview) · ';
      }
      // Allow an admin's direct preview link once the async role check finishes.
      if (Object.hasOwn(ADMIN_PREVIEWS, location.hash.slice(1))) syncGameFromHash();
    }
  } catch {
    // Permission or network failure fails closed: no preview link and no launch.
  }
}
$('#admin-preview-link').addEventListener('click', event => {
  event.preventDefault();
  const preview = Object.keys(ADMIN_PREVIEWS)[0];
  if (preview && window.__boredAdminPreviewAllowed(preview)) openGame(preview, null, event.currentTarget);
});
window.addEventListener('bored:identity', () => void renderAnalyticsLink());
void renderAnalyticsLink();

function clearFavoriteGames() {
  analytics.track('save_action', { surface: 'settings', action: 'clear' });
  const now = Date.now();
  for (const slug of favorites) favoriteEvents[slug] = { saved: false, at: now };
  favorites.clear();
  writeStored('bored.favoriteEvents', favoriteEvents);
  saveLibrary();
  renderRecent();
  renderLibrary();
}

// The hash is the game slug: /bored/#qbert. This also handles browser Back,
// Forward, and links pasted into an already-open arcade tab.
function syncGameFromHash() {
  const slug = location.hash.slice(1);
  const valid = slug === 'game-zero' ? huntUnlocked() : ORDER.some(([id]) => id === slug) || window.__boredAdminPreviewAllowed(slug);
  if (valid) {
    if (activeSlug !== slug) openGame(slug);
  } else if (activeSlug && !activeTogether) {
    closeGame();
  }
  navigation.syncFromHash();
  // Back and Forward between the Poké Center's tabs (#poke/<tab>) stay on the page and switch the tab.
  if (!activeSlug && document.body.dataset.boredView === 'poke') {
    const syncPoke = center => {
      if (!center || activeSlug || document.body.dataset.boredView !== 'poke') return;
      const before = center.tab;
      center.fromHash();
      if (center.tab !== before) center.render();
    };
    if (pokeExtras) syncPoke(pokeExtras.center);
    else withPokeCenter(syncPoke);
  }
}
addEventListener('hashchange', syncGameFromHash);
addEventListener('popstate', syncGameFromHash);
syncGameFromHash();

const analyticsToggle = $('#analytics-enabled');
const updateAnalyticsToggle = () => {
  analyticsToggle.checked = analytics.enabled();
  analyticsToggle.disabled = !analytics.runtimeEligible();
};
updateAnalyticsToggle();
analyticsToggle.onchange = () => {
  analytics.setEnabled(analyticsToggle.checked);
  updateAnalyticsToggle();
};
window.addEventListener('bored:analytics-disabled', updateAnalyticsToggle);
initPreferences({
  clearFavorites: clearFavoriteGames,
  resetAnalytics: () => { analytics.setEnabled(true); updateAnalyticsToggle(); }
});

// The original single-file hub exposed these globals; keep them for the test
// suite and for anyone poking at the console.
Object.assign(window, {
  openGame, closeGame, renderWeekly, weeklyEvent,
  ORDER, EXTERNS, NEW_GAMES, META, DISCOVERY, COLLECTIONS, PREVIEWS, LB_GAMES, HIGH_SCORE_GAMES,
  captureHighScore: captureBest, accountStandings, boardGames, isLocalOnly, scoreRules
});
Object.defineProperty(window, 'FRESH_GAMES', { get: () => freshGames() });
Object.defineProperty(window, 'currentWeekly', { get: () => activeChallenge });
Object.defineProperty(window, 'current', { get: () => activeSlug });
