import { SignJWT, importPKCS8 } from 'npm:jose@6.1.0';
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
  const {id,kind}=await req.json();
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
  const pref=await rpc('bored_presence_account',{action:'get',args:{}});
  if(!pref.ok)return json(503,{error:'Chat unavailable'});
  const p=await pref.json();
  if(p.id!==user.id||typeof p.handle!=='string'||!p.handle.trim()||p.handle.length>160)return json(409,{error:'Profile not ready'});
  const salt=Deno.env.get('BORED_FIREBASE_UID_SALT')||'';
  const credential=JSON.parse(Deno.env.get('BORED_FIREBASE_SIGNER')||'null');
  if(!/^[0-9a-f]{64}$/i.test(salt)||credential?.project_id!==PROJECT||!credential.client_email?.endsWith('@'+PROJECT+'.iam.gserviceaccount.com'))return json(503,{error:'Chat unavailable'});
  const room=kind+'_'+id.toLowerCase();
  const opaqueKey=await crypto.subtle.importKey('raw',Uint8Array.from(salt.match(/../g)!,b=>parseInt(b,16)),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const digest=await crypto.subtle.sign('HMAC',opaqueKey,new TextEncoder().encode('bored-match-chat-v1:'+room+':'+user.id));
  const uid='c_'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  const expires=Date.now()+5*60*1000;
  const key=await importPKCS8(credential.private_key,'RS256');
  const token=await new SignJWT({uid,claims:{boredChatRoom:room,boredChatUntil:expires,boredHandle:p.handle}})
    .setProtectedHeader({alg:'RS256',typ:'JWT',kid:credential.private_key_id}).setIssuer(credential.client_email).setSubject(credential.client_email)
    .setAudience('https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit').setIssuedAt().setExpirationTime('5m').sign(key);
  return json(200,{token,uid,room,handle:p.handle,expires});
 }catch{return json(503,{error:'Chat unavailable'});}
});
