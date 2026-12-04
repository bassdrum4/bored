// Canonical simulation; the embedded browser copy is checked by tests.
export function createPapioEngine(state,{die,rebuildLand=()=>{},steering=()=>0}){
const W=128,H=128,PAPER=W*H,STEP=72,ME=1;
const DX=[0,1,0,-1],DY=[-1,0,1,0],MOODS=['bored','asleep','pleased','shrug','surprised'];
const index=(x,y)=>y*W+x;
// Paper.io 2's arena is a circle. It rides on the square ownership grid, so the
// round edge is a distance test rather than a new coordinate system: a cell is
// playable when its centre sits inside the disc, and the corners are out of play.
const arena={x:W/2,y:H/2,r:Math.min(W,H)/2-1};
const inBounds=(x,y)=>{const dx=x+.5-arena.x,dy=y+.5-arena.y;return dx*dx+dy*dy<=arena.r*arena.r};
const PLAYABLE=new Uint8Array(PAPER);let AREA=0;
for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(inBounds(x,y)){PLAYABLE[index(x,y)]=1;AREA++}
function racer(id,x,y,dir,bot){
  const {owner,trail,racers,stage,chosen}=state();
  return {id,mood:id===ME?chosen:MOODS[(MOODS.indexOf(chosen)+id-1)%MOODS.length],x,y,fx:x+.5,fy:y+.5,px:x+.5,py:y+.5,dir,angle:Math.atan2(DY[dir],DX[dir]),prevAngle:Math.atan2(DY[dir],DX[dir]),bot,active:true,line:[],inkPoints:[],anchor:null,nextTurn:4+Math.floor(Math.random()*6)};
}
function home(r){
  const {owner,trail,racers,stage,chosen}=state();
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
    const x=r.x+dx,y=r.y+dy;if(inBounds(x,y)&&dx*dx+dy*dy<=5)owner[index(x,y)]=r.id;
  }
  rebuildLand();
}
function clearLine(r){
  const {owner,trail,racers,stage,chosen}=state();for(const c of r.line)if(trail.get(c)===r.id)trail.delete(c);r.line=[];r.inkPoints=[];r.anchor=null}
