'use strict';
/* Rocketball — two-player 2D car soccer with matter.js.
   Rewritten for the candidate preview so the field, ball and goals are visible
   and the match actually starts, scores and ends. Physics by matter.js (MIT). */

const { Engine, World, Bodies, Body, Events } = Matter;

const W = 1600;
const H = 900;
const GROUND_Y = 840;
const GOAL_TOP = 590;
const MATCH_TIME = 120;
const BALL_R = 30;

const canvas = document.getElementById('field');
const ctx = canvas.getContext('2d');
const hud = document.getElementById('hud');
const hudBlue = document.getElementById('hudBlue');
const hudOrange = document.getElementById('hudOrange');
const hudClock = document.getElementById('hudClock');
const goalMsg = document.getElementById('goalMsg');
const startScreen = document.getElementById('startScreen');
const endScreen = document.getElementById('endScreen');
const endTitle = document.getElementById('endTitle');
const endScore = document.getElementById('endScore');
const touch = document.getElementById('touch');

const COLORS = {
  paper: '#f5f2ea',
  field: '#fffdf7',
  ink: '#191713',
  muted: '#6b6558',
  line: '#d8d2c4',
  blue: '#2f5d8a',
  orange: '#8f3b24',
  ball: '#e9e3d7'
};

let engine = null;
let world = null;
let ball = null;
let cars = [];
let state = 'menu';
let scores = { blue: 0, orange: 0 };
let timeLeft = MATCH_TIME;
let resetTimer = 0;
let lastFrame = 0;
let acc = 0;
const keys = new Set();
const pressed = new Set();
const view = { dpr: 1, cw: 0, ch: 0, scale: 1, ox: 0, oy: 0 };

function setupWorld() {
  engine = Engine.create();
  world = engine.world;
  world.gravity.y = 1.15;

  const wall = { isStatic: true, friction: 0.1, restitution: 0.4 };
  World.add(world, [
    // ground and roof
    Bodies.rectangle(W / 2, GROUND_Y + 60, W + 600, 120, Object.assign({ label: 'ground' }, wall)),
    Bodies.rectangle(W / 2, -20, W + 400, 40, wall),
    // side walls above each goal mouth
    Bodies.rectangle(-20, (GOAL_TOP - 40) / 2, 40, GOAL_TOP + 40, wall),
    Bodies.rectangle(W + 20, (GOAL_TOP - 40) / 2, 40, GOAL_TOP + 40, wall),
    // back of each net
    Bodies.rectangle(-40, 730, 40, 380, wall),
    Bodies.rectangle(W + 40, 730, 40, 380, wall)
  ]);

  // Little angled lips at the top of each goal so the ball rolls in rather than resting on the edge.
  const lipL = Bodies.rectangle(18, GOAL_TOP - 8, 70, 18, wall);
  Body.setAngle(lipL, -0.5);
  const lipR = Bodies.rectangle(W - 18, GOAL_TOP - 8, 70, 18, wall);
  Body.setAngle(lipR, 0.5);
  World.add(world, [lipL, lipR]);

  ball = Bodies.circle(W / 2, GROUND_Y - 280, BALL_R, {
    label: 'ball',
    density: 0.003,
    friction: 0.02,
    frictionAir: 0.001,
    restitution: 0.82
  });

  const blue = Bodies.rectangle(360, GROUND_Y - 22, 104, 38, {
    label: 'blue', density: 0.004, friction: 0.05, frictionAir: 0.008, restitution: 0.1
  });
  blue.team = 'blue';
  blue.controls = { left: 'KeyA', right: 'KeyD', jump: 'KeyW', boost: 'KeyS' };
  blue.color = COLORS.blue;
  blue.startX = 360;

  const orange = Bodies.rectangle(W - 360, GROUND_Y - 22, 104, 38, {
    label: 'orange', density: 0.004, friction: 0.05, frictionAir: 0.008, restitution: 0.1
  });
  orange.team = 'orange';
  orange.controls = { left: 'ArrowLeft', right: 'ArrowRight', jump: 'ArrowUp', boost: 'ArrowDown' };
  orange.color = COLORS.orange;
  orange.startX = W - 360;

  cars = [blue, orange];
  World.add(world, [ball, blue, orange]);

  Events.on(engine, 'collisionStart', event => {
    for (const pair of event.pairs) {
      const a = pair.bodyA, b = pair.bodyB;
      if ((a === ball && cars.includes(b)) || (b === ball && cars.includes(a))) {
        const car = a === ball ? b : a;
        // A small extra kick makes a fast bumper hit feel like a strike.
        const speed = Math.hypot(car.velocity.x, car.velocity.y);
        if (speed > 1.5) {
          Body.applyForce(ball, ball.position, {
            x: car.velocity.x * 0.00055,
            y: Math.min(0, car.velocity.y) * 0.00055 - 0.002
          });
        }
      }
    }
  });
}

