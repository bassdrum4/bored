const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const load = () => import('../src/hub/hunt.js');

const IDS = ['storm', 'time', 'skatepark', 'shadow', 'reversi', 'f14', 'shapez', 'mancala', 'hat', 'profile', 'search', 'together'];

test('Bo’s Lost Christmas has twelve distinct presents with clues and found labels', async () => {
  const { PRESENTS, GIFT_SHAPE_KEY } = await load();
  assert.equal(PRESENTS.length, 12);
  assert.deepEqual(PRESENTS.map(p => p.id).sort(), [...IDS].sort());
  assert.equal(new Set(PRESENTS.map(p => p.name)).size, 12);
  for (const [index, present] of PRESENTS.entries()) {
    assert.ok(present.name.length > 2, present.id + ' name');
    if (index === 0) assert.equal(present.clue, '', 'first clue is hidden');
    else assert.ok(present.clue.length > 15, present.id + ' clue');
    assert.ok(present.where.length > 2, present.id + ' where');
    assert.match(present.wrap, /^#[0-9a-f]{6}$/i, present.id + ' wrap color');
    assert.match(present.ribbon, /^#[0-9a-f]{6}$/i, present.id + ' ribbon color');
    assert.ok(Number.isFinite(present.gx) && Number.isFinite(present.gy), present.id + ' tree position');
  }
  assert.equal(GIFT_SHAPE_KEY, 'RrRrRrRr:RyRy----:--Ry--Ry');
  // The Mancala clue must not name the game; players find it by the leaderboard.
  assert.doesNotMatch(PRESENTS.find(p => p.id === 'mancala').clue, /mancala/i);
  assert.equal(PRESENTS.find(p => p.id === 'storm').where, 'the homepage');
});

test('clues unlock only after the present before them, and the first clue stays hidden', async () => {
  const { PRESENTS, clueUnlocked } = await load();
  assert.equal(clueUnlocked(0, {}), false);
  assert.equal(clueUnlocked(0, { storm: 'now' }), false);
  assert.equal(clueUnlocked(1, {}), false);
  assert.equal(clueUnlocked(1, { storm: 'now' }), true);
  assert.equal(clueUnlocked(2, { storm: 'now' }), false);
  assert.equal(clueUnlocked(2, { storm: 'now', time: 'now' }), true);
  const allButLast = Object.fromEntries(PRESENTS.slice(0, -1).map(p => [p.id, 'now']));
  assert.equal(clueUnlocked(11, allButLast), true);
  assert.equal(clueUnlocked(12, allButLast), false);
  assert.equal(clueUnlocked(-1, allButLast), false);
});

test('presents unlock in order and the first one is always open', async () => {
  const { PRESENTS, presentUnlocked } = await load();
  assert.equal(presentUnlocked(0, {}), true);
  assert.equal(presentUnlocked('storm', {}), true);
  assert.equal(presentUnlocked(1, {}), false);
  assert.equal(presentUnlocked('time', {}), false);
  assert.equal(presentUnlocked('time', { storm: 'now' }), true);
  assert.equal(presentUnlocked('together', { storm: 'now', time: 'now' }), false);
  assert.equal(presentUnlocked('together', { storm: 'now', together: 'now' }), false);
  const allButLast = Object.fromEntries(PRESENTS.slice(0, -1).map(p => [p.id, 'now']));
  assert.equal(presentUnlocked('together', allButLast), true);
  assert.equal(presentUnlocked(12, allButLast), false);
  assert.equal(presentUnlocked(-1, allButLast), false);
  assert.equal(presentUnlocked('unknown', allButLast), false);
});

test('guest hunt progress saves in local storage and ignores unknown present ids', async () => {
  const { PRESENTS, GUEST_KEY, readGuestHunt } = await load();
  assert.equal(GUEST_KEY, 'bored.giftHunt.guest');
  const m = new Map();
  global.localStorage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  try {
    assert.deepEqual(readGuestHunt().found, {});
    assert.equal(readGuestHunt().completed_at, null);
    m.set(GUEST_KEY, JSON.stringify({ found: { storm: '2026-12-18T00:00:00.000Z', bogus: 'x' } }));
    let guest = readGuestHunt();
    assert.deepEqual(guest.found, { storm: '2026-12-18T00:00:00.000Z' });
    assert.equal(guest.found_count, 1);
    assert.equal(guest.has_badge, false);
    const all = Object.fromEntries(PRESENTS.map((p, i) => [p.id, `2026-12-18T00:00:${String(i).padStart(2, '0')}.000Z`]));
    m.set(GUEST_KEY, JSON.stringify({ found: all }));
    guest = readGuestHunt();
    assert.equal(guest.found_count, 12);
    assert.equal(guest.has_badge, true);
    assert.equal(guest.completed_at, '2026-12-18T00:00:11.000Z');
  } finally {
    delete global.localStorage;
  }
});

test('guest finds merge into account progress in hunt order without re-claiming account presents', async () => {
  const { PRESENTS, guestMergeIds } = await load();
  const guest = Object.fromEntries(PRESENTS.slice(0, 3).map(p => [p.id, '2026-12-18T00:00:00.000Z']));
  assert.deepEqual(guestMergeIds(guest, {}), ['storm', 'time', 'skatepark']);
  assert.deepEqual(guestMergeIds(guest, { storm: 'a', time: 'b' }), ['skatepark']);
  assert.deepEqual(guestMergeIds(guest, { storm: 'a', time: 'b', skatepark: 'c' }), []);
  assert.deepEqual(guestMergeIds({}, { storm: 'a' }), []);
  const all = Object.fromEntries(PRESENTS.map(p => [p.id, 'now']));
  assert.deepEqual(guestMergeIds(all, { storm: 'a' }), IDS.slice(1));
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'hunt.js'), 'utf8');
  assert.match(source, /export function mergeGuestHunt\(\)/);
  assert.match(source, /await mergeGuestHunt\(\)/);
  assert.match(source, /claimPresent\(id, \{ game: 'guest-merge' \}, \{ silent: true \}\)/);
  assert.match(source, /Your presents are saved to your account now\./);
  assert.match(source, /removeStored\(GUEST_KEY\)/);
});

