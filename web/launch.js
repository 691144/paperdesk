/* PaperDesk launch actions — things that start the app with a job to do.
 *
 * - App shortcuts (long-press the icon): ?action=dictate starts a dictated note; ?action=camera offers to take a photo.
 *   (?create=text|voice|checklist|alarm is handled in freeboard_features.js.)
 * - Share target: other apps can share text, links, images, PDFs, audio and text files to PaperDesk. The service
 *   worker (sw.js) receives the share, keeps it in the "paperdesk-share" cache (each share under its own id) and
 *   reopens the app with ?share=1; this file turns every waiting share into notes on the desk you are on. Links
 *   become link notes, text becomes a text note, files become file or picture notes. A share is removed from the
 *   cache only after its notes are saved, so one that was interrupted is added at the next launch instead of lost.
 */
(function () {
  const A = window.PaperDeskApp;
  if (!A) return;
  const { toast, openDialog, icon, host } = A;

  const SHARE_CACHE = 'paperdesk-share';

  /** The title and text of a shared note: first line is the title. */
  function textNote(title, text) {
    const lines = [title, ...String(text || '').split('\n')].map((l) => (l || '').trim()).filter(Boolean);
    return lines.length ? { type: 'text', title: lines[0].slice(0, 120), body: lines.slice(1).join('\n') } : null;
  }
  /** The note a share's text becomes: a link note when it has a link, otherwise a text note (files are added apart). */
  function shareNote(meta, hostOf = host) {
    const text = String(meta.text || '');
    const url = String(meta.url || (text.match(/https?:\/\/\S+/) || [''])[0]).trim();
    if (url) return { type: 'hyperlink', title: (meta.title || hostOf(url) || url).slice(0, 120), url, body: text.replace(url, '').trim() };
    return textNote(meta.title, text);
  }
  /** Shares waiting in the cache, oldest first, from the cache's entry addresses. Older versions of the app kept
      a single share at "./share-meta" (id ''). belongs(url) tells which entries are that share's. */
  function pendingShares(urls) {
    const out = [];
    for (const u of urls) {
      const m = /\/share\/([^/]+)\/meta$/.exec(u);
      if (m) out.push({ id: m[1], meta: u, belongs: (x) => x.includes('/share/' + m[1] + '/') });
      else if (/\/share-meta$/.test(u)) out.push({ id: '', meta: u, belongs: (x) => /\/share-(meta|file\/)/.test(x) });
    }
    return out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  const allNotes = () => (A.S?.boards || []).flatMap((b) => b.notes || []);
  /* Adds files, then waits (up to 15 s) until their contents, read in the background, are in the new notes. */
  async function addFilesAndWait(files) {
    const before = new Set(allNotes().map((n) => n.id));
    A.addFilesNow(files);
    for (let waited = 0; waited < 15000; waited += 250) {
      const fresh = allNotes().filter((n) => !before.has(n.id));
      if (fresh.length >= files.length && fresh.every((n) => n.meta?.dataUrl)) return;
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  let busy = null;
  /** Turns every waiting share into notes. Returns how many items were added. */
  function handleShare() {
    busy = busy || addShares().finally(() => { busy = null; });
    return busy;
  }
  async function addShares() {
    if (!window.caches) return 0;
    const cache = await caches.open(SHARE_CACHE);
    const keys = await cache.keys();
    let added = 0;
    for (const share of pendingShares(keys.map((r) => r.url))) {
      let meta = null;
      try { meta = await (await cache.match(share.meta))?.json(); } catch { /* unreadable: dropped below */ }
      if (meta) {
        const files = [];
        for (const f of meta.files || []) {
          const r = await cache.match(f.key);
          if (r) files.push(new File([await r.blob()], f.name || 'shared', { type: f.type || '' }));
        }
        const n = shareNote(meta);
        let count = 0;
        if (n) { A.addNote(n); count++; }
        count += files.length;
        if (count) toast(`Added ${count} shared item${count === 1 ? '' : 's'} to your desk`);
        if (files.length) await addFilesAndWait(files);
        await A.flushSave?.();   // saved before the share is removed
        added += count;
      }
      for (const r of keys) if (share.belongs(r.url)) await cache.delete(r);
    }
    return added;
  }

  function cameraDialog() {
    const dl = openDialog(`<h2>Take a photo</h2>
      <p class="muted">The photo is added to your desk as a picture note.</p>
      <div class="actions"><button type="button" class="btn primary" data-cam>${icon('image', 's16')} Open camera</button><button class="btn" value="cancel">Cancel</button></div>`, (d) => {
      d.querySelector('[data-cam]').addEventListener('click', () => {
        const inp = document.createElement('input');
        inp.type = 'file'; inp.accept = 'image/*'; inp.setAttribute('capture', 'environment');
        inp.onchange = () => { if (inp.files.length) { A.addFilesNow([...inp.files]); d.close('cancel'); } };
        inp.click();
      });
    });
    return dl;
  }

  const q = new URLSearchParams(location.search);
  const clean = () => history.replaceState(null, '', location.pathname);
  const addWaiting = () => handleShare().catch(() => toast('Could not add the shared items. They will be tried again next time PaperDesk opens.'));
  if (q.get('share') === 'failed') { clean(); setTimeout(() => toast('PaperDesk could not receive what was shared. Please share it again.'), 400); }
  else if (q.get('share')) clean();
  else if (q.get('action') === 'dictate') { clean(); setTimeout(() => window.PaperDeskAI?.dictate?.(), 500); }
  else if (q.get('action') === 'camera') { clean(); setTimeout(cameraDialog, 400); }
  // Every launch picks up waiting shares: the one just made, or one an earlier launch could not finish.
  setTimeout(addWaiting, 400);

  window.PaperDeskLaunch = { handleShare, cameraDialog, textNote, shareNote, pendingShares };
})();
