import { request, getSession, freshSession, refreshSession, ANON_TOKEN } from './backend.js';
import { readStored, writeStored, readRaw, writeRaw, removeStored } from './store.js';
import { getAnalyticsAccess, isSuppressedGame, filterGameReaderTelemetry } from './analytics-access.js';

// Installed before the game scripts, so even startup exceptions have useful
// location/type information. Never post messages, stack traces, URLs or game data.
export const ANALYTICS_BRIDGE = `<script>
(function () {
  function report(kind, error, line, column) {
    parent.postMessage({ type: 'bored:runtime-error', kind: kind,
      error_name: error && typeof error.name === 'string' ? error.name : 'Unknown',
      line: Number.isInteger(line) ? line : 0,
      column: Number.isInteger(column) ? column : 0 }, '*');
  }
  addEventListener('error', function (event) {
    report('exception', event.error, event.lineno, event.colno);
  });
  addEventListener('unhandledrejection', function (event) {
    report('rejection', event.reason, 0, 0);
  });
})();
</script>`;

// Explicitly allowlist all exception metadata before placing it in telemetry.
// This keeps the debugging signal but cannot leak user-entered text or URLs.
export function runtimeErrorMetadata(data) {
  const names = ['Error', 'TypeError', 'ReferenceError', 'SyntaxError', 'RangeError', 'URIError', 'EvalError'];
  const coordinate = value => Number.isInteger(value) && value > 0 && value <= 100000 ? value : 0;
  return {
    code: 'runtime',
    error_kind: data?.kind === 'rejection' ? 'rejection' : 'exception',
    error_name: names.includes(data?.error_name) ? data.error_name : 'Unknown',
    line: coordinate(data?.line), column: coordinate(data?.column)
  };
}

// A minimal frame-local signal works even in an opaque-origin sandbox. It never
// reads storage, game state, credentials, text, or input values.
export const ANALYTICS_FRAME_BRIDGE = `<script>
(function () {
  function send(type) { parent.postMessage({ type: type }, '*'); }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { send('bored:telemetry-ready'); }, { once: true });
  } else send('bored:telemetry-ready');
  ['pointerdown', 'keydown', 'touchstart'].forEach(function (name) {
    document.addEventListener(name, function (event) {
      if (event.isTrusted) send('bored:telemetry-input');
    }, { passive: true, capture: true });
  });
})();
</script>`;

export const ANALYTICS_PREFERENCE = 'bored.analytics.enabled';
export const VISITOR_KEY = 'bored.analytics.visitor';
const QA_SESSION_KEY = 'bored.analytics.qa-session';
// A tester can mark the whole browser persistently, including later clean-URL
// visits and signed-out play. ?bored_qa=off explicitly restores collection.
const QA_BROWSER_KEY = 'bored.analytics.qa-browser';
const STAFF_BROWSER_KEY = 'bored.analytics.staff-browser';

// The shipped GitHub Pages site is the only source of genuine Bored telemetry.
// Local servers, CI, preview deployments and copies of the source never write
// to the production analytics tables. This is a client guard; the database also
// rejects authenticated analytics administrators.
export function isProductionTelemetryUrl(href, qa = false) {
  try {
    const url = new URL(href);
    return !qa && url.protocol === 'https:' && url.hostname === 'bassdrum4.github.io' &&
      /^\/bored(?:\/|$)/.test(url.pathname) && !url.searchParams.has('bored_qa');
  } catch { return false; }
}

export function qaSession() {
  let mode = null;
  try { mode = new URL(location.href).searchParams.get('bored_qa'); } catch {}
  if (mode === 'off') {
    try { sessionStorage.removeItem(QA_SESSION_KEY); } catch {}
    removeStored(QA_BROWSER_KEY);
    return true; // The settings URL itself isn't a gameplay visit.
  }
  if (mode !== null) {
    try { sessionStorage.setItem(QA_SESSION_KEY, '1'); } catch {}
    writeRaw(QA_BROWSER_KEY, '1');
    return true;
  }
  try {
    return sessionStorage.getItem(QA_SESSION_KEY) === '1' ||
      readRaw(QA_BROWSER_KEY) === '1';
  } catch { return false; }
}
// This identifies one browser, not a real person. Never create it on opt-out.
export function getVisitorId() {
  if (readStored(ANALYTICS_PREFERENCE, true) === false) return null;
  const value = readStored(VISITOR_KEY, null);
  if (typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)) return value;
  const id = crypto.randomUUID();
  return writeStored(VISITOR_KEY, id) ? id : null;
}
export function cleanSnapshot(value) {
  const result = {};
  if (!value || typeof value !== 'object') return result;
  for (const [key, item] of Object.entries(value).slice(0, 40)) {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,29}$/.test(key)) continue;
    if (typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))) result[key] = item;
  }
  return result;
}