test('a finished hunt keeps the gift hunt page and awards the Christmas Saver badge', async () => {
  const { huntComplete } = await load();
  assert.equal(huntComplete({}), false);
  assert.equal(huntComplete(Object.fromEntries(IDS.slice(0, 11).map(id => [id, 'now']))), false);
  assert.equal(huntComplete(Object.fromEntries(IDS.map(id => [id, 'now']))), true);
  const hunt = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'hunt.js'), 'utf8');
  assert.match(hunt, /export function huntComplete\(/);
  assert.match(hunt, /if \(huntComplete\(\)\) return null;/g);
  assert.match(hunt, /if \(huntComplete\(\)\) \{ overlay\.hidden = true; return; \}/);
  assert.match(hunt, /if \(!visible \|\| huntComplete\(\)\) \{ marker\?\.remove\(\); return; \}/);
  // The finished gift hunt page stays as it was: the tree, clues and board are not cleared.
  assert.doesNotMatch(hunt, /The finished hunt leaves only the 12 \/ 12 count and the badge\./);
  assert.doesNotMatch(hunt, /hunt-tree-presents', 'hunt-clue-list', 'hunt-leaderboard'\]\)\?\.replaceChildren/);
  assert.match(hunt, /buildTreePresents\(\);\s*buildClueList\(\);\s*buildLeaderboard\(\);\s*if \(count >= 12\) celebrateTree\(\);/);
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'hunt.css'), 'utf8');
  assert.doesNotMatch(css, /\.gift-hunt\.is-complete/);
  const badges = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'name-badges.css'), 'utf8');
  assert.match(badges, /data-badge="christmas-saver"\] \.badge-collection-symbol\{[^}]*width:1\.7rem;height:1\.48rem/);
  assert.doesNotMatch(badges, /data-badge="christmas-saver"\] \.badge-collection-symbol\{[^}]*width:46px/);
});

test('Mancala present hides in the card leaderboard preview, not the game page', () => {
  const hunt = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'hunt.js'), 'utf8');
  assert.match(hunt, /export function mancalaPreviewPresent\(\)/);
  assert.match(hunt, /data-hunt-mancala-slot/);
  assert.match(hunt, /claimPresent\('mancala', \{ game: 'mancala', entry: 'last' \}\)/);
  const library = fs.readFileSync(path.join(__dirname, '..', 'src', 'hub', 'library-view.js'), 'utf8');
  assert.match(library, /import \{[^}]*mancalaPreviewPresent[^}]*\} from '\.\/hunt\.js'/);
  assert.match(library, /dataset\.huntMancalaSlot = '1'/);
  const mancala = fs.readFileSync(path.join(__dirname, '..', 'src', 'games', 'content', 'mancala.html'), 'utf8');
  assert.doesNotMatch(mancala, /mc-hunt-present|mc-hunt-slot|bored:hunt-mancala/);
  assert.match(mancala, /id="mc-rank-list"/);
});

