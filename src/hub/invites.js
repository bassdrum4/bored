// Invites: one short code per account, a recruit credit once the person who
// used it has opened a game on two different days, and the name treatment the
// inviter wears everywhere the hub prints their name.
//
// The day count is this browser's own record. It is deliberately trusted: a
// forged count only ever inflates its own inviter's cosmetic name, so there is
// nothing on the server to protect by proving it.
import { request, hasIdentity, getSession, getHandle, ANON_TOKEN } from './backend.js';
import { readStored, writeStored, removeStored } from './store.js';
import { dailyDate } from '../daily.js';
import {collectibleNodes} from './badge-catalog.js';

const DAYS_KEY = 'bored.invite.days';
const CODE_KEY = 'bored.invite.code';
const NUDGE_KEY = 'bored.invite.nudge';
const MEDALS_TTL = 5 * 60_000;
const MEDALS_CACHE_KEY = 'bored.cache.medals.v1';
const $ = selector => document.querySelector(selector);

/** 0 for no badge, then Plus One, Enabler and Bad Influence at 1, 5 and 10. */
export function inviteTier(count) {
  const n = Number(count);
  if (!Number.isFinite(n) || n < 1) return 0;
  if (n >= 10) return 3;
  if (n >= 5) return 2;
  return 1;
}

export function tierName(tier) {
  return tier >= 3 ? 'Bad Influence' : tier === 2 ? 'Enabler' : tier === 1 ? 'Plus One' : '';
}

/* ── The name itself ──────────────────────────────────────────────────────── */

// The name is the decoration: metal and a hairline for Plus One, an italic
// swash for Enabler, ember and flames for Bad Influence. The drawing lives in
// styles.css, so dark mode and reduced motion never touch this file.
const TIER_CLASS = { 1: 'inv-name inv-name-1', 2: 'inv-name inv-name-2', 3: 'inv-name inv-name-3' };
// A personal style (recruiter_board.style) replaces the tier's drawing and name; the tier stays the same.
export const NAME_STYLES = { penguin: { className: 'inv-name inv-name-penguin', label: 'Prof Penguin' }, bo: { className: 'inv-name inv-name-bo', label: "Bo's Favourite" }, gold: { className: 'inv-name inv-name-gold', label: 'Gold Supporter' }, detective: { className: 'inv-name inv-name-detective', label: 'Red Thread' }, 'evan-glitch': { className: 'inv-name inv-name-evan-glitch', label: 'Glitch' }, 'early-access': { className: 'inv-name inv-name-early-access', label: 'Early Access' } };
const badgeClass = (tier, style) => NAME_STYLES[style]?.className || TIER_CLASS[tier];
const badgeLabel = (tier, style) => NAME_STYLES[style]?.label || tierName(tier);

function wrapName(parent, handle, tier, style) {
  const name = String(handle || '').trim();
  const doc = parent.ownerDocument;
  if (!name || !doc) return null;
  const wanted = name.toLowerCase();
  const walker = doc.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
  let target = null, at = -1;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.nodeValue.toLowerCase().indexOf(wanted);
    if (index >= 0) { target = node; at = index; break; }
  }
  if (!target) return null;
  const span = doc.createElement('span');
  span.className = 'bored-name-anchor'+((tier||style)?' '+badgeClass(tier, style):'');
  if(tier||style) span.title = badgeLabel(tier, style);
  span.textContent = target.nodeValue.slice(at, at + name.length);
  if(tier||style) span.setAttribute('aria-label', span.textContent + ' — ' + badgeLabel(tier, style));
  const rest = target.splitText(at);
  rest.nodeValue = rest.nodeValue.slice(name.length);
  target.parentNode.insertBefore(span, rest);
  return span;
}

let medalTiers = new Map();
let medalStyles = new Map();
let collectibles = new Map();
export function collectibleLookup(){return Object.fromEntries(collectibles);}
let medalsAt = 0;
let medalFlight = null;
let medalStamp = '';

function applyMedalRows(rows) {
  const next = new Map(), styles = new Map(), equipped = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const tier = row.tier == null ? inviteTier(row.credited) : Number(row.tier)||0;
    if (!row.handle) continue;
    const key = String(row.handle).trim().toLowerCase();
    next.set(key, tier);
    if(Array.isArray(row.equipped)&&row.equipped.length)equipped.set(key,row.equipped.slice(0,2));
    if (typeof row.style === 'string' && Object.hasOwn(NAME_STYLES, row.style)) styles.set(key, row.style);
  }
  medalTiers = next;
  medalStyles = styles;
  collectibles = equipped;
  medalStamp = [...medalTiers].map(([handle, tier]) => handle + ':' + tier + (medalStyles.get(handle) ? ':' + medalStyles.get(handle) : '')).sort().join('|')+';'+JSON.stringify([...collectibles].sort());
}

