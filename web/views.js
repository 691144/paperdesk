/* PaperDesk shared view settings — one set of choices for every view (the View and Filter menus in viewbar.js),
 * plus grouping, sorting and the editable details table.
 *
 * - Filter: hide done notes, priority, due date and (with one desk shown) column; the type and badge filters are
 *   app.js's own, and the Desks branch is the scope below. viewbar.js shows them all as one menu and as chips.
 * - Group by: none, column, tag, priority, due date, type, badge, desk. Groups come in their own fixed order
 *   (Overdue before Later, desks and columns as on the tabs), whatever the sort; the sort orders the notes inside
 *   each group. A note with several tags or badges shows under each. On the Board the groups are its lanes
 *   (kanban.js); in the Grid and the List they are sections.
 * - Sort (Grid and List): newest, oldest, recently edited, title A–Z / Z–A, due soonest, priority, column.
 * - Card size (Board, Calendar, Grid), equal heights (Grid), details (List) and the calendar scale.
 * - Scope: this desk, or all desks (each card or row shows its desk). A cluster tab always shows its own notes.
 * - Details table: due date, priority, column and tags are editable right in the table. A date is saved when
 *   you leave the box or press Enter, not at every keystroke, and the table keeps your place after saving.
 * The choices are remembered on this device (localStorage "pd.views").
 */
