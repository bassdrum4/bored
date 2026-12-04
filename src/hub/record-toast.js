import { addMedal } from './invites.js';
import { LB_GAMES, formatScore } from './scores.js';

const seen = new Set();
let stack;
const CLUES=['','I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII','XIII'];
const lastScoreToast = new Map();
export function showScoreToast(game, score, status, message) {
  if (!game || !Number.isFinite(score)) return;
  // Endless games can set a new best every few seconds. Don't cover the game
  // with success messages, but never suppress a new pending/rejected state.
  const key = game.id + ':' + status;
  if ((status === 'accepted' || status === 'retry') &&
      Date.now() - (lastScoreToast.get(key) || 0) < 30000) return;
  lastScoreToast.set(key, Date.now());
  const title = status === 'accepted' ? 'Score saved'
    : status === 'pending' ? 'Verification pending'
    : status === 'rejected' ? 'Score not eligible' : 'Score not synced';
  displayToast('score:' + game.id + ':' + score + ':' + status, 'Your score', title,
    game.name + ' · ' + formatScore(score, game), message);
}
export function showRecordToast(record) {
  if (!record || typeof record.id !== 'string' ||
      !Number.isFinite(record.at) || Math.abs(Date.now() - record.at) > 20000 ||
      typeof record.handle !== 'string' || !Number.isFinite(record.value)) return;
  const game = LB_GAMES.find(g => g.id === record.game);
  if (!game) return;
  displayToast('record:'+record.id,'Leaderboard','New #1 on '+game.name,record.handle,formatScore(record.value,game));
}
export function showHuntToast(hunt){
  if(document.hidden||!hunt||typeof hunt.id!=='string'||!Number.isFinite(hunt.at)||Math.abs(Date.now()-hunt.at)>5000||typeof hunt.handle!=='string'||!Number.isInteger(hunt.clue)||!CLUES[hunt.clue])return;
  displayToast('hunt:'+hunt.id,'Scavenger Hunt','Discovery',hunt.handle,'found Clue '+CLUES[hunt.clue]);
}
export function showTravelingBadgeWarning(expiry){
  displayToast('traveling:'+expiry,'Traveling Badge','Less than 24 hours remaining','Traveling Badge','Pass it on before time runs out to preserve your message.');
}
export function showMentionToast(mention,onReply){
  if(!mention||typeof mention.id!=='string'||!Number.isFinite(mention.at)||Math.abs(Date.now()-mention.at)>20000||typeof mention.handle!=='string'||!mention.handle||typeof mention.text!=='string')return;
  displayToast('chat:'+mention.id,'Chat',mention.kind==='reply'?'Replied to you':'Mentioned you',mention.handle,mention.text,onReply);
}
function displayToast(id,category,title,handle,message,onReply){
  if(seen.has(id))return;
  seen.add(id);
  if(seen.size>100)seen.delete(seen.values().next().value);
  if(!stack){
    stack=document.createElement('div');
    stack.className='site-toast-stack';
    place();
  }
  const toast=document.createElement('aside');
  toast.className='bt-notice site-toast';
  toast.setAttribute('role','status');
  const eyebrow=document.createElement('p');
  eyebrow.className='eyebrow';eyebrow.textContent=category;
  const heading=document.createElement('p');
  heading.className='bt-notice-title';heading.textContent=title;
  const note=document.createElement('p');
  note.className='bt-notice-note';
  const sender=document.createElement('span');
  sender.textContent=handle;addMedal(sender,handle);
  note.append(sender,document.createTextNode(' ? '+message));
  const actions=document.createElement('div');actions.className='bt-notice-actions';
  const close=document.createElement('button');
  close.type='button';close.textContent='Dismiss';
  close.setAttribute('aria-label','Dismiss announcement');
  actions.append(close);toast.append(eyebrow,heading,note,actions);
  const dismiss=()=>{clearTimeout(timer);toast.remove();if(!stack.childElementCount){stack.remove();stack=null;}};
  const timer=setTimeout(dismiss,5000);
  close.addEventListener('click',dismiss,{once:true});
  if(typeof onReply==='function'){const reply=document.createElement('button');reply.type='button';reply.textContent='Reply';reply.addEventListener('click',()=>{dismiss();onReply();},{once:true});actions.prepend(reply);}
  stack.append(toast);
}
function place() {
  if(stack)(document.fullscreenElement||document.webkitFullscreenElement||document.body).append(stack);
}
if(typeof document!=='undefined'){
  document.addEventListener('fullscreenchange',place);
  document.addEventListener('webkitfullscreenchange',place);
}
