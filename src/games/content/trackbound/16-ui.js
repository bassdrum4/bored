/* HUD, crowd and screens.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, vlen } from './00-core.js';
import { dailyRecord, saveDaily, saved, seedDate } from './01-store.js';
import { CAMPAIGN, MEDALS, medalTimes } from './09-campaign.js';
import { COMBO_WINDOW, car, current, freeplayBest, isCustom, isFreeplay, nextRing, race, world } from './14-race.js';

/* ── formatting and HUD ───────────────────────────────────────────────────── */
const clock = ms => (ms < 0 ? '-' : '') + (Math.abs(ms) / 1000).toFixed(3);
const RANK = { bronze: 1, silver: 2, gold: 3, author: 4 };
const medalName = id => (MEDALS.find(medal => medal.id === id) || { name: 'No medal' }).name;

function goldCount() {
  const stored = saved.medals;
  return CAMPAIGN.reduce((total, entry) => total + ((stored[entry.id] === 'gold' || stored[entry.id] === 'author') ? 1 : 0), 0);
}

function paintSplit(index, msMine) {
  const node = $('hudDelta');
  const target = race.best && race.best.splits && race.best.splits[index - 1];
  if (!target || !Number.isFinite(target)) return;
  const diff = msMine - target;
  node.textContent = (diff <= 0 ? '−' : '+') + Math.abs(diff / 1000).toFixed(3) +
    ' · cp ' + index + '/' + race.cpTotal;
  node.className = diff <= 0 ? 'ahead' : 'behind';
}

function paintBest() {
  if (isFreeplay()) {
    $('hudBest').textContent = 'BEST ' + freeplayBest() + ' PTS';
    $('hudDelta').textContent = '';
    return;
  }
  $('hudBest').textContent = race.best ? 'BEST ' + clock(race.best.ms) : 'BEST —';
  // On the daily there is a second clock worth knowing: the fastest run today.
  if (race.rival && world && world.id === 'daily') {
    $('hudDelta').textContent = 'RIVAL ' + clock(race.rival.ms);
    $('hudDelta').className = 'behind';
    return;
  }
  if (race.state === 'finished' && race.previousBest) {
    const diff = Math.round(race.finishedAt * 1000) - race.previousBest;
    const node = $('hudDelta');
    node.textContent = (diff <= 0 ? '−' : '+') + Math.abs(diff / 1000).toFixed(3);
    node.className = diff <= 0 ? 'ahead' : 'behind';
  } else {
    $('hudDelta').textContent = '';
  }
}

function paintMedals() {
  const rail = $('medalRail');
  if (!rail || !world) return;
  rail.replaceChildren();
  // A freeplay park has no author time, so medals would all read 0.000.
  rail.hidden = isFreeplay() || isCustom();
  if (isFreeplay() || isCustom()) return;
  const rows = medalTimes(world.author).map(medal => ({ id: medal.id, label: clock(medal.ms) }));
  for (const entry of rows) {
    const row = el('div', 'm ' + entry.id);
    row.appendChild(el('span', '', entry.label));
    row.appendChild(el('i', ''));
    rail.appendChild(row);
  }
}

function paintComboBar() {
  const bar = $('comboBar');
  if (!bar) return;
  const live = (isFreeplay() || (world && world.open)) && race.combo > 1 && race.state !== 'finished';
  bar.classList.toggle('show', !!live);
  bar.firstElementChild.style.width = live
    ? Math.max(0, Math.min(1, race.comboClock / COMBO_WINDOW)) * 100 + '%'
    : '0%';
}

