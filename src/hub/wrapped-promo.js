// Bored Wrapped asks for one visit per account. A signed-in player sees a
// single dialog the first time they open the hub while Wrapped is open, and the
// account menu keeps a link afterwards. The window matches src/wrapped.html.
import { hasIdentity, getSession } from './backend.js';
import { readStored, writeStored } from './store.js';
import { openDialog, closeDialog } from './dom.js';

const OPEN_AT = Date.parse('2026-12-14T00:00:00-05:00');
const CLOSE_AT = Date.parse('2027-01-02T00:00:00-05:00');
const seenKey = id => 'bored.wrapped.promo.' + id;

export function wrappedOpen(now = Date.now()) {
  return now >= OPEN_AT && now < CLOSE_AT;
}

export function createWrappedPromo() {
  function initWrappedPromo() {
    const link = document.querySelector('#wrapped-nav');
    const dialog = document.querySelector('#wrapped-dialog');
    if (!dialog) return;
    const closeButton = document.querySelector('#wrapped-dialog-close');
    let shownFor = null;

    const accountId = () => hasIdentity() ? getSession()?.user?.id || '' : '';
    const markSeen = () => {
      const id = accountId();
      if (id) writeStored(seenKey(id), true);
    };
    const close = () => {
      markSeen();
      closeDialog(dialog);
    };
    if (closeButton) closeButton.onclick = close;
    // Esc closes the dialog through its own event, so the nudge is remembered
    // even when the player never presses the button.
    dialog.addEventListener('close', markSeen);

    function paint() {
      const id = accountId();
      if (link) link.hidden = !id || !wrappedOpen();
      if (!id || !wrappedOpen() || id === shownFor || readStored(seenKey(id), false)) return;
      // The boot screen covers the hub for its first moment.
      const boot = document.querySelector('#hub-loading');
      if ((boot && !boot.hidden) || document.hidden || dialog.open) return;
      shownFor = id;
      // Remembered as soon as it is shown, so opening Wrapped from the dialog
      // or closing the hub never brings it back.
      writeStored(seenKey(id), true);
      openDialog(dialog);
    }

    window.addEventListener('bored:identity', paint);
    // A hub opened in a background tab waits until it is actually looked at.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) paint(); });
    const boot = document.querySelector('#hub-loading');
    if (boot) new MutationObserver(paint).observe(boot, { attributes: true, attributeFilter: ['hidden'] });
    paint();
  }
  return { initWrappedPromo };
}
