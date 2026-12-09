/* the public track boards.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $ } from './00-core.js';
import { dailyRecord, dailyStreak, persist, saved, seedDate } from './01-store.js';
import { applySky } from './03-renderer.js';
import { buildTrack } from './08-build.js';
import { CAMPAIGN, CHAPTERS, careerPoints, medalPoints, medalTimes } from './09-campaign.js';
import { makeCar } from './12-car.js';
import { car, isCustom, loadRace, race, rebuildRender, setRace, world } from './14-race.js';
import { camera } from './15-view.js';
import { RANK, clock, el, goldCount, inviteName, medalName, mode, paintMedals, paused, setMode, setPaused, setScreens } from './16-ui.js';
import { DEFAULT_TRACK_NAME, cleanTrackName, decodeTrackCode, editor, editorValidation, encodeTrackCode, refreshCustomList, refreshEditor, startCustomTrack, validateCustom } from './17-editor.js';

/* ── public tracks ──────────────────────────────────────────────────────────
   The hub owns the account and the network, so the game asks it for the public
   list and for a post over the channel it injects, and never sees a token. A
   bare copy of this document (the browser suite, a saved page) has no hub and
   says so instead of failing. A posted track is only a code: driving one decodes
   and validates it like any custom course, and it is never a campaign run. */
