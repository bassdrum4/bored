import { backendReady, request, getSession, getHandle, suggestedHandle, handleNameError, hasIdentity, authErrorMessage, signIn, signUp, signOut, adoptToken, setHandle, loadRules, freshSession, ensureProfile, requestPasswordReset, setNewPassword } from './backend.js';
import { activePlayerScope, capturePlayerSnapshot, stashPendingSignup, adoptSignupProgress, parkedPlayerSnapshot } from './player-storage.js';
import { addMedal, syncInvite } from './invites.js';
import { element, openDialog, closeDialog } from './dom.js';
export function createAccountUI({ state: ui, activateProfile, applyPendingClaim, startClaimAuth, closeClaimDialog,
  loadLibrary, renderRecent, renderLibrary, renderWeekly, renderLeaderboard, loadLeaderboard,
  syncSharedScores, restorePlayerState }) {
const $ = selector => document.querySelector(selector);
let authMode = 'signin';
let authBusy = false;
let recoverySession = null;

function paintNameError(input, message, text) {
  if (input) {
    if (text) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  if (message) message.textContent = text || '';
}
/* ── Account ──────────────────────────────────────────────────────────────── */

function renderAccount() {
  window.dispatchEvent(new Event('bored:identity'));
  const guest = !hasIdentity();
  const state = $('#account-state');
  const action = $('#account-action');
  const signout = $('#account-signout');
  const accountPanel = $('#account-panel');
  const nameField = $('#account-name');
  const rename = $('#account-name-change');
  const label = $('#profile-label');
  label.textContent = guest ? 'Sign in / Account' : (getHandle() || suggestedHandle());
  addMedal(label,guest?'':getHandle());
  state.replaceChildren();
  if (!backendReady()) {
    state.textContent = 'The leaderboard is down. Your local bests still work.';
    label.textContent = 'Account';
    action.hidden = true;
    signout.hidden = true;
    accountPanel.hidden = true;
    if (nameField) nameField.textContent = 'Sign in to choose one.';
    if (rename) rename.hidden = true;
    return;
  }
  if (!guest) {
    const nameNode = element('b', '', getHandle() || suggestedHandle());
    addMedal(nameNode, getHandle());
    state.append('Signed in as ', nameNode,
      ui.lbNotice ? ' · ' + ui.lbNotice : '. Best scores sync to the shared board.');
    // The menu keeps the name and the way back to the board; signing out and
    // account management lives on the settings page now.
    action.hidden = true;
    action.classList.remove('primary');
    signout.hidden = false;
    accountPanel.hidden = false;
    if (nameField) nameField.textContent = getHandle() || suggestedHandle();
    if (rename) rename.hidden = false;
  } else {
    state.textContent = 'Playing as a guest. Your scores stay in this browser until you make an account.';
    action.textContent = 'Sign in';
    // Signing in is the one thing a guest has to find, so it carries the weight.
    action.hidden = false;
    action.classList.add('primary');
    signout.hidden = true;
    accountPanel.hidden = true;
    if (nameField) nameField.textContent = 'Sign in to choose one.';
    if (rename) rename.hidden = true;
  }
}


function openAuthDialog(mode = 'signin') {
  if (!backendReady()) return;
  if (mode === 'reset' && !recoverySession) mode = 'signin';
  if (mode !== 'reset') recoverySession = null;
  authMode = ['signup', 'forgot', 'reset'].includes(mode) ? mode : 'signin';
  const dialog = $('#auth-dialog');
  const titles = { signin: 'Sign in', signup: 'Create an account', forgot: 'Reset password', reset: 'Choose a new password' };
  const blurbs = {
    signin: 'Keep your scores between devices, and see who\'s beating you.',
    signup: 'Pick a name for the board. The email is just for signing in.',
    forgot: 'Type the email for your account and I\'ll send you a link to choose a new password.',
    reset: 'Type a new password for your account.'
  };
  const submits = { signin: 'Sign in', signup: 'Create account', forgot: 'Send reset link', reset: 'Save new password' };
  $('#auth-title').textContent = titles[authMode];
  $('#auth-blurb').textContent = blurbs[authMode];
  $('#auth-email-row').hidden = authMode === 'reset';
  $('#auth-pass-row').hidden = authMode === 'forgot';
  $('#auth-pass-label').textContent = authMode === 'reset' ? 'New password' : 'Password';
  $('#auth-password').autocomplete = authMode === 'reset' || authMode === 'signup' ? 'new-password' : 'current-password';
  $('#auth-name-row').hidden = authMode !== 'signup';
  $('#auth-invite-row').hidden = authMode !== 'signup';
  $('#auth-forgot-row').hidden = authMode !== 'signin';
  if (authMode !== 'signup') $('#auth-invite').value = '';
  $('#auth-submit').textContent = submits[authMode];
  const toggle = $('#auth-toggle');
  toggle.hidden = authMode === 'reset';
  toggle.textContent = authMode === 'signup' ? 'Already have an account? Sign in'
    : authMode === 'forgot' ? 'Back to sign in' : 'New here? Create an account';
  const nameInput = $('#auth-name');
  $('#auth-message').textContent = '';
  nameInput.value = '';
  nameInput.removeAttribute('aria-invalid');
  $('#auth-password').value = '';
  openDialog(dialog);
  setTimeout(() => (authMode === 'reset' ? $('#auth-password') : $('#auth-email')).focus(), 40);
}

function closeAuthDialog() {
  closeDialog($('#auth-dialog'));
}

async function completeSignedIn(notice = '') {
  const fromGuest = activePlayerScope() === 'guest';
  activateProfile();
  try { await ensureProfile(); } catch {}
  try { await syncInvite(); } catch {}
  if (adoptSignupProgress(getSession()?.user?.id, null,
    fromGuest ? parkedPlayerSnapshot('guest') : null)) {
    loadLibrary(); renderRecent(); renderLibrary(); renderWeekly();
  }
  applyPendingClaim();
  ui.lbNotice = notice;
  closeAuthDialog();
  renderAccount();
  renderLeaderboard();
  await restorePlayerState();
  await syncSharedScores();
  await checkNameChange();
  renderAccount();
  loadLeaderboard(true);
}

async function submitAuth(event) {
  event.preventDefault();
  if (!backendReady() || authBusy) return;
  const message = $('#auth-message');
  const nameInput = $('#auth-name');
  const name = nameInput.value.trim();
  const email = $('#auth-email').value.trim();
  const password = $('#auth-password').value;
  const invite = $('#auth-invite').value.trim();
  if (authMode === 'forgot') {
    if (!email) { message.textContent = 'Type the email for your account.'; return; }
    const sent = 'If that email has an account, a reset link is on its way. Check your spam folder too.';
    authBusy = true;
    $('#auth-submit').disabled = true;
    message.textContent = 'Sending the link…';
    try {
      await requestPasswordReset(email);
      message.textContent = sent;
    } catch (err) {
      message.textContent = err?.status === 404 || /user not found/i.test(String(err?.message || err))
        ? sent : authErrorMessage(err);
    } finally {
      authBusy = false;
      $('#auth-submit').disabled = false;
    }
    return;
  }
  if (authMode === 'reset') {
    if (!password) { message.textContent = 'Choose a new password.'; return; }
    if (password.length < 6) { message.textContent = 'Use at least 6 characters for the password.'; return; }
    if (!recoverySession) { message.textContent = 'That reset link expired. Request a new one.'; return; }
    authBusy = true;
    $('#auth-submit').disabled = true;
    message.textContent = 'Saving the new password…';
    try {
      const recovery = recoverySession;
      await setNewPassword(recovery.access, recovery.refresh, recovery.expiresIn, password);
      recoverySession = null;
      await completeSignedIn('Password updated.');
    } catch (err) {
      message.textContent = authErrorMessage(err);
    } finally {
      authBusy = false;
      $('#auth-submit').disabled = false;
    }
    return;
  }
  if (!email || !password) { message.textContent = 'Email and password are required.'; return; }
  if (password.length < 6) { message.textContent = 'Use at least 6 characters for the password.'; return; }
  if (authMode === 'signup') {
    if (!name) { paintNameError(nameInput, message, 'Choose a display name.'); return; }
    const nameProblem = handleNameError(name);
    if (nameProblem) { paintNameError(nameInput, message, nameProblem); return; }
  }
  if (authMode === 'signup' && invite && !/^\d{3,4}$/.test(invite)) {
    message.textContent = 'Invite codes are 3 or 4 digits.'; return;
  }
  authBusy = true;
  $('#auth-submit').disabled = true;
  message.textContent = authMode === 'signup' ? 'Creating your account…' : 'Signing in…';
  try {
    if (authMode === 'signup') {
      // New accounts may inherit this browser's guest scores only at signup;
      // signing into an existing account never imports somebody else's data.
      const guest = capturePlayerSnapshot();
      const result = await signUp(email, password, name, invite);
      if (!result.confirmed) {
        stashPendingSignup(result.userId, guest);
        openAuthDialog('signin');
        message.textContent = 'Check your email to confirm the account, then sign in. Your guest progress stays here until confirmation.';
        return;
      }
      activateProfile();
      // The guest keeps playing while the request is out, so the account adopts
      // the profile this browser just parked, not only the snapshot the form
      // captured before the request.
      adoptSignupProgress(result.userId, guest, parkedPlayerSnapshot('guest'));
      // The profile row is what a recruit credit hangs off; a name collision is
      // handled the same way the next page load handles it.
      try { await ensureProfile(name); } catch {}
      if (invite) { try { await syncInvite(invite); } catch {} }
      // The guest profile carried the run already; this only clears the offer.
      applyPendingClaim();
      loadLibrary(); renderRecent(); renderLibrary(); renderWeekly();
    } else {
      // An account created on this browser adopts this browser's guest profile;
      // an existing account keeps its own bests and only takes the run the hub
      // offered before the sign-in.
      const fromGuest = activePlayerScope() === 'guest';
      await signIn(email, password);
      activateProfile();
      // The invite code a confirmation page carried in the metadata is claimed
      // on the first real session.
      try { await ensureProfile(); } catch {}
      try { await syncInvite(); } catch {}
      // An email-confirmed signup may require a separate sign-in rather than
      // redirecting with a session. Transfer only that pending signup's data.
      if (adoptSignupProgress(getSession()?.user?.id, null,
        fromGuest ? parkedPlayerSnapshot('guest') : null)) {
        loadLibrary(); renderRecent(); renderLibrary(); renderWeekly();
      }
      // A run the guest chose to keep when offered an account.
      applyPendingClaim();
    }
    ui.lbNotice = '';
    closeAuthDialog();
    renderAccount();
    renderLeaderboard();
    await restorePlayerState();
    await syncSharedScores();
    await checkNameChange();
    renderAccount();
    loadLeaderboard(true);
  } catch (err) {
    message.textContent = authErrorMessage(err);
  } finally {
    authBusy = false;
    $('#auth-submit').disabled = false;
  }
}

async function signOutUser() {
  await signOut();
  activateProfile();
  setHandle('');
  ui.lbNotice = '';
  ui.lbCache.clear();
  renderAccount();
  renderLeaderboard();
  loadLeaderboard(true);
}

async function consumeAuthRedirect() {
  if (!location.hash || location.hash.length < 2) return false;
  const params = new URLSearchParams(location.hash.slice(1));
  const access = params.get('access_token');
  const refresh = params.get('refresh_token');
  const recovery = params.get('type') === 'recovery';
  const error = params.get('error_description') || params.get('error');
  if (!access && !error && !recovery) return false;
  try { history.replaceState(null, '', location.pathname + location.search); } catch {}
  if (error) {
    if (recovery) {
      openAuthDialog('forgot');
      $('#auth-message').textContent = 'That reset link expired. Request a new one.';
      return true;
    }
    let reason = error;
    try { reason = decodeURIComponent(error.replace(/\+/g, ' ')); } catch {}
    ui.lbNotice = reason;
    renderAccount();
    return true;
  }
  if (recovery) {
    if (!access || !refresh) {
      openAuthDialog('forgot');
      $('#auth-message').textContent = 'That reset link expired. Request a new one.';
      return true;
    }
    recoverySession = { access, refresh, expiresIn: Number(params.get('expires_in')) || 3600 };
    openAuthDialog('reset');
    return true;
  }
  try {
    await adoptToken(access, refresh, Number(params.get('expires_in')) || 3600);
    const fromGuest = activePlayerScope() === 'guest';
    activateProfile();
    try { await ensureProfile(); } catch {}
    try { await syncInvite(); } catch {}
    if (adoptSignupProgress(getSession()?.user?.id, null,
      fromGuest ? parkedPlayerSnapshot('guest') : null)) {
      loadLibrary(); renderRecent(); renderLibrary(); renderWeekly();
    }
    applyPendingClaim();
    ui.lbNotice = '';
    renderAccount();
    renderLeaderboard();
    await restorePlayerState();
    await syncSharedScores();
    await checkNameChange();
    renderAccount();
    loadLeaderboard(true);
  } catch (err) {
    ui.lbNotice = authErrorMessage(err);
    renderAccount();
  }
  return true;
}

let nameChangeBusy = false;

// Both calls live here, not in a second module: hub modules are cached for
// ten minutes while main.js is stamped per deploy, so a launcher paired with a
// cached module must still boot when one side is newer than the other.
async function profileNameChangeRequired() {
  const user = getSession()?.user;
  if (!user) return false;
  const rows = await request('/rest/v1/profiles?select=name_change_required&id=eq.' + encodeURIComponent(user.id));
  return rows?.[0]?.name_change_required === true;
}

async function renameOwnHandle(value) {
  if (!(await freshSession())) throw new Error('Sign in to choose a new name.');
  const clean = String(value || '').trim();
  const current = getHandle() || '';
  if (current && clean.toLowerCase() === current.toLowerCase()) throw new Error('Pick a different name.');
  const saved = await request('/rest/v1/rpc/set_handle', { method: 'POST', body: { p_handle: clean } });
  const name = typeof saved === 'string' && saved ? saved : clean;
  setHandle(name);
  return name;
}

let nameChangeRequired = false;

function openNameChangeDialog(required = false) {
  const dialog = $('#name-change-dialog');
  if (!dialog || dialog.open) return;
  nameChangeRequired = required;
  $('#name-change-title').textContent = required ? 'A new name, please' : 'Change your display name';
  $('#name-change-copy').textContent = required
    ? "Sorry, but your username isn't quite school appropriate... This is a school site, you know. Change it to something better, or a more obscure reference :)"
    : 'This is the name on the board and next to your scores.';
  $('#name-change-input').value = '';
  $('#name-change-input').removeAttribute('aria-invalid');
  $('#name-change-message').textContent = '';
  openDialog(dialog);
  setTimeout(() => $('#name-change-input').focus(), 40);
}

// The hold lands on the next visit: every page load with a saved session asks
// the server, so a player who never signs out is still prompted. The dialog
// waits a beat so it opens over a settled page, not a game already starting.
async function checkNameChange() {
  if (!hasIdentity() || !backendReady()) return;
  try {
    if (await profileNameChangeRequired()) openNameChangeDialog(true);
  } catch {}
}

async function submitNameChange(event) {
  event.preventDefault();
  if (nameChangeBusy) return;
  const input = $('#name-change-input');
  const message = $('#name-change-message');
  const name = input.value.trim();
  if (!name) { paintNameError(input, message, 'Choose a new name first.'); return; }
  const nameProblem = handleNameError(name);
  if (nameProblem) { paintNameError(input, message, nameProblem); return; }
  nameChangeBusy = true;
  $('#name-change-submit').disabled = true;
  message.textContent = 'Saving…';
  try {
    const saved = await renameOwnHandle(name);
    message.textContent = '';
    closeDialog($('#name-change-dialog'));
    ui.lbNotice = 'Your name is now ' + saved + '.';
    renderAccount();
    renderLeaderboard();
    loadLeaderboard(true);
  } catch (error) {
    const text = String(error?.message || error);
    message.textContent = /choose a different name/i.test(text)
      ? 'Pick a different name from the one you already have.' : text;
  } finally {
    nameChangeBusy = false;
    $('#name-change-submit').disabled = false;
  }
}

function initAccount() {
  // The refresh button lives on the board, so it asks for every row.
  $('#claim-signin').onclick = () => startClaimAuth('signin');
  $('#claim-signup').onclick = () => startClaimAuth('signup');
  $('#claim-cancel').onclick = () => closeClaimDialog();
  $('#claim-dialog').addEventListener('click', event => {
    if (event.target === $('#claim-dialog')) closeClaimDialog();
  });
  const profile = $('#profile-menu');
  $('#account-action').onclick = () => { profile.open = false; if (hasIdentity()) signOutUser(); else openAuthDialog('signin'); };
  $('#account-signout').onclick = () => { profile.open = false; signOutUser(); };
  profile.addEventListener('click', event => { if (event.target.closest('a')) profile.open = false; });
  document.addEventListener('pointerdown', event => { if (profile.open && !profile.contains(event.target)) profile.open = false; });
  profile.addEventListener('keydown', event => { if (event.key === 'Escape' && profile.open) { profile.open = false; profile.querySelector('summary').focus(); } });
  $('#auth-cancel').onclick = closeAuthDialog;
  $('#auth-toggle').onclick = () => openAuthDialog(authMode === 'forgot' ? 'signin' : authMode === 'signup' ? 'signin' : 'signup');
  $('#auth-forgot').onclick = () => openAuthDialog('forgot');
  $('#auth-form').addEventListener('submit', submitAuth);
  const liveNameCheck = (input, message) => {
    if (!input || !message) return;
    const value = input.value.trim();
    paintNameError(input, message, value ? handleNameError(value) : '');
  };
  const authName = $('#auth-name');
  if (authName) authName.addEventListener('input', () => {
    if (authMode === 'signup') liveNameCheck(authName, $('#auth-message'));
  });
  const nameChangeInput = $('#name-change-input');
  if (nameChangeInput) nameChangeInput.addEventListener('input', () =>
    liveNameCheck(nameChangeInput, $('#name-change-message')));
  $('#auth-dialog').addEventListener('click', event => { if (event.target === $('#auth-dialog')) closeAuthDialog(); });
  $('#auth-dialog').addEventListener('close', () => { if (authMode === 'reset') recoverySession = null; });
  if ($('#account-name-change')) $('#account-name-change').onclick = () => openNameChangeDialog(false);
  if ($('#name-change-form')) {
    $('#name-change-form').addEventListener('submit', submitNameChange);
    // This one has no way out: the name changes first, the prompt goes after.
    $('#name-change-dialog').addEventListener('cancel', event => { if (nameChangeRequired) event.preventDefault(); });
    $('#name-change-dialog').addEventListener('close', () => { if (hasIdentity()) void checkNameChange(); });
  }

  renderAccount();
  renderLeaderboard();
  loadRules().then(loaded => {
    if (!loaded) return;
    renderLeaderboard();
  });
  loadLeaderboard();
  // Asking only at sign-in was not enough: a session refreshes silently and can
  // last for weeks, so the hold is checked here too, whether or not this load
  // also had to refresh the token or re-read the profile.
  if (hasIdentity()) setTimeout(() => void checkNameChange(), 1000);
  consumeAuthRedirect().then(handled => {
    if (handled || !getSession()) return;
    freshSession().then(fresh => {
      if (!fresh) { activateProfile(); renderAccount(); renderLeaderboard(); return; }
      ensureProfile().then(async () => {
        activateProfile();
        renderAccount();
        await restorePlayerState();
        syncSharedScores();
        await checkNameChange();
      }).catch(err => {
        ui.lbNotice = authErrorMessage(err);
        renderAccount();
      });
    });
  });
}


return { renderAccount, openAuthDialog, initAccount };
}
