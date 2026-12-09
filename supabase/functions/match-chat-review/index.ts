import { SignJWT, importPKCS8 } from 'npm:jose@6.1.0';
const PROJECT='bored-arcade-live';
const ROOT='https://firestore.googleapis.com/v1/projects/'+PROJECT+'/databases/(default)/documents/matchChats';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const ROOM=/^(turn|live)_[a-f0-9-]{36}$/i;
const headers={'Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(status:number)=>new Response(JSON.stringify({ok:status===200}),{status,headers});
type Room={room:string;game:string};
type Doc={name:string;fields?:{messages?:{arrayValue?:{values?:any[]}}}};
function messages(doc:Doc,cutoff:number){
 return (doc.fields?.messages?.arrayValue?.values||[]).flatMap((v:any)=>{
  const f=v?.mapValue?.fields, at=Number(f?.at?.integerValue), text=f?.text?.stringValue,handle=f?.handle?.stringValue,id=f?.id?.stringValue;
  return Number.isFinite(at)&&at>=cutoff&&typeof text==='string'&&typeof handle==='string'&&typeof id==='string'?[{id,handle,text,at:new Date(at).toISOString()}]:[];
 });
}
Deno.serve(async(req:Request)=>{
 if(req.method!=='POST')return reply(405);
 let job='';
 try{const b=await req.json();if(typeof b.job!=='string'||!UUID.test(b.job))return reply(400);job=b.job;}catch{return reply(400);}
 const url=Deno.env.get('SUPABASE_URL')||'',service=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')||'';
 if(!url||!service)return reply(503);
 const rpc=async(name:string,body:unknown)=>{
  const r=await fetch(url+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:service,'Content-Type':'application/json',...(service.startsWith('sb_secret_')?{}:{Authorization:'Bearer '+service})},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw Error('Review control unavailable');return r.json();
 };
 let claimed=false;
 try{
  const rooms:Room[]|null=await rpc('bored_match_review_claim',{job_id:job});
  if(!Array.isArray(rooms))return reply(403);
  claimed=true;
  const valid=rooms.filter(r=>typeof r.room==='string'&&ROOM.test(r.room)&&typeof r.game==='string');
  const lookup=new Map(valid.map(r=>[r.room,r.game]));
  const cred=JSON.parse(Deno.env.get('BORED_FIREBASE_SIGNER')||'null');
  if(cred?.project_id!==PROJECT||!cred.client_email?.endsWith('@'+PROJECT+'.iam.gserviceaccount.com'))throw Error('Firebase not configured');
  const key=await importPKCS8(cred.private_key,'RS256');
  const now=Date.now(),cutoff=now-86400000;
  const result:{room:string;game:string;messages:ReturnType<typeof messages>}[]=[];
  let checked=0,failed=0,mode='service-read';
  const add=(doc:Doc,room:string)=>{
   const game=lookup.get(room);if(!game)return;
   const items=messages(doc,cutoff);if(items.length)result.push({room,game,messages:items});
  };
  try{
   const tokenUrl='https://oauth2.googleapis.com/token';
   const assertion=await new SignJWT({scope:'https://www.googleapis.com/auth/datastore'})
    .setProtectedHeader({alg:'RS256',typ:'JWT',kid:cred.private_key_id}).setIssuer(cred.client_email)
    .setAudience(tokenUrl).setIssuedAt().setExpirationTime('5m').sign(key);
   const auth=await fetch(tokenUrl,{method:'POST',body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}),signal:AbortSignal.timeout(8000)});
   if(!auth.ok)throw Error('Service read unavailable');
   const token=(await auth.json()).access_token;if(typeof token!=='string')throw Error('Service read unavailable');
   let page='',pages=0;
   do{
    if(++pages>50)throw Error('Document limit');
    const u=new URL(ROOT);u.searchParams.set('pageSize','100');if(page)u.searchParams.set('pageToken',page);
    const r=await fetch(u,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error('Collection read unavailable');
    const data=await r.json();for(const d of data.documents||[]){const room=d.name.split('/').pop();if(lookup.has(room))add(d,room);}
    page=data.nextPageToken||'';
   }while(page);
   checked=valid.length;
  }catch{
   await rpc('bored_match_review_finish',{job_id:job,outcome:{error:'Firebase service identity could not read match chat collection',knownRooms:valid.length,checked:0},succeeded:false});
   return reply(503);
  }
  result.sort((a,b)=>a.room.localeCompare(b.room));
  const outcome={cutoff:new Date(cutoff).toISOString(),asOf:new Date(now).toISOString(),mode,knownRooms:valid.length,checked,failed,rooms:result,messageCount:result.reduce((n,r)=>n+r.messages.length,0)};
  if(await rpc('bored_match_review_finish',{job_id:job,outcome,succeeded:checked>0||valid.length===0})!==true)return reply(503);
  return reply(200);
 }catch{
  if(claimed)await rpc('bored_match_review_finish',{job_id:job,outcome:{error:'Review unavailable'},succeeded:false}).catch(()=>{});
  return reply(503);
 }
});