let publicTracks = null, publicBusy = false, publicNote = '';
function tracksAPI() {
  const api = typeof window === 'undefined' ? null : window.__boredTracks;
  return api && typeof api.call === 'function' ? api : null;
}
function publicStatus(text, invalid) {
  publicNote = text || '';
  const note = $('menuPublicNote');
  if (!note) return;
  note.textContent = publicNote;
  note.className = 'note' + (invalid ? ' invalid' : '');
}
function setPublicTracks(next) { publicTracks = next; }
let openTrackBoard = null;
function hideTrackBoard() {
  if (openTrackBoard) openTrackBoard.classList.remove('open');
  openTrackBoard = null;
}
// Put the box by the pointer, flipped back over the cursor near an edge.
function placeTrackBoard(board, clientX, clientY) {
  board.classList.add('open');
  openTrackBoard = board;
  const box = board.getBoundingClientRect ? board.getBoundingClientRect() : null;
  const width = box && box.width ? box.width : 170;
  const height = box && box.height ? box.height : 96;
  const viewWidth = (typeof window !== 'undefined' && window.innerWidth) || 1024;
  const viewHeight = (typeof window !== 'undefined' && window.innerHeight) || 768;
  const pointerX = clientX || 0, pointerY = clientY || 0;
  let x = pointerX + 14, y = pointerY + 16;
  if (x + width > viewWidth - 8) x = Math.max(8, pointerX - width - 12);
  if (y + height > viewHeight - 8) y = Math.max(8, pointerY - height - 12);
  board.style.left = Math.round(x) + 'px';
  board.style.top = Math.round(y) + 'px';
}
function renderPublicList(rows) {
  openTrackBoard = null;
  const tab = $('menuPublicTab');
  if (tab) tab.textContent = 'Public tracks' + (rows.length ? ' · ' + rows.length : '');
  const list = $('publicTrackList');
  if (!list) return;
  list.replaceChildren();
  if (!rows.length) {
    const empty = el('li');
    empty.appendChild(el('span', 'empty', publicNote || 'No public tracks yet.'));
    list.appendChild(empty);
    return;
  }
  rows.forEach(row => {
    const li = el('li');
    const byline = el('span', '', row.name + ' · ');
    byline.appendChild(inviteName(row.handle, row.tier));
    li.appendChild(byline);
    // The board for this course: the leader in the row, the rest of the top
    // four in a panel under it, opened by hover or by focusing the row's
    // buttons. A title bubble cannot carry a board and gets clipped here.
    const times = (Array.isArray(row.best) ? row.best : [])
      .filter(entry => entry && Number.isFinite(Number(entry.ms)));
    const leader = times[0] || null;
    const time = el('span', 'time', leader ? timeLabel(leader) : '—');
    if (leader) time.setAttribute('aria-label', 'Best: ' + timeLabel(leader));
    li.appendChild(time);
    let board = null;
    if (times.length > 1) {
      board = el('div', 'track-board');
      board.setAttribute('role', 'group');
      board.setAttribute('aria-label', nextTimesLabel(times));
      board.appendChild(el('span', 'track-board-head',
        'Top ' + Math.min(times.length, 4) + ' · ' + row.name));
      times.slice(0, 4).forEach((entry, index) => {
        const line = el('div', 'track-board-row');
        const boardName = el('span', 'track-board-name');
        boardName.appendChild(inviteName(entry.handle || 'Bored player', entry.tier));
        line.append(el('span', '', String(index + 1)),
          boardName,
          el('span', 'track-board-value', clock(entry.ms)));
        board.appendChild(line);
      });
    }
    const drive = el('button', 'quiet', 'Drive');
    drive.type = 'button';
    // A row still waiting on its post has no real id yet; its run could not be
    // reported to the right course, so it becomes drivable when the id lands.
    if (row.pending) {
      drive.disabled = true;
      drive.title = 'Waiting for the post to be confirmed.';
      drive.setAttribute('aria-label', 'Drive ' + row.name + ' once the post is confirmed');
    }
    drive.addEventListener('click', () => drivePublic(row));
    li.appendChild(drive);
    if (row.mine && !row.pending) {
      const remove = el('button', 'quiet', 'Delete');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Delete ' + row.name + ' from the public list');
      // Two clicks rather than window.confirm: Google Sites embeds may block modals.
      remove.addEventListener('click', () => {
        if (remove.textContent !== 'Confirm?') { remove.textContent = 'Confirm?'; return; }
        void deletePublicTrack(row, remove);
      });
      li.appendChild(remove);
    }
    // The board follows the pointer as a small box, and sits under the row for
    // keyboard focus, where there is no pointer to follow.
    if (board) {
      li.addEventListener('pointerenter', event => placeTrackBoard(board, event.clientX, event.clientY));
      li.addEventListener('pointermove', event => placeTrackBoard(board, event.clientX, event.clientY));
      li.addEventListener('pointerleave', hideTrackBoard);
      li.addEventListener('focusin', () => {
        const box = li.getBoundingClientRect ? li.getBoundingClientRect() : null;
        placeTrackBoard(board, box ? box.right - 10 : 0, box ? box.top + 8 : 0);
      });
      li.addEventListener('focusout', hideTrackBoard);
      li.appendChild(board);
    }
    list.appendChild(li);
  });
}
async function refreshPublicList() {
  const api = tracksAPI();
  if (!api) {
    publicTracks = [];
    renderPublicList([]);
    publicStatus('Public tracks are shared through Bored: open the game from the arcade.');
    return;
  }
  if (publicBusy) return;
  publicBusy = true;
  // Stale-while-revalidate: a list already on screen stays there while the
  // fresh one is fetched, so coming back to the tab after a post or a run does
  // not blank the shelf for a round trip.
  const shown = Array.isArray(publicTracks);
  if (shown) { renderPublicList(publicTracks); publicStatus('Updating…'); }
  else publicStatus('Loading public tracks…');
  try {
    const result = await api.call('list');
    const rows = Array.isArray(result && result.tracks) ? result.tracks : [];
    publicTracks = rows.filter(row => row && typeof row.code === 'string' && row.name);
    publicStatus(publicTracks.length ? '' : 'Nothing shared yet. Post the first from the editor.');
    renderPublicList(publicTracks);
  } catch (error) {
    // With rows on screen the old list is better than nothing; left unset only
    // when there is nothing to show, so the tab (or Reload) tries again.
    if (!shown) { publicTracks = null; renderPublicList([]); }
    publicStatus(error.message || 'Public tracks are out of reach. Try again shortly.', true);
  } finally { publicBusy = false; }
}
function drivePublic(row) {
  let blocks;
  try { blocks = decodeTrackCode(row.code); }
  catch (error) { publicStatus(error.message, true); return false; }
  const validation = validateCustom(blocks);
  if (!validation.ok) { publicStatus(validation.error, true); return false; }
  return startCustomTrack({ name: row.name, blocks }, row.id);
}
// Everything that remembered a public identity, so an optimistic delete can be
// undone if the server refuses it.
function publishedPointers(id) {
  const records = [];
  if (Array.isArray(saved.custom)) {
    for (const record of saved.custom) {
      if (record && record.posted && record.posted.id === id) records.push({ record, posted: record.posted });
    }
  }
  return { records, editorPosted: editor.posted && editor.posted.id === id ? editor.posted : null };
}
function forgetPublished(id) {
  let touched = false;
  if (Array.isArray(saved.custom)) {
    saved.custom.forEach(record => {
      if (record && record.posted && record.posted.id === id) { delete record.posted; touched = true; }
    });
    if (touched) persist('custom');
  }
  if (editor.posted && editor.posted.id === id) editor.posted = null;
}
// Only the author may delete, which the server enforces; this also lets a saved
// copy of the course post again instead of believing it is still published.
async function deletePublicTrack(row, button) {
  const api = tracksAPI();
  if (!api) { publicStatus('Removing a track needs Bored: open the game from the arcade.', true); return false; }
  if (!row || !row.id) { publicStatus('That track is not shared.', true); return false; }
  if (button) button.disabled = true;
  // The row leaves now. The function stays the authority, but the two-click
  // delete should not then wait a round trip before the shelf agrees.
  const before = Array.isArray(publicTracks) ? publicTracks.slice() : null;
  const pointers = publishedPointers(row.id);
  forgetPublished(row.id);
  if (before) {
    publicTracks = before.filter(entry => entry.id !== row.id);
    renderPublicList(publicTracks);
  }
  publicStatus('Removed · ' + row.name + ' is no longer in the public list.');
  paintPostButton();
  try {
    await api.call('remove', { id: row.id });
    return true;
  } catch (error) {
    // Nothing was removed: put the row and its local pointers back exactly.
    if (before) { publicTracks = before; renderPublicList(before); }
    pointers.records.forEach(({ record, posted }) => { record.posted = posted; });
    if (pointers.records.length) persist('custom');
    if (pointers.editorPosted) editor.posted = pointers.editorPosted;
    if (button) button.disabled = false;
    publicStatus(error.message || 'That track could not be removed.', true);
    paintPostButton();
    return false;
  }
}
function postedVersion() {
  return editor.posted && typeof editor.posted.code === 'string' ? editor.posted : null;
}
// What the post button can do right now. A track needs a name of its own, a
// complete road, and something that is not already the published version.
function postState(validation) {
  const checked = validation || editorValidation || validateCustom(editor.blocks);
  const name = cleanTrackName($('editorName').value);
  const code = checked.ok ? encodeTrackCode(editor.blocks) : '';
  const posted = postedVersion();
  const named = name.toLowerCase() !== DEFAULT_TRACK_NAME.toLowerCase();
  const changed = !!code && (!posted || code !== posted.code);
  return { validation: checked, name, code, posted, named, changed,
    blocked: !checked.ok || !code || !named || !changed };
}
// One button, three jobs: publish, republish an edited track, or nothing at all
// while what is in the editor is already the published version.
function paintPostButton(validation) {
  const button = $('editorPost');
  if (!button) return;
  const state = postState(validation);
  // The name is asked for by the popup, so its placeholder keeps the button
  // pressable; an unfinished road or an unchanged track still cannot post.
  button.disabled = !state.validation.ok || !state.code || (!!state.posted && !state.changed);
  button.textContent = state.posted && state.changed ? 'Repost changes' : 'Post for others';
  const hint = !state.named ? 'Name the track, then it can be posted.'
    : state.posted && !state.changed ? 'This version is already posted.'
      : state.posted ? 'Post the edited track again.' : 'Share this track in the public list.';
  button.title = hint;
  button.setAttribute('aria-label', hint);
}
// Posting is the one moment a track needs a name of its own, because the public
// list is read by name. The placeholder opens the field instead of a dead button.
function openNamePopup() {
  const popup = $('namePopup');
  if (!popup) return false;
  const current = cleanTrackName($('editorName').value);
  const input = $('namePopupInput');
  input.value = current.toLowerCase() === DEFAULT_TRACK_NAME.toLowerCase() ? '' : current;
  $('namePopupNote').textContent = '';
  popup.hidden = false;
  input.focus();
  if (input.select) input.select();
  return true;
}
function closeNamePopup() {
  const popup = $('namePopup');
  if (popup) popup.hidden = true;
}
function submitNamePopup() {
  const value = cleanTrackName($('namePopupInput').value);
  if (!value || value.toLowerCase() === DEFAULT_TRACK_NAME.toLowerCase()) {
    $('namePopupNote').textContent = 'Give the track a name people can pick out of the list.';
    $('namePopupInput').focus();
    return false;
  }
  $('editorName').value = value;
  editor.name = value;
  closeNamePopup();
  paintPostButton();
  void postPublicTrack();
  return true;
}
const timeLabel = entry => String(entry.handle || 'Bored player') + ' ' + clock(entry.ms);
// The row carries the leader; hovering it lists the next three.
function nextTimesLabel(times) {
  const next = (Array.isArray(times) ? times : []).slice(1, 4)
    .filter(entry => entry && Number.isFinite(Number(entry.ms)));
  return next.length
    ? next.map((entry, i) => (i + 2) + '. ' + timeLabel(entry)).join('\n')
    : 'Only time on this course so far.';
}
// A finished public course reports its time to that course's board. The board is
// a bonus: a failure leaves the local best alone and says nothing over a result.
const courseTimes = row => ((row && Array.isArray(row.best) ? row.best : [])
  .filter(entry => entry && Number.isFinite(Number(entry.ms)))).slice(0, 4)
  .map(entry => ({ handle: String(entry.handle || 'Bored player'),
    tier: entry.tier, ms: Math.round(Number(entry.ms)) }));
