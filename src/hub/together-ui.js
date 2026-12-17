import { hasIdentity, getSession, ensureProfile, isTransientError, safeHandle } from './backend.js';
import { togetherRPC, inviteRPC, liveRPC, CONSENT_VERSION } from './together-api.js';
import { TOGETHER_GAMES, ORDER, loadGameDocument } from '../games/catalog.js';
import { PREVIEWS } from '../games/discovery.js';
import { TOGETHER_ADAPTERS } from './together-player.js';
import { TOGETHER_LIVE, LIVE_DEFAULTS } from './together-live.js';
import { readStored, writeStored, removeStored } from './store.js';
import { addMedal } from './invites.js';
import { node, openDialog, closeDialog } from './dom.js';
import { setBo } from './bo.js';
import { RECAP_TURN_MS, recapTurns, createRecapStage } from './together-recap.js';

// Shotgun Roulette's live rooms open from the game's own Multiplayer screen, so Bored Together only
// starts its turn-based match; Civ Lite's live rooms are still made here.
const LIVE_FROM_GAME = new Set(['shotgun-roulette', 'magma-storm', 'pokedoku']);

export function createTogetherUI({ openAuthDialog, playMatch, playLive }) {
  const $ = s => document.querySelector(s);
  const root = $('#together'), content = $('#together-content'), status = $('#together-status');
  let owner = null, data = null, visible = false, busy = false, generation = 0, flight = null;
  let lastRefresh = 0;
  // Live games the account is in (rooms being set up, games running, ones that just finished).
  let liveGames = [], liveKey = '';
  const liveSelected = new Set();
  let liveCapacity = 2;
  let flow = null, selectedGame = 'battleship', people = null, outsiders = null, outsidersError = '';
  let pickerRequest = 0, peopleError = '', opponentQuery = '', opponentTab = 'members';
  // The one corner note: dismissed stays dismissed for that set of games, so it
  // can only reappear when something new is actually waiting.
  let noticeDismissed = '';
  // A turn sent from this device is already played, even before the next read
  // of the dashboard shows the newer board. The mark keeps the game out of
  // "Your turn" until that read catches up, or for a minute if the save never
  // arrived (so a failed save still comes back as your move).
  let sentTurns = null;
  const SENT_TTL = 60000;
  const sentKey = () => 'bored.together.sent.' + owner;
  function sentMap() {
    if (!sentTurns) {
      const saved = readStored(sentKey(), null);
      sentTurns = new Map(saved && typeof saved === 'object' ? Object.entries(saved) : []);
    }
    return sentTurns;
  }
  function saveSent() { writeStored(sentKey(), Object.fromEntries(sentMap())); }
  function markSent(id, version) {
    if (!owner || !id) return;
    sentMap().set(id, { version: Number(version) || 0, at: Date.now() });
    saveSent();
  }
  // True while a sent turn is still listed as yours. A read that reports a later
  // board, or no longer names you to move, has caught up and clears the mark.
  function sentTurn(m) {
    const mark = sentMap().get(m.id);
    if (!mark) return false;
    if (m.version > mark.version || m.turn_user !== owner || Date.now() - mark.at > SENT_TTL) {
      sentMap().delete(m.id); saveSent(); return false;
    }
    return true;
  }
  const myTurn = m => m.status === 'active' && m.turn_user === owner && !sentTurn(m);
  // An invite is an ordinary game for later: the recipient has not joined yet.
  const invited = new Map();
  let invite = null, inviteBusy = false;
  // Every invitation waiting on this account, and the ids whose popup was
  // dismissed. The dismissal is kept per account, so an invitation is announced
  // once and never again; the invitation itself stays in the tab below.
  let inviteList = null, dismissedInvites = null;
  const dismissedKey = () => 'bored.together.invites.' + owner;
  function dismissedIds() {
    if (!dismissedInvites) {
      const saved = readStored(dismissedKey(), null);
      dismissedInvites = new Set(Array.isArray(saved) ? saved : []);
    }
    return dismissedInvites;
  }
  function dismissInvites(ids) {
    const seen = dismissedIds();
    let touched = false;
    for (const id of ids) if (id && !seen.has(id)) { seen.add(id); touched = true; }
    if (touched) writeStored(dismissedKey(), [...seen].slice(-200));
  }
  // The popup is a notice, not the invitation. Closing it stops that one coming
  // back, even on another visit; the other invitations waiting keep their own
  // notices, and the tab lists every one of them either way.
  function dismissShownInvite() {
    if (invite?.id) dismissInvites([invite.id]);
  }
  const inviteDialog = $('#invite-dialog');
  const resultDialog = $('#result-dialog');
  // A live-only game (Shotgun Roulette) isn't a turn-based Together game: its catalog name stands in.
  const name = game => TOGETHER_GAMES[game]?.name || ORDER.find(([id]) => id === game)?.[1] || game;
  // A retired game stays readable in the database but is no longer a row here.
  const offered = m => Boolean(TOGETHER_ADAPTERS[m.game]);
  // The list already knows which game a row opens. Starting its document here
  // downloads it while the match is read, so opening a game waits for the slower
  // of the two reads instead of for both in turn.
  const warmGame = slug => {
    if (!slug) return;
    try { void Promise.resolve(loadGameDocument(slug)).catch(() => { /* the open reports the failure */ }); }
    catch { /* a game with no document of its own */ }
  };
  const mySeat = g => (g?.seats || []).find(s => s.seat === g.me);
  // What a live row shows. Seconds-since-seen change on every read, so they stay out of what counts as a change.
  const liveSignature = list => JSON.stringify(list.map(g => [g.id, g.status, g.round, g.me, g.winner, g.config,
    (g.seats || []).map(s => [s.seat, s.user, s.handle, s.state, s.civ, s.controller, s.online])]));
  function button(text, fn, primary = false) {
    const b = node('button', text, 'action' + (primary ? ' bt-primary' : ''));
    b.type = 'button'; b.onclick = () => run(fn); return b;
  }
  // A disclosure works even inside sandboxed embeds (no browser confirmation dialog).
  function playerOptions(person, matchId = null) {
    const menu = node('details', undefined, 'bt-more bt-player-options');
    const summary = node('summary', '\u2026');
    summary.setAttribute('aria-label', 'Options for ' + safeHandle(person.handle || 'player'));
    menu.append(summary);
    if (matchId) {
      menu.append(node('p', 'Delete this game for both players. No winner is recorded.', 'bt-caption'),
        button('Delete game', () => togetherRPC('delete', { match_id: matchId })));
    }
    if (person.id && !(data?.blocks || []).some(p => p.id === person.id)) {
      menu.append(node('p', 'Blocking cancels ongoing turn-based games with this player and prevents new challenges.', 'bt-caption'),
        button('Block player', async () => {
          await togetherRPC('block', { user_id: person.id });
          clearPicker();
        }));
    }
    return menu;
  }
  function dialogOpen(dialog) { openDialog(dialog); }
  function dialogClose(dialog) { closeDialog(dialog); }
  // Another dialog on screen owns the page: an invite waits for it rather than
  // stacking a second modal on top of it.
  const dialogBusy = () => !!document.querySelector('dialog[open]');
  /* ── Finished games ──────────────────────────────────────────────────────── */

  // A game can end on the other player's turn, while you are nowhere near
  // Bored Together. The first time you come back, the result is a popup; the
  // per-account map below remembers what was already announced so it is said
  // once and the list can carry the rest quietly.
  let resultsSeen = null;
  const resultsKey = () => 'bored.together.results.' + owner;
  function completedResults() {
    const out = [];
    for (const m of data?.matches || []) {
      if (!offered(m)) continue;
      // An unsent game was never anyone's turn, so it cannot have a result.
      if (m.status !== 'completed' || m.revealed_at == null) continue;
      out.push({ key: 'match:' + m.id, id: m.id,
        outcome: m.winner === owner ? 'won' : m.winner ? 'lost' : 'draw',
        game: name(m.game), who: safeHandle(m.opponent?.handle || '') });
    }
    for (const g of liveGames) {
      if (g.status !== 'completed') continue;
      const seat = mySeat(g);
      if (!seat || seat.state === 'left') continue;
      out.push({ key: 'live:' + g.id,
        outcome: g.winner == null ? 'draw' : g.winner === seat.seat ? 'won' : 'lost',
        game: name(g.game) + ' live', who: '' });
    }
    return out;
  }
  function seenResults() {
    if (resultsSeen) return resultsSeen;
    const saved = readStored(resultsKey(), null);
    resultsSeen = new Set(Array.isArray(saved) ? saved : []);
    return resultsSeen;
  }
  function saveResults() {
    writeStored(resultsKey(), [...seenResults()].slice(-200));
  }
  // A finished game keeps its card until the player closes it. The card carries
  // the result and a Bo face for it; only its button starts the replay.
  let recapTarget = null;
  function showResultDialog(first, pending) {
    $('#result-title').textContent = first.outcome === 'won' ? 'YOU WON!'
      : first.outcome === 'lost' ? 'YOU LOST :(' : 'DRAW';
    $('#result-title').dataset.result = first.outcome;
    setBo($('#result-bo'), first.outcome === 'won' ? 'pleased' : first.outcome === 'lost' ? 'shrug' : 'bored');
    $('#result-copy').textContent = first.game + (first.who ? ' with ' + first.who : '');
    if (first.who) addMedal($('#result-copy'), first.who);
    $('#result-note').textContent = pending.length > 1
      ? (pending.length - 1) + ' more finished ' + (pending.length === 2 ? 'game' : 'games') + ' in Your games.'
      : '';
    // A live result has no turn log to replay, so it keeps one button.
    recapTarget = first.id ? first : null;
    $('#result-recap').hidden = !recapTarget;
    dialogOpen(resultDialog);
  }
  // The recap plays the saved turns, in order, over the real board they were
  // played on. It starts only from the result card's button, and it waits at the
  // last turn until the player closes it.
  function playRecap(result, match) {
    const stamp = generation;
    document.getElementById('together-recap')?.remove();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const turns = recapTurns(match, owner);
    const box = node('div', undefined, 'bt-recap');
    box.id = 'together-recap';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Recap of ' + result.game);
    const head = node('p', 'Recap \u00b7 ' + result.game + (result.who ? ' with ' + result.who : ''), 'bt-recap-head');
    const body = node('div', undefined, 'bt-recap-body');
    const stage = createRecapStage(match, owner, still);
    if (stage) {
      const holder = node('div', undefined, 'bt-recap-stage');
      holder.append(stage.el);
      body.append(holder);
    }
    const moves = node('ol', undefined, 'bt-recap-moves');
    body.append(moves);
    const verdict = node('p', result.outcome === 'won' ? 'YOU WON' : result.outcome === 'lost' ? 'YOU LOST' : 'DRAW', 'bt-recap-verdict');
    verdict.dataset.result = result.outcome;
    const controls = node('div', undefined, 'bt-recap-controls');
    const count = node('span', '', 'bt-recap-count');
    const next = node('button', 'Next turn', 'bt-recap-btn');
    next.type = 'button';
    const close = node('button', 'Close', 'bt-recap-btn bt-recap-primary');
    close.type = 'button';
    controls.append(count, next, close);
    box.append(head, body, verdict, controls);
    document.body.append(box);
    let at = -1, timer = 0, done = false;
    const clear = () => { clearTimeout(timer); timer = 0; };
    const finish = () => { clear(); if (stage) stage.reset(); box.remove(); };
    const end = () => {
      done = true; clear();
      box.classList.add('bt-recap-over');
      next.hidden = true;
    };
    const schedule = () => {
      clear();
      if (at + 1 < turns.length) timer = setTimeout(() => advance(), RECAP_TURN_MS);
      else end();
    };
    function advance() {
      if (stamp !== generation) { finish(); return; }
      if (at + 1 >= turns.length) { end(); return; }
      at += 1;
      const turn = turns[at];
      const item = node('li');
      item.append(node('b', turn.who), node('span', ' ' + turn.what));
      moves.append(item);
      moves.scrollTop = moves.scrollHeight;
      count.textContent = 'Turn ' + turn.step + ' of ' + turn.total;
      // Every turn plays its own shot, however it was started. Reduced motion
      // skips the movement and shows the result at once.
      if (stage) stage.apply(turn, still);
      schedule();
    }
    next.onclick = () => { if (!done) advance(); };
    close.onclick = finish;
    box.addEventListener('click', event => { if (event.target === box) finish(); });
    advance();
  }
  async function openRecap(result) {
    // One result is announced, like the dialog: the rest wait in Finished games.
    for (const item of completedResults()) seenResults().add(item.key);
    saveResults();
    const stamp = generation;
    let match = null;
    try { match = await togetherRPC('match', { match_id: result.id }); } catch { match = null; }
    if (stamp !== generation || !visible) return;
    if (!match || match.status !== 'completed') { showResultDialog(result, [result]); return; }
    try { await launch(result.id, match); }
    catch { showResultDialog(result, [result]); return; }
    if (stamp !== generation || !visible) return;
    void playRecap(result, match);
  }
  function maybeShowResult() {
    if (!visible || !owner || !data?.enrolled || document.hidden) return;
    if (!resultDialog || document.body.classList.contains('playing') || resultDialog.open) return;
    const seen = seenResults();
    const pending = completedResults().filter(result => !seen.has(result.key));
    if (!pending.length) return;
    // The card waits for the player. The replay only starts from its button.
    showResultDialog(pending[0], pending);
  }
  function dismissResult() {
    for (const result of completedResults()) seenResults().add(result.key);
    saveResults();
    recapTarget = null;
    dialogClose(resultDialog);
  }
  if (resultDialog) {
    $('#result-close').onclick = dismissResult;
    $('#result-recap').onclick = () => {
      const target = recapTarget;
      recapTarget = null;
      dialogClose(resultDialog);
      if (target) void openRecap(target);
    };
    resultDialog.addEventListener('cancel', dismissResult);
  }
  function updateBadge() {
    const waiting = data?.enrolled ? data.matches.filter(m => offered(m) && myTurn(m)) : [];
    // A live room you were invited to is waiting on you too.
    const count = waiting.length + (data?.enrolled ? liveGames.filter(g => g.status === 'lobby' && mySeat(g)?.state === 'invited').length : 0);
    $('#together-badge').hidden = !count; $('#together-badge').textContent = String(count);
    $('#together-home').hidden = !count;
    $('#together-home-link').textContent = count + (count === 1 ? ' game needs' : ' games need') + ' your attention →';
    updateNotice(waiting);
  }
  // Somewhere other than the nav, on whatever page you are on. A challenge that
  // was never sent is still your move, so it is worth naming here.
  function updateNotice(waiting) {
    const notice = $('#together-notice');
    if (!notice) return;
    const key = waiting.map(m => m.id).sort().join(',');
    if (!key || key === noticeDismissed) { notice.hidden = true; return; }
    const first = waiting[0], unsent = first.revealed_at == null;
    const title = waiting.length === 1
      ? (unsent ? 'Not sent yet' : 'Your turn in ' + name(first.game))
      : waiting.length + ' games waiting on you';
    const note = waiting.length > 1
      ? 'Bored Together · take a turn when you have a minute.'
      : unsent ? 'Play your first turn and it goes to ' + safeHandle(first.opponent?.handle || 'them') + '.'
        : 'with ' + safeHandle(first.opponent?.handle || 'your opponent');
    const titleEl = $('#together-notice-title'), noteEl = $('#together-notice-note');
    if (titleEl.textContent !== title) titleEl.textContent = title;
    if (noteEl.textContent !== note) {
      noteEl.textContent = note;
      addMedal(noteEl, waiting.length === 1 ? safeHandle(first.opponent?.handle || '') : '');
    }
    notice.hidden = false;
  }
  function resetIdentity() {
    const next = hasIdentity() ? getSession()?.user?.id : null;
    if (owner === next) return;
    owner = next; generation++; flight = null; busy = false; lastRefresh = 0; root.removeAttribute('aria-busy');
    data = flow = people = outsiders = null; outsidersError = ''; invited.clear(); status.textContent = '';
    liveGames = []; liveKey = ''; liveSelected.clear(); liveCapacity = 2;
    sentTurns = null;
    resultsSeen = null; recapTarget = null;
    document.getElementById('together-recap')?.remove();
    if (resultDialog?.open) dialogClose(resultDialog);
    noticeDismissed = '';
    invite = null; inviteList = null; dismissedInvites = null;
    if (inviteDialog?.open) dialogClose(inviteDialog);
    updateBadge(); render();
  }
  async function refresh(force = false) {
    resetIdentity();
    // A game on screen covers this page: leaving it refreshes. Polling through a
    // match only spends requests and rebuilds a list nobody can see.
    if (!owner || document.hidden || document.body.classList.contains('playing') || busy && !force) return;
    if (flight) return flight;
    // An unopened Together tab still gets badge updates, but doesn't poll
    // every 15 seconds for someone playing other games. Five minutes outside
    // the tab keeps badge updates prompt enough for this free-plan budget.
    if (!force && Date.now() - lastRefresh < (visible ? 14000 : 300000)) return;
    const stamp = generation;
    const task = (async () => {
      try {
        // The dashboard says whether this account uses Bored Together. Read the
        // live room list only for enrolled accounts: every other signed-in tab
        // was paying for a second heavy RPC it threw away. If the live SQL is
        // not there yet, the rest of Bored Together carries on without it.
        const next = await togetherRPC('dashboard', {}, { force });
        if (stamp !== generation) return;
        const lives = next?.enrolled ? await liveRPC('list', {}, { force }).catch(() => null) : null;
        if (stamp !== generation) return;
        const nextKey = Array.isArray(lives) ? liveSignature(lives) : liveKey;
        const changed = JSON.stringify(data) !== JSON.stringify(next) || nextKey !== liveKey;
        if (Array.isArray(lives)) { liveGames = lives; liveKey = nextKey; }
        data = next; lastRefresh = Date.now(); updateBadge();
        if (changed || force) render();
        maybeShowResult();
      } catch (error) {
        if (stamp === generation) status.textContent = 'Could not refresh. Your saved games are safe. ' + error.message;
      }
    })();
    flight = task;
    try { await task; } finally { if (flight === task) flight = null; }
  }
  async function run(fn) {
    if (busy) return;
    busy = true; root.setAttribute('aria-busy', 'true'); status.textContent = '';
    const stamp = generation;
    try { await fn(); if (stamp === generation) await refresh(true); }
    catch (error) { if (stamp === generation) status.textContent = error.message; }
    finally { if (stamp === generation) { busy = false; root.removeAttribute('aria-busy'); } }
  }
  async function launch(id, preset = null, slug = null) {
    const stamp = generation, player = owner;
    warmGame(preset?.game || slug);
    const match = preset || await togetherRPC('match', { match_id: id });
    if (stamp !== generation || !visible) return;
    if (!['active', 'completed'].includes(match.status)) { await refresh(true); return; }
    flow = null; people = null; render();
    playMatch(match, player, {
      async submit(current, move, action) {
        if (stamp !== generation || owner !== player) throw new Error('Your account changed.');
        const key = 'bored.together.pending.' + player + '.' + id;
        let pending = readStored(key, null);
        if (!pending || pending.version !== current.version || JSON.stringify(pending.move) !== JSON.stringify(move)) {
          pending = { match_id: id, version: current.version, request_id: crypto.randomUUID(), move };
          writeStored(key, pending);
        }
        delete pending.say;
        // The turn is played the moment it is sent: leaving the game now stops
        // it counting as waiting on you, before the dashboard read shows it.
        markSent(id, current.version);
        // The request id is saved, so the server treats a repeat as the same move.
        // A gateway blip (or the pool function reporting one) is therefore retried
        // here instead of asking the player to shoot again.
        const transient = error => isTransientError(error) || /unexpected token|not valid json/i.test(String(error?.message || ''));
        let next, attempt = 0;
        for (;;) {
          try { next = await togetherRPC(action, pending); break; }
          catch (error) {
            if (!transient(error) || attempt >= 2) throw error;
            attempt += 1;
            await new Promise(done => setTimeout(done, Math.max(350 * attempt, (error.retryAfter || 0) + 100)));
          }
        }
        if (stamp !== generation) throw new Error('Your account changed.');
        removeStored(key);
        return next;
      },
      reload() { run(() => launch(id)); },
      read: matchId => togetherRPC('match', { match_id: matchId }),
      onExit() { if (stamp === generation) refresh(true); }
    });
  }
  // A live room opens the game's own screen; the lobby and the game both live in it. Opening one again from the
  // list is how you rejoin: the screen loads the newest snapshot and the actions after it.
  // `fromGame` is the Multiplayer screen inside Civ Lite asking for it: the Bored Together page is not open then.
  async function launchLive(id, fromGame = false) {
    resetIdentity();
    const stamp = generation, player = owner;
    const game = await liveRPC('game', { id });
    if (stamp !== generation || (!visible && !fromGame)) return;
    if (!['lobby', 'active', 'completed'].includes(game.status)) {
      if (fromGame) throw new Error(game.status === 'cancelled' ? 'The host cancelled this game.' : 'This game is no longer open.');
      await refresh(true); return;
    }
    flow = null; people = null; liveSelected.clear(); render();
    playLive(game, player, {
      reload() { run(() => launchLive(id, fromGame)); },
      onExit() { if (stamp === generation) refresh(true); }
    });
  }
  /* ── Invitations ────────────────────────────────────────────────────────── */

  // Shown to a signed-in Bored account that is not in Bored Together as soon as
  // the site opens, and again after a sign-in. Closing it keeps that one invite
  // dismissed for the account for good; the invitation itself stays in the
  // Bored Together tab, where accepting joins and opens the game it promised.
  function inviteCopy() {
    const who = invite?.inviter || 'A Bored Together member';
    $('#invite-title').textContent = who + ' invited you to ' + name(invite.game);
    addMedal($('#invite-title'), who);
    $('#invite-blurb').textContent = who + ' would like to play ' + name(invite.game) +
      ' with you on Bored Together, the arcade\u2019s two-player side. Accept and it opens on your first move.';
    $('#invite-how').textContent = 'Joining puts your display name and email in the member list; leaving takes them out. ' +
      'Your turn saves automatically, so you can come back whenever.';
    $('#invite-accept').textContent = 'Accept and play';
  }
  function inviteTone(text, error) {
    const el = $('#invite-status');
    el.textContent = text; el.dataset.tone = error ? 'error' : '';
  }
  // The account's waiting invitations, read once for the popup and for the tab.
  // A signed-in account outside Bored Together has no games list, so its tab is
  // where the invitations live: dismissing the popup never hides them.
  async function loadInvites() {
    if (!hasIdentity()) { inviteList = null; return null; }
    const stamp = generation, who = owner;
    try {
      const result = await inviteRPC('list');
      if (stamp !== generation || owner !== who) return inviteList;
      inviteList = result?.enrolled ? [] : (Array.isArray(result?.invites) ? result.invites : []);
    } catch {
      // An invitation is never worth interrupting a game with an error.
      return inviteList;
    }
    if (visible && stamp === generation) render();
    return inviteList;
  }
  async function checkInvites() {
    if (!hasIdentity() || inviteBusy || data?.enrolled || dialogBusy()) return;
    const list = await loadInvites();
    if (!list || data?.enrolled) return;
    const seen = dismissedIds();
    const next = list.find(item => item?.id && !seen.has(item.id));
    if (!next) return;
    invite = next;
    inviteTone('', false); inviteCopy(); dialogOpen(inviteDialog);
    $('#invite-close').focus();
  }
  // Accepting is one action: it takes the invitation, joins Bored Together under
  // the notice the enrollment screen shows, and opens the promised game with the
  // new member to move. That is the one game whose first seat is not the member
  // who started the match. The page is opened before the game so leaving it
  // lands on Bored Together, where the game waits for the next turn.
  async function acceptInvite(target) {
    const taking = target && target.id ? target : invite;
    if (!taking || inviteBusy) return;
    if (!hasIdentity()) {
      // No invitation can be taken without an account. The notice comes back
      // after the sign-in rather than being spent on a dialog that could not act.
      invite = null; dialogClose(inviteDialog); openAuthDialog('signin'); return;
    }
    inviteBusy = true; const accept = $('#invite-accept'); accept.disabled = true;
    if (inviteDialog?.open) inviteTone('Joining Bored Together\u2026', false);
    try {
      if (taking.status !== 'accepted') await inviteRPC('accept', { id: taking.id });
      // Taken but not joined yet: a second try goes straight to joining.
      invite = { ...taking, status: 'accepted' };
      await ensureProfile();
      await togetherRPC('enroll', { consent_version: CONSENT_VERSION });
      const claimed = await inviteRPC('claim');
      const match = (claimed?.matches || [])[0];
      dismissInvites([taking.id]);
      // A member's invitations become games, so there is no list left to carry.
      inviteList = [];
      invite = null; dialogClose(inviteDialog); inviteTone('', false);
      open();
      if (match?.id) await launch(match.id);
    } catch (error) {
      if (inviteDialog?.open) inviteTone(error.message, true);
      else status.textContent = error.message;
    } finally { inviteBusy = false; accept.disabled = false; }
  }
  if (inviteDialog) {
    $('#invite-accept').onclick = () => acceptInvite();
    // Only the player closes it for good: the Close button or Escape (cancel).
    // A dialog the page closes itself is not a dismissal.
    $('#invite-close').onclick = () => { dismissShownInvite(); dialogClose(inviteDialog); };
    inviteDialog.addEventListener('cancel', () => { dismissShownInvite(); });
    // A sign-in or a finished-game popup may have been in the way when an
    // invitation was waiting; look again once it is gone.
    document.addEventListener('close', () => { if (!dialogBusy()) setTimeout(checkInvites, 300); }, true);
  }
  // The tab's own list of invitations, for an account that is not in Bored
  // Together yet: the popup is easy to close, so the offer waits here with the
  // same join, for as long as the invite does.
  function invitesPanel(host) {
    if (!inviteList || !inviteList.length) return;
    const panel = node('section', undefined, 'bt-start bt-invites');
    panel.setAttribute('aria-label', 'Invites waiting for you');
    panel.append(node('p', 'Invites', 'eyebrow'),
      node('h3', inviteList.length === 1 ? '1 invite waiting' : inviteList.length + ' invites waiting'),
      node('p', 'Someone picked you for a game. Join and it opens on your first turn; nothing is lost while you think about it.', 'bt-caption'));
    for (const game of inviteList) {
      const row = node('div', undefined, 'bt-person');
      const who = node('div');
      who.append(addMedal(node('strong', (game.inviter || 'A Bored Together member') + ' · ' + (game.game ? name(game.game) : 'a game')), game.inviter),
        node('span', 'would like to play ' + (game.game ? name(game.game) : 'this') + ' with you', 'bt-caption'));
      row.append(who, button(game.status === 'accepted' ? 'Finish joining' : 'Join and play', () => acceptInvite(game), true));
      panel.append(row);
    }
    host.append(panel);
  }
  function intro() {
    // A member who joined under the older notice is shown the new one once
    // before their list loads: the directory now shows their email.
    const renew = data?.renew === true;
    const intro = node('div', undefined, 'bt-enrollment');
    intro.append(node('h3', renew ? 'A change to Bored Together' : 'Play a turn. Come back whenever.'),
      node('p', renew
        ? 'Games start on your turn now and go over when you save. You pick people from a list instead of typing an email.'
        : 'Play the first turn and it\'s their move. It waits there until they play. A couple of games are one run each instead: same board, higher score wins.'),
      node('p', 'Joining puts your name and email in the member list. Leaving takes them out.', 'bt-caption'),
      button(renew ? 'Review and continue' : 'Join Bored Together', async () => {
        if (!hasIdentity()) { openAuthDialog('signin'); return; }
        await ensureProfile(); await togetherRPC('enroll', { consent_version: CONSENT_VERSION });
        // An accepted invite is held until enrollment; it becomes a game now.
        try { await inviteRPC('claim'); } catch { /* joining still works */ }
      }, true));
    content.append(intro);
    invitesPanel(content);
  }
  // Live is an optional way to play Civ Lite, inside the normal game-selection flow.
  // Hosting does not require an invitation: friends can join the resulting room by code.
  function livePicker(host) {
    const maxInvites = Math.min(3, liveCapacity - 1);
    const liveGame = selectedGame;
    const box = node('section', undefined, 'bt-start bt-live-start');
    box.setAttribute('aria-label', 'Play ' + name(liveGame) + ' live');
    box.append(node('p', 'Play live', 'eyebrow'), node('h4', name(liveGame) + ' · live room'),
      node('p', 'Everyone plays at once. Make a room, share the six-character code, start when everyone is in.', 'bt-caption'));

    const countLabel = node('label', 'Human players ', 'bt-game-picker');
    const count = node('select'); count.id = 'bt-live-capacity';
    for (let n = 2; n <= 4; n++) {
      const option = node('option', n + ' players'); option.value = String(n); count.append(option);
    }
    count.value = String(liveCapacity);
    count.onchange = () => {
      liveCapacity = Number(count.value);
      while (liveSelected.size >= liveCapacity) liveSelected.delete([...liveSelected].pop());
      render();
    };
    countLabel.append(count); box.append(countLabel);

    if (peopleError) box.append(node('p', peopleError, 'bt-caption'));
    else if (!people) box.append(node('p', 'Loading members…', 'bt-caption'));
    else if (!people.length) box.append(node('p', 'No members to invite yet. You can still create a room and share its code.', 'bt-caption'));
    else {
      box.append(node('p', 'Invite members (optional)', 'bt-caption'));
      const list = node('div', undefined, 'bt-people'); list.id = 'bt-live-people';
      box.append(opponentSearch());
      for (const person of filterPeople(people)) {
        const picked = liveSelected.has(person.id);
        const row = node('label', undefined, 'bt-person');
        const who = node('div');
        const whoLabel = safeHandle(person.handle);
        const whoName = node('strong', whoLabel);
        addMedal(whoName, whoLabel);
        who.append(whoName, node('span', person.email || 'No email on this account', 'bt-caption'));
        const checkbox = node('input'); checkbox.type = 'checkbox'; checkbox.checked = picked; checkbox.id = 'bt-live-pick-' + person.id;
        checkbox.disabled = !picked && liveSelected.size >= maxInvites;
        checkbox.setAttribute('aria-label', 'Invite ' + whoLabel);
        checkbox.onchange = () => { if (checkbox.checked) liveSelected.add(person.id); else liveSelected.delete(person.id); render(); };
        row.append(who, checkbox); list.append(row);
      }
      box.append(list);
    }
    const openSeats = liveCapacity - 1 - liveSelected.size;
    box.append(node('p', liveSelected.size + ' invited · ' + openSeats + ' seat' + (openSeats === 1 ? '' : 's') + ' available by code', 'bt-caption'));
    const make = button('Create live room', async () => {
      const game = await liveRPC('create', { game: liveGame, invite: [...liveSelected], capacity: liveCapacity, config: LIVE_FROM_GAME.has(liveGame) ? { unjoined: 'drop', cpus: 0, mode: 'ffa' } : LIVE_DEFAULTS });
      flow = null; people = null; liveSelected.clear(); liveCapacity = 2;
      await launchLive(game.id);
    }, true);
    make.id = 'bt-live-create';
    box.append(make,
      ...(TOGETHER_ADAPTERS[liveGame] ? [button('Take turns instead', () => { flow = 'challenge'; liveSelected.clear(); render(); })] : []),
      button('Choose another game', clearPicker));
    host.append(box);
  }
  // Only fetch the directory after a game is chosen. A new choice invalidates
  // the previous request, including an account change or a closed picker.
  async function chooseGame(slug) {
    if (busy || !data?.enrolled || !(TOGETHER_ADAPTERS[slug] || TOGETHER_LIVE[slug])) return;
    const request = ++pickerRequest, stamp = generation;
    const current = () => request === pickerRequest && stamp === generation && visible && flow && selectedGame === slug;
    selectedGame = slug; flow = TOGETHER_ADAPTERS[slug] ? 'challenge' : 'live';
    opponentQuery = ''; opponentTab = 'members'; liveCapacity = 2;
    people = outsiders = null; peopleError = outsidersError = ''; liveSelected.clear();
    render();
    await Promise.all([
      togetherRPC('people').then(list => {
        if (current()) { people = Array.isArray(list) ? list : []; render(); }
      }).catch(error => {
        if (current()) { peopleError = error.message || 'Could not load members.'; render(); }
      }),
      (TOGETHER_ADAPTERS[slug] ? inviteRPC('candidates', { game: slug }) : Promise.resolve([])).then(list => {
        if (current()) { outsiders = Array.isArray(list) ? list : []; render(); }
      }).catch(error => {
        if (current()) { outsidersError = error.message || 'Invitations are not available right now.'; render(); }
      })
    ]);
  }
  function clearPicker() {
    pickerRequest++; flow = people = outsiders = null; opponentQuery = ''; opponentTab = 'members'; liveSelected.clear(); render();
  }
  const filterPeople = list => (list || []).filter(person => [person.handle, person.email].some(value => String(value || '').toLowerCase().includes(opponentQuery.trim().toLowerCase())));
  function opponentSearch() {
    const input = node('input', undefined, 'bt-opponent-search');
    input.id = 'bt-opponent-search'; input.type = 'search'; input.placeholder = 'Find a player...';
    input.setAttribute('aria-label', 'Find a player by name or email');
    input.value = opponentQuery; input.oninput = () => { opponentQuery = input.value; render(); };
    return input;
  }
  function picker(host = content) {
    if (flow === 'live') { livePicker(host); return; }
    const box = node('section', undefined, 'bt-start bt-opponent-picker');
    box.setAttribute('aria-label', 'Choose an opponent');
    const header = node('div', undefined, 'bt-picker-heading');
    const copy = node('div');
    copy.append(node('h4', 'Choose an opponent'), node('p', 'Play your first turn to send the challenge.', 'bt-caption'));
    header.append(copy);
    if (TOGETHER_LIVE[selectedGame] && !LIVE_FROM_GAME.has(selectedGame)) header.append(button('Play live instead', () => { liveSelected.clear(); flow = 'live'; render(); }));
    box.append(header, opponentSearch());
    const tabs = node('div', undefined, 'bt-picker-tabs');
    for (const [id, label, list] of [['members','Members',people], ['invite','Invite someone',outsiders]]) {
      const tab = node('button', label + (list ? ' (' + list.length + ')' : ''), 'bt-picker-tab');
      tab.type = 'button'; tab.setAttribute('aria-pressed', String(opponentTab === id)); tab.onclick = () => { opponentTab = id; render(); };
      tabs.append(tab);
    }
    box.append(tabs);
    const members = opponentTab === 'members', records = members ? people : outsiders, error = members ? peopleError : outsidersError;
    if (error) box.append(node('p', error, 'bt-caption'));
    else if (!records) box.append(node('p', 'Loading players...', 'bt-caption'));
    else {
      const list = node('div', undefined, 'bt-people bt-picker-list'); list.id = members ? 'bt-people' : 'bt-outsiders';
      const filtered = filterPeople(records);
      if (!filtered.length) list.append(node('p', opponentQuery ? 'No matching players.' : 'Nobody to show yet.', 'bt-caption bt-picker-empty'));
      for (const person of filtered) {
        const row = node('div', undefined, 'bt-person bt-picker-person');
        const who = node('div', undefined, 'bt-person-copy');
        const personLabel = safeHandle(person.handle);
        who.append(addMedal(node('strong', personLabel), personLabel));
        if (members && person.email) who.append(node('span', person.email, 'bt-caption'));
        const actions = node('div', undefined, 'bt-person-actions');
        const key = person.id + ':' + selectedGame;
        if (members) {
          actions.append(button('Play', async () => {
            warmGame(selectedGame);
            const match = await togetherRPC('challenge', { user_id: person.id, game: selectedGame });
            flow = null; people = null; outsiders = null; await launch(match.id);
          }, true), playerOptions(person));
        } else if (invited.has(key)) actions.append(node('span', 'Invited', 'bt-caption'));
        else actions.append(button('Invite', async () => {
          const sent = await inviteRPC('send', { user_id: person.id, game: selectedGame });
          invited.set(key, true);
          const sentLabel = safeHandle(sent.handle);
          status.textContent = 'Invite sent to ' + sentLabel + '. It waits for them until they join.';
          addMedal(status, sentLabel); render();
        }, true));
        row.append(who, actions); list.append(row);
      }
      box.append(list);
      if (!members) box.append(node('p', 'They can accept the invitation the next time they visit Bored.', 'bt-caption'));
    }
    host.append(box);
  }
  function valueText(m, seat) {
    const raw = m.state?.plays?.[seat];
    if (raw == null || raw === '') return '';
    const value = Number(raw);
    const unit = TOGETHER_GAMES[m.game]?.unit;
    if (!Number.isFinite(value)) return '';
    return value.toLocaleString('en-US') + (unit ? ' ' + unit : '');
  }
  // A duel has no shared board to show, so the row is the scoreboard: what you
  // sent, what you have to beat, and how it ended.
  function runLine(m, turn) {
    const mine = m.p1 === owner ? '1' : '2', theirs = mine === '1' ? '2' : '1';
    if (m.status === 'completed') {
      const head = m.winner === owner ? 'You won' : m.winner ? 'You lost' : 'Draw';
      const scores = [valueText(m, mine), valueText(m, theirs)].filter(Boolean);
      return head + (scores.length === 2 ? ' · ' + scores[0] + ' to ' + scores[1] : '');
    }
    // A submitted run leads provisionally until the opponent has played.
    // Never label it a final win or expose the score before both finish.
    if (valueText(m, mine) && !valueText(m, theirs)) return 'Leading for now · awaiting their run';
    if (valueText(m, theirs) && !valueText(m, mine)) return 'Opponent leading for now · your run';
    if (turn) return valueText(m, theirs) ? 'Your run · beat ' + valueText(m, theirs) : 'Your run';
    return valueText(m, mine) ? 'Their run · you sent ' + valueText(m, mine) : 'Their run';
  }
  // One game's own art, used by the hero, the starter tiles and the match
  // cards, so a game is identifiable before its name is read.
  function gamePreview(slug, className) {
    const host = node('span', undefined, className);
    host.setAttribute('aria-hidden', 'true');
    if (PREVIEWS[slug]) {
      const image = node('img');
      image.src = PREVIEWS[slug];
      image.alt = '';
      image.width = 384;
      image.height = 240;
      image.loading = 'lazy';
      image.decoding = 'async';
      host.append(image);
    } else {
      host.classList.add('bt-art-empty');
      host.append(node('span', (TOGETHER_GAMES[slug]?.name || slug).slice(0, 2).toUpperCase(), 'bt-art-mark'));
    }
    return host;
  }
  function matchRow(m, host) {
    const duel = m.mode === 'duel';
    const turn = myTurn(m);
    // Until the first turn is saved the opponent cannot see this game at all,
    // so the challenger's row has to say that instead of "Your turn".
    const unsent = turn && m.revealed_at == null;
    const done = m.status === 'completed';
    const row = node('article', undefined, 'bt-match-row bt-match-card' + (turn ? ' bt-ready' : '') + (done ? ' bt-finished' : ''));
    if (done) row.dataset.result = m.winner === owner ? 'won' : m.winner ? 'lost' : 'draw';
    row.dataset.matchId = m.id;
    const copy = node('div', undefined, 'bt-match-copy');
    // The state is a chip on the title line, so a card says whose move it is
    // before the sentence under it is read.
    const head = node('div', undefined, 'bt-match-head');
    head.append(node('h4', name(m.game)),
      node('span',
        done ? (m.winner === owner ? 'You won' : m.winner ? 'You lost' : 'Draw')
          : unsent ? 'Not sent' : turn ? 'Your turn' : 'Their turn',
        'bt-chip' + (turn ? ' bt-chip-turn' : '')));
    const opponentLabel = safeHandle(m.opponent?.handle || 'Former member');
    const opponentLine = node('p', 'with ' + opponentLabel, 'bt-opponent');
    addMedal(opponentLine, opponentLabel);
    copy.append(head, opponentLine);
    if (duel) copy.append(node('p', runLine(m, turn), 'bt-caption'));
    else if (unsent) copy.append(node('p', 'Unplayed games disappear after 7 days.', 'bt-caption'));
    const actions = node('div', undefined, 'bt-actions');
    if (m.status === 'active' && turn) actions.append(button(unsent ? 'Play first turn' : duel ? 'Play run' : 'Play turn', () => launch(m.id, null, m.game), true));
    // Watching the board you are waiting on is harmless in a turn game; a duel
    // has nothing to look at once your run is in.
    else if (m.status === 'active' && !duel) actions.append(button('Open', () => launch(m.id, null, m.game)));
    else if (m.status === 'completed') {
      // The result card may have been dismissed; the finished row keeps the replay.
      actions.append(button('Recap', () => void openRecap({ id: m.id,
        outcome: m.winner === owner ? 'won' : m.winner ? 'lost' : 'draw',
        game: name(m.game), who: safeHandle(m.opponent?.handle || '') })));
      actions.append(button('Rematch', async () => {
        // A rematch is played first too, so it usually opens straight away. If the
        // other player already started it, there is nothing to send.
        const next = await togetherRPC('rematch', { match_id: m.id, game: m.game });
        if (next.turn_user === owner) await launch(next.id, null, m.game);
        else status.textContent = 'They already started the rematch.';
      }));
    }
    actions.append(playerOptions({ id: m.p1 === owner ? m.p2 : m.p1, handle: m.opponent?.handle }, m.id));
    row.append(gamePreview(m.game, 'bt-match-art'), copy, actions);
    host.append(row);
  }
  // Who is in a live room, and what they are doing: the list says it all, so nobody has to open a game to look.
  function liveSeatLine(g, s) {
    const lobby = g.status === 'lobby';
    const state = lobby ? ({ invited: 'invited', joined: 'joined', ready: 'ready' }[s.state] || s.state)
      : s.controller === 'cpu' ? 'a CPU is playing' : s.online ? 'online' : 'away';
    const item = node('li', undefined, 'bt-live-seat' + (s.online ? ' bt-online' : ''));
    const seatLabel = safeHandle(s.handle || 'Player');
    const seatName = node('strong', seatLabel + (s.seat === g.me ? ' (you)' : ''));
    addMedal(seatName, seatLabel);
    item.append(node('span', s.online ? '\u25cf ' : '\u25cb ', 'bt-dot'),
      seatName, node('span', ' \u00b7 ' + state, 'bt-caption'));
    item.setAttribute('aria-label', seatLabel + ', ' + state);
    return item;
  }
  function liveRow(g, host) {
    const mine = mySeat(g), lobby = g.status === 'lobby', done = g.status === 'completed';
    const invitedMe = lobby && mine?.state === 'invited';
    const row = node('article', undefined, 'bt-match-row bt-match-card bt-live-row' + (invitedMe ? ' bt-ready' : '') + (done ? ' bt-finished' : ''));
    if (done) row.dataset.result = g.winner == null ? 'draw' : g.winner === g.me ? 'won' : 'lost';
    row.dataset.liveId = g.id;
    const copy = node('div', undefined, 'bt-match-copy');
    const head = node('div', undefined, 'bt-match-head');
    head.append(node('h4', name(g.game) + ' \u00b7 live'),
      node('span', lobby ? (invitedMe ? 'Invited' : 'Setting up') : done ? (g.winner == null ? 'Draw' : g.winner === g.me ? 'You won' : 'You lost') : 'Live', 'bt-chip' + (invitedMe ? ' bt-chip-turn' : '')));
    const players = node('ul', undefined, 'bt-live-seats');
    for (const s of g.seats || []) if (s.state !== 'left') players.append(liveSeatLine(g, s));
    const host0 = (g.seats || []).find(s => s.user === g.host);
    const winnerSeat = done && g.winner != null ? (g.seats || []).find(s => s.seat === g.winner) : null;
    const winnerLabel = winnerSeat?.handle ? safeHandle(winnerSeat.handle) : 'A CPU';
    const winner = done ? (g.winner == null ? 'Nobody won.' : winnerLabel + ' won.') : '';
    const hostLabel = host0?.handle ? safeHandle(host0.handle) : 'The host';
    const note = node('p', lobby ? (invitedMe ? hostLabel + ' invited you. Join the lobby.' : g.host === owner ? 'Waiting for everyone to be ready.' : 'The host starts the game once everyone is ready.')
      : done ? winner : 'Round ' + (g.round || 1) + (mine?.controller === 'cpu' && g.game === 'ashcrown' ? ' \u00b7 a CPU is playing your civ until you rejoin' : ''), 'bt-caption');
    if (lobby && invitedMe) addMedal(note, hostLabel);
    else if (done && winnerSeat?.handle) addMedal(note, winnerLabel);
    copy.append(head, players, note);
    const actions = node('div', undefined, 'bt-actions');
    const rejoin = !lobby && !done && (mine?.controller === 'cpu' || !mine?.online);
    actions.append(button(invitedMe ? 'Join' : lobby ? 'Open lobby' : done ? 'View' : rejoin ? 'Rejoin' : 'Open', () => launchLive(g.id), !done));
    row.append(gamePreview(g.game, 'bt-match-art'), copy, actions);
    host.append(row);
  }
  function dashboard() {
    const played = data.matches.filter(offered);
    const open = played.filter(m => m.status === 'active');
    const yours = open.filter(myTurn);
    const waiting = open.filter(m => !yours.includes(m));
    // Keep rematches close to the finished game, without a history page or records.
    const completed = played.filter(m => m.status === 'completed').slice(0, 3);

    const start = node('section', undefined, 'bt-start-panel');
    start.append(node('h3', 'Start a game'));
    if (!flow) {
      start.append(node('p', 'Choose a game to play with someone.', 'bt-caption'));
      const grid = node('div', undefined, 'bt-game-grid');
      grid.setAttribute('role', 'group');
      grid.setAttribute('aria-label', 'Choose a game');
      for (const slug of new Set([...Object.keys(TOGETHER_GAMES), ...Object.keys(TOGETHER_LIVE)])) {
        if (!(TOGETHER_ADAPTERS[slug] || TOGETHER_LIVE[slug])) continue;
        const game = TOGETHER_GAMES[slug] || { name: name(slug), preview: slug };
        const liveOnly = !TOGETHER_ADAPTERS[slug];
        const mode = liveOnly ? 'Live · 2–4 players'
          : TOGETHER_LIVE[slug] && !LIVE_FROM_GAME.has(slug) ? 'Turns or live'
          : game.mode === 'duel' ? 'One run each' : 'Take turns · 2 players';
        const option = node('button', undefined, 'bt-game-option');
        option.type = 'button';
        option.id = 'bt-game-' + slug;
        option.dataset.game = slug;
        option.append(gamePreview(game.preview || slug, 'bt-game-art'),
          node('span', game.name, 'bt-game-name'),
          node('span', mode, 'bt-game-mode'),
          node('span', game.blurb || 'Play together in a live room.', 'bt-game-description'));
        option.onclick = () => { void chooseGame(slug); };
        grid.append(option);
      }
      start.append(grid);
    } else {
      const chosen = node('div', undefined, 'bt-start-actions');
      chosen.classList.add('bt-selected-game');
      const details = node('div'); details.append(node('strong', name(selectedGame)), node('p', TOGETHER_GAMES[selectedGame]?.blurb || 'Live room · 2–4 players', 'bt-caption'));
      chosen.append(gamePreview(selectedGame, 'bt-selected-art'), details, button('Change game', clearPicker));
      start.append(chosen);
      picker(start);
    }
    const games = node('section'); games.id = 'bt-your-games'; games.append(node('h3', 'Your games'));
    if (!open.length && !liveGames.some(g => g.status === 'lobby' || g.status === 'active')) {
      games.append(node('p', completed.length || liveGames.some(g => g.status === 'completed') ? 'No games in progress.' : 'No games yet. Start one above.', 'bt-caption'));
    }
    // Ongoing games are separated by whose move it is; a finished game stays
    // nearby for a rematch but never leads the list.
    const group = (title, list, row = matchRow, priority = false) => {
      if (!list.length) return;
      const section = node('section', undefined, priority ? 'bt-turn-priority' : 'bt-match-group');
      section.append(node('h4', title, 'bt-group'));
      const grid = node('div', undefined, 'bt-match-grid');
      for (const match of list) row(match, grid);
      section.append(grid);
      games.append(section);
    };
    // Turns needing attention come first; the launcher stays above passive matches.
    const liveOpen = liveGames.filter(g => g.status === 'lobby' || g.status === 'active');
    group('Your turn \u00b7 ' + yours.length, yours, matchRow, true);
    if (open.length || liveOpen.length) games.append(start);
    group('Live now \u00b7 ' + liveOpen.length, liveOpen, liveRow);
    group('Waiting on them · ' + waiting.length, waiting);
    const finished = node('section', undefined, 'bt-finished-section');
    if (completed.length || liveGames.some(g => g.status === 'completed')) {
      finished.append(node('h3', 'Finished games'));
      const grid = node('div', undefined, 'bt-match-grid bt-finished-grid');
      for (const m of completed) matchRow(m, grid);
      for (const g of liveGames.filter(g => g.status === 'completed')) liveRow(g, grid);
      finished.append(grid);
    }
    if (open.length || liveOpen.length) content.append(games);
    else content.append(start, games);
    if (finished.children.length) content.append(finished);
    if (data.blocks?.length) {
      const blocked = node('details', undefined, 'bt-leave');
      blocked.append(node('summary', 'Blocked players (' + data.blocks.length + ')'));
      for (const person of data.blocks) {
        const row = node('div', undefined, 'bt-person');
        const blockedLabel = safeHandle(person.handle);
        const blockedName = node('strong', blockedLabel);
        addMedal(blockedName, blockedLabel);
        row.append(blockedName, button('Unblock', async () => {
          await togetherRPC('unblock', { user_id: person.id });
          clearPicker();
        }));
        blocked.append(row);
      }
      content.append(blocked);
    }
    // Leaving is the one account action that stays on the page: it belongs with
    // the list, not behind a second menu.
    const leave = node('details', undefined, 'bt-leave');
    leave.append(node('summary', 'Leave Bored Together'),
      node('p', 'Leaving takes you off the member list, cancels games you have not sent and forfeits the ones in progress.', 'bt-caption'),
      button('Confirm leave', () => togetherRPC('leave')));
    content.append(leave);
  }
  function render() {
    if (!visible) return;
    const active = document.activeElement, focus = active?.id, start = active?.selectionStart, end = active?.selectionEnd;
    content.replaceChildren();
    if (!owner || data?.enrolled === false) intro();
    else if (!data) content.append(node('p', 'Loading your games…'));
    else dashboard();
    if (focus) { const next = document.getElementById(focus); if (next) { next.focus({ preventScroll: true }); try { next.setSelectionRange(start, end); } catch {} } }
  }
  function open() {
    visible = true; pickerRequest++; flow = people = outsiders = null; peopleError = outsidersError = ''; document.body.classList.add('together-open');
    for (const el of document.querySelectorAll('#weekly,#favorites,#recent,#leaderboard,#library,.activity-notice')) el.hidden = true;
    root.hidden = false; $('#together-nav').setAttribute('aria-current', 'page');
    try { history.replaceState(null, '', '#together'); } catch {}
    window.dispatchEvent(new Event('bored:together-visible'));
    resetIdentity();
    // A non-member's tab is the list of invitations the account is carrying.
    if (hasIdentity() && data?.enrolled !== true) void loadInvites();
    render(); refresh(true); maybeShowResult(); root.scrollIntoView({ block: 'start' });
  }
  function close() {
    visible = false; pickerRequest++; flow = people = outsiders = null; root.hidden = true;
    document.getElementById('together-recap')?.remove();
    if (resultDialog?.open) dialogClose(resultDialog);
    document.body.classList.remove('together-open'); $('#together-nav').removeAttribute('aria-current');
    for (const el of document.querySelectorAll('#recent,#leaderboard,#library,.activity-notice')) el.hidden = false;
  }
  $('#together-notice-open')?.addEventListener('click', () => open());
  $('#together-notice-close')?.addEventListener('click', () => {
    noticeDismissed = (data?.enrolled ? data.matches : [])
      .filter(m => offered(m) && myTurn(m)).map(m => m.id).sort().join(',');
    $('#together-notice').hidden = true;
  });
  $('#together-nav').onclick = e => { e.preventDefault(); open(); };
  $('#together-home-link').onclick = e => { e.preventDefault(); open(); };
  $('#together-back').onclick = () => { close(); try { history.replaceState(null, '', '#library'); } catch {} $('#library').scrollIntoView(); };
  for (const link of document.querySelectorAll('.site-nav a:not(#together-nav)')) link.addEventListener('click', close);
  // The notice belongs to the site, not to a game: it shows on the first page
  // load, and again when a different account signs in. The account UI dispatches
  // bored:identity on every repaint, so this remembers which account the list was
  // last read for instead of asking the server again on each of them.
  let inviteCheckedFor;
  function scheduleInviteCheck() {
    const who = hasIdentity() ? getSession()?.user?.id : null;
    if (who === inviteCheckedFor) return;
    inviteCheckedFor = who;
    setTimeout(checkInvites, 400);
  }
  window.addEventListener('bored:identity', () => {
    const previous = owner;
    resetIdentity();
    if (previous !== owner) refresh(true);
    scheduleInviteCheck();
  });
  window.addEventListener('bored:together-open', async event => {
    const slug = event.detail?.game;
    open();
    const stamp = generation;
    if (!data) await refresh(true);
    if (stamp === generation && visible && data?.enrolled && TOGETHER_ADAPTERS[slug]) void chooseGame(slug);
  });
  window.addEventListener('focus', () => refresh());
  window.addEventListener('online', () => refresh(true));
  window.addEventListener('hashchange', () => { if (location.hash === '#together') open(); else close(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  // Preserve quick updates while Together is open; outside it, a 90-second
  // badge refresh costs far fewer Auth and database requests on the Free tier.
  setInterval(() => { if (!document.hidden && hasIdentity()) refresh(); }, 15000);
  resetIdentity(); refresh(); if (location.hash === '#together') open();
  return { open, close, refresh, checkInvites, openLive: id => launchLive(id, true) };
}
