// The turn-by-turn replay of a finished Bored Together game. The hub owns it:
// the match read already carries the move log and the final board, so nothing
// here touches the game documents, the network or storage. Games whose log does
// not hold per-turn positions get their turn lines and no stage.
import { node } from './dom.js';
import { applyPoolShot, initialPoolState, BALL_COLORS, POOL } from '../games/pool-engine.js';
import { advance, opening, ringPoint, tankSurface } from '../games/tank-engine.js';

export const RECAP_LINES = 14;
// A turn stays up long enough for its shot to land (about 0.4 s) and to be read.
export const RECAP_TURN_MS = 1500;

const square = (n, size) => String.fromCharCode(65 + (((Number(n) % size) + size) % size)) + (size - Math.floor(Number(n) / size));
// Battleship reads its grid by row: A-J across, 1-10 down (its own `key`).
const seaCell = n => String.fromCharCode(65 + Math.floor(Number(n) / 10)) + ((Number(n) % 10) + 1);
const seatOf = (mv, match) => (mv?.actor === match.p1 ? 1 : mv?.actor === match.p2 ? 2 : 0);

/* ── Turn lines ──────────────────────────────────────────────────────────── */

// What each player's saved turn actually was. `shot` drives the battleship
// stage; the rest is the sentence under the board.
function shotLookup(match, owner) {
  const state = match.state || {};
  const mine = new Map(), theirs = new Map();
  for (const shot of state.outgoing || []) if (Number.isInteger(shot?.cell)) mine.set(shot.cell, shot.hit === true);
  for (const shot of state.incoming || []) if (Number.isInteger(shot?.cell)) theirs.set(shot.cell, shot.hit === true);
  const sunk = (state.sunk || []).map(ship => (Array.isArray(ship?.cells) ? ship.cells : [])).filter(cells => cells.length);
  const fleet = (state.fleet || []).filter(ship => Array.isArray(ship) && ship.length);
  return { mine, theirs, sunk, fleet };
}

function poolShotText(mv) {
  const last = mv?.state_after?.lastShot;
  if (!last || typeof last !== 'object') return '';
  if (last.foul) return last.reason ? 'fouled \u2014 ' + String(last.reason).toLowerCase() : 'fouled';
  const potted = Array.isArray(last.potted) ? last.potted.filter(id => Number.isInteger(id) && id !== 0) : [];
  if (potted.length) return potted.length === 1 ? 'potted the ' + potted[0] + ' ball' : 'potted ' + potted.length + ' balls';
  return 'took a shot';
}

function turnOf(mv, match, owner, look) {
  const move = mv?.move || {};
  const seat = seatOf(mv, match);
  const who = seat === 1 ? match.p1_handle : seat === 2 ? match.p2_handle : '';
  let what = 'played a turn', shot = null, path = null;
  if (Array.isArray(move.fleet)) what = 'placed their ships';
  else if (Number.isInteger(move.fire)) {
    const hit = (mv.actor === owner ? look.mine : look.theirs).get(move.fire);
    shot = { cell: move.fire, hit: hit === true, known: !!seat && hit !== undefined, seat,
      target: mv.actor === owner ? 'opponent' : 'own' };
    what = 'fired at ' + seaCell(move.fire) + (hit === true ? ' \u00b7 hit' : hit === false ? ' \u00b7 miss' : '');
  } else if (Array.isArray(move.path) && move.path.length > 1) {
    path = move.path.map(Number);
    const jumped = Math.abs(Math.floor(path[0] / 8) - Math.floor(path[1] / 8)) === 2;
    what = (jumped ? 'jumped ' : 'moved ') + square(path[0], 8) + ' to ' + square(path[path.length - 1], 8);
  } else if (Number.isFinite(move.value)) what = 'scored ' + Number(move.value).toLocaleString('en-US');
  else if (Number.isFinite(move.angle)) what = move.weapon ? 'fired a ' + move.weapon + ' shell' : 'took a shot';
  else if (typeof move.action === 'string') what = 'chose ' + move.action.replace(/[_-]+/g, ' ');
  else if (move.winner != null || move.draw === true) what = 'ended the game';
  if (match.game === '8ball') { const text = poolShotText(mv); if (text) what = text; }
  return { who: who || 'A player', what, shot, path, seat, index: 0 };
}