function repaintMedals() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('[data-bored-handle]').forEach(el => addMedal(el, el.dataset.boredHandle));
}

export function medalFor(handle) {
  return medalTiers.get(String(handle || '').trim().toLowerCase()) || 0;
}

/** A personal name style ('penguin') for this handle, or ''. */
export function medalStyle(handle) {
  return medalStyles.get(String(handle || '').trim().toLowerCase()) || '';
}

/** The whole map, for the pages that print names with their own drawing. */
export function medalLookup() {
  return Object.fromEntries(medalTiers);
}

/** Handle to personal style, beside medalLookup() (whose values stay plain tier numbers). */
export function medalStyleLookup() {
  return Object.fromEntries(medalStyles);
}

/** Dresses the printed name itself in the inviter's tier, once. */
export function addMedal(parent, handle) {
  if (!parent) return parent;
  if (!handle) { delete parent.dataset.boredHandle; parent.querySelectorAll?.('.bored-collectible-set').forEach(el=>el.remove()); return parent; }
  const tier = medalFor(handle), style = medalStyle(handle);
  parent.dataset.boredHandle = String(handle);
  const ids=collectibles.get(String(handle).trim().toLowerCase())||[];
  parent.querySelectorAll?.('.bored-collectible-set').forEach(el=>el.remove());
  let existing = parent.querySelector?.('.bored-name-anchor, .inv-name');
  if(existing && !tier && !style && !ids.length){existing.replaceWith(parent.ownerDocument.createTextNode(existing.textContent));existing=null;}
  else if(existing){
    existing.className='bored-name-anchor'+((tier||style)?' '+badgeClass(tier,style):'');
    if(tier||style){existing.title=badgeLabel(tier,style);existing.setAttribute('aria-label',existing.textContent+' - '+badgeLabel(tier,style));}
    else{existing.removeAttribute('title');existing.removeAttribute('aria-label');}
  } else if(tier||style||ids.length) existing=wrapName(parent,handle,tier,style);
  if(existing&&ids.length)existing.after(collectibleNodes(parent.ownerDocument,ids));
  return parent;
}

/**
 * The public medal list, one request for the whole hub and one minute of cache.
 * Returns a signature the views can compare, so a reload of unchanged medals
 * does not redraw everything.
 */
export async function loadMedals(force = false) {
  if (medalFlight) return medalFlight;
  if (!force && Date.now() - medalsAt < MEDALS_TTL) return medalStamp;
  if (!force) {
    const cached = readStored(MEDALS_CACHE_KEY, null);
    if (cached && Array.isArray(cached.rows) && cached.rows.length &&
        Date.now() >= cached.at && Date.now() - cached.at < MEDALS_TTL) {
      applyMedalRows(cached.rows);
      medalsAt = cached.at;
      repaintMedals();
      return medalStamp;
    }
  }
  medalFlight = (async () => {
    try {
      // Tier 0 is nothing to wear, so a row with no credit is never printed. The
      // board grows for ever, so the server drops those rows instead of the hub.
      // `style` arrives with 20261130200000_prof_penguin_name_style_and_sp_grant.sql; until that
      // migration runs the column is missing, so ask again without it rather than lose every medal.
      const board = '/rest/v1/recruiter_board?tier=gte.1&limit=5000&select=';
      const rows = await request('/rest/v1/rpc/badge_display_board', {token: ANON_TOKEN})
        .catch(() => request(board + 'handle,credited,tier,style', { token: ANON_TOKEN }))
        .catch(() => request(board + 'handle,credited,tier', { token: ANON_TOKEN }));
      applyMedalRows(rows);
      medalsAt = Date.now();
      if (Array.isArray(rows) && rows.length) writeStored(MEDALS_CACHE_KEY, { at: medalsAt, rows });
      repaintMedals();
    } catch {
      // A board with no medals on it is still a board.
    }
    medalFlight = null;
    return medalStamp;
  })();
  try { return await medalFlight; } finally { medalFlight = null; }
}

/* ── Days this account opened a game ──────────────────────────────────────── */

export function playDays() {
  const saved = readStored(DAYS_KEY, null);
  if (!Array.isArray(saved)) return [];
  return saved.filter(day => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day));
}

/** Returns true when this is the first launch of the day. */
export function recordPlayDay(day = dailyDate()) {
  const days = playDays();
  if (days.includes(day)) return false;
  days.push(day);
  writeStored(DAYS_KEY, days.slice(-40));
  return true;
}

/* ── Codes and credit ─────────────────────────────────────────────────────── */

