// Story Shelf test mode: open story-shelf.html?demo straight from the dev server.
//
// This stands in for the hub's bridge with an in-memory shelf that follows the
// same rules as the database functions (drafts, tags, kudos once, bookmarks,
// hits once a day, comments with one level of replies, chapters stored in rows
// and stitched on read). Nothing leaves the page and nothing is kept after a
// reload. Add &guest to read signed out.
//
// Seeded with a ~300,000-word work in one chapter, a work that looks like an old
// auto-cut "Part 1 / Part 2" story, a handful of tagged works for the filters and
// enough filler to fill three pages.
(function () {
  'use strict';
  var ROW = 200000;
  var guest = /[?&]guest\b/.test(location.search);
  var ME = 'me', handles = { me: 'DemoWriter', a: 'Inkwell', b: 'PaperMoth', c: 'QuietOwl', d: 'Lanternfish' };
  // Mutes and blocks. QuietOwl has blocked DemoWriter (try commenting with &notmod).
  var filters = { tags: [], authors: [], blocked: [] }, blocksMe = ['c'];
  function handleKey(name) {
    var n = String(name || '').trim().toLowerCase();
    return Object.keys(handles).filter(function (k) { return handles[k].toLowerCase() === n; })[0] || null;
  }
  // Test mode: DemoWriter is a shelf mod unless &notmod; &muted shows a mute.
  var MOD = !guest && !/[?&]notmod\b/.test(location.search);
  var mods = [{ handle: 'PenguinV360', protected: true, admin: false, by: null, at: Date.now() - 864e5 * 30 }, { handle: 'DemoWriter', protected: false, admin: false, by: 'PenguinV360', at: Date.now() - 864e5 * 3 }];
  var reports = [], modLog = [], mutes = [], warnings = [], modId = 0;
  if (/[?&]muted\b/.test(location.search)) mutes.push({ handle: 'DemoWriter', until: Date.now() + 864e5, reason: 'Testing the mute banner', by: 'PenguinV360', at: Date.now() });
  // Rate limits, as the SQL has them: 5 new works a day, 30 chapters and 20 comments an hour. Mods skip.
  var posts = { work: [], chapter: [], comment: [] };
  var LIMITS = { work: [5, 864e5, 'You can start 5 new works a day. Try again tomorrow.'],
    chapter: [30, 36e5, 'You can add 30 chapters an hour. Wait a bit, then post the rest.'], comment: [20, 36e5, 'You can post 20 comments an hour. Wait a bit, then try again.'] };
  function limit(kind) {
    if (MOD && !/[?&]limits\b/.test(location.search)) return;
    var l = LIMITS[kind], t = Date.now();
    posts[kind] = posts[kind].filter(function (at) { return at > t - l[1]; });
    if (posts[kind].length >= l[0]) throw new Error(l[2]);
    posts[kind].push(t);
  }
  function banned() { var m = mutedMe(); return m ? new Error('A moderator stopped you posting on Story Shelf' + (m.reason ? '. Reason: ' + m.reason : '.') + ' You can still read.') : null; }
  // Author pages: bios, follows, and a few buddies from the Poké Center (QuietOwl has none).
  var bios = { a: 'I write slow, cold books about boats.', b: 'Letters, lighthouses, and very soft endings.' }, follows = { b: true };
  var BUDDIES = { Inkwell: [25, false], PaperMoth: [133, true], DemoWriter: [7, false], Lanternfish: [170, false] };
  // The inbox: in the real shelf the database writes these. Test mode seeds a few.
  var inboxSeed = null;
  function inboxRows() {
    if (inboxSeed) return inboxSeed;
    var lantern = works.filter(function (w) { return w.title === 'Lanterns, Again'; })[0];
    var ferry = works.filter(function (w) { return w.title === 'Notes From the Night Ferry'; })[0];
    var book = works.filter(function (w) { return w.title === 'Book 1'; })[0];
    var n = 0, t = Date.now();
    lantern.invites = [ME];
    works.filter(function (w) { return w.title === 'Book 2'; })[0].co = ['c'];
    inboxSeed = [
      { kind: 'chapter', work: lantern.id, chapter: chapters[lantern.id][1].id, actor: 'PaperMoth', title: lantern.title, detail: 'Chapter 2: Thaw', at: t - 36e5 },
      { kind: 'comment', work: ferry.id, chapter: null, actor: 'QuietOwl', title: ferry.title, detail: 'The mid-channel one got me.', at: t - 72e5 },
      { kind: 'reply', work: lantern.id, chapter: null, actor: 'PaperMoth', title: lantern.title, detail: 'Thank you! Part three is coming.', at: t - 864e5 },
      { kind: 'kudos', work: book.id, chapter: null, actor: null, title: book.title, detail: '10', at: t - 2 * 864e5, read: true },
      { kind: 'work', work: lantern.id, chapter: null, actor: 'PaperMoth', title: lantern.title, detail: '', at: t - 3 * 864e5, read: true },
      { kind: 'invite', work: lantern.id, chapter: null, actor: 'PaperMoth', title: lantern.title, detail: '', at: t - 18e5, open: true },
      { kind: 'mod', work: ferry.id, chapter: null, actor: null, title: ferry.title, detail: 'locked comments on the work', at: t - 4 * 864e5, read: true }
    ].map(function (i) { return Object.assign({ id: 100 - (++n), read: false, comment: null }, i); });
    return inboxSeed;
  }
  function logMod(action, target, work, detail) { modLog.unshift({ id: ++modId, mod: handles.me, action: action, target: target, work: work || null, detail: detail || '', at: Date.now() }); }
  function modOnly() { if (!MOD) throw new Error('Only shelf moderators can do that.'); }
  function mutedMe() { var m = mutes.filter(function (x) { return x.handle === handles.me && (!x.until || x.until > Date.now()); })[0]; return m || null; }
  var now = Date.now(), day = 86400000;
  var works = [], chapters = {}, rows = {}, tags = [], workTags = {}, kudos = {}, bookmarks = {}, subs = {}, hits = {}, progress = {}, comments = [];
  var seq = 0;
  function id() { seq++; return '00000000-0000-4000-8000-' + String(seq).padStart(12, '0'); }

  // Deterministic filler prose, so the long work is the same on every load.
  var seed = 7;
  function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
  var WORDS = ('the a of and to in was she he it that her his with for on as had at by from they not but this were said ' +
    'river lantern harbour road north winter salt quiet window letter boat stone light morning glass rope ' +
    'remembered walked carried folded answered waited turned watched counted listened opened closed ' +
    'slowly again almost already never softly finally carefully suddenly').split(' ');
  function sentence() {
    var n = 6 + Math.floor(rnd() * 14), out = [];
    for (var i = 0; i < n; i++) out.push(WORDS[Math.floor(rnd() * WORDS.length)]);
    if (rnd() < 0.12) out[2] = '*' + out[2] + '*';
    var s = out.join(' ');
    return s[0].toUpperCase() + s.slice(1) + (rnd() < 0.1 ? '?' : '.');
  }
  function prose(words) {
    var out = [], count = 0;
    while (count < words) {
      var para = [], n = 2 + Math.floor(rnd() * 6);
      for (var i = 0; i < n; i++) { var s = sentence(); para.push(s); count += s.split(' ').length; }
      out.push(rnd() < 0.15 ? '"' + para.join(' ') + '"' : para.join(' '));
      if (rnd() < 0.01) out.push('* * *');
    }
    return out.join('\n\n');
  }
  function countWords(text) { var m = String(text).match(/\S+/g); return m ? m.length : 0; }

  function tagFor(type, name) {
    var key = name.toLowerCase().replace(/\s+/g, ' ').trim();
    var t = tags.filter(function (x) { return x.type === type && x.key === key; })[0];
    if (!t) { t = { id: tags.length + 1, type: type, name: name.replace(/\s+/g, ' ').trim(), key: key, uses: 0 }; tags.push(t); }
    return t;
  }
  function recountTags() {
    tags.forEach(function (t) { t.uses = 0; });
    works.forEach(function (w) { if (w.published) (workTags[w.id] || []).forEach(function (tid) { tags[tid - 1].uses++; }); });
  }
  function setTags(w, byType) {
    var list = [];
    ['fandom', 'relationship', 'character', 'freeform'].forEach(function (type) {
      (byType[type] || []).forEach(function (name) { if (String(name).trim()) { var t = tagFor(type, String(name)); if (list.indexOf(t.id) < 0) list.push(t.id); } });
    });
    workTags[w.id] = list;
  }
  function putChapter(w, c, text) {
    var pieces = [];
    for (var at = 0; at < text.length; at += ROW) pieces.push(text.slice(at, at + ROW));
    rows[c.id] = pieces;
    c.words = countWords(text);
    c.chars = text.length;
  }
  function recount(w) {
    var list = (chapters[w.id] || []).filter(function (c) { return c.published; });
    w.words = list.reduce(function (n, c) { return n + c.words; }, 0);
    w.chapter_count = list.length;
  }

  function addWork(o) {
    var w = Object.assign({ id: id(), author: 'a', summary: '', notes_start: '', notes_end: '', rating: 'General', warnings: [], categories: [],
      language: 'English', complete: false, expected: null, series: null, series_position: null, published: true, posted: now - day * 30,
      updated: now - day * 2, kudos: 0, bookmarks: 0, hits: 0, comments: 0, words: 0, chapter_count: 0 }, o.work);
    works.push(w);
    chapters[w.id] = [];
    setTags(w, o.tags || {});
    (o.chapters || []).forEach(function (c, i) {
      var ch = { id: id(), position: i + 1, title: c.title || '', summary: c.summary || '', notes_start: c.notes_start || '', notes_end: c.notes_end || '', published: c.published !== false, posted: w.posted };
      chapters[w.id].push(ch);
      putChapter(w, ch, c.body);
    });
    recount(w);
    return w;
  }

  var long = addWork({
    work: { title: 'The Long Road North', author: 'a', rating: 'Teen', warnings: ['Sad themes'], categories: ['Gen'],
      complete: true, summary: 'A ferry pilot, a winter that will not end, and a letter that arrives forty years late.\n\nA whole book in one chapter, for testing.',
      notes_start: 'This is the test-mode book: about 300,000 words in a single chapter. It should read with no breaks.', kudos: 212, bookmarks: 40, hits: 5400, posted: now - day * 200, updated: now - day * 40 },
    tags: { fandom: ['Original Work'], character: ['Ada Strand', 'The Ferryman'], freeform: ['Slow Burn', 'Found Family', 'Winter', 'Long Book'] },
    chapters: [{ title: '', body: '# The Long Road North\n\n' + prose(300000) + '\n\nThe end.' }]
  });
  addWork({
    work: { title: 'Lanterns Over the Harbour', author: 'b', rating: 'General', warnings: [], categories: ['Romance'],
      complete: true, summary: 'Two lighthouse keepers trade letters across the bay for a year.', kudos: 88, bookmarks: 12, hits: 1300, updated: now - day * 5,
      series: { title: 'Harbour Lights' }, series_position: 1, notes_end: 'Thanks for reading! Part two is in the series.' },
    tags: { fandom: ['Original Work'], relationship: ['Mara/Ines'], character: ['Mara', 'Ines'], freeform: ['Fluff', 'Epistolary', 'Found Family'] },
    chapters: [1, 2, 3, 4, 5].map(function (n) { return { title: ['Spring', 'The Storm', 'Letters', 'The Ferry', 'Light'][n - 1], body: prose(2200 + n * 300), notes_start: n === 1 ? 'Chapter notes live here.' : '' }; })
  });
  addWork({
    work: { title: 'Lanterns, Again', author: 'b', rating: 'General', warnings: [], categories: ['Romance'],
      summary: 'The bay freezes. The letters keep coming.', expected: 4, kudos: 20, hits: 300, updated: now - day * 1,
      series: { title: 'Harbour Lights' }, series_position: 2 },
    tags: { fandom: ['Original Work'], relationship: ['Mara/Ines'], freeform: ['Fluff', 'Winter'] },
    chapters: [{ title: 'Ice', body: prose(1800) }, { title: 'Thaw', body: prose(1600) }]
  });
  addWork({
    work: { title: 'Dust Roads', author: 'c', rating: 'Teen', warnings: ['Character death', 'Mild violence'], categories: ['Gen', 'Multi'],
      language: 'Español', summary: 'Tres hermanos cruzan el desierto. No todos llegan.', kudos: 41, bookmarks: 9, hits: 900, updated: now - day * 9 },
    tags: { fandom: ['Original Work'], relationship: ['Tomás/Rafa'], freeform: ['Angst', 'Desert', 'Found Family'] },
    chapters: [{ title: 'Uno', body: prose(4000) }, { title: 'Dos', body: prose(3800) }]
  });
  addWork({
    work: { title: 'Small Hours', author: 'd', rating: 'General', warnings: [], categories: ['Romance'],
      summary: 'A night-shift baker and the man who keeps buying the burnt loaves.', complete: true, kudos: 140, bookmarks: 30, hits: 2100, updated: now - day * 60 },
    tags: { fandom: ['Bakery AU'], relationship: ['Theo/Sam'], freeform: ['Fluff', 'Insomnia', 'Coffee Shop'] },
    chapters: [{ title: '', body: prose(6500) }]
  });
  // What an old story looks like after the migration: its auto-cut parts are
  // still chapters, untouched, with no tags or rating.
  addWork({
    work: { title: 'Old Book (from before the update)', author: 'c', complete: true, summary: 'Posted on the old shelf, where long pastes were cut into parts.', comments: 1, posted: now - day * 3, updated: now - day * 3 },
    chapters: [{ title: 'Part 1', body: prose(9000) }, { title: 'Part 2', body: prose(5000) }]
  });
  var draft = addWork({
    work: { title: 'Untitled Thing I Am Writing', author: ME, published: false, posted: null, summary: 'Only I can see this.', updated: now - day / 2 },
    tags: { fandom: ['Original Work'], freeform: ['Work In Progress'] },
    chapters: [{ title: 'Opening', body: prose(1200) }]
  });
  var mine = addWork({
    work: { title: 'Notes From the Night Ferry', author: ME, rating: 'Teen', warnings: [], categories: ['Other'],
      summary: 'Short pieces written on the 2am crossing.', expected: 5, kudos: 3, hits: 40, updated: now - day * 4 },
    tags: { fandom: ['Original Work'], freeform: ['Vignettes', 'Night'] },
    chapters: [{ title: 'Departure', body: prose(900) }, { title: 'Mid-channel', body: prose(800) }, { title: 'Not ready yet', body: prose(300), published: false }]
  });
  // A five-part series, so the shelf can fold it into one card.
  [['Book 1', 12, 'Teen', ['Sad themes'], 'Two transfer students, one dorm room, and a school year that keeps mixing them up.', ['School Life', 'Roommates']],
    ['Book 2', 9, 'Teen', ['Mild violence'], 'Second year. A rival class, a festival, and a broken trophy.', ['School Life', 'Festival']],
    ['Extra Stories B1', 4, 'General', [], 'Short side stories set during Book 1.', ['Side Stories']],
    ['Extra Stories B2', 3, 'General', [], 'Short side stories set during Book 2.', ['Side Stories']],
    ['Glossary', 1, 'General', [], 'Who is who, and what the clubs are called.', ['Reference']]].forEach(function (b, i) {
    addWork({
      work: { title: b[0], author: ME, rating: b[2], warnings: b[3], categories: ['Gen'], complete: i !== 1, summary: b[4],
        series: { title: 'Mix Match School Life' }, series_position: i + 1, kudos: 30 - i * 5, hits: 600 - i * 100, posted: now - day * (50 - i * 10), updated: now - day * (8 - i) },
      tags: { fandom: ['Original Work'], freeform: b[5] },
      chapters: Array.apply(null, Array(b[1])).map(function (_, n) { return { title: 'Chapter ' + (n + 1), body: prose(400 + n * 30) }; })
    });
  });
  var FANDOMS = ['Original Work', 'Bakery AU', 'Space Opera', 'Fairy Tales'];
  var FREE = ['Fluff', 'Angst', 'Humor', 'Hurt/Comfort', 'Short', 'Drabble', 'Alternate Universe'];
  var RATINGS = ['General', 'Teen'];
  var NOTES = ['Mild violence', 'Character death', 'Sad themes'];
  for (var i = 1; i <= 22; i++) {
    addWork({
      work: { title: 'Short Piece No. ' + i, author: ['a', 'b', 'c', 'd'][i % 4], rating: RATINGS[i % 2], warnings: i % 4 ? [] : [NOTES[i % 3]],
        categories: [['Gen', 'Romance', 'Multi', 'Other'][i % 4]], complete: i % 3 !== 0, kudos: (i * 7) % 50, hits: i * 31, bookmarks: i % 6,
        posted: now - day * (60 + i), updated: now - day * (10 + i * 2), summary: 'Filler work number ' + i + ' for paging and filters.' },
      tags: { fandom: [FANDOMS[i % 4]], freeform: [FREE[i % 7], FREE[(i * 3) % 7]] },
      chapters: [{ title: '', body: prose(300 + i * 150) }]
    });
  }
  recountTags();
  function addComment(w, ch, author, body, parent, ago) {
    var c = { id: id(), work: w.id, chapter: ch, parent: parent || null, author: author, body: body, at: now - (ago || 0) };
    comments.push(c);
    w.comments++;
    return c;
  }
  var lantern = works[1];
  var top = addComment(lantern, chapters[lantern.id][0].id, 'c', 'The first letter made me cry a little. Ok, a lot.', null, day * 3);
  addComment(lantern, chapters[lantern.id][0].id, 'b', 'Thank you! That one was the hardest to write.', top.id, day * 2);
  addComment(lantern, chapters[lantern.id][1].id, 'd', 'The storm chapter is perfect.', null, day);
  addComment(long, null, 'b', 'I read the whole thing in two nights.', null, day * 10);
  addComment(works[5], null, 'a', 'An old note from before the update, now a comment on the whole work.', null, day * 3);
  kudos[lantern.id] = ['c', 'd'];
  bookmarks[ME + ':' + long.id] = { note: 'Stopped somewhere in the middle.', tags: ['reread'] };
  subs[ME + ':' + works[2].id] = true;

  /* ── the rules ───────────────────────────────────────────────────────── */
  var failedOnce = {};
  function refuse(message) { return Promise.reject(new Error(message)); }
  function find(workId) { return works.filter(function (w) { return w.id === workId; })[0]; }
  // Co-authors: w.co lists accepted ones, w.invites the open invites (by handle key).
  function edits(w) { return !!w && !guest && (w.author === ME || (w.co || []).indexOf(ME) >= 0); }
  function visible(w) { return w && (w.published || edits(w)) && (!w.hidden || edits(w) || MOD); }
  function blurb(w) {
    var series = w.series ? { id: 'series-' + w.series.title, title: w.series.title, position: w.series_position } : null;
    var p = progress[w.id];
    return {
      id: w.id, title: w.title, summary: w.summary, handle: handles[w.author], rating: w.rating, warnings: w.warnings.slice(),
      categories: w.categories.slice(), language: w.language, complete: w.complete, expected: w.expected, chapters: w.chapter_count,
      words: w.words, kudos: w.kudos + (kudos[w.id] || []).length, bookmarks: w.bookmarks + Object.keys(bookmarks).filter(function (k) { return k.split(':')[1] === w.id; }).length,
      hits: w.hits + Object.keys(hits).filter(function (k) { return k.split(':')[0] === w.id; }).length, comments: w.comments, published: w.published,
      posted: w.posted || w.updated, updated: w.updated, mine: edits(w), owner: !guest && w.author === ME, coauthors: (w.co || []).map(function (k) { return handles[k]; }),
      tags: (workTags[w.id] || []).map(function (tid) { var t = tags[tid - 1]; return { id: t.id, type: t.type, name: t.name, uses: t.uses }; }),
      series: series, progress: guest ? null : p ? { chapter: p.chapter, pct: p.pct, at: p.at } : null,
      bookmark: guest ? null : bookmarks[ME + ':' + w.id] || null,
      hidden: !!w.hidden, comments_locked: !!w.locked
    };
  }
  function signed() { if (guest) throw new Error('Sign in from the Account menu at the top of Bored to do that.'); }

  var ops = {
    status: function () { return { signedIn: !guest, handle: guest ? '' : handles.me, legacy: false }; },
    works: function (f) {
      var list = works.filter(function (w) { return (w.published || edits(w)) && visible(w); });
      var tab = f.tab || 'all';
      if (guest && /mine|drafts|bookmarks|subscriptions/.test(tab)) return { total: 0, page: 1, per: 20, works: [] };
      if (tab === 'mine') list = list.filter(function (w) { return edits(w); });
      else if (tab === 'drafts') list = list.filter(function (w) { return edits(w) && !w.published; });
      else if (tab === 'bookmarks') list = list.filter(function (w) { return bookmarks[ME + ':' + w.id]; });
      else if (tab === 'subscriptions') list = list.filter(function (w) { return subs[ME + ':' + w.id]; });
      else if (tab === 'history') list = list.filter(function (w) { return (f.ids || []).indexOf(w.id) >= 0; });
      else list = list.filter(function (w) { return w.published; });
      var q = String(f.q || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      if (q.length) list = list.filter(function (w) {
        var hay = (w.title + ' ' + w.summary + ' ' + handles[w.author] + ' ' + (workTags[w.id] || []).map(function (t) { return tags[t - 1].name; }).join(' ')).toLowerCase().split(/[^\p{L}\p{N}]+/u);
        return q.every(function (word) { return hay.some(function (h) { return h.indexOf(word) === 0; }); });
      });
      (f.include || []).forEach(function (t) { list = list.filter(function (w) { return (workTags[w.id] || []).indexOf(t) >= 0; }); });
      if ((f.exclude || []).length) list = list.filter(function (w) { return !(workTags[w.id] || []).some(function (t) { return f.exclude.indexOf(t) >= 0; }); });
      if ((f.ratings || []).length) list = list.filter(function (w) { return f.ratings.indexOf(w.rating) >= 0; });
      if ((f.warnings || []).length) list = list.filter(function (w) { return w.warnings.some(function (x) { return f.warnings.indexOf(x) >= 0; }); });
      if ((f.warnings_not || []).length) list = list.filter(function (w) { return !w.warnings.some(function (x) { return f.warnings_not.indexOf(x) >= 0; }); });
      if ((f.categories || []).length) list = list.filter(function (w) { return w.categories.some(function (x) { return f.categories.indexOf(x) >= 0; }); });
      if (f.complete) list = list.filter(function (w) { return w.complete; });
      if (f.language) list = list.filter(function (w) { return w.language.toLowerCase() === String(f.language).toLowerCase(); });
      if (f.words_min !== '' && f.words_min != null) list = list.filter(function (w) { return w.words >= Number(f.words_min); });
      if (f.words_max !== '' && f.words_max != null) list = list.filter(function (w) { return w.words <= Number(f.words_max); });
      var blurbs = list.map(blurb);
      var key = { posted: 'posted', kudos: 'kudos', hits: 'hits', words: 'words', bookmarks: 'bookmarks' }[f.sort] || 'updated';
      blurbs.sort(function (a, b) { return (b[key] || 0) - (a[key] || 0) || b.updated - a.updated; });
      var page = Math.max(1, Number(f.page) || 1);
      return { total: blurbs.length, page: page, per: 20, works: blurbs.slice((page - 1) * 20, page * 20) };
    },
    work: function (p) {
      var w = find(p.id);
      if (!visible(w) || (guest && !w.published)) return refuse('That work has gone, or it is a draft.');
      var mine = edits(w);
      return Object.assign(blurb(w), {
        notes_start: w.notes_start, notes_end: w.notes_end, series_position: w.series_position,
        moderator: MOD, hidden_reason: w.hidden ? w.hidden_reason || '' : null,
        invited: !guest && w.author === ME ? (w.co || []).map(function (k) { return { handle: handles[k], status: 'accepted' }; })
          .concat((w.invites || []).map(function (k) { return { handle: handles[k], status: 'invited' }; })) : [],
        toc: (chapters[w.id] || []).filter(function (c) { return (c.published || mine) && (!c.hidden || mine || MOD); }).map(function (c) {
          return { id: c.id, position: c.position, title: c.title, words: c.words, published: c.published, posted: c.posted, hidden: !!c.hidden };
        }),
        kudos_by: (kudos[w.id] || []).map(function (a) { return handles[a]; }),
        kudosed: (kudos[w.id] || []).indexOf(ME) >= 0, subscribed: !!subs[ME + ':' + w.id],
        series_works: w.series ? works.filter(function (o) { return o.series && o.series.title === w.series.title && visible(o); })
          .map(function (o) { return { id: o.id, title: o.title, position: o.series_position }; }) : []
      });
    },
    chapter: function (p) {
      for (var wid in chapters) {
        var c = chapters[wid].filter(function (x) { return x.id === p.id; })[0];
        if (!c) continue;
        var w = find(wid);
        if (!((c.published && w.published) || edits(w))) break;
        if ((c.hidden || w.hidden) && !edits(w) && !MOD) break;
        return Object.assign({}, c, { work: wid, body: rows[c.id].join('') });
      }
      return refuse('That chapter has gone.');
    },
    comments: function (p) {
      var w = find(p.work);
      var list = comments.filter(function (c) { return c.work === p.work && (!p.chapter || c.chapter === p.chapter) && (!c.hidden || MOD || c.author === ME || w.author === ME); });
      function shape(c) {
        var ch = (chapters[c.work] || []).filter(function (x) { return x.id === c.chapter; })[0];
        return { id: c.id, chapter: c.chapter, position: ch ? ch.position : null, handle: handles[c.author], body: c.body, at: c.at,
          edited: !!c.edited, creator: c.author === w.author, mine: !guest && c.author === ME, can_delete: !guest && (c.author === ME || w.author === ME),
          hidden: !!c.hidden, can_mod: MOD };
      }
      return list.filter(function (c) { return !c.parent; }).sort(function (a, b) { return a.at - b.at; }).map(function (c) {
        return Object.assign(shape(c), { replies: list.filter(function (r) { return r.parent === c.id; }).map(shape) });
      });
    },
    tags: function (p) {
      var key = String(p.prefix || '').toLowerCase().replace(/\s+/g, ' ').trim();
      return tags.filter(function (t) { return (!p.type || t.type === p.type) && t.key.indexOf(key) === 0 && (t.uses || key); })
        .sort(function (a, b) { return b.uses - a.uses || a.name.localeCompare(b.name); }).slice(0, 12)
        .map(function (t) { return { id: t.id, type: t.type, name: t.name, uses: t.uses }; });
    },
    hit: function (p) {
      var w = find(p.work);
      if (!w || !w.published || (!guest && w.author === ME)) return { ok: false };
      var k = p.work + ':' + new Date().toISOString().slice(0, 10);
      var counted = !hits[k];
      hits[k] = true;
      return { ok: true, counted: counted };
    },
    workSave: function (p) {
      signed();
      if (!String(p.title || '').trim()) return refuse('Give the work a title (200 characters at most).');
      var w = p.id ? find(p.id) : null;
      if (p.id && (!w || !edits(w))) return refuse('That work is not yours.');
      if (!w) { if (banned()) return refuse(banned().message); limit('work'); w = addWork({ work: { author: ME, published: false, posted: null, updated: Date.now() } }); }
      Object.assign(w, {
        title: String(p.title).trim(), summary: p.summary || '', notes_start: p.notes_start || '', notes_end: p.notes_end || '', rating: p.rating || 'General',
        warnings: p.warnings || [], categories: p.categories || [], language: p.language || 'English', complete: !!p.complete,
        expected: p.expected ? Number(p.expected) : null, series: p.series ? { title: p.series } : null, series_position: p.series ? Number(p.series_position) || 1 : null
      });
      setTags(w, p.tags || {});
      recountTags();
      if (p.publish) return ops.workPost({ id: w.id }).then(function () { return { id: w.id, published: true }; });
      return { id: w.id, published: w.published };
    },
    workPost: function (p) {
      signed();
      var w = find(p.id);
      if (!w || !edits(w)) return refuse('That work is not yours.');
      if (w.published) return { ok: true };
      if (!(workTags[w.id] || []).some(function (t) { return tags[t - 1].type === 'fandom'; })) return refuse('Add a fandom first. Use "Original Work" if it is your own world.');
      if (!(chapters[w.id] || []).some(function (c) { return c.published && c.words; })) return refuse('Write a chapter first.');
      w.published = true;
      w.posted = w.posted || Date.now();
      w.updated = Date.now();
      recountTags();
      return { ok: true };
    },
    workDelete: function (p) {
      signed();
      var w = find(p.id);
      if (!w || w.author !== ME) return refuse('That work is not yours.');
      works.splice(works.indexOf(w), 1);
      recountTags();
      return { ok: true };
    },
    chapterSave: function (p) {
      signed();
      var w = find(p.work);
      if (!w || !edits(w)) return refuse('That work is not yours.');
      if (banned()) return refuse(banned().message);
      if (!p.id) limit('chapter');
      var body = String(p.body || '').replace(/^\s+|\s+$/g, '');
      if (!body) return refuse('Write something first.');
      // Test mode: a chapter with the word "failonce" fails the first time it is sent.
      if (/\bfailonce\b/.test(body) && !failedOnce[body.length]) { failedOnce[body.length] = true; return refuse('The server did not answer. Try again.'); }
      var list = chapters[w.id], c = p.id ? list.filter(function (x) { return x.id === p.id; })[0] : null, was = c ? c.published : false;
      if (!c) { c = { id: id(), position: list.length + 1, posted: Date.now() }; list.push(c); }
      Object.assign(c, { title: p.title || '', summary: p.summary || '', notes_start: p.notes_start || '', notes_end: p.notes_end || '', published: p.publish !== false });
      putChapter(w, c, body);
      recount(w);
      if (c.published && !was && w.published) w.updated = Date.now();
      return { id: c.id, position: c.position, words: c.words };
    },
    chapterDelete: function (p) {
      signed();
      for (var wid in chapters) {
        var list = chapters[wid], c = list.filter(function (x) { return x.id === p.id; })[0];
        if (!c) continue;
        var w = find(wid);
        if (!edits(w)) break;
        if (w.published && list.filter(function (x) { return x.published && x !== c; }).length === 0) return refuse('A posted work needs at least one chapter. Delete the work instead.');
        list.splice(list.indexOf(c), 1);
        list.forEach(function (x, i) { x.position = i + 1; });
        comments = comments.filter(function (x) { return x.chapter !== c.id; });
        recount(w);
        return { ok: true };
      }
      return refuse('That chapter is not yours.');
    },
    chapterOrder: function (p) {
      signed();
      var w = find(p.work), list = chapters[p.work];
      if (!w || !edits(w) || p.ids.length !== list.length) return refuse('The chapter list changed. Reload and try again.');
      chapters[p.work] = p.ids.map(function (cid, i) { var c = list.filter(function (x) { return x.id === cid; })[0]; c.position = i + 1; return c; });
      return { ok: true };
    },
    kudos: function (p) {
      signed();
      var w = find(p.work);
      if (w.author === ME) return refuse('You can’t leave kudos on your own work.');
      var list = kudos[p.work] = kudos[p.work] || [];
      var already = list.indexOf(ME) >= 0;
      if (!already) list.unshift(ME);
      return { already: already, kudos: blurb(w).kudos };
    },
    bookmark: function (p) {
      signed();
      if (p.remove) delete bookmarks[ME + ':' + p.work]; else bookmarks[ME + ':' + p.work] = { note: p.note || '', tags: p.tags || [] };
      return { ok: true };
    },
    subscribe: function (p) { signed(); if (p.on === false) delete subs[ME + ':' + p.work]; else subs[ME + ':' + p.work] = true; return { ok: true }; },
    progress: function (p) { if (guest) return { ok: false }; progress[p.work] = { chapter: p.chapter, pct: p.pct, at: Date.now() }; return { ok: true }; },
    commentPost: function (p) {
      signed();
      if (banned()) return refuse(banned().message);
      if (!p.id) limit('comment');
      var text = String(p.body || '').trim();
      if (!text) return refuse('Write a comment first.');
      // Test mode has no OpenAI; this word stands in for a flagged comment.
      if (/\bflagme\b/i.test(text)) return refuse('That comment did not pass moderation.');
      if (mutedMe()) return refuse('A moderator muted you on Story Shelf. Reason: ' + mutedMe().reason);
      var target = find(p.work);
      if (target && target.locked && !MOD) return refuse('A moderator locked comments on this work.');
      // QuietOwl blocked DemoWriter, as the SQL trigger does it. Mods are never stopped.
      if (!p.id && !MOD && target && blocksMe.indexOf(target.author) >= 0) return refuse('You cannot comment on this work.');
      if (!p.id && !MOD && p.parent && comments.some(function (c) { return c.id === p.parent && blocksMe.indexOf(c.author) >= 0; })) return refuse('You cannot reply to that comment.');
      if (p.id) { var own = comments.filter(function (c) { return c.id === p.id && c.author === ME; })[0]; if (!own) return refuse('That comment is not yours.'); own.body = text; own.edited = true; return { ok: true, id: own.id }; }
      var chapterId = p.chapter || null;
      if (p.parent) {
        var parent = comments.filter(function (c) { return c.id === p.parent && !c.parent; })[0];
        if (!parent) return refuse('That comment is not here to reply to.');
        chapterId = parent.chapter;
      }
      return { ok: true, id: addComment(find(p.work), chapterId, ME, text, p.parent).id };
    },
    commentDelete: function (p) {
      signed();
      var c = comments.filter(function (x) { return x.id === p.id; })[0];
      if (!c) return refuse('That comment is not here.');
      var w = find(c.work);
      if (c.author !== ME && w.author !== ME) return refuse('That comment is not yours to delete.');
      var gone = comments.filter(function (x) { return x.id === c.id || x.parent === c.id; });
      comments = comments.filter(function (x) { return gone.indexOf(x) < 0; });
      w.comments -= gone.length;
      return { ok: true };
    },
    report: function (p) {
      signed();
      var w = find(p.work), kind = p.comment ? 'comment' : p.chapter ? 'chapter' : 'work', c = null, ch = null;
      if (p.comment) { c = comments.filter(function (x) { return x.id === p.comment; })[0]; w = c && find(c.work); }
      if (p.chapter) for (var wid in chapters) { var hit = chapters[wid].filter(function (x) { return x.id === p.chapter; })[0]; if (hit) { ch = hit; w = find(wid); } }
      if (!w) return refuse('That is not here.');
      reports.unshift({ id: id(), kind: kind, reason: p.reason, at: Date.now(), reporter: handles.me, title: w.title, work: w.id,
        chapter: ch ? ch.id : c ? c.chapter : null, comment: c ? c.id : null, position: ch ? ch.position : null,
        author: handles[c ? c.author : w.author], snapshot: c ? c.body : ch ? (ch.title || '') : w.summary, resolved: null });
      return { ok: true };
    },

    /* mod tools, in memory */
    modStatus: function () {
      return { mod: MOD, admin: false, mute: mutedMe() && { reason: mutedMe().reason, until: mutedMe().until },
        warnings: warnings.filter(function (x) { return !x.seen; }) };
    },
    warningSeen: function (p) { warnings.forEach(function (x) { if (x.id === p.id) x.seen = true; }); return { ok: true }; },
    modReports: function (p) {
      modOnly();
      return reports.filter(function (r) { return p.status === 'resolved' ? r.resolved : !r.resolved; }).map(function (r) {
        var t = modTarget(r.kind, r.comment || r.chapter || r.work);
        return Object.assign({}, r, { gone: !t, hidden: !!(t && t.thing.hidden) });
      });
    },
    modResolve: function (p) {
      modOnly();
      var r = reports.filter(function (x) { return x.id === p.report; })[0];
      if (!r) return refuse('That report is not here.');
      var targetId = r.comment || r.chapter || r.work;
      if (p.action === 'hide') ops.modHide({ kind: r.kind, id: targetId, hide: true, reason: p.note || r.reason });
      if (p.action === 'delete') ops.modDelete({ kind: r.kind, id: targetId, reason: p.note || r.reason });
      if (p.action === 'warn') { warnings.push({ id: id(), reason: p.note || r.reason, work: r.title, at: Date.now() }); logMod('warn', r.author + ' about "' + r.title + '"', r.work, p.note || r.reason); }
      if (p.action === 'dismiss') logMod('dismiss report', r.kind + ' "' + r.title + '"', null, r.reason);
      reports.forEach(function (x) {
        if (x === r || ((p.action === 'hide' || p.action === 'delete') && (x.comment || x.chapter || x.work) === targetId && !x.resolved))
          x.resolved = { at: Date.now(), by: handles.me, how: { dismiss: 'dismissed', hide: 'hidden', delete: 'deleted', warn: 'warned' }[p.action] };
      });
      return { ok: true };
    },
    modHide: function (p) {
      modOnly();
      var t = modTarget(p.kind, p.id);
      if (!t) return refuse('That is not here any more.');
      t.thing.hidden = p.hide !== false;
      t.thing.hidden_reason = p.reason || '';
      t.thing.hidden_at = Date.now();
      logMod((t.thing.hidden ? 'hide ' : 'unhide ') + p.kind, t.label, t.work.id, p.reason);
      return { ok: true };
    },
    modDelete: function (p) {
      modOnly();
      var t = modTarget(p.kind, p.id);
      if (!t) return refuse('That is not here any more.');
      if (p.kind === 'work') works.splice(works.indexOf(t.work), 1);
      else if (p.kind === 'chapter') { var list = chapters[t.work.id]; list.splice(list.indexOf(t.thing), 1); list.forEach(function (c, i) { c.position = i + 1; }); recount(t.work); }
      else comments = comments.filter(function (c) { return c.id !== p.id && c.parent !== p.id; });
      logMod('delete ' + p.kind, t.label, p.kind === 'work' ? null : t.work.id, p.reason);
      return { ok: true };
    },
    modWork: function (p) {
      modOnly();
      var w = find(p.id), changed = 0;
      if (p.rating && p.rating !== w.rating) { w.rating = p.rating; changed++; }
      if (p.warnings && p.warnings.join() !== w.warnings.join()) { w.warnings = p.warnings.slice(); changed++; }
      if (typeof p.comments_locked === 'boolean' && p.comments_locked !== !!w.locked) { w.locked = p.comments_locked; changed++; }
      if (changed) logMod('change work', '"' + w.title + '"', w.id, 'rating ' + w.rating + '; notes ' + (w.warnings.join(', ') || 'none') + (w.locked ? '; comments locked' : ''));
      return { ok: true, changed: changed };
    },
    modHidden: function () {
      modOnly();
      var out = [];
      works.forEach(function (w) {
        if (w.hidden) out.push({ kind: 'work', id: w.id, work: w.id, label: w.title, author: handles[w.author], by: handles.me, reason: w.hidden_reason, at: w.hidden_at });
        (chapters[w.id] || []).forEach(function (c) {
          if (c.hidden) out.push({ kind: 'chapter', id: c.id, work: w.id, chapter: c.id, label: 'Chapter ' + c.position + ' of ' + w.title, author: handles[w.author], by: handles.me, reason: c.hidden_reason, at: c.hidden_at });
        });
      });
      comments.forEach(function (c) {
        if (c.hidden) out.push({ kind: 'comment', id: c.id, work: c.work, chapter: c.chapter, label: c.body.slice(0, 160), author: handles[c.author], by: handles.me, reason: c.hidden_reason, at: c.hidden_at });
      });
      return out.sort(function (a, b) { return b.at - a.at; });
    },
    modLog: function (p) { modOnly(); return modLog.filter(function (l) { return !p.before || l.id < p.before; }).slice(0, 100); },
    modMute: function (p) {
      modOnly();
      var who = p.handle;
      if (p.comment) who = handles[(comments.filter(function (c) { return c.id === p.comment; })[0] || {}).author];
      else if (p.work) who = handles[(find(p.work) || {}).author];
      if (!who) return refuse('Nobody on Bored has that name.');
      mutes = mutes.filter(function (m) { return m.handle !== who; });
      mutes.unshift({ handle: who, until: p.days ? Date.now() + p.days * 864e5 : null, reason: p.reason, by: handles.me, at: Date.now() });
      logMod('mute', who, p.work, (p.days ? p.days + (p.days === 1 ? ' day' : ' days') : 'for good') + ': ' + p.reason);
      return { ok: true, handle: who };
    },
    modBan: function (p) {
      modOnly();
      var who = p.handle;
      if (p.comment) who = handles[(comments.filter(function (c) { return c.id === p.comment; })[0] || {}).author];
      else if (p.work) who = handles[(find(p.work) || {}).author];
      if (!who) return refuse('Nobody on Bored has that name.');
      if (who === handles.me) return refuse('You cannot ban yourself.');
      mutes = mutes.filter(function (m) { return m.handle !== who; });
      mutes.unshift({ handle: who, until: p.until || null, reason: p.reason || '', by: handles.me, at: Date.now() });
      logMod('ban', who, p.work, (p.until ? 'until ' + new Date(p.until).toDateString() : 'no end date') + (p.reason ? ': ' + p.reason : ''));
      return { ok: true, handle: who };
    },
    modRecent: function (p) {
      modOnly();
      var out = [];
      works.forEach(function (w) {
        if (!w.published) return;
        out.push({ kind: 'work', id: w.id, work: w.id, chapter: null, title: w.title, author: handles[w.author], text: (w.summary || '').slice(0, 300), hidden: !!w.hidden, at: w.posted || w.updated });
        (chapters[w.id] || []).forEach(function (c) {
          if (c.position > 1 && c.published) out.push({ kind: 'chapter', id: c.id, work: w.id, chapter: c.id, title: w.title, position: c.position, author: handles[w.author],
            text: c.title || '', hidden: !!(c.hidden || w.hidden), at: c.posted || w.posted });
        });
      });
      comments.forEach(function (c) {
        var w = find(c.work);
        if (w) out.push({ kind: 'comment', id: c.id, work: w.id, chapter: c.chapter, title: w.title, author: handles[c.author], text: c.body.slice(0, 300), hidden: !!c.hidden, at: c.at });
      });
      out.sort(function (a, b) { return b.at - a.at; });
      return out.filter(function (r) { return !p.before || r.at < p.before; }).slice(0, 60);
    },
    author: function (p) {
      var key = Object.keys(handles).filter(function (k) { return handles[k].toLowerCase() === String(p.handle || '').toLowerCase(); })[0];
      if (!key) return refuse('Nobody on Bored has that name.');
      var list = works.filter(function (w) { return w.author === key && w.published && visible(w); });
      var counted = list.filter(function (w) { return !w.hidden; });
      var sum = function (k) { return counted.reduce(function (n, w) { return n + (w[k] || 0); }, 0); };
      var series = {};
      list.forEach(function (w) {
        if (!w.series) return;
        var s = series[w.series.title] || (series[w.series.title] = { id: 'series-' + w.series.title, title: w.series.title, parts: 0, first: w.id, at: 999 });
        s.parts++;
        if ((w.series_position || 999) < s.at) { s.at = w.series_position || 999; s.first = w.id; }
      });
      return { handle: handles[key], bio: bios[key] || '', mine: !guest && key === ME, following: !!follows[key], followers: (key === 'a' ? 12 : 3) + (follows[key] ? 1 : 0),
        totals: { works: counted.length, words: sum('words'), kudos: counted.reduce(function (n, w) { return n + blurb(w).kudos; }, 0), chapters: sum('chapter_count') },
        works: list.map(blurb).sort(function (a, b) { return b.updated - a.updated; }),
        series: Object.keys(series).map(function (k) { return series[k]; }) };
    },
    bioSave: function (p) {
      signed();
      if (banned()) return refuse(banned().message);
      var text = String(p.bio || '').trim();
      if (text.length > 500) return refuse('Keep your bio under 500 characters.');
      // Test mode has no OpenAI; this word stands in for a flagged bio.
      if (/\bflagme\b/i.test(text)) return refuse('That bio did not pass moderation.');
      bios[ME] = text;
      return { ok: true };
    },
    follow: function (p) {
      signed();
      var key = Object.keys(handles).filter(function (k) { return handles[k] === p.handle; })[0];
      if (!key) return refuse('Nobody on Bored has that name.');
      if (key === ME) return refuse('You cannot follow yourself.');
      if (p.on === false) delete follows[key]; else follows[key] = true;
      return { ok: true, following: p.on !== false };
    },
    following: function (p) {
      if (guest) return { total: 0, page: 1, per: 20, works: [], follows: [] };
      var list = works.filter(function (w) { return follows[w.author] && w.published && visible(w); }).map(blurb).sort(function (a, b) { return b.updated - a.updated; });
      var page = Math.max(1, Number(p.page) || 1);
      return { total: list.length, page: page, per: 20, works: list.slice((page - 1) * 20, page * 20),
        follows: Object.keys(follows).map(function (k) { return handles[k]; }) };
    },
    buddies: function (p) {
      var out = {};
      (p.handles || []).forEach(function (h) {
        var b = BUDDIES[h];
        if (b) out[h] = { species: b[0], shiny: b[1], src: './pokedoku/sprites/' + (b[1] ? 'shiny/' : '') + b[0] + '.png', plain: './pokedoku/sprites/' + b[0] + '.png' };
      });
      return out;
    },
    coauthorInvite: function (p) {
      signed();
      var w = find(p.work);
      if (!w || w.author !== ME) return refuse('Only the work\u2019s author can invite co-authors.');
      var key = Object.keys(handles).filter(function (k) { return handles[k].toLowerCase() === String(p.handle).toLowerCase(); })[0];
      if (!key) return refuse('Nobody on Bored has that name.');
      if (key === ME) return refuse('You already wrote it.');
      w.co = w.co || []; w.invites = w.invites || [];
      if (w.co.indexOf(key) >= 0 || w.invites.indexOf(key) >= 0) return { ok: true, already: true, handle: handles[key] };
      w.invites.push(key);
      return { ok: true, handle: handles[key] };
    },
    coauthorAnswer: function (p) {
      signed();
      var w = find(p.work);
      if (!w || (w.invites || []).indexOf(ME) < 0) return refuse('That invite is not open any more.');
      w.invites.splice(w.invites.indexOf(ME), 1);
      if (p.accept) (w.co = w.co || []).push(ME);
      inboxRows().forEach(function (i) { if (i.kind === 'invite' && i.work === w.id) i.read = true; });
      return { ok: true, accepted: !!p.accept };
    },
    coauthorRemove: function (p) {
      signed();
      var w = find(p.work);
      var key = Object.keys(handles).filter(function (k) { return handles[k] === p.handle; })[0];
      if (!w || (w.author !== ME && key !== ME)) return refuse('Only the work\u2019s author can remove co-authors.');
      w.co = (w.co || []).filter(function (k) { return k !== key; });
      w.invites = (w.invites || []).filter(function (k) { return k !== key; });
      return { ok: true };
    },
    chapterHit: function () { return { ok: true, counted: false }; },
    // Stats in test mode are made up: readers fall off chapter by chapter.
    workStats: function (p) {
      signed();
      var w = find(p.work);
      if (!w) return refuse('That work is not here.');
      if (!edits(w)) return refuse('Only the work\u2019s authors can see its stats.');
      var list = chapters[w.id] || [], first = Math.max(12, Math.round((w.hits || 40) * 0.8)), left = first;
      var per = list.map(function (c, i) {
        if (i) left = Math.max(0, Math.round(left * (0.62 + ((i * 37) % 30) / 100)));
        if (c.published === false) return { id: c.id, position: i + 1, title: c.title, words: c.words || 0, published: false, hidden: false, hits: 0, readers: 0, kudos: 0, comments: 0, bookmarks: 0 };
        var mineComments = comments.filter(function (x) { return x.chapter === c.id; }).length;
        return { id: c.id, position: i + 1, title: c.title, words: c.words || 0, published: c.published !== false, hidden: !!c.hidden,
          hits: Math.round(left * 1.3), readers: left, kudos: Math.round(left / 9), comments: mineComments, bookmarks: Math.round(left / 15) };
      });
      var all = per.reduce(function (n, c) { return n + c.kudos; }, 0);
      return { id: w.id, title: w.title, published: w.published,
        totals: { hits: w.hits || 0, kudos: all + 2, comments: comments.filter(function (x) { return x.work === w.id; }).length,
          bookmarks: per.reduce(function (n, c) { return n + c.bookmarks; }, 0), subscribers: 3 },
        whole: { kudos: 2, comments: comments.filter(function (x) { return x.work === w.id && !x.chapter; }).length, bookmarks: 0 },
        chapters: per };
    },
    filters: function () {
      if (guest) return { tags: [], authors: [], blocked: [] };
      return JSON.parse(JSON.stringify(filters));
    },
    mute: function (p) {
      signed();
      var tag = String(p.tag || '').trim(), who = String(p.handle || '').trim();
      if (!tag === !who) return refuse('Pick a tag or an author to mute.');
      var key = tag ? 'tags' : 'authors', value = tag || handleKey(who) && handles[handleKey(who)];
      if (!value) return refuse('Nobody on Bored has that name.');
      if (value === handles[ME]) return refuse('You cannot mute yourself.');
      filters[key] = filters[key].filter(function (x) { return x.toLowerCase() !== value.toLowerCase(); });
      if (p.on !== false) filters[key].push(value);
      return JSON.parse(JSON.stringify(filters));
    },
    block: function (p) {
      signed();
      var key = handleKey(p.handle);
      if (!key) return refuse('Nobody on Bored has that name.');
      if (key === ME) return refuse('You cannot block yourself.');
      filters.blocked = filters.blocked.filter(function (x) { return x !== handles[key]; });
      if (p.on !== false) filters.blocked.push(handles[key]);
      return JSON.parse(JSON.stringify(filters));
    },
    inbox: function (p) {
      signed();
      var rows = inboxRows().filter(function (i) { return !p.before || i.id < p.before; }).slice(0, 50);
      return { unread: inboxRows().filter(function (i) { return !i.read; }).length, items: rows };
    },
    inboxUnread: function () { return { unread: guest ? 0 : inboxRows().filter(function (i) { return !i.read; }).length }; },
    inboxRead: function (p) {
      signed();
      inboxRows().forEach(function (i) { if (p.all || (p.ids || []).indexOf(i.id) >= 0) i.read = true; });
      return { ok: true, unread: inboxRows().filter(function (i) { return !i.read; }).length };
    },
    modUnmute: function (p) { modOnly(); mutes = mutes.filter(function (m) { return m.handle !== p.handle; }); logMod('unmute', p.handle); return { ok: true }; },
    modMutes: function () { modOnly(); return mutes.filter(function (m) { return !m.until || m.until > Date.now(); }); },
    modList: function () { modOnly(); return mods; },
    modAdd: function (p) {
      modOnly();
      if (mods.some(function (m) { return m.handle.toLowerCase() === p.handle.toLowerCase(); })) return { ok: true, already: true };
      mods.push({ handle: p.handle, protected: false, admin: false, by: handles.me, at: Date.now() });
      logMod('add mod', p.handle);
      return { ok: true };
    },
    modRemove: function (p) {
      modOnly();
      var m = mods.filter(function (x) { return x.handle === p.handle; })[0];
      if (!m) return refuse('They are not a mod.');
      if (m.protected) return refuse('Only a site admin can remove that moderator.');
      mods.splice(mods.indexOf(m), 1);
      logMod('remove mod', p.handle);
      return { ok: true };
    },
    modWarn: function (p) { modOnly(); logMod('warn', p.handle, null, p.reason); return { ok: true }; }
  };
  function modTarget(kind, targetId) {
    if (kind === 'work') { var w = find(targetId); return w ? { thing: w, work: w, label: '"' + w.title + '"' } : null; }
    if (kind === 'chapter') {
      for (var wid in chapters) { var c = chapters[wid].filter(function (x) { return x.id === targetId; })[0]; if (c) return { thing: c, work: find(wid), label: 'chapter ' + c.position + ' of "' + find(wid).title + '"' }; }
      return null;
    }
    var cm = comments.filter(function (x) { return x.id === targetId; })[0];
    return cm ? { thing: cm, work: find(cm.work), label: 'a comment by ' + handles[cm.author] } : null;
  }

  // One report waiting in the mod queue.
  var reported = works.filter(function (w) { return w.title === 'Dust Roads'; })[0];
  if (reported) reports.push({ id: id(), kind: 'work', reason: 'Wrong rating or missing content notes', at: now - day / 2, reporter: 'PaperMoth',
    title: reported.title, work: reported.id, chapter: null, comment: null, position: null, author: handles[reported.author], snapshot: reported.summary, resolved: null });

  window.__boredStoryShelf = {
    demo: true,
    call: function (op, payload) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try {
            if (!ops[op]) throw new Error('Unknown operation.');
            Promise.resolve(ops[op](payload || {})).then(function (out) { resolve(JSON.parse(JSON.stringify(out))); }, reject);
          } catch (error) { reject(error); }
        }, op === 'chapter' ? 150 : 60 + Math.random() * 80);
      });
    }
  };
  console.log('[story-shelf] test mode: in-memory shelf, nothing is saved. The long work has ' +
    chapters[long.id][0].words.toLocaleString() + ' words in one chapter.');
  void draft; void mine;
})();