// The last fourteen saved turns, in order, with their index in the whole log so
// a stage can rebuild the position they were played from.
export function recapTurns(match, owner) {
  const moves = Array.isArray(match?.moves) ? match.moves : [];
  const look = shotLookup(match, owner);
  const turns = moves.map((mv, index) => ({ ...turnOf(mv, match, owner, look), index }));
  return turns.slice(-RECAP_LINES).map((turn, i, list) => ({ ...turn, step: i + 1, total: list.length }));
}

/* ── Checkers: the board after every turn ────────────────────────────────── */

export function checkersBoardAt(moves, upto) {
  const board = Array.from({ length: 64 }, (_, i) => {
    const r = i >> 3, c = i % 8;
    return (r + c) % 2 === 0 ? 0 : r < 3 ? -1 : r > 4 ? 1 : 0;
  });
  for (let k = 0; k < upto && k < moves.length; k++) {
    const path = moves[k]?.move?.path;
    if (!Array.isArray(path) || path.length < 2) continue;
    for (let j = 1; j < path.length; j++) {
      const from = Number(path[j - 1]), to = Number(path[j]);
      if (!Number.isInteger(from) || from < 0 || from > 63 || !Number.isInteger(to) || to < 0 || to > 63) break;
      const piece = board[from];
      if (!piece) continue;
      board[from] = 0;
      if (Math.abs((to >> 3) - (from >> 3)) === 2) board[(from + to) / 2] = 0;
      const crown = Math.abs(piece) === 1 && (piece > 0 ? to < 8 : to >= 56);
      board[to] = crown ? piece * 2 : piece;
    }
  }
  return board;
}

function checkersStage(match) {
  const moves = Array.isArray(match.moves) ? match.moves : [];
  const el = node('div', undefined, 'bt-recap-board bt-recap-checkers');
  const cells = [];
  for (let i = 0; i < 64; i++) {
    const cell = node('span', undefined, 'bt-recap-sq' + ((Math.floor(i / 8) + i % 8) % 2 ? ' bt-recap-dark' : ''));
    cells.push(cell); el.append(cell);
  }
  let shown = 0;
  function apply(turn, instant) {
    const upto = turn.index + 1;
    if (upto <= shown) return;
    const board = checkersBoardAt(moves, upto);
    shown = upto;
    const landed = new Set((turn.path || []).slice(1));
    for (let i = 0; i < 64; i++) {
      const cell = cells[i];
      cell.replaceChildren();
      cell.classList.remove('bt-recap-just');
      const piece = board[i];
      if (!piece) continue;
      const mark = node('i', undefined, 'bt-recap-piece ' + (piece > 0 ? 'red' : 'black') + (Math.abs(piece) === 2 ? ' king' : ''));
      if (Math.abs(piece) === 2) mark.textContent = 'K';
      cell.append(mark);
      if (!instant && landed.has(i)) cell.classList.add('bt-recap-just');
    }
  }
  return { el, apply, reset() { shown = 0; for (const cell of cells) { cell.replaceChildren(); cell.classList.remove('bt-recap-just'); } } };
}

/* ── Battleship: the shell travels, then the square answers ──────────────── */

