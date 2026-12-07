/* PaperDesk List view: an explorer in three panes, like a notebook app or a file manager with a preview pane.
 *
 * - Tree: All notes; each desk with its Inbox and columns; every tag; every cluster (notes joined by links).
 *   Picking a branch shows its notes. Drag a note from the list onto a desk, column or tag to move or tag it.
 * - Notes: compact rows, or with View ▸ Details the editable table (due date, priority, column, tags). Group by and
 *   Sort (View menu) and the Filter apply as in every view. Up and Down move through the notes; Space opens Quick
 *   Look, F expands, Enter goes to the note pane.
 * - Note: the note itself, editable, with its info (the same as Quick Look, without covering the list).
 * The panes can be resized by dragging the lines between them (with Details on, the notes pane has its own, wider width). On a phone the List view stays a simple list.
 * The open branch, the open desks and the pane widths are kept on this device ("pd.explorer").
 */
(function () {
  'use strict';
  const A = window.PaperDeskApp, V = window.PaperDeskViews, K = window.PDColumns;
  if (!A || !V || !K) return;
  const { $, $$, esc, icon, S, TYPES, findNote, ownerBoard, activeBoard, visibleNotes, renderAll, subtitle, chipsOf, chipHtml, groupTabs, isPhone, pushUndo, toast, ext } = A;
  const XV = document.getElementById('xview');
  if (!XV) return;

  const KEY = 'pd.explorer';
  const pref = Object.assign({ node: '', open: {}, tree: 236, list: 380, wide: 720 }, (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })());
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* storage blocked */ } };
  const on = () => !isPhone() && A.viewGroup(activeBoard().viewMode) === 'list';
  const anyTags = (n) => [...K.tagsOf(n), ...(window.PaperDeskTasks ? window.PaperDeskTasks.itemTags(n) : [])];
  const desks = () => S.boards.filter((b) => !b.isGroup);

  /* ------------------------------------------------------------ the open branch */
  /** The branch shown: kept in step with the desk or cluster that is open (tabs, desk switch). */
  function nodeNow() {
    const b = activeBoard();
    let node = pref.node || '';
    if (b.isGroup) return 'cluster:' + b.groupName;
    if (node.startsWith('cluster:')) node = '';
    if (node.startsWith('desk:') || node.startsWith('col:')) { const id = node.split(':')[1]; if (id !== b.id) node = ''; }
    if (node.startsWith('col:') && !colExists(b, node)) node = '';
    return node || 'desk:' + b.id;
  }
  function colExists(b, node) { const c = node.split(':').slice(2).join(':'); return !c || !!b.columns?.[c]; }
  /** The notes of a branch, with search and filters applied. */
  function notesOf(node) {
    if (node === 'all') return desks().flatMap((b) => visibleNotes(b));
    if (node.startsWith('tag:')) { const k = node.slice(4); return desks().flatMap((b) => visibleNotes(b)).filter((n) => anyTags(n).some((t) => K.tagKey(t) === k)); }
    if (node.startsWith('cluster:')) { const g = groupTabs().find((x) => x.groupName === node.slice(8)); return g ? visibleNotes(g) : []; }
    const [, id, ...rest] = node.split(':');
    const b = S.boards.find((x) => x.id === id); if (!b) return [];
    const list = visibleNotes(b);
    if (node.startsWith('col:')) { const c = rest.join(':') || null; return list.filter((n) => K.colOf(b, n) === c); }
    return list;
  }
  function nodeTitle(node) {
    if (node === 'all') return 'All notes';
    if (node.startsWith('tag:')) return '#' + (allTags().find((t) => K.tagKey(t) === node.slice(4)) || node.slice(4));
    if (node.startsWith('cluster:')) return node.slice(8);
    const [, id, ...rest] = node.split(':'); const b = S.boards.find((x) => x.id === id);
    if (!b) return '';
    if (node.startsWith('col:')) { const c = rest.join(':'); return `${b.title} · ${c ? b.columns[c]?.title || '' : 'Inbox'}`; }
    return b.title;
  }
  const allTags = () => K.allTags(desks().flatMap((b) => b.notes), anyTags);
  /** Picks a branch. A desk or column opens that desk (in the List view too), so the rest of the app follows. */
  function pick(node) {
    pref.node = node; remember();
    const id = node.startsWith('desk:') || node.startsWith('col:') ? node.split(':')[1] : null;
    if (node.startsWith('cluster:')) {
      const g = groupTabs().find((x) => x.groupName === node.slice(8));
      if (g) { A.switchTo(g.id); A.viewOf(activeBoard()).viewMode = 'detailsList'; activeBoard().viewMode = 'detailsList'; }
    } else if (id && id !== S.activeId) {
      A.switchTo(id); const b = activeBoard(); if (A.viewGroup(b.viewMode) !== 'list') b.viewMode = 'detailsList';
    } else if (!id && activeBoard().isGroup) {
      A.switchTo(desks()[0].id); const b = activeBoard(); if (A.viewGroup(b.viewMode) !== 'list') b.viewMode = 'detailsList';
    }
    S.xpId = null;
    renderAll({ preview: false });
  }

  /* ------------------------------------------------------------ drawing */
  function treeHtml(node) {
    const row = (n, label, count, opts = {}) => `<div class="xp-item" style="--lvl:${opts.lvl || 0}">${opts.toggle ? `<button type="button" class="xp-tw" data-xp-toggle="${esc(opts.toggle)}" aria-expanded="${!!opts.open}" aria-label="${opts.open ? 'Close' : 'Open'} ${esc(label)}">${icon(opts.open ? 'chevron' : 'chev-r', 's14')}</button>` : '<span class="xp-tw"></span>'}<button type="button" class="xp-node" data-xp-node="${esc(n)}" ${opts.drop ? `data-xp-drop="${esc(n)}"` : ''} ${n === node ? 'aria-current="true"' : ''}>${opts.dot ? `<i class="kb-dot" style="--kc:${opts.dot}"></i>` : icon(opts.icon || 'desk', 's16')}<span class="xp-label">${esc(label)}</span><span class="xp-count">${count}</span></button></div>`;
    const parts = [];
    parts.push(row('all', 'All notes', notesOf('all').length, { icon: 'layers' }));
    parts.push('<div class="xp-sec">Desks</div>');
    const KB = window.PaperDeskColumns;
    for (const b of desks()) {
      const cols = K.columnsOf(b);
      const open = !!pref.open[b.id] || node === 'desk:' + b.id || node.startsWith('col:' + b.id + ':');
      parts.push(row('desk:' + b.id, b.title, visibleNotes(b).length, { toggle: cols.length ? b.id : '', open, drop: true, icon: 'desk' }));
      if (open && cols.length) {
        const by = K.cardsByColumn(b, visibleNotes(b));
        parts.push(row(`col:${b.id}:`, 'Inbox', by.get(null).length, { lvl: 1, drop: true, dot: 'var(--ink-3)' }));
        for (const c of cols) parts.push(row(`col:${b.id}:${c.id}`, c.title, by.get(c.id).length, { lvl: 1, drop: true, dot: KB ? KB.colHex(c.color) : 'var(--accent)' }));
      }
    }
    const tags = allTags();
    if (tags.length) {
      parts.push('<div class="xp-sec">Tags</div>');
      for (const t of tags) parts.push(row('tag:' + K.tagKey(t), '#' + t, notesOf('tag:' + K.tagKey(t)).length, { icon: 'tag', drop: true }));
    }
    const groups = groupTabs();
    if (groups.length) {
      parts.push('<div class="xp-sec">Clusters</div>');
      for (const g of groups) parts.push(row('cluster:' + g.groupName, g.groupName, visibleNotes(g).length, { dot: A.gColor(g.groupName) }));
    }
    return `<div role="tree" aria-label="Desks, columns, tags and clusters">${parts.join('')}</div>`;
  }
  function rowHtml(n, showDesk) {
    const t = TYPES[n.type] || TYPES.text;
    const owner = ownerBoard(n.id);
    const due = n.due ? `<span class="kb-chip due ${window.PDPlanCore.dueBucket(n.due, n.done) === 'late' ? 'late' : ''}">${icon('clock', 's12')}${esc(window.PDPlanCore.parseIso(n.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))}</span>` : '';
    const chips = chipsOf(n, { card: true }).slice(0, 2).map((c) => chipHtml(c)).join('');
    const sel = n.id === S.xpId;
    return `<div class="xp-row ${sel ? 'sel' : ''} ${n.done ? 'is-done' : ''}" data-xp-note="${n.id}" role="option" aria-selected="${sel}" tabindex="${sel ? 0 : -1}" draggable="true">
      <span class="tt">${icon(t.icon, 's16')}</span>
      <div class="main"><b>${esc(n.title || (n.body || '').split('\n')[0] || 'Untitled')}</b><small>${esc(t.label)}${showDesk && owner ? ` · ${esc(owner.title)}` : ''}${subtitle(n) ? ' · ' + esc(subtitle(n)) : ''}</small></div>
      <span class="xp-meta">${due}${window.PaperDeskPlanning?.priorityChip(n) || ''}${chips}</span></div>`;
  }
  function listHtml(node, notes) {
    const showDesk = node === 'all' || node.startsWith('tag:') || node.startsWith('cluster:');
    const head = `<div class="xp-head"><h2>${esc(nodeTitle(node))}</h2><span class="count">${notes.length} ${notes.length === 1 ? 'note' : 'notes'}</span></div>`;
    if (!notes.length) return head + '<p class="muted xp-empty">No notes here. Search and filters may be hiding some.</p>';
    const body = (list) => (V.pref.details && ext.renderTable ? ext.renderTable(list) : `<div class="xp-rows" role="listbox" aria-label="Notes">${list.map((n) => rowHtml(n, showDesk)).join('')}</div>`);
    if (!V.pref.group) return head + body(notes);
    return head + V.groupsFor(notes).map((g) => `<section class="sv-group xp-group"><h3>${esc(g.title)} <small>${g.notes.length}</small></h3>${body(g.notes)}</section>`).join('');
  }
  function paneHtml(n) {
    if (!n) return `<div class="xv-empty muted">${icon('eye', 's20')}<p>Pick a note to see it here.</p></div>`;
    const t = TYPES[n.type] || TYPES.text;
    return `<div class="xv-bar"><span class="mv-type">${icon(t.icon, 's18')}</span>
      <input class="title-in" data-vf="title" value="${esc(n.title)}" placeholder="Untitled" aria-label="Title"/>
      <button type="button" class="ib sm" data-v="ql" aria-label="Quick look" title="Quick look (Space)">${icon('eye', 's16')}</button>
      <button type="button" class="ib sm" data-v="max" aria-label="Expand" title="Expand (F)">${icon('expand', 's16')}</button>
      <button type="button" class="ib sm" data-v="open" aria-label="Open in ${esc(t.app)}" title="Open in ${esc(t.app)}">${icon('external', 's16')}</button>
      <button type="button" class="ib sm" data-xv-menu aria-label="Note actions" title="Note actions">${icon('more', 's16')}</button></div>
      <div class="v-main"><div class="v-stage">${A.viewerStageNow()(n, true)}</div><aside class="v-info" aria-label="Note info">${A.viewerInfoNow()(n)}</aside></div>`;
  }

  let shown = [];   // the notes listed, in order (for Up and Down)
  const listKey = () => (V.pref.details ? 'wide' : 'list');
  function render() {
    const st = $('#structured');
    let root = st.querySelector(':scope > .xp');
    if (!root) {
      st.innerHTML = `<div class="xp"><nav class="xp-tree" aria-label="Desks and tags"></nav><div class="xp-split" data-xp-split="tree" role="separator" aria-orientation="vertical" aria-label="Resize the tree"></div><div class="xp-list"></div><div class="xp-split" data-xp-split="list" role="separator" aria-orientation="vertical" aria-label="Resize the notes"></div></div>`;
      root = st.querySelector(':scope > .xp');
      root.appendChild(XV);
    }
    root.style.setProperty('--xp-tree', pref.tree + 'px');
    root.style.setProperty('--xp-list', pref[listKey()] + 'px');
    root.classList.toggle('details', !!V.pref.details);
    XV.hidden = false;
    const node = nodeNow();
    const notes = V.sortNotes(notesOf(node));
    shown = V.pref.group ? V.groupsFor(notes).flatMap((g) => g.notes) : notes;
    if (S.xpId && !findNote(S.xpId)) S.xpId = null;
    if (!S.xpId || !shown.some((n) => n.id === S.xpId)) S.xpId = shown[0]?.id || null;
    const tree = $('.xp-tree', root), list = $('.xp-list', root);
    const ts = tree.scrollTop, ls = list.scrollTop;
    const focusRow = document.activeElement?.closest?.('.xp-row, .xp-node');
    const focusKey = focusRow ? (focusRow.dataset.xpNote ? 'n:' + focusRow.dataset.xpNote : 't:' + focusRow.dataset.xpNode) : null;
    tree.innerHTML = treeHtml(node);
    // The details table keeps its own focus handling (views.js); only redraw it when it has no focus.
    if (!list.contains(document.activeElement) || !document.activeElement.matches('[data-cell]')) list.innerHTML = listHtml(node, notes);
    tree.scrollTop = ts; list.scrollTop = ls;
    for (const tr of $$('tr[data-open]', list)) tr.classList.toggle('sel', tr.dataset.open === S.xpId);
    if (focusKey) (focusKey.startsWith('n:') ? $(`[data-xp-note="${CSS.escape(focusKey.slice(2))}"]`, list) : $(`[data-xp-node="${CSS.escape(focusKey.slice(2))}"]`, tree))?.focus({ preventScroll: true });
    drawPane();
  }
  /** The note pane. While you type in it, it is left alone (it already shows what you typed). */
  function drawPane() {
    const n = S.xpId ? findNote(S.xpId) : null;
    const a = document.activeElement;
    if (n && XV.dataset.note === n.id && XV.contains(a) && a.matches('input:not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]')) return;
    XV.dataset.note = n ? n.id : '';
    XV.setAttribute('aria-label', n ? `Note: ${n.title || 'Untitled'}` : 'Note');
    A.patchViewer(XV, paneHtml(n));
  }

  const prev = A.renderStructuredNow();
  A.setHooks({ renderStructured: () => { const x = on(); $('#structured').classList.toggle('xp-on', x); if (x) render(); else { XV.hidden = true; prev(); } } });

  /* ------------------------------------------------------------ choosing */
  function choose(id, focus = false) {
    if (!id) return;
    S.xpId = id; S.sel = id;
    renderAll({ preview: false });
    const r = $(`#structured [data-xp-note="${CSS.escape(id)}"], #structured tr[data-open="${CSS.escape(id)}"]`);
    r?.scrollIntoView({ block: 'nearest' });
    if (focus) (r?.matches('.xp-row') ? r : r)?.focus({ preventScroll: true });
  }
  const st = $('#structured');
  st.addEventListener('click', (e) => {
    if (!e.target.closest('.xp')) return;
    const tw = e.target.closest('[data-xp-toggle]');
    if (tw) { e.stopPropagation(); const id = tw.dataset.xpToggle; pref.open[id] = !(tw.getAttribute('aria-expanded') === 'true'); if (!pref.open[id]) delete pref.open[id]; remember(); render(); return; }
    const nd = e.target.closest('[data-xp-node]');
    if (nd) { e.stopPropagation(); pick(nd.dataset.xpNode); return; }
    const row = e.target.closest('[data-xp-note]');
    if (row) { e.stopPropagation(); choose(row.dataset.xpNote, true); return; }
    // The details table: a row picks the note; its eye button still opens Quick Look, its cells still edit.
    const tr = e.target.closest('tr[data-open]');
    if (tr && !e.target.closest('button, [data-cell], a')) { e.stopPropagation(); choose(tr.dataset.open); }
  }, true);
  st.addEventListener('dblclick', (e) => { const row = e.target.closest('.xp [data-xp-note], .xp tr[data-open]'); if (row && !e.target.closest('[data-cell]')) A.maximize(row.dataset.xpNote || row.dataset.open); });
  st.addEventListener('keydown', (e) => {
    const row = e.target.closest?.('.xp [data-xp-note]'); if (!row) return;
    const i = shown.findIndex((n) => n.id === row.dataset.xpNote);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); choose(shown[Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.id, true); }
    else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); choose((e.key === 'Home' ? shown[0] : shown[shown.length - 1])?.id, true); }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); $('input, textarea, [contenteditable="true"], button', XV)?.focus(); }
  }, true);
  XV.addEventListener('click', (e) => {
    const m = e.target.closest('[data-xv-menu]'); if (!m) return;
    const n = findNote(S.xpId); if (n && window.PaperDeskMenus) A.showMenu(m, window.PaperDeskMenus.noteMenu(n));
  });

  /* ------------------------------------------------------------ drag a note onto a desk, column or tag */
  st.addEventListener('dragstart', (e) => {
    const row = e.target.closest?.('.xp [data-xp-note]'); if (!row) return;
    e.dataTransfer.setData('text/x-paperdesk-note', row.dataset.xpNote); e.dataTransfer.effectAllowed = 'move';
  });
  st.addEventListener('dragover', (e) => {
    const t = e.target.closest?.('.xp [data-xp-drop]'); if (!t || !e.dataTransfer.types.includes('text/x-paperdesk-note')) return;
    e.preventDefault(); e.dataTransfer.dropEffect = 'move';
    for (const x of $$('.xp .drop-on')) if (x !== t) x.classList.remove('drop-on');
    t.classList.add('drop-on');
  });
  st.addEventListener('dragleave', (e) => { e.target.closest?.('[data-xp-drop]')?.classList.remove('drop-on'); });
  st.addEventListener('drop', (e) => {
    const t = e.target.closest?.('.xp [data-xp-drop]'); if (!t) return;
    e.preventDefault(); t.classList.remove('drop-on');
    const n = findNote(e.dataTransfer.getData('text/x-paperdesk-note')); if (!n) return;
    dropOn(n, t.dataset.xpDrop);
  });
  function dropOn(n, node) {
    const KB = window.PaperDeskColumns;
    if (node.startsWith('tag:')) {
      const tag = allTags().find((x) => K.tagKey(x) === node.slice(4)); if (!tag) return;
      if (K.tagsOf(n).some((x) => K.tagKey(x) === node.slice(4))) return;
      pushUndo(); n.tags = K.parseTags([...K.tagsOf(n), tag]); renderAll({ preview: false }); toast(`Tagged #${tag}`, true); return;
    }
    const [, id, ...rest] = node.split(':');
    const dest = S.boards.find((b) => b.id === id); if (!dest) return;
    if (ownerBoard(n.id) !== dest) A.moveNoteToDesk(n, dest);   // asks nothing, can be undone
    if (node.startsWith('col:') && KB) {
      const c = rest.join(':') || null;
      if (K.colOf(dest, n) !== c) { pushUndo(); KB.setColumn(n, c, null, { board: dest }); }
      renderAll({ preview: false }); toast(`Moved to ${c ? dest.columns[c]?.title : 'Inbox'}`, true); return;
    }
    renderAll({ preview: false });
  }

  /* ------------------------------------------------------------ resizing the panes */
  st.addEventListener('pointerdown', (e) => {
    const sp = e.target.closest?.('.xp [data-xp-split]'); if (!sp || e.button !== 0) return;
    e.preventDefault();
    const which = sp.dataset.xpSplit, key = which === 'tree' ? 'tree' : listKey(), x0 = e.clientX, w0 = pref[key];
    const root = sp.closest('.xp');
    const [lo, hi] = { tree: [160, 420], list: [240, 720], wide: [400, 1200] }[key];
    const move = (ev) => { pref[key] = Math.max(lo, Math.min(hi, w0 + ev.clientX - x0)); root.style.setProperty('--xp-' + which, pref[key] + 'px'); };
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); remember(); };
    addEventListener('pointermove', move); addEventListener('pointerup', up);
  });

  window.PaperDeskExplorer = { pick, choose, nodeNow };
  renderAll({ preview: false });
})();
