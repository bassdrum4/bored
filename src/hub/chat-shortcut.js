// Keep this function self-contained: its source is injected into packaged game documents.
export function isChatShortcut(event){
  return (event.ctrlKey||event.metaKey)&&!event.altKey&&!event.shiftKey&&String(event.key).toLowerCase()==='b';
}