function resetPositions() {
  Body.setPosition(ball, { x: W / 2, y: GROUND_Y - 280 });
  Body.setVelocity(ball, { x: 0, y: 0 });
  Body.setAngularVelocity(ball, 0);
  Body.setAngle(ball, 0);
  for (const car of cars) {
    Body.setPosition(car, { x: car.startX, y: GROUND_Y - 22 });
    Body.setVelocity(car, { x: 0, y: 0 });
    Body.setAngularVelocity(car, 0);
    Body.setAngle(car, 0);
  }
  resetTimer = 0;
  goalMsg.hidden = true;
}

function isGrounded(car) {
  return car.bounds.max.y >= GROUND_Y - 3 && car.velocity.y >= -1;
}

function stepCar(car, dt) {
  const c = car.controls;
  const dir = (keys.has(c.right) ? 1 : 0) - (keys.has(c.left) ? 1 : 0);
  const boosting = keys.has(c.boost);
  const grounded = isGrounded(car);
  let vx = car.velocity.x;
  const vy = car.velocity.y;

  if (grounded) {
    const accel = boosting ? 0.72 : 0.46;
    const maxSpeed = boosting ? 13 : 9.5;
    if (dir) vx = Math.max(-maxSpeed, Math.min(maxSpeed, vx + dir * accel));
    else vx *= 0.93;
    Body.setVelocity(car, { x: vx, y: vy });
    // Settle the chassis upright on the ground.
    if (Math.abs(car.angle) > 0.02) Body.setAngle(car, car.angle * 0.72);
    Body.setAngularVelocity(car, 0);
    if (pressed.has(c.jump)) {
      Body.setVelocity(car, { x: vx, y: -12.8 });
      Body.setAngularVelocity(car, 0);
    }
  } else {
    if (dir) {
      Body.setVelocity(car, { x: Math.max(-12, Math.min(12, vx + dir * 0.09)), y: vy });
      Body.setAngularVelocity(car, Math.max(-0.34, Math.min(0.34, car.angularVelocity + dir * 0.02)));
    }
  }
}

function checkGoal() {
  const p = ball.position;
  if (p.y > GOAL_TOP + 10 && p.x < 86) {
    scoreGoal('orange');
  } else if (p.y > GOAL_TOP + 10 && p.x > W - 86) {
    scoreGoal('blue');
  } else if (p.y > H + 300 || p.x < -300 || p.x > W + 300) {
    resetPositions();
  }
}

function scoreGoal(team) {
  scores[team]++;
  updateHud();
  goalMsg.textContent = (team === 'blue' ? 'Blue' : 'Orange') + ' scores';
  goalMsg.hidden = false;
  resetTimer = 0.95;
  updateHud();
}

function stepPhysics(dt) {
  for (const car of cars) stepCar(car, dt);
  Engine.update(engine, dt * 1000);

  // Keep the ball in a range where the Matter solver stays reliable.
  const speed = Math.hypot(ball.velocity.x, ball.velocity.y);
  if (speed > 19) {
    const k = 19 / speed;
    Body.setVelocity(ball, { x: ball.velocity.x * k, y: ball.velocity.y * k });
  }
  checkGoal();
}

function updateHud() {
  hudBlue.textContent = 'BLUE ' + scores.blue;
  hudOrange.textContent = scores.orange + ' ORANGE';
  const left = Math.max(0, Math.ceil(timeLeft));
  const m = Math.floor(left / 60);
  const s = left % 60;
  hudClock.textContent = m + ':' + (s < 10 ? '0' : '') + s;
}

function startMatch() {
  scores = { blue: 0, orange: 0 };
  timeLeft = MATCH_TIME;
  keys.clear();
  pressed.clear();
  resetPositions();
  updateHud();
  state = 'playing';
  startScreen.hidden = true;
  endScreen.hidden = true;
  hud.classList.add('on');
  if (matchMedia('(pointer: coarse)').matches) touch.classList.add('on');
  lastFrame = performance.now();
  acc = 0;
}

function endMatch() {
  state = 'over';
  keys.clear();
  goalMsg.hidden = true;
  hud.classList.remove('on');
  touch.classList.remove('on');
  const b = scores.blue, o = scores.orange;
  endTitle.textContent = b === o ? 'Draw' : (b > o ? 'Blue wins' : 'Orange wins');
  endScore.textContent = b + ' - ' + o;
  endScreen.hidden = false;
}

function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = window.innerWidth;
  const ch = window.innerHeight;
  canvas.width = Math.round(cw * dpr);
  canvas.height = Math.round(ch * dpr);
  view.dpr = dpr;
  view.cw = cw;
  view.ch = ch;
  view.scale = Math.min(cw / W, ch / H);
  view.ox = (cw - W * view.scale) / 2;
  view.oy = (ch - H * view.scale) / 2;
}

function drawCar(car) {
  ctx.save();
  ctx.translate(car.position.x, car.position.y);
  ctx.rotate(car.angle);
  // wheels
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.arc(-32, 17, 11, 0, Math.PI * 2);
  ctx.arc(32, 17, 11, 0, Math.PI * 2);
  ctx.fill();
  // body
  ctx.fillStyle = car.color;
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(-52, -19, 104, 38, 7);
  ctx.fill();
  ctx.stroke();
  // windscreen block
  ctx.fillStyle = 'rgba(255, 253, 247, .36)';
  ctx.beginPath();
  ctx.roundRect(-16, -14, 32, 14, 3);
  ctx.fill();
  ctx.restore();
}

