// Keep the read watermark independent of mention and moderation notifications.
export function chatUnread(markers,seen,ownAuthor=''){
  return markers.some(m=>Number.isFinite(m?.at)&&m.at>seen&&(!ownAuthor||m.author!==ownAuthor));
}
export function chatReadThrough(items,seen){
  for(const m of items)if(Number.isFinite(m?.at))seen=Math.max(seen,m.at);
  return seen;
}
