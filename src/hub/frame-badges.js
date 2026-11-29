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
