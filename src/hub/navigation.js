// URL-addressable views around the existing Bored game launcher. The library remains
// directly below Jump Back In: "All Games" scrolls there instead of loading another page.
const $ = id => document.getElementById(id);
const PAGES = new Set(['home', 'library', 'gift-hunt', 'leaderboard', 'together', 'settings', 'poke', 'feedback']);

export function createHubNavigation({ togetherUI, onLeaderboard, onHunt = () => {}, onSettings = () => {}, onPoke = () => {}, onLeavePoke = () => {}, onFeedback = () => {} }) {
  let view = 'home';

  function setView(next, { scroll = false } = {}) {
    if (!PAGES.has(next)) next = 'home';
    const isHome = next === 'home' || next === 'library';
    const isTogether = next === 'together';
    document.body.dataset.boredView = next;
    if (isTogether) {
      if ($('together').hidden) togetherUI.open();
    } else {
      togetherUI.close();
    }
    for (const id of ['weekly', 'game-finder', 'library']) $(id).hidden = !isHome;
    // More than six pins: Favorites fills the row and Jump Back In steps aside.
    const favoritesTakeOver = $('favorite-list').children.length > 6;
    $('recent').hidden = !isHome || favoritesTakeOver || $('recent').dataset.shelf === 'empty';
    $('favorites').hidden = !isHome || !$('favorite-list').children.length;
    $('leaderboard').hidden = next !== 'leaderboard';
    if ($('gift-hunt')) $('gift-hunt').hidden = next !== 'gift-hunt';
    $('settings').hidden = next !== 'settings';
    $('poke').hidden = next !== 'poke';
    $('feedback').hidden = next !== 'feedback';
    if (!isTogether) $('together').hidden = true;

    for (const id of ['home', 'library', 'gift-hunt', 'leaderboard', 'together', 'settings', 'feedback']) {
      const nav = $(id === 'feedback' ? 'feedback-open' : id + '-nav');
      if (!nav) continue;
      if (id === next) nav.setAttribute('aria-current', 'page');
      else nav.removeAttribute('aria-current');
    }
    const mobileMore = $('mobile-more-nav');
    if (mobileMore && next !== 'leaderboard' && next !== 'settings') mobileMore.open = false;

  // The multiplayer badge remains controlled by the multiplayer module.
    if (next === 'leaderboard' && view !== 'leaderboard') onLeaderboard();
    if (next === 'gift-hunt' && view !== 'gift-hunt') onHunt();
    if (next === 'settings' && view !== 'settings') onSettings();
    if (next === 'poke' && view !== 'poke') onPoke();
    if (next === 'feedback' && view !== 'feedback') onFeedback();
    if (next !== 'poke' && view === 'poke') onLeavePoke();
    view = next;
    if (!scroll || isTogether) return;
    if (next === 'library') $('library').scrollIntoView({ block: 'start' });
    else window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function navigate(next) {
    history.pushState(null, '', '#' + next);
    setView(next, { scroll: true });
  }

  // The Poké Center has no tab of its own; its entry point is a card in the library and favorites.
  document.addEventListener('click', event => {
    const link = event.target.closest?.('a[href="#poke"]');
    if (!link) return;
    event.preventDefault();
    navigate('poke');
  });
  for (const id of ['home', 'library', 'gift-hunt', 'leaderboard', 'settings', 'feedback']) {
    const nav = $(id === 'feedback' ? 'feedback-open' : id + '-nav');
    if (!nav) continue;
    nav.addEventListener('click', event => {
      event.preventDefault();
      navigate(id);
    });
  }
  $('gift-hunt-more')?.addEventListener('click', event => {
    event.preventDefault();
    navigate('gift-hunt');
  });
  // The mobile overflow menu uses regular links so deep links work without JS.
  // Close it after choosing a page and when tapping outside it.
  const mobileMore = $('mobile-more-nav');
  mobileMore?.addEventListener('click', event => {
    if (event.target.closest('.mobile-more-menu a')) mobileMore.open = false;
  });
  document.addEventListener('pointerdown', event => {
    if (mobileMore?.open && !mobileMore.contains(event.target)) mobileMore.open = false;
  });
  // Every Together entry point (including the turn notification) reports the actual open.
  window.addEventListener('bored:navigate', event => {
    const page = event.detail?.page;
    if (PAGES.has(page)) navigate(page);
  });
  window.addEventListener('bored:together-visible', () => {
    if (document.body.dataset.boredView !== 'together') setView('together');
  });
  $('together-back').addEventListener('click', () => setView('library', { scroll: true }));
  window.addEventListener('popstate', () => syncFromHash());

  function syncFromHash() {
    // The Poké Center's tabs are #poke/<tab>; the page is still poke.
    const hash = location.hash.slice(1).replace(/^poke\/[a-z]+$/, 'poke');
    if (PAGES.has(hash)) setView(hash, { scroll: hash === 'library' });
    else if (hash === 'weekly') {
      setView('home');
      $('weekly').scrollIntoView({ block: 'start' });
    } else if (!hash) {
      // A just-closed game should return to the page the player came from.
      setView(view);
    } else {
      // Other hashes belong to game deep links handled by main.js.
      // For a cold direct link, make sure there is a usable hub beneath the game.
      if (!PAGES.has(view)) setView('home');
    }
  }
  // Escape's destination: the hub's own page, without stacking another history
  // entry for every press.
  function goHome() {
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    setView('home', { scroll: true });
  }

  return { setView, syncFromHash, navigate, goHome };
}
