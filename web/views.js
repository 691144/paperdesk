/* PaperDesk views — sort, group and scope for the list, grid and details views, and editable cells in the details table.
 *
 * - Sort: newest, oldest, recently edited, title A–Z / Z–A, due soonest, priority, column.
 * - Group: none, column, tag, type, badge, due date, desk. Column and tag are drawn by kanban.js in one desk;
 *   across all desks they are grouped here.
 * - Scope: this desk, or all desks (each card or row shows its desk).
 * - Details table: due date, priority, column and tags are editable right in the table.
 * The choices are remembered on this device.
 */
(function () {
  const A = window.PaperDeskApp, K = window.PDColumns, P = window.PDPlanCore;
  if (!A || !K || !P) return;
  const { S, esc, icon, pushUndo, renderAll, save, visibleNotes, ownerBoard, findNote, TYPES, BADGES, B, linksFor, subtitle, chipHtml, ext } = A;

  const KEY = 'pd.views';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const pref = Object.assign({ sort: 'newest', group: '', scope: 'desk' }, load());
  const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch { /* storage blocked */ } };

  const SORTS = [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['edited', 'Recently edited'], ['title', 'Title A–Z'], ['titleDesc', 'Title Z–A'], ['due', 'Due soonest'], ['priority', 'Priority'], ['column', 'Column']];
  const GROUPS = [['', 'Group: None'], ['column', 'Group: Column'], ['tag', 'Group: Tag'], ['type', 'Group: Type'], ['badge', 'Group: Badge'], ['due', 'Group: Due date'], ['desk', 'Group: Desk']];
  const PRI = { high: 'High', medium: 'Medium', low: 'Low' };
  const PRI_RANK = { high: 0, medium: 1, low: 2 };
  const DUE_TITLE = { late: 'Overdue', today: 'Today', soon: 'Next two days', later: 'Later', '': 'No date' };

  /* ---------- sort ---------- */
  function colIndex(n) {
    const o = ownerBoard(n.id); if (!o || !n.col) return 1e6;
    const i = K.columnsOf(o).findIndex((c) => c.id === n.col);
    return i < 0 ? 1e6 : i;
  }
  const byDue = (a, b) => { const x = a.due || '9999', y = b.due || '9999'; return x < y ? -1 : x > y ? 1 : 0; };
  const title = (a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' });
  const CMP = {
    newest: (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
    oldest: (a, b) => (a.createdAt || 0) - (b.createdAt || 0),
    edited: (a, b) => (b.edited || b.createdAt || 0) - (a.edited || a.createdAt || 0),
    title,
    titleDesc: (a, b) => title(b, a),
    due: byDue,
    priority: (a, b) => (PRI_RANK[a.priority] ?? 3) - (PRI_RANK[b.priority] ?? 3),
    column: (a, b) => colIndex(a) - colIndex(b),
  };

  /* ---------- group ---------- */
  function groupOf(n) {
    const o = ownerBoard(n.id);
    switch (pref.group) {
      case 'type': return [{ key: n.type, title: TYPES[n.type]?.label || n.type }];
      case 'badge': { const b = n.badges[0]; return [{ key: b || '', title: b ? (B[b]?.label || b) : 'No badge' }]; }
      case 'due': { const u = P.urgency(n.due, n.done); return [{ key: u, title: DUE_TITLE[u] || u }]; }
      case 'desk': return [{ key: o?.id || '', title: o?.title || 'Desk' }];
      case 'column': {
        const c = o && n.col ? K.columnsOf(o).find((x) => x.id === n.col) : null;
        return [{ key: (o?.id || '') + '/' + (c?.id || ''), title: c ? `${o.title} · ${c.title}` : `${o?.title || 'Desk'} · Inbox` }];
      }
      case 'tag': {
        const tags = (n.tags || []).map((t) => '#' + t);
        return tags.length ? tags.map((t) => ({ key: t, title: t })) : [{ key: '', title: 'No tag' }];
      }
      default: return [];
    }
  }
  function groupsFor(notes) {
    const map = new Map();
    for (const n of notes) for (const g of groupOf(n)) {
      if (!map.has(g.key)) map.set(g.key, { key: g.key, title: g.title, color: '', notes: [] });
      map.get(g.key).notes.push(n);
    }
    return [...map.values()];
  }

  /* ---------- the list the views draw ---------- */
  function arrangeNotes(board, notes) {
    const list = pref.scope === 'all' ? S.boards.filter((b) => !b.isGroup).flatMap((b) => visibleNotes(b)) : notes;
    return [...list].sort(CMP[pref.sort] || CMP.newest);
  }
  function groupNotes(board, notes) {
    if (!pref.group) return null;
    const own = pref.group !== 'column' && pref.group !== 'tag';
    if (!own && pref.scope !== 'all') return prevGroup ? prevGroup(board, notes) : null;   // kanban draws desk columns and tags
    return groupsFor(notes);
  }
  const prevGroup = ext.groupNotes;
  ext.arrangeNotes = arrangeNotes;
  ext.groupNotes = groupNotes;

  // Sort, group and scope controls in the view's toolbar.
  const sel = (name, label, opts, val) => `<select data-vw="${name}" aria-label="${label}">${opts.map(([v, t]) => `<option value="${v}" ${val === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  ext.structuredHead.push((board) => (board.isGroup || board.viewMode === 'kanban' ? '' :
    sel('sort', 'Sort', SORTS.map(([v, t]) => [v, 'Sort: ' + t]), pref.sort) +
    sel('group', 'Group', GROUPS, pref.group) +
    sel('scope', 'Scope', [['desk', 'Scope: This desk'], ['all', 'Scope: All desks']], pref.scope)));
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!t.matches?.('[data-vw]')) return;
    pref[t.dataset.vw] = t.value; remember(); renderAll({ preview: false });
  });

  /* ---------- details table with editable cells ---------- */
  function rowHtml(n) {
    const owner = ownerBoard(n.id); const cols = owner ? K.columnsOf(owner) : [];
    const t = TYPES[n.type] || TYPES.text;
    const groups = [...new Set(linksFor(n.id).map((l) => l.group).filter(Boolean))];
    const chips = n.badges.filter((b) => B[b]?.kind === 'chip').map((c) => chipHtml(c)).join('');
    const cell = (k, inner) => `<td>${inner.replace('__K__', k)}</td>`;
    return `<tr data-open="${n.id}">
      <td><div class="cell-note"><span class="tt">${icon(t.icon)}</span><div><b>${esc(n.title || 'Untitled')}</b><small>${t.label}${pref.scope === 'all' && owner ? ` · ${esc(owner.title)}` : ''} · ${esc(subtitle(n))}</small></div></div></td>
      ${cell('due', `<input type="date" class="cell-in" data-cell="due" data-id="${n.id}" value="${esc(n.due || '')}" aria-label="Due date"/>`)}
      ${cell('priority', `<select class="cell-in" data-cell="priority" data-id="${n.id}" aria-label="Priority">${['', 'high', 'medium', 'low'].map((p) => `<option value="${p}" ${(n.priority || '') === p ? 'selected' : ''}>${p ? PRI[p] : 'None'}</option>`).join('')}</select>`)}
      ${cell('col', `<select class="cell-in" data-cell="col" data-id="${n.id}" aria-label="Column"><option value="">Inbox</option>${cols.map((c) => `<option value="${esc(c.id)}" ${n.col === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select>`)}
      ${cell('tags', `<input class="cell-in" data-cell="tags" data-id="${n.id}" value="${esc((n.tags || []).map((x) => '#' + x).join(' '))}" placeholder="#tag" aria-label="Tags"/>`)}
      <td><div class="cell-badges">${chips}</div></td>
      <td>${groups.map((g) => `<span class="gname">${esc(g)}</span>`).join('<br/>')}</td>
      <td class="muted" style="color:var(--ink-2)">${t.app}</td>
      <td style="text-align:right;white-space:nowrap"><button class="ib sm" data-open="${n.id}" aria-label="Quick preview">${icon('eye', 's16')}</button><button class="ib sm" data-native="${n.id}" aria-label="Open in ${t.app}">${icon('external', 's16')}</button></td>
    </tr>`;
  }
  function renderTable(notes) {
    return `<div class="table-wrap"><table class="details"><thead><tr><th>Note</th><th>Due</th><th>Priority</th><th>Column</th><th>Tags</th><th>Badges</th><th>Group</th><th>Opens with</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${notes.map(rowHtml).join('')}</tbody></table></div>`;
  }
  ext.renderTable = renderTable;

  // Clicks in a cell edit it; they must not open the note.
  document.addEventListener('click', (e) => { if (e.target.closest?.('.table-wrap [data-cell]')) e.stopPropagation(); }, true);
  document.addEventListener('change', (e) => {
    const el = e.target.closest?.('[data-cell]'); if (!el || !el.dataset.id) return;
    const n = findNote(el.dataset.id); if (!n) return;
    const v = el.value;
    pushUndo();
    if (el.dataset.cell === 'due') { if (v) n.due = v; else { delete n.due; delete n.dueTime; } }
    else if (el.dataset.cell === 'priority') { if (v) n.priority = v; else delete n.priority; }
    else if (el.dataset.cell === 'col') K.setColumn(n, v || null, null, { board: ownerBoard(n.id) });
    else if (el.dataset.cell === 'tags') { const t = [...new Set(v.split(/[,\s]+/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean))]; if (t.length) n.tags = t; else delete n.tags; }
    save(); renderAll({ preview: false });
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
    /** The sort, group and scope choices, for saved views. */
    snapshot: () => ({ sort: pref.sort, group: pref.group, scope: pref.scope }),
    apply: (o) => { for (const k of ['sort', 'group', 'scope']) if (o && o[k] !== undefined) pref[k] = o[k]; remember(); },
  };
})();
