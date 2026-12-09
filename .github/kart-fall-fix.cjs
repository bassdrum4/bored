// Temporary: rebuild the patched game file from main so the fix can be committed
// through the GitHub app without resending the whole 97 KB document.
const fs = require('fs');
const file = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
const rep = (from, to) => {
  if (s.split(from).length !== 2) throw new Error('anchor not unique or missing: ' + from.slice(0, 60));
  s = s.replace(from, to);
};

rep(
  "function kartSideBlocked(x,z,y,air){return wallAt(x,z,y,1.35,2.1)||(air?slabOverlap(x,z,y):ceilingAt(x,z,y,2.1))}",
  "function kartSideBlocked(x,z,y,air){return wallAt(x,z,y,1.35,2.1)||(air?slabOverlap(x,z,y):ceilingAt(x,z,y,2.1))}\n" +
  "function insideSolid(x,z,y){return wallAt(x,z,y,0,0)||slabOverlap(x,z,y)}\n" +
  "// Slide a kart just clear of a wall it is passing, at the same height and with the\n" +
  "// fall intact. The ray keeps the move on this side of the stonework.\n" +
  "function nudgeClear(k){\n" +
  " for(let r=.6;r<=2.4;r+=.3)for(let i=0;i<16;i++){\n" +
  "  const a=i*PI/8,x=k.x+Math.cos(a)*r,z=k.z+Math.sin(a)*r;\n" +
  "  if(!inArena(x,z,2.4)||stuckAt(x,z,k.y)||blockedRay(k.x,k.y+.9,k.z,x,k.y+.9,z))continue;\n" +
  "  k.x=x;k.z=z;k.vx*=.4;k.vz*=.4;return true}\n" +
  " return false}"
);

rep(
  "function fell(k,hz){const sx=k.safeX??0,sz=k.safeZ??0;\n" +
  " burst(k.x,k.y+.6,k.z,hz.type==='lava'?0xff7a2a:0x9fd4ff,26,13);beep(150,.3,'sawtooth',.08);\n" +
  " Object.assign(k,{x:sx,z:sz,vx:0,vz:0,v:0,y:ground(sx,sz,k.safeY??0),vy:0,air:false,sh:1.6,w:null,ammo:0,gun:0,fireHeld:0,bursting:false,burstCharge:0});\n" +
  " k.g.position.set(sx,k.y,sz);if(stuckAt(k.x,k.z,k.y))unstick(k);if(k.i===me){say(hz.type==='lava'?'You fell in the lava.':'You fell through the gap.');shake=Math.max(shake,.4)}}",
  "function fell(k,hz){const lava=!!hz&&hz.type==='lava',sx=k.safeX,sz=k.safeZ,sy=k.safeY;\n" +
  " burst(k.x,k.y+.6,k.z,lava?0xff7a2a:0x9fd4ff,26,13);beep(150,.3,'sawtooth',.08);\n" +
  " // The remembered patch must still be solid ground. If it is not (or was never\n" +
  " // stamped), take a spawn point: a respawn must never drop the kart back in a\n" +
  " // gap, under a slab or inside stonework.\n" +
  " const safe=Number.isFinite(sx+sz+sy)&&inArena(sx,sz,2.4)&&!inHazard(sx,sz)&&Math.abs(ground(sx,sz,sy)-sy)<.06&&!stuckAt(sx,sz,sy);\n" +
  " if(!safe){spawn(k);if(k.i===me){say(lava?'You fell in the lava.':'You fell through the gap.');shake=Math.max(shake,.4)}return}\n" +
  " Object.assign(k,{x:sx,z:sz,vx:0,vz:0,v:0,y:sy,vy:0,air:false,sh:1.6,w:null,ammo:0,gun:0,fireHeld:0,bursting:false,burstCharge:0});\n" +
  " k.g.position.set(sx,sy,sz);if(stuckAt(k.x,k.z,k.y)&&!unstick(k))spawn(k);if(k.i===me){say(lava?'You fell in the lava.':'You fell through the gap.');shake=Math.max(shake,.4)}}\n" +
  "// Leaving the decks must always end in a respawn. Dropping below every floor is a\n" +
  "// lost kart; so is one that stops descending while airborne, because a wall top or\n" +
  "// two colliders can catch it where no deck will. Both return to solid ground.\n" +
  "const VOID_Y=CITADEL.dungeon-8;\n" +
  "function fallOut(k,dt){\n" +
  " if(k.y<VOID_Y)return true;\n" +
  " if(!k.air){k.fallT=0;k.fallY=k.y;return false}\n" +
  " if(!(k.fallY>=k.y-.5)){k.fallY=k.y;k.fallT=0;return false}\n" +
  " return (k.fallT=(k.fallT||0)+dt)>1.1}"
);

rep(
  " if(stuckAt(k.x,k.z,k.y)){\n" +
  "  if(!stuckAt(prevX,prevZ,oldY)){k.x=prevX;k.z=prevZ;k.y=oldY;k.air=oldAir;k.vy=oldVy>0?0:oldVy;k.vx*=-.2;k.vz*=-.2}else unstick(k)\n" +
  " }",
  " if(stuckAt(k.x,k.z,k.y)){\n" +
  "  // The clearance pad also reads a kart passing a wall as stuck. While falling,\n" +
  "  // move it sideways only: reverting the height too held it on the wall top, and\n" +
  "  // reversing the velocity every step left it unable to move at all.\n" +
  "  if(!insideSolid(k.x,k.z,k.y)&&nudgeClear(k)){/* kept the fall */}\n" +
  "  else if(!stuckAt(prevX,prevZ,oldY)){k.x=prevX;k.z=prevZ;k.y=oldY;k.air=oldAir;k.vy=oldVy>0?0:oldVy;k.vx*=-.2;k.vz*=-.2}else unstick(k)\n" +
  " }"
);

rep(
  "  if(hz&&!k.air&&k.y<.9){fell(k,hz);continue}",
  "  if(hz&&!k.air&&k.y<.9){fell(k,hz);continue}\n  if(fallOut(k,dt)){fell(k,null);continue}"
);

fs.writeFileSync(file, s);
console.log('patched', file, s.length);
