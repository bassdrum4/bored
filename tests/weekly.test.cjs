const test=require('node:test');
const assert=require('node:assert/strict');
test('weekly calendar is contiguous and rolls over at Detroit midnight',async()=>{
 const {WEEKS,weeklyDate,weeklyEvent}=await import('../src/weekly.js');
 assert.equal(weeklyEvent('2026-11-29'),null);
 assert.equal(weeklyEvent('2026-11-30').id,WEEKS[0].id);
 assert.equal(weeklyEvent(weeklyDate(new Date('2026-12-01T04:59:59Z'))).id,WEEKS[0].id);
 assert.equal(weeklyEvent(weeklyDate(new Date('2026-12-01T05:00:00Z'))).id,WEEKS[0].id);
 for(let i=1;i<WEEKS.length;i++){assert.equal(WEEKS[i-1].end,WEEKS[i].start);assert.equal(weeklyEvent(WEEKS[i].start).id,WEEKS[i].id);}
 assert.equal(weeklyEvent('2027-01-04'),null);
});
test('only finished eligible runs are scored, with the appropriate direction',async()=>{
 const {WEEKS,weeklyValue,better,weeklyFormat}=await import('../src/weekly.js');
 const [race,merge,type,aim]=WEEKS;
 const s={slug:'circuit',finished:true,laps:3,twoPlayer:false,centiseconds:2345,trackIndex:1};
 assert.equal(weeklyValue(race,s),2345);
 for(const delta of [{finished:false},{laps:2},{twoPlayer:true},{trackIndex:3},{centiseconds:0}])assert.equal(weeklyValue(race,{...s,...delta}),null);
 assert.equal(weeklyValue(merge,{slug:'2048',finished:true,undoUsed:false,score:500}),500);
 assert.equal(weeklyValue(merge,{slug:'2048',finished:true,undoUsed:true,score:500}),null);
 assert.equal(weeklyValue(type,{slug:'typing-test',finished:true,accuracy:94,wpm:90}),null);
 assert.equal(weeklyValue(type,{slug:'typing-test',finished:true,accuracy:95,wpm:90}),90);
 assert.equal(weeklyValue(aim,{slug:'aim-lab',finished:true,normal:true,accuracy:80,hits:42}),42);
 assert.equal(weeklyValue(aim,{slug:'aim-lab',finished:true,normal:false,accuracy:100,hits:42}),null);
 assert.equal(better(race,2000,2345),true);assert.equal(better(merge,600,500),true);assert.equal(better(merge,500,500),false);
 assert.equal(weeklyFormat(race,2345),'23.45s');
});
