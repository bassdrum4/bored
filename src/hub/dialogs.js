// In-document dialogs work in sandboxed Google Sites embeds without allow-modals.
globalThis.installBoredDialogs = function installBoredDialogs() {
  if (globalThis.BoredDialogs) return;
  let tail = Promise.resolve(), active = false;
  function show(kind, message, initial = '') {
    const run = () => new Promise(resolve => {
      const previous = document.activeElement;
      const dialog = document.createElement('dialog');
      dialog.setAttribute('aria-label', String(message));
      dialog.className = 'bored-embed-dialog';
      const style = document.createElement('style');
      style.textContent = '.bored-embed-dialog::backdrop{background:rgba(0,0,0,.55)}';
      dialog.append(style);
      dialog.style.cssText = 'position:fixed;inset:0;margin:auto;box-sizing:border-box;width:min(92%,420px);max-width:92%;max-height:90%;overflow:auto;padding:22px;border:1px solid #b7afa0;border-radius:12px;background:#f5f2ea;color:#191713;font:16px/1.45 system-ui,sans-serif;text-align:left;box-shadow:0 14px 60px #0006;z-index:2147483647;user-select:text;';
      const form = document.createElement('form');
      form.style.cssText = 'display:flex;flex-direction:column;gap:16px;margin:0;';
      const label = document.createElement('label');
      label.style.cssText = 'display:block;white-space:pre-wrap;overflow-wrap:anywhere;color:inherit;font:inherit;';
      label.textContent = String(message);
      form.append(label);
      let input;
      if (kind === 'prompt') {
        input = document.createElement('input');
        input.type = 'text'; input.value = String(initial ?? '');
        input.setAttribute('aria-label', String(message));
        input.style.cssText = 'display:block;box-sizing:border-box;width:100%;padding:10px;border:1px solid #aaa;border-radius:6px;background:white;color:#191713;font:inherit;user-select:text;';
        form.append(input);
      }
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;';
      const button = (name, primary) => {
        const b = document.createElement('button'); b.type = primary ? 'submit' : 'button'; b.textContent = name;
        b.style.cssText = 'position:static;min-height:38px;padding:8px 16px;border:1px solid #8d8374;border-radius:6px;cursor:pointer;font:600 14px system-ui,sans-serif;' + (primary ? 'background:#29251e;color:white;' : 'background:white;color:#191713;');
        actions.append(b); return b;
      };
      const cancelValue = kind === 'prompt' ? null : false;
      const cancel = kind === 'alert' ? null : button('Cancel', false);
      const okay = button('OK', true);
      form.append(actions); dialog.append(form);
      let settled = false;
      const finish = value => {
        if (settled) return;
        settled = true; active = false;
        dialog.remove();
        if (previous?.isConnected) previous.focus({preventScroll:true});
        resolve(value);
      };
      cancel?.addEventListener('click', () => finish(cancelValue));
      okay.addEventListener('click', e => { e.preventDefault(); finish(input ? input.value : true); });
      form.addEventListener('submit', e => { e.preventDefault(); finish(input ? input.value : true); });
      dialog.addEventListener('cancel', e => { e.preventDefault(); finish(cancelValue); });
      dialog.addEventListener('close', () => finish(cancelValue));
      for (const event of ['keydown','keyup','keypress','pointerdown','pointerup','click']) {
        dialog.addEventListener(event, e => {
          e.stopPropagation();
          if (event === 'keydown' && e.key === 'Escape') { e.preventDefault(); finish(cancelValue); }
          if (event === 'keydown' && e.key === 'Enter' && e.target === input) { e.preventDefault(); finish(input.value); }
        });
      }
      document.body.append(dialog); active = true;
      try { dialog.showModal(); } catch { finish(cancelValue); return; }
      (input || cancel || okay).focus(); input?.select();
    });
    const result = tail.then(run);
    tail = result.catch(() => {});
    return result;
  }
  globalThis.BoredDialogs = Object.freeze({
    get active() { return active; },
    alert: message => show('alert', message),
    confirm: message => show('confirm', message),
    prompt: (message, initial) => show('prompt', message, initial)
  });
};
globalThis.installBoredDialogs();
