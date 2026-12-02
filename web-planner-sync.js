// PomoPal Planner: the text of each day saved online too (v28, Val 2026-12-02), so the phone
// (where Safari can't use a folder) has the same days.
// - Text only: Frog, Top 3, meetings, to-dos, journal text and Focus for tomorrow. Screenshots
//   stay in the browser and the save folder; the day only keeps a line saying where each one goes.
// - Locked on the device (AES-GCM) with the same key as the timer's online saving, so
//   Supabase only stores scrambled text. Even the row's name is scrambled (no dates show).
// - Uses the timer's login (log in from the Log); Work and Personal are kept apart.
(function initPlannerSync(globalScope) {
  const TABLE = '/rest/v1/planner_days';
  const enc = new TextEncoder();
  const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');

  class NotSetUp extends Error {}

  // One row per side and day; its name is a one-way scramble of (key, side, day).
  async function rowId(subtle, keyB64, book, date) {
    return hex(await subtle.digest('SHA-256', enc.encode(`pomopal-planner|${keyB64}|${book}|${date}`)));
  }

  function createPlannerSync({ sync, websync, storage, subtle, randomBytes }) {
    const keyB64 = () => storage.getItem(websync.LOCK_KEY) || '';
    // Logged in from the timer's Log (this page or another tab): read straight from storage.
    const signedIn = () => {
      try { return Boolean(sync.status().configured && JSON.parse(storage.getItem(websync.AUTH_KEY) || 'null')?.refresh_token && keyB64()); } catch { return false; }
    };

    // Saves these days (text) online; a day already there is replaced by the newer one.
    async function push(book, days) {
      if (!days.length) return;
      const key = await websync.importLock(subtle, keyB64());
      const rows = await Promise.all(days.map(async (day) => ({
        id: await rowId(subtle, keyB64(), book, day.date),
        data: await websync.lockSession(subtle, key, { book, day }, randomBytes),
      })));
      const r = await sync.request(`${TABLE}?on_conflict=id`, { method: 'POST', body: rows, headers: { Prefer: 'resolution=merge-duplicates,return=minimal' } });
      if (r.status === 404) throw new NotSetUp('planner_days missing');
      if (!r.ok) throw new Error(`Could not save online (${r.status})`);
    }

    // Days of this side changed online since `since` (Supabase's own clock). Returns
    // { days, latest } — latest is the newest change seen, for next time.
    async function pull(book, since) {
      const after = since ? `&updated_at=gt.${encodeURIComponent(since)}` : '';
      const r = await sync.request(`${TABLE}?select=data,updated_at&order=updated_at.asc${after}`);
      if (r.status === 404) throw new NotSetUp('planner_days missing');
      if (!r.ok) throw new Error(`Could not read online (${r.status})`);
      const key = await websync.importLock(subtle, keyB64());
      const days = [];
      let latest = since || '';
      for (const row of r.json || []) {
        if (String(row.updated_at || '') > latest) latest = String(row.updated_at);
        try {
          const plain = await websync.unlockSession(subtle, key, row.data);
          if (plain?.book === book && plain.day?.date) days.push(plain.day);
        } catch { /* not readable with this password */ }
      }
      return { days, latest };
    }

    return { signedIn, push, pull };
  }

  const exportsObject = { createPlannerSync, rowId, NotSetUp, TABLE };
  if (typeof module !== 'undefined' && module.exports) module.exports = exportsObject;
  globalScope.PomoPlannerSync = exportsObject;
})(typeof window !== 'undefined' ? window : globalThis);
