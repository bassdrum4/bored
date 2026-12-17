import { backendReady, request, ANON_TOKEN, hasIdentity, freshSession, getSession } from './backend.js';
import { readStored, writeStored } from './store.js';

const RATINGS_CACHE_KEY = 'bored.cache.game-ratings.v1';
const RATINGS_TTL = 5 * 60_000;

export function createGameRatings() {
  const summaries = new Map();
  let attempted = false, loading = null, activeDialog = null;
  function applyRows(rows) {
    summaries.clear();
    for (const row of Array.isArray(rows) ? rows : []) {
      const average = Number(row.average_rating), count = Number(row.rating_count);
      if (average >= 1 && average <= 5 && count > 0) summaries.set(row.game_slug, { average, count });
    }
  }
  function refreshLabels() {
    for (const node of document.querySelectorAll('.game-rating[data-game]')) {
      const summary = summaries.get(node.dataset.game);
      const label = node.querySelector('.game-rating-average');
      label.textContent = summary ? '\u2605 ' + summary.average.toFixed(1) + ' (' + summary.count + ')' : '\u2606 Unrated';
      label.setAttribute('aria-label', summary ? summary.average.toFixed(1) + ' out of 5, ' + summary.count + ' ratings' : 'Not yet rated');
      node.querySelector('.game-rating-button').hidden = !hasIdentity();
    }
  }
  async function load(force = false) {
    if (!backendReady()) return;
    if (loading) {
      if (!force) return loading;
      await loading;
    }
    if (attempted && !force) return;
    if (!force) {
      const cached = readStored(RATINGS_CACHE_KEY, null);
      if (cached && Array.isArray(cached.rows) && Date.now() >= cached.at && Date.now() - cached.at < RATINGS_TTL) {
        applyRows(cached.rows);
        attempted = true;
        refreshLabels();
        return;
      }
    }
    attempted = true;
    const job = (async () => {
      try {
        const rows = await request('/rest/v1/rpc/bored_game_rating_summaries', { method: 'POST', body: {}, token: ANON_TOKEN });
        if (!Array.isArray(rows)) return;
        applyRows(rows);
        writeStored(RATINGS_CACHE_KEY, { at: Date.now(), rows });
        refreshLabels();
      } catch { /* Keep the last successful ratings; retry after a vote. */ }
    })();
    loading = job;
    try { await job; } finally { if (loading === job) loading = null; }
  }
  function control(slug, name) {
    const wrap = document.createElement('div');
    wrap.className = 'game-rating';
    wrap.dataset.game = slug;
    const summary = summaries.get(slug);
    const label = document.createElement('span');
    label.className = 'game-rating-average';
    label.textContent = summary ? '\u2605 ' + summary.average.toFixed(1) + ' (' + summary.count + ')' : '\u2606 Unrated';
    const rate = document.createElement('button');
    rate.type = 'button'; rate.className = 'game-rating-button'; rate.textContent = 'Rate';
    rate.setAttribute('aria-label', 'Rate ' + name);
    rate.hidden = !hasIdentity();
    rate.onclick = event => { event.stopPropagation(); void open(slug, name, rate); };
    wrap.append(label, rate);
    return wrap;
  }
  async function open(slug, name, trigger) {
    if (!hasIdentity() || activeDialog) return;
    const owner = getSession()?.user?.id;
    const dialog = document.createElement('dialog');
    activeDialog = dialog;
    dialog.className = 'game-rating-dialog';
    dialog.setAttribute('aria-label', 'Rate ' + name);
    const heading = document.createElement('h3'); heading.textContent = 'Rate ' + name;
    const status = document.createElement('p'); status.className = 'game-rating-status';
    status.setAttribute('role', 'status'); status.textContent = 'Choose 1 to 5 stars.';
    const stars = document.createElement('div'); stars.className = 'game-rating-stars';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'game-rating-close'; close.textContent = 'Cancel';
    let selected = 0, saving = false, ready = false;
    const buttons = Array.from({ length: 5 }, (_, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.disabled = true;
      b.textContent = '\u2606'; b.setAttribute('aria-label', (i + 1) + (i === 0 ? ' star' : ' stars'));
      b.onclick = () => void save(i + 1);
      stars.append(b); return b;
    });
    function paint(n) {
      buttons.forEach((b, i) => { b.textContent = i < n ? '\u2605' : '\u2606'; b.setAttribute('aria-pressed', String(i + 1 === selected)); });
    }
    function finish() { dialog.remove(); if (activeDialog === dialog) activeDialog = null; if (trigger.isConnected) trigger.focus({ preventScroll: true }); }
    close.onclick = () => { if (!saving) finish(); };
    dialog.addEventListener('cancel', event => { event.preventDefault(); if (!saving) finish(); });
    dialog.addEventListener('click', event => { if (event.target === dialog && !saving) finish(); });
    for (const type of ['keydown', 'keyup', 'keypress', 'pointerdown', 'pointerup', 'click']) dialog.addEventListener(type, event => event.stopPropagation());
    stars.addEventListener('pointerleave', () => paint(selected));
    buttons.forEach((b, i) => b.addEventListener('pointerenter', () => { if (ready && !saving) paint(i + 1); }));
    dialog.append(heading, stars, status, close); document.body.append(dialog);
    try { dialog.showModal(); } catch { finish(); return; }
    async function save(value) {
      if (saving || !ready || !hasIdentity() || getSession()?.user?.id !== owner) return;
      saving = true; buttons.forEach(b => b.disabled = true); close.disabled = true; status.textContent = 'Saving...';
      try {
        const session = await freshSession();
        if (!session || session.user.id !== owner || !hasIdentity()) throw Error('Sign in again.');
        await request('/rest/v1/bored_game_ratings?on_conflict=user_id,game_slug', {
          method: 'POST', token: session.access_token, prefer: 'resolution=merge-duplicates,return=minimal',
          body: { user_id: owner, game_slug: slug, stars: value }
        });
        selected = value; paint(value);
        await load(true);
        finish();
      } catch {
        status.textContent = 'Could not save. Try again.';
        saving = false; buttons.forEach(b => b.disabled = false); close.disabled = false; paint(selected);
      }
    }
    try {
      const session = await freshSession();
      if (!session || session.user.id !== owner || !hasIdentity()) { finish(); return; }
      const rows = await request('/rest/v1/bored_game_ratings?select=stars&game_slug=eq.' + encodeURIComponent(slug) + '&user_id=eq.' + encodeURIComponent(owner), { token: session.access_token });
      if (!dialog.isConnected) return;
      selected = Number(rows?.[0]?.stars) || 0;
    } catch { /* The upsert still allows changing an existing vote. */ }
    if (!dialog.isConnected || getSession()?.user?.id !== owner) { finish(); return; }
    ready = true; paint(selected); buttons.forEach(b => b.disabled = false);
    (buttons[selected - 1] || buttons[0]).focus();
  }
  window.addEventListener('bored:identity', refreshLabels);
  return { control, load, refreshLabels };
}