function render() {
  const { dpr, cw, ch, scale, ox, oy } = view;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = COLORS.paper;
  ctx.fillRect(0, 0, cw, ch);
  ctx.setTransform(dpr * scale, 0, 0, dpr * scale, dpr * ox, dpr * oy);

  // arena
  ctx.fillStyle = COLORS.field;
  ctx.fillRect(0, 0, W, H);

  // goal mouths
  ctx.fillStyle = 'rgba(143, 59, 36, .14)';
  ctx.fillRect(0, GOAL_TOP, 86, GROUND_Y - GOAL_TOP);
  ctx.fillStyle = 'rgba(47, 93, 138, .14)';
  ctx.fillRect(W - 86, GOAL_TOP, 86, GROUND_Y - GOAL_TOP);

  // halfway line and circle
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 3;
  ctx.setLineDash([14, 16]);
  ctx.beginPath();
  ctx.moveTo(W / 2, 0);
  ctx.lineTo(W / 2, GROUND_Y);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.arc(W / 2, GROUND_Y - 150, 120, 0, Math.PI * 2);
  ctx.stroke();

  // walls and goal posts
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, GOAL_TOP);
  ctx.moveTo(W, 0);
  ctx.lineTo(W, GOAL_TOP);
  ctx.moveTo(0, GOAL_TOP);
  ctx.lineTo(0, GROUND_Y);
  ctx.moveTo(W, GOAL_TOP);
  ctx.lineTo(W, GROUND_Y);
  ctx.stroke();

  ctx.strokeStyle = COLORS.orange;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(4, GOAL_TOP);
  ctx.lineTo(86, GOAL_TOP);
  ctx.lineTo(86, GROUND_Y);
  ctx.stroke();
  ctx.strokeStyle = COLORS.blue;
  ctx.beginPath();
  ctx.moveTo(W - 4, GOAL_TOP);
  ctx.lineTo(W - 86, GOAL_TOP);
  ctx.lineTo(W - 86, GROUND_Y);
  ctx.stroke();

  // ground
  ctx.fillStyle = COLORS.ink;
  ctx.fillRect(-200, GROUND_Y, W + 400, H - GROUND_Y + 200);
  ctx.fillStyle = COLORS.line;
  ctx.fillRect(0, GROUND_Y - 2, W, 2);

  // ball
  ctx.fillStyle = COLORS.ball;
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(ball.position.x, ball.position.y, BALL_R, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.ink;
  ctx.beginPath();
  ctx.arc(ball.position.x, ball.position.y, 5, 0, Math.PI * 2);
  ctx.fill();

  for (const car of cars) drawCar(car);
}

function frame(now) {
  const dt = Math.min((now - lastFrame) / 1000 || 0, 0.05);
  lastFrame = now;
  if (state === 'playing') {
    if (resetTimer > 0) {
      resetTimer -= dt;
      if (resetTimer <= 0) {
        resetPositions();
      }
    } else {
      timeLeft -= dt;
      if (timeLeft <= 0) {
        timeLeft = 0;
        updateHud();
        endMatch();
      } else {
        acc += dt;
        const step = 1 / 60;
        let guard = 0;
        while (acc >= step && guard++ < 5) {
          stepPhysics(step);
          pressed.clear();
          acc -= step;
          if (resetTimer > 0) break;
        }
        updateHud();
      }
    }
  }
  render();
  requestAnimationFrame(frame);
}

function codeFor(event) {
  if (event.code) return event.code;
  return '';
}

window.addEventListener('keydown', event => {
  const code = codeFor(event);
  if (!code) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) event.preventDefault();
  if (event.repeat) return;
  keys.add(code);
  pressed.add(code);
  if (state === 'menu' && (code === 'Enter' || code === 'Space')) startMatch();
  else if (state === 'over' && code === 'Enter') startMatch();
});
window.addEventListener('keyup', event => {
  keys.delete(codeFor(event));
});
window.addEventListener('blur', () => {
  keys.clear();
  pressed.clear();
  touch.querySelectorAll('.tbtn.held').forEach(button => button.classList.remove('held'));
});

touch.querySelectorAll('.tbtn').forEach(button => {
  const code = button.dataset.key;
  const press = event => {
    event.preventDefault();
    keys.add(code);
    pressed.add(code);
    button.classList.add('held');
  };
  const release = event => {
    event.preventDefault();
    keys.delete(code);
    button.classList.remove('held');
  };
  button.addEventListener('pointerdown', press);
  button.addEventListener('pointerup', release);
  button.addEventListener('pointercancel', release);
  button.addEventListener('pointerleave', release);
  button.addEventListener('contextmenu', event => event.preventDefault());
});

document.getElementById('startBtn').addEventListener('click', startMatch);
document.getElementById('againBtn').addEventListener('click', startMatch);
window.addEventListener('resize', resize);

setupWorld();
resetPositions();
updateHud();
resize();
requestAnimationFrame(frame);
