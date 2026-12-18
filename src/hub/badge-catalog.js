// One shared catalog, used by the hub and injected game-frame renderer.
// Glyphs are plain text via CSS, so name textContent stays the actual handle.
// `hidden` (name, glyph, description) masks a badge in the picker while it is locked.
// `manual: true` marks a badge no play can earn: an admin grants it by writing
// the row in player_badge_collections (see the supporter migration).
export const BADGES = Object.freeze([
  {id:'explorer',name:'Off the Beaten Path',glyph:'\u2726',color:'#278b82',rarity:'Uncommon',description:'Post scores on five different leaderboards.'},
  {id:'polymath',name:'Jack of All Games',glyph:'\u273a',color:'#8b5cf6',rarity:'Epic',description:'Post scores on twenty different leaderboards.'},
  {id:'record-breaker',name:'Crown Thief',glyph:'\u265b',color:'#bd8618',rarity:'Rare',description:'Hold an outright first place on a contested leaderboard.'},
  {id:'public-menace',name:'Public Menace',glyph:'\u2620',color:'#c0394d',rarity:'Legendary',description:'Hold outright first place on three contested leaderboards at once.'},
  {id:'champion',name:'Champion',glyph:'\u2605',color:'#d39b21',rarity:'Legendary',description:'Win a completed weekly challenge against another player.'},
  {id:'architect',name:'Architect',glyph:'\u2b21',color:'#ad6c37',rarity:'Uncommon',description:'Publish a Trackbound community track.'},
  {id:'mission-control',name:'Mission Control',glyph:'\u2708',color:'#4384bf',rarity:'Uncommon',description:'Publish an F-14 community mission while signed in.'},
  {id:'crowd-pleaser',name:'Crowd Pleaser',glyph:'\u2756',color:'#ad4d9d',rarity:'Epic',description:'Have five other registered players record a run on one of your tracks.'},
  {id:'pioneer',name:'Pioneer',glyph:'\u2600',color:'#d28c38',rarity:'Limited',description:'Joined Bored before November 1, 2026.'},
  {id:'graduate',name:'Graduate',glyph:'\u269c',color:'#c9a227',rarity:'Legendary',description:"Beat Prof Penguin's final showdown in Poké Idle."},
  // `hidden` is what the picker shows until the badge is collected.
  {id:'secret-keeper',name:'Behind the Curtain',glyph:'\u263e',color:'#6b4fa0',rarity:'Legendary',description:'Find both secret endings.',
    hidden:{name:'???',glyph:'?',description:'Two stories. Two hidden endings. Not every victory is an escape.'}},
  {id:'traveling-badge',name:'The Traveling Badge',glyph:'\u2727',color:'#b88732',rarity:'Unique',transferable:true,description:'One badge. One holder. A story written as it travels from player to player.'},
  {id:'night-owl',name:'Night Owl',glyph:'\u263d',color:'#6273b8',rarity:'Uncommon',description:'Play a game between midnight and 6 AM Eastern time.'},
  {id:'weekender',name:'Weekender',glyph:'\u263c',color:'#3978bb',rarity:'Uncommon',description:'Play a game on a Saturday or Sunday, Eastern time.'},
  {id:'christmas-saver',name:'Christmas Saver',glyph:'\u2726',color:'#b3261e',rarity:'Limited',description:"Recover all twelve of Bo's lost presents."},
  {id:'supporter',name:'Supporter',glyph:'\u2737',color:'#c8992c',rarity:'Limited',manual:true,description:'Donated money to Bored.'}
]);
export const BADGE_LOOKUP = Object.freeze(Object.fromEntries(BADGES.map(b=>[b.id,b])));
export function collectibleNodes(doc, ids, catalog=BADGE_LOOKUP) {
  const group=doc.createElement('span');
  group.className='bored-collectible-set';
  for(const id of (Array.isArray(ids)?ids:[]).slice(0,2)){
    if(!Object.hasOwn(catalog,id))continue;
    const b=catalog[id], node=doc.createElement('span');
    node.className='bored-collectible';
    node.dataset.badgeId=b.id;
    node.dataset.glyph=b.glyph;
    node.style.setProperty('--badge-color',b.color);
    node.title=b.name+' - '+b.rarity;
    node.setAttribute('role',id==='traveling-badge'?'button':'img');
    if(id==='traveling-badge'){node.tabIndex=0;node.title='The Traveling Badge — view journey';}
    node.setAttribute('aria-label',b.name);
    group.append(node);
  }
  return group;
}
