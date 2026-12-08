import { readStored, writeStored } from './store.js';
import { sendFeedback } from './feedback.js';

// Match chat is not live. Whatever is written during a turn is saved with that
// turn's move, and the next player reads it when the match comes back to them.
const SPOTS=Object.freeze({
  '8ball':'bottom-left',
  checkers:'top-right',
  chess:'top-right',
  scrabble:'top-right',
  'dungeon-deal':'bottom-right',
  battleship:'bottom-left',
  risk:'menu',
  tank2:'menu',
  ashcrown:'bottom-right',
  'shotgun-roulette':'top-right'
});
let session=null;
const button=()=>document.getElementById('match-chat-open');
const draftKey=id=>'bored.matchChat.draft.'+id;
const readKey=id=>'bored.matchChat.read.'+id;
const element=(tag,content,className)=>{const n=document.createElement(tag);if(content!=null)n.textContent=content;if(className)n.className=className;return n;};
function messagesOf(value){
  if(!Array.isArray(value))return [];
  return value.filter(m=>m&&(m.seat===1||m.seat===2)&&typeof m.text==='string'&&typeof m.handle==='string'&&typeof m.at==='string')
    .map(m=>({seat:m.seat,handle:m.handle,text:m.text,at:m.at}));
}
const latestAt=list=>list.reduce((at,m)=>(m.at>at?m.at:at),'');
const hasNews=c=>!!c&&!c.panel&&c.messages.some(m=>m.seat!==c.seat&&m.at>c.read);
// The white control turns red while the opponent has said something unread.
function paintButton(c){
  const b=button();if(!b)return;
  const news=hasNews(c);
  b.classList.toggle('has-unread',news);
  b.setAttribute('aria-expanded',c?.panel?'true':'false');
  b.setAttribute('aria-label',news?'Match chat, new message':'Match chat');
}
function markRead(c){
  const at=latestAt(c.messages);
  if(!at||at<=c.read)return;
  c.read=at;
  writeStored(readKey(c.id),at);
}
function render(c){
  const p=c.panel;if(!p)return;
  p.list.replaceChildren();
  for(const m of c.messages){
    const row=element('div','','match-chat-message');
    const head=element('div','','match-chat-meta');
    head.append(element('strong',m.seat===c.seat?'You':m.handle),
      element('time',new Date(m.at).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'})));
    if(m.seat!==c.seat){
      const report=element('button','Report');report.type='button';report.onclick=async()=>{
        if(!confirm('Report this message to Bored admins?'))return;
        try{
          await sendFeedback({message:'Match chat report ('+c.id+')\n'+m.handle+': '+m.text+'\n'+m.at,game:c.game});
          report.textContent='Reported';report.disabled=true;
        }catch{report.textContent='Report failed';}
      };
      head.append(report);
    }
    row.append(head,element('p',m.text));p.list.append(row);
  }
  if(!c.messages.length)p.list.append(element('p','No messages yet.'));
  p.list.scrollTop=p.list.scrollHeight;
  p.input.disabled=!c.canPlay;
  p.note.textContent=c.canPlay?'Sent with your turn.':'Write again on your turn.';
}
function hidePanel(c){
  if(!c.panel)return;
  c.panel.panel.remove();c.panel=null;
  paintButton(c);
  const b=button();
  if(b&&!b.hidden)b.focus();
}
function showPanel(c){
  if(c.panel){c.panel.input.focus();return;}
  const panel=element('aside');panel.id='match-chat';panel.setAttribute('aria-label','Match chat');
  panel.dataset.spot=SPOTS[c.game]||'top-right';
  const top=element('header');top.append(element('strong','Match chat'));
  const close=element('button','Close');close.type='button';close.onclick=()=>hidePanel(c);top.append(close);
  const list=element('div','','match-chat-list');list.setAttribute('role','log');list.setAttribute('aria-live','polite');
  const form=element('div','','match-chat-form');
  const input=element('textarea');input.className='match-chat-input';input.placeholder='Say something';input.setAttribute('aria-label','Message');
  input.maxLength=280;input.rows=2;input.value=c.draft||'';
  input.oninput=()=>{c.draft=input.value.slice(0,280);writeStored(draftKey(c.id),c.draft);};
  const note=element('p','','match-chat-note');
  form.append(input,note);
  panel.append(top,list,form);
  c.panel={panel,list,input,note};
  const view=document.getElementById('player');
  (view&&!view.hidden?view:document.body).append(panel);
  markRead(c);
  render(c);paintButton(c);
  input.focus();
}
export function armMatchChat(chat){
  if(!chat?.id)return null;
  const previous=session;
  if(previous&&previous.id!==chat.id)closeMatchChat();
  const same=session&&session.id===chat.id;
  const c=session={id:chat.id,owner:chat.owner,game:chat.game,seat:chat.seat===2?2:1,canPlay:!!chat.canPlay,
    messages:messagesOf(chat.messages),
    draft:same?session.draft:readStored(draftKey(chat.id),''),
    read:readStored(readKey(chat.id),'')||'',panel:same?session.panel:null};
  const b=button();
  if(b)b.dataset.spot=SPOTS[c.game]||'top-right';
  if(c.panel){markRead(c);render(c);}
  paintButton(c);
  return c;
}
export function updateMatchChat(match){
  const c=session;
  if(!c||!match||match.id!==c.id)return;
  c.messages=messagesOf(match.chat);
  c.canPlay=match.status==='active'&&match.turn_user===c.owner;
  // The draft went out with the turn that produced this update.
  c.draft='';writeStored(draftKey(c.id),'');
  if(c.panel){c.panel.input.value='';markRead(c);render(c);}
  paintButton(c);
}
export function matchChatDraft(){
  const c=session;
  return c?String(c.draft||'').trim().slice(0,280):'';
}
export function toggleMatchChat(){
  const c=session;if(!c)return;
  if(c.panel)hidePanel(c);else showPanel(c);
}
export function closeMatchChat(){
  const c=session;session=null;
  if(c?.panel)c.panel.panel.remove();
  const b=button();
  if(b){b.classList.remove('has-unread');b.setAttribute('aria-expanded','false');b.setAttribute('aria-label','Match chat');}
}
