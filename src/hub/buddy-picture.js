// The player's picture: their buddy, drawn the same way at every size. The trainer card in the Poké Center
// (large), the account button in the header (small) and the leaderboard rows (small) all use this.
//
// Pixel sprites are only ever drawn at a whole multiple of their size (1x, 2x, 3x) with image-rendering:
// pixelated, never stretched. Each sprite's transparent padding is trimmed first: its bounding box is read
// once from the image's alpha and cached by URL, so a 96px SP skin with a small Pokémon in the middle fills
// its frame like a cropped Pokédoku sprite does. A frame smaller than the sprite (the header, the leaderboard)
// takes an exact divisor instead, ½ or ⅓, so each screen pixel is still a whole number of sprite pixels.
//
// Behind it: a soft disc in the buddy's first type (muted, the Center's --t-* colours), a thin ring in its
// second type when it has one, a ground shadow, and a small sparkle for a shiny. The golden top hat sits on
// top when it is equipped (src/hub/locker.js).
import { mon, spArtPath } from './gacha.js';

const SPRITES = './games/content/pokedoku/sprites/';
// The plain sprite, and the art Bored should try first (an SP skin's file when one is equipped).
export function buddyArt(buddy) {
  const plain = SPRITES + (buddy.shiny ? 'shiny/' : '') + buddy.species + '.png';
  // An SP look (a Poké Gacha skin or a Poké Idle special, src/hub/sp-looks.js) brings its own art.
  const sp = buddy.skin ? spArtPath(buddy.skin, buddy.species) : null;
  return { plain, src: sp ? './' + sp : plain };
}

// URL -> Promise of the opaque box { x, y, w, h } inside an image of { nw, nh }.
const trims = new Map();
function trimOf(img) {
  const key = img.currentSrc || img.src;
  if (trims.has(key)) return trims.get(key);
  const whole = { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight, nw: img.naturalWidth, nh: img.naturalHeight };
  let box = whole;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = whole.nw; canvas.height = whole.nh;
    const g = canvas.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const data = g.getImageData(0, 0, whole.nw, whole.nh).data;
    let x0 = whole.nw, y0 = whole.nh, x1 = -1, y1 = -1;
    for (let y = 0; y < whole.nh; y++) for (let x = 0; x < whole.nw; x++) {
      if (data[(y * whole.nw + x) * 4 + 3] < 16) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 >= x0 && y1 >= y0) box = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, nw: whole.nw, nh: whole.nh };
  } catch {}
  trims.set(key, box);
  return box;
}

/**
 * The scale a w×h sprite is drawn at inside `room` pixels: the largest whole number (1x, 2x, 3x…) that fits, or,
 * for a frame smaller than the sprite itself (the header, the leaderboard), the largest exact divisor (½, ⅓, ¼)
 * that fits. Either way every screen pixel covers whole sprite pixels, so nothing is smoothed.
 */
export function pixelScale(w, h, room) {
  const fit = Math.min(room / Math.max(1, w), room / Math.max(1, h));
  if (fit >= 1) return Math.floor(fit);
  return 1 / Math.min(4, Math.ceil(1 / fit));
}

const TYPE_VAR = type => 'var(--t-' + String(type || 'normal').toLowerCase() + ')';

/**
 * A picture for `buddy` ({ species, shiny, skin } or null), `px` pixels across.
 * Options: hat (the golden top hat), label (alt text), name (an initial for a player with no buddy, or null to
 * leave the circle empty).
 */
export function buddyPicture(buddy, { px = 32, hat = false, label = '', name = null } = {}) {
  const box = document.createElement('span');
  box.className = 'bp' + (px >= 96 ? ' bp-lg' : px >= 48 ? ' bp-md' : ' bp-sm');
  box.style.setProperty('--bp', px + 'px');
  const species = buddy && mon(buddy.species);
  const empty = () => {
    box.classList.add('bp-none');
    box.replaceChildren();
    if (name !== null) box.textContent = (Array.from(String(name || '?').trim())[0] || '?').toUpperCase();
  };
  if (!species) { empty(); return box; }
  box.style.setProperty('--bp-c1', TYPE_VAR(species.types[0]));
  box.style.setProperty('--bp-c2', TYPE_VAR(species.types[1] || species.types[0]));
  if (species.types[1]) box.classList.add('bp-dual');
  if (buddy.shiny) box.classList.add('bp-shiny');
  if (label) { box.setAttribute('role', 'img'); box.setAttribute('aria-label', label); box.title = label; }
  else box.setAttribute('aria-hidden', 'true');
  const disc = document.createElement('span');
  disc.className = 'bp-disc';
  const shadow = document.createElement('span');
  shadow.className = 'bp-shadow';
  const img = document.createElement('img');
  img.className = 'bp-img';
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  const { plain, src } = buddyArt(buddy);
  img.onerror = () => { if (img.src.endsWith(plain.slice(1))) empty(); else img.src = plain; };
  img.onload = () => place(box, img, shadow, hatNode);
  box.append(disc, shadow, img);
  let hatNode = null;
  if (hat) { hatNode = document.createElement('span'); hatNode.className = 'bp-hat'; box.append(hatNode); }
  if (buddy.shiny) { const spark = document.createElement('span'); spark.className = 'bp-spark'; box.append(spark); }
  img.src = src;
  return box;
}

// Size and place the sprite once its pixels are known: whole-number scale, trimmed box centred on the disc and
// standing on the shadow, which sits just under its feet.
function place(box, img, shadow, hat) {
  const t = trimOf(img);
  if (!t.w || !t.h) return;
  const px = parseFloat(box.style.getPropertyValue('--bp')) || 32;
  // The sprite gets most of the frame; the rest is the disc's rim and the shadow below.
  const room = px * (px >= 96 ? 0.74 : 0.86);
  const scale = pixelScale(t.w, t.h, room);
  const w = Math.round(t.w * scale), h = Math.round(t.h * scale);
  // Vertical: centred, a touch high so the shadow shows. A sprite taller than the frame shows its top.
  const top = h > px ? Math.round(px * 0.08) : Math.round((px - h) / 2 - px * 0.03);
  const left = Math.round((px - w) / 2);
  Object.assign(img.style, {
    width: Math.round(t.nw * scale) + 'px', height: Math.round(t.nh * scale) + 'px',
    left: left - Math.round(t.x * scale) + 'px', top: top - Math.round(t.y * scale) + 'px'
  });
  box.classList.add('bp-ready');
  const feet = Math.min(px - 2, top + h);
  shadow.style.top = feet - Math.max(2, Math.round(px * 0.05)) + 'px';
  shadow.style.width = Math.round(Math.min(px * 0.7, w * 0.8)) + 'px';
  if (hat) {
    // The hat sits on the sprite's top edge, a little right of centre like Poké Idle's.
    hat.style.top = Math.max(0, top - Math.round(px * 0.08)) + 'px';
  }
}