test('Bo’s dialogue changes at 0, 3, 6, 9, 11 and 12 found presents', async () => {
  const { BO_LINES, boLine } = await load();
  assert.deepEqual(BO_LINES, {
    0: 'Well... this is embarrassing.',
    3: "Maybe Christmas isn't ruined after all!",
    6: "Halfway there! I'm never flying in a snowstorm again.",
    9: 'Remind me to hire you next Christmas.',
    11: "Just one more. I could've sworn I packed it...",
    12: 'YOU SAVED CHRISTMAS!'
  });
  const expected = n => n >= 12 ? BO_LINES[12] : n >= 11 ? BO_LINES[11] : n >= 9 ? BO_LINES[9] : n >= 6 ? BO_LINES[6] : n >= 3 ? BO_LINES[3] : BO_LINES[0];
  for (let n = 0; n <= 12; n += 1) assert.equal(boLine(n), expected(n), 'count ' + n);
  assert.equal(boLine(-4), BO_LINES[0]);
  assert.equal(boLine(99), BO_LINES[12]);
  assert.equal(boLine('6'), BO_LINES[6]);
});

test('Lost and Found search matches present, gift and lost-and-found terms only', async () => {
  const { huntSearchMatch } = await load();
  for (const q of ['present', 'Present', 'presents', 'gift', 'GIFTS', 'lost and found', 'lost & found', 'lost found', '  lost   and   found  ', 'a present for Bo']) {
    assert.equal(huntSearchMatch(q), true, q);
  }
  for (const q of ['', '   ', 'nonsense', 'presentation', 'gifted', 'lost', 'found', 'birthday', 'chess']) {
    assert.equal(huntSearchMatch(q), false, q);
  }
});

test('legacy Game Zero helpers keep old numeric saves and cloud merges compatible', async () => {
  const { STAGES, V2_STAGES, ACCESS_KEY, HUNT_KEY, HUNT_V2_KEY, normalizeProgress, mergeProgress, advanceProgress, huntUnlocked, readHunt, mergeHunt } = await load();
  assert.equal(HUNT_KEY, 'bored.hunt.game-zero-v1');
  assert.equal(HUNT_V2_KEY, 'bored.hunt.game-zero-v2');
  assert.equal(ACCESS_KEY, 'GAMEZERO0XIV');
  assert.equal(STAGES.length, 13);
  assert.deepEqual(V2_STAGES.map(s => s.event), ['start', 'echo', 'mirror', 'hold', 'orphan', 'land', 'corner', 'land', 'signal', 'opening', 'land', 'terminal', 'unlock']);
  assert.equal(V2_STAGES.map(s => s.fragment || '').join(''), ACCESS_KEY);

  // Sequential old route: wrong games, skipped stages and duplicates cannot advance.
  let n = 1;
  for (const [i, stage] of STAGES.entries()) {
    if (i === 0) continue;
    assert.equal(advanceProgress(n, 'wrong', stage.event), n);
    if (i + 1 < STAGES.length) assert.equal(advanceProgress(n, STAGES[i + 1].game, STAGES[i + 1].event), n);
    n = advanceProgress(n, stage.game, stage.event);
    assert.equal(n, i < 9 ? i + 1 : i + 2);
    assert.equal(advanceProgress(n, stage.game, stage.event), n);
  }
  assert.equal(normalizeProgress(15), 0);
  assert.equal(normalizeProgress('6'), 0);
  assert.equal(normalizeProgress(999), 0);

  // Old and V2 counters survive merges in either order; completion codes 10 and 14 stay valid.
  for (let old = 0; old <= 14; old += 1) {
    for (let v = 101; v <= 113; v += 1) {
      const merged = mergeProgress(old, v);
      assert.equal(normalizeProgress(merged), merged);
      assert.equal(mergeProgress(merged, old), merged);
      assert.equal(mergeProgress(merged, v), merged);
      assert.equal(mergeProgress(old, v), mergeProgress(v, old));
    }
  }
  assert.equal(advanceProgress(mergeProgress(1, 103), 'chess', 'opening'), mergeProgress(2, 103));
  assert.ok(huntUnlocked(10));
  assert.ok(huntUnlocked(14));
  assert.ok(huntUnlocked(113));
  assert.ok(huntUnlocked(mergeProgress(10, 101)));
  assert.equal(huntUnlocked(0), false);
  assert.equal(huntUnlocked(1), false);

  const m = new Map();
  global.localStorage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) };
  try {
    assert.equal(readHunt(), 0);
    assert.equal(mergeHunt(103), true);
    assert.equal(m.get(HUNT_V2_KEY), '3');
    assert.equal(m.has(HUNT_KEY), false);
    assert.equal(readHunt(), 103);
    assert.equal(mergeHunt(103), false);
    m.set(HUNT_KEY, '1');
    assert.equal(readHunt(), mergeProgress(1, 103));
    assert.equal(mergeHunt(105), true);
    assert.equal(m.get(HUNT_V2_KEY), '5');
    assert.equal(m.get(HUNT_KEY), '1');
    assert.equal(mergeHunt(14), true);
    assert.equal(readHunt(), mergeProgress(14, 105));
    assert.equal(huntUnlocked(), true);
  } finally {
    delete global.localStorage;
  }
});