// The times this device already knows for a course, with the lap it just drove
// slotted in. The server is asked in the background; the result screen is not
// made to wait for a list read before it can show a time.
function localCourseTimes(track, ms) {
  const row = (Array.isArray(publicTracks) ? publicTracks : []).find(entry => entry.id === track);
  // One "You" per board: a second lap replaces the old local time.
  const times = courseTimes(row).filter(entry => entry.handle !== 'You');
  times.push({ handle: 'You', tier: null, ms: Math.round(ms) });
  times.sort((a, b) => a.ms - b.ms);
  return times.slice(0, 4);
}
function rememberRun(track, ms) {
  if (!Array.isArray(publicTracks)) return;
  publicTracks = publicTracks.map(row => {
    if (!row || row.id !== track) return row;
    const times = courseTimes(row).filter(entry => entry.handle !== 'You');
    times.push({ handle: 'You', tier: null, ms: Math.round(ms) });
    times.sort((a, b) => a.ms - b.ms);
    return { ...row, best: times.slice(0, 4) };
  });
}
function paintRunTimes(track, times) {
  // The player may have left the result screen while the list was out.
  if (race.state !== 'finished' || !current || current.publicTrack !== track) return;
  const board = $('resBoard');
  if (!board || !isCustom()) return;
  board.replaceChildren();
  board.hidden = !times.length;
  if (!times.length) return;
  board.appendChild(el('span', 'courseHead', 'Course board · top ' + times.length));
  times.forEach((entry, index) => {
    const line = el('span', 'courseRow');
    const courseName = el('i', '');
    courseName.appendChild(inviteName(entry.handle || 'Bored player', entry.tier));
    line.append(el('b', '', String(index + 1)),
      courseName,
      el('span', 'courseTime', clock(entry.ms)));
    board.appendChild(line);
  });
}
let courseBoardSeq = 0;
async function postPublicRun(track, ms) {
  const api = tracksAPI();
  if (!api) return;
  // Paint the lap just driven first: the course board belongs to the result
  // screen, not to the network.
  const times = localCourseTimes(track, ms);
  rememberRun(track, ms);
  paintRunTimes(track, times);
  try { await api.call('run', { track, ms }); }
  catch (error) { /* the run is still saved on this device */ }
  await paintCourseBoard(track, times);
}
// The board for the course you just drove. It is read after the run is
// reported, because that run may have just changed it; signed out, the public
// times still arrive. A failure leaves the times already painted alone.
async function paintCourseBoard(track, known = []) {
  const api = tracksAPI();
  if (!api) return;
  const seq = ++courseBoardSeq;
  let rows = [];
  try {
    const data = await api.call('list');
    rows = Array.isArray(data && data.tracks) ? data.tracks : [];
  } catch (error) { return; }
  // A newer board owns the screen now.
  if (seq !== courseBoardSeq) return;
  const row = rows.find(entry => entry && entry.id === track);
  // The list can hold no times for this course: it may be brand new, or this
  // device may be signed out and the lap was never posted. Keep the local lap
  // the screen already shows instead of blanking the board over an empty list.
  const times = courseTimes(row);
  for (const entry of (Array.isArray(known) ? known : [])) {
    if (entry.handle === 'You' && !times.some(other => other.ms === entry.ms)) times.push(entry);
  }
  times.sort((a, b) => a.ms - b.ms);
  paintRunTimes(track, times.slice(0, 4));
}
async function postPublicTrack() {
  const validation = refreshEditor();
  const state = postState(validation);
  const note = $('editorStatus');
  if (!state.named) { openNamePopup(); return false; }
  if (!validation.ok) return false;
  const api = tracksAPI();
  if (!api) {
    note.className = 'note invalid';
    note.textContent = 'Posting needs Bored: open the game from the arcade.';
    return false;
  }
  if (state.posted && !state.changed) {
    note.className = 'note';
    note.textContent = 'This version is already posted.';
    return false;
  }
  const button = $('editorPost');
  if (button) button.disabled = true;
  note.className = 'note';
  note.textContent = state.posted ? 'Reposting…' : 'Posting…';
  const before = Array.isArray(publicTracks) ? publicTracks.slice() : null;
  const previousSlot = Number.isInteger(editor.slot) && saved.custom[editor.slot]
    ? saved.custom[editor.slot].posted || null : null;
  try {
    const who = await api.call('status');
    if (!who || !who.signedIn) {
      note.className = 'note invalid';
      note.textContent = 'Sign in to Bored to post a track.';
      return false;
    }
    // Draw the posted row from the code already in the editor, then let the
    // write finish behind it. A refusal below puts the list and the button
    // back and reports the server's reason, so the optimistic row can never
    // outlive a rejected post.
    const provisional = {
      id: 'pending-' + Date.now().toString(36),
      name: state.name,
      handle: String(who.handle || 'You'),
      tier: null,
      code: state.code,
      at: Math.floor(Date.now() / 1000),
      best: [], mine: true, pending: true
    };
    if (before) {
      const replacing = state.posted && state.posted.id
        ? before.findIndex(entry => entry.id === state.posted.id) : -1;
      publicTracks = replacing >= 0
        ? before.map((entry, index) => index === replacing
          ? { ...entry, name: state.name, code: state.code, pending: true } : entry)
        : [...before, provisional];
      renderPublicList(publicTracks);
    }
    editor.name = state.name;
    $('editorName').value = state.name;
    editor.posted = { id: provisional.id, code: state.code };
    if (Number.isInteger(editor.slot) && saved.custom[editor.slot]) {
      saved.custom[editor.slot].posted = { id: provisional.id, code: state.code };
      persist('custom');
    }
    note.className = 'note';
    note.textContent = (state.posted ? 'Reposted · ' : 'Posted · ') +
      'other players can drive ' + state.name + ' from the public list.';
    paintPostButton();
    const result = await api.call('post', { name: state.name, code: state.code,
      id: state.posted ? state.posted.id : null });
    const postedId = result && result.id ? String(result.id) : provisional.id;
    // Swap the provisional identity for the one the server assigned, so Drive,
    // Repost and Delete all point at the real row from here on.
    editor.posted = { id: postedId, code: state.code };
    if (Number.isInteger(editor.slot) && saved.custom[editor.slot]) {
      saved.custom[editor.slot].posted = { id: postedId, code: state.code };
      persist('custom');
    }
    if (Array.isArray(publicTracks)) {
      publicTracks = publicTracks.map(entry => entry.pending
        ? { ...entry, id: postedId, pending: false } : entry);
      renderPublicList(publicTracks);
    }
    return true;
  } catch (error) {
    if (before) { publicTracks = before; renderPublicList(before); }
    editor.posted = state.posted;
    if (Number.isInteger(editor.slot) && saved.custom[editor.slot]) {
      if (previousSlot) saved.custom[editor.slot].posted = previousSlot;
      else delete saved.custom[editor.slot].posted;
      persist('custom');
    }
    note.className = 'note invalid';
    note.textContent = error.message || 'The track could not be posted.';
    return false;
  } finally { paintPostButton(); }
}