export function storedInviteCode() {
  const saved = String(readStored(CODE_KEY, '') || '').trim();
  return /^\d{3,4}$/.test(saved) ? saved : '';
}

export function rememberInviteCode(code) {
  const clean = String(code || '').trim();
  if (/^\d{3,4}$/.test(clean)) writeStored(CODE_KEY, clean);
}

let inviteFlight = null;

/**
 * Tells the server what this account knows: the code it was given (if any) and
 * how many days it has opened a game. Safe to call on every load; the first
 * code wins and the credit only moves forward.
 */
export async function syncInvite(code = null) {
  if (!hasIdentity()) return null;
  // A second call while one is in the air waits for it, then runs with whatever
  // code this call was actually given.
  if (inviteFlight) { try { await inviteFlight; } catch {} }
  const sessionCode = getSession()?.user?.user_metadata?.invite_code;
  const wanted = String(code || storedInviteCode() || sessionCode || '').trim();
  inviteFlight = (async () => {
    try {
      const info = await request('/rest/v1/rpc/sync_invite', {
        method: 'POST',
        body: { p_code: /^\d{3,4}$/.test(wanted) ? wanted : null, p_days: playDays().length }
      });
      // Only a code the server accepted is kept for the next launch day; a
      // rejected one must not be retried forever.
      if (info && info.credited_to) removeStored(CODE_KEY);
      else if (/^\d{3,4}$/.test(wanted)) rememberInviteCode(wanted);
      return info;
    } finally {
      inviteFlight = null;
    }
  })();
  return inviteFlight;
}

export async function loadMyInvite() {
  if (!hasIdentity()) return null;
  return request('/rest/v1/rpc/my_invite', { method: 'POST', body: {} });
}

export async function claimInvite(code) {
  const wanted = String(code || '').trim();
  if (!/^\d{3,4}$/.test(wanted)) throw new Error('Invite codes are 3 or 4 digits.');
  return syncInvite(wanted);
}

export function inviteErrorMessage(error) {
  const message = String(error?.message || error || '');
  if (/own invite code/i.test(message)) return 'That is your own code.';
  if (/does not exist/i.test(message)) return 'That code does not exist.';
  if (/window/i.test(message)) return 'The 3-day window for adding a code has closed.';
  if (/sign in/i.test(message)) return 'Sign in first.';
  if (/failed to fetch|could not reach/i.test(message)) return 'Could not reach the server. Try again.';
  return message || 'That code did not work.';
}

/* ── The nudge dot ────────────────────────────────────────────────────────── */

// A small pulsing dot beside Settings until this account has actually been led
// to its invite code. The dismissal stores the account id, so someone else
// signing in on this browser still gets their own nudge.
function nudgeDoneFor() {
  return String(readStored(NUDGE_KEY, '') || '');
}

export function refreshInviteNudge() {
  const uid = getSession()?.user?.id || '';
  const show = Boolean(uid) && nudgeDoneFor() !== uid;
  for (const dot of document.querySelectorAll('.invite-dot')) dot.hidden = !show;
  return show;
}

export function dismissInviteNudge() {
  const uid = getSession()?.user?.id || '';
  if (!uid || nudgeDoneFor() === uid) return;
  writeStored(NUDGE_KEY, uid);
  refreshInviteNudge();
}

/**
 * The dot's whole job: open Settings on the code itself, then stop nudging.
 * Called when the Settings view opens, so it works from the nav link and from
 * the phone menu alike. The scroll waits a frame because the view is being
 * revealed in the same turn.
 */
export function leadToInviteCode() {
  if (!refreshInviteNudge()) return false;
  dismissInviteNudge();
  requestAnimationFrame(() => $('#invite-panel')?.scrollIntoView({ block: 'center' }));
  return true;
}

/* ── The Settings panel ───────────────────────────────────────────────────── */

function setText(selector, text) {
  const node = $(selector);
  if (node) node.textContent = text;
}

function nextTierNote(count) {
  if (count >= 10) return 'Bad Influence · the top rank.';
  const left = count >= 5 ? 10 - count : 5 - count;
  return left + ' more to ' + (count >= 5 ? 'Bad Influence' : 'Enabler') + '.';
}

async function copyCode(code) {
  try {
    await navigator.clipboard.writeText(code);
    return true;
  } catch {
    // Clipboard access can be refused; the code is still on screen to select.
    return false;
  }
}

let invitesWired = false;

