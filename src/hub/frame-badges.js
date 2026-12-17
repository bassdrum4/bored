import {BADGE_LOOKUP, collectibleNodes} from './badge-catalog.js';
export function frameBadgeRuntime(initial, initialStyles, initialCollectibles={}, catalog={}, nodes) {
  let tiers = initial || {};
  let styles = initialStyles || {};
  let equipped=initialCollectibles||{};
  const key = name => String(name || '').trim().toLowerCase();
  const labels = ['', 'Plus One', 'Enabler', 'Bad Influence'];
  // A personal style replaces the tier's drawing and name (src/hub/invites.js NAME_STYLES).
  const styleLabels = { penguin: 'Prof Penguin', bo: "Bo's Favourite", gold: 'Gold Supporter', detective: 'Red Thread', 'evan-glitch': 'Glitch', 'early-access': 'Early Access' };
  function paint(el, name, fallback = 0) {
    if (!el || !name) return el;
    el.dataset.boredBadgeHandle = String(name);
    if (fallback) el.dataset.boredBadgeFallback = String(fallback);
    else delete el.dataset.boredBadgeFallback;
    const tier = Number(Object.hasOwn(tiers, key(name)) ? tiers[key(name)] : fallback);
    el.classList.remove('inv-name', 'inv-name-1', 'inv-name-2', 'inv-name-3', 'inv-name-penguin', 'inv-name-bo', 'inv-name-gold', 'inv-name-detective', 'inv-name-evan-glitch', 'inv-name-early-access');
    const style = Object.hasOwn(styleLabels, styles[key(name)]) ? styles[key(name)] : '';
    if (style || labels[tier]) {
      el.classList.add('inv-name', 'inv-name-' + (style || tier));
      el.title = style ? styleLabels[style] : labels[tier];
      el.dataset.boredBadgeTitle = '1';
    } else if (el.dataset.boredBadgeTitle) {
      el.removeAttribute('title'); delete el.dataset.boredBadgeTitle;
    }
    el.querySelectorAll(':scope > .bored-collectible-set').forEach(node=>node.remove());
    if(nodes&&equipped[key(name)]?.length)el.append(nodes(document,equipped[key(name)],catalog));
    return el;
  }
  // Use only names supplied by an account-aware game, not arbitrary page text.
  window.__boredBadgeText = (el, text, names) => {
    const value = String(text || '');
    const sorted = [...new Set((names || []).filter(Boolean))].sort((a,b)=>b.length-a.length);
    const nodes = [];
    let start = 0, i = 0;
    const word = c => /[\p{L}\p{N}_]/u.test(c || '');
    while(i < value.length) {
      const name = sorted.find(n => value.slice(i,i+n.length).toLowerCase() === n.toLowerCase() && !word(value[i-1]) && !word(value[i+n.length]));
      if(!name){i++;continue;}
      nodes.push(value.slice(start,i));
      const span=document.createElement('span');span.textContent=value.slice(i,i+name.length);nodes.push(paint(span,name));
      i+=name.length;start=i;
    }
    nodes.push(value.slice(start));el.replaceChildren(...nodes);return el;
  };
  window.__boredBadgeHtml = (text, name) => {
    const span=document.createElement('span');span.textContent=String(text || '');
    return name ? paint(span,name).outerHTML : span.innerHTML;
  };
  function journey(event){
    if(event.type==='keydown'&&!['Enter',' '].includes(event.key))return;
    if(!event.target?.closest?.('[data-badge-id="traveling-badge"]'))return;
    event.preventDefault();event.stopPropagation();parent.postMessage({type:'bored:traveling-badge'},'*');
  }
  document.addEventListener('click',journey,true);document.addEventListener('keydown',journey,true);
  window.__boredBadgeTier = name => Number(tiers[key(name)]) || 0;
  window.__boredBadge = paint;
  window.__boredMedals = tiers;
  window.__boredMedalStyles = styles;
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'bored:medals') return;
    tiers = event.data.tiers || {};
    styles = event.data.styles || {};
    equipped = event.data.collectibles || {};
    window.__boredMedals = tiers;
    window.__boredMedalStyles = styles;
    document.querySelectorAll('[data-bored-badge-handle]').forEach(el => paint(el, el.dataset.boredBadgeHandle, 0));
  });
}

export function frameBadgeHead(tiers, base, styles = {}, equipped = {}) {
  const url = new URL('./hub/name-badges.css?v=9', base).href.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = JSON.stringify(tiers).replace(/</g, '\\u003c');
  const styleData = JSON.stringify(styles).replace(/</g, '\\u003c');
  const safe=value=>JSON.stringify(value).replace(/</g,'\\u003c');
  // Append canonical styles after any legacy game styles have been parsed.
  return '<script>(' + frameBadgeRuntime.toString() + ')(' + data + ',' + styleData + ',' + safe(equipped) + ',' + safe(BADGE_LOOKUP) + ',' + collectibleNodes.toString() + ');document.addEventListener("DOMContentLoaded",()=>{const link=document.createElement("link");link.rel="stylesheet";link.href=' + JSON.stringify(url) + ';document.head.append(link)},{once:true});</' + 'script>';
}