let menuLibraryTab = 'campaign';
// Which chapter the campaign panel has open. The rail on the left picks it; a
// fresh session opens on the first chapter that still has an unmedalled course,
// so a player coming back is put where they left off instead of at course one.
let menuChapter = null;
function firstOpenChapter() {
  const open = CAMPAIGN.find(entry => !saved.medals[entry.id]);
  return open ? (open.chapter | 0) : Math.max(0, CHAPTERS.length - 1);
}
function refreshChapterRail(storedMedals) {
  const rail = $('chapterRail');
  if (!rail) return;
  rail.replaceChildren();
  CHAPTERS.forEach((meta, chapter) => {
    const courses = CAMPAIGN.filter(entry => (entry.chapter | 0) === chapter);
    const points = courses.reduce((total, entry) => total + medalPoints(storedMedals[entry.id]), 0);
    const button = el('button');
    button.type = 'button';
    button.className = chapter === menuChapter ? 'active' : '';
    button.setAttribute('aria-pressed', String(chapter === menuChapter));
    button.appendChild(el('b', '', String(chapter + 1)));
    const label = el('span');
    label.appendChild(el('strong', '', meta.name));
    label.appendChild(el('span', 'note', meta.note));
    button.appendChild(label);
    button.appendChild(el('i', '', points + '/' + courses.length * 4));
    button.addEventListener('click', () => { menuChapter = chapter; refreshMenu(); });
    rail.appendChild(button);
  });
}
function showMenuLibrary(tab) {
  menuLibraryTab = tab === 'custom' || tab === 'public' ? tab : 'campaign';
  const panels = { campaign: 'menuCampaignPanel', custom: 'menuCustomPanel', public: 'menuPublicPanel' };
  const tabs = { campaign: 'menuCampaignTab', custom: 'menuCustomTab', public: 'menuPublicTab' };
  for (const key of Object.keys(panels)) {
    const on = key === menuLibraryTab;
    $(panels[key]).hidden = !on;
    const button = $(tabs[key]);
    if (!button) continue;
    button.className = on ? 'active' : 'quiet';
    button.setAttribute('aria-pressed', String(on));
  }
}
function refreshMenu() {
  const storedMedals = saved.medals;
  $('menuCampaignTab').textContent = 'Campaign · ' + CAMPAIGN.length;
  const bests = saved.best;
  refreshCustomList();
  showMenuLibrary(menuLibraryTab);
  if (menuLibraryTab === 'public' && !publicTracks && !publicBusy) void refreshPublicList();
  if (menuChapter === null) menuChapter = firstOpenChapter();
  refreshChapterRail(storedMedals);
  const list = $('trackList');
  list.replaceChildren();
  // Only the open chapter is listed: the rail already says which five, so the
  // panel is never a scroll through twenty-five names to reach course nineteen.
  CAMPAIGN.forEach((entry, index) => {
    if ((entry.chapter | 0) !== menuChapter) return;
    const li = el('li');
    const button = el('button');
    button.type = 'button';
    button.appendChild(el('span', 'no', String(index + 1).padStart(2, '0')));
    button.appendChild(el('span', '', entry.name + (entry.open ? ' · open' : '') + (entry.ice ? ' · ice' : '')));
    const dots = el('span', 'med');
    const rank = RANK[storedMedals[entry.id]] || 0;
    ['bronze', 'silver', 'gold'].forEach((medal, slot) => dots.appendChild(el('i', rank >= slot + 1 ? medal : '')));
    button.appendChild(dots);
    button.appendChild(el('span', 'time', bests[entry.id] ? clock(bests[entry.id].ms) : '—'));
    button.addEventListener('click', () => startCampaign(index));
    li.appendChild(button);
    list.appendChild(li);
  });

  const golds = goldCount();
  const points = careerPoints();
  $('menuNote').textContent = points + ' point' + (points === 1 ? '' : 's') + ' · ' +
    golds + ' gold medal' + (golds === 1 ? '' : 's') + ' · ' +
    Object.keys(bests).length + ' personal best' + (Object.keys(bests).length === 1 ? '' : 's');

  // The daily gets its own line: the ribbon is new every morning, and a streak
  // is the only thing about it that survives the night.
  const note = $('dailyNote');
  if (note) {
    const today = dailyRecord(seedDate());
    const streak = dailyStreak();
    const tail = streak.current > 1 ? ' · ' + streak.current + '-day streak' : '';
    note.textContent = today
      ? 'today ' + clock(today.ms) + ' · ' + medalName(today.medal).toLowerCase() + tail
      : 'today\u2019s ribbon is unrun' + (streak.current ? ' · keep a ' + streak.current + '-day streak alive' : '');
  }
}