function battleshipStage(match, owner, still) {
  const look = shotLookup(match, owner);
  const el = node('div', undefined, 'bt-recap-fleets');
  function fleetBoard(label, key, ships) {
    const group = node('div', undefined, 'bt-recap-fleet');
    const grid = node('div', undefined, 'bt-recap-board bt-recap-sea');
    grid.dataset.fleet = key;
    const cells = [];
    for (let i = 0; i < 100; i++) {
      const cell = node('span', undefined, 'bt-recap-sq' + ((Math.floor(i / 10) + i % 10) % 2 ? ' alt' : ''));
      cell.dataset.cell = String(i);
      cells.push(cell); grid.append(cell);
    }
    const shell = node('i', undefined, 'bt-recap-shell');
    shell.hidden = true; grid.append(shell);
    group.append(node('p', label, 'bt-recap-fleet-label'), grid);
    el.append(group);
    return { cells, shell, ships };
  }
  const boards = {
    own: fleetBoard('Your fleet', 'own', look.fleet),
    opponent: fleetBoard('Opponent’s fleet', 'opponent', look.sunk)
  };
  let timer = 0, pending = null;
  function land(shot) {
    const { cells, ships } = boards[shot.target];
    const cell = cells[shot.cell];
    if (!cell) return;
    cell.classList.add(shot.hit ? 'hit' : 'miss');
    for (const ship of ships) {
      if (ship.every(c => cells[c]?.classList.contains('hit'))) for (const c of ship) cells[c]?.classList.add('sunk');
    }
  }
  function settle() {
    clearTimeout(timer);
    if (!pending) return;
    boards[pending.target].shell.hidden = true;
    land(pending);
    pending = null;
  }
  function apply(turn, instant) {
    const shot = turn.shot;
    settle();
    if (!shot?.known || !boards[shot.target]?.cells[shot.cell]) return;
    if (instant || still) { land(shot); return; }
    const { shell } = boards[shot.target];
    const row = Math.floor(shot.cell / 10), col = shot.cell % 10;
    shell.hidden = false;
    shell.style.transition = 'none';
    shell.style.left = ((col + 0.5) * 10) + '%';
    shell.style.top = (shot.seat === 2 ? -4 : 104) + '%';
    void shell.offsetWidth;
    shell.style.transition = 'top .42s cubic-bezier(.35,.1,.7,1), opacity .12s';
    shell.style.top = ((row + 0.5) * 10) + '%';
    pending = shot;
    timer = setTimeout(settle, 430);
  }
  return { el, apply, reset() {
    clearTimeout(timer); pending = null;
    for (const { cells, shell } of Object.values(boards)) {
      shell.hidden = true;
      for (const cell of cells) cell.classList.remove('hit', 'miss', 'sunk');
    }
  } };
}

/* ── 8 ball: the shot plays through the real pool engine ─────────────────── */

export function poolFrames(match) {
  const moves = Array.isArray(match.moves) ? match.moves : [];
  const out = new Array(moves.length).fill(null);
  let state = initialPoolState();
  moves.forEach((mv, index) => {
    try {
      const result = applyPoolShot(state, mv.move || {}, seatOf(mv, match) || 1, { trace: true });
      out[index] = { frames: result.frames, after: result.state.balls };
      state = result.state;
    } catch {
      const balls = Array.isArray(mv.state_after?.balls) ? mv.state_after.balls : state.balls;
      out[index] = { frames: null, after: balls };
      state = { ...state, balls };
    }
  });
  return out;
}

