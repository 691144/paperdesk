/* PaperDesk note links — Markdown on cards and in Quick Look, [[Note title]] links, typing help,
 * backlinks, and keeping links right when a note is renamed. The rules live in notelinks-core.js.
 *
 * - Cards show a text note's body as Markdown (see markdown.js). [[Title]] is a link that opens that note.
 *   Titles match whatever their case or accents.
 * - Quick Look shows a live preview under the text box. Typing [[ opens a list of note titles at the caret;
 *   notes that share a title show their desk.
 * - The Info panel lists the notes that link to this one, and unlinked mentions of its title (with a "Link" button).
 * - When a note's title changes, every [[old title]] in every desk becomes [[new title]], once nobody is typing.
 */
(function () {
  const A = window.PaperDeskApp, F = window.PaperDeskFeatures, MD = window.PDMarkdown, C = window.PDNoteLinks;
  if (!A || !F || !MD || !C) return;
  const { S, esc, toast, pushUndo, renderAll, save, ownerBoard } = A;

  /* ---------- titles → notes ---------- */
  let indexCache = null;
  /** Title key → note, for every desk. Cached until the current task ends (one render). */
  function index() {
    if (indexCache) return indexCache;
    indexCache = new Map();
    queueMicrotask(() => { indexCache = null; });
    for (const b of S.boards) for (const n of b.notes) {
      const k = C.titleKey(n.title);
      if (k && !indexCache.has(k)) indexCache.set(k, n);
    }
    return indexCache;
  }
  const noteByTitle = (t) => index().get(C.titleKey(t)) || null;
  const resolve = (t) => !!noteByTitle(t);
  const allNotes = () => S.boards.flatMap((b) => b.notes);

  /* ---------- cards and Quick Look ---------- */
  F.extendTypeBody((n) => (n.type === 'text' ? `<div class="body md">${MD.md(n.body, { resolve })}</div>` : null));

  function textStage(n, lg) {
    const src = `<textarea class="doc md-src" data-vf="body" placeholder="Write anything. Markdown works: # heading, **bold**, - list, - [ ] task, [[Note title]] link" aria-label="Note text">${esc(n.body)}</textarea>`;
    // Always there (hidden while empty), so it can follow the typing even in a note that started empty.
    const empty = !(n.body || '').trim();
    const view = `<div class="md-view md" aria-label="Preview"${empty ? ' hidden' : ''}>${empty ? '' : MD.md(n.body, { resolve })}</div>`;
    return `<div class="vs md-stage ${lg ? 'lg' : ''}">${src}${view}</div>`;
  }
  F.extendViewerStage((n, lg) => (n.type === 'text' ? textStage(n, lg) : null));

  // The preview follows the text box, at most once a frame.
  let previewFrame = 0;
  function updatePreview(ta) {
    if (previewFrame) return;
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      const view = ta.closest('.md-stage')?.querySelector('.md-view'); if (!view) return;
      const empty = !ta.value.trim();
      view.hidden = empty;
      view.innerHTML = empty ? '' : MD.md(ta.value, { resolve });
    });
  }

  /* ---------- backlinks in the Info panel ---------- */
  function backlinksHtml(n) {
    const title = (n.title || '').trim();
    if (!title) return '';
    const { linked, mentions } = C.backlinks(n, allNotes());
    if (!linked.length && !mentions.length) return '';
    const row = (m, extra = '') => `<button class="bl-row" data-bl="${m.id}"><b>${esc(m.title || 'Untitled')}</b><small>${esc(ownerBoard(m.id)?.title || '')}</small></button>${extra}`;
    return `<section class="bl"><div class="sec-h">Linked from <span class="muted">${linked.length}</span></div>
      ${linked.length ? linked.map((m) => row(m)).join('') : '<p class="muted" style="margin:0">No notes link here yet.</p>'}
      ${mentions.length ? `<div class="sec-h">Unlinked mentions <span class="muted">${mentions.length}</span></div>
      ${mentions.map((m) => row(m, `<button class="btn ghost bl-make" data-bl-link="${m.id}" data-title="${esc(title)}">Link</button>`)).join('')}` : ''}
    </section>`;
  }
  const base = A.viewerInfoNow ? A.viewerInfoNow() : A.orig.viewerInfo;
  A.setHooks({ viewerInfo: (n) => base(n) + backlinksHtml(n) });

  /* ---------- clicks: [[links]], backlink rows, "Link" ---------- */
  document.addEventListener('click', (e) => {
    const wiki = e.target.closest?.('a.wikilink');
    if (wiki) {
      e.preventDefault(); e.stopPropagation();
      const target = noteByTitle(wiki.dataset.wiki);
      if (target) A.openPreview(target.id); else toast(`No note called “${wiki.dataset.wiki}” yet`);
      return;
    }
    const bl = e.target.closest?.('[data-bl]');
    if (bl) { e.preventDefault(); e.stopPropagation(); A.openPreview(bl.dataset.bl); return; }
    const make = e.target.closest?.('[data-bl-link]');
    if (make) {
      e.preventDefault(); e.stopPropagation();
      const m = A.findNote(make.dataset.blLink); const title = make.dataset.title;
      if (!m || !title) return;
      // Only a plain mention in the text (not in code, a link or a web address) is linked.
      const body = C.linkMention(m.body, title);
      if (body === null) { toast(`“${m.title || 'Untitled'}” has no plain mention of “${title}” left to link`); renderAll(); return; }
      pushUndo('link_' + m.id);
      m.body = body;
      save(); renderAll();
      toast(`Linked “${title}” from “${m.title || 'Untitled'}”`);
    }
  }, true);

  /* ---------- typing [[ ---------- */
  const TEXT_SEL = '.edit-body, textarea[data-vf="body"], textarea[data-note-field="body"]';
  const pop = document.createElement('div');
  pop.id = 'pd-wiki-pop'; pop.hidden = true; pop.setAttribute('role', 'listbox'); pop.setAttribute('aria-label', 'Notes to link');
  document.body.appendChild(pop);
  let wiki = null;   // { ta, start, items, active }

  function hide() {
    if (wiki?.ta) for (const a of ['aria-activedescendant', 'aria-controls', 'aria-autocomplete']) wiki.ta.removeAttribute(a);
    pop.hidden = true; wiki = null;
  }
  function currentNoteId(ta) { return ta.closest?.('.note')?.dataset.id || A.S.previewId || null; }
  function candidates(query, exceptId) {
    const list = [];
    for (const b of S.boards) for (const n of b.notes) list.push({ id: n.id, title: n.title, desk: b.title });
    return C.candidates(list, query, exceptId);
  }
  const optId = (i) => `pd-wiki-opt-${i}`;
  function render() {
    pop.innerHTML = wiki.items.map((it, i) => `<div class="wp-row${i === wiki.active ? ' on' : ''}" role="option" id="${optId(i)}" aria-selected="${i === wiki.active}" data-i="${i}"><span class="wp-t">${esc(it.t)}</span>${it.dup ? `<small class="wp-desk">${esc(it.desk)}</small>` : ''}</div>`).join('');
    wiki.ta.setAttribute('aria-activedescendant', optId(wiki.active));
    pop.querySelector('.wp-row.on')?.scrollIntoView({ block: 'nearest' });
  }

  // Where the caret is on screen: a hidden copy of the text box, with the same font and wrapping,
  // holds the text up to the caret followed by a marker; the marker's position is the caret's.
  const MIRROR = ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderStyle',
    'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant', 'fontStretch', 'letterSpacing', 'wordSpacing', 'lineHeight', 'textTransform', 'textIndent', 'tabSize', 'direction'];
  function caretRect(ta) {
    const cs = getComputedStyle(ta);
    const m = document.createElement('div');
    for (const p of MIRROR) m.style[p] = cs[p];
    Object.assign(m.style, { position: 'absolute', visibility: 'hidden', top: '0', left: '-9999px', height: 'auto', overflow: 'hidden', whiteSpace: 'pre-wrap', overflowWrap: 'break-word' });
    m.textContent = ta.value.slice(0, ta.selectionStart);
    const mark = document.createElement('span'); mark.textContent = '|';
    m.appendChild(mark); document.body.appendChild(m);
    const r = ta.getBoundingClientRect();
    const left = r.left + parseFloat(cs.borderLeftWidth) + mark.offsetLeft - ta.scrollLeft;
    let top = r.top + parseFloat(cs.borderTopWidth) + mark.offsetTop - ta.scrollTop;
    const h = mark.offsetHeight;
    m.remove();
    top = Math.max(r.top, Math.min(top, r.bottom - h));   // a caret scrolled out of view: stay at the box's edge
    return { left: Math.min(left, r.right), top, bottom: top + h };
  }
  // Below the caret line, or above it when there is more room there. The visual viewport is the part of the
  // page the person can see: on a phone it ends at the top of the on-screen keyboard.
  function place() {
    if (!wiki) return;
    const c = caretRect(wiki.ta), vv = window.visualViewport;
    const vTop = vv ? vv.offsetTop : 0, vLeft = vv ? vv.offsetLeft : 0;
    const vH = vv ? vv.height : window.innerHeight, vW = vv ? vv.width : window.innerWidth;
    const below = vTop + vH - c.bottom - 8, above = c.top - vTop - 8;
    pop.style.maxHeight = '220px';
    const want = Math.min(pop.scrollHeight + 2, 220);
    const down = below >= want || below >= above;
    const room = Math.max(60, Math.min(220, down ? below - 4 : above - 4));
    pop.style.maxHeight = room + 'px';
    const ph = Math.min(want, room);
    pop.style.top = (down ? c.bottom + 4 : c.top - 4 - ph) + 'px';
    pop.style.left = Math.max(vLeft + 8, Math.min(c.left, vLeft + vW - pop.offsetWidth - 8)) + 'px';
  }
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);
  document.addEventListener('scroll', () => { if (wiki) place(); }, true);

  function show(ta) {
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/\[\[([^[\]\n]*)$/);
    if (!m) return hide();
    const items = candidates(m[1], currentNoteId(ta));
    if (!items.length) return hide();
    if (wiki && wiki.ta !== ta) hide();
    wiki = { ta, start: ta.selectionStart - m[1].length - 2, items, active: 0 };
    ta.setAttribute('aria-controls', pop.id); ta.setAttribute('aria-autocomplete', 'list');
    pop.hidden = false;
    render(); place();
  }
  function accept(i) {
    if (!wiki) return;
    const { ta, start, items } = wiki; const pick = items[i]; if (!pick) return hide();
    const end = ta.selectionStart;
    ta.value = ta.value.slice(0, start) + `[[${pick.t}]]` + ta.value.slice(end);
    const caret = start + pick.t.length + 4;
    ta.setSelectionRange(caret, caret);
    hide();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.focus();
  }

  document.addEventListener('input', (e) => {
    const ta = e.target;
    if (ta?.matches?.('.md-stage .md-src')) updatePreview(ta);
    if (ta?.matches?.(TEXT_SEL)) show(ta); else hide();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!wiki || pop.hidden || e.target !== wiki.ta) return;
    if (e.isComposing || e.keyCode === 229) return;   // an input method (IME) is still composing: its Enter is not ours
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); wiki.active = (wiki.active + (k === 'ArrowDown' ? 1 : -1) + wiki.items.length) % wiki.items.length; render(); }
    else if (k === 'Enter' || k === 'Tab') { e.preventDefault(); e.stopPropagation(); accept(wiki.active); }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
  }, true);
  pop.addEventListener('mousedown', (e) => {
    const row = e.target.closest('.wp-row'); if (!row) return;
    e.preventDefault(); accept(+row.dataset.i);
  });
  document.addEventListener('blur', (e) => { if (wiki && e.target === wiki.ta) setTimeout(() => { if (wiki && document.activeElement !== wiki.ta) hide(); }, 120); }, true);

  /* ---------- renames update [[links]] ---------- */
  // Titles as of the last settle; a change to one of them is a rename.
  let titles = new Map();
  for (const b of S.boards) for (const n of b.notes) titles.set(n.id, n.title || '');
  const typing = () => { const el = document.activeElement; return !!el && /^(INPUT|TEXTAREA)$/.test(el.tagName) || !!el?.isContentEditable; };
  function settleRenames() {
    if (typing()) return;                 // half-typed titles are not renames: wait until editing ends
    const notes = allNotes();
    const { renames, now } = C.planRenames(titles, notes);
    titles = now;
    if (!renames.length) return;
    let changed = 0;
    for (const { old, next } of renames) {
      for (const n of notes) {
        if (!n.body) continue;
        const r = C.renameLinks(n.body, old, next);
        if (r.count) { n.body = r.text; changed += r.count; }
      }
    }
    if (changed) {
      save(); renderAll();
      toast(`Updated ${changed} link${changed === 1 ? '' : 's'} to “${renames[0].next}”`);
    }
  }
  document.addEventListener('pd:saved', settleRenames);
  document.addEventListener('focusout', () => setTimeout(settleRenames, 0));
})();
