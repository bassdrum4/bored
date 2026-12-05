import { backendReady, getSession } from './backend.js';
import { sendFeedback, feedbackErrorMessage, getOwnFeedback, getFeedbackRoadmap, FEEDBACK_STATES } from './feedback.js';
export function createFeedbackUI({ onSent = () => {} } = {}) {
const $ = selector => document.querySelector(selector);
/* ── Feedback ─────────────────────────────────────────────────────────────── */

let feedbackBusy = false;
let feedbackGame = null;
const generalBlurb = $('#feedback-blurb').textContent;

function openFeedbackDialog(game = null) {
  if (!backendReady()) return;
  const dialog = $('#feedback-dialog');
  feedbackGame = game?.slug || null;
  $('#feedback-blurb').textContent = feedbackGame
    ? `Feedback about ${game.title || feedbackGame}. Found a bug or have an idea? Tell me.`
    : generalBlurb;
  $('#feedback-status').textContent = '';
  $('#feedback-email').value = getSession()?.user?.email || '';
  if (!dialog.open) {
    if (dialog.showModal) dialog.showModal();
    else dialog.setAttribute('open', '');
  }
  setTimeout(() => $('#feedback-text').focus(), 40);
}

function closeFeedbackDialog() {
  const dialog = $('#feedback-dialog');
  if (dialog.close) dialog.close();
  else dialog.removeAttribute('open');
  feedbackGame = null;
}

async function submitFeedback(event) {
  event.preventDefault();
  if (feedbackBusy) return;
  const message = $('#feedback-text').value.trim();
  const email = $('#feedback-email').value.trim();
  const status = $('#feedback-status');
  if (message.length < 4) { status.textContent = 'Give me a little more to go on.'; return; }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { status.textContent = 'That email does not look right.'; return; }
  feedbackBusy = true;
  $('#feedback-submit').disabled = true;
  status.textContent = 'Sending…';
  try {
    const submittedGame = feedbackGame;
    await sendFeedback({ message, email, game: submittedGame });
    $('#feedback-text').value = '';
    closeFeedbackDialog();
    if (submittedGame) onSent(submittedGame);
    if (!$('#feedback').hidden) void renderFeedbackPage();
  } catch (err) {
    status.textContent = feedbackErrorMessage(err);
  } finally {
    feedbackBusy = false;
    $('#feedback-submit').disabled = false;
  }
}

let pageEpoch = 0, pageBusy = false;
function node(tag, text, className) {
  const n = document.createElement(tag); n.textContent = text;
  if (className) n.className = className;
  return n;
}
function feedbackCard(row, publicRow = false) {
  const card = node('article', '', 'feedback-card');
  const head = node('div', '', 'feedback-card-head');
  head.append(node('span', FEEDBACK_STATES[row.status] || 'Submitted', 'feedback-state'));
  const date = new Date(publicRow ? row.updated_at : row.created_at);
  if (Number.isFinite(date.getTime())) head.append(node('time', date.toLocaleDateString(), 'feedback-meta'));
  card.append(head, node('p', publicRow ? row.title : row.body || '', 'feedback-message'));
  if (!publicRow && row.game) card.append(node('p', 'Game: ' + row.game, 'feedback-meta'));
  if (!publicRow && row.status_note) card.append(node('p', 'Bored team: ' + row.status_note, 'feedback-reply'));
  return card;
}
async function renderFeedbackPage() {
  const epoch = ++pageEpoch, user = getSession()?.user?.id || null;
  const history = $('#feedback-history'), roadmap = $('#feedback-roadmap');
  $('#feedback-page-email').value = getSession()?.user?.email || '';
  $('#feedback-history-note').textContent = user ? 'Only you and the Bored team can see your submissions.' : 'Guest history is saved on this browser. Sign in for synced history and status updates.';
  history.replaceChildren(node('p', 'Loading…', 'feedback-meta'));
  roadmap.replaceChildren(node('p', 'Loading…', 'feedback-meta'));
  const [own, shared] = await Promise.allSettled([getOwnFeedback(), getFeedbackRoadmap()]);
  if (epoch !== pageEpoch || (getSession()?.user?.id || null) !== user) return;
  history.replaceChildren(...(own.status === 'fulfilled'
    ? own.value.length ? own.value.map(row => feedbackCard(row)) : [node('p', 'Nothing submitted yet. Have an idea? Send it above.', 'feedback-meta')]
    : [node('p', 'Could not load your feedback. Try reopening this page.', 'feedback-meta')]));
  roadmap.replaceChildren(...(shared.status === 'fulfilled'
    ? shared.value.length ? shared.value.map(row => feedbackCard(row, true)) : [node('p', 'No public updates yet.', 'feedback-meta')]
    : [node('p', 'The roadmap is temporarily unavailable.', 'feedback-meta')]));
}
async function submitPageFeedback(event) {
  event.preventDefault();
  if (pageBusy) return;
  const message = $('#feedback-page-text').value.trim(), email = $('#feedback-page-email').value.trim(), status = $('#feedback-page-status');
  if (message.length < 4) { status.textContent = 'Give me a little more to go on.'; return; }
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { status.textContent = 'That email does not look right.'; return; }
  pageBusy = true; $('#feedback-page-submit').disabled = true; status.textContent = 'Sending…';
  try {
    await sendFeedback({ message, email });
    $('#feedback-page-text').value = '';
    status.textContent = 'Feedback sent. Thanks!';
    await renderFeedbackPage();
  } catch (error) { status.textContent = feedbackErrorMessage(error); }
  finally { pageBusy = false; $('#feedback-page-submit').disabled = false; }
}
function initFeedback() {
  $('#feedback-page-form').addEventListener('submit', submitPageFeedback);
  window.addEventListener('bored:identity', () => {
    pageEpoch++;
    $('#feedback-history').replaceChildren();
    $('#feedback-page-email').value = '';
    if (!$('#feedback').hidden) void renderFeedbackPage();
  });
  $('#feedback-cancel').onclick = closeFeedbackDialog;
  $('#feedback-form').addEventListener('submit', submitFeedback);
  $('#feedback-dialog').addEventListener('close', () => { feedbackGame = null; });
  $('#feedback-dialog').addEventListener('click', event => {
    if (event.target === $('#feedback-dialog')) closeFeedbackDialog();
  });
}


return { initFeedback, openFeedbackDialog, renderFeedbackPage };
}