test('hunt migration keeps tables private, validates claims and awards one badge', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261218010000_bo_lost_christmas.sql'), 'utf8');
  for (const id of IDS) assert.match(sql, new RegExp(`'${id}'`), 'present id ' + id);
  assert.match(sql, /enable row level security/g);
  assert.match(sql, /revoke all on public\.christmas_hunt_discoveries from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.christmas_hunt_sessions from public, anon, authenticated/);
  assert.match(sql, /revoke all on public\.christmas_hunt_settings from public, anon, authenticated/);
  assert.match(sql, /create or replace function public\.christmas_hunt_state\(\)[\s\S]*?security definer[\s\S]*?set search_path = ''/);
  assert.match(sql, /create or replace function public\.christmas_hunt_start\(p_present text\)[\s\S]*?security definer[\s\S]*?set search_path = ''/);
  assert.match(sql, /create or replace function public\.christmas_hunt_claim\(p_token text, p_present text, p_proof jsonb default '\{\}'::jsonb\)[\s\S]*?security definer[\s\S]*?set search_path = ''/);
  assert.match(sql, /case when count\(\*\) = 12 then max\(found_at\) else null end as completed_at/);
  assert.match(sql, /if my_count < 12 then my_completed := null; end if;/);
  assert.match(sql, /s\.user_id <> uid or s\.present_id <> p_present/);
  assert.match(sql, /used_at is not null/);
  assert.match(sql, /on conflict \(user_id, present_id\) do nothing/);
  assert.match(sql, /'christmas-saver' = any/);
  assert.match(sql, /array\['christmas-saver'\]/);
  assert.match(sql, /'already', inserted = 0/);
  assert.match(sql, /'badge_awarded', badge_added and found_count >= 12/);
  assert.match(sql, /'active', now\(\) < settings\.closes_at/);
  assert.match(sql, /'closes_at', settings\.closes_at/);
  assert.match(sql, /christmas_hunt_set_closing\(p_closes_at timestamptz\)/);
  assert.match(sql, /is_analytics_admin\(\)/);
  assert.match(sql, /grant execute on function public\.christmas_hunt_state\(\) to anon, authenticated/);
  assert.match(sql, /grant execute on function public\.christmas_hunt_start\(text\) to authenticated/);
  assert.match(sql, /grant execute on function public\.christmas_hunt_claim\(text, text, jsonb\) to authenticated/);
  assert.doesNotMatch(sql, /grant execute on function public\.christmas_hunt_start\(text\) to anon/);
  assert.doesNotMatch(sql, /grant execute on function public\.christmas_hunt_claim\(text, text, jsonb\) to anon/);
  // The public board object never includes present ids or other players' timestamps.
  const board = sql.match(/jsonb_build_object\(\s*'rank', place, 'handle', handle, 'found_count', found_count,\s*'completed_at', completed_at, 'is_you'[\s\S]*?\)/);
  assert.ok(board, 'leaderboard row shape');
  assert.doesNotMatch(board[0], /present_id|found_at/);
  // Finding a present never creates an announcement.
  assert.doesNotMatch(sql, /insert into public\.announcements/i);
  assert.doesNotMatch(sql, /#gift-hunt/);
  assert.doesNotMatch(sql, /pg_advisory_xact_lock/);
  const followUp = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261218020000_bo_lost_christmas_claim_no_announcements.sql'), 'utf8');
  assert.match(followUp, /create or replace function public\.christmas_hunt_claim/);
  assert.match(followUp, /'christmas-saver' = any/);
  assert.doesNotMatch(followUp, /insert into public\.announcements/i);
  assert.doesNotMatch(followUp, /#gift-hunt/);
  assert.doesNotMatch(followUp, /pg_advisory_xact_lock/);
  // Every present waits for the one before it, in both start and claim.
  assert.match(sql, /present_id = present_order\[present_index - 1\]/);
  const orderSql = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261218030000_bo_lost_christmas_order.sql'), 'utf8');
  assert.match(orderSql, /create or replace function public\.christmas_hunt_start\(p_present text\)/);
  assert.match(orderSql, /create or replace function public\.christmas_hunt_claim\(p_token text, p_present text, p_proof jsonb default '\{\}'::jsonb\)/);
  assert.match(orderSql, /present_order text\[\] := array\[\s*'storm','time','skatepark','shadow','reversi','f14',\s*'shapez','mancala','hat','profile','search','together'\s*\]/);
  assert.equal((orderSql.match(/present_id = present_order\[present_index - 1\]/g) || []).length, 2);
  assert.doesNotMatch(orderSql, /insert into public\.announcements/i);
});