function showResult(isBest, ms) {
  $('resTitle').textContent = isBest ? 'New personal best' : 'Track clear';
  $('resTrack').textContent = world.name + ' · ' + world.blocks.length + ' blocks' +
    (world.open ? ' · no walls' : '') + (isCustom() ? ' · custom time trial' : ' · ' + careerPoints() + ' pts career');
  $('resTime').textContent = clock(ms);
  $('resMedal').textContent = isCustom() ? 'Custom time trial' :
    medalName(race.medal) + (race.medal ? ' · +' + medalPoints(race.medal) : '');
  $('resDot').className = 'dot ' + (race.medal || '');
  // A saved best can be missing on a slower run: a layout change prunes the
  // old record, and the result screen must not read through it.
  $('resBest').textContent = isBest
    ? 'Ghost saved for this track.'
    : race.best
      ? 'Best ' + clock(race.best.ms) + ' · ' + (race.ghostOn ? 'ghost on' : 'ghost off')
      : 'Best on this layout is still unset.';
  // The crowd arrives after the result is already on screen; clear the last
  // race's numbers first so nothing stale is read as this run's.
  $('resCrowd').hidden = true;
  $('resDist').hidden = true;
  $('resRival').hidden = true;
  $('resRivalBtn').hidden = true;
  if (race.rival && world.id === 'daily') {
    $('resRival').hidden = false;
    $('resRival').textContent = 'RIVAL · ' + clock(race.rival.ms) + ' · fastest today';
    $('resRivalBtn').hidden = false;
  }
  const board = $('resBoard');
  board.replaceChildren();
  board.className = 'medalTable';
  if (isCustom()) {
    // A course from the public list has a board of its own; a local draft has
    // none to show.
    // The rows arrive after this run has been reported, so the board starts
    // hidden and paintCourseBoard() fills it in.
    board.classList.add('courseBoard');
    board.hidden = true;
  } else {
    board.hidden = false;
    for (const medal of medalTimes(world.author)) {
      const cell = el('span');
      cell.appendChild(el('b', '', clock(medal.ms)));
      cell.appendChild(el('i', '', medal.name));
      board.appendChild(cell);
    }
  }
  setScreens();
  refreshMenu();
}

