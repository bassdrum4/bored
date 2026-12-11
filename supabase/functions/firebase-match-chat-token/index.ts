import { SignJWT, importPKCS8 } from 'npm:jose@6.1.0';
import { exchange, readRoom, changeRoom } from './storage.ts';
const ORIGIN='https://bassdrum4.github.io';
const PROJECT='bored-arcade-live';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'};
const json=(status:number,body:unknown)=>new Response(JSON.stringify(body),{status,headers});
Deno.serve(async(req:Request)=>{
 if(req.headers.get('origin')!==ORIGIN)return json(403,{error:'Origin not allowed'});
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return json(405,{error:'Method not allowed'});
 const authorization=req.headers.get('authorization')||'';
 if(!/^Bearer [A-Za-z0-9._-]+$/.test(authorization))return json(401,{error:'Sign in first'});
 try{
  const b=await req.json(), {id,kind}=b, action=b.action||'ticket';
  if(!['ticket','send','report','delete','mute','ban'].includes(action))return json(400,{error:'Invalid chat action.'});
  if(typeof id!=='string'||!UUID.test(id)||!['turn','live'].includes(kind))return json(400,{error:'Invalid match'});
  const url=Deno.env.get('SUPABASE_URL')||'',apiKey=Deno.env.get('SUPABASE_ANON_KEY')||'';
  const authHeaders={apikey:apiKey,Authorization:authorization,'Content-Type':'application/json'};
  const userRes=await fetch(url+'/auth/v1/user',{headers:authHeaders,signal:AbortSignal.timeout(8000)});
  if(!userRes.ok)return json(401,{error:'Sign in first'});
  const user=await userRes.json();
  if(!UUID.test(user.id||'')||user.is_anonymous===true)return json(401,{error:'Sign in first'});
  const rpc=(name:string,body:unknown)=>fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:authHeaders,body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const allowed=await rpc('bt_chat_allowed',{room_id:id,room_kind:kind});
  if(!allowed.ok||await allowed.json()!==true)return json(403,{error:'Match chat is not available'});
  const service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
  if(!service)throw Error('Chat unavailable');
  const serviceHeaders={apikey:service,'Content-Type':'application/json',...(service.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+service})};
  const privileged=async(name:string,body:unknown)=>{
    const r=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:serviceHeaders,body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error('Chat control unavailable');
    return r.json();
  };
  const control=(action:string,args:unknown={})=>privileged('bored_chat_control',{action,args});
  const state=await control('state');
  if(state.enabled!==true||!state.bans)return json(403,{error:'Chat is disabled.'});
  const muted=Date.parse(state.bans[user.id]||'')>Date.now();
  const adminCheck=await rpc('my_analytics_access',{});
  const admin=adminCheck.ok&&(await adminCheck.json())?.admin===true;
  const pref=await rpc('bored_presence_account',{action:'get',args:{}});
  if(!pref.ok)return json(503,{error:'Chat unavailable'});
  const p=await pref.json();
  if(p.id!==user.id||typeof p.handle!=='string'||!p.handle.trim()||p.handle.length>160)return json(409,{error:'Profile not ready'});
  const salt=Deno.env.get('BORED_FIREBASE_UID_SALT')||'';
  const credential=JSON.parse(Deno.env.get('BORED_FIREBASE_SIGNER')||'null');
  if(!/^[0-9a-f]{64}$/i.test(salt)||credential?.project_id!==PROJECT||!credential.client_email?.endsWith('@'+PROJECT+'.iam.gserviceaccount.com'))return json(503,{error:'Chat unavailable'});
  const room=kind+'_'+id.toLowerCase();
  const opaqueKey=await crypto.subtle.importKey('raw',Uint8Array.from(salt.match(/../g)!,b=>parseInt(b,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const opaque=async(account:string)=>{
    const digest=await crypto.subtle.sign('HMAC',opaqueKey,new TextEncoder().encode('bored-match-chat-v1:'+room+':'+account));
    return 'c_'+Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  };
  const uid=await opaque(user.id), expires=Date.now()+5*60*1000;
  const key=await importPKCS8(credential.private_key,'RS256');
  const sign=(id:string,claims:Record<string,unknown>)=>new SignJWT({uid:id,claims})
    .setProtectedHeader({alg:'RS256',typ:'JWT',kid:credential.private_key_id}).setIssuer(credential.client_email).setSubject(credential.client_email)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit').setIssuedAt().setExpirationTime('5m').sign(key);
  if(action==='ticket'){
    const token=await sign(uid,{boredChatRoom:room,boredChatUntil:expires,boredHandle:p.handle});
    return json(200,{token,uid,room,handle:p.handle,expires,muted,admin});
  }
  const writer=async()=>exchange(await sign('w_'+room,{boredChatRoom:room,boredChatUntil:expires,boredChatWriter:true}));
  if(action==='send'){
    if(muted)return json(403,{error:'You are muted in chat.'});
    if(typeof b.text!=='string'||!b.text.trim()||[...b.text].length>300)return json(400,{error:'Messages must be 1 to 300 characters.'});
    const sendKey=b.sendKey;
    if(sendKey!==undefined&&(typeof sendKey!=='string'||(!UUID.test(sendKey)&&!/^q_[a-z0-9]{1,32}$/.test(sendKey))))return json(400,{error:'Invalid message identifier.'});
    let messageId:string=crypto.randomUUID();
    if(sendKey!==undefined){
      // Scope the outbox key to this player and match. Keep the stored ID a
      // UUID so reports/deletions and older listeners need no format change.
      const digest=new Uint8Array(await crypto.subtle.sign('HMAC',opaqueKey,new TextEncoder().encode('bored-match-chat-send-v1:'+room+':'+user.id+':'+sendKey.toLowerCase())));
      const hex=Array.from(digest.slice(0,16),v=>v.toString(16).padStart(2,'0')).join('');
      messageId=hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20,32);
    }
    const check=await fetch('https://bored-presence-gfd9.onrender.com/chat',{method:'POST',headers:{Origin:ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({mode:'match-moderate',jwt:authorization.slice(7),id,kind,text:b.text}),signal:AbortSignal.timeout(20000)});
    const approved=await check.json().catch(()=>null);
    if(!check.ok)return json([400,401,403,422,429].includes(check.status)?check.status:503,{error:approved?.error||'Moderation unavailable. Message not sent.'});
    if(approved?.ok!==true||typeof approved.text!=='string'||!approved.text||[...approved.text].length>300||typeof approved.handle!=='string'||!approved.handle)throw Error('Invalid moderation result');
    const fresh=await control('state');
    if(fresh.enabled!==true||Date.parse(fresh.bans?.[user.id]||'')>Date.now())return json(403,{error:'Chat is unavailable or you are muted.'});
    const token=await writer();
    let alreadySent=false;
    const sent=await changeRoom(room,token,messages=>{
      const now=Date.now(), recent=messages.filter(m=>m.at>=now-86400000);
      // Rechecked by changeRoom after any concurrent Firestore write.
      alreadySent=recent.some(m=>m.uid===uid&&m.id===messageId);
      if(alreadySent)return null;
      if(recent.some(m=>m.uid===uid&&now-m.at<1000))return null;
      return [...recent,{id:messageId,uid,handle:approved.handle,text:approved.text,at:now}];
    });
    return sent||alreadySent?json(200,{ok:true,id:messageId}):json(429,{error:'Slow down.'});
  }
  if(typeof b.messageId!=='string'||!UUID.test(b.messageId))return json(400,{error:'Invalid message.'});
  const token=await writer();
  const {messages}=await readRoom(room,token);
  const msg=messages.find(m=>m.id===b.messageId&&m.at>=Date.now()-86400000);
  if(!msg)return json(404,{error:'Message is no longer available.'});
  if(action==='delete'){
    if(msg.uid!==uid&&!admin)return json(403,{error:'You can only delete your own messages.'});
    await changeRoom(room,token,items=>items.filter(m=>m.id!==msg.id));
    return json(200,{ok:true});
  }
  if(action==='report'&&msg.uid===uid)return json(400,{error:'You cannot report your own message.'});
  if(action!=='report'&&!admin)return json(403,{error:'Forbidden'});
  const members=await privileged('bt_chat_room_members',{room_id:id,room_kind:kind});
  let author='';
  for(const member of members)if(typeof member==='string'&&UUID.test(member)&&await opaque(member)===msg.uid){author=member;break;}
  if(!author)return json(404,{error:'Message is no longer available.'});
  if(action==='report')await control('report',{id:msg.id,reporter:user.id,author,handle:msg.handle,text:msg.text});
  else{
    await control('ban',{user:author,seconds:action==='ban'?86400:600});
    await changeRoom(room,token,items=>items.filter(m=>m.uid!==msg.uid));
  }
  return json(200,{ok:true});
 }catch{return json(503,{error:'Chat unavailable'});}
});
