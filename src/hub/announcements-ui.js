import { request, freshSession, getSession, hasIdentity, ANON_TOKEN } from './backend.js';
import { readStored, writeStored } from './store.js';

export function createAnnouncementsUI({ track = () => {} } = {}) {
  const $ = id => document.getElementById(id);
  const make = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const guestKey = 'bored.announcements.guestReads';
  const stored = readStored(guestKey, []);
  const guestReads = new Set(Array.isArray(stored) ? stored : []);
  // A poll vote needs something durable to count it once. A guest has no
  // account, so this browser keeps a random id, plus the choices it already
  // sent so the card shows its own vote again after a reload.
  const guestIdKey = 'bored.announcements.guestId';
  const guestVoteKey = 'bored.announcements.guestVotes';
  const GUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function guestId() {
    const saved = readStored(guestIdKey, '');
    if (typeof saved === 'string' && GUEST_ID.test(saved)) return saved;
    const c = globalThis.crypto;
    let id;
    if (c?.randomUUID) id = c.randomUUID();
    else {
      const bytes = new Uint8Array(16);
      if (c?.getRandomValues) c.getRandomValues(bytes);
      else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      const hex = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
      id = hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
        hex.slice(16, 20) + '-' + hex.slice(20);
    }
    writeStored(guestIdKey, id);
    return id;
  }
  function guestVotes() {
    const saved = readStored(guestVoteKey, {});
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
  }
  const WRITE_IN = 'Other (write-in)';
  function rememberGuestVote(id, choice, answer) {
    const saved = guestVotes();
    if (choice) saved[id] = answer ? { choice, answer } : choice;
    else delete saved[id];
    writeStored(guestVoteKey, saved);
  }
  let entries = [], accountReads = new Set(), generation = 0, refreshedAt = 0;
  let personalLoadedFor = null, publicFlight = null;
  const publicKey = "bored.announcements.public.v1";
  const PUBLIC_TTL = 300000;
  function visibleNow(item) {
    return item?.active && Date.parse(item.published_at) <= Date.now() && (!item.expires_at || Date.parse(item.expires_at) > Date.now());
  }
  function announcementPath(filter) {
    const now = encodeURIComponent(new Date().toISOString());
    return "/rest/v1/announcements?select=id,title,body,kind,options,audience,recipient_id,priority,link_url,active,created_at,published_at,expires_at"
      + "&active=eq.true&published_at=lte." + now + "&or=(expires_at.is.null,expires_at.gt." + now + ")"
      + filter + "&order=created_at.desc&limit=100";
  }
  async function publicMessages() {
    const cached = readStored(publicKey, null);
    if (cached && Array.isArray(cached.items) && Date.now() - cached.at >= 0 && Date.now() - cached.at < PUBLIC_TTL)
      return cached.items.filter(item => item.audience === "everyone" && visibleNow(item));
    if (publicFlight) return publicFlight;
    const job = (async () => {
      const rows = await request(announcementPath("&audience=eq.everyone"), { token: ANON_TOKEN });
      const items = (Array.isArray(rows) ? rows : []).filter(item => item.audience === "everyone" && visibleNow(item));
      writeStored(publicKey, { at: Date.now(), items });
      return items;
    })();
    publicFlight = job;
    try { return await job; } finally { if (publicFlight === job) publicFlight = null; }
  }
  const seenBannerImpressions = new Set();
  // announcement id -> { choice } or { answer }. One row per account, so this
  // is also how the card knows whether the poll was already answered.
  const myResponses = new Map();
  // announcement id -> Map(option -> votes), for polls this player answered.
  const pollTallies = new Map();
  let identity = hasIdentity() ? getSession()?.user?.id : null;
  const current = () => hasIdentity() ? getSession()?.user?.id : null;
  const read = item => (identity ? accountReads : guestReads).has(item.id);
  const pollOptions = item => Array.isArray(item.options)
    ? item.options.filter(option => typeof option === 'string' && option) : [];
  const answerKind = item => item.kind === 'poll' || item.kind === 'question' ? item.kind : 'message';

  function pollList(item, mine) {
    const list = make('div', undefined, 'announcement-poll');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Poll answers');
    for (const option of pollOptions(item)) {
      const button = make('button', option, 'announcement-option');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(mine?.choice === option));
      list.append(button);
    }
    return list;
  }
  function pollTally(item, mine) {
    const counts = pollTallies.get(item.id) || new Map();
    const total = pollOptions(item).reduce((sum, option) => sum + (counts.get(option) || 0), 0);
    const box = make('div', undefined, 'announcement-tally');
    box.setAttribute('aria-label', 'Poll results');
    for (const option of pollOptions(item)) {
      const votes = counts.get(option) || 0;
      const row = make('p', undefined, 'announcement-result' + (mine?.choice === option ? ' announcement-chosen' : ''));
      row.append(make('span', option, 'announcement-result-label'));
      row.append(make('span', votes + (votes === 1 ? ' vote' : ' votes') +
        (total ? ' · ' + Math.round(votes / total * 100) + '%' : ''), 'announcement-result-value'));
      box.append(row);
    }
    return box;
  }

  // Poll choices and written answers sit in the card itself, in the banner and
  // in the dialog, so answering never needs the "Read more" detour. Anyone can
  // vote in a poll; a written answer still needs an account.
  function responseForm(item) {
    if (answerKind(item) === 'message') return null;
    const form = make('form', undefined, 'announcement-response');
    form.setAttribute('aria-label', 'Answer: ' + item.title);
    const status = make('p', undefined, 'announcement-response-status');
    status.setAttribute('role', 'status');
    const mine = myResponses.get(item.id);

    if (answerKind(item) === 'poll') {
      const list = pollList(item, mine);
      const open = pollOptions(item).includes(WRITE_IN);
      let editor = null;
      if (open) {
        editor = make('div', undefined, 'announcement-response');
        editor.hidden = mine?.choice !== WRITE_IN;
        const label = make('label', 'Your other answer (visible to admins only)', 'announcement-response-label');
        const input = make('textarea');
        input.rows = 2;
        input.maxLength = 1000;
        input.placeholder = 'Type your answer…';
        input.value = mine?.choice === WRITE_IN ? mine.answer || '' : '';
        label.append(input);
        const send = make('button', mine?.choice === WRITE_IN ? 'Update vote' : 'Submit vote', 'announcement-submit');
        send.type = 'submit';
        editor.append(label, send);
        form.onsubmit = async event => {
          event.preventDefault();
          if (editor.hidden || send.disabled) return;
          const answer = input.value.trim();
          if (!answer) { status.textContent = 'Write an answer first.'; return; }
          const buttons = [...list.querySelectorAll('button'), send];
          buttons.forEach(button => button.disabled = true);
          if (!(await respond(item, { choice: WRITE_IN, answer }, status))) buttons.forEach(button => button.disabled = false);
        };
      }
      form.append(wirePoll(item, list, status, editor));
      if (editor) form.append(editor);
      if (mine) form.append(pollTally(item, mine));
      form.append(status);
      return form;
    }

    if (!identity) {
      form.append(make('p', 'Sign in to answer this question.', 'announcement-response-hint'));
      return form;
    }

    const label = make('label', 'Your answer', 'announcement-response-label');
    const box = make('textarea');
    box.rows = 3;
    box.maxLength = 1000;
    box.placeholder = 'Type your answer…';
    box.value = mine?.answer || '';
    label.append(box);
    const send = make('button', mine ? 'Update answer' : 'Send answer', 'announcement-submit');
    send.type = 'submit';
    form.append(label, send, status);
    form.onsubmit = event => {
      event.preventDefault();
      const text = box.value.trim();
      if (!text) {
        status.textContent = 'Write an answer first.';
        return;
      }
      send.disabled = true;
      void respond(item, { answer: text }, status).then(ok => { if (!ok) send.disabled = false; });
    };
    return form;
  }
  function wirePoll(item, list, status, editor) {
    const buttons = [...list.querySelectorAll('button')];
    for (const button of buttons) {
      button.onclick = async () => {
        if (button.disabled) return;
        if (button.textContent === WRITE_IN && editor) {
          editor.hidden = false;
          editor.querySelector('textarea').focus();
          reserveBannerSpace($('announcement-banner'));
          return;
        }
        const controls = [...buttons, ...(editor ? editor.querySelectorAll('button') : [])];
        for (const other of controls) other.disabled = true;
        if (!(await respond(item, { choice: button.textContent }, status))) {
          for (const other of controls) other.disabled = false;
        }
      };
    }
    return list;
  }

  function card(item, banner = false) {
    const kind = answerKind(item);
    const article = make('article', undefined, 'announcement-card' + (item.priority === 'important' ? ' announcement-important' : ''));
    if (banner) article.append(make('p', 'FROM BORED / NEW ' +
      (kind === 'poll' ? 'POLL' : kind === 'question' ? 'QUESTION' : 'MESSAGE'), 'announcement-eyebrow'));
    article.append(make('h3', item.title), make('p', item.body, 'announcement-body'));
    const form = responseForm(item);
    if (form) article.append(form);
    const actions = make('div', undefined, 'announcement-actions');
    if (item.link_url && /^#[a-z0-9][a-z0-9-]{0,49}$/.test(item.link_url)) {
      const link = make('a', 'Play →');
      link.href = item.link_url;
      link.onclick = () => {
        track('announcement_click', { surface: 'announcement', action: 'click', announcement_id: item.id });
        if ($('announcement-dialog').open) $('announcement-dialog').close();
      };
      actions.append(link);
    }
    if (banner) {
      const details = make('button', 'Read more');
      details.type = 'button';
      details.onclick = () => $('announcement-dialog').showModal();
      actions.append(details);
    }
    if (!read(item)) {
      const dismiss = make('button', banner ? '×' : 'Mark read',
        banner ? 'announcement-dismiss' : '');
      dismiss.type = 'button';
      if (banner) {
        dismiss.setAttribute('aria-label', 'Dismiss announcement: ' + item.title);
        dismiss.title = 'Dismiss announcement';
      }
      dismiss.onclick = () => void acknowledge(item);
      if (banner) article.append(dismiss);
      else actions.append(dismiss);
    }
    if (actions.childNodes.length) article.append(actions);
    return article;
  }
  function render() {
    const now = Date.now();
    const visible = entries.filter(e => e.active && Date.parse(e.published_at) <= now &&
      (!e.expires_at || Date.parse(e.expires_at) > now) &&
      (e.audience === 'everyone' || (identity && (e.audience === 'registered' || e.recipient_id === identity))));
    const unread = visible.filter(e => !read(e));
    const count = $('announcement-count');
    count.hidden = !unread.length;
    count.textContent = unread.length > 9 ? '9+' : String(unread.length);
    $('announcement-toggle').setAttribute('aria-label', unread.length ? unread.length + ' unread announcements' : 'Announcements');
    // The boot screen covers the hub for its first moment. A banner drawn under
    // it can be neither read nor clicked, so it waits until the shell is up.
    const boot = $('hub-loading');
    const booting = Boolean(boot && !boot.hidden);
    const banner = $('announcement-banner');
    banner.replaceChildren(...(booting ? [] : unread.slice(0, 1).map(e => card(e, true))));
    banner.hidden = booting || !unread.length;
    reserveBannerSpace(banner);
    if (!booting && !document.hidden && unread.length && !seenBannerImpressions.has(unread[0].id)) {
      seenBannerImpressions.add(unread[0].id);
      track('announcement_impression', { surface: 'announcement', announcement_id: unread[0].id });
    }
    const list = $('announcement-list');
    list.replaceChildren(...visible.map(e => card(e)));
    if (!visible.length) list.append(make('p', 'No announcements right now.'));
  }
  // The banner is a fixed overlay. Now that it carries answers it can grow past
  // the start of the page, so hold its height open above the hub instead of
  // letting it sit on the header and swallow clicks meant for the nav.
  function reserveBannerSpace(banner) {
    const root = document.documentElement;
    if (banner.hidden) {
      root.style.removeProperty('--announcement-space');
      return;
    }
    // The player hides the banner without unmounting it: keep the space the
    // page already has rather than collapsing it under the game.
    if (!banner.offsetHeight) return;
    // 12px above the banner and 12px under it, kept to at most one screen.
    const space = Math.min(banner.offsetHeight + 24, Math.max(0, window.innerHeight - 16));
    root.style.setProperty('--announcement-space', space + 'px');
  }

  async function acknowledge(item) {
    if (read(item)) return;
    const who = current();
    if (!who) {
      guestReads.add(item.id);
      writeStored(guestKey, [...guestReads].slice(-200));
      render();
      return;
    }
    accountReads.add(item.id);
    render();
    try {
      if (!(await freshSession()) || current() !== who) throw Error('Session changed.');
      await request('/rest/v1/announcement_reads?on_conflict=announcement_id,user_id', {
        method: 'POST', body: { announcement_id: item.id, user_id: who },
        prefer: 'resolution=ignore-duplicates,return=minimal'
      });
    } catch {
      if (current() === who) {
        accountReads.delete(item.id);
        $('announcement-status').textContent = 'Could not mark this announcement as read.';
        render();
      }
    }
  }

  // The tally is aggregate only: the function behind it never exposes who
  // chose what, and open-ended answers stay between the player and the admins.
  async function loadTally(id) {
    const who = current();
    try {
      const rows = await request('/rest/v1/rpc/announcement_results', {
        method: 'POST', body: { p_announcement: id }
      });
      if (current() !== who || !Array.isArray(rows)) return;
      pollTallies.set(id, new Map(rows.map(row => [row.choice, Number(row.votes) || 0])));
      render();
    } catch {}
  }

  async function respond(item, payload, status) {
    const who = current();
    // A guest's poll vote carries this browser's id; a written answer needs an
    // account, so it never gets one.
    const guest = who || !payload.choice ? null : guestId();
    if (!who && !guest) {
      status.textContent = 'Sign in to answer.';
      return false;
    }
    status.textContent = 'Sending…';
    try {
      if (who && (!(await freshSession()) || current() !== who)) throw Error('Session changed.');
      const result = await request('/rest/v1/rpc/respond_to_announcement', {
        method: 'POST',
        body: {
          p_announcement: item.id,
          p_choice: payload.choice || null,
          p_answer: payload.answer || null,
          p_guest: guest
        }
      });
      if (current() !== who) return false;
      const choice = result?.choice || payload.choice || null;
      myResponses.set(item.id, {
        choice,
        answer: result?.answer || payload.answer || null
      });
      if (guest) rememberGuestVote(item.id, choice, payload.answer);
      if (payload.choice) await loadTally(item.id);
      await acknowledge(item);
      render();
      $('announcement-status').textContent = payload.choice ? 'Vote recorded.' : 'Answer sent.';
      return true;
    } catch (error) {
      if (current() !== who) return false;
      status.textContent = error?.message || 'Could not send that answer.';
      return false;
    }
  }

  // Coming back to the tab is not a reason to re-read the list: coalesce focus
  // refreshes so tabbing in and out cannot spend a request each time.
  async function refresh({ force = false } = {}) {
    if (!force && Date.now() - refreshedAt < (current() ? 120000 : PUBLIC_TTL)) return;
    refreshedAt = Date.now();
    const seq = ++generation, who = current();
    try {
      if (who && !(await freshSession())) throw Error('Session expired');
      // Only what the banner can show: live, already published, not expired. The
      // card applies the same three rules, so drafts and old announcements no
      // longer travel with every load.
      const loadPersonal = Boolean(who && personalLoadedFor !== who);
      const [messages, privateMessages, receipts, answers] = await Promise.all([
        publicMessages(),
        who ? request(announcementPath('&audience=neq.everyone')).then(rows =>
          (Array.isArray(rows) ? rows : []).filter(item => visibleNow(item) && (item.audience === 'registered' || item.recipient_id === who))) : Promise.resolve([]),
        loadPersonal ? request('/rest/v1/announcement_reads?select=announcement_id&user_id=eq.' + encodeURIComponent(who) + '&limit=1000') : Promise.resolve([]),
        loadPersonal ? request('/rest/v1/announcement_responses?select=announcement_id,choice,answer&user_id=eq.' + encodeURIComponent(who) + '&limit=200') : Promise.resolve([])
      ]);
      if (seq !== generation || current() !== who) return;
      entries = [...new Map([...messages, ...privateMessages].map(item => [item.id, item])).values()]
        .sort((a,b) => String(b.created_at).localeCompare(String(a.created_at)));
      if (loadPersonal) {
        for (const row of receipts || []) if (row?.announcement_id) accountReads.add(row.announcement_id);
        for (const row of answers || []) {
          if (row?.announcement_id && !myResponses.has(row.announcement_id)) myResponses.set(row.announcement_id, { choice: row.choice, answer: row.answer });
        }
        personalLoadedFor = who;
      } else if (!who) {
        for (const [id, vote] of Object.entries(guestVotes())) myResponses.set(id, typeof vote === 'string' ? { choice: vote } : vote);
      }
      $('announcement-status').textContent = '';
      render();
      // Answered polls show their tally, loaded lazily so the first paint is
      // never held up by a request per poll.
      for (const item of entries) {
        if (item.kind === 'poll' && myResponses.get(item.id)?.choice && !pollTallies.has(item.id)) void loadTally(item.id);
      }
    } catch {
      if (seq !== generation || current() !== who) return;
      entries = entries.filter(visibleNow);
      refreshedAt = 0;
      $('announcement-status').textContent = 'Announcements are unavailable right now.';
      render();
    }
  }
  function initAnnouncements() {
    $('announcement-toggle').onclick = () => {
      render();
      $('announcement-dialog').showModal();
    };
    $('announcement-close').onclick = () => $('announcement-dialog').close();
    window.addEventListener('bored:identity', () => {
      const next = current();
      if (identity === next) return;
      identity = next;
      personalLoadedFor = null;
      entries = [];
      accountReads.clear();
      myResponses.clear();
      pollTallies.clear();
      render();
      void refresh({ force: true });
    });
    // The shell hides its boot screen by setting `hidden`; the banner it was
    // covering takes its place then.
    const boot = $('hub-loading');
    if (boot) new MutationObserver(() => render()).observe(boot, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
    setInterval(() => { if (!document.hidden) void refresh(); }, 120000);
    void refresh({ force: true });
  }
  return { initAnnouncements };
}