function openMenu() {
  setMode('menu');
  setPaused(false);
  race.state = 'menu';
  // A campaign course is still built so the medal rail, the snapshot and the
  // hub hand-off keep a valid world, but the menu is drawn as paper and the
  // frame loop skips the camera while it is up, so none of it is on screen.
  const entry = CAMPAIGN[0];
  applySky(0);
  const menuWorld = buildTrack(entry.blocks, entry);
  setRace(menuWorld, makeCar(menuWorld.spawn), { kind: 'campaign', index: 0, track: menuWorld });
  rebuildRender();
  camera.init = false;
  $('barTrack').textContent = 'choose a mode';
  refreshMenu();
  setScreens();
  paintMedals();
}

function startCampaign(index) {
  setMode('race');
  setPaused(false);
  loadRace('campaign', index);
  setScreens();
}
function startDaily() {
  setMode('race');
  setPaused(false);
  loadRace('daily');
  setScreens();
}
function startFreeplay(seed) {
  setMode('race');
  setPaused(false);
  const value = Number.isFinite(seed) ? seed : ((Math.random() * 0xFFFFFFFF) >>> 0);
  loadRace('freeplay', value);
  setScreens();
}
function restartRace() {
  if (current.kind === 'campaign') loadRace('campaign', current.index);
  else if (current.kind === 'freeplay') loadRace('freeplay', current.seed);
  else if (current.kind === 'custom') loadRace('custom', Object.assign({}, current.draft, { publicTrack: current.publicTrack }));
  else loadRace('daily');
  setPaused(false);
  setScreens();
}
function togglePause() {
  if (mode !== 'race' || race.state === 'finished') return;
  setPaused(!paused);
  $('pauseTrack').textContent = world.name + ' · ' + clock(race.t * 1000);
  setScreens();
}


// The hub may pause solo play while chat takes keyboard focus. Never toggle an already-paused run.
window.__boredPauseForChat = () => { if (!(mode === "race" && race.state !== "finished" && !paused)) return false; togglePause(); return true; };

// ── exports
export { closeNamePopup, deletePublicTrack, drivePublic, hideTrackBoard, nextTimesLabel, openMenu, openNamePopup, paintPostButton, placeTrackBoard, postPublicRun, postPublicTrack, postState, publicTracks, refreshMenu, refreshPublicList, renderPublicList, restartRace, setPublicTracks, showMenuLibrary, showResult, startCampaign, startDaily, startFreeplay, submitNamePopup, timeLabel, togglePause };