function claim(r){
  const {owner,trail,racers,stage,chosen}=state();
  const blocked=new Uint8Array(PAPER),outside=new Uint8Array(PAPER),queue=[];
  // Outside the disc counts as outside the enclosure, so a loop that closes
  // against the round wall never swallows the empty corners of the grid.
  for(let i=0;i<PAPER;i++){
    if(!PLAYABLE[i]){outside[i]=1;queue.push(i);continue}
    if(owner[i]===r.id)blocked[i]=1;
  }
  for(const c of r.line)blocked[c]=1;
  const add=c=>{if(!blocked[c]&&!outside[c]){outside[c]=1;queue.push(c)}};
  for(let p=0;p<queue.length;p++){const c=queue[p],x=c%W,y=Math.floor(c/W);
    if(x>0)add(c-1);if(x<W-1)add(c+1);if(y>0)add(c-W);if(y<H-1)add(c+W)}
  for(let i=0;i<PAPER;i++)if(PLAYABLE[i]&&!outside[i])owner[i]=r.id;
  clearLine(r);rebuildLand();
}
function visit(r,x,y,bx=r.fx,by=r.fy){
  const {owner,trail,racers,stage,chosen}=state();
  // Invalid grid cells are outside the arena. Player steering slides along the wall.
  if(!inBounds(x,y))return false
  if(x===r.x&&y===r.y)return true;
  const c=index(x,y),inked=trail.get(c);
  // Player self-collision is geometric, not based on revisiting a coarse cell.
  if(inked===r.id&&r.bot){die(r,'You crossed your trail');return false}
  if(inked!==undefined&&inked!==r.id){
    const other=racers.find(q=>q.id===inked);
    if(other){die(other,'Your trail was cut',r);if(!state().running)return false}
  }
  const previous=index(r.x,r.y);
  r.x=x;r.y=y;
  if(owner[c]===r.id){if(r.line.length)claim(r)}
  else{if(!r.line.length){r.anchor=previous;r.inkPoints=[[bx,by]]}if(inked!==r.id){trail.set(c,r.id);r.line.push(c)}}
  return true;
}
// Collision uses the same continuous centerline as the visible trail. Ignore
// the attached tail immediately behind the head, but not older intersections.
function intersects(ax,ay,bx,by,cx,cy,dx,dy){
  const eps=1e-8,orient=(x,y,u,v,p,q)=>(u-x)*(q-y)-(v-y)*(p-x);
  if(Math.max(ax,bx)+eps<Math.min(cx,dx)||Math.max(cx,dx)+eps<Math.min(ax,bx)||
     Math.max(ay,by)+eps<Math.min(cy,dy)||Math.max(cy,dy)+eps<Math.min(ay,by))return false;
  const a=orient(ax,ay,bx,by,cx,cy),b=orient(ax,ay,bx,by,dx,dy);
  const c=orient(cx,cy,dx,dy,ax,ay),d=orient(cx,cy,dx,dy,bx,by);
  return ((a<=eps&&b>=-eps)||(b<=eps&&a>=-eps))&&((c<=eps&&d>=-eps)||(d<=eps&&c>=-eps));
}
function crossesTrail(r,ax,ay,bx,by){
  if(r.bot||r.inkPoints.length<3||Math.hypot(bx-ax,by-ay)<1e-8)return false;
  const p=r.inkPoints;let distance=0;
  for(let i=p.length-1;i>0;i--){
    let [cx,cy]=p[i-1],[dx,dy]=p[i];
    const len=Math.hypot(dx-cx,dy-cy);
    if(distance+len<=2.25){distance+=len;continue}
    // Trim the portion still attached to the head, rather than ignoring
    // entire cells or entire simulation frames.
    if(distance<2.25&&len>0){const k=(2.25-distance)/len;dx+=(cx-dx)*k;dy+=(cy-dy)*k}
    if(intersects(ax,ay,bx,by,cx,cy,dx,dy))return true;
    distance+=len;
  }
  return false;
}
// Grid traversal still records all cells for gap-free territory filling,
// while collision tests use the actual movement within each exposed cell.
function travel(r,tx,ty){
  const {owner,trail,racers,stage,chosen}=state();
  const sx=r.fx,sy=r.fy,dx=tx-sx,dy=ty-sy,ex=Math.floor(tx),ey=Math.floor(ty);
  const ix=Math.sign(dx),iy=Math.sign(dy);
  let x=r.x,y=r.y,guard=8,ax=sx,ay=sy;
  const check=(bx,by)=>{
    if(r.line.length&&owner[index(r.x,r.y)]!==r.id&&crossesTrail(r,ax,ay,bx,by)){
      r.fx=bx;r.fy=by;die(r,'You crossed your trail');return false;
    }
    ax=bx;ay=by;return true;
  };
  while((x!==ex||y!==ey)&&guard--){
    const tX=x===ex?Infinity:((ix>0?x+1:x)-sx)/dx;
    const tY=y===ey?Infinity:((iy>0?y+1:y)-sy)/dy;
    const t=Math.max(0,Math.min(1,Math.min(tX,tY))),bx=sx+dx*t,by=sy+dy*t;
    if(!check(bx,by))return false;
    if(tX<=tY)x+=ix;else y+=iy;
    if(!visit(r,x,y,bx,by))return false;
  }
  if(!check(tx,ty))return false;
  r.fx=tx;r.fy=ty;if(r.line.length)r.inkPoints.push([tx,ty]);return true;
}
// Check the same grid crossings as travel before selecting a wall-slide target.
function wallTarget(sx,sy,angle,distance){
  const dx=Math.cos(angle)*distance,dy=Math.sin(angle)*distance;
  function valid(tx,ty){
    if(Math.hypot(tx-arena.x,ty-arena.y)>arena.r+1e-8)return false;
    let x=Math.floor(sx),y=Math.floor(sy),ex=Math.floor(tx),ey=Math.floor(ty);
    const vx=tx-sx,vy=ty-sy,ix=Math.sign(vx),iy=Math.sign(vy);
    while(x!==ex||y!==ey){
      const tX=x===ex?Infinity:((ix>0?x+1:x)-sx)/vx;
      const tY=y===ey?Infinity:((iy>0?y+1:y)-sy)/vy;
      if(tX<=tY)x+=ix;else y+=iy;
      if(!inBounds(x,y))return false;
    }
    return true;
  }
  const tx=sx+dx,ty=sy+dy;
  if(valid(tx,ty))return {x:tx,y:ty,angle};
  // The visible circle intersects a staircase of playable grid cells. A
  // projected point alone can hit that staircase and stall indefinitely.
  // Follow the wall's tangent, searching progressively inward for a legal
  // swept path. Even a head-on collision gets a deterministic tangent.
  const radial=Math.atan2(sy-arena.y,sx-arena.x);
  const side=Math.sin(angle-radial)<-1e-8?-1:1;
  const tangent=radial+side*Math.PI/2;
  for(const scale of [1,.75,.5,.25]){
    for(const bias of [0,.15,.3,.45,.6,.8,1,1.2,1.4,Math.PI/2]){
      const a=tangent+side*bias;
      const x=sx+Math.cos(a)*distance*scale,y=sy+Math.sin(a)*distance*scale;
      if(valid(x,y)){
        // Align to the local tangent after contact, rather than repeatedly
        // pushing into the same ledge. Steering can still leave the wall.
        return {x,y,angle:Math.atan2(y-arena.y,x-arena.x)+side*Math.PI/2};
      }
    }
  }
  return {x:sx,y:sy,angle:tangent};
}
function stepPlayer(r,turn=steering(),dt=STEP){
  r.px=r.fx;r.py=r.fy;r.prevAngle=r.angle;
  r.angle+=turn*dt*.0038;
  const distance=.96*dt/STEP;
  const p=wallTarget(r.fx,r.fy,r.angle,distance);
  r.angle=p.angle;
  if(Math.hypot(p.x-r.fx,p.y-r.fy)>1e-8)travel(r,p.x,p.y);
}
function stepBot(r){
  const {owner,trail,racers,stage,chosen}=state();
  if(!r.active)return;
  r.px=r.fx;r.py=r.fy;r.prevAngle=r.angle;
  const options=[0,1,2,3].filter(d=>d!==(r.dir+2)%4&&inBounds(r.x+DX[d],r.y+DY[d])&&trail.get(index(r.x+DX[d],r.y+DY[d]))!==r.id);
  if(!options.length){die(r,'');return}
  const aggression=Math.min(8,stage-1);
  const returning=r.line.length>17;
  // Later opponents hunt nearby exposed player trails instead of only wandering.
  const humans=new Set(racers.filter(q=>!q.bot).map(q=>q.id));
  const targets=[];if(aggression&&!returning)for(const [c,id] of trail)if(humans.has(id))targets.push(c);
  let target=null,nearest=5+aggression*2;
  for(const c of targets){const dist=Math.abs(r.x-c%W)+Math.abs(r.y-Math.floor(c/W));if(dist<nearest){nearest=dist;target=c}}
  const homes=[];if(returning)for(let i=0;i<PAPER;i++)if(owner[i]===r.id)homes.push(i);
  const reconsider=--r.nextTurn<=0;if(reconsider)r.nextTurn=4+Math.floor(Math.random()*7);
  const score=d=>{
    const x=r.x+DX[d],y=r.y+DY[d],c=index(x,y);
    if(returning&&homes.length){let dist=W+H;for(const h of homes)dist=Math.min(dist,Math.abs(x-h%W)+Math.abs(y-Math.floor(h/W)));return -dist*3+Math.random()}
    const hunt=target===null?0:(nearest-Math.abs(x-target%W)-Math.abs(y-Math.floor(target/W)))*(2+aggression*.45);
    return (d===r.dir&&!reconsider?4:0)+(trail.has(c)?3+aggression:0)+(owner[c]!==r.id?1:0)+hunt+Math.random()*2;
  };
  r.dir=options.map(d=>[d,score(d)]).sort((a,b)=>b[1]-a[1])[0][0];
  r.angle=Math.atan2(DY[r.dir],DX[r.dir]);
  travel(r,r.fx+DX[r.dir],r.fy+DY[r.dir]);
}
function retire(r){
  const {owner}=state();clearLine(r);r.active=false;
  for(let i=0;i<PAPER;i++)if(owner[i]===r.id)owner[i]=0;
  rebuildLand();
}
function respawn(r){
  const {owner,trail,racers}=state();
  if(r.active)retire(r);
  const free=(x,y)=>{
    if(!inBounds(x,y))return false;
    if(racers.some(q=>q!==r&&q.active&&Math.abs(q.fx-(x+.5))<7&&Math.abs(q.fy-(y+.5))<7))return false;
    // Reserve a neutral buffer around the entire starting patch, inside the wall.
    for(let dy=-3;dy<=3;dy++)for(let dx=-3;dx<=3;dx++){
      if(!inBounds(x+dx,y+dy))return false;
      if(owner[index(x+dx,y+dy)]||trail.has(index(x+dx,y+dy)))return false;
    }
    return true;
  };
  let pos=null;
  for(let i=0;i<250&&!pos;i++){const x=3+Math.floor(Math.random()*(W-6)),y=3+Math.floor(Math.random()*(H-6));if(free(x,y))pos=[x,y]}
  if(!pos)outer:for(let y=3;y<H-3;y++)for(let x=3;x<W-3;x++)if(free(x,y)){pos=[x,y];break outer}
  r.active=!!pos;
  if(pos){const mood=r.mood;Object.assign(r,racer(r.id,...pos,Math.floor(Math.random()*4),r.bot),{mood});home(r)}else rebuildLand();
}
return {racer,home,clearLine,claim,visit,intersects,crossesTrail,travel,wallTarget,stepPlayer,stepBot,retire,respawn,arena,inBounds,playable:PLAYABLE,area:AREA};
}
