/* PaperDesk note links — Markdown on cards and in Quick Look, [[Note title]] links, typing help,
 * backlinks, and keeping links right when a note is renamed.
 *
 * - Cards show a text note's body as Markdown (see markdown.js). [[Title]] is a link that opens that note.
 * - Quick Look shows a preview under the text box. Typing [[ opens a list of note titles to pick from.
 * - The Info panel lists the notes that link to this one, and unlinked mentions of its title (with a "Link" button).
 * - When a note's title changes, every [[old title]] in every desk becomes [[new title]].
 */
(function () {
  const A = window.PaperDeskApp, F = window.PaperDeskFeatures, MD = window.PDMarkdown;
  if (!A || !F || !MD) return;
  const { S, esc, toast, pushUndo, renderAll, save, ownerBoard } = A;

  /* ---------- titles → notes ---------- */
  let indexCache = null;
  /** Lower-cased title → note, for every desk. Cached until the current task ends (one render). */
  function index() {
    if (indexCache) return indexCache;
    indexCache = new Map();
    queueMicrotask(() => { indexCache = null; });
    for (const b of S.boards) for (const n of b.notes) {
      const k = (n.title || '').trim().toLowerCase();
      if (k && !indexCache.has(k)) indexCache.set(k, n);
    }
    return indexCache;
  }
  const noteByTitle = (t) => index().get(String(t).trim().toLowerCase()) || null;
  const resolve = (t) => !!noteByTitle(t);
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  /* ---------- cards and Quick Look ---------- */
  F.extendTypeBody((n) => (n.type === 'text' ? `<div class="body md">${MD.md(n.body, { resolve })}</div>` : null));

  function textStage(n, lg) {
    const src = `<textarea class="doc md-src" data-vf="body" placeholder="Write anything. Markdown works: # heading, **bold**, - list, - [ ] task, [[Note title]] link" aria-label="Note text">${esc(n.body)}</textarea>`;
    const view = (n.body || '').trim() ? `<div class="md-view md" aria-label="Preview">${MD.md(n.body, { resolve })}</div>` : '';
    return `<div class="vs md-stage ${lg ? 'lg' : ''}">${src}${view}</div>`;
  }
  F.extendViewerStage((n, lg) => (n.type === 'text' ? textStage(n, lg) : null));

  /* ---------- backlinks in the Info panel ---------- */
  function backlinksHtml(n) {
    const title = (n.title || '').trim();
    if (!title) return '';
    const linkRe = new RegExp(`\\[\\[${escRe(title)}\\]\\]`, 'i');
    const plainRe = new RegExp(`(^|[^\\w])${escRe(title)}($|[^\\w])`, 'i');
    const linked = [], mentions = [];
    for (const b of S.boards) for (const m of b.notes) {
      if (m.id === n.id) continue;
      if (linkRe.test(m.body || '')) linked.push(m);
      else if (title.length >= 3 && (plainRe.test(m.body || '') || plainRe.test(m.title || ''))) mentions.push(m);
    }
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
      const re = new RegExp(`(^|[^\\w])${escRe(title)}($|[^\\w])`, 'i');
      pushUndo('link_' + m.id);
      m.body = (m.body || '').replace(re, (_, a, b) => `${a}[[${title}]]${b}`);
      save(); renderAll();
      toast(`Linked “${title}” from “${m.title || 'Untitled'}”`);
    }
  }, true);

  /* ---------- typing [[ ---------- */
  const TEXT_SEL = '.edit-body, textarea[data-vf="body"], textarea[data-note-field="body"]';
  const pop = document.createElement('div');
  pop.id = 'pd-wiki-pop'; pop.hidden = true; pop.setAttribute('role', 'listbox');
  document.body.appendChild(pop);
  let wiki = null;   // { ta, start, items, active }

  function hide() { pop.hidden = true; wiki = null; }
  function currentNoteId(ta) { return ta.closest?.('.note')?.dataset.id || A.S.previewId || null; }
  function candidates(query, exceptId) {
    const q = query.trim().toLowerCase(); const out = [];
    for (const b of S.boards) for (const n of b.notes) {
      const t = (n.title || '').trim(); if (!t || n.id === exceptId) continue;
      const k = t.toLowerCase(); if (q && !k.includes(q)) continue;
      out.push({ t, rank: !q ? 2 : k.startsWith(q) ? 0 : 1 });
    }
    const seen = new Set();
    return out.sort((a, b) => a.rank - b.rank || a.t.localeCompare(b.t)).filter((x) => !seen.has(x.t) && seen.add(x.t)).slice(0, 8);
  }
  function render() {
    pop.innerHTML = wiki.items.map((it, i) => `<div class="wp-row${i === wiki.active ? ' on' : ''}" role="option" data-i="${i}">${esc(it.t)}</div>`).join('');
  }
  function show(ta) {
    const before = ta.value.slice(0, ta.selectionStart);
    const m = before.match(/\[\[([^\[\]\n]*)$/);
    if (!m) return hide();
    const items = candidates(m[1], currentNoteId(ta));
    if (!items.length) return hide();
    wiki = { ta, start: ta.selectionStart - m[1].length - 2, items, active: 0 };
    render();
    const r = ta.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left + 12, window.innerWidth - 260)) + 'px';
    pop.style.top = Math.min(r.bottom + 4, window.innerHeight - 220) + 'px';
    pop.hidden = false;
  }
  function accept(i) {
    if (!wiki) return;
    const { ta, start, items } = wiki; const pick = items[i]; if (!pick) return hide();
    const end = ta.selectionStart;
    ta.value = ta.value.slice(0, start) + `[[${pick.t}]]` + ta.value.slice(end);
    const caret = start + pick.t.length + 4;
    ta.setSelectionRange(caret, caret);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    hide(); ta.focus();
  }

  document.addEventListener('input', (e) => {
    const ta = e.target;
    if (ta?.matches?.(TEXT_SEL)) show(ta); else hide();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!wiki || pop.hidden) return;
    const k = e.key;
    if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); wiki.active = (wiki.active + (k === 'ArrowDown' ? 1 : -1) + wiki.items.length) % wiki.items.length; render(); }
    else if (k === 'Enter' || k === 'Tab') { e.preventDefault(); e.stopPropagation(); accept(wiki.active); }
    else if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); hide(); }
  }, true);
  pop.addEventListener('mousedown', (e) => {
    const row = e.target.closest('.wp-row'); if (!row) return;
    e.preventDefault(); accept(+row.dataset.i);
  });
  document.addEventListener('blur', (e) => { if (wiki && e.target === wiki.ta) setTimeout(hide, 120); }, true);

  /* ---------- renames update [[links]] ---------- */
  // Titles as of the last save; a change to one of them is a rename.
  const titles = new Map();
  for (const b of S.boards) for (const n of b.notes) titles.set(n.id, n.title || '');
  document.addEventListener('pd:saved', () => {
    const renames = [];
    const now = new Map();
    for (const b of S.boards) for (const n of b.notes) {
      const t = n.title || ''; now.set(n.id, t);
      const old = titles.get(n.id);
      if (old !== undefined && old.trim() && t.trim() && old !== t) renames.push({ old: old.trim(), next: t.trim() });
    }
    titles.clear(); for (const [k, v] of now) titles.set(k, v);
    if (!renames.length) return;
    let changed = 0;
    for (const { old, next } of renames) {
      const re = new RegExp(`\\[\\[${escRe(old)}\\]\\]`, 'gi');
      for (const b of S.boards) for (const n of b.notes) {
        if (!n.body || !re.test(n.body)) continue;
        re.lastIndex = 0;
        n.body = n.body.replace(re, `[[${next}]]`); changed++;
      }
    }
    if (changed) {
      save(); renderAll();
      titles.clear(); for (const b of S.boards) for (const n of b.notes) titles.set(n.id, n.title || '');
      toast(`Updated ${changed} link${changed === 1 ? '' : 's'} to “${renames[0].next}”`);
    }
  });
})();
