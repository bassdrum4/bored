// One bounded document per match: one read on open, one update per accepted message.
const ROOT='https://firestore.googleapis.com/v1/projects/bored-arcade-live/databases/(default)/documents/matchChats/';
const KEY='AIzaSyDbe64hLQ2xEdZnfbis2qlsRCUYpfck76w';
export type Message={id:string;uid:string;handle:string;text:string;at:number};
export async function exchange(customToken:string){
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key='+KEY,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:customToken,returnSecureToken:true}),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('Firebase authentication unavailable');
 const value=await r.json();if(typeof value.idToken!=='string')throw Error('Invalid Firebase response');
 return value.idToken as string;
}
export async function readRoom(room:string,token:string){
 const r=await fetch(ROOT+room,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(8000)});
 if(r.status===404)return {messages:[] as Message[],version:null};
 if(!r.ok)throw Error('Firestore read unavailable');
 const d=await r.json();
 const messages=(d.fields?.messages?.arrayValue?.values||[]).map((v:any)=>{
  const f=v.mapValue.fields;
  return {id:f.id.stringValue,uid:f.uid.stringValue,handle:f.handle.stringValue,text:f.text.stringValue,at:Number(f.at.integerValue)};
 }) as Message[];
 if(typeof d.updateTime!=='string')throw Error('Invalid document');
 return {messages,version:d.updateTime as string};
}
export async function changeRoom(room:string,token:string,change:(messages:Message[])=>Message[]|null){
 for(let attempt=0;attempt<4;attempt++){
  const {messages,version}=await readRoom(room,token),next=change(messages);
  if(next===null)return false;
  const fields={messages:{arrayValue:{values:next.slice(-50).map(m=>({mapValue:{fields:{id:{stringValue:m.id},uid:{stringValue:m.uid},handle:{stringValue:m.handle},text:{stringValue:m.text},at:{integerValue:String(m.at)}}}}))}}};
  const params=new URLSearchParams(version?{'currentDocument.updateTime':version}:{'currentDocument.exists':'false'});
  const r=await fetch(ROOT+room+'?'+params,{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({fields}),signal:AbortSignal.timeout(8000)});
  if(r.ok)return true;
  if(![409,412].includes(r.status))throw Error('Firestore write unavailable');
 }
 throw Error('Chat is busy');
}
