import { hasIdentity, getSession } from './backend.js';

// Only games with an original-game adapter and authoritative backend are offered.
// `turns` games send each move for the server to validate. `duel` games give both
// players the same seed and compare one self-reported run, so there is no board
// for the server to referee — the same trust the single-player boards already use.
export const TOGETHER_ADAPTERS = Object.freeze({
  'multiverse-chess': { rulesVersion: 1, action: 'multiverse_move', mode: 'turns' },
  'dungeon-deal': { rulesVersion: 1, action: 'move', mode: 'turns' },
  checkers: { rulesVersion: 1, action: 'move', mode: 'turns' },
  battleship: { rulesVersion: 1, action: "move", mode: "turns" },
  '8ball': { rulesVersion: 1, action: 'pool_move', mode: 'turns', engine: 'pool-engine.js' },
  // Tanks stores its seed and the shots fired; both clients replay them through
  // the same rules file, so the move on the wire is an angle, not a result.
  'tank2': { rulesVersion: 3, action: 'move', mode: 'turns' },
  // Chess, Scrabble and Risk hand the whole position over with each finished
  // turn, the way a campaign does: the server stores it and the other seat
  // restores it, so both players see the same board without a server-side
  // engine for every rule in three very different games.
  chess: { rulesVersion: 1, action: 'move', mode: 'turns' },
  scrabble: { rulesVersion: 1, action: 'move', mode: 'turns' },
  risk: { rulesVersion: 1, action: 'move', mode: 'turns' },
  // Shotgun Roulette hands over its table (shells, hands, HP, rounds) when a turn
  // ends. Its live rooms still open from the game's own Multiplayer screen.
  'shotgun-roulette': { rulesVersion: 1, action: 'move', mode: 'turns' },
  // A campaign is handed over turn by turn; the board travels with the move.
  ashcrown: { rulesVersion: 1, action: 'move', mode: 'turns' }
});

// Games where the turn's outcome is the last thing you see: after a confirmed save the game stays on
// screen for a moment, so the fight, the word or the final board is not cut off by the player closing.
// Two seconds was long enough to feel like a wait at the end of every turn. Pool and Tank 2 play their
// shot out before they save, so they close as soon as it is saved.
export const TURN_LINGER = Object.freeze({
  'multiverse-chess': 1200, chess: 1200, checkers: 1200, scrabble: 1200, risk: 1200, ashcrown: 1200, 'dungeon-deal': 1200, 'shotgun-roulette': 1200
});

// Serialized into the ORIGINAL document before its script runs. No tokens,
// networking or result authority enter the game. Adapters render and collect input.
function gameBridge(context, channel, engineURL) {
  let pending = null, serial = 0;
  const bridge = window.__boredTogether = {
    context, engineURL,
    submit(move) {
      if (pending) return Promise.reject(new Error('A move is already saving.'));
      return new Promise((resolve, reject) => {
        const id = ++serial;
        pending = { id, resolve, reject };
        parent.postMessage({ type: 'bored:together-move', channel, id, move }, '*');
      });
    },
    finishTurn() { parent.postMessage({ type: 'bored:together-done', channel }, '*'); },
    // The game itself decided the round against this seat (a tank that fell out),
    // with no shot to carry the result. The server records the loss.
    end() {
      if (pending) return Promise.reject(new Error('A move is already saving.'));
      return new Promise((resolve, reject) => {
        const id = ++serial;
        pending = { id, resolve, reject };
        parent.postMessage({ type: 'bored:together-end', channel, id }, '*');
      });
    },
    // The mirror: this seat's replay says the other tank is gone, so a match the
    // turn holder can no longer play is settled in this seat's favour.
    claim() {
      if (pending) return Promise.reject(new Error('A move is already saving.'));
      return new Promise((resolve, reject) => {
        const id = ++serial;
        pending = { id, resolve, reject };
        parent.postMessage({ type: 'bored:together-claim', channel, id }, '*');
      });
    },
    error(error, retry) {
      document.getElementById('together-error')?.remove();
      const box = document.createElement('div'); box.id = 'together-error'; box.setAttribute('role', 'alert');
      box.style.cssText = 'position:fixed;bottom:12px;left:12px;right:12px;z-index:9999;background:#fff9ed;color:#191713;border:1px solid #b3261e;padding:14px;font:14px/1.5 system-ui';
      // Only a sentence a player can act on. A gateway page that failed to parse
      // is a busy server, not news, and it is never shown as the reason.
      const raw = String(error?.message || error || '');
      const busy = error?.transient || !raw || /unexpected token|not valid json|<!doctype|failed to fetch|network ?error/i.test(raw);
      const text = document.createElement('p');
      text.textContent = 'Move not confirmed. ' + (busy
        ? 'The server did not answer. Your move is still saved \u2014 press Retry save.'
        : raw);
      box.append(text);
      for (const [label, action] of [['Retry save', retry], ['Reload saved game', () => parent.postMessage({ type: 'bored:together-reload', channel }, '*')]]) {
        const b = document.createElement('button'); b.textContent = label;
        b.onclick = () => { box.remove(); action(); }; box.append(b);
      }
      document.body.append(box);
    }
  };
  addEventListener('message', event => {
    const reply = event.data;
    if (event.source !== parent || reply?.channel !== channel || reply.type !== 'bored:together-result' || reply.id !== pending?.id) return;
    const task = pending; pending = null;
    if (reply.error) task.reject(new Error(reply.error));
    else { bridge.context = reply.context; task.resolve(reply.context); }
  });
}

