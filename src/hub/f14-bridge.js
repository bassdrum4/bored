import {getHandle,hasIdentity,freshSession,ensureProfile,request,ANON_TOKEN} from './backend.js';
import {loadMedals,medalFor} from './invites.js';
const ORIGIN='https://bassdrum4.github.io';
export function createF14Bridge(frame,isActive){
  const endpoint='/functions/v1/f14-community';
  let inflight=0;
  async function handle(op,payload){
    if(op==='identity'){
      await loadMedals().catch(()=>{});
      const name=hasIdentity()?(getHandle()||await ensureProfile()):'';
      return {name:name||null,tier:name?medalFor(name):0};
    }
    if(op==='list'){
      const data=await request(endpoint,{method:'POST',token:ANON_TOKEN,body:{action:'list',page:payload.page,sort:payload.sort}});
      await loadMedals().catch(()=>{});
      return {...data,rows:(data.rows||[]).map(r=>({...r,tier:r.verified?medalFor(r.author):0}))};
    }
    if(!['publish','rate','profile_get','profile_save'].includes(op))throw Error('Unknown F-14 operation');
    const signedIn=hasIdentity();
    const session=signedIn?await freshSession():null;
    if(signedIn&&!session)throw Error('Bored session expired. Sign in again.');
    const body=op==='publish'?{action:op,code:payload.code,key:payload.key,author:'Guest'}:op==='rate'?{action:op,id:payload.id,value:payload.value,key:payload.key}:op==='profile_save'?{action:op,state:payload.state}:{action:op};
    if(op.startsWith('profile_')&&!session)throw Error('Sign in to Bored to sync flight settings.');
    if(session)body.account=true;
    return request(endpoint,{method:'POST',token:session?.access_token||ANON_TOKEN,body});
  }
  return async event=>{
    const m=event.data;
    if(!isActive()||event.source!==frame.contentWindow||event.origin!==ORIGIN||m?.type!=='bored:f14-call'||typeof m.id!=='string'||!/^[-a-z0-9]{1,80}$/i.test(m.id)||inflight>=8)return;
    const source=event.source;
    try{if(!source.location.pathname.startsWith('/f-14-4/'))return;}catch{return;}
    inflight++;
    try{const result=await handle(m.op,m.payload||{});if(isActive()&&frame.contentWindow===source)source.postMessage({type:'bored:f14-result',id:m.id,result},ORIGIN);}
    catch(error){if(isActive()&&frame.contentWindow===source)source.postMessage({type:'bored:f14-result',id:m.id,error:String(error?.message||'F-14 request failed')},ORIGIN);}
    finally{inflight--;}
  };
}
