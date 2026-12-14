/* chapters, courses and medals.
   One module of the Trackmania document; the markup and styles stay in
   ../trackbound.html and the modules load in the order of their names. */

// ── imports
import { layoutOf } from './00-core.js';
import { saved } from './01-store.js';

/* ── the campaign ─────────────────────────────────────────────────────────── */
/* The campaign is chaptered, five courses to a chapter, and the menu list reads
   straight down this array: a chapter header sits wherever the chapter number
   changes, so the array order *is* the chapter order. A chapter is also a light
   — skyFor() gives a campaign run the sky of its chapter — so each five opens
   under its own sun instead of repeating a sky every fourth course. */
const CHAPTERS = [
  { name: 'Paddock', note: 'tarmac · rhythm · clean lines' },
  { name: 'Quarry', note: 'dirt · narrow lanes · loose grip' },
  { name: 'Air', note: 'kickers · drops · a full loop' },
  { name: 'Heights', note: 'wall rides · tunnels · climbs' },
  { name: 'Distance', note: 'long laps · thin ice' },
  { name: 'Elements', note: 'overcast · rain · fog · snow · storm' },
  { name: 'Squall', note: 'hail · pellets on the screen · a sharp tug' }
];

const CAMPAIGN = [
  // 1 · Paddock. The school: flat tarmac, nothing taller than a kerb, and every
  // corner taken before it arrives. Chicane is the chapter's one new idea — the
  // left-right flick — and Banked introduces the wide banked turn, which no
  // other campaign course uses.
  { id: 'paddock', name: 'Paddock', author: 14350, chapter: 0,
    blocks: ['start', 'sprint', 'curveR', 'straight', 'curveR', 'straight', 'checkpoint',
      'curveL', 'sprint', 'curveL', 'straight', 'curveR', 'checkpoint', 'curveL',
      'sprint', 'straight', 'finish'] },
  { id: 'chicane', name: 'Chicane', author: 13524, chapter: 0,
    blocks: ['start', 'sprint', 'curveR', 'curveL', 'sprint', 'straight', 'checkpoint',
      'curveL', 'curveR', 'boost', 'straight', 'sprint', 'curveR', 'straight', 'checkpoint',
      'curveL', 'sprint', 'finish'] },
  { id: 'slipstream', name: 'Slipstream', author: 12467, chapter: 0,
    blocks: ['start', 'sprint', 'sprint', 'boost', 'curveL', 'sprint', 'straight', 'checkpoint',
      'curveR', 'sprint', 'curveR', 'boost', 'straight', 'checkpoint', 'curveL', 'sprint',
      'straight', 'finish'] },
  { id: 'switchback', name: 'Switchback', author: 15618, chapter: 0,
    blocks: ['start', 'straight', 'curveL', 'straight', 'hairpinR', 'straight', 'checkpoint',
      'curveR', 'sprint', 'wallL', 'hairpinR', 'straight', 'curveL', 'checkpoint', 'straight',
      'curveR', 'sprint', 'finish'] },
  // Three banked turns and no wall to lean on: the surface does the work.
  { id: 'banked', name: 'Banked', author: 9982, chapter: 0,
    blocks: ['start', 'straight', 'bowlR', 'sprint', 'checkpoint', 'straight', 'bowlL', 'boost',
      'sprint', 'straight', 'checkpoint', 'bowlR', 'straight', 'sprint', 'finish'] },

  // 2 · Quarry. Grip is the subject: dirt that slides, lanes too narrow for two,
  // and roller crests that take the wheels off the road for a moment.
  { id: 'dustbowl', name: 'Dust Bowl', author: 10314, chapter: 1,
    blocks: ['start', 'straight', 'dirt', 'straight', 'curveR', 'narrow', 'checkpoint', 'straight',
      'curveL', 'dirt', 'narrow', 'checkpoint', 'curveL', 'dirt', 'straight', 'finish'] },
  // A bore through the hill: narrow the whole way, half of it roofed.
  { id: 'causeway', name: 'Causeway', author: 9906, chapter: 1,
    blocks: ['start', 'sprint', 'narrow', 'straight', 'narrow+curveR', 'checkpoint', 'tunnel+narrow',
      'sprint', 'narrow', 'curveL', 'straight', 'checkpoint', 'narrow+curveR', 'boost',
      'straight', 'finish'] },
  // Loose dirt, a whoops, then the same corner again with grip: the chapter in
  // one lap.
  { id: 'tailings', name: 'Tailings', author: 12995, chapter: 1,
    blocks: ['start', 'sprint', 'dirt', 'straight', 'curveR+dirt', 'checkpoint', 'whoops', 'sprint',
      'narrow', 'curveL', 'dirt', 'straight', 'checkpoint', 'sprint', 'narrow+dirt', 'curveR',
      'straight', 'finish'] },
  { id: 'foundry', name: 'Foundry', author: 18431, chapter: 1,
    blocks: ['start', 'tunnel', 'boost', 'narrow', 'curveR', 'straight', 'narrow',
      'checkpoint', 'ice', 'boost', 'hairpinL', 'straight', 'curveR', 'narrow', 'boost',
      'checkpoint', 'curveL', 'straight', 'curveR', 'sprint', 'boost', 'narrow', 'checkpoint',
      'tunnel', 'curveL', 'sprint', 'finish'] },
  { id: 'serpentine', name: 'Serpentine', author: 23545, chapter: 1,
    blocks: ['start', 'sprint', 'curveR', 'tunnel', 'curveL', 'hairpinR', 'straight',
      'checkpoint', 'sprint', 'boost', 'wallL', 'straight', 'curveL', 'curveR', 'whoops',
      'hairpinL', 'checkpoint', 'sprint', 'curveR', 'straight', 'curveL', 'narrow', 'curveR',
      'checkpoint', 'sprint', 'boost', 'straight', 'finish'] },

  // 3 · Air. The car spends more of this chapter off the road than on it:
  // kickers, a course that only ever descends, and a loop — twice, in Loophole.
  { id: 'kicker', name: 'Kicker', author: 19045, chapter: 2, open: true,
    blocks: ['start', 'sprint', 'kicker', 'curveR', 'sprint', 'down', 'checkpoint', 'straight',
      'curveL', 'sprint', 'kicker2', 'boost', 'straight', 'checkpoint', 'curveL', 'sprint',
      'straight', 'finish'] },
  // Kicker into a crest into a launch, then straight back down: the park's wave
  // pieces, timed.
  { id: 'skydrop', name: 'Skydrop', author: 13294, chapter: 2,
    blocks: ['start', 'sprint', 'kicker', 'straight', 'down', 'up', 'checkpoint', 'sprint', 'crest',
      'down', 'straight', 'boost', 'launch', 'checkpoint', 'down', 'sprint', 'finish'] },
  { id: 'downdraft', name: 'Downdraft', author: 12880, chapter: 2,
    blocks: ['start', 'sprint', 'down', 'curveR', 'boost', 'loop', 'checkpoint',
      'straight', 'down', 'wallR', 'curveL', 'checkpoint', 'kicker', 'straight', 'sprint',
      'finish'] },
  { id: 'grandloop', name: 'Grand Loop', author: 17388, chapter: 2, open: true,
    blocks: ['start', 'sprint', 'straight', 'curveR', 'up', 'straight', 'down', 'checkpoint',
      'curveL', 'sprint', 'boost', 'straight', 'wallL', 'straight', 'wallL', 'straight',
      'checkpoint', 'curveR', 'dirt', 'straight', 'curveL', 'sprint', 'curveR', 'straight',
      'finish'] },
  // Two loops with a bend between them, so the second has to be entered from a
  // turn rather than a straight.
  { id: 'loophole', name: 'Loophole', author: 15871, chapter: 2,
    blocks: ['start', 'sprint', 'boost', 'loop', 'straight', 'checkpoint', 'sprint', 'curveR',
      'loop', 'boost', 'checkpoint', 'straight', 'finish'] },

  // 4 · Heights. Walls and roofs: the chapter is about holding a line while the
  // road is doing something other than lying flat.
  { id: 'vertigo', name: 'Vertigo', author: 13708, chapter: 3,
    blocks: ['start', 'sprint', 'boost', 'straight', 'wallR', 'straight', 'checkpoint', 'curveR',
      'sprint', 'boost', 'straight', 'wallR', 'straight', 'curveL', 'checkpoint', 'wallL',
      'sprint', 'curveL', 'straight', 'finish'] },
  // Tunnels at both ends of a climb, with a wall ride at the top where the road
  // is narrowest in the air.
  { id: 'aqueduct', name: 'Aqueduct', author: 15362, chapter: 3,
    blocks: ['start', 'sprint', 'tunnel', 'up', 'straight', 'wallR', 'checkpoint', 'up', 'sprint',
      'tunnel', 'curveL', 'down', 'wallL', 'checkpoint', 'sprint', 'straight', 'finish'] },
  // A hairpin under a wall ride, then the same pair again going up and coming
  // down: the tightest course in the campaign.
  { id: 'tower', name: 'Tower', author: 14645, chapter: 3,
    blocks: ['start', 'sprint', 'curveR', 'wallL', 'straight', 'checkpoint', 'hairpinL', 'sprint',
      'wallR', 'up', 'checkpoint', 'curveL', 'down', 'wallR', 'sprint', 'finish'] },
  { id: 'overpass', name: 'Overpass', author: 17529, chapter: 3, open: true,
    blocks: ['start', 'sprint', 'up', 'straight', 'curveR', 'straight', 'down', 'checkpoint',
      'straight', 'curveL', 'up', 'sprint', 'curveR', 'down', 'checkpoint', 'straight',
      'curveL', 'sprint', 'finish'] },
  { id: 'highline', name: 'Highline', author: 23912, chapter: 3,
    blocks: ['start', 'sprint', 'up', 'curveL', 'up', 'whoops', 'down', 'boost', 'straight',
      'checkpoint', 'straight', 'curveR', 'boost', 'up', 'sprint', 'straight', 'curveL',
      'straight', 'checkpoint', 'curveR', 'boost', 'straight', 'tunnel', 'down', 'curveL',
      'sprint', 'finish'] },

  // 5 · Distance. The long laps, and the cold ones: two frozen courses at
  // opposite ends of the chapter, and a course built to be driven flat out for
  // half a minute.
  { id: 'coldstore', name: 'Cold Store', author: 18400, chapter: 4, ice: true,
    blocks: ['start', 'sprint', 'curveL', 'ice', 'straight', 'sprint', 'curveR', 'checkpoint',
      'sprint', 'boost', 'ice', 'curveL', 'straight', 'sprint', 'curveR', 'checkpoint',
      'ice', 'straight', 'finish'] },
  // The whole course is ice (`ice: true`), so every piece of it — start,
  // checkpoints and finish included — takes the frozen grip and paint.
  { id: 'whiteout', name: 'Whiteout', author: 15687, chapter: 4, ice: true,
    blocks: ['start', 'sprint', 'straight', 'curveR', 'sprint', 'checkpoint', 'straight', 'curveL',
      'boost', 'sprint', 'straight', 'curveR', 'checkpoint', 'straight', 'sprint', 'curveL',
      'straight', 'finish'] },
  { id: 'meridian', name: 'Meridian', author: 20792, chapter: 4,
    blocks: ['start', 'sprint', 'straight', 'curveR', 'sprint', 'boost', 'checkpoint', 'tunnel',
      'straight', 'curveL', 'sprint', 'hairpinR', 'checkpoint', 'straight', 'sprint', 'up',
      'curveR', 'down', 'checkpoint', 'straight', 'curveL', 'sprint', 'whoops', 'straight',
      'finish'] },
  { id: 'horizon', name: 'Horizon', author: 21750, chapter: 4,
    blocks: ['start', 'sprint', 'straight', 'curveR', 'ice', 'curveL', 'checkpoint', 'boost',
      'straight', 'curveR', 'up', 'tunnel', 'straight', 'curveL', 'checkpoint', 'straight',
      'straight', 'curveL', 'sprint', 'wallR', 'straight', 'checkpoint', 'curveR', 'hairpinL',
      'straight', 'curveR', 'boost', 'sprint', 'checkpoint', 'straight', 'curveL', 'finish'] },
  { id: 'longway', name: 'The Long Way', author: 28384, chapter: 4,
    blocks: ['start', 'sprint', 'straight', 'curveR', 'sprint', 'curveL', 'checkpoint',
      'tunnel', 'straight', 'curveR', 'hairpinL', 'sprint', 'checkpoint', 'boost', 'straight',
      'curveL', 'up', 'straight', 'down', 'curveR', 'checkpoint', 'wallL', 'straight', 'wallR',
      'curveL', 'checkpoint', 'ice', 'straight', 'boost', 'loop', 'straight', 'curveR',
      'sprint', 'finish'] },

  // 6 · Elements. Each course is built around one weather technique: mist to
  // set up a blind corner, puddles that turn the wheels loose, fog that shows
  // only the reflectors, a packed snow line that is faster than the dry line,
  // and storm light plus a crosswind on the open bowls.
  {"id":"silverlining","name":"Silver Lining","weather":"overcast","author":15246,"blocks":["start","sprint","straight","straight","curveR","checkpoint","sprint","hairpinL","straight","curveL","checkpoint","boost","straight","bowlR","straight","checkpoint","sprint","straight","finish"],"chapter":5},
  {"id":"cloudburst","name":"Cloudburst","weather":"rain","author":16975,"blocks":["start","sprint","bowlR","straight","checkpoint","straight","bowlL","sprint","boost","straight","checkpoint","curveL","straight","curveR","straight","checkpoint","sprint","bowlR","straight","finish"],"chapter":5},
  {"id":"lowvisibility","name":"Low Visibility","weather":"fog","author":18365,"blocks":["start","sprint","straight","curveR","checkpoint","sprint","up","straight","down","hairpinL","straight","checkpoint","tunnel+narrow","straight","curveL","straight","checkpoint","hairpinR","sprint","straight","finish"],"chapter":5},
  {"id":"snowdrift","name":"Snowdrift","weather":"snow","author":18478,"blocks":["start","sprint","curveL","straight","checkpoint","straight","curveR","sprint","straight","curveL","straight","checkpoint","down","straight","curveR","straight","up","checkpoint","straight","sprint","finish"],"chapter":5},
  {"id":"thunderhead","name":"Thunderhead","weather":"storm","author":15843,"blocks":["start","sprint","straight","bowlL","straight","checkpoint","straight","bowlR","sprint","checkpoint","tunnel","straight","checkpoint","curveL","straight","curveR","boost","straight","finish"],"chapter":5},

  // 7 · Squall. Hail is the chapter: the view fills with ice and a stone on the
  // windscreen jerks the wheel for a moment, so the five courses are five
  // different answers to it, not one road five times.
  //   Graupel   — flat out. Boosts and a kicker, nothing to brake for: the only
  //               corner on it is the one a strike makes for you.
  //   Shelter   — under cover. Every corner has a roof over it and a narrow lane
  //               under the roof, so a strike there costs nothing and a wall does.
  //   Hailstone — the air. Crests, a whoops and a kicker between hairpins, so the
  //               car is light more than once and a strike lands while it is.
  //   Churn     — the loop. Two bowls feed a loop, and the second bowl is taken
  //               at boost speed, so the strike that hurts most is the one that
  //               fires while the car is upside down.
  //   Squall Line — the long one. Frozen road, two wall rides, a tunnel and the
  //               only roofed climb in the campaign.
  {"id":"graupel","name":"Graupel","weather":"hail","author":11731,"blocks":["start","sprint","straight","boost","sprint","checkpoint","straight","kicker","sprint","straight","checkpoint","boost","straight","sprint","curveR","checkpoint","straight","sprint","finish"],"chapter":6},
  {"id":"shelter","name":"Shelter","weather":"hail","author":12999,"blocks":["start","sprint","tunnel","straight","narrow","checkpoint","up","tunnel","straight","curveL+narrow+tunnel","checkpoint","down","tunnel","sprint","curveR+narrow+tunnel","finish"],"chapter":6},
  {"id":"hailstone","name":"Hailstone","weather":"hail","author":14066,"blocks":["start","sprint","hairpinR","whoops","straight","checkpoint","crest","hairpinL","sprint","checkpoint","kicker","hairpinR","sprint","straight","finish"],"chapter":6},
  {"id":"churn","name":"Churn","weather":"hail","author":14748,"blocks":["start","sprint","bowlR","straight","checkpoint","straight","loop","bowlL","sprint","checkpoint","boost","bowlR","straight","sprint","finish"],"chapter":6},
  {"id":"squallline","name":"Squall Line","weather":"hail","author":19764,"blocks":["start","sprint","straight","curveR","ice","checkpoint","wallL","straight","tunnel","checkpoint","ice","curveL","sprint","boost","straight","checkpoint","up","wallR","straight","down","loop","checkpoint","sprint","straight","finish"],"chapter":6}
];