(function () {
  const A = window.PaperDeskApp, K = window.PDColumns, P = window.PDPlanCore;
  if (!A || !K || !P) return;
  const { S, esc, icon, pushUndo, renderAll, save, visibleNotes, findNote, TYPES, BADGES, B, subtitle, chipHtml, chipsOf, badgesOf, ext } = A;

  const KEY = 'pd.views';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const stored = load();
  /* One set of view settings for every view: sort, group by, scope, card size, the filters that are not search, and
     each view's own layout (grid heights, list details, calendar scale). Older Kanban settings move in once. */
  const pref = Object.assign({ sort: 'newest', group: '', scope: 'desk', size: 'm', equal: true, details: true, calScale: 'week', calOffset: 0, hideDone: false, col: '', priority: '', due: '' }, stored);
  if (!('size' in stored)) {
    try {
      const old = JSON.parse(localStorage.getItem('pd.kanban') || 'null') || {};
      if (old.density) pref.size = old.density === 'compact' ? 's' : old.density === 'rich' ? 'l' : 'm';
      if (old.hideDone) pref.hideDone = true;
      if (old.colFilter) pref.col = old.colFilter;
      if (old.groupBy === 'tag' && !pref.group) pref.group = 'tag';
    } catch { /* nothing to bring over */ }
  }
  pref.calOffset = 0;   // the calendar opens on today
  const remember = () => { try { const { calOffset, ...keep } = pref; localStorage.setItem(KEY, JSON.stringify(keep)); } catch { /* storage blocked */ } };

  const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['edited', 'Recently edited'], ['title', 'Title A–Z'], ['titleDesc', 'Title Z–A'], ['due', 'Due soonest'], ['priority', 'Priority'], ['column', 'Column']];
  const GROUPS = [['', 'None'], ['column', 'Column'], ['tag', 'Tag'], ['priority', 'Priority'], ['due', 'Due date'], ['type', 'Type'], ['badge', 'Badge'], ['desk', 'Desk']];
  const PRI = P.PRIORITY_LABEL;
  // Due-date groups: the shared buckets (plan-core.js), with done notes in a group of their own at the end.
  const DUE_TITLE = { ...Object.fromEntries(P.DUE_BUCKETS), done: 'Done' };
  const DUE_ORDER = [...P.DUE_BUCKETS.map((b) => b[0]).filter(Boolean), 'done', ''];

  /* ---------- lookups, built once per draw ---------- */
  // Owner desk, link groups and column positions for every note, so sorting and drawing rows do not search
  // every desk for every note. Dropped when the current task ends (one draw).
  let cache = null;
  function lookups() {
    if (cache) return cache;
    const owner = new Map(), linkGroups = new Map(), deskIndex = new Map(), colIdx = new Map();
    S.boards.forEach((b, i) => {
      deskIndex.set(b.id, i);
      for (const n of b.notes) owner.set(n.id, b);
      for (const l of b.links || []) {
        if (!l.group) continue;
        for (const id of [l.src, l.dst]) { if (!linkGroups.has(id)) linkGroups.set(id, new Set()); linkGroups.get(id).add(l.group); }
      }
    });
    cache = { owner, linkGroups, deskIndex, colIdx };
    queueMicrotask(() => { cache = null; });
    return cache;
  }
  const ownerOf = (n) => lookups().owner.get(n.id) || null;
  /** Position of a note's column in its desk (no column: -1). */
  function colPos(n) {
    const o = ownerOf(n); if (!o || !n.col) return -1;
    const c = lookups(); let m = c.colIdx.get(o.id);
    if (!m) { m = new Map(K.columnsOf(o).map((x, i) => [x.id, i])); c.colIdx.set(o.id, m); }
    return m.has(n.col) ? m.get(n.col) : -1;
  }

  /* ---------- sort ---------- */
  const title = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
  const colRank = (n) => { const i = colPos(n); return i < 0 ? 1e6 : i; };
  const CMP = {
    newest: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    oldest: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
    edited: (a, b) => (b.edited || b.createdAt || 0) - (a.edited || a.createdAt || 0),
    title,
    titleDesc: (a, b) => title(b, a),
    due: P.compareDue,
    priority: (a, b) => P.priorityRank(a.priority) - P.priorityRank(b.priority),
    column: (a, b) => colRank(a) - colRank(b),
  };

  /* ---------- group ---------- */
  const typeOrder = Object.keys(TYPES);
  // Each group: key, title, and rank (groups are ordered by rank, then title).
  function groupOf(n) {
    const o = ownerOf(n);
    const deskRank = o ? lookups().deskIndex.get(o.id) : 1e6;
    switch (pref.group) {
      case 'type': { const i = typeOrder.indexOf(n.type); return [{ key: n.type, title: TYPES[n.type]?.label || n.type, rank: i < 0 ? 1e6 : i }]; }
      case 'badge': {
        const list = badgesOf(n);
        return list.length ? list.map((b) => { const i = BADGES.findIndex((x) => x.id === b); return { key: b, title: B[b]?.label || b, rank: i < 0 ? 1e5 : i }; })
          : [{ key: '', title: 'No badge', rank: 1e6 }];
      }
      case 'due': {
        // A done note is not "No date": it has its own group at the end.
        const u = n.done && n.due ? 'done' : P.dueBucket(n.due, n.done);
        return [{ key: u, title: DUE_TITLE[u] || u, rank: DUE_ORDER.indexOf(u) }];
      }
      case 'priority': { const r = P.priorityRank(n.priority); return [{ key: n.priority || '', title: n.priority ? PRI[n.priority] : 'No priority', rank: r }]; }
      case 'desk': return [{ key: o?.id || '', title: o?.title || 'Desk', rank: deskRank }];
      case 'column': {
        const i = colPos(n); const c = i >= 0 ? K.columnsOf(o)[i] : null;
        return [{ key: (o?.id || '') + '/' + (c?.id || ''), title: c ? `${o.title} · ${c.title}` : `${o?.title || 'Desk'} · Inbox`, rank: deskRank * 1e4 + i + 1 }];
      }
      case 'tag': {
        // Note tags and checklist item tags, compared without case (first spelling seen is shown).
        const tags = K.parseTags([...(n.tags || []), ...(window.PaperDeskTasks?.itemTags(n) || [])]);
        return tags.length ? tags.map((t) => ({ key: '#' + K.tagKey(t), title: '#' + t, rank: 0 })) : [{ key: '', title: 'No tag', rank: 1 }];
      }
      default: return [];
    }
  }
  function groupsFor(notes) {
    const map = new Map();
    for (const n of notes) for (const g of groupOf(n)) {
      if (!map.has(g.key)) map.set(g.key, { key: g.key, title: g.title, rank: g.rank, color: '', notes: [] });
      map.get(g.key).notes.push(n);
    }
    return [...map.values()].sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));
  }

  /* ---------- the list the views draw ---------- */
  // "All desks" applies to desks only: a group tab shows the notes of its group.
  const allDesks = (board) => pref.scope === 'all' && !board.isGroup;
  function arrangeNotes(board, notes) {
    const list = allDesks(board) ? S.boards.filter((b) => !b.isGroup).flatMap((b) => visibleNotes(b)) : notes;
    return [...list].sort(CMP[pref.sort] || CMP.newest);
  }
  function groupNotes(board, notes) {
    if (!pref.group) return null;
    // In one desk, kanban.js draws column and tag groups (with column colours); everywhere else they are grouped here.
    const kanbanDraws = (pref.group === 'column' || pref.group === 'tag') && !board.isGroup && !allDesks(board);
    if (kanbanDraws) return prevGroup ? prevGroup(board, notes) : null;
    return groupsFor(notes);
  }
  const prevGroup = ext.groupNotes;
  ext.arrangeNotes = arrangeNotes;
  ext.groupNotes = groupNotes;

  /* ---------- filters that are not search (Filter menu, viewbar.js) ---------- */
  // Column ids belong to one desk: the column filter applies on its own desk only, never across desks.
  ext.filters.push((n, board) => {
    if (pref.hideDone && n.done) return false;
    if (pref.priority && (pref.priority === 'none' ? !!n.priority : n.priority !== pref.priority)) return false;
    if (pref.due) {
      const u = P.dueBucket(n.due, n.done);
      if (pref.due === 'any' ? !n.due : pref.due === 'week' ? !['today', 'tomorrow', 'week'].includes(u) : pref.due === 'none' ? !!n.due : u !== pref.due) return false;
    }
    if (pref.col && !board.isGroup && !allDesks(board)) {
      if (pref.col !== '__inbox' && !board.columns?.[pref.col]) return true;
      const c = K.colOf(board, n);
      if (pref.col === '__inbox' ? !!c : c !== pref.col) return false;
    }
    return true;
  });
  const sortNotes = (list) => [...list].sort(CMP[pref.sort] || CMP.newest);

  /* ---------- details table with editable cells ---------- */
  const tagText = (n) => (n.tags || []).map((x) => '#' + x).join(', ');
  function rowHtml(n, showDesk) {
    const owner = ownerOf(n); const cols = owner ? K.columnsOf(owner) : [];
    const t = TYPES[n.type] || TYPES.text;
    const groups = [...(lookups().linkGroups.get(n.id) || [])];
    const chips = chipsOf(n, { card: true }).map((c) => chipHtml(c)).join('');
    return `<tr data-open="${n.id}">
      <td><div class="cell-note"><span class="tt">${icon(t.icon)}</span><div><b>${esc(n.title || 'Untitled')}</b><small>${t.label}${showDesk && owner ? ` · ${esc(owner.title)}` : ''} · ${esc(subtitle(n))}</small></div></div></td>
      <td><input type="date" class="cell-in" data-cell="due" data-id="${n.id}" value="${esc(n.due || '')}" aria-label="Due date"/></td>
      <td><select class="cell-in" data-cell="priority" data-id="${n.id}" aria-label="Priority">${['', ...P.PRIORITIES].map((p) => `<option value="${p}" ${(n.priority || '') === p ? 'selected' : ''}>${p ? PRI[p] : 'None'}</option>`).join('')}</select></td>
      <td><select class="cell-in" data-cell="col" data-id="${n.id}" aria-label="Column"><option value="">Inbox</option>${cols.map((c) => `<option value="${esc(c.id)}" ${n.col === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></td>
      <td><input class="cell-in" data-cell="tags" data-id="${n.id}" value="${esc(tagText(n))}" placeholder="#tag" aria-label="Tags, separated by commas"/></td>
      <td><div class="cell-badges">${chips}</div></td>
      <td>${groups.map((g) => `<span class="gname">${esc(g)}</span>`).join('<br/>')}</td>
      <td class="muted" style="color:var(--ink-2)">${t.app}</td>
      <td style="text-align:right;white-space:nowrap"><button class="ib sm" data-open="${n.id}" aria-label="Quick preview">${icon('eye', 's16')}</button><button class="ib sm" data-native="${n.id}" aria-label="Open in ${t.app}">${icon('external', 's16')}</button></td>
    </tr>`;
  }
  function renderTable(notes) {
    const b = A.activeBoard ? A.activeBoard() : null;
    const showDesk = !!b && (b.isGroup || allDesks(b));
    return `<div class="table-wrap"><table class="details"><thead><tr><th>Note</th><th>Due</th><th>Priority</th><th>Column</th><th>Tags</th><th>Badges</th><th>Cluster</th><th>Opens with</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${notes.map((n) => rowHtml(n, showDesk)).join('')}</tbody></table></div>`;
  }
  ext.renderTable = renderTable;

  // A cell, as a selector that finds the same cell again after the table is drawn anew.
  const cellSel = (el) => (el?.dataset?.cell && el.dataset.id ? `.table-wrap [data-cell="${el.dataset.cell}"][data-id="${CSS.escape(el.dataset.id)}"]` : null);
  /** Saves one cell, if its value really changed, and puts focus back where it is now (the table is redrawn). */
  function commit(el) {
    const n = findNote(el.dataset.id); if (!n) return;
    const v = el.value, cell = el.dataset.cell;
    let tags = null;
    if (cell === 'due' && (n.due || '') === v) return;
    if (cell === 'priority' && (n.priority || '') === v) return;
    if (cell === 'col' && (n.col || '') === v) return;
    if (cell === 'tags') {
      tags = K.parseTags(v.replace(/\s+(?=#)/g, ','));   // "#a #b" and "#a, #b" both mean two tags
      if (JSON.stringify(tags) === JSON.stringify(n.tags || [])) { el.value = tagText(n); return; }
    }
    const back = cellSel(document.activeElement?.closest?.('[data-cell]'));
    pushUndo();
    if (cell === 'due') { if (v) n.due = v; else { delete n.due; delete n.dueTime; } }
    else if (cell === 'priority') { if (v) n.priority = v; else delete n.priority; }
    else if (cell === 'col') window.PaperDeskColumns.setColumn(n, v || null, null, { board: ownerOf(n) });
    else if (cell === 'tags') { if (tags.length) n.tags = tags; else delete n.tags; }
    save(); renderAll({ preview: false });
    if (back) document.querySelector(back)?.focus();
  }
  // Run after the browser has moved focus, so commit() knows where focus went.
  const commitSoon = (el) => setTimeout(() => commit(el), 0);

  // Clicks in a cell edit it; they must not open the note.
  document.addEventListener('click', (e) => { if (e.target.closest?.('.table-wrap [data-cell]')) e.stopPropagation(); }, true);
  document.addEventListener('change', (e) => {
    const el = e.target.closest?.('.table-wrap [data-cell]'); if (!el || !el.dataset.id) return;
    // While the date box has focus, a change may be one typed part of the date: wait for Enter or leaving the box.
    if (el.dataset.cell === 'due' && document.activeElement === el) return;
    commitSoon(el);
  });
  document.addEventListener('focusout', (e) => {
    const el = e.target.closest?.('.table-wrap [data-cell="due"]'); if (el) commitSoon(el);
  });
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('.table-wrap [data-cell="due"]');
    if (el && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); commitSoon(el); }
  });

  /* ---------- "edited" time: stamped after each save when a note's content changed ---------- */
  const sig = new WeakMap();
  const signature = (n) => JSON.stringify([n.title, n.body, n.due, n.priority, n.tags, n.done, n.tasks, n.col, n.badges, n.url]);
  function stamp() {
    let changed = false;
    for (const b of S.boards) for (const n of b.notes) {
      const s = signature(n); const prev = sig.get(n);
      if (prev !== undefined && prev !== s) { n.edited = Date.now(); changed = true; }
      sig.set(n, s);
    }
    return changed;
  }
  stamp();
  document.addEventListener('pd:saved', () => { if (stamp()) save(); });

  window.PaperDeskViews = {
    group: () => pref.group, scope: () => pref.scope, sort: () => pref.sort,
    /** All view settings (read). set() changes one, remembers it and redraws. */
    pref, SORTS, GROUPS,
    set(k, v) { pref[k] = v; remember(); renderAll({ preview: false }); },
    sortNotes, groupsFor, allDesks,
    /** The view settings a saved view keeps. */
    snapshot: () => ({ sort: pref.sort, group: pref.group, scope: pref.scope, size: pref.size, equal: pref.equal, details: pref.details, calScale: pref.calScale, hideDone: pref.hideDone, col: pref.col, priority: pref.priority, due: pref.due }),
    apply: (o) => { for (const k of ['sort', 'group', 'scope', 'size', 'equal', 'details', 'calScale', 'hideDone', 'col', 'priority', 'due']) if (o && o[k] !== undefined) pref[k] = o[k]; remember(); },
  };
})();
