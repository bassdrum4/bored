/* the seeded daily ribbon.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { DAILY_PACE, buildTrack, trackFolds } from './08-build.js';
import { CAMPAIGN } from './09-campaign.js';

/* ── daily track: seeded, and regenerated if it would fold into itself ────── */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function dailyTrack(seed) {
  const run = ['straight', 'sprint'];
  const corner = ['curveL', 'curveR'];
  const extra = ['boost', 'dirt', 'narrow'];
  for (let attempt = 0; attempt < 12; attempt++) {
    const random = mulberry32((seed >>> 0) + attempt * 977);
    const blocks = ['start'];
    const legs = 6 + Math.floor(random() * 3);
    let lastCorner = '';
    for (let leg = 0; leg < legs; leg++) {
      const length = 1 + Math.floor(random() * 2);
      for (let i = 0; i < length; i++) blocks.push(run[Math.floor(random() * run.length)]);
      // The daily stays on the ground: no climb or drop blocks, so the ribbon is
      // one continuous piece instead of sections floating at different heights.
      // Corners alternate too, because repeated same-way turns spiral the track
      // back over itself and the builder has to throw the whole layout away.
      let turn = corner[Math.floor(random() * corner.length)];
      if (turn === lastCorner) turn = turn === 'curveL' ? 'curveR' : 'curveL';
      lastCorner = turn;
      blocks.push(turn);
      if (leg % 2 === 1) blocks.push('checkpoint');
      if (leg % 2 === 0 && random() < 0.5) blocks.push(extra[Math.floor(random() * extra.length)]);
    }
    blocks.push('straight', 'finish');
    const track = buildTrack(blocks, { id: 'daily', name: 'Daily', author: 30000 });
    track.author = Math.round((track.length / DAILY_PACE) * 1000);
    if (!trackFolds(track)) return track;
  }
  return buildTrack(CAMPAIGN[0].blocks, CAMPAIGN[0]);
}

// ── exports
export { dailyTrack, mulberry32 };