function poolStage(match, still) {
  const data = poolFrames(match);
  const el = node('div', undefined, 'bt-recap-board bt-recap-pool');
  for (const [x, y] of [[0, 0], [100, 0], [0, 100], [100, 100], [50, 0], [50, 100]]) {
    const pocket = node('i', undefined, 'bt-recap-pocket');
    pocket.style.left = x + '%'; pocket.style.top = y + '%';
    el.append(pocket);
  }
  const shown = new Map();
  function render(balls) {
    const alive = new Set();
    for (const ball of balls || []) {
      alive.add(ball.id);
      let el2 = shown.get(ball.id);
      if (!el2) {
        el2 = node('i', undefined, 'bt-recap-ball' + (ball.id === 0 ? ' cue' : ''));
        el2.style.background = BALL_COLORS[ball.id] || '#e7b53c';
        if (ball.id === 0) el2.style.background = '#f6f2ea';
        if (ball.id === 8) el2.classList.add('eight');
        el2.textContent = ball.id === 0 ? '' : String(ball.id);
        shown.set(ball.id, el2); el.append(el2);
      }
      el2.style.left = (ball.x / POOL.width * 100) + '%';
      el2.style.top = (ball.y / POOL.height * 100) + '%';
    }
    for (const [id, el2] of shown) if (!alive.has(id)) { el2.remove(); shown.delete(id); }
  }
  let anim = 0;
  function apply(turn, instant) {
    const frame = data[turn.index];
    clearInterval(anim);
    if (!frame) return;
    if (instant || still || !Array.isArray(frame.frames) || !frame.frames.length) { render(frame.after); return; }
    const frames = frame.frames;
    let i = 0;
    const step = Math.max(1, Math.ceil(frames.length / 24));
    anim = setInterval(() => {
      render(frames[i]);
      i += step;
      if (i >= frames.length) { clearInterval(anim); render(frame.after); }
    }, 22);
  }
  return { el, apply, reset() { clearInterval(anim); for (const el2 of shown.values()) el2.remove(); shown.clear(); } };
}

/* ── Tank 2: the stored shots replay through the real engine ─────────────── */

export function tankShots(match) {
  const state = match.state || {};
  const out = [];
  let current = opening(state.seed || 1);
  for (const shot of state.shots || []) {
    try {
      const result = advance(current, shot);
      const world = result.world;
      out.push({ trail: world.trails[world.trails.length - 1] || [], tanks: world.tanks.map(t => ({ hp: t.hp, surf: tankSurface(world, t), point: ringPoint(t.s) })) });
      current = result.next;
    } catch { break; }
  }
  return out;
}

function tankStage(match, still) {
  const shots = tankShots(match);
  const wrap = node('div', undefined, 'bt-recap-board bt-recap-tank');
  const canvas = node('canvas');
  canvas.width = 960; canvas.height = 580;
  wrap.append(canvas);
  const ctx = canvas.getContext('2d');
  let timer = 0;
  function paint(trail, tanks, upto) {
    ctx.clearRect(0, 0, 960, 580);
    ctx.fillStyle = '#2f2a25'; ctx.fillRect(0, 0, 960, 580);
    ctx.strokeStyle = '#8b8375'; ctx.lineWidth = 2; ctx.beginPath();
    for (let i = 0; i < Math.min(upto, trail.length); i++) {
      const p = trail[i];
      if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
    }
    ctx.stroke();
    for (const tank of tanks || []) {
      ctx.fillStyle = tank.hp > 0 ? '#efe9dc' : '#6d6459';
      ctx.fillRect(tank.surf.x - 14, tank.surf.y - 7, 28, 8);
    }
  }
  function apply(turn, instant) {
    clearTimeout(timer);
    const shot = shots[turn.index];
    if (!shot) return;
    if (instant || still || !shot.trail.length) { paint(shot.trail, shot.tanks, shot.trail.length); return; }
    const trail = shot.trail, tanks = shot.tanks;
    const started = performance.now();
    const tick = () => {
      const f = Math.min(1, (performance.now() - started) / 480);
      paint(trail, tanks, Math.ceil(trail.length * f));
      if (f < 1) timer = setTimeout(tick, 24);
    };
    paint(trail, tanks, 0);
    tick();
  }
  return { el: wrap, apply, reset() { clearTimeout(timer); ctx.clearRect(0, 0, 960, 580); } };
}

export function createRecapStage(match, owner, still) {
  try {
    if (match.game === 'checkers') return checkersStage(match);
    if (match.game === 'battleship') return battleshipStage(match, owner, still);
    if (match.game === '8ball') return poolStage(match, still);
    if (match.game === 'tank2') return tankStage(match, still);
  } catch { /* a stage is a nicety; the turn lines still play */ }
  return null;
}
