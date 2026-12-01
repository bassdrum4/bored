// Curated events. End dates are exclusive, at midnight in Detroit.
export const WEEKS = Object.freeze([
 {id:'2026-12-01-circuit',start:'2026-12-01',end:'2026-12-07',slug:'circuit',title:'Against the Clock',goal:'Set the fastest solo three-lap time on Rounded.',seed:1,lower:true,min:1000,max:360000,unit:'time'},
 {id:'2026-12-07-2048',start:'2026-12-07',end:'2026-12-14',slug:'2048',title:'Merge Master',goal:'Highest completed 2048 score on a fixed board seed. No undo.',seed:120726,min:1,max:4000000,unit:'points'},
 {id:'2026-12-14-typing',start:'2026-12-14',end:'2026-12-21',slug:'typing-test',title:'Fast Fingers',goal:'Finish the fixed typing test with at least 95% accuracy. Highest WPM wins.',seed:121426,min:1,max:250,unit:'WPM'},
 {id:'2026-12-21-aim',start:'2026-12-21',end:'2026-12-28',slug:'aim-lab',title:'Deadeye',goal:'Finish both Normal-target rounds with at least 80% overall accuracy. Most hits wins.',seed:122126,min:1,max:300,unit:'hits'},
 {id:'2026-12-28-circuit',start:'2026-12-28',end:'2027-01-04',slug:'circuit',title:'Final Lap',goal:'Set the fastest solo three-lap time on Chicane.',seed:3,lower:true,min:1000,max:360000,unit:'time'}
].map(Object.freeze));
export const weeklyDate = (now=new Date()) => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Detroit',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
export const weeklyEvent = (date=weeklyDate()) => WEEKS.find(w=>date>=w.start&&date<w.end)||null;
export const better = (w,a,b) => Number.isInteger(a)&&(!Number.isInteger(b)||(w.lower?a<b:a>b));
export function weeklyValue(w,s) {
 if(!w||!s||s.slug!==w.slug)return null;
 let v;
 if(w.slug==='circuit'&&s.finished&&s.laps>=3&&!s.twoPlayer&&s.trackIndex===w.seed)v=s.centiseconds;
 if(w.slug==='2048'&&s.finished&&!s.undoUsed)v=s.score;
 if(w.slug==='typing-test'&&s.finished&&s.accuracy>=95)v=s.wpm;
 if(w.slug==='aim-lab'&&s.finished&&s.normal&&s.accuracy>=80)v=s.hits;
 return Number.isInteger(v)&&v>=w.min&&v<=w.max?v:null;
}
export const weeklyFormat=(w,v)=>w.lower?(v/100).toFixed(2)+'s':v.toLocaleString('en-US')+' '+w.unit;
