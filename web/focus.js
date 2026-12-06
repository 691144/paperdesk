/* PaperDesk Focus mode — a quiet, full-screen place to write a long text note as a Markdown document.
 *
 * Open it with W on a selected text note (W with nothing selected starts a new document), from a note's
 * menu (Focus mode), or from "Document" in the phone Add sheet. Esc or Back returns to the desk.
 * You get: the title, a wide text column, live word count and reading time, Write / Preview, a serif option,
 * Ctrl/Cmd+B and +I, and the [[ note-link picker. Changes are saved as you type and undo as one step.
 */
(function () {
  const A = window.PaperDeskApp, MD = window.PDMarkdown;
  if (!A || !MD) return;
  const { S, esc, icon, pushUndo, save, renderAll, findNote, activeBoard } = A;

  let root = null, cur = null, saveTimer = 0, undone = false, opener = null, fresh = false;
  // Shortcut letters by their place on the keyboard, so Ctrl+B / W work with a Greek layout too.
  const keyOf = (e) => (A.keyOf ? A.keyOf(e) : (e.key || '').toLowerCase());
  // A sync or Undo replaces note objects while you write: always write into the note that is on the desk now.
  const live = () => { const n = cur && findNote(cur.id); if (n) cur = n; return cur; };
  const pref = { serif: false, ...(() => { try { return JSON.parse(localStorage.getItem('pd.focus') || '{}'); } catch { return {}; } })() };
  const savePref = () => { try { localStorage.setItem('pd.focus', JSON.stringify(pref)); } catch { /* storage blocked */ } };

  const words = (t) => (String(t).trim().match(/[\p{L}\p{N}'’-]+/gu) || []).length;
  const resolve = (title) => S.boards.some((b) => b.notes.some((n) => (n.title || '').trim().toLowerCase() === String(title).trim().toLowerCase()));

  function stats() {
    const w = words(cur.body || ''); const mins = Math.max(1, Math.round(w / 200));
    return `${w.toLocaleString()} word${w === 1 ? '' : 's'} · ${(cur.body || '').length.toLocaleString()} characters${w ? ` · ${mins} min read` : ''}`;
  }
  function flush() { clearTimeout(saveTimer); saveTimer = 0; save(); }
  function touch() {
    live();
    if (!undone) { pushUndo('focus_' + cur.id); undone = true; }
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, 500);
    root.querySelector('.fm-stats').textContent = stats();
  }

  /** Puts the marks around the selection. insertText keeps the browser's own Ctrl+Z history of the text box. */
  function wrap(ta, mark) {
    const { selectionStart: s, selectionEnd: e, value: v } = ta;
    const inner = v.slice(s, e);
    ta.focus();
    let done = false;
    try { done = document.execCommand('insertText', false, mark + inner + mark); } catch { done = false; }
    if (!done) {
      ta.setRangeText(mark + inner + mark, s, e, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    ta.setSelectionRange(s + mark.length, s + mark.length + inner.length);
  }

  function setMode(preview) {
    const ta = root.querySelector('.fm-text'), pv = root.querySelector('.fm-preview');
    ta.hidden = preview; pv.hidden = !preview;
    if (preview) pv.innerHTML = MD.md(cur.body || '', { resolve }) || '<p class="muted">Nothing to preview yet.</p>';
    root.querySelectorAll('[data-fm-mode]').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.fmMode === 'preview') === preview)));
    if (!preview) ta.focus();
  }

  function close() {
    if (!root) return;
    flush();
    let n = live();
    // A new document left without a title or a word is not kept on the desk.
    if (fresh && n && !(n.title || '').trim() && !(n.body || '').trim()) {
      const b = A.ownerBoard(n.id);
      if (b) { b.notes = b.notes.filter((x) => x.id !== n.id); if (S.sel === n.id) S.sel = null; }
      n = null;
    }
    root.remove(); root = null; cur = null; undone = false; fresh = false;
    document.removeEventListener('keydown', onKey, true);
    document.body.classList.remove('focus-open');
    for (const el of document.querySelectorAll('[data-fm-inert]')) { el.inert = false; el.removeAttribute('data-fm-inert'); }
    renderAll({ preview: false });
    opener?.focus?.({ preventScroll: true }); opener = null;
    return n;
  }
  function onKey(e) {
    if (!root) return;
    if (e.key === 'Escape' && !document.querySelector('#pd-wiki-pop:not([hidden])')) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === 'Tab') {   // keep Tab inside the writing screen
      const f = [...root.querySelectorAll('button, input, textarea')].filter((x) => !x.hidden && !x.disabled && x.offsetParent !== null);
      if (f.length) { const i = f.indexOf(document.activeElement); if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); } }
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.target.classList?.contains('fm-text')) {
      const k = keyOf(e);
      if (k === 'b') { e.preventDefault(); wrap(e.target, '**'); } else if (k === 'i') { e.preventDefault(); wrap(e.target, '*'); }
    }
  }

  function open(n) {
    if (root) return;
    if (!n || n.type !== 'text') return;
    cur = n; undone = false; opener = document.activeElement;
    root = document.createElement('div');
    root.id = 'focus-mode'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Focus mode');
    root.classList.toggle('serif', !!pref.serif);
    root.innerHTML = `<header class="fm-bar">
        <button type="button" class="btn ghost" data-fm="back" aria-label="Back to the desk" title="Back to the desk (Esc)">${icon('collapse', 's18')}<span>Back</span></button>
        <span class="fm-stats">${stats()}</span>
        <div class="seg text" role="group" aria-label="View"><button type="button" data-fm-mode="write" aria-pressed="true">Write</button><button type="button" data-fm-mode="preview" aria-pressed="false">Preview</button></div>
        <button type="button" class="ib" data-fm="serif" aria-pressed="${!!pref.serif}" aria-label="Serif font" title="Serif font">${icon('type', 's18')}</button>
      </header>
      <main class="fm-page">
        <input class="fm-title" value="${esc(n.title || '')}" placeholder="Title" aria-label="Title" autocomplete="off"/>
        <textarea class="fm-text" data-note-field="body" placeholder="Start writing. Markdown works: # heading, **bold**, - list, - [ ] task, [[Note title]] link" aria-label="Document text" spellcheck="true">${esc(n.body || '')}</textarea>
        <div class="fm-preview md" hidden></div>
      </main>`;
    document.body.appendChild(root); document.body.classList.add('focus-open');
    for (const el of document.querySelectorAll('#app')) { el.inert = true; el.setAttribute('data-fm-inert', ''); }
    document.addEventListener('keydown', onKey, true);

    const ta = root.querySelector('.fm-text'), title = root.querySelector('.fm-title');
    ta.addEventListener('input', () => { if (live()) cur.body = ta.value; touch(); });
    title.addEventListener('input', () => { if (live()) cur.title = title.value; touch(); });
    title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ta.focus(); } });
    root.addEventListener('click', (e) => {
      const m = e.target.closest('[data-fm-mode]'); if (m) { setMode(m.dataset.fmMode === 'preview'); return; }
      const a = e.target.closest('[data-fm]'); if (!a) return;
      if (a.dataset.fm === 'back') close();
      else if (a.dataset.fm === 'serif') { pref.serif = !pref.serif; savePref(); root.classList.toggle('serif', pref.serif); a.setAttribute('aria-pressed', String(pref.serif)); }
    });
    (n.title ? ta : title).focus();
  }

  /** W with a text note selected writes in it; with nothing selected it starts a new document. */
  function newDocument() {
    const b = activeBoard(); if (!b || b.isGroup) return;
    const n = A.addNote({ type: 'text', title: '', body: '', w: 320, h: 240 });
    if (n) { open(findNote(n.id) || n); fresh = true; }
    return n;
  }
  document.addEventListener('keydown', (e) => {
    if (keyOf(e) !== 'w') return;
    if (e.ctrlKey || e.metaKey || e.altKey || root) return;
    const a = document.activeElement; if (a && a.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('dialog[open]') || document.querySelector('#menu.show') || S.previewId || S.maxId) return;
    const n = S.sel ? findNote(S.sel) : null;
    if (n && n.type === 'text') { e.preventDefault(); open(n); }
    else if (!S.sel && !S.multi?.size) { e.preventDefault(); newDocument(); }
  });

  // Menu entries: the note's right-click menu and its sparkle (AI) menu.
  const MI = window.PaperDeskColumns;
  if (MI?.noteMenuItems) {
    const base = MI.noteMenuItems;
    MI.noteMenuItems = (n) => [...base(n), ...(n.type === 'text' ? [{ label: 'Focus mode', icon: 'expand', action: () => open(n) }] : [])];
  }
  window.PaperDeskAI?.addNoteItems((n) => (n.type === 'text' ? [{ label: 'Write in Focus mode', icon: 'expand', action: () => open(n) }] : []));

  window.PaperDeskFocus = { open, close, newDocument, words };
})();
