/* PaperDesk phone capture sheet — on a phone, the + button opens a bottom sheet of big one-tap actions
 * instead of the small Add menu: Note, Dictate, Voice memo, Photo, Checklist, Paste, Picture or file, and "More…" for the full Add menu.
 * On wider screens nothing changes. Photo and Dictate reuse launch.js and the AI module.
 */
(function () {
  const A = window.PaperDeskApp, F = window.PaperDeskFeatures;
  if (!A || !F) return;
  const { $, icon, isPhone, openDialog, toast } = A;

  const isUrl = (s) => /^https?:\/\/\S+$/i.test(String(s).trim());

  async function paste() {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch { /* blocked */ }
    text = String(text || '').trim();
    if (!text) { toast('Nothing to paste. Copy some text or a link first.'); return; }
    if (isUrl(text)) A.addNote({ type: 'hyperlink', title: A.host(text).split('/')[0], url: text });
    else { const l = text.split('\n'); A.addNote({ type: 'text', title: l[0].slice(0, 120), body: l.slice(1).join('\n').trim() }); }
    toast('Pasted onto your desk');
  }

  const ACTIONS = [
    { id: 'text', label: 'Note', icon: 'type', run: () => F.createNoteOnCanvas('text') },
    { id: 'doc', label: 'Document', icon: 'file', run: () => window.PaperDeskFocus?.newDocument() },
    { id: 'dictate', label: 'Dictate', icon: 'sparkle', run: () => window.PaperDeskAI?.dictate?.() },
    { id: 'voice', label: 'Voice memo', icon: 'mic', run: () => F.createNoteOnCanvas('voice') },
    { id: 'photo', label: 'Photo', icon: 'image', run: () => window.PaperDeskLaunch?.cameraDialog() },
    { id: 'task', label: 'Checklist', icon: 'checklist', run: () => F.createNoteOnCanvas('checklist') },
    { id: 'paste', label: 'Paste', icon: 'clipboard', run: paste },
    { id: 'files', label: 'Picture or file', icon: 'clip', run: () => A.pickFiles?.() },
    { id: 'more', label: 'More…', icon: 'more', run: () => window.PaperDeskMenus?.openAdd() },   // the same Add menu as on a computer
  ];

  function open() {
    const d = openDialog(`<h2>Add to your desk</h2>
      <div class="cap-grid">${ACTIONS.map((a) => `<button type="button" class="cap-btn" data-cap="${a.id}">${icon(a.icon, 's24')}<span>${a.label}</span></button>`).join('')}</div>
      <div class="actions"><button class="btn" value="cancel">Close</button></div>`, (dl) => {
      dl.classList.add('cap-sheet');
      dl.addEventListener('click', (e) => {
        const b = e.target.closest?.('[data-cap]'); if (!b) return;
        const a = ACTIONS.find((x) => x.id === b.dataset.cap);
        dl.close('cancel'); dl.classList.remove('cap-sheet');
        // The paste permission needs the tap to still count, so run at once; the rest wait for the sheet to close.
        if (a.id === 'paste') a.run(); else setTimeout(() => a.run(), 60);
      });
      dl.addEventListener('close', () => dl.classList.remove('cap-sheet'), { once: true });
    });
    return d;
  }

  // On a phone the + buttons open this sheet; capture phase and stopImmediatePropagation keep the old menu away.
  for (const id of ['phone-add', 'fab']) {
    $('#' + id)?.addEventListener('click', (e) => { if (isPhone()) { e.stopImmediatePropagation(); e.preventDefault(); open(); } }, true);
  }

  window.PaperDeskCapture = { open, paste, ACTIONS };
})();