function paintHud() {
  if (!car) return;
  paintComboBar();
  $('hudTime').textContent = race.state === 'finished' ? clock((race.finishedAt || 0) * 1000) : clock(race.t * 1000);
  $('hudKmh').textContent = Math.round(vlen(car.v) * 3.6);
  if (isFreeplay() || (world && world.open)) {
    const spin = Math.abs(race.spinDeg), flip = Math.abs(race.flipDeg);
    const live = car.grounded ? '' : 'AIR ' + race.air.toFixed(1) + 's · ' +
      (flip >= spin ? 'FLIP ' : 'SPIN ') + Math.round(Math.max(spin, flip)) + '°';
    $('hudTrick').textContent = live;
    $('hudTrick').className = live ? 'show' : '';
    $('hudTime').textContent = String(race.points || 0);
    if (isFreeplay()) {
      const gate = nextRing();
      $('hudCP').textContent = 'RINGS ' + race.rings + ' / ' + (world.rings ? world.rings.length : 0) +
        (gate ? ' · NEXT ' + Math.round(gate.distance) + ' m' : '') +
        (race.combo > 1 ? ' · COMBO ×' + race.combo : '');
    } else {
      $('hudCP').textContent = 'TIME ' + clock(race.t * 1000) + ' · CP ' + race.cp + ' / ' + race.cpTotal +
        (race.combo > 1 ? ' · COMBO ×' + race.combo : '');
    }
    return;
  }
  $('hudCP').textContent = 'CP ' + race.cp + ' / ' + race.cpTotal;
  $('hudTrick').textContent = '';
  $('hudTrick').className = '';
}

/* ── the day's crowd ────────────────────────────────────────────────────────
   The daily ribbon comes from the shared seed, so its times are comparable and
   can be pooled without accounts: a run is a time and a path. Nothing here is
   needed to play. A failed request leaves the result screen exactly as it would
   have been without it, and a park with no network still races its own ghost. */
const TRAX_URL = 'https://djdpttltfmwkofdrvkem.supabase.co/functions/v1/trackbound';
const TRAX_KEY = 'sb_publishable_Ayx7pzjm55vlzQ4u8se9KA_O97WK-QZ';
const BUCKET_MS = 5000, BUCKET_FROM = 10000, BUCKETS = 16;