const MEDALS = [
  { id: 'author', name: 'Author', factor: 1.0 },
  { id: 'gold', name: 'Gold', factor: 1.02 },
  { id: 'silver', name: 'Silver', factor: 1.12 },
  { id: 'bronze', name: 'Bronze', factor: 1.24 }
];
function medalTimes(author) {
  return MEDALS.map(medal => ({ id: medal.id, name: medal.name, ms: Math.round(author * medal.factor) }));
}
function medalFor(author, ms) {
  // The fastest threshold the run beats is the medal it earns.
  for (const medal of medalTimes(author)) if (ms <= medal.ms) return medal.id;
  return null;
}

/* A medal is worth points, so the career adds up instead of counting golds and
   throwing the rest away: author 4, gold 3, silver 2, bronze 1 across the
   campaign. Every track is ranked on the clock, the wall-free ones included, so
   a career total is four points a course, however many courses the campaign has. The park's stunts pay in
   freeplay, where a run has no finish line to be timed against; the one career
   point the park can add is five for sweeping all sixteen rings, and only the
   first sweep counts. */
/* A campaign best is only a time on the road it was set on. `layout` is stamped
   into every saved record (and every row the server keeps), so one comparison
   decides whether a record still counts. A course that is edited — a piece
   added, removed or swapped — invalidates the old time until the player races
   again, and a record with no layout at all (older than the field) is treated
   the same way. */
const bestOnLayout = (record, layout) => !!record && Number.isFinite(record.ms) &&
  record.ms > 0 && record.layout === layout;
const campaignBest = entry => entry ? (bestOnLayout(saved.best[entry.id], layoutOf(entry.blocks))
  ? saved.best[entry.id] : null) : null;

const MEDAL_POINTS = { author: 4, gold: 3, silver: 2, bronze: 1 };
const medalPoints = id => MEDAL_POINTS[id] || 0;
const PARK_POINTS = 5;
function careerPoints() {
  const medals = CAMPAIGN.reduce((total, entry) => total + medalPoints(saved.medals[entry.id]), 0);
  return medals + (saved.parkSwept ? PARK_POINTS : 0);
}

// ── exports
export { CAMPAIGN, CHAPTERS, MEDALS, PARK_POINTS, bestOnLayout, campaignBest, careerPoints, medalFor, medalPoints, medalTimes };