// Identity is bound at delivery time. This prevents an account switch or stale
// queued row from repeatedly failing the insert policy for the current token.
export function prepareAnalyticsRows(batch, userId) {
  return batch.map(({ _table, ...row }) => ({ ...row, user_id: userId || null }));
}

// Integrates time over short samples. Input *values* are never observed or stored.
export function timeSlice(previous, now, lastInput, { visible, focused, ready, paused }) {
  const elapsed = Math.max(0, Math.min(2000, now - previous)); // sleep/throttling is not play
  const visibleMs = visible && ready ? elapsed : 0;
  const activeMs = focused && !paused ? Math.min(visibleMs, Math.max(0, lastInput + 60000 - previous)) : 0;
  return { activeMs, visibleMs };
}

export function createAnalytics({ frame, snapshot, score, paused = () => false, isLower = () => false, now = () => performance.now() }) {
  let enabled = readStored(ANALYTICS_PREFERENCE, true) !== false;
  const production = isProductionTelemetryUrl(location.href, qaSession());
  let staffBrowser = readStored(STAFF_BROWSER_KEY, false) === true;
  const canRecord = () => enabled && production && !staffBrowser;
  let run = null, last = now(), lastInput = -Infinity, pending = [], busy = false;
  // A failed request may have reached the database. Never mutate a submitted UUID.
  const attemptedRows = new WeakSet();
  let visitor = canRecord() ? getVisitorId() : null;
  let detach = () => {}, flushTimer = null, flushAt = 0;
  let checkedAccount = null, adminCheck = null, scopedReader = null;
  // One row is an expensive thing to write. The insert dirties its heap page
  // and a page in each index behind it, and after each database flush each of
  // those pages is written out again in full as an 8 KB page image in the
  // write-ahead log. A single-row request therefore costs tens of kilobytes of
  // disk writes for a few hundred bytes of data, while a request carrying
  // twenty events costs nearly the same pages. So events that arrive close
  // together wait for each other instead of each buying its own request.
  // Nothing is dropped: the queue is only ever delayed, a page that is closing
  // still flushes at once, and the keepalive flush covers the exit.
  const FLUSH_WINDOW = 20000, FLUSH_SOON = 1500;
  // A hidden tab has no next scroll to wait for: its batch will not grow, so
  // what is queued leaves on the short window instead of the full one.
  const flushWindow = () => (document.hidden ? FLUSH_SOON : FLUSH_WINDOW);
  const scheduleFlush = (delay = flushWindow()) => {
    const at = Date.now() + delay;
    // A shorter request (a finished run, an error) may pull an earlier
    // deadline forward, never the other way round.
    if (flushTimer && flushAt <= at) return;
    clearTimeout(flushTimer);
    flushAt = at;
    flushTimer = setTimeout(() => { flushTimer = null; flushAt = 0; void flush(); }, delay);
  };
  const flushSoon = () => scheduleFlush(FLUSH_SOON);
  const owner = () => getSession()?.user?.id || null;
  const suppressGame = game => scopedReader !== null && scopedReader.id === owner() &&
    isSuppressedGame('game-reader', game, scopedReader.games);
  // Fail closed for signed-in accounts until their current identity is checked.
  // The hub may queue events meanwhile, but no bytes reach Supabase beforehand.
  // The database separately enforces the admin denial even if client code is
  // outdated or a developer sends a request directly.
  async function accountMayRecord() {
    const id = owner();
    if (!id) return true;
    if (checkedAccount === id) return true;
    if (adminCheck?.id === id) return adminCheck.promise;
    const job = (async () => {
      const access = await getAnalyticsAccess();
      if (owner() !== id || access.userId !== id) return false;
      if (access.kind === 'admin') {
        // Site-wide admins remain excluded from ALL analytics, even after logout.
        staffBrowser = true;
        writeStored(STAFF_BROWSER_KEY, true);
        pending = [];
        run = null;
        detach(); detach = () => {};
        window.dispatchEvent(new Event('bored:analytics-disabled'));
        return false;
      }
      // Scoped readers are still ordinary players in every game they cannot
      // read. Purge already queued events for their own games before the first
      // network write.
      scopedReader = access.kind === 'game-reader' ? { id, games: new Set(access.games) } : null;
      pending = filterGameReaderTelemetry(pending, access.kind, access.games);
      if (suppressGame(run?.game)) {
        run = null;
        detach(); detach = () => {};
      }
      checkedAccount = id;
      return true;
    })().catch(() => false).finally(() => {
      if (adminCheck?.id === id) adminCheck = null;
    });
    adminCheck = { id, promise: job };
    return job;
  }
  const input = () => { lastInput = now(); };
  // Only an input inside the game's iframe proves engagement. Hub buttons,
  // menu keys and feedback dialogs must never count as playing the game.
  const gameInput = () => {
    input();
    if (run?.ready && !run.context.external && !run.interacted) {
      run.interacted = true;

    }
  };
  const uuid = () => crypto.randomUUID();

  function sample() {
    const time = now();
    if (run) {
      const slice = timeSlice(last, time, lastInput, {
        visible: !document.hidden, focused: document.hasFocus() && !run.context.external, ready: run.ready, paused: paused()
      });
      // A cross-origin game cannot be watched for input, and focus sits inside its
      // frame rather than this document, so a visible tab with the game on screen
      // is the only engagement signal it can offer -- which is how a music player
      // is used. Local games keep the stricter input-driven clock above; this only
      // fills the zero that external games used to post.
      if (run.context.external && run.ready && !document.hidden && !paused()) {
        slice.activeMs = Math.max(slice.activeMs, Math.min(2000, Math.max(0, time - last)));
      }
      run.active += slice.activeMs;
      run.totalActive += slice.activeMs;
      run.visible += slice.visibleMs;
    }
    last = time;
  }
  function emit(kind, details = {}) {
    if (!canRecord() || !run || suppressGame(run.game)) return;
    sample();
    const current = run.ready ? snapshot(run.game) : null;
    const valid = current?.slug === run.game ? current : null;
    const value = score(run.game, valid);
    if (value > 0 && (!run.best || (isLower(run.game) ? value < run.best : value > run.best))) run.best = value;
    pending.push({ id: uuid(), visitor_id: visitor, session_id: run.id, user_id: run.user, game: run.game, kind,
      active_ms: Math.min(86400000, Math.floor(run.active)), visible_ms: Math.min(86400000, Math.floor(run.visible)),
      details: { ...run.context, loaded: run.ready, ...(run.loadMs != null ? { load_ms: run.loadMs } : {}), round_finished: run.everFinished, ...details, best_score: run.best || 0, ...(Number.isFinite(value) ? { score: value } : {}), snapshot: cleanSnapshot(valid) }
    });
    run.active = run.visible = 0;
    // Memory-only bounded retries; never leave private activity in shared-browser storage.
    // Keep all generated events until delivered; do not silently discard busy-session telemetry.
  }
  async function flush(keepalive = false) {
    if (busy || !pending.length || !canRecord()) return;
    busy = true;
    let delivered = false;
    try {
      if (!(await accountMayRecord()) || !canRecord()) return;
      const id = owner();
      // A former user's tokens are not retained and their records never become the next user's.
      pending = pending.filter(event => event.user_id === null || event.user_id === id);
      const user = pending[0]?.user_id;
      if (user === undefined) return;
      const table = pending[0]._table === 'product_events' ? 'product_events' : 'play_events';
      const batch = pending.filter(event => event.user_id === user &&
        (event._table === 'product_events' ? 'product_events' : 'play_events') === table).slice(0, 150);
      let token = ANON_TOKEN;
      if (user) {
        const fresh = await freshSession();
        if (fresh?.user?.id !== user) return;
        token = fresh.access_token;
      }
      // PostgREST accepts arrays: grouping adjacent events cuts round-trips and
      // request overhead. Rows carry their own UUID, so a retry is a no-op.
      batch.forEach(row => attemptedRows.add(row));
      const rows = prepareAnalyticsRows(batch, user);
      if (enabled && rows.length) {
        // Never send `resolution=ignore-duplicates`: it turns the insert into an
        // upsert, and an upsert needs SELECT on the table. Telemetry is
        // insert-only for every role but an analytics admin, so that header made
        // the server reject every write from every player while the empty catch
        // below hid it. Plain inserts plus "duplicate key means it already
        // arrived" keep retries idempotent without read access the client must
        // not have.
        const post = (payload, accessToken) => request('/rest/v1/' + table, {
          method: 'POST', body: payload,
          token: accessToken, keepalive, prefer: 'return=minimal'
        });
        // A duplicate key (23505) means the row already landed on an earlier
        // attempt whose response was lost, so it counts as delivered at every
        // batch size. A single row used to rethrow, stay queued, and post the
        // same id again on every flush.
        const duplicate = error => error?.code === '23505';
        const landed = new Set();
        const send = async accessToken => {
          const rest = rows.filter(row => !landed.has(row.id));
          if (!rest.length) return;
          try {
            await post(rest.length === 1 ? rest[0] : rest, accessToken);
            rest.forEach(row => landed.add(row.id));
          } catch (error) {
            if (!duplicate(error)) throw error;
            // A retried batch can hold one event that already landed and one
            // that is new. Send the rows on their own so the new ones still
            // arrive, and never post a landed row again when a later row needs
            // the refreshed token.
            for (const row of rest) {
              if (landed.has(row.id)) continue;
              try { await post(row, accessToken); landed.add(row.id); }
              catch (retry) { if (duplicate(retry)) landed.add(row.id); else throw retry; }
            }
          }
        };
        try {
          await send(token);
        } catch (error) {
          // A token can expire or be revoked before its local expires_at value.
          // Refresh once, then leave the batch queued for the next normal retry.
          if (error?.status !== 401 || !user) throw error;
          const refreshed = await refreshSession();
          if (refreshed?.user?.id !== user) throw error;
          await send(refreshed.access_token);
        }
        const sent = new Set(batch.map(row => row.id));
        pending = pending.filter(item => !sent.has(item.id));
        delivered = true;
      }
    } catch { /* Offline analytics must never interrupt a game. Retry on the next tick. */ }
    finally {
      busy = false;
      // Events queued while a request was in flight (including close/pagehide)
      // should join the next request. A keepalive flush on exit cannot wait.
      if (delivered && enabled && pending.length) {
        if (keepalive) queueMicrotask(() => void flush(true));
        else flushSoon();
      }
    }
  }
  function end(reason = 'close') {
    if (!run) return null;
    emit('end', { reason });
    // The run is over, but the page is not: let the closing event ride with
    // whatever the player does next instead of paying for its own request.
    const summary = { game: run.game, active_ms: Math.floor(run.totalActive), interacted: !!run.interacted,
      finished: !!run.everFinished, external: !!run.context.external };
    run = null;
    detach(); detach = () => {};
    flushSoon();
    return summary;
  }
  function start(game, context = {}) {
    end('switch');
    if (!canRecord() || suppressGame(game) || (game === 'f-14' && context.external)) return;
    last = now(); lastInput = -Infinity;
    run = { id: uuid(), user: owner(), game, context, active: 0, totalActive: 0, visible: 0, ready: false, interacted: false, everFinished: false, opened: now() };
    emit('start');
    if (context.hub) ready();
    scheduleFlush();
  }
  function ready(external = false, frameConfirmed = false) {
    if (!run) return;
    if (!run.context.hub && !external && !frameConfirmed && snapshot(run.game)?.slug !== run.game) return;
    if (run.ready) return;
    sample(); run.ready = true;
    run.loadMs = Math.round(now() - run.opened);
    detach();
    if (run.context.hub) {
      // The collection page lives in the host, not the game iframe.
      const target = document.getElementById('poke');
      const types = ['pointerdown', 'keydown', 'touchstart'];
      input();
      types.forEach(type => target?.addEventListener(type, gameInput, { passive: true }));
      detach = () => types.forEach(type => target?.removeEventListener(type, gameInput));
      return;
    }
    if (external) {
      // Nothing inside the frame can be read, but the frame taking focus means the
      // player reached into the game rather than the hub around it.
      const engage = () => {
        input();
        if (run?.ready && !run.interacted) run.interacted = true;
      };
      frame?.addEventListener('focus', engage);
      detach = () => frame?.removeEventListener('focus', engage);
      return;
    }
    try {
      const doc = frame.contentDocument;
      const types = ['pointerdown', 'keydown', 'touchstart'];
      types.forEach(type => doc.addEventListener(type, gameInput, { passive: true }));
      detach = () => {
        types.forEach(type => doc.removeEventListener(type, gameInput));
      };
    } catch {}
  }
  const tick = setInterval(() => {
    if (run && owner() !== run.user) { const { game, context } = run; end('account_change'); start(game, context); ready(!!context.external); }
    sample();
    if (run?.ready) {
      const state = snapshot(run.game);
      const value = score(run.game, state);
      if (value > 0 && (!run.best || (isLower(run.game) ? value < run.best : value > run.best))) run.best = value;
      const finished = !!(state?.finished || state?.won || state?.solved || state?.handOver);
      if (finished && !run.finished) {
        run.everFinished = true;
        // Session-end telemetry already carries round_finished. No separate result row.
      }
      if (run) run.finished = finished;
    }
    if (run && !run.ready && !run.context.external) ready();
    if (pending.length && !busy && !flushTimer) scheduleFlush();
  }, 1000);
  // Going hidden is a boundary, not a pause: the queue has nothing more coming
  // to join it, and the tab may be closed from the task switcher without a
  // pagehide. Send what is queued now, with keepalive so the request outlives
  // the page if it is discarded. Coming back into view is not urgent.
  const visibility = () => {
    sample();
    if (document.hidden) void flush(true); else if (pending.length) flushSoon();
  };
  let suspended = null;
  const leave = () => { suspended = run && { game: run.game, context: run.context }; emit('end', { reason: 'page_exit' }); run = null; detach(); void flush(true); };
  const resume = event => { if (event.persisted && suspended) { start(suspended.game, suspended.context); ready(!!suspended.context.external); suspended = null; } };
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', leave);
  window.addEventListener('pageshow', resume);
  window.addEventListener('online', () => void flush());
  document.addEventListener('pointerdown', input, { passive: true });
  document.addEventListener('keydown', input, { passive: true });
  // Product telemetry is deliberately categorical. Never send search text,
  // raw keystrokes, URLs, arbitrary game state, or announcement contents.
  function track(kind, payload = {}) {
    const allowed = ['bt_enroll','bt_challenge','bt_random','bt_complete','bt_rematch','bt_delete','bt_leave',
      'favorite_change','save_action','announcement_impression','announcement_click',
      'game_friction'];
    if (!canRecord() || !allowed.includes(kind)) return;
    const { game = null, match_id = null, announcement_id = null } = payload || {};
    const safeGame = typeof game === 'string' && /^[a-z0-9][a-z0-9-]{0,49}$/.test(game) ? game : null;
    if (suppressGame(safeGame)) return;
    const isUuid = value => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
    const details = {};
    if (isUuid(match_id)) details.match_id = match_id;
    if (isUuid(announcement_id)) details.announcement_id = announcement_id;
    const fields = {
      surface: ['library','recent','announcement','game','settings','menu','daily','leaderboard','together'],
      action: ['filter','sort','search','add','remove','clear','save','resume','click','dismiss','open'],
      result: ['win','loss','draw','finished','completed','unknown'],
      phase: ['loading','onboarding','playing','finishing','controls','setup'],
      issue: ['no_input','invalid_action','stalled','load_failed','other'],
      category: ['All','New','Favorites','Arcade','Puzzle','Strategy','Sandbox','Online']
    };
    for (const [key, choices] of Object.entries(fields)) {
      if (choices.includes(payload?.[key])) details[key] = payload[key];
    }
    if (Number.isInteger(payload?.position) && payload.position >= 0 && payload.position < 100) details.position = payload.position;
    if (Number.isInteger(payload?.results) && payload.results >= 0 && payload.results <= 100) details.results = payload.results;
    if (Number.isInteger(payload?.step) && payload.step >= 0 && payload.step <= 100) details.step = payload.step;
    if (kind === 'favorite_change') {
      const held = !busy && pending.find(row => !attemptedRows.has(row) && row.kind === kind && row.user_id === owner() && row.game === safeGame && row.details?.action === details.action);
      if (held && held.details.count < 999999) { held.details.count++; return; }
      details.count = 1;
    }
    pending.push({ _table: 'product_events', id: uuid(), user_id: owner(),
      visitor_id: visitor, kind, game: safeGame, details });
    // Keep all generated events until delivered; do not silently discard busy-session telemetry.
    scheduleFlush();
  }
  return {
    start, end, ready, track,
    frameInput() { if (run?.ready && !run.context.external) gameInput(); },
    visitorId: () => enabled ? visitor : null,
    isGameSuppressed: suppressGame,
    event(kind, details) {
      if (!['error','daily_complete'].includes(kind)) return;
      if (kind === 'error' && run && (run.errors = (run.errors || 0) + 1) > 5) return;
      // Safe error classification, never stack traces or raw error text.
      if (kind === 'error') details = { ...details, phase: run?.ready ? 'playing' : 'loading' };
      emit(kind, details); flushSoon();
    },
    enabled: () => canRecord(),
    runtimeEligible: () => production && !staffBrowser,
    setEnabled(value) {
      if (!value) { run = null; pending = []; clearTimeout(flushTimer); flushTimer = null; flushAt = 0; detach(); visitor = null; removeStored(VISITOR_KEY); }
      enabled = !!value; writeStored(ANALYTICS_PREFERENCE, enabled);
      if (canRecord() && !visitor) visitor = getVisitorId();
    },
    // Used by isolated tests; the app creates one tracker for its lifetime.
    dispose() { clearInterval(tick); clearTimeout(flushTimer); detach(); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('pagehide', leave); window.removeEventListener('pageshow', resume); }
  };
}
