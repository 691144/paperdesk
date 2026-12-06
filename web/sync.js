/* PaperDesk sync: connects the app to the sync engine and the cloud
   providers, decides when to sync, and draws the Sync dialog. */
(function () {
  'use strict';
  const A = window.PaperDeskApp, Core = window.PDSyncCore, Cloud = window.PDCloud;
  if (!A || !Core || !Cloud) return;
  const { S, $, esc, toast, openDialog, renderAll, renderTopbar, save, findNote } = A;

  // Sync state (the last merged copy can be as big as the workspace) lives in IndexedDB via PDStore.
  const ls = window.PDStore ? { get: (k) => window.PDStore.get(k), set: (k, v) => window.PDStore.set(k, v) } : {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } },
  };
  const NAMES = { google: 'Google Drive', microsoft: 'OneDrive' };
  const ENGINE_KEYS = ['base', 'seen', 'uploaded', 'pending', 'account', 'orphans', 'sweptAt', 'baseAt'];
  const st = {
    type: ls.get('pd.sync.provider'), status: 'off', error: '', last: ls.get('pd.sync.last') || 0, engine: null, timer: 0,
    typingAt: 0, backoff: 0, retryAt: 0, applying: false, dialog: null,
    leader: false, ready: false, baseAtLoad: null, blobWarned: 0, renewing: false, renewShown: false,
  };

  const kvFor = (type) => { const pre = `pd.sync.${type}.`; return { get: (k) => ls.get(pre + k), set: (k, v) => ls.set(pre + k, v) }; };
  const provider = () => (st.type ? Cloud.providers[st.type] : null);
  const connected = () => !!provider()?.connected;
  function makeEngine() {
    st.engine = st.type ? new Core.SyncEngine({ provider: Cloud.providers[st.type], kv: kvFor(st.type), getBoards: () => S.boards, applyBoards, blobs: new Core.BlobStore(undefined, { is: A.isFileUrl, data: A.fileDataUrl }), flush: () => A.flushSave() }) : null;
  }
  const newId = () => 'n_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  /* ---------- applying changes from another device ---------- */
  function captureFocus() {
    const el = document.activeElement;
    const noteEl = el?.closest?.('.note');
    if (!noteEl || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return null;
    let sel = null, field = null;
    if (el.dataset.noteField) { sel = `[data-note-field="${el.dataset.noteField}"]`; field = el.dataset.noteField; }
    else if (el.dataset.taskEdit != null) sel = `[data-task-edit="${el.dataset.taskEdit}"]`;
    else if (el.classList.contains('edit-title')) { sel = '.edit-title'; field = 'title'; }
    else if (el.classList.contains('edit-body')) { sel = '.edit-body'; field = 'body'; }
    if (!sel) return null;
    const editing = S.editingId === noteEl.dataset.id;
    const before = editing && field ? findNote(noteEl.dataset.id)?.[field] : undefined;
    return { id: noteEl.dataset.id, sel, field, before, value: el.value, start: el.selectionStart, end: el.selectionEnd, editing };
  }
  function restoreFocus(f) {
    if (!f) return;
    const el = document.querySelector(`.note[data-id="${CSS.escape(f.id)}"] ${f.sel}`);
    if (!el) return;
    if (f.editing && el.value !== f.value) el.value = f.value;   // text not yet committed to the note
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(f.start, f.end); } catch { /* not a text field */ }
  }
  /* The note being typed in was also changed on another device, in the same field. The text being typed stays
     (and wins when it is committed), so the other device's version is kept as a conflict copy, as the sync
     merge does for edits that were both saved. */
  function keepTheirs(f) {
    if (!f?.editing || !f.field) return;
    const n = findNote(f.id); if (!n) return;
    const theirs = n[f.field];
    if (theirs === f.before || theirs === f.value) return;
    const board = S.boards.find((b) => (b.notes || []).some((x) => x.id === n.id)); if (!board) return;
    const copy = JSON.parse(JSON.stringify(n));
    delete copy.recording; delete copy.playing;
    Object.assign(copy, { id: newId(), title: 'Conflict copy · ' + (n.title || 'Untitled'), x: (n.x || 0) + 24, y: (n.y || 0) + 24 });
    board.notes.push(copy);
    toast('Another device changed the note you are editing. Its version is kept as a "Conflict copy" note.');
  }
  function applyBoards(boards) {
    if (!boards.length) return;
    const focus = captureFocus();
    st.applying = true;
    try {
      A.replaceBoards(boards);   // the app's one way to swap desks: checks them, keeps this device's zoom, drops gone selections
      S.undo = []; S.redo = [];   // older undo steps would undo the other device's changes
      keepTheirs(focus);
      renderAll();
      save();
    } finally { setTimeout(() => { st.applying = false; }, 400); }
    restoreFocus(focus);
  }

  /* ---------- only one window syncs ---------- */
  /* Two windows syncing the same workspace would each merge against what the other last shared, and a window
     whose notes are older would read the other's new notes as deleted. The first window holds a lock for as
     long as it is open; the others wait and take over when it closes. */
  const LOCK = 'paperdesk-sync';
  function claimLeadership() {
    if (!navigator.locks?.request) { st.leader = true; return Promise.resolve(true); }
    return new Promise((resolve) => {
      navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(false); waitForLeadership(); return undefined; }
        st.leader = true; resolve(true);
        return new Promise(() => {});   // held until this window closes
      }).catch(() => { st.leader = true; resolve(true); });
    });
  }
  function waitForLeadership() {
    navigator.locks.request(LOCK, () => {
      st.leader = true;
      // If the other window synced while this one was open, the notes here are older than what was shared.
      const now = st.type ? kvFor(st.type).get('baseAt') : null;
      if (st.type && connected() && now !== st.baseAtLoad) setStatus('stale');
      else { setStatus(st.type && connected() ? 'idle' : 'off'); run('auto'); }
      return new Promise(() => {});
    }).catch(() => { /* locks refused: this window stays a follower */ });
  }

  /* ---------- when to sync ---------- */
  function setStatus(status, error = '') {
    st.status = status; st.error = error;
    renderTopbar(); paintButton(); renderDialog();
  }
  const isTyping = () => Date.now() - st.typingAt < 1500;
  /** Waits at least `delay`, and never less than a back-off or Retry-After still running. */
  function schedule(delay = 2000) {
    clearTimeout(st.timer);
    if (st.engine && connected()) st.timer = setTimeout(() => run('auto'), Math.max(delay, st.retryAt - Date.now()));
  }
  /** Records when this device's changes were made while they cannot sync yet (offline, waiting to retry). */
  function track() { st.engine?.track().catch(() => {}); }
  async function run(trigger = 'auto', opts = {}) {
    if (!st.ready || !st.engine || !connected()) return;
    if (!st.leader) { if (st.status !== 'otherTab') setStatus('otherTab'); return; }
    if (st.status === 'stale') return;                              // needs a reload first
    if (st.status === 'paused' && trigger !== 'manual') { track(); return; }   // waits for the user's answer
    if (!navigator.onLine) { setStatus('offline'); track(); return; }
    // automatic syncs wait out a back-off; "Sync now" and coming back online do not
    if ((trigger === 'auto' || trigger === 'resume') && Date.now() < st.retryAt) { track(); schedule(); return; }
    if (isTyping() && trigger === 'auto') { schedule(1500); return; }
    setStatus('syncing');
    try {
      const r = await st.engine.sync(opts);
      st.last = Date.now(); ls.set('pd.sync.last', st.last); st.backoff = 0; st.retryAt = 0;
      setStatus('ok');
      if (r.skewMs > 5 * 60000 && !st.skewWarned) { st.skewWarned = true; toast(`A device's clock is about ${Math.round(r.skewMs / 60000)} minutes ahead of this one. Sync still keeps edits in order, but set its time to automatic.`); }
      if (r.copies) toast(`Merged changes from another device. ${r.copies === 1 ? 'A note was' : r.copies + ' notes were'} edited on both: the other version is kept as a "Conflict copy" note.`);
      else if (r.conflicts) toast(`Merged changes from another device (${r.conflicts} edited on both; the newer edit was kept).`);
      if (r.blobErrors && r.blobErrors !== st.blobWarned) toast(`${r.blobErrors === 1 ? 'An attachment' : r.blobErrors + ' attachments'} could not be uploaded. Sync tries again each time.`);
      st.blobWarned = r.blobErrors || 0;
    } catch (e) {
      if (e.code === 'mass-delete') { clearTimeout(st.timer); setStatus('paused', e.message); return; }
      if (e.code === 'auth') { setStatus('needsAuth', e.message); maybeRenew(trigger); return; }
      setStatus(e.code === 'network' ? 'offline' : 'error', e.message || String(e));
      // a newer PaperDesk wrote the file: nothing will change until this one is updated
      st.backoff = e.code === 'format' ? 30 * 60000 : Math.min(Math.max(st.backoff * 2, 15000), 300000);
      const wait = Math.max(st.backoff, e.retryAfterMs || 0);
      st.retryAt = Date.now() + wait;
      schedule(wait);
    }
  }

  /* ---------- renewing a Google sign-in ---------- */
  /* Google sign-ins in a browser last an hour and can only be renewed by visiting Google. (Microsoft renews in the
     background with its refresh token.) While the app is in use it never reloads for that: a few minutes before
     the hour is up the sync button turns into "Renew sign-in", and one click renews in a small window that closes
     by itself (Cloud.signInWindow). Only when the app starts, with nothing open yet, does an expired sign-in renew
     by going to Google in the page itself. */
  const RENEW_AHEAD = 5 * 60000;
  /** True when the Google sign-in runs out within a few minutes (or has) and a click should renew it. */
  function renewDue() {
    const p = provider();
    return !!(p && st.type === 'google' && p.connected && st.leader && st.status !== 'off' && p.expiresAt - Date.now() < RENEW_AHEAD);
  }
  async function maybeRenew(reason) {
    const p = provider();
    if (!p || st.type !== 'google' || !p.connected || !st.leader) return;
    if (st.status !== 'needsAuth' && p.expiresAt - Date.now() > RENEW_AHEAD) { st.renewShown = false; return; }
    if (reason === 'startup') {
      if (!navigator.onLine || /[?&](share|action|create)=/.test(location.search)) return;   // let the launch action finish first
      if (Date.now() - (ls.get('pd.auth.silentAt') || 0) < 10 * 60000) return;
      ls.set('pd.auth.silentAt', Date.now());
      await goToSignIn(st.type, true);
      return;
    }
    renderTopbar(); paintButton(); renderDialog();
    if (!st.renewShown && document.visibilityState === 'visible') {
      st.renewShown = true;
      toast(`${NAMES[st.type]} sign-in ${p.expiresAt > Date.now() ? 'ends in a few minutes' : 'has ended'}. Click “Renew sign-in” at the top to keep syncing.`);
    }
  }
  /** Signs in again in a small window (from a click). If no window can open, or none answers, the Sync dialog
      offers to sign in in the page instead. */
  async function renew() {
    const type = st.type; if (!type || st.renewing) return;
    st.renewing = true; paintButton();
    let r;
    try { r = await Cloud.signInWindow(type); } finally { st.renewing = false; }
    if (r.ok) {
      ls.set('pd.auth.silentAt', null); st.renewShown = false;
      toast(`Signed in to ${NAMES[type]} again`, true);
      setStatus('idle'); run('manual');
      return;
    }
    paintButton();
    if (r.blocked || r.timeout) {
      toast(r.blocked ? 'The browser blocked the sign-in window. Sign in from the Sync dialog instead.' : 'The sign-in window did not answer. You can sign in from the Sync dialog instead.');
      openSyncDialog();
    } else { setStatus('needsAuth', r.error); toast(`${NAMES[type]} sign-in didn't finish: ${r.error}`); }
  }
  // The sync button renews at once when the sign-in is running out (a click, so the window may open).
  document.addEventListener('click', (e) => {
    if (!e.target.closest?.('#sync-btn') || !(renewDue() || (st.status === 'needsAuth' && connected()))) return;
    e.preventDefault(); e.stopImmediatePropagation();
    renew();
  }, true);
  async function goToSignIn(type, silent = false) {
    if (S.editingId) A.commitEdit();
    save();
    await A.flushSave();   // the page is about to go to the sign-in
    await Cloud.startSignIn(type, { silent });
  }

  A.onSaved = () => { if (!st.applying) schedule(2000); };
  document.addEventListener('input', () => { st.typingAt = Date.now(); }, true);
  document.addEventListener('keydown', () => { st.typingAt = Date.now(); }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') setTimeout(() => { run('resume'); maybeRenew('resume'); }, 300);
  });
  window.addEventListener('online', () => run('online'));
  setInterval(() => {
    if (document.visibilityState === 'visible' && st.status !== 'syncing') run('auto');
    maybeRenew('tick');
  }, 45000);

  /* ---------- actions ---------- */
  async function choose(type) {
    if (type === st.type) return;
    clearTimeout(st.timer);
    st.type = type; ls.set('pd.sync.provider', type);
    st.retryAt = 0; st.backoff = 0;
    makeEngine();
    setStatus(type && connected() ? 'idle' : 'off');
    if (type && connected()) run('manual');
  }
  async function disconnect() {
    const type = st.type; if (!type) return;
    clearTimeout(st.timer);
    // Send to uses the same sign-in for OneNote, To Do, Google Tasks and Docs: then only syncing stops.
    const signedOut = await Cloud.providers[type].disconnect({ keepForSend: true });
    for (const k of ENGINE_KEYS) kvFor(type).set(k, null);
    if (!signedOut) { st.type = null; ls.set('pd.sync.provider', null); }
    makeEngine();
    setStatus('off');
    toast(signedOut ? `Disconnected from ${NAMES[type]}. Your desks stay on this device.`
      : `Stopped syncing with ${NAMES[type]}. You stay signed in for Send to, and your desks stay on this device.`);
  }

  /* ---------- top bar ---------- */
  function label() {
    if (!st.type) return 'This device';
    if (!connected()) return 'Not connected';
    if (st.renewing) return 'Signing in…';
    if (st.status !== 'needsAuth' && st.status !== 'syncing' && renewDue()) return 'Renew sign-in';
    return { syncing: 'Syncing…', offline: 'Offline', needsAuth: 'Reconnect', error: 'Sync issue', paused: 'Sync paused', otherTab: 'Other window syncs', stale: 'Reload to sync' }[st.status] || 'Synced';
  }
  function paintButton() {
    const b = $('#sync-btn'); if (!b) return;
    b.dataset.state = !st.type ? 'local' : !connected() ? 'off' : st.status !== 'needsAuth' && st.status !== 'syncing' && renewDue() ? 'renew' : st.status;
    b.title = !st.type ? 'Saved on this device only' : !connected() ? `Connect ${NAMES[st.type]} to sync` : st.error || (st.last ? `Last synced ${A.timeAgo ? A.timeAgo(st.last) : ''}` : 'Sync');
  }
  const css = document.createElement('style');
  css.textContent = `
    #sync-btn[data-state="local"] svg, #sync-btn[data-state="off"] svg, #sync-btn[data-state="otherTab"] svg { color: var(--ink-3); }
    #sync-btn[data-state="syncing"] svg { color: var(--accent); animation: pd-pulse 1s ease-in-out infinite; }
    #sync-btn[data-state="renew"] svg { color: var(--accent); }
    #sync-btn[data-state="error"] svg, #sync-btn[data-state="needsAuth"] svg, #sync-btn[data-state="offline"] svg, #sync-btn[data-state="paused"] svg, #sync-btn[data-state="stale"] svg { color: var(--danger); }
    .pd-sync-snaps { margin-top: 12px; display: grid; gap: 6px; }
    .pd-sync-snap { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: 13px; }
    @keyframes pd-pulse { 50% { opacity: .35; } }
    .pd-sync-status { padding: 10px 12px; border-radius: 10px; background: var(--surface-2); border: 1px solid var(--line); font-size: 13.5px; line-height: 1.45; }
    .pd-sync-status.bad { border-color: color-mix(in srgb, var(--danger) 40%, var(--line)); }
    .pd-sync-status b { font-weight: 600; }
    .pd-sync-row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
    .pd-sync-note { font-size: 12.5px; color: var(--ink-3); line-height: 1.45; }
  `;
  document.head.appendChild(css);

  /* ---------- dialog ---------- */
  function statusHtml() {
    const p = provider();
    if (!p) return `<div class="pd-sync-status">Desks are saved in this browser only. Pick Google Drive or OneDrive to use them on your other devices.</div>`;
    const name = NAMES[st.type];
    if (!p.configured) return `<div class="pd-sync-status bad"><b>${name} isn't set up in this copy of PaperDesk.</b><br/>It needs a client ID (see “Use your own client ID” below).</div>`;
    if (!p.connected) return `<div class="pd-sync-status">Connect your ${name} account. You'll approve access once on this device; PaperDesk can only see its own folder.
      <div class="pd-sync-row"><button type="button" class="btn primary" data-act="connect">Connect ${name}</button></div></div>`;
    const who = p.account ? ` as <b>${esc(p.account)}</b>` : '';
    const when = st.last ? `Last synced ${esc(A.timeAgo ? A.timeAgo(st.last) : new Date(st.last).toLocaleString())}.` : 'Not synced yet.';
    const line = {
      syncing: 'Syncing…',
      offline: `Offline. Changes are kept here and sync when you're back online. ${when}`,
      needsAuth: `${name} needs you to sign in again.`,
      error: `Sync problem: ${esc(st.error)} ${when}`,
      paused: `<b>Sync paused.</b> ${esc(st.error)} Nothing on this device was changed. Allow it only if you meant to remove those notes.`,
      otherTab: 'PaperDesk is also open in another window or tab, and only one of them syncs. This one takes over when the other is closed.',
      stale: '<b>PaperDesk synced in another window while this one was open</b>, so the desks here may be out of date. Reload this window before syncing from it.',
    }[st.status] || (renewDue() ? `The ${name} sign-in ends in a few minutes: renew it to keep syncing. ${when}` : `Up to date. ${when}`);
    const bad = ['offline', 'needsAuth', 'error', 'paused', 'stale'].includes(st.status);
    const action = {
      needsAuth: `<button type="button" class="btn primary" data-act="reconnect">Sign in again</button><button type="button" class="btn" data-act="reconnect-page" title="For when the sign-in window does not open or does not come back">Sign in on this page</button>`,
      paused: `<button type="button" class="btn primary" data-act="allow-deletes">Allow these deletions</button>`,
      otherTab: '',
      stale: `<button type="button" class="btn primary" data-act="reload">Reload</button>`,
    }[st.status] ?? (renewDue() && st.status !== 'syncing' ? `<button type="button" class="btn primary" data-act="reconnect">Renew sign-in</button><button type="button" class="btn" data-act="reconnect-page" title="For when the sign-in window does not open or does not come back">Sign in on this page</button>`
      : `<button type="button" class="btn primary" data-act="sync" ${st.status === 'syncing' ? 'disabled' : ''}>Sync now</button>`);
    return `<div class="pd-sync-status${bad ? ' bad' : ''}">Connected to <b>${name}</b>${who}.<br/>${line}
      <div class="pd-sync-row">
        ${action}
        <button type="button" class="btn ghost" data-act="disconnect">Disconnect</button>
      </div>${snapshotsHtml()}</div>`;
  }
  function snapshotsHtml() {
    const days = st.engine ? st.engine.listSnapshots() : [];
    if (!days.length) return '';
    return `<div class="pd-sync-snaps"><div class="pd-sync-note">Daily copies of your desks, kept for 30 days. Restoring replaces what's here now and syncs the change.</div>
      ${days.slice(0, 10).map((d) => `<div class="pd-sync-snap"><span>${esc(d)}</span><button type="button" class="btn ghost" data-act="restore" data-day="${esc(d)}">Restore</button></div>`).join('')}
      ${days.length > 10 ? `<div class="pd-sync-note">Showing the 10 most recent of ${days.length}.</div>` : ''}</div>`;
  }
  /** The part of the dialog that changes with the sync status (redrawn often). */
  function liveHtml() {
    const opt = (type, name, hint) => `<label class="provider"><input type="radio" name="pd-prov" value="${type}" ${st.type === (type || null) ? 'checked' : ''}/><span class="grow"><b>${name}</b><small>${hint}</small></span></label>`;
    return `
      <div class="links">
        ${opt('', 'This device only', 'Saved in this browser')}
        ${opt('google', 'Google Drive', Cloud.providers.google.connected ? 'Connected' : 'Private app folder in your Drive')}
        ${opt('microsoft', 'OneDrive', Cloud.providers.microsoft.connected ? 'Connected' : 'Apps folder in your OneDrive')}
      </div>
      ${statusHtml()}`;
  }
  /* The rest is drawn once, so client IDs being typed (and the open "Use your own client ID" section) survive the
     status changes that redraw the live part every 45 seconds. */
  function bodyHtml() {
    const ids = ['google', 'microsoft'].map((t) => `<label>${NAMES[t]} client ID<input class="field mono" data-client="${t}" value="${esc(Cloud.clientId(t))}" placeholder="${t === 'google' ? '…apps.googleusercontent.com' : 'Application (client) ID'}"/></label>`).join('');
    return `
      <div id="pd-sync-live">${liveHtml()}</div>
      <p class="pd-sync-note">Each device keeps its own copy and works offline. Changes merge note by note; if the same note was edited on two devices before they synced, the newer edit wins and the other is kept as a “Conflict copy” note. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></p>
      <details><summary style="cursor:pointer;font-size:13px;color:var(--ink-3)">Use your own client ID</summary>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px">${ids}
        <p class="pd-sync-note">Only needed if this copy of PaperDesk wasn't set up with one. Redirect address to register: <code>${esc(Cloud.redirectUri())}</code></p>
        <div><button type="button" class="btn" data-act="save-ids">Save client IDs</button></div></div>
      </details>`;
  }
  function renderDialog() {
    const live = st.dialog?.open && st.dialog.querySelector('#pd-sync-live');
    if (!live) return;
    const focusedAct = document.activeElement && live.contains(document.activeElement) ? document.activeElement.dataset?.act : null;
    live.innerHTML = liveHtml();
    if (focusedAct) live.querySelector(`[data-act="${focusedAct}"]`)?.focus();   // keyboard users keep their place
  }
  function openSyncDialog() {
    st.dialog = openDialog(`<h2>Sync</h2>
      <p>Use your desks on all your devices. They're stored in your own Google Drive or OneDrive — no PaperDesk account, and no other server sees them.</p>
      <div id="pd-sync-body">${bodyHtml()}</div>
      <div class="actions"><button type="button" class="btn ghost" data-act="backup">Files & backup…</button><button class="btn" value="cancel">Close</button></div>`, (dl) => {
      dl.addEventListener('change', (e) => { if (e.target.name === 'pd-prov') choose(e.target.value || null).then(renderDialog); });
      dl.addEventListener('click', async (e) => {
        const b = e.target.closest('[data-act]'); if (!b) return;
        const act = b.dataset.act;
        if (act === 'connect' || act === 'reconnect-page') { if (!provider()?.configured) return; await goToSignIn(st.type); }
        else if (act === 'reconnect') { if (provider()?.configured) renew(); }
        else if (act === 'sync') run('manual');
        else if (act === 'allow-deletes') run('manual', { allowDeletes: true });
        else if (act === 'reload') { await A.flushSave(); location.reload(); }
        else if (act === 'restore') {
          const day = b.dataset.day;
          if (!confirm(`Restore your desks as they were on ${day}? Notes added or changed since then will be replaced.`)) return;
          b.disabled = true;
          try {
            const r = await st.engine.restoreSnapshot(day);
            toast(r.missing ? `Restored the copy from ${day}. ${r.missing} attachment${r.missing === 1 ? '' : 's'} could not be found.` : `Restored the copy from ${day}`);
            run('manual');
          } catch (err) { toast(err.message || String(err)); }
          finally { b.disabled = false; }
        }
        else if (act === 'disconnect') await disconnect();
        else if (act === 'backup') { dl.close(); window.PaperDeskFeatures?.backupDialog?.(); }
        else if (act === 'save-ids') {
          dl.querySelectorAll('[data-client]').forEach((i) => Cloud.setClientId(i.dataset.client, i.value));
          toast('Client IDs saved on this device'); renderDialog();
        }
      });
    });
    return st.dialog;
  }

  A.setHooks({ syncDialog: openSyncDialog });
  window.PaperDeskSync = { openDialog: openSyncDialog, label, run: () => run('manual'), state: st };

  /* ---------- start ---------- */
  (async () => {
    let back = await Cloud.handleRedirect();
    // Sign-ins started by Send to are finished by the Send dialog, not by sync.
    if (back && back.purpose && back.purpose !== 'sync') back = null;
    if (back) {
      if (back.ok) { if (st.type !== back.provider) { st.type = back.provider; ls.set('pd.sync.provider', back.provider); } if (!back.silent) toast(`Connected to ${NAMES[back.provider]}`); ls.set('pd.auth.silentAt', null); }
      else if (!back.silent) toast(`${NAMES[back.provider]} sign-in didn't finish: ${back.error}`);
    }
    makeEngine();
    st.baseAtLoad = st.type ? kvFor(st.type).get('baseAt') : null;
    const lead = await claimLeadership();
    st.ready = true;
    setStatus(st.type && connected() ? (lead ? 'idle' : 'otherTab') : 'off');
    if (back && !back.ok && back.silent) { setStatus('needsAuth', back.error); return; }
    if (lead) run('startup');
  })();
})();