export function initInvites() {
  if (invitesWired) return;
  invitesWired = true;
  const copy = $('#invite-copy');
  if (copy) copy.onclick = async () => {
    const code = String($('#invite-code')?.dataset.code || '');
    if (!code) return;
    setText('#invite-status', await copyCode(code) ? 'Code copied.' : 'Select the code and copy it.');
    dismissInviteNudge();
  };
  const claim = $('#invite-claim');
  if (claim) claim.onclick = async () => {
    const input = $('#invite-claim-code');
    const code = String(input?.value || '').trim();
    if (!/^\d{3,4}$/.test(code)) { setText('#invite-status', 'Invite codes are 3 or 4 digits.'); return; }
    claim.disabled = true;
    setText('#invite-status', 'Adding…');
    try {
      const info = await claimInvite(code);
      if (info?.credited_to) {
        setText('#invite-status', 'Credited to ' + info.credited_to + '.');
        addMedal($('#invite-status'), info.credited_to);
      }
      else setText('#invite-status', 'Saved. Your inviter gets credit once you have played on two days.');
      if (input) input.value = '';
      await renderInvites();
    } catch (error) {
      setText('#invite-status', inviteErrorMessage(error));
    } finally {
      claim.disabled = false;
    }
  };
  const input = $('#invite-claim-code');
  if (input) input.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    claim?.click();
  });
  window.addEventListener('bored:identity', refreshInviteNudge);
  refreshInviteNudge();
  // The Settings view asks for the invite code when it opens, so a normal page
  // load does not spend a read on a panel that stays hidden.
}

export async function renderInvites() {
  const panel = $('#invite-panel');
  if (!panel) return;
  const claimRow = $('#invite-claim-row');
  const copy = $('#invite-copy');
  const codeNode = $('#invite-code');
  if (!hasIdentity()) {
    if (codeNode) { codeNode.textContent = 'Sign in to get one.'; delete codeNode.dataset.code; }
    setText('#invite-blurb', "Want to have a cool badge by your name? Give someone this code when they're signing up, and you'll get credit for them.");
    setText('#invite-progress', 'Your code is waiting inside your account.');
    if (claimRow) claimRow.hidden = true;
    if (copy) copy.hidden = true;
    return;
  }
  let info = null;
  try {
    info = await loadMyInvite();
  } catch {
    setText('#invite-status', 'Could not reach the server. Try again in a moment.');
  }
  if (!info) return;
  if (codeNode) {
    codeNode.textContent = info.code || '—';
    if (info.code) codeNode.dataset.code = info.code;
  }
  if (copy) copy.hidden = !info.code;

  const credited = Number(info.credited) || 0;
  await loadMedals();
  const earned = inviteTier(credited);
  const tier = Math.max(earned, medalFor(getHandle()));
  let progress = tier > earned
    ? credited + (credited === 1 ? ' person in' : ' people in') + ' · ' + badgeLabel(tier, medalStyle(getHandle())) + ' · Granted.'
    : credited
    ? credited + (credited === 1 ? ' person in' : ' people in') + ' · ' + tierName(tier) + ' · ' + nextTierNote(credited)
    : 'No credit yet. It counts once someone you invite has played on two days.';
  // Who is close matters more than a raw list of day counts: say how many
  // people are still waiting, and how far each one has got.
  const pending = Array.isArray(info.pending) ? info.pending : [];
  if (pending.length) {
    const waiting = pending.map(row => Math.min(2, Math.max(0, Number(row.days) || 0)) + ' of 2 days');
    progress += ' ' + pending.length + (pending.length === 1
      ? ' person you invited is still waiting' : ' people you invited are still waiting') +
      ': ' + waiting.join(', ') + '. They count once they hit 2 of 2 days.';
  }
  setText('#invite-progress', progress);

  // The note stays: an invitee needs to see who their code credited, even
  // though there is nothing left to type. Only the controls go away.
  if (claimRow) claimRow.hidden = false;
  const claimControls = panel.querySelector('.invite-claim-controls');
  if (claimControls) claimControls.hidden = Boolean(info.credited_to) || !info.window_open;
  if (info.credited_to) {
    setText('#invite-claim-note', 'Credited to ' + info.credited_to + '.');
    addMedal($('#invite-claim-note'), info.credited_to);
  } else if (!info.window_open) {
    setText('#invite-claim-note', 'The 3-day window for adding a code has closed.');
  } else if (Number(info.days_played) >= 1) {
    setText('#invite-claim-note', 'Add the code you were given. Played ' +
      Math.min(2, Number(info.days_played)) + ' of 2 days so far.');
  } else {
    const closes = info.window_closes ? new Date(info.window_closes) : null;
    const daysLeft = closes && Number.isFinite(closes.getTime())
      ? Math.max(0, Math.ceil((closes.getTime() - Date.now()) / 86_400_000)) : 0;
    setText('#invite-claim-note', 'Add the code you were given' +
      (daysLeft ? ' — ' + daysLeft + (daysLeft === 1 ? ' day' : ' days') + ' left.' : '.'));
  }
}