export function createTogetherPlayer({ match, owner, frame, submit, reload, read, close, onExit, notify, onUpdate }) {
  const adapter = TOGETHER_ADAPTERS[match.game];
  if (!adapter || match.rules_version !== adapter.rulesVersion) throw new Error('This game version is not available yet.');
  const duel = adapter.mode === 'duel';
  const channel = crypto.randomUUID();
  let current = match, saving = false, disposed = false, confirmed = false, live = true, pollTimer = 0, waitTimer = 0, retryAt = 0, leaving = 0;
  // A settle that arrives while a save is in flight waits for it instead of
  // leaving the game's promise unanswered.
  let queued = null;
  const identity = () => !disposed && hasIdentity() && getSession()?.user?.id === owner;
  const changed = next => { try { onUpdate?.(next); } catch { /* the page's problem */ } };
  // The game repeats whatever reason it is given, so a gateway page that did not
  // parse is turned into a sentence instead of "Unexpected token '<' ...".
  const reason = error => {
    const raw = String(error?.message || error || 'Your move was not saved.');
    return error?.transient || /unexpected token|not valid json|<!doctype/i.test(raw)
      ? 'The server did not answer. Your move is still saved \u2014 try again in a moment.'
      : raw;
  };
  // The newest saved move, when the launch read carried the move log: it lets a
  // game show what the other side did as the turn comes back, instead of only
  // its result. Only the opponent's own move is offered.
  const lastMove = m => {
    const moves = Array.isArray(m.moves) ? m.moves : [];
    const last = moves[moves.length - 1];
    if (!last || last.actor === owner || !last.actor) return null;
    return { seat: last.actor === m.p1 ? 1 : 2, move: last.move };
  };
  const context = m => ({ matchId: m.id, state: m.state, status: m.status, seat: m.p1 === owner ? 1 : 2,
    canPlay: m.status === 'active' && m.turn_user === owner,
    players: [m.p1_handle, m.p2_handle], lastMove: lastMove(m) });
  const replyTo = (request, payload) => frame.contentWindow?.postMessage({ type: 'bored:together-result', channel, id: request.id, ...payload }, '*');
  // `resign` records this seat's loss; `claim` records the win its replay shows.
  // Both answer the frame, whatever happens to the request.
  async function finishMatch(request, action) {
    const reply = payload => replyTo(request, payload);
    if (!identity()) { reply({ error: 'Your account changed.' }); return; }
    if (current.status !== 'active') { reply({ context: context(current) }); return; }
    saving = true;
    try {
      const next = await submit(current, {}, action);
      if (!identity()) { reply({ error: 'Your account changed.' }); return; }
      current = next; confirmed = true;
      changed(current);
      reply({ context: context(current) });
      close();
    } catch (error) {
      reply({ error: reason(error) });
    } finally {
      saving = false;
      drain();
    }
  }
  function drain() {
    const next = queued; queued = null;
    if (next) void finishMatch(next.request, next.action);
  }
  const snapshot = () => { try { return frame.contentWindow?.__boredSnapshot?.() || null; } catch { return null; } };
  // A duel's result is whatever the game's own snapshot says right now; the hub
  // sends it when the run ends or the player asks to finish.
  const runValue = () => {
    const snap = snapshot();
    if (!snap || snap.slug !== match.game) return null;
    const value = Number(snap[adapter.metric]);
    return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
  };
  async function sendRun() {
    if (!identity()) throw new Error('Your account changed.');
    if (saving || confirmed) return;
    const value = runValue();
    if (value === null) throw new Error('There is no run to send yet.');
    saving = true;
    try {
      const next = await submit(current, { value }, adapter.action);
      if (!identity()) return;
      current = next; confirmed = true;
      stop();
      close();
    } finally { saving = false; }
  }
  if (duel) {
    // The game ends itself when it runs out of moves or clears the board; waiting
    // for the player to leave would cost them a finished run they forgot to send.
    pollTimer = setInterval(() => {
      if (!live || disposed || confirmed || saving || !identity()) return;
      if (current.status !== 'active' || current.turn_user !== owner) return;
      if (Date.now() < retryAt) return;
      const snap = snapshot();
      if (!snap || snap.finished !== true || runValue() === null) return;
      sendRun().catch(error => {
        retryAt = Date.now() + 5000;
        notify?.('Your run is finished but not sent. ' + reason(error));
      });
    }, 600);
  }
  function stopWait() { clearInterval(waitTimer); waitTimer = 0; }
  // Dungeon Deal's reaction step hands the turn to the other seat for one
  // decision. Keep this seat's game open and watch for the fight coming back.
  function startWait() {
    if (waitTimer || !read) return;
    waitTimer = setInterval(async () => {
      if (!live || disposed || saving || !identity()) return;
      try {
        const next = await read(current.id);
        if (!live || disposed || !identity() || !next || next.version <= current.version) return;
        current = next; confirmed = true;
        changed(current);
        if (context(current).canPlay || current.status !== 'active') { stopWait(); reload(); }
      } catch { /* keep waiting; the next poll retries */ }
    }, 1500);
  }
  function stop() { live = false; clearInterval(pollTimer); stopWait(); }
  // A reload during the reaction step must keep watching for the fight to return.
  if (current.game === 'dungeon-deal' && current.status === 'active' &&
      current.state?.phase === 'react' && !context(current).canPlay) startWait();
  // The turn is saved and no longer this seat's: the room stays open for the moment its result deserves,
  // then closes. A game whose outcome already played out before the save closes at once.
  const linger = TURN_LINGER[match.game] || 0;
  function leave() {
    if (leaving) return;
    if (!linger) { close(); return; }
    leaving = setTimeout(() => { leaving = 0; if (!disposed) close(); }, linger);
  }
  return {
    isOwner: identity,
    mode: duel ? 'duel' : 'turns',
    stop,
    // Leaving a duel with a run in hand asks before it is sent.
    needsConfirm: () => duel && !confirmed && !saving && current.status === 'active' && (runValue() || 0) > 0,
    pendingRun: () => (duel ? runValue() : null),
    sendRun,
    document(html) {
      if (duel) {
        // The seed has to exist before the game's own script reads it, and both
        // players get the match's seed rather than the day's.
        const seed = current.state?.seed;
        const script = '<script>window.__boredSeed=' + JSON.stringify({ seed, match: true }).replace(/</g, '\\u003c') + ';<\/script>';
        return html.replace(/<head([^>]*)>/i, head => head + script);
      }
      const engineURL = new URL('./games/' + (adapter.engine || 'pool-engine.js'), location.href).href;
      const json = JSON.stringify([context(current), channel, engineURL]).replace(/</g, '\\u003c');
      return html.replace(/<head([^>]*)>/i, head => head + '<script>(' + gameBridge.toString() + ')(...' + json + ');<\/script>');
    },
    async message(event) {
      if (duel) return;
      const request = event.data;
      // The WASM game uses a real same-origin document, not injected srcdoc.
      if (match.game === 'multiverse-chess' && event.source === frame.contentWindow && event.origin === location.origin && request?.type === 'bored:together-connect' && identity()) {
        frame.contentWindow.postMessage({type:'bored:together-init',channel,context:context(current)},location.origin);
        return;
      }
      if (event.source !== frame.contentWindow || request?.channel !== channel) return;
      if (!identity()) {
        // An answer, even a refusal, but never silence: the game waits on it.
        if (['bored:together-end', 'bored:together-claim', 'bored:together-move'].includes(request.type))
          frame.contentWindow?.postMessage({ type: 'bored:together-result', channel, id: request.id, error: 'Your account changed.' }, '*');
        return;
      }
      if (request.type === 'bored:together-done') {
        // A renderer cannot decide whether the authoritative turn has ended.
        if (confirmed && !saving && !context(current).canPlay) leave();
        return;
      }
      if (request.type === 'bored:together-reload') { if (!saving) reload(); return; }
      if (request.type === 'bored:together-end' || request.type === 'bored:together-claim') {
        const action = request.type === 'bored:together-end' ? 'resign' : 'claim';
        if (saving) {
          // One settle waits; anything it replaces is answered rather than left hanging.
          if (queued) replyTo(queued.request, { error: 'A later settle replaced this one.' });
          queued = { request, action };
          return;
        }
        await finishMatch(request, action);
        return;
      }
      if (request.type !== 'bored:together-move' || saving) return;
      saving = true;
      try {
        if (!context(current).canPlay) throw new Error('It is not your turn.');
        const next = await submit(current, request.move, adapter.action);
        if (!identity()) return;
        current = next; confirmed = true;
        changed(current);
        frame.contentWindow.postMessage({ type: 'bored:together-result', channel, id: request.id, context: context(current) }, '*');
        if (current.game === 'dungeon-deal' && current.status === 'active' &&
            current.state?.phase === 'react' && !context(current).canPlay) startWait();
      } catch (error) {
        if (identity()) frame.contentWindow.postMessage({ type: 'bored:together-result', channel, id: request.id, error: reason(error) }, '*');
      } finally { saving = false; drain(); }
    },
    dispose() { disposed = true; clearTimeout(leaving); stop(); onExit(); }
  };
}
