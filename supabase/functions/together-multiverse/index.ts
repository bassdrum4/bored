import createModule from '../../../src/games/content/multiverse-chess/wasm/engine.js';
import { createMultiverseHandler } from './handler.js';
const bytes = await Deno.readFile(new URL('../../../src/games/content/multiverse-chess/wasm/engine.wasm', import.meta.url));
const compiled = await WebAssembly.compile(bytes);
const engine = await createModule({instantiateWasm(imports:WebAssembly.Imports,receive:(i:WebAssembly.Instance)=>void) {
  receive(new WebAssembly.Instance(compiled,imports)); return {};
}});
const url = Deno.env.get('SUPABASE_URL')!;
const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!;
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
async function api(path:string,token:string,key:string,body?:unknown) {
 const response=await fetch(url+path,{method:body===undefined?'GET':'POST',headers:{Authorization:token,apikey:key,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 let data:any=null;try{data=await response.json();}catch{}
 if(!response.ok||data===null){const error=new Error(data?.message||data?.msg||'Multiverse Chess is temporarily unavailable.') as Error & {status:number};error.status=response.ok?503:response.status;throw error;}
 return data;
}
Deno.serve(createMultiverseHandler({engine,
 authorize:(auth:string)=>api('/auth/v1/user',auth,anonKey),
 readMatch:(auth:string,id:string)=>api('/rest/v1/rpc/bt_rpc',auth,anonKey,{action:'match',args:{match_id:id}}),
 commitTurn:(turn:unknown)=>api('/rest/v1/rpc/bt_multiverse_commit','Bearer '+serviceKey,serviceKey,{turn})
}));
