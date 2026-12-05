/* PaperDesk launch actions — things that start the app with a job to do.
 *
 * - App shortcuts (long-press the icon): ?action=dictate starts a dictated note; ?action=camera offers to take a photo.
 *   (?create=text|voice|checklist|alarm is handled in freeboard_features.js.)
 * - Share target: other apps can share text, links, images, PDFs, audio and text files to PaperDesk. The service
 *   worker (sw.js) receives the share, keeps it in the "paperdesk-share" cache and reopens the app with ?share=1;
 *   this file turns it into notes on the desk you are on. Links become link notes, text becomes a text note,
 *   files become file or picture notes.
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

  async function handleShare() {
    if (!window.caches) return 0;
    const cache = await caches.open(SHARE_CACHE);
    const metaRes = await cache.match('./share-meta');
    if (!metaRes) return 0;
    const meta = await metaRes.json();
    const files = [];
    for (const f of meta.files || []) {
      const r = await cache.match(f.key);
      if (r) files.push(new File([await r.blob()], f.name || 'shared', { type: f.type || '' }));
    }
    for (const k of await cache.keys()) await cache.delete(k);

    let added = 0;
    const text = String(meta.text || '');
    const url = String(meta.url || (text.match(/https?:\/\/\S+/) || [''])[0]).trim();
    if (url) {
      const rest = text.replace(url, '').trim();
      A.addNote({ type: 'hyperlink', title: (meta.title || host(url) || url).slice(0, 120), url, body: rest });
      added++;
    } else {
      const n = textNote(meta.title, text);
      if (n) { A.addNote(n); added++; }
    }
    if (files.length) { A.addFilesNow(files); added += files.length; }
    if (added) toast(`Added ${added} shared item${added === 1 ? '' : 's'} to your desk`);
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
  if (q.get('share')) { clean(); setTimeout(() => handleShare().catch(() => toast('Could not add the shared items')), 400); }
  else if (q.get('action') === 'dictate') { clean(); setTimeout(() => window.PaperDeskAI?.dictate?.(), 500); }
  else if (q.get('action') === 'camera') { clean(); setTimeout(cameraDialog, 400); }

  window.PaperDeskLaunch = { handleShare, cameraDialog, textNote };
})();
