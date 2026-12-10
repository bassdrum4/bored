diff -ruN bored-pristine/src/games/content/bo-kingdom.html bored-main/src/games/content/bo-kingdom.html
--- bored-pristine/src/games/content/bo-kingdom.html
+++ bored-main/src/games/content/bo-kingdom.html
@@ -102,7 +102,7 @@
  if(l>=3){banner(c,-w/2-8,-h-8,col,.9);banner(c,w/2+8,-h-8,col,.65)}
  if(l===4&&b===0){for(const dx of [-17,17]){stone(c,dx-6,-h-25,12,16);roof(c,dx,-h-39,9,16,'#536f4f')}}
  if(l===4&&b===1){roof(c,0,-h-42,w/2+8,20,'#936844');for(const xx of [-17,17])line(c,[[xx,-h-18],[xx,-h-8]],'#6f5437',4)}
- c.save();c.translate(0,-h-16);c.scale(Math.cos(aim)<0?-1:1,1);const a=Math.atan2(Math.sin(aim),Math.abs(Math.cos(aim)));ellipse(c,0,-8,7.5,8,'#d7a97b','#6e503a');poly(c,[[-9,-8],[-5,-16],[2,-18],[9,-9],[5,-6],[-4,-6]],col,'#374d38',1.5);ellipse(c,3,-7,1.1,1.3,'#302f28');poly(c,[[-7,6],[-5,-2],[4,-2],[8,6]],'#647c48','#3b4d37');line(c,[[1,0],[9,3-fire*3]],'#c9aa7f',3);arrowBow(c,10,2,a,fire>0?0:Math.max(0,1-(t.cd||0)/.6));c.restore();
+ c.save();c.translate(0,-h-16);c.scale(Math.cos(aim)<0?-1:1,1);const a=Math.atan2(Math.sin(aim),Math.abs(Math.cos(aim)));ellipse(c,0,-8,7.5,8,'#d7a97b','#6e503a');poly(c,[[-9,-8],[-5,-16],[2,-18],[9,-9],[5,-6],[-4,-6]],col,'#374d38',1.5);ellipse(c,3,-7,1.1,1.3,'#302f28');poly(c,[[-7,6],[-5,-2],[4,-2],[8,6]],'#647c48','#3b4d37');line(c,[[1,0],[9,3-fire*3]],'#c9aa7f',3);arrowBow(c,10,2,a,fire>0?0:clamp(1-(t.cd||0)/.6,0,1));c.restore();
 }else if(k==='mage'){
  const w=37+l*2;poly(c,[[-w/2,4],[-w/2+6,-h],[0,-h-7],[w/2-6,-h],[w/2,4],[0,11]],shade(c,-18,-h,w,h,'#cbd0ca','#777c89'),'#525861',2);masonry(c,-w/2+8,-h+7,w-16,h-7,'#656a7670');poly(c,[[0,-h-7],[w/2-6,-h],[w/2,4],[0,11]],'#30394d35');arch(c,0,6,12,23,'#414456');arch(c,0,-h+20,8,14,'#524f6c');glow(c,0,-h+12,14,b===1?'#a7eaf5':'#d7adff',.45);
  for(const xx of [-w/2+4,w/2-4]){stone(c,xx-4,-h+5,8,h-4,'#bcc1c0','#81899a');ellipse(c,xx,-h+3,5,3,'#c8c6c9','#697080')}
--- bored-pristine/src/games/score-rules.json
+++ bored-main/src/games/score-rules.json
@@ -125,7 +125,7 @@
   "magma-storm": {
     "label": "Biggest profit from one won game",
     "better": "high",
-    "max_value": 1000
+    "max_value": 3000
   },
   "mahjong": {
     "label": "Seconds to clear all 144 tiles",
--- bored-pristine/src/games/content/lumen-swarm.html
+++ bored-main/src/games/content/lumen-swarm.html
@@ -137,7 +137,7 @@
  {n:'Stormcaller',g:'T',s:-3,r:13,hp:85,dm:.85,cd:.8,sp:1.05,x:1,pr:1,bs:1.1,sr:.35,ac:9,d:'Twin piercing bolts. Q: Tempest, a spiral of lightning.'},
  {n:'Reaper',g:'X',s:-6,r:15,hp:110,dm:1.1,cd:1,sp:1,x:0,pr:1,bs:1,ac:12,d:'Piercing bruiser. Q: Soul Harvest, a big ring that also heals you.'},
  {n:'Titan',g:'N',s:8,r:19,hp:200,dm:.8,cd:1.3,sp:.8,x:0,pr:0,bs:.9,ac:13,d:'Huge and slow with tons of health. Q: Quake, a heavy shockwave plus 1.5s of invulnerability.'},
- {n:'Trickster',g:'K',s:-7,r:11,hp:70,dm:.9,cd:.7,sp:1.25,x:1,pr:0,bs:1.1,sr:.25,ac:8,d:'Very fast, twin shots. Q: Blink, teleport toward your aim and burst light.'},
+ {n:'Trickster',g:'K',s:-7,r:11,hp:70,dm:.9,cd:.7,sp:1.25,x:1,pr:0,bs:1.1,sr:.25,ac:8,d:'Very fast, twin shots. Q: Blink, teleport toward your aim with a moment of invulnerability, then burst light.'},
  {n:'Alchemist',g:'A',s:-8,r:13,hp:95,dm:.9,cd:.9,sp:1,x:1,pr:0,bs:1,sr:.2,ac:11,d:'Support brewer. Q: Elixir, heal 20% and 5s of rapid fire for you, plus a small heal for allies.'},
  {n:'Comet',g:'C',s:10,r:13,hp:85,dm:1,cd:.65,sp:1.1,x:0,pr:0,bs:1.4,ac:10,d:'Rapid fast shots. Q: Meteor Shower, a barrage of bolts across a wide cone.'}
 ];
