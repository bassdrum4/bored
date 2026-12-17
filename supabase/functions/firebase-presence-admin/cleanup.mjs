// Only delete provably expired timestamped leases or structurally dead records.
export const STALE_MS = 2 * 60 * 60_000;
const SESSION = /^t_([0-9a-z]{8,11})_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value,key) => object(value) && Object.hasOwn(value,key) ? value[key] : undefined;
export function sessionTime(sid) {
  const match = SESSION.exec(sid);
  if (!match) return null;
  const time = parseInt(match[1],36);
  return Number.isSafeInteger(time) && time >= 1577836800000 ? time : null;
}
export function planCleanup(snapshot,now=Date.now()) {
  if (snapshot !== null && !object(snapshot)) throw Error('Unexpected presence data; nothing was deleted.');
  const value = structuredClone(snapshot || {});
  let stale=0, inactive=0, orphanNames=0, unknown=0;
  for(const kind of ['accounts','guests']) {
    const bucket=own(value,kind);
    if(!object(bucket))continue;
    for(const [uid,sessions] of Object.entries(bucket)){
      if(!object(sessions))continue;
      for(const [sid,marker] of Object.entries(sessions)){
        const timestamp=sessionTime(sid);
        const optedOut=kind==='accounts'&&own(own(value,'preferences'),uid)===false;
        const expired=timestamp!==null&&timestamp<=now-STALE_MS;
        if(marker===false||optedOut||expired){
          if(expired&&marker===true&&!optedOut)stale++;else inactive++;
          delete sessions[sid];
        }else if(marker===true&&timestamp===null)unknown++;
      }
      if(!Object.keys(sessions).length)delete bucket[uid];
    }
    if(!Object.keys(bucket).length)delete value[kind];
  }
  const names=own(value,'names');
  if(object(names)){
    for(const [uid,entries] of Object.entries(names)){
      if(!object(entries))continue;
      for(const sid of Object.keys(entries)){
        if(own(own(own(value,'accounts'),uid),sid)!==true){delete entries[sid];orphanNames++;}
      }
      if(!Object.keys(entries).length)delete names[uid];
    }
    if(!Object.keys(names).length)delete value.names;
  }
  return {value:Object.keys(value).length?value:null, stale,inactive,orphanNames,unknown,total:stale+inactive+orphanNames};
}