async function trackApi(path, body) {
  if (typeof fetch !== 'function') return null;
  try {
    const response = await fetch(TRAX_URL + path, {
      cache: 'no-store',
      headers: Object.assign({ apikey: TRAX_KEY }, body ? { 'Content-Type': 'application/json' } : {}),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(9000) : undefined,
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (error) { return null; }
}

// A ghost is recorded at 20 Hz with ten numbers a sample. Half of that is plenty
// for another car on the same road, and a hundredth of a unit is finer than the
// line anyone drives, so the upload is a tenth of the record.
function packGhost(record) {
  if (!Array.isArray(record) || record.length < 2) return null;
  const out = [];
  for (let i = 0; i < record.length; i += 2) {
    const sample = record[i];
    if (!Array.isArray(sample) || sample.length < 10) continue;
    const row = [];
    for (let k = 0; k < 10; k++) {
      const value = Number(sample[k]);
      if (!Number.isFinite(value)) return null;
      // Normalise -0 to 0: it survives JSON but not an equality check.
      const rounded = Math.round(value * 100) / 100;
      row.push(rounded === 0 ? 0 : rounded);
    }
    out.push(row);
    if (out.length >= 1200) break;
  }
  return out.length > 1 ? out : null;
}

// Anything coming back from the board is data, not a promise: it has to be a
// usable ghost or it is dropped.
function unpackGhost(value) {
  if (!Array.isArray(value) || value.length < 2) return null;
  const rows = [];
  for (const sample of value) {
    if (!Array.isArray(sample) || sample.length < 10) continue;
    const row = sample.map(Number);
    if (!row.every(Number.isFinite)) return null;
    rows.push(row);
  }
  return rows.length > 1 ? rows : null;
}

function paintCrowd(data, ms) {
  const line = $('resCrowd'), bars = $('resDist'), rivalLine = $('resRival');
  if (!line || !bars || !world || world.id !== 'daily') return;
  const population = Number(data.population) || 0;
  const parts = [];
  if (data.betterThan != null) parts.push('faster than ' + data.betterThan + '% of ' + population);
  else parts.push(population + (population === 1 ? ' other time' : ' other times') + ' today');
  if (data.yourRank) parts.push('#' + data.yourRank + ' of ' + (population + 1));
  line.textContent = 'TODAY · ' + parts.join(' · ');
  line.hidden = false;

  const dist = Array.isArray(data.dist) ? data.dist : [];
  const peak = Math.max(1, ...dist);
  bars.replaceChildren();
  dist.forEach((count, index) => {
    const bar = el('i', index === data.yourBucket ? 'you' : '');
    bar.style.height = Math.max(2, Math.round((count / peak) * 100)) + '%';
    bar.title = count + ' at ' + clock(BUCKET_FROM + index * BUCKET_MS + BUCKET_MS / 2) + 's';
    bars.appendChild(bar);
  });
  bars.hidden = !dist.length;

  const rival = data.best && Number(data.best.ms) < ms ? { ms: Number(data.best.ms), ghost: unpackGhost(data.best.ghost) } : null;
  if (rival && rival.ghost) {
    race.rival = rival;
    const record = dailyRecord(seedDate());
    if (record) { record.rival = rival; saveDaily(seedDate(), record); }
    if (rivalLine) {
      rivalLine.hidden = false;
      rivalLine.textContent = 'RIVAL · ' + clock(rival.ms) + ' · fastest today, racing you next run';
    }
    const button = $('resRivalBtn');
    if (button) button.hidden = false;
  }
}

async function reportDaily(ms, medal) {
  const ghost = packGhost(race.record);
  if (!ghost) return;
  const day = seedDate();
  const data = await trackApi('/daily', { date: day, ms: Math.round(ms), medal: medal || null, ghost });
  if (!data) return;
  // The player may have left the result screen while the request was out.
  if (race.state !== 'finished' || !world || world.id !== 'daily') return;
  paintCrowd(data, ms);
}

/* ── screens ──────────────────────────────────────────────────────────────── */
let mode = 'menu';
let paused = false;
// Other modules drive the screens, so they set these through a setter rather
// than writing a binding that only this module may assign.
function setMode(next) { mode = next; }
function setPaused(next) { paused = next; }

function setScreens() {
  $('screenMenu').hidden = mode !== 'menu';
  $('screenEditor').hidden = mode !== 'editor';
  $('screenPause').hidden = !(mode === 'race' && paused);
  $('screenResult').hidden = !(mode === 'race' && race.state === 'finished');
  $('hud').hidden = mode !== 'race';
  $('btnMenu').hidden = mode !== 'race';
  $('pauseNewPark').hidden = !isFreeplay();
  if ($('pauseGhost')) $('pauseGhost').hidden = isFreeplay();
  // Editing is only offered back to a driver who is testing their own draft;
  // a course played from the list is someone else's run, not an edit session.
  const ownDraft = isCustom() && current.testDrive === true;
  $('pauseEdit').hidden = !ownDraft;
  $('resEdit').hidden = !ownDraft;
  $('resNext').hidden = isCustom();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The inviter's name treatment, carried on the name the hub printed. The tier
// arrives with the public track list; a missing or zero tier leaves it plain.
const INVITE_MEDALS = { 1: 'Plus One', 2: 'Enabler', 3: 'Bad Influence' };
// A personal style (the hub's __boredMedalStyles) replaces the tier's drawing and name.
const INVITE_STYLES = { penguin: 'Prof Penguin', gold: 'Gold Supporter' };
function inviteName(text, tier) {
  const span = el('span', '', String(text == null ? 'Bored player' : text));
  if(window.__boredBadge)return window.__boredBadge(span,text,tier);
  const rank = Number(tier) || 0;
  if (rank >= 1 && rank <= 3) {
    const style = (window.__boredMedalStyles || {})[String(text || '').trim().toLowerCase()];
    const label = INVITE_STYLES[style] || INVITE_MEDALS[rank];
    span.className = 'inv-name inv-name-' + (INVITE_STYLES[style] ? style : rank);
    span.title = label;
    span.setAttribute('aria-label', span.textContent + ' — ' + label);
  }
  return span;
}

// ── exports
export { RANK, clock, el, goldCount, inviteName, medalName, mode, packGhost, paintBest, paintCrowd, paintHud, paintMedals, paintSplit, paused, reportDaily, setMode, setPaused, setScreens, unpackGhost };
