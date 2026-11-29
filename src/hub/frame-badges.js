export function frameBadgeRuntime(initial) {
  let tiers = initial || {};
  const key = name => String(name || '').trim().toLowerCase();
  const labels = ['', 'Plus One', 'Enabler', 'Bad Influence'];
  function paint(el, name, fallback = 0) {
    if (!el || !name) return el;
    el.dataset.boredBadgeHandle = String(name);
    if (fallback) el.dataset.boredBadgeFallback = String(fallback);
    else delete el.dataset.boredBadgeFallback;
    const tier = Number(Object.hasOwn(tiers, key(name)) ? tiers[key(name)] : fallback);
    el.classList.remove('inv-name', 'inv-name-1', 'inv-name-2', 'inv-name-3');
    if (labels[tier]) {
      el.classList.add('inv-name', 'inv-name-' + tier);
      el.title = labels[tier];
      el.dataset.boredBadgeTitle = '1';
    } else if (el.dataset.boredBadgeTitle) {
      el.removeAttribute('title'); delete el.dataset.boredBadgeTitle;
    }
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
  window.__boredBadgeTier = name => Number(tiers[key(name)]) || 0;
  window.__boredBadge = paint;
  window.__boredMedals = tiers;
  window.addEventListener('message', event => {
    if (event.source !== parent || event.data?.type !== 'bored:medals') return;
    tiers = event.data.tiers || {};
    window.__boredMedals = tiers;
    document.querySelectorAll('[data-bored-badge-handle]').forEach(el => paint(el, el.dataset.boredBadgeHandle, 0));
  });
}

export function frameBadgeHead(tiers, base) {
  const url = new URL('./hub/name-badges.css', base).href.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const data = JSON.stringify(tiers).replace(/</g, '\u003c');
  // Append canonical styles after any legacy game styles have been parsed.
  return '<script>(' + frameBadgeRuntime.toString() + ')(' + data + ');document.addEventListener("DOMContentLoaded",()=>{const link=document.createElement("link");link.rel="stylesheet";link.href=' + JSON.stringify(url) + ';document.head.append(link)},{once:true});</' + 'script>';
}
