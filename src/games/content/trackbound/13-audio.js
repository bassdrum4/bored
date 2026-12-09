/* engine, tyres and gates.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { $, vlen } from './00-core.js';
import { persist, saved } from './01-store.js';
import { car, keys } from './14-race.js';

/* ── audio: engine, tyres, gates, all synthesized ─────────────────────────── */
const sound = { ctx: null, engine: null, engineGain: null, engineFilter: null, screech: null, screechGain: null, muted: false };
function initAudio() {
  if (sound.ctx) { if (sound.ctx.state === 'suspended') sound.ctx.resume(); return; }
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return;
  try { sound.ctx = new Ctor(); } catch (error) { sound.ctx = null; return; }
  const ctx = sound.ctx;
  const master = ctx.createGain();
  master.gain.value = 0.5;
  master.connect(ctx.destination);

  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 620;
  filter.Q.value = 6;
  const gain = ctx.createGain();
  gain.gain.value = 0;
  filter.connect(gain);
  gain.connect(master);
  const low = ctx.createOscillator();
  low.type = 'sawtooth'; low.frequency.value = 44;
  const high = ctx.createOscillator();
  high.type = 'square'; high.frequency.value = 91;
  const highGain = ctx.createGain(); highGain.gain.value = 0.28;
  low.connect(filter);
  high.connect(highGain); highGain.connect(filter);
  low.start(); high.start();
  sound.engine = { low, high, filter, gain };

  // Tyre scrub: looped noise through a band pass.
  const frames = Math.floor(ctx.sampleRate * 0.4);
  const noise = ctx.createBuffer(1, frames, ctx.sampleRate);
  const data = noise.getChannelData(0);
  for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * 0.6;
  const source = ctx.createBufferSource();
  source.buffer = noise; source.loop = true;
  const band = ctx.createBiquadFilter();
  band.type = 'bandpass'; band.frequency.value = 2100; band.Q.value = 1.2;
  const scrub = ctx.createGain(); scrub.gain.value = 0;
  source.connect(band); band.connect(scrub); scrub.connect(master);
  source.start();
  sound.screech = scrub;
  sound.master = master;
}
function audioTick(car, running) {
  if (!sound.ctx || !sound.engine) return;
  const ctx = sound.ctx;
  const now = ctx.currentTime;
  const speed = vlen(car.v);
  const throttle = running ? (keys.gas ? 1 : 0) : 0;
  const freq = 42 + speed * 1.9 + throttle * 8;
  sound.engine.low.frequency.setTargetAtTime(freq, now, 0.05);
  sound.engine.high.frequency.setTargetAtTime(freq * 2.03 + 3, now, 0.05);
  sound.engine.filter.frequency.setTargetAtTime(420 + speed * 24 + throttle * 240, now, 0.08);
  sound.engine.gain.gain.setTargetAtTime(running ? 0.05 + Math.min(0.1, speed * 0.0016) : 0.02, now, 0.12);
  sound.screech.gain.setTargetAtTime(running ? Math.min(0.11, Math.abs(car.slip) * 0.5) : 0, now, 0.08);
}
function blip(frequency, length, volume, type) {
  if (!sound.ctx || sound.muted) return;
  const ctx = sound.ctx;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type || 'triangle';
  osc.frequency.value = frequency;
  const t = ctx.currentTime;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(volume || 0.14, t + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + (length || 0.12));
  osc.connect(gain); gain.connect(ctx.destination);
  osc.start(t); osc.stop(t + (length || 0.12) + 0.02);
}
function chime(notes) {
  notes.forEach((note, i) => setTimeout(() => blip(note, 0.18, 0.12, 'sine'), i * 90));
}
function toggleMute() {
  saved.mute = !saved.mute;
  sound.muted = saved.mute;
  persist('mute');
  if (sound.master) sound.master.gain.value = saved.mute ? 0 : 0.5;
  const label = $('pauseMute');
  if (label) label.textContent = 'Sound: ' + (saved.mute ? 'off' : 'on');
}

// ── exports
export { audioTick, blip, chime, initAudio, toggleMute };
