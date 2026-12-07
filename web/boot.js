/* PaperDesk boot: opens the on-device database, then loads the app.

   Why: the workspace (notes, pictures, voice memos, PDFs) used to live in
   localStorage, which browsers cap at about 5 MB and which failed silently
   when full. It now lives in IndexedDB, which can hold hundreds of MB.

   PDStore keeps every stored value in memory, so the app can still read
   synchronously (PDStore.get) while writes go to IndexedDB in the background
   (PDStore.set). Values saved by older versions in localStorage are moved
   over on first launch and then removed from localStorage.

   If a write fails, PDStore says so loudly (a banner in the app), instead of
   losing changes without a word. */
(function () {
  'use strict';
  /* The small window sync opens to sign in again (sync-cloud.js signInWindow) comes back to this address with the
     provider's answer. It passes the answer to the app window through this site's own storage and closes,
     without starting a second copy of the app. If the provider needs the person (pick an account, approve again),
     the window shows its sign-in once instead. */
  try {
    const want = JSON.parse(localStorage.getItem('pd.auth.window') || 'null');
    const q = new URLSearchParams(location.hash.slice(1));
    if (want && q.get('state') && q.get('state') === want.state) {
      const err = q.get('error');
      if (err && !want.shown && /^(interaction_required|login_required|consent_required|account_selection_required)$/.test(err)
        && /^https:\/\/(accounts\.google\.com|login\.microsoftonline\.com)\//.test(want.next || '')) {
        localStorage.setItem('pd.auth.window', JSON.stringify({ ...want, shown: true }));
        location.replace(want.next);
        return;
      }
      localStorage.setItem('pd.auth.windowResult', JSON.stringify({ state: want.state, hash: location.hash.slice(1), at: Date.now() }));
      history.replaceState(null, '', location.pathname + location.search);   // the token leaves the address bar
      document.title = 'PaperDesk';
      document.body.textContent = '';
      const msg = document.createElement('p');
      msg.textContent = err ? 'Sign-in did not finish. You can close this window.' : 'Signed in. You can close this window.';
      msg.style.cssText = 'font: 16px system-ui, sans-serif; margin: 48px 24px; text-align: center';
      document.body.appendChild(msg);
      window.close();
      return;
    }
  } catch { /* storage blocked: start the app as usual */ }
  const DB_NAME = 'paperdesk';
  const STORE = 'kv';
  // Keys that move from localStorage to IndexedDB (big or important ones).
  const MOVE = (k) => k === 'paperdesk_workspace_v2' || k.startsWith('pd.file.') || /^pd\.sync\.[a-z]+\.(base|seen|uploaded|snapDays|snap\.\d{4}-\d{2}-\d{2})$/.test(k);
  const SCRIPTS = [
    // pure cores first: no DOM, no app; every later module may use them at load time
    'files-core.js', 'plan-core.js', 'columns-core.js', 'search-core.js', 'retrieve-core.js', 'markdown.js', 'notelinks-core.js', 'reminder-core.js', 'note-facts.js',
    'app.js', 'workspace-file.js', 'pwa-install.js', 'freeboard-helpers.js', 'freeboard-audio.js', 'freeboard-reminders.js', 'freeboard-snipper.js', 'freeboard-create.js', 'freeboard-render.js', 'freeboard-events.js', 'freeboard-menus.js', 'freeboard_features.js', 'config.js',
    'sync-core.js', 'sync-cloud.js', 'sync.js',
    'send-formats.js', 'send-catalog.js', 'send-connectors.js', 'send.js',
    'ai-render-text.js', 'ai-render-chart.js', 'ai-render-ink.js', 'ai-render-scene.js', 'ai-render-audio.js', 'audio-stream.js', 'ai-render-cloud.js', 'ai-render.js', 'ai.js', 'look.js',
    'tasks.js', 'kanban.js', 'fences.js', 'izzy-import.js', 'ai-tasks.js', 'notelinks.js', 'planning.js', 'views.js', 'savedviews.js', 'viewbar.js', 'explorer.js', 'doctext.js', 'focus.js', 'search.js', 'launch.js', 'capture.js', 'kanban-phone.js', 'move.js',
  ];

  const cache = new Map();
  const listeners = new Set();
  let db = null;
  let mode = 'idb';            // 'idb' | 'local' (fallback) | 'none'
  let failed = null;           // last write error, if any
  const pending = new Map();   // key -> value waiting to be written
  let flushTimer = 0;

  function emit() { for (const fn of listeners) try { fn(status()); } catch { /* ignore */ } }
  function status() { return { mode, failed: failed ? String(failed.message || failed) : '', pending: pending.size }; }

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in self)) { reject(new Error('IndexedDB is not available')); return; }
      // Some browsers (private modes, a stuck upgrade) never answer: give up after 8 s and use localStorage.
      setTimeout(() => reject(new Error('Opening the on-device database took too long')), 8000);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onblocked = () => reject(new Error('The database is blocked by another PaperDesk tab'));
    });
  }
  function readAll() {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly'); const os = tx.objectStore(STORE);
      const keysReq = os.getAllKeys(); const valsReq = os.getAll();
      tx.oncomplete = () => resolve(keysReq.result.map((k, i) => [k, valsReq.result[i]]));
      tx.onerror = () => reject(tx.error);
    });
  }
  function writeMany(entries) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite'); const os = tx.objectStore(STORE);
      for (const [k, v] of entries) { if (v == null) os.delete(k); else os.put(v, k); }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Saving was cancelled'));
    });
  }

  /* Writes run one after another, and flush() resolves only when everything set before it is written: a caller
     that awaits it (sync recording its base, a reload) must not go on while an earlier write is still running. */
  let writing = Promise.resolve();
  function flush() {
    const run = writing.then(flushOnce, flushOnce);
    writing = run.catch(() => {});
    return run;
  }
  async function flushOnce() {
    flushTimer = 0;
    if (!pending.size) return;
    const entries = [...pending.entries()]; pending.clear();
    if (mode === 'idb') {
      try { await writeMany(entries); if (failed) { failed = null; emit(); } }
      catch (e) {
        failed = e; for (const [k, v] of entries) if (!pending.has(k)) pending.set(k, v);
        emit(); clearTimeout(flushTimer); flushTimer = setTimeout(flush, 5000);   // try again
      }
    } else if (mode === 'local') {
      try { for (const [k, v] of entries) { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } if (failed) { failed = null; emit(); } }
      catch (e) { failed = e; emit(); }
    }
  }

  const PDStore = {
    get(k) { return cache.has(k) ? cache.get(k) : null; },
    set(k, v) {
      if (!MOVE(k) || mode === 'none') {      // small device-only settings stay in localStorage
        try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* blocked */ }
        if (v == null) cache.delete(k); else cache.set(k, v);
        return;
      }
      // Structured clone now, so later changes to the object are not saved by accident.
      let copy = v;
      if (typeof v === 'string') copy = v;     // strings are immutable: no copy needed (files can be megabytes)
      else try { copy = v == null ? null : (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v))); } catch { copy = JSON.parse(JSON.stringify(v)); }
      if (copy == null) cache.delete(k); else cache.set(k, copy);
      pending.set(k, copy);
      if (!flushTimer) flushTimer = setTimeout(flush, 50);
    },
    flush,
    status,
    /** Stored keys that start with `prefix`. */
    keys(prefix = '') { return [...cache.keys()].filter((k) => k.startsWith(prefix)); },
    onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** Bytes used and available for this site, when the browser says. */
    async estimate() { try { return await navigator.storage.estimate(); } catch { return null; } },
  };
  self.PDStore = PDStore;

  // Save what is pending when the page is hidden or closed.
  addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  addEventListener('pagehide', () => flush());

  /* A part of the app that fails to load (offline with an old cache, a blocked file) is said out loud,
     instead of leaving buttons that silently do nothing. */
  const failedScripts = [];
  function scriptFailed(src) {
    failedScripts.push(src);
    let el = document.getElementById('boot-warn');
    if (!el) {
      el = document.createElement('div'); el.id = 'boot-warn'; el.setAttribute('role', 'alert');
      el.innerHTML = '<span></span> <button type="button" class="btn">Reload</button>';
      el.querySelector('button').addEventListener('click', () => location.reload());
      document.body.appendChild(el);
    }
    el.querySelector('span').textContent = `Part of PaperDesk did not load (${failedScripts.join(', ')}), so some features may not work. Your notes are safe. Reload to try again.`;
  }
  self.PDBoot = { failedScripts };

  function loadScripts() {
    // If the page already finished loading, the app's own "load" listeners
    // would never run, so send them one after the last script.
    const late = document.readyState === 'complete';
    SCRIPTS.forEach((src, i) => {
      const s = document.createElement('script');
      s.src = src; s.async = false;            // keep the order
      const last = late && i === SCRIPTS.length - 1;
      s.onload = () => { if (last) dispatchEvent(new Event('load')); };
      s.onerror = () => { scriptFailed(src); if (last) dispatchEvent(new Event('load')); };
      document.body.appendChild(s);
    });
  }

  (async () => {
    try {
      db = await openDb();
      for (const [k, v] of await readAll()) cache.set(k, v);
      // Move values written by older versions.
      const moved = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!MOVE(k) || cache.has(k)) continue;
        try { const v = JSON.parse(localStorage.getItem(k)); if (v != null) { cache.set(k, v); moved.push([k, v]); } } catch { /* skip broken */ }
      }
      if (moved.length) { await writeMany(moved); for (const [k] of moved) localStorage.removeItem(k); }
      // Ask the browser not to clear this site's data when space runs low.
      try { navigator.storage?.persist?.(); } catch { /* not supported */ }
    } catch (e) {
      console.warn('PaperDesk: IndexedDB unavailable, using localStorage', e);
      mode = 'local'; failed = null;
      try {
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (MOVE(k)) try { cache.set(k, JSON.parse(localStorage.getItem(k))); } catch { /* skip */ }
        }
      } catch { mode = 'none'; }
    }
    // Small device settings: read through from localStorage.
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!cache.has(k)) try { cache.set(k, JSON.parse(localStorage.getItem(k))); } catch { /* not JSON */ }
      }
    } catch { /* blocked */ }
    loadScripts();
  })();
})();
