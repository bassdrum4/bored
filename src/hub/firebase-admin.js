import './dialogs.js';
import { ANON_TOKEN, freshSession, getSession } from './backend.js';

// Owner-only editor for Bored's Firebase Realtime Database presence tree. Every
// request goes through an Edge Function that checks the analytics admin row with
// the signed-in token, so this page never holds a Firebase credential and the
// browser cannot reach any other part of the database.
const ENDPOINT = 'https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/firebase-presence-admin';
const NODES = ['presence/guests', 'presence/accounts', 'presence/names', 'presence/preferences', 'presence'];

async function call(action, path, value = null) {
  const session = await freshSession();
  const owner = session?.user?.id;
  if (!owner) throw new Error('Sign in again.');
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { apikey: ANON_TOKEN, Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, path, value }),
    cache: 'no-store'
  });
  let body = null;
  try { body = await response.json(); } catch {}
  if (!response.ok) throw new Error([body?.error || 'Firebase request failed.', body?.detail]
    .filter(Boolean).join(' · '));
  // An account switch while the request ran must not fill this admin page.
  if (getSession()?.user?.id !== owner) throw new Error('Sign in again.');
  return body;
}

// A one-line hint about what is stored, so the owner does not have to read JSON.
export function describeNode(value) {
  if (value === null || value === undefined) return 'Nothing stored at this path.';
  if (typeof value !== 'object') return 'One value.';
  const entries = Object.entries(value);
  let sessions = 0;
  for (const [, child] of entries) if (child && typeof child === 'object') sessions += Object.keys(child).length;
  const plural = (count, word) => count + ' ' + word + (count === 1 ? '' : 's');
  return plural(entries.length, 'entry') + (sessions ? ' · ' + plural(sessions, 'session') : '');
}

export function createFirebaseAdmin() {
  const $ = id => document.getElementById(id);
  let opened = false, busy = false, missing = false;
  const status = text => { const p = $('firebase-status'); if (p) p.textContent = text; };
  const guard = on => {
    busy = on;
    for (const id of ['firebase-load', 'firebase-save', 'firebase-path', 'firebase-cleanup']) $(id).disabled = on;
    $('firebase-delete').disabled = on || missing;
  };
  async function load(path) {
    if (busy) return;
    const target = path || $('firebase-path').value;
    guard(true);
    status('Reading ' + target + '…');
    try {
      const { value } = await call('read', target);
      missing = value === null;
      $('firebase-summary').textContent = target + ' · ' + describeNode(value);
      $('firebase-json').value = JSON.stringify(value, null, 2);
      $('firebase-json').disabled = false;
      status(missing ? 'This node is empty. Save JSON to create it.' : 'Loaded. Edit the JSON, then save.');
    } catch (error) {
      missing = true;
      $('firebase-json').disabled = true;
      status(error.message || 'Could not read Firebase.');
    } finally {
      guard(false);
    }
  }
  async function save() {
    if (busy) return;
    const path = $('firebase-path').value;
    let value;
    try { value = JSON.parse($('firebase-json').value); } catch { status('That is not valid JSON.'); return; }
    if (!value || typeof value !== 'object' || Array.isArray(value)) { status('The top level must be a JSON object.'); return; }
    guard(true);
    status('Saving ' + path + '…');
    try {
      await call('write', path, value);
      guard(false);
      status('Saved ' + path + '.');
      await load(path);
    } catch (error) {
      guard(false);
      status(error.message || 'Could not save to Firebase.');
    }
  }
  async function remove() {
    if (busy) return;
    const path = $('firebase-path').value;
    const owner = getSession()?.user?.id;
    guard(true);
    if (!(await globalThis.BoredDialogs.confirm('Delete everything under ' + path + '? This cannot be undone.')) || getSession()?.user?.id !== owner) { guard(false); return; }
    status('Deleting ' + path + '…');
    try {
      await call('delete', path, null);
      guard(false);
      status('Deleted ' + path + '. Those sessions leave the online count now.');
      await load(path);
    } catch (error) {
      guard(false);
      status(error.message || 'Could not delete from Firebase.');
    }
  }
  async function cleanup() {
    if (busy) return;
    const owner = getSession()?.user?.id;
    if (!owner) return;
    guard(true);
    status('Checking for stale connections…');
    try {
      const scan = await call('scan-cleanup', 'presence');
      const summary = scan.stale + ' expired connections, ' + scan.inactive + ' inactive records, ' + scan.orphanNames + ' orphaned names.';
      const legacy = scan.unknown ? '\n' + scan.unknown + ' older connections have no timestamp and will be left alone.' : '';
      if (!scan.total) { status('Nothing safe to clean up.' + legacy); return; }
      const confirmed = await globalThis.BoredDialogs.confirm('Clean up stale presence records?\n\n' + summary + legacy + '\n\nActive connections and visibility preferences will be preserved.');
      if (!confirmed || getSession()?.user?.id !== owner) { status('Cleanup cancelled.'); return; }
      status('Cleaning up stale connections…');
      const result = await call('cleanup', 'presence');
      guard(false);
      await load();
      status('Removed ' + result.deleted + ' stale or inactive records.' + (result.unknown ? ' Left ' + result.unknown + ' older unverified connections alone.' : ''));
    } catch (error) {
      status(error.message || 'Could not clean up Firebase.');
    } finally {
      guard(false);
    }
  }
  function init() {
    if (opened) return;
    opened = true;
    $('firebase-path').replaceChildren(...NODES.map(path => new Option(path, path)));
    $('firebase-path').onchange = () => void load();
    $('firebase-load').onclick = () => void load();
    $('firebase-save').onclick = () => void save();
    $('firebase-delete').onclick = () => void remove();
    $('firebase-cleanup').onclick = () => void cleanup();
    void load();
  }
  return { init, load };
}
