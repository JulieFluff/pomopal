// PomoPal Planner (Val 2026-11-27): one page per day — Frog, Top 3, focus to-dos, journal
// entries (several a day, with screenshots), the day's timer sessions, and Focus for tomorrow
// (shown at the top of the next day).
// Planner notes are kept in this browser's IndexedDB only; they never go online.
// Every change saves on its own (half a second after typing stops, and when the tab is left).
// v20: the chosen OneDrive folder is their home too — days open from it, and versions merge.
(function initWebPlanner(globalScope) {
  const DB_NAME = 'pomopal-planner';
  const STORE = 'days';
  const IMAGES = 'images';
  const SETTINGS = 'settings';
  const BACKUP_DIR = 'PomoPal backup';
  const fileNameFor = (date) => `${date} Daily Note.docx`;
  // When the day's Word file was edited outside PomoPal, PomoPal's version goes next to it (v19).
  const copyNameFor = (date) => `${date} Daily Note (PomoPal).docx`;
  const IMAGE_LINE = /^!\[screenshot\]\(pomopal-image:([\w-]+)\)$/;
  const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const SESSIONS_KEY = 'pomopal.web.sessions';
  const CARRY_DAYS = 7; // "Focus for tomorrow" is picked up from the last 7 days (Friday → Monday)

  const pad = (n) => String(n).padStart(2, '0');
  const dayKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12); };
  const shiftDay = (key, by) => { const date = dateOf(key); date.setDate(date.getDate() + by); return dayKey(date); };

  function emptyDay(date) {
    return { date, frog: { text: '', done: false }, top3: [0, 1, 2].map(() => ({ text: '', done: false })), meetings: [], todos: [], entries: [], tomorrow: '' };
  }

  // Fills in anything missing, so older or partial days always open.
  function normaliseDay(day, date) {
    const base = emptyDay(date);
    if (!day || typeof day !== 'object') return base;
    const item = (x) => ({ text: String(x?.text || ''), done: Boolean(x?.done) });
    const entry = (x) => ({ ...x, id: String(x?.id || newId()), title: String(x?.title || ''), text: String(x?.text || ''), at: String(x?.at || '') });
    let entries = Array.isArray(day.entries) ? day.entries.map(entry) : [];
    // Days saved before entries existed (one journal box): that journal becomes the first entry.
    if (!Array.isArray(day.entries) && String(day.journal || '').trim()) entries = [entry({ id: `${date}-journal`, text: day.journal, at: day.updatedAt })];
    const { journal, ...rest } = day;
    return {
      ...rest,
      date,
      frog: item(day.frog),
      top3: [0, 1, 2].map((i) => item(day.top3?.[i])),
      // Meetings (v22, Val 2026-11-30): a name and a start time ("HH:MM").
      meetings: Array.isArray(day.meetings) ? day.meetings.map((m) => ({ id: String(m?.id || newId()), text: String(m?.text || ''), time: TIME.test(String(m?.time || '')) ? m.time : '' })) : [],
      // A to-do carried forward keeps a mark on the day it left (v27): moved: '<date>'.
      todos: Array.isArray(day.todos) ? day.todos.map((t) => ({ ...item(t), id: String(t?.id || Math.random().toString(36).slice(2)), ...(t?.moved ? { moved: String(t.moved) } : {}) })) : [],
      entries,
      tomorrow: String(day.tomorrow || ''),
    };
  }

  const TIME = /^\d{2}:\d{2}$/;
  const blankEntry = (e) => !String(e?.title || '').trim() && !String(e?.text || '').trim();
  const imagesIn = (text) => String(text || '').split('\n').map((l) => IMAGE_LINE.exec(l.trim())?.[1]).filter(Boolean);

  function isEmptyDay(day) {
    const d = normaliseDay(day, day?.date || '');
    return !d.frog.text.trim() && d.top3.every((t) => !t.text.trim()) && d.todos.every((t) => !t.text.trim())
      && d.entries.every(blankEntry) && !d.tomorrow.trim() && d.meetings.every((m) => !m.text.trim());
  }

  // ---- Nothing gets lost (v20, Val 2026-11-30) ----
  // Two versions of a day (this browser and the folder's backup): `main` is kept, and
  // anything only `other` has is added — empty Frog/Top 3/Focus for tomorrow filled, missing
  // to-dos and journal entries added. Returns { day, added }.
  function mergeDays(main, other) {
    const a = normaliseDay(main, main?.date || other?.date || '');
    const b = normaliseDay(other, a.date);
    let added = false;
    const fill = (x, y) => { if (!x.text.trim() && y.text.trim()) { added = true; return { ...y }; } return x; };
    const frog = fill(a.frog, b.frog);
    const top3 = a.top3.map((t, i) => fill(t, b.top3[i]));
    const todos = [...a.todos];
    b.todos.forEach((t) => {
      const same = todos.find((x) => x.id === t.id || (t.text.trim() && x.text.trim() === t.text.trim()));
      if (same && t.moved && !same.moved) { todos[todos.indexOf(same)] = { ...same, moved: t.moved }; added = true; } // carried on the other computer
      if (!t.text.trim() || same) return;
      todos.push(t);
      added = true;
    });
    const meetings = [...a.meetings];
    b.meetings.forEach((m) => {
      if (!m.text.trim() || meetings.some((x) => x.id === m.id || (x.text.trim() === m.text.trim() && x.time === m.time))) return;
      meetings.push(m);
      added = true;
    });
    const entries = [...a.entries];
    b.entries.forEach((e) => {
      if (blankEntry(e)) return;
      const i = entries.findIndex((x) => x.id === e.id);
      if (i === -1) {
        if (entries.some((x) => x.text === e.text && x.title === e.title)) return;
        entries.push(e);
        added = true;
      } else if (blankEntry(entries[i])) { entries[i] = e; added = true; }
    });
    if (added) entries.sort((x, y) => String(x.at || '').localeCompare(String(y.at || '')));
    let { tomorrow } = a;
    if (!tomorrow.trim() && b.tomorrow.trim()) { tomorrow = b.tomorrow; added = true; }
    return { day: { ...a, frog, top3, meetings, todos, entries, tomorrow }, added };
  }

  // What a day holds, to compare two versions (the save time left out).
  function contentOf(day) {
    const d = normaliseDay(day, day?.date || '');
    const { updatedAt, ...rest } = d;
    return JSON.stringify({ ...rest, entries: d.entries.filter((e) => !blankEntry(e)) });
  }

  // True when `after` has lost something `before` had: a Frog, Top 3 or Focus for tomorrow
  // emptied, a to-do or entry gone, or an entry cut by more than half (and 200+ letters).
  function dropsSomething(before, after) {
    const a = normaliseDay(before, before?.date || '');
    const b = normaliseDay(after, a.date);
    const gone = (x, y) => Boolean(x.text.trim()) && !y.text.trim();
    if (gone(a.frog, b.frog) || a.top3.some((t, i) => gone(t, b.top3[i])) || (a.tomorrow.trim() && !b.tomorrow.trim())) return true;
    if (a.meetings.some((m) => m.text.trim() && !b.meetings.some((x) => (x.id === m.id || x.text.trim() === m.text.trim()) && x.text.trim()))) return true;
    if (a.todos.some((t) => t.text.trim() && !b.todos.some((x) => (x.id === t.id || x.text.trim() === t.text.trim()) && x.text.trim()))) return true;
    return a.entries.some((e) => {
      if (blankEntry(e)) return false;
      const now = b.entries.find((x) => x.id === e.id);
      if (!now || blankEntry(now)) return true;
      return now.text.length < e.text.length / 2 && e.text.length - now.text.length >= 200;
    });
  }

  // The latest "Focus for tomorrow" written on one of the 7 days before `date`.
  // Online text (v28): what to keep when a day comes in from online. `synced` is the version
  // this browser last sent or received. Returns { day (to save, or null), synced (or undefined) }.
  // - Nothing here, or the same: take it / just note it.
  // - Only changed online since: take it as it is (so deleting on the phone sticks).
  // - Changed in both places: the newer one, with anything only the other has added.
  function onlineChoice(here, remote, synced, stamp = new Date().toISOString()) {
    if (synced && (remote.updatedAt || '') === synced) return { day: null, synced: undefined }; // seen already
    if (!here) return isEmptyDay(remote) ? { day: null, synced: remote.updatedAt || '' } : { day: remote, synced: remote.updatedAt || '' };
    if (contentOf(here) === contentOf(remote)) return { day: null, synced: here.updatedAt || '' };
    if (isEmptyDay(here) || (here.updatedAt || '') === (synced || '')) return { day: remote, synced: remote.updatedAt || '' };
    const remoteNewer = String(remote.updatedAt || '') > String(here.updatedAt || '');
    const { day } = remoteNewer ? mergeDays(remote, here) : mergeDays(here, remote);
    return { day: { ...day, updatedAt: stamp }, synced: undefined }; // goes online again with both
  }

  // To-dos carry forward (v27, Val 2026-12-02): the unticked to-dos of the last day before
  // `date` that has any to-dos (however long ago) come to `date`. Ones already moved stay put.
  function carryTodos(days, date) {
    const earlier = days.filter((d) => d?.date && d.date < date).sort((a, b) => b.date.localeCompare(a.date));
    const last = earlier.map((d) => normaliseDay(d, d.date)).find((d) => d.todos.some((t) => t.text.trim()));
    if (!last) return null;
    const todos = last.todos.filter((t) => t.text.trim() && !t.done && !t.moved);
    return todos.length ? { from: last.date, todos } : null;
  }

  function carriedFocus(days, date) {
    for (let back = 1; back <= CARRY_DAYS; back += 1) {
      const key = shiftDay(date, -back);
      const day = days.find((d) => d?.date === key);
      if (day && String(day.tomorrow || '').trim()) return { from: key, text: day.tomorrow };
    }
    return null;
  }

  function sessionsOn(sessions, date) {
    return sessions.filter((s) => s && s.date === date)
      .sort((a, b) => String(a.completedAt || a.time).localeCompare(String(b.completedAt || b.time)));
  }

  function dayTitle(key, today) {
    if (key === today) return 'Today';
    if (key === shiftDay(today, -1)) return 'Yesterday';
    if (key === shiftDay(today, 1)) return 'Tomorrow';
    return dateOf(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
  }

  const fullDate = (key) => dateOf(key).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  // Meetings (v22): earliest first, ones without a time last.
  const sortMeetings = (list) => [...list].sort((a, b) => (a.time || '99').localeCompare(b.time || '99'));
  const clockTime = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
  const NOW_MINUTES = 15; // a meeting shows red from its start for 15 minutes
  // 'next' (still to come), 'now' (started, within 15 minutes) or 'past'; '' without a time.
  function meetingState(time, date) {
    if (!TIME.test(String(time || ''))) return '';
    const [h, m] = time.split(':').map(Number);
    const since = (date.getHours() * 60 + date.getMinutes()) - (h * 60 + m);
    if (since < 0) return 'next';
    return since < NOW_MINUTES ? 'now' : 'past';
  }

  // A day for its Word file: what it holds, in the order of the page.
  function daySections(day, sessions, images = {}) {
    const d = normaliseDay(day, day?.date || '');
    const tick = (item) => `${item.done ? '☑' : '☐'} ${item.text.trim()}`;
    const sections = [];
    if (d.frog.text.trim()) sections.push({ heading: 'Frog', blocks: [{ text: tick(d.frog) }] });
    const top = d.top3.filter((t) => t.text.trim());
    if (top.length) sections.push({ heading: 'Top 3', blocks: top.map((t) => ({ text: tick(t) })) });
    const meetings = sortMeetings(d.meetings.filter((m) => m.text.trim()));
    if (meetings.length) sections.push({ heading: 'Meetings', blocks: meetings.map((m) => ({ text: `${m.time ? `${clockTime(m.time)} ` : ''}${m.text.trim()}` })) });
    const todos = d.todos.filter((t) => t.text.trim());
    const movedTo = (t) => `→ ${t.text.trim()} (moved to ${dateOf(t.moved).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })})`;
    if (todos.length) sections.push({ heading: 'Focus to-dos', blocks: todos.map((t) => ({ text: t.moved ? movedTo(t) : tick(t) })) });
    const entries = d.entries.filter((e) => !blankEntry(e));
    if (entries.length) {
      sections.push({ heading: 'Journal', blocks: [] });
      entries.forEach((e) => {
        const at = new Date(e.at);
        const time = Number.isNaN(at.getTime()) ? '' : at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
        sections.push({ heading: e.title.trim() || `Entry${time ? ` ${time}` : ''}`, level: 2, blocks: [{ note: e.text, images }] });
      });
    }
    const list = sessionsOn(sessions || [], d.date);
    if (list.length) {
      const minutes = list.reduce((n, x) => n + (Number(x.durationMinutes) || 0), 0);
      const blocks = [{ text: `Total ${minutes} min · ${list.length} ${list.length === 1 ? 'session' : 'sessions'}` }];
      list.forEach((x) => {
        blocks.push({ text: `**${String(x.time || '').slice(0, 5)} ${x.activity || ''}** · ${Number(x.durationMinutes) || 0} min · ${x.category === 'personal' ? 'Personal' : 'Work'}` });
        if (String(x.note || '').trim()) blocks.push({ note: x.note });
      });
      sections.push({ heading: 'Time', blocks });
    }
    if (d.tomorrow.trim()) sections.push({ heading: 'Focus for tomorrow', blocks: [{ note: d.tomorrow }] });
    return { title: `Daily Note — ${fullDate(d.date)}`, sections };
  }

  // Storage: IndexedDB in the browser. `backend` = { get(date), put(day), all(), putImage(image),
  // getImage(id) }, all promises. Screenshots are kept apart from the days, by id.
  function idbBackend(indexedDB, { onBlocked = () => {}, name = DB_NAME } = {}) {
    const opened = new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 3);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'date' });
        if (!db.objectStoreNames.contains(IMAGES)) db.createObjectStore(IMAGES, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS, { keyPath: 'key' });
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close(); // a newer PomoPal tab can update the storage
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      // An older Planner tab is still open: the update waits for it (nothing is lost meanwhile).
      request.onblocked = () => onBlocked();
    });
    const run = (mode, act, store = STORE) => opened.then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const request = act(tx.objectStore(store));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('not saved'));
    }));
    return {
      ready: opened.then(() => true),
      get: (date) => run('readonly', (s) => s.get(date)),
      put: (day) => run('readwrite', (s) => s.put(day)),
      all: () => run('readonly', (s) => s.getAll()),
      putImage: (image) => run('readwrite', (s) => s.put(image), IMAGES),
      getImage: (id) => run('readonly', (s) => s.get(id), IMAGES),
      getSetting: (key) => run('readonly', (s) => s.get(key), SETTINGS).then((row) => row?.value),
      putSetting: (key, value) => run('readwrite', (s) => s.put({ key, value }), SETTINGS),
    };
  }

  function memoryBackend() {
    const days = new Map();
    const images = new Map();
    const settings = new Map(); // kept as is: a folder handle can't be copied as text
    const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
    return {
      ready: Promise.resolve(true),
      days,
      get: async (date) => copy(days.get(date)),
      put: async (day) => { days.set(day.date, copy(day)); },
      all: async () => [...days.values()].map(copy),
      images,
      putImage: async (image) => { images.set(image.id, copy(image)); },
      getImage: async (id) => copy(images.get(id)),
      settings,
      getSetting: async (key) => settings.get(key),
      putSetting: async (key, value) => { settings.set(key, value); },
    };
  }

  // Work and Personal are two separate planners (v25, Val 2026-12-02), each with its own days,
  // screenshots and save folder. The notes kept before v25 stay where they are and belong to the
  // side that was chosen the first time v25 opened in this browser (the timer's Work / Personal
  // then); the other side gets its own storage.
  const BOOKS = { dayjob: 'Work', personal: 'Personal' };
  const BOOK_OWNER = 'book'; // setting in the first storage: which side it belongs to
  function bookBackend(indexedDB, book, options = {}) {
    const first = idbBackend(indexedDB, options);
    const chosen = first.ready.then(async () => {
      let owner = await first.getSetting(BOOK_OWNER);
      if (!owner) { owner = book; await first.putSetting(BOOK_OWNER, owner); }
      return owner === book ? first : idbBackend(indexedDB, { ...options, name: `${DB_NAME}-${book}` });
    });
    const call = (key) => (...args) => chosen.then((b) => b[key](...args));
    return {
      ready: chosen.then((b) => b.ready),
      get: call('get'), put: call('put'), all: call('all'), putImage: call('putImage'), getImage: call('getImage'),
      getSetting: call('getSetting'), putSetting: call('putSetting'),
    };
  }

  const EARLIER_DIR = 'Earlier versions'; // inside the backup folder (v20)
  const exportsObject = { dayKey, shiftDay, emptyDay, normaliseDay, isEmptyDay, carriedFocus, carryTodos, onlineChoice, sessionsOn, dayTitle, imagesIn, IMAGE_LINE, daySections, sortMeetings, meetingState, fileNameFor, BACKUP_DIR, EARLIER_DIR, mergeDays, contentOf, dropsSomething, idbBackend, bookBackend, BOOKS, memoryBackend };
  if (typeof module !== 'undefined' && module.exports) module.exports = exportsObject;
  globalScope.PomoPlanner = exportsObject;

  // ---- The page ----
  const doc = globalScope.document;
  if (!doc || !doc.querySelector('.planner-page')) return;
  const $ = (selector) => doc.querySelector(selector);
  const log = globalScope.PomoWebLog;
  const notes = globalScope.PomoNotes;
  const el = (tag, attrs = {}, text) => {
    const node = doc.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v));
    if (text !== undefined) node.textContent = text;
    return node;
  };

  // ---- The timer inside the Planner (v23, Val 2026-12-01) ----
  // The timer page runs in a frame at the top of the left column. Its frame grows and shrinks
  // with it, and while a timer runs this tab shows its countdown (and flashes when time's up),
  // like the timer tab did; otherwise "Planner · <day>".
  const timerFrame = doc.querySelector('#timer-frame');
  const tabIcon = doc.querySelector('link[rel="icon"]');
  const PLANNER_ICON = tabIcon?.getAttribute('href') || '';
  let plannerTitle = 'Planner';
  const frameDoc = () => { try { return timerFrame?.contentDocument || null; } catch { return null; } };
  function mirrorTimer() {
    const fdoc = frameDoc();
    const title = fdoc?.title || '';
    const busy = Boolean(title) && title !== 'Focus';
    if (doc.title !== (busy ? title : plannerTitle)) doc.title = busy ? title : plannerTitle;
    const icon = busy ? fdoc.querySelector('link[rel="icon"]')?.getAttribute('href') : PLANNER_ICON;
    if (tabIcon && icon && tabIcon.getAttribute('href') !== icon) tabIcon.setAttribute('href', icon);
  }
  function fitTimer() {
    const fdoc = frameDoc();
    const shell = fdoc?.querySelector('.app-shell');
    if (!shell) return;
    // The Log open in the frame takes over the page (v26).
    const logView = fdoc.querySelector('#log-view');
    doc.body.classList.toggle('log-open', Boolean(logView && !logView.hidden));
    const parts = [shell, ...fdoc.querySelectorAll('.suggest:not([hidden])')];
    const height = Math.ceil(Math.max(...parts.map((n) => n.getBoundingClientRect().bottom)));
    if (height > 40 && timerFrame.style.height !== `${height}px`) timerFrame.style.height = `${height}px`;
  }
  let frameWatch = null;
  timerFrame?.addEventListener('load', () => {
    frameWatch?.disconnect();
    const fdoc = frameDoc();
    if (fdoc?.head && globalScope.MutationObserver) {
      frameWatch = new globalScope.MutationObserver(mirrorTimer); // title and icon changes, straight away
      frameWatch.observe(fdoc.head, { subtree: true, childList: true, characterData: true, attributes: true });
    }
    // The frame follows the timer's height straight away (notes, note card, Log), not just every 0.4 s (v26).
    const shell = fdoc?.querySelector('.app-shell');
    const FrameResize = fdoc?.defaultView?.ResizeObserver;
    if (shell && FrameResize) new FrameResize(() => fitTimer()).observe(shell);
    mirrorTimer();
    fitTimer();
  });
  globalScope.setInterval(() => { fitTimer(); mirrorTimer(); renderBook(); }, 400);

  // Same light/dark as the timer. The button top right (v25) switches both: it uses the
  // timer's own switch, so the setting stays in one place.
  const PREFS_KEY = 'pomopal.preferences';
  const themeButton = $('#planner-theme');
  const applyTheme = () => {
    let theme = 'light';
    try { theme = JSON.parse(globalScope.localStorage.getItem(PREFS_KEY) || '{}').theme === 'dark' ? 'dark' : 'light'; } catch { /* light */ }
    doc.documentElement.dataset.theme = theme;
    const dark = theme === 'dark';
    themeButton.setAttribute('aria-pressed', String(dark));
    themeButton.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    themeButton.title = dark ? 'Light' : 'Dark';
  };
  applyTheme();
  themeButton.addEventListener('click', () => {
    const inFrame = frameDoc()?.querySelector('#theme-toggle');
    if (inFrame) inFrame.click();
    else {
      try {
        const prefs = JSON.parse(globalScope.localStorage.getItem(PREFS_KEY) || '{}');
        prefs.theme = doc.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        globalScope.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
      } catch { /* this visit only */ }
    }
    applyTheme();
  });

  // ---- Work / Personal (v25): which planner is open; the timer follows it ----
  const BOOK_KEY = 'pomopal.web.category'; // the timer's Work / Personal setting
  const readBook = () => { let b = ''; try { b = globalScope.localStorage.getItem(BOOK_KEY) || ''; } catch { /* Work */ } return Object.hasOwn(BOOKS, b) ? b : 'dayjob'; };
  const book = readBook();
  const bookButtons = [...doc.querySelectorAll('#book [data-book]')];
  // While the timer runs or is paused it keeps its Work / Personal, so the switch waits too.
  const timerLocked = () => Boolean(frameDoc()?.querySelector('.web-category [data-category]:disabled'));
  function renderBook() {
    const locked = timerLocked();
    bookButtons.forEach((button) => {
      const on = button.dataset.book === book;
      button.classList.toggle('on', on);
      button.setAttribute('aria-pressed', String(on));
      button.disabled = locked && !on;
      button.title = locked && !on ? 'Finish or reset the timer first' : '';
    });
  }
  let switching = false;
  const reloadPage = () => (typeof globalScope.PomoPlannerReload === 'function' ? globalScope.PomoPlannerReload() : globalScope.location.reload()); // tests watch it
  async function switchBook(next) {
    if (switching || next === book || !Object.hasOwn(BOOKS, next) || timerLocked()) return;
    switching = true;
    try { await flush(); } catch { /* the page asks before leaving if something is unsaved */ }
    try { globalScope.localStorage.setItem(BOOK_KEY, next); } catch { switching = false; return; }
    reloadPage(); // opens the other planner (the timer comes back as it was)
  }
  bookButtons.forEach((button) => button.addEventListener('click', () => switchBook(button.dataset.book)));
  renderBook();

  const testBackend = globalScope.PomoPlannerTestBackend;
  let backend = (typeof testBackend === 'function' ? testBackend(book) : testBackend) || null;
  if (!backend && globalScope.indexedDB) {
    try {
      backend = bookBackend(globalScope.indexedDB, book, {
        onBlocked: () => {
          $('#store-problem').textContent = 'PomoPal was updated: close the other Planner tabs, and this one opens.';
          $('#store-problem').hidden = false;
        },
      });
    } catch { backend = null; }
  }
  // Ask the browser to keep this site's data when space runs low.
  try { globalScope.navigator?.storage?.persist?.(); } catch { /* not offered */ }

  // Web links become clickable (new tab), in note views and in the journal when not typing.
  function linkify(box) {
    const walker = doc.createTreeWalker(box, globalScope.NodeFilter.SHOW_TEXT);
    const texts = [];
    while (walker.nextNode()) if (!walker.currentNode.parentNode.closest('a')) texts.push(walker.currentNode);
    texts.forEach((node) => {
      const urls = log.linksIn(node.textContent);
      if (!urls.length) return;
      const parts = [];
      let rest = node.textContent;
      urls.forEach((url) => {
        const at = rest.indexOf(url);
        parts.push(rest.slice(0, at), el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url));
        rest = rest.slice(at + url.length);
      });
      parts.push(rest);
      node.replaceWith(...parts.filter((p) => p !== ''));
    });
    return box;
  }
  const showNote = (box, text) => { box.innerHTML = log.noteToHtml(text, { tables: true }); linkify(box); }; // noteToHtml escapes the text

  function linkable(editor) {
    editor.addEventListener('blur', () => linkify(editor));
    // A click on a link opens it (a new tab); a click anywhere else is for typing.
    editor.addEventListener('click', (event) => {
      const a = event.target.closest?.('a[href]');
      if (!a) return;
      event.preventDefault();
      globalScope.open(a.href, '_blank', 'noopener');
    });
    return editor;
  }
  const tomorrow = linkable(notes.makeEditor($('#tomorrow'), { richPaste: true, tables: true }));

  // Screenshots: the lines ![screenshot](pomopal-image:<id>) show as the picture.
  function imageBlock(id) {
    const wrap = el('div', { class: 'shot' });
    const img = el('img', { 'data-img': id, alt: 'Screenshot' });
    wrap.append(img);
    backend?.getImage(id).then((image) => {
      if (image?.dataUrl) img.src = image.dataUrl;
      else { img.alt = 'Screenshot on your computer'; wrap.classList.add('missing'); } // its line is kept (v28)
    }).catch(() => { img.alt = 'Screenshot could not be opened'; });
    return wrap;
  }
  function showImages(editor) {
    [...editor.children].forEach((line) => {
      const id = IMAGE_LINE.exec(line.textContent.trim())?.[1];
      if (id && !line.querySelector('img')) line.replaceWith(imageBlock(id));
    });
  }
  const readAsDataUrl = (file) => new Promise((resolve, reject) => {
    const reader = new globalScope.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  function imageFiles(data) {
    const files = [...(data?.files || [])];
    if (!files.length) [...(data?.items || [])].forEach((i) => { if (i.kind === 'file') { const f = i.getAsFile(); if (f) files.push(f); } });
    return files.filter((f) => /^image\//.test(f.type));
  }
  // The picture is saved first; only then does its line go into the entry, so an entry
  // never points to a picture that wasn't kept.
  async function addImages(editor, files) {
    const selection = doc.getSelection?.();
    let range = selection && selection.rangeCount && editor.contains(selection.anchorNode) ? selection.getRangeAt(0) : null;
    for (const file of files) {
      const id = newId();
      try {
        await backend.putImage({ id, type: file.type, dataUrl: await readAsDataUrl(file), at: new Date().toISOString(), day: current });
      } catch {
        $('#save-state').textContent = 'Screenshot not saved — this browser refused it.';
        return;
      }
      const block = imageBlock(id);
      const line = range ? [...editor.children].find((child) => child.contains(range.startContainer)) : null;
      if (line) line.after(block); else editor.append(block);
      if (!block.nextSibling) block.after(el('div', {}, '')); // a line to keep typing under the picture
      range = null;
      editor.dispatchEvent(new globalScope.Event('input', { bubbles: true }));
    }
  }

  // ---- Journal entries (several a day, Val 2026-11-27) ----
  const editors = new Map(); // entry id → its editor
  const openEntries = new Set();

  function entryPreview(entry) {
    const first = String(entry.text || '').split('\n').map((l) => (IMAGE_LINE.test(l.trim()) ? '[screenshot]' : log.noteToPlain(l).trim())).find(Boolean);
    return first || '';
  }
  const timeOf = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };

  function entryCard(entry) {
    const card = el('article', { class: 'entry-card', 'data-entry': entry.id });
    const head = el('div', { class: 'entry-head' });
    const title = el('input', { type: 'text', class: 'entry-title', placeholder: 'Title (optional)', 'aria-label': 'Entry title' });
    title.value = entry.title;
    title.addEventListener('input', () => { entry.title = title.value; changed(); });
    const when = el('span', { class: 'entry-time' }, timeOf(entry.at));
    const toggle = el('button', { type: 'button', class: 'text-link entry-toggle' });
    const remove = el('button', { type: 'button', class: 'text-link entry-delete' }, 'Delete');
    head.append(title, when, toggle, remove);
    const preview = el('p', { class: 'entry-preview' });
    const body = el('div', { class: 'entry-body' });
    const area = el('div', { 'data-placeholder': 'Notes, decisions, links… paste a screenshot here' });
    body.append(area);
    card.append(head, preview, body);
    const editor = linkable(notes.makeEditor(area, { richPaste: true, tables: true }));
    editor.value = entry.text;
    showImages(editor);
    linkify(editor);
    editor.addEventListener('input', () => { entry.text = editor.value; changed(); });
    // A pasted picture is kept as a screenshot; pasted text goes to the editor as before.
    card.addEventListener('paste', (event) => {
      if (!body.contains(event.target)) return;
      const files = imageFiles(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      addImages(editor, files);
    }, true);
    editors.set(entry.id, editor);

    const show = () => {
      const open = openEntries.has(entry.id);
      card.classList.toggle('closed', !open);
      card.classList.toggle('open', open);
      body.hidden = !open;
      preview.hidden = open;
      preview.textContent = entryPreview(entry);
      toggle.textContent = open ? 'Close' : 'Open';
      toggle.setAttribute('aria-expanded', String(open));
    };
    const setOpen = (open) => { if (open) openEntries.add(entry.id); else openEntries.delete(entry.id); show(); };
    toggle.addEventListener('click', () => setOpen(!openEntries.has(entry.id)));
    // A folded entry: a click anywhere on its line opens it at the top of the journal.
    card.addEventListener('click', (event) => {
      if (openEntries.has(entry.id) || event.target.closest?.('button')) return;
      openEntries.clear();
      openEntries.add(entry.id);
      renderEntries();
      const shown = editors.get(entry.id);
      if (shown) notes.caretToEnd(shown);
    });
    remove.addEventListener('click', () => {
      if (!blankEntry(entry) && !globalScope.confirm(`Delete this entry${entry.title ? ` ("${entry.title}")` : ''}? This can't be undone.`)) return;
      day.entries = day.entries.filter((e) => e !== entry);
      editors.delete(entry.id);
      renderEntries();
      changed();
    });
    show();
    return card;
  }

  function renderEntries() {
    editors.clear();
    // Always one entry to type into straight away; it's only saved once something is written.
    if (!day.entries.length) {
      const entry = { id: newId(), title: '', text: '', at: new Date().toISOString() };
      day.entries.push(entry);
      openEntries.add(entry.id);
    }
    // The open entry first, then the rest newest first (stored order stays as written).
    const order = day.entries.map((e, i) => [e, i]).sort(([a, i], [b, j]) => {
      const openA = openEntries.has(a.id) ? 1 : 0; const openB = openEntries.has(b.id) ? 1 : 0;
      return (openB - openA) || String(b.at || '').localeCompare(String(a.at || '')) || (j - i);
    }).map(([e]) => e);
    $('#entries').replaceChildren(...order.map(entryCard));
  }

  function newEntry() {
    const entry = { id: newId(), title: '', text: '', at: new Date().toISOString() };
    day.entries.push(entry);
    openEntries.clear();
    openEntries.add(entry.id);
    renderEntries();
    $(`[data-entry="${entry.id}"] .entry-title`).focus();
  }
  const channel = typeof globalScope.BroadcastChannel === 'function' ? new globalScope.BroadcastChannel('pomopal-planner') : null;

  let today = dayKey(new Date());
  let current = today;
  let day = emptyDay(current);
  let dirty = false;
  let timer = null;
  let broken = false;
  let loaded = false; // nothing can be typed or saved until the stored day has been read
  let timeShown = false; // the day's timer sessions: a total line, the list behind Show
  const lockStatic = (locked) => {
    ['#frog-text', '#frog-done', '#add-todo', '#add-meeting', '#new-entry'].forEach((sel) => { $(sel).disabled = locked; });
    $('#tomorrow').setAttribute('contenteditable', locked ? 'false' : 'true');
  };
  lockStatic(true);

  function problem(text) {
    broken = true;
    $('#store-problem').textContent = text;
    $('#store-problem').hidden = false;
    doc.querySelectorAll('.strip input, .side .item input, .day input, .planner [contenteditable], #add-todo, #add-meeting, #new-entry, .entry-card button').forEach((node) => {
      if (node.tagName === 'INPUT' || node.tagName === 'BUTTON') node.disabled = true; else node.setAttribute('contenteditable', 'false');
    });
  }

  function itemRow(item, { label, onRemove } = {}) {
    const row = el('div', { class: 'item' });
    const box = el('input', { type: 'checkbox', 'aria-label': `${label} done` });
    box.checked = item.done;
    const text = el('input', { type: 'text', class: 'line', 'aria-label': label });
    text.value = item.text;
    row.classList.toggle('done', item.done);
    box.addEventListener('change', () => { item.done = box.checked; row.classList.toggle('done', item.done); changed(); });
    text.addEventListener('input', () => { item.text = text.value; changed(); });
    row.append(box, text);
    if (onRemove) {
      const remove = el('button', { type: 'button', class: 'text-link remove', 'aria-label': `Remove ${label}` }, '×');
      remove.addEventListener('click', onRemove);
      row.append(remove);
    }
    return { row, text };
  }

  function renderTop3() {
    $('#top3').replaceChildren(...day.top3.map((item, i) => {
      const slot = el('div', { class: 'slot' });
      slot.append(el('p', { class: 'label' }, `Top 3 · ${i + 1}`), itemRow(item, { label: `Top ${i + 1}` }).row);
      return slot;
    }));
  }

  function renderTodos(focusLast = false) {
    const rows = day.todos.map((item, i) => {
      const { row, text } = itemRow(item, {
        label: `To-do ${i + 1}`,
        onRemove: () => { day.todos = day.todos.filter((t) => t !== item); renderTodos(); changed(); },
      });
      text.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); addTodo(); }
      });
      if (item.moved) {
        row.classList.add('moved');
        row.querySelector('input[type="checkbox"]').disabled = true;
        text.readOnly = true;
        const where = el('span', { class: 'moved-to' }, `→ ${turnLabel(item.moved)}`);
        where.title = `Moved to ${dayTitle(item.moved, today)}`;
        text.after(where);
      }
      return { row, text };
    });
    $('#todos').replaceChildren(...rows.map((r) => r.row));
    if (focusLast && rows.length) rows[rows.length - 1].text.focus();
  }

  function addTodo() {
    day.todos.push({ id: Math.random().toString(36).slice(2), text: '', done: false });
    renderTodos(true);
    changed();
  }

  // ---- Meetings (v22, Val 2026-11-30): a backup to Outlook's reminders ----
  // Name, then start time. On today's page a meeting turns red at its start (for 15 minutes)
  // with a gentle chime, once; the 🔔 link switches the chime off and on (kept in this browser).
  function renderMeetings(focusLast = false) {
    const rows = day.meetings.map((meeting, i) => {
      const row = el('div', { class: 'item meeting', 'data-meeting': meeting.id });
      const text = el('input', { type: 'text', class: 'line', placeholder: 'Meeting', 'aria-label': `Meeting ${i + 1}` });
      text.value = meeting.text;
      text.addEventListener('input', () => { meeting.text = text.value; changed(); });
      text.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); time.focus(); } });
      const time = el('input', { type: 'time', class: 'meet-time', 'aria-label': `Meeting ${i + 1} start time` });
      time.value = meeting.time;
      const setTime = () => { meeting.time = TIME.test(time.value) ? time.value : ''; changed(); markMeetings(); };
      time.addEventListener('input', setTime);
      time.addEventListener('change', setTime);
      const remove = el('button', { type: 'button', class: 'text-link remove', 'aria-label': `Remove meeting ${i + 1}` }, '×');
      remove.addEventListener('click', () => { day.meetings = day.meetings.filter((m) => m !== meeting); renderMeetings(); changed(); });
      row.append(text, time, remove);
      return { row, text };
    });
    $('#meetings').replaceChildren(...rows.map((r) => r.row));
    markMeetings();
    if (focusLast && rows.length) rows[rows.length - 1].text.focus();
  }
  function addMeeting() {
    day.meetings.push({ id: newId(), text: '', time: '' });
    renderMeetings(true);
  }

  const SOUND_KEY = 'pomopal.planner.meetingSound';
  const CHIMED_KEY = 'pomopal.planner.chimed';
  let meetingSound = true;
  try { meetingSound = globalScope.localStorage.getItem(SOUND_KEY) !== 'off'; } catch { /* on */ }
  function renderSound() {
    const link = $('#meeting-sound');
    link.textContent = meetingSound ? '🔔 On' : '🔕 Off';
    link.setAttribute('aria-pressed', String(meetingSound));
    link.setAttribute('aria-label', meetingSound ? 'Meeting chime is on' : 'Meeting chime is off');
  }
  // Browsers only play sound after a click or key press on the page: the first one unlocks it.
  let audio = null;
  const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
  function unlockAudio() {
    if (!AudioCtx) return;
    try { audio ||= new AudioCtx(); if (audio.state === 'suspended') audio.resume(); } catch { /* no sound */ }
  }
  function chime() {
    if (!meetingSound || !AudioCtx) return;
    try {
      audio ||= new AudioCtx();
      if (audio.state === 'suspended') audio.resume();
      const start = audio.currentTime + 0.05;
      [659.25, 783.99, 1046.5].forEach((frequency, i) => { // three soft rising notes
        const osc = audio.createOscillator();
        const gain = audio.createGain();
        osc.type = 'sine';
        osc.frequency.value = frequency;
        const at = start + i * 0.28;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.18, at + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
        osc.connect(gain).connect(audio.destination);
        osc.start(at);
        osc.stop(at + 0.95);
      });
    } catch { /* no sound */ }
  }
  const clockNow = () => (typeof globalScope.PomoPlannerClock === 'function' ? globalScope.PomoPlannerClock() : new Date());
  function chimedToday(date) {
    try {
      const saved = JSON.parse(globalScope.localStorage.getItem(CHIMED_KEY) || '{}');
      return saved.date === date && Array.isArray(saved.keys) ? saved.keys : [];
    } catch { return []; }
  }
  // Red / muted on today's page, and the chime for a meeting that has just started.
  function markMeetings() {
    const nowDate = clockNow();
    const isToday = current === dayKey(nowDate);
    const chimed = chimedToday(dayKey(nowDate));
    let ring = false;
    day.meetings.forEach((meeting) => {
      const row = doc.querySelector(`[data-meeting="${meeting.id}"]`);
      const state = isToday && meeting.text.trim() ? meetingState(meeting.time, nowDate) : '';
      row?.classList.toggle('now', state === 'now');
      row?.classList.toggle('past', state === 'past');
      const key = `${meeting.id}@${meeting.time}`;
      if (state === 'now' && !chimed.includes(key)) { chimed.push(key); ring = true; }
    });
    if (ring) {
      try { globalScope.localStorage.setItem(CHIMED_KEY, JSON.stringify({ date: dayKey(nowDate), keys: chimed })); } catch { /* chimes again after a reload */ }
      chime();
    }
  }
  function renderClock() {
    $('#clock').textContent = clockNow().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function tickMeetings() { renderClock(); markMeetings(); }

  function readSessions() {
    try { return log.parseSessions(globalScope.localStorage.getItem(SESSIONS_KEY)); } catch { return []; }
  }

  function renderTime() {
    const list = sessionsOn(readSessions().filter((x) => x.category === book), current); // this side's sessions (v25)
    const box = $('#time-list');
    const toggle = $('#time-toggle');
    toggle.hidden = !list.length;
    box.hidden = !list.length || !timeShown;
    toggle.textContent = timeShown ? 'Hide' : 'Show';
    toggle.setAttribute('aria-expanded', String(timeShown && list.length > 0));
    if (!list.length) { $('#time-total').textContent = 'No timer sessions this day'; box.replaceChildren(); return; }
    const minutes = list.reduce((total, s) => total + (Number(s.durationMinutes) || 0), 0);
    const rows = list.map((s) => {
      const row = el('div', { class: 'session' });
      const head = el('p', { class: 'session-head' });
      head.append(
        el('span', { class: 't' }, String(s.time || '').slice(0, 5)),
        el('span', { class: 'a' }, s.activity || ''),
        el('span', { class: 'm' }, `${log.formatDuration(Number(s.durationMinutes) || 0)} · ${log.CATEGORIES[s.category] || ''}`),
      );
      row.append(head);
      if (s.note) {
        const note = el('div', { class: 'note-view session-note' });
        showNote(note, s.note);
        row.append(note);
      }
      return row;
    });
    $('#time-total').textContent = `${log.formatDuration(minutes)} · ${list.length} ${list.length === 1 ? 'session' : 'sessions'}`;
    box.replaceChildren(...rows);
  }

  async function renderCarried() {
    let carried = null;
    try {
      const days = [];
      for (let back = 1; back <= CARRY_DAYS; back += 1) {
        const found = await backend.get(shiftDay(current, -back));
        if (found) days.push(found);
      }
      carried = carriedFocus(days, current);
    } catch { carried = null; }
    $('#carried').hidden = !carried;
    if (!carried) return;
    const when = dayTitle(carried.from, today);
    $('#carried-label').textContent = `From ${['Today', 'Yesterday', 'Tomorrow'].includes(when) ? when.toLowerCase() : when}`;
    showNote($('#carried-text'), carried.text);
  }

  // The small calendar (v18): a dot on each day with notes; a click opens that day.
  let shownMonth = current.slice(0, 7);
  let noteDays = new Set();
  function renderCalendar() {
    const [y, m] = shownMonth.split('-').map(Number);
    const first = new Date(y, m - 1, 1, 12);
    $('#month-name').textContent = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const start = shiftDay(dayKey(first), -((first.getDay() + 6) % 7)); // weeks start on Monday
    const cells = [];
    ['M', 'T', 'W', 'T', 'F', 'S', 'S'].forEach((d) => cells.push(el('span', { class: 'dow', 'aria-hidden': 'true' }, d)));
    for (let i = 0; i < 42; i += 1) {
      const key = shiftDay(start, i);
      const kinds = [key.slice(0, 7) !== shownMonth && 'out', key === today && 'today', key === current && 'on', noteDays.has(key) && 'has'].filter(Boolean);
      const cell = el('button', { type: 'button', class: kinds.join(' '), 'aria-label': `${fullDate(key)}${noteDays.has(key) ? ', has notes' : ''}` }, String(Number(key.slice(8))));
      if (key === current) cell.setAttribute('aria-current', 'date');
      cell.addEventListener('click', () => { $('#calendar').classList.remove('open'); $('#cal-toggle').setAttribute('aria-expanded', 'false'); openDay(key); });
      cells.push(cell);
    }
    $('#cal-grid').replaceChildren(...cells);
  }
  async function renderRecent() {
    try { noteDays = new Set((await backend.all()).filter((d) => !isEmptyDay(d)).map((d) => d.date)); } catch { noteDays = new Set(); }
    renderCalendar();
  }
  const turnLabel = (key) => dateOf(key).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' });

  function renderDay() {
    $('#day-title').textContent = dateOf(current).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
    $('#day-title').title = fullDate(current);
    $('#today-word').hidden = current !== today;
    $('#go-today').hidden = current === today;
    $('#prev-day').textContent = `‹ ${turnLabel(shiftDay(current, -1))}`;
    $('#next-day').textContent = `${turnLabel(shiftDay(current, 1))} ›`;
    plannerTitle = `Planner · ${dayTitle(current, today)}`;
    mirrorTimer();
    shownMonth = current.slice(0, 7);
    renderCalendar();
    $('#frog-text').value = day.frog.text;
    $('#frog-done').checked = day.frog.done;
    $('.slot.frog .item').classList.toggle('done', day.frog.done);
    renderTop3();
    day.meetings = sortMeetings(day.meetings); // earliest first when the day opens (not while typing)
    renderMeetings();
    renderTodos();
    // Newest entry open, earlier ones closed to a one-line preview (keeps the day tidy).
    openEntries.clear();
    if (day.entries.length) openEntries.add(day.entries[day.entries.length - 1].id);
    renderEntries();
    tomorrow.value = day.tomorrow;
    linkify(tomorrow);
    renderTime();
    renderFolder(); // the folder line names this day's own Word file
  }

  async function openDay(key) {
    await flush();
    current = key;
    // The folder is the Planner's home (v20): the day's backup there is read first, so a day
    // written on another computer, or lost from this browser, opens with all its notes.
    if (folder.state === 'on') {
      try { await folderWork(async () => pullDay(key, await backupDir())); } catch { /* the browser's copy still opens */ }
    }
    let stored;
    try { stored = await backend.get(key); } catch { problem('Planner notes can\'t be opened in this browser right now. Nothing was changed.'); return; }
    day = normaliseDay(stored, key);
    dirty = false;
    if (!loaded) { loaded = true; lockStatic(false); }
    renderDay();
    renderCarried();
    renderRecent();
    $('#save-state').textContent = '';
    if (key === dayKey(new Date())) await carryTodosIn();
  }

  // Opening today brings the unticked to-dos of the last day with to-dos (v27). Today is saved
  // first; then that day marks them "moved", so they never come twice.
  async function carryTodosIn() {
    let carry = null;
    let all = [];
    try { all = await backend.all(); carry = carryTodos(all, current); } catch { return; }
    if (!carry) return;
    const target = current;
    const have = new Set(day.todos.map((t) => t.text.trim()));
    const add = carry.todos.filter((t) => !have.has(t.text.trim()));
    if (add.length) {
      day.todos = [...day.todos.filter((t) => t.text.trim()), ...add.map((t) => ({ id: newId(), text: t.text, done: false })), ...day.todos.filter((t) => !t.text.trim())];
      dirty = true;
      renderTodos();
      await flush();
      if (dirty || current !== target) return; // not saved: the old day stays as it was
    }
    const ids = new Set(carry.todos.map((t) => t.id));
    const old = normaliseDay(all.find((d) => d.date === carry.from), carry.from);
    old.todos = old.todos.map((t) => (ids.has(t.id) ? { ...t, moved: target } : t));
    try {
      await backend.put({ ...old, updatedAt: new Date().toISOString() });
      channel?.postMessage({ saved: carry.from });
      if (folder.state === 'on' || folder.state === 'paused') queueExport(carry.from);
      queueOnline();
      renderRecent();
    } catch { /* they may come again next time: today never gets the same text twice */ }
  }

  function changed() {
    if (broken || !loaded) return;
    dirty = true;
    $('#save-state').textContent = 'Saving…';
    globalScope.clearTimeout(timer);
    timer = globalScope.setTimeout(flush, 500);
  }

  async function flush() {
    globalScope.clearTimeout(timer);
    if (!dirty || broken) return;
    day.entries.forEach((entry) => { const editor = editors.get(entry.id); if (editor) entry.text = editor.value; });
    day.tomorrow = tomorrow.value;
    const toSave = { ...day, meetings: day.meetings.filter((m) => m.text.trim() || m.time), entries: day.entries.filter((e) => !blankEntry(e)), updatedAt: new Date().toISOString() };
    dirty = false;
    try {
      await backend.put(JSON.parse(JSON.stringify(toSave)));
      $('#save-state').textContent = 'Saved';
      channel?.postMessage({ saved: toSave.date });
      if (folder.state === 'on' || folder.state === 'paused') queueExport(toSave.date);
      queueOnline();
      renderRecent();
    } catch {
      dirty = true;
      $('#save-state').textContent = 'Not saved — this browser refused. Keep this tab open and try again.';
    }
  }

  $('#frog-text').addEventListener('input', () => { day.frog.text = $('#frog-text').value; changed(); });
  $('#frog-done').addEventListener('change', () => { day.frog.done = $('#frog-done').checked; $('.slot.frog .item').classList.toggle('done', day.frog.done); changed(); });
  $('#add-todo').addEventListener('click', addTodo);
  $('#add-meeting').addEventListener('click', addMeeting);
  $('#meeting-sound').addEventListener('click', () => {
    meetingSound = !meetingSound;
    try { globalScope.localStorage.setItem(SOUND_KEY, meetingSound ? 'on' : 'off'); } catch { /* this visit only */ }
    renderSound();
    if (meetingSound) { unlockAudio(); chime(); } // a sample, so you know what it sounds like
  });
  renderSound();
  doc.addEventListener('pointerdown', unlockAudio, true);
  doc.addEventListener('keydown', unlockAudio, true);
  renderClock();
  globalScope.setInterval(tickMeetings, 5000);
  $('#new-entry').addEventListener('click', newEntry);
  tomorrow.addEventListener('input', changed);
  // ---- OneDrive folder (Val 2026-11-27): each changed day saved as a Word file, plus a backup ----
  // Edge/Chrome on a computer only (File System Access). The folder is picked once; after a
  // browser restart one click allows it again. A Word file changed outside PomoPal is never
  // replaced. The backup (PomoPal backup/<date>.json, with its screenshots) is what Restore reads.
  const folder = { handle: null, state: 'none', note: '' };
  const canPickFolder = typeof globalScope.showDirectoryPicker === 'function';
  let exportTimer = null;
  const pendingExport = new Set();

  // What the folder line says (v19, Val 2026-11-30): where the files go, and this day's own file.
  let savedInfo = {}; // what was saved, per day (the 'exported' setting)
  const dayProblems = new Map(); // day → why its Word file couldn't be saved
  const timeOf2 = (iso) => (iso ? timeOf(iso) : '');
  // ---- Online text (v28, Val 2026-12-02): the phone gets the same days ----
  // Text only, locked on the device with the timer's online-saving key; screenshots stay here and
  // in the save folder. Works once logged in from the Log. Each side (Work / Personal) has its own.
  const websync = globalScope.PomoWebSync;
  const plannerSync = globalScope.PomoPlannerSync;
  const webConfig = globalScope.PomoWebConfig;
  let online = null;
  if (websync && plannerSync && webConfig?.url && webConfig?.anonKey && globalScope.crypto?.subtle) {
    try {
      const randomBytes = (n) => globalScope.crypto.getRandomValues(new Uint8Array(n));
      const store = { clearSynced: () => 0, unsynced: () => [], markSynced() {}, merge() {} }; // the timer's sessions aren't handled here
      const sync = websync.createSync({ config: webConfig, storage: globalScope.localStorage, store, fetch: (...args) => globalScope.fetch(...args), subtle: globalScope.crypto.subtle, randomBytes });
      online = plannerSync.createPlannerSync({ sync, websync, storage: globalScope.localStorage, subtle: globalScope.crypto.subtle, randomBytes });
    } catch { online = null; }
  }
  const onlineInfo = { state: online ? 'off' : 'none', at: '' };
  function renderOnline() {
    const line = $('#online-state');
    line.hidden = onlineInfo.state === 'none';
    line.textContent = {
      none: '',
      off: 'Online: off. Log in from the Log to have this text on your phone too.',
      on: `Text also saved online, locked${onlineInfo.at ? ` · ${timeOf(onlineInfo.at)}` : ''}. Screenshots stay on this computer.`,
      setup: 'Online saving for notes isn\'t set up in Supabase yet.',
      offline: 'Online: couldn\'t reach it just now. It tries again in 2 minutes.',
    }[onlineInfo.state];
  }
  let onlineChain = Promise.resolve();
  let onlineTimer = null;
  function syncOnline() {
    globalScope.clearTimeout(onlineTimer);
    const next = onlineChain.then(syncOnlineNow);
    onlineChain = next.catch(() => {});
    return next;
  }
  function queueOnline(wait = 3000) {
    if (!online) return;
    globalScope.clearTimeout(onlineTimer);
    onlineTimer = globalScope.setTimeout(syncOnline, wait);
  }
  async function syncOnlineNow() {
    if (!online || broken || !loaded) return;
    const before = onlineInfo.state;
    if (!online.signedIn()) {
      onlineInfo.state = 'off';
      if (before !== 'off') renderFolder();
      return;
    }
    try {
      const synced = (await backend.getSetting('onlineSynced')) || {};
      const pulled = (await backend.getSetting('onlinePulled')) || '';
      // Two minutes of overlap, so a change saved at the same moment isn't missed.
      const since = pulled ? new Date(new Date(pulled).getTime() - 120000).toISOString() : '';
      const { days, latest } = await online.pull(book, since);
      let reopen = false;
      for (const remote of days) {
        const here = await backend.get(remote.date);
        const choice = onlineChoice(here, { ...normaliseDay(remote, remote.date), updatedAt: remote.updatedAt || '' }, synced[remote.date]);
        if (choice.day) {
          await backend.put(choice.day);
          if (folder.state === 'on' || folder.state === 'paused') queueExport(remote.date);
          if (remote.date === current) reopen = true;
        }
        if (choice.synced !== undefined) synced[remote.date] = choice.synced;
      }
      const pending = (await backend.all()).filter((d) => (d.updatedAt || '') !== (synced[d.date] || '') && (!isEmptyDay(d) || synced[d.date]));
      if (pending.length) {
        await online.push(book, pending);
        pending.forEach((d) => { synced[d.date] = d.updatedAt || ''; });
      }
      await backend.putSetting('onlineSynced', synced);
      if (latest && latest !== pulled) await backend.putSetting('onlinePulled', latest);
      onlineInfo.state = 'on';
      onlineInfo.at = new Date().toISOString();
      if (reopen && !dirty) await openDay(current);
      else if (days.length) renderRecent();
    } catch (error) {
      onlineInfo.state = error instanceof plannerSync.NotSetUp ? 'setup' : error instanceof websync.AuthEnded ? 'off' : 'offline';
    }
    renderFolder();
  }
  if (online) globalScope.setInterval(syncOnline, 120000);

  // The save folder (v25, Val 2026-12-02): a folder icon top right with a dot — green saved, red
  // not saved, grey no folder yet. Its box says where the days go, with Change folder and Restore.
  const folderBox = $('#folder-box');
  const folderButton = $('#folder-btn');
  function renderFolder() {
    const name = folder.handle?.name || '';
    const link = $('#folder-link');
    const dayLine = $('#folder-day');
    const noteLine = $('#folder-note');
    $('#folder-title').textContent = `Save folder · ${BOOKS[book]}`;
    link.hidden = false;
    dayLine.textContent = '';
    noteLine.textContent = '';
    $('#restore-link').hidden = true;
    const dot = (state, title) => { folderButton.dataset.state = state; folderButton.title = title; folderButton.setAttribute('aria-label', title); };
    renderOnline();
    if (!canPickFolder) {
      $('#folder-state').textContent = 'This browser can\'t save to a folder. Use Edge or Chrome on a computer.';
      link.hidden = true;
      // Here (a phone) the dot shows online saving instead (v28).
      if (onlineInfo.state === 'on') dot('saved', 'Text saved online');
      else if (onlineInfo.state === 'offline' || onlineInfo.state === 'setup') dot('unsaved', 'Not saved online: click to see why');
      else dot('none', 'Save folder: not available in this browser');
      return;
    }
    if (folder.state === 'none') { $('#folder-state').textContent = 'Not saving to a folder yet. Each day can be saved as its own Word file.'; link.textContent = 'Choose folder…'; dot('none', 'Save folder: none chosen yet'); }
    if (folder.state === 'paused') { $('#folder-state').textContent = `Saving to “${name}” is paused until you allow it.`; link.textContent = 'Allow again'; dot('unsaved', 'Not saved: click to allow the folder again'); }
    if (folder.state === 'error') { $('#folder-state').textContent = folder.note; link.textContent = 'Allow again'; dot('unsaved', 'Not saved: click to see why'); }
    if (folder.state !== 'on') return;
    $('#folder-state').textContent = `Each day is saved as its own Word file in “${name}”.`;
    const rec = savedInfo[current];
    const savedTo = rec?.savedTo || (rec ? fileNameFor(current) : '');
    if (dayProblems.has(current)) dayLine.textContent = dayProblems.get(current);
    else if (savedTo) {
      dayLine.textContent = `This day: ${savedTo}${rec.at ? ` · saved ${timeOf2(rec.at)}` : ''}`
        + (savedTo === copyNameFor(current) ? ' (the first file was changed outside PomoPal, so it was kept as it is)' : '');
    } else dayLine.textContent = 'This day gets its file once something is written in it.';
    noteLine.textContent = folder.note;
    link.textContent = 'Change folder';
    $('#restore-link').hidden = false;
    if (dayProblems.has(current)) dot('unsaved', 'Not saved: click to see why');
    else dot('saved', `Saved to “${name}”`);
  }
  function setFolderBox(open) {
    folderBox.hidden = !open;
    folderButton.setAttribute('aria-expanded', String(open));
  }
  folderButton.addEventListener('click', () => setFolderBox(folderBox.hidden));
  doc.addEventListener('click', (event) => {
    if (!folderBox.hidden && !event.target?.closest?.('#folder-box, #folder-btn')) setFolderBox(false);
  });
  doc.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !folderBox.hidden) { setFolderBox(false); folderButton.focus(); } });

  async function exportedRecords() { return (await backend.getSetting('exported')) || {}; }

  // Folder work runs one job at a time, so reading and writing a day's files never cross.
  let folderChain = Promise.resolve();
  function folderWork(job) {
    const next = folderChain.then(job);
    folderChain = next.catch(() => {});
    return next;
  }
  async function backupDir(create = false) {
    try { return await folder.handle.getDirectoryHandle(BACKUP_DIR, { create }); } catch (error) {
      if (create) throw error;
      return null;
    }
  }
  async function readBackup(dir, date) {
    if (!dir) return null;
    try {
      const data = JSON.parse(await (await (await dir.getFileHandle(`${date}.json`)).getFile()).text());
      return data?.day?.date === date ? data : null;
    } catch { return null; }
  }
  async function restoreImages(backup, date) {
    for (const [id, image] of Object.entries(backup?.images || {})) {
      if (!(await backend.getImage(id))) await backend.putImage({ id, ...image, day: date });
    }
  }
  // Before a backup is replaced by one with less in it, the old one is kept in
  // "PomoPal backup/Earlier versions" (v20).
  async function keepEarlier(dir, date, backup) {
    const when = new Date(backup.savedAt || Date.now());
    const stamp = Number.isNaN(when.getTime()) ? 'earlier' : `${dayKey(when)} ${pad(when.getHours())}.${pad(when.getMinutes())}.${pad(when.getSeconds())}`;
    const earlier = await dir.getDirectoryHandle(EARLIER_DIR, { create: true });
    await writeFile(earlier, `${date} (saved ${stamp}).json`, JSON.stringify(backup, null, 1));
  }
  const now = () => new Date().toISOString();
  // The day here is now the folder's copy: it counts as saved there (no new Word copies).
  const markRead = async (date, updatedAt) => {
    const records = await exportedRecords();
    records[date] = { ...(records[date] || {}), backup: updatedAt || '', updatedAt: updatedAt || '' };
    await backend.putSetting('exported', records);
    savedInfo = records;
  };

  // Brings one day in from the folder's backup, unless the backup is what this browser last
  // wrote there. Nothing in either is lost: the two are merged. True when this browser changed.
  async function pullDay(date, dir) {
    const backup = await readBackup(dir, date);
    if (!backup) return false;
    const rec = (await exportedRecords())[date];
    const theirs = String(backup.day.updatedAt || '');
    if (rec && rec.backup === theirs) return false;
    await restoreImages(backup, date);
    const here = await backend.get(date);
    if (!here || isEmptyDay(here)) {
      if (isEmptyDay(backup.day)) return false;
      await backend.put(backup.day);
      await markRead(date, theirs);
      return true;
    }
    if (contentOf(here) === contentOf(backup.day)) { await markRead(date, theirs); return false; }
    const backupNewer = theirs > String(here.updatedAt || '');
    const { day: merged, added } = backupNewer ? mergeDays(backup.day, here) : mergeDays(here, backup.day);
    if (contentOf(merged) === contentOf(here)) { queueExport(date); return false; } // this browser has it all: the folder gets it
    if (backupNewer && !added) {
      await backend.put(backup.day); // the folder's newer copy, which has everything this one had
      await markRead(date, theirs);
      return true;
    }
    await backend.put({ ...merged, date, updatedAt: now() });
    queueExport(date);
    return true;
  }

  // Every day in the folder's backup (when the folder is connected, and with Restore).
  async function pullAll() {
    const dir = await backupDir();
    if (!dir) return { changed: 0, current: false };
    let changed = 0;
    let currentChanged = false;
    for await (const [name, handle] of dir.entries()) {
      const date = /^(\d{4}-\d{2}-\d{2})\.json$/.exec(name)?.[1];
      if (!date || handle.kind !== 'file' || (date === current && dirty)) continue;
      if (await pullDay(date, dir)) { changed += 1; if (date === current) currentChanged = true; }
    }
    return { changed, current: currentChanged };
  }

  async function writeFile(dir, name, data) {
    const handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(data);
    await writable.close();
    return handle.getFile();
  }

  // How a file in the folder stands: 'none' (not there), 'ours' (as PomoPal left it: same date
  // and size, or the same words — OneDrive or company settings may add hidden details), or
  // 'edited' (its words were changed outside PomoPal, or PomoPal has no record of it).
  async function fileState(name, known, checks = []) {
    let file;
    try { file = await (await folder.handle.getFileHandle(name)).getFile(); } catch { return 'none'; }
    // No record of it (e.g. this browser was cleared), but it already has exactly these words: nothing to lose (v20).
    // Also when its words are what the folder's backup of this day would give: PomoPal wrote it.
    if (!known) return checks.filter(Boolean).includes(await globalScope.PomoDocx.textCheck(new Uint8Array(await file.arrayBuffer()))) ? 'ours' : 'edited';
    if (file.lastModified === known.modified && file.size === known.size) return 'ours';
    if (known.check && (await globalScope.PomoDocx.textCheck(new Uint8Array(await file.arrayBuffer()))) === known.check) return 'ours';
    return 'edited';
  }

  // Writes one day's Word file and backup. Returns a note for the day, or ''.
  async function exportDay(date) {
    let stored = await backend.get(date);
    if (!stored) return '';
    const dir = await backupDir(true);
    // v20: a backup is never replaced by one with less in it. A backup this browser didn't
    // write (another computer, or this browser was cleared) is merged in first; an old backup
    // is kept in Earlier versions whenever the new one drops something.
    const existing = await readBackup(dir, date);
    let backupCheck = '';
    if (existing) {
      try { backupCheck = await globalScope.PomoDocx.textCheck(globalScope.PomoDocx.dayDocument(daySections(existing.day, readSessions(), existing.images || {}))); } catch { backupCheck = ''; }
      const ours = (await exportedRecords())[date]?.backup === String(existing.day.updatedAt || '');
      if (!ours) {
        await restoreImages(existing, date);
        const backupNewer = String(existing.day.updatedAt || '') > String(stored.updatedAt || '');
        const { day: merged } = backupNewer ? mergeDays(existing.day, stored) : mergeDays(stored, existing.day);
        if (contentOf(merged) !== contentOf(stored)) {
          stored = { ...merged, date, updatedAt: now() };
          await backend.put(stored);
          if (date === current && !dirty) { day = normaliseDay(stored, date); renderDay(); }
          channel?.postMessage({ saved: date });
        }
      }
      if (contentOf(existing.day) !== contentOf(stored) && (!ours || dropsSomething(existing.day, stored))) await keepEarlier(dir, date, existing);
    }
    const d = normaliseDay(stored, date);
    const images = {};
    for (const id of d.entries.flatMap((e) => imagesIn(e.text))) {
      const image = await backend.getImage(id);
      if (image) images[id] = { type: image.type, dataUrl: image.dataUrl };
    }
    await writeFile(dir, `${date}.json`, JSON.stringify({ format: 1, savedAt: new Date().toISOString(), day: stored, images }, null, 1));
    const records = await exportedRecords();
    records[date] = { ...(records[date] || {}), backup: String(stored.updatedAt || '') };
    if (isEmptyDay(d)) { await backend.putSetting('exported', records); savedInfo = records; return ''; }
    const old = records[date] || {};
    // Records from before v19 knew only the main file's date and size.
    const files = old.files || (old.modified !== undefined ? { [fileNameFor(date)]: { modified: old.modified, size: old.size, check: '' } } : {});
    const docx = globalScope.PomoDocx.dayDocument(daySections(d, readSessions(), images));
    const check = await globalScope.PomoDocx.textCheck(docx);
    let name = fileNameFor(date);
    if ((await fileState(name, files[name], [check, backupCheck])) === 'edited') {
      name = copyNameFor(date);
      if ((await fileState(name, files[name], [check, backupCheck])) === 'edited') {
        await backend.putSetting('exported', records);
        savedInfo = records;
        return `This day's Word files were both changed outside PomoPal, so neither was replaced. Your notes are safe here.`;
      }
    }
    const file = await writeFile(folder.handle, name, docx);
    files[name] = { modified: file.lastModified, size: file.size, check };
    records[date] = { ...records[date], updatedAt: stored.updatedAt || '', files, savedTo: name, at: new Date().toISOString() };
    await backend.putSetting('exported', records);
    savedInfo = records;
    return '';
  }

  const runExports = () => folderWork(runExportsNow);
  async function runExportsNow() {
    if (folder.state !== 'on') return;
    const dates = [...pendingExport];
    pendingExport.clear();
    for (const date of dates) {
      // The day being typed in goes once typing pauses (so the folder's notes merge in safely).
      if (date === current && dirty) { queueExport(date); continue; }
      try {
        const note = await exportDay(date);
        if (note) dayProblems.set(date, note); else dayProblems.delete(date);
      } catch (error) {
        if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') { folder.state = 'paused'; dates.forEach((x) => pendingExport.add(x)); renderFolder(); return; }
        folder.state = 'error';
        folder.note = `Couldn't save to “${folder.handle?.name}”: ${error?.message || 'the browser refused'}. Your notes are safe here.`;
        dates.forEach((x) => pendingExport.add(x));
        renderFolder();
        return;
      }
    }
    try { savedInfo = await exportedRecords(); } catch { /* keep what's shown */ }
    renderFolder();
  }

  function queueExport(date, wait = 3000) {
    pendingExport.add(date);
    globalScope.clearTimeout(exportTimer);
    exportTimer = globalScope.setTimeout(runExports, wait);
  }

  // Days changed since their last save to the folder (or never saved there) go next.
  async function catchUp() {
    const records = await exportedRecords();
    (await backend.all()).forEach((d) => {
      if (!isEmptyDay(d) && (records[d.date]?.updatedAt || '') !== (d.updatedAt || '')) pendingExport.add(d.date);
    });
    await runExports();
  }

  async function connect(handle, ask) {
    let permission = 'denied';
    try {
      permission = await handle.queryPermission({ mode: 'readwrite' });
      if (permission !== 'granted' && ask) permission = await handle.requestPermission({ mode: 'readwrite' });
    } catch { permission = 'denied'; }
    folder.handle = handle;
    folder.state = permission === 'granted' ? 'on' : 'paused';
    folder.note = '';
    try { savedInfo = await exportedRecords(); } catch { savedInfo = {}; }
    renderFolder();
    if (folder.state !== 'on') return;
    // Every day in the folder comes in first (v20), then this browser's changes go out.
    let pulled = { changed: 0, current: false };
    try { pulled = await folderWork(pullAll); } catch { /* saving still goes on */ }
    if (pulled.current && !dirty) await openDay(current);
    else if (pulled.changed) renderRecent();
    await catchUp();
  }

  $('#folder-link').addEventListener('click', async () => {
    if (broken || !loaded) return;
    if (folder.handle && folder.state !== 'on') { await connect(folder.handle, true); return; }
    let handle;
    try { handle = await globalScope.showDirectoryPicker({ id: book === 'dayjob' ? 'pomopal-planner' : `pomopal-planner-${book}`, mode: 'readwrite' }); } catch { return; } // closed without choosing
    try { await backend.putSetting('folder', handle); } catch { /* still used for this visit */ }
    if (folder.handle && folder.handle !== handle) await backend.putSetting('exported', {}); // a new folder gets every day
    await connect(handle, true);
  });

  // Restore: every day in the folder's backup, merged in (never replaces newer notes).
  $('#restore-link').addEventListener('click', async () => {
    if (folder.state !== 'on') return;
    await flush();
    let pulled;
    try {
      if (!(await backupDir())) throw new Error('no backup');
      pulled = await folderWork(pullAll);
    } catch {
      folder.note = 'nothing to restore in this folder';
      renderFolder();
      return;
    }
    const restored = pulled.changed;
    folder.note = restored ? `restored ${restored} ${restored === 1 ? 'day' : 'days'}` : 'nothing older to restore — your notes here are up to date';
    renderFolder();
    await openDay(current);
  });

  $('#prev-day').addEventListener('click', () => openDay(shiftDay(current, -1)));
  $('#next-day').addEventListener('click', () => openDay(shiftDay(current, 1)));
  $('#go-today').addEventListener('click', () => openDay(dayKey(new Date())));
  $('#month-prev').addEventListener('click', () => { shownMonth = shiftDay(`${shownMonth}-01`, -1).slice(0, 7); renderCalendar(); });
  $('#month-next').addEventListener('click', () => { shownMonth = shiftDay(`${shownMonth}-28`, 7).slice(0, 7); renderCalendar(); });
  $('#cal-toggle').addEventListener('click', () => {
    const open = $('#calendar').classList.toggle('open');
    $('#cal-toggle').setAttribute('aria-expanded', String(open));
  });
  $('#time-toggle').addEventListener('click', () => { timeShown = !timeShown; renderTime(); });

  // Leaving the tab or closing it saves straight away.
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) { flush().then(() => { if (pendingExport.size) runExports(); syncOnline(); }); return; }
    syncOnline();
    applyTheme();
    renderTime();
    tickMeetings();
    const now = dayKey(new Date());
    if (now !== today) { const wasToday = current === today; today = now; if (wasToday && !dirty) openDay(now); else renderDay(); }
  });
  globalScope.addEventListener('pagehide', () => { flush(); });
  // Closing the tab within half a second of typing: the browser asks first, so nothing is lost.
  globalScope.addEventListener('beforeunload', (event) => { if (dirty) { flush(); event.preventDefault(); event.returnValue = ''; } });
  // New timer sessions and theme changes from the timer tab show up here.
  globalScope.addEventListener('storage', (event) => {
    if (event.key === SESSIONS_KEY) renderTime();
    if (event.key === PREFS_KEY) applyTheme();
    if (event.key === globalScope.PomoWebSync?.AUTH_KEY) syncOnline(); // logged in (or out) from the Log
    // Work / Personal changed in another PomoPal tab: this page follows, so the timer and the
    // planner stay on the same side.
    if (event.key === BOOK_KEY && readBook() !== book && !switching) {
      switching = true;
      flush().catch(() => {}).then(reloadPage);
    }
  });
  // Another Planner tab saved this day: show its version if nothing is being typed here.
  if (channel) channel.onmessage = (event) => {
    if (event.data?.saved === current && !dirty) openDay(current);
    else renderRecent();
  };

  if (!backend) {
    renderDay();
    problem('This browser can\'t keep planner notes (storage is switched off, e.g. a private window). Open PomoPal in a normal window.');
    return;
  }
  renderFolder();
  backend.ready.then(async () => {
    if (!broken) $('#store-problem').hidden = true;
    await openDay(current);
    // The folder picked before: saving goes on if the browser still allows it.
    let handle = null;
    try { handle = await backend.getSetting('folder'); } catch { handle = null; }
    if (handle && canPickFolder) await connect(handle, false);
    await syncOnline();
  }).catch(() => {
    renderDay();
    problem('This browser can\'t keep planner notes (storage is switched off, e.g. a private window). Open PomoPal in a normal window.');
  });
  // For tests: lets a check wait for the save that typing started.
  globalScope.PomoPlannerFlush = flush;
  globalScope.PomoPlannerTick = tickMeetings;
  globalScope.PomoPlannerMirror = () => { mirrorTimer(); fitTimer(); };
  globalScope.PomoPlannerSyncNow = () => syncOnline();
  globalScope.PomoPlannerExportNow = () => { globalScope.clearTimeout(exportTimer); return runExports(); };
})(typeof window !== 'undefined' ? window : globalThis);
