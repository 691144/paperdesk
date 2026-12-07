/* PaperDesk view bar: the same controls for every view, in the top bar.
 *
 * - Filter: one menu with a branch per filter (type, badge, column, priority, due date, desks) and Hide done.
 *   Every active filter shows as a chip under the top bar, with an x to drop it, so a filter never hides notes unseen.
 * - View: group by, sort, card size, the view's own layout (grid heights, list details, calendar scale, canvas
 *   frames and arrange) and saved views. A branch shows only where it means something (no sort on the canvas).
 * - More (…): desk style, theme, desk files, sync and backup, install; on a phone also the five views.
 * - Keys 1 to 5 switch view: canvas, board, calendar, grid, list.
 * The settings themselves live in views.js (shared by every view and kept on this device).
 */
(function () {
  'use strict';
  const A = window.PaperDeskApp, V = window.PaperDeskViews, P = window.PDPlanCore, K = window.PDColumns;
  if (!A || !V || !P) return;
  const { $, esc, icon, S, TYPES, BADGES, B, showMenu, renderAll, activeBoard, setViewGroup, viewGroup, isPhone, ext } = A;
  const pref = V.pref;
  const VIEWS = [['canvas', 'Canvas', 'canvas'], ['kanban', 'Board', 'kanban'], ['calendar', 'Calendar', 'calendar'], ['grid', 'Grid', 'grid'], ['list', 'List', 'list']];
  const DUE = [['late', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['any', 'Has a due date'], ['none', 'No due date']];
  const SIZES = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']];

  const set = (k, v) => V.set(k, v);
  const redraw = () => renderAll({ preview: false });
  const view = () => viewGroup(activeBoard().viewMode);
  const oneDesk = () => { const b = activeBoard(); return !b.isGroup && pref.scope !== 'all'; };

  /* ------------------------------------------------------------ the active filters */
  /** Each active filter: its chip text and how to drop it. Search has its own box and is not listed. */
  function active() {
    const b = activeBoard(); const out = [];
    if (S.typeFilter) out.push({ text: `Type: ${TYPES[S.typeFilter]?.label || S.typeFilter}`, clear: () => { S.typeFilter = null; } });
    if (S.badgeFilter) out.push({ text: `Badge: ${B[S.badgeFilter]?.label || S.badgeFilter}`, clear: () => { S.badgeFilter = null; } });
    if (pref.col && oneDesk() && (pref.col === '__inbox' || b.columns?.[pref.col])) out.push({ text: `Column: ${pref.col === '__inbox' ? 'Inbox' : b.columns[pref.col].title}`, clear: () => { pref.col = ''; } });
    if (pref.priority) out.push({ text: `Priority: ${pref.priority === 'none' ? 'none' : P.PRIORITY_LABEL[pref.priority]}`, clear: () => { pref.priority = ''; } });
    if (pref.due) out.push({ text: `Due: ${(DUE.find((d) => d[0] === pref.due) || [, pref.due])[1]}`, clear: () => { pref.due = ''; } });
    if (pref.hideDone) out.push({ text: 'Done notes hidden', clear: () => { pref.hideDone = false; } });
    if (pref.scope === 'all' && !b.isGroup) out.push({ text: 'All desks', clear: () => { pref.scope = 'desk'; } });
    return out;
  }
  function clearAll() { for (const f of active()) f.clear(); V.set('col', pref.col); }   // V.set remembers and redraws
  function drawChips() {
    const list = active();
    const box = $('#filter-chips'); const count = $('#filter-count');
    if (count) { count.hidden = !list.length; count.textContent = String(list.length); }
    $('#filter-btn')?.classList.toggle('active', !!list.length);
    if (!box) return;
    box.hidden = !list.length;
    box.innerHTML = list.length ? `${list.map((f, i) => `<span class="fchip">${esc(f.text)}<button type="button" class="x" data-fchip="${i}" aria-label="Remove filter ${esc(f.text)}" title="Remove">${icon('x', 's12')}</button></span>`).join('')}<button type="button" class="btn ghost fclear" data-fchip="all">Clear all</button>` : '';
  }
  $('#filter-chips')?.addEventListener('click', (e) => {
    const c = e.target.closest('[data-fchip]'); if (!c) return;
    if (c.dataset.fchip === 'all') { clearAll(); return; }
    active()[+c.dataset.fchip]?.clear(); V.set('col', pref.col);
  });

  /* ------------------------------------------------------------ Filter menu */
  const radio = (head, ic, opts, cur, pick) => [{ head, icon: ic }, ...opts.map(([v, l, i]) => ({ label: l, icon: i, checked: (cur || '') === v, action: () => pick(v) }))];
  function filterItems() {
    const b = activeBoard();
    const cols = oneDesk() && K ? K.columnsOf(b) : [];
    const any = active().length;
    const hint = (v, list) => (v ? (list.find((x) => x[0] === v) || [, ''])[1] : '');
    const typeOpts = [['', 'Any type'], ...Object.entries(TYPES).map(([k, t]) => [k, t.label, t.icon])];
    const badgeOpts = [['', 'Any badge'], ...BADGES.map((x) => [x.id, x.label, x.icon])];
    const colOpts = [['', 'Any column'], ['__inbox', 'Inbox'], ...cols.map((c) => [c.id, c.title])];
    const priOpts = [['', 'Any priority'], ...P.PRIORITIES.map((p) => [p, P.PRIORITY_LABEL[p]]), ['none', 'No priority']];
    const dueOpts = [['', 'Any time'], ...DUE];
    return [
      { lbl: 'Filter' },
      { label: 'Type', icon: 'file', hint: hint(S.typeFilter, typeOpts), sub: radio('Type', 'file', typeOpts, S.typeFilter, (v) => { S.typeFilter = v || null; redraw(); }) },
      { label: 'Badge', icon: 'star', hint: hint(S.badgeFilter, badgeOpts), sub: radio('Badge', 'star', badgeOpts, S.badgeFilter, (v) => { S.badgeFilter = v || null; redraw(); }) },
      ...(cols.length ? [{ label: 'Column', icon: 'kanban', hint: hint(pref.col, colOpts), sub: radio('Column', 'kanban', colOpts, pref.col, (v) => set('col', v)) }] : []),
      { label: 'Priority', icon: 'flag', hint: hint(pref.priority, priOpts), sub: radio('Priority', 'flag', priOpts, pref.priority, (v) => set('priority', v)) },
      { label: 'Due date', icon: 'clock', hint: hint(pref.due, dueOpts), sub: radio('Due date', 'clock', dueOpts, pref.due, (v) => set('due', v)) },
      ...(!b.isGroup ? [{ label: 'Desks', icon: 'desk', hint: pref.scope === 'all' ? 'All desks' : 'This desk', sub: radio('Desks', 'desk', [['desk', 'This desk'], ['all', 'All desks']], pref.scope, (v) => set('scope', v)) }] : []),
      { label: 'Hide done notes', icon: 'check', checked: !!pref.hideDone, action: () => set('hideDone', !pref.hideDone) },
      { sep: true },
      { label: 'Clear all filters', icon: 'x', disabled: !any, action: clearAll },
    ];
  }

  /* ------------------------------------------------------------ View menu */
  function viewItems() {
    const b = activeBoard(); const v = view();
    const name = VIEWS.find((x) => x[0] === v)?.[1] || 'View';
    const board = v === 'kanban';
    const groupOpts = board ? V.GROUPS.filter(([k]) => k && k !== 'desk').map(([k, l]) => [k, l]) : V.GROUPS;
    const groupCur = board ? (window.PaperDeskColumns?.laneMode(b) === 'column' ? 'column' : pref.group) : pref.group;
    const items = [{ lbl: `View: ${name}` }];
    if (v === 'kanban' || v === 'grid' || v === 'list') {
      items.push({ label: 'Group by', icon: 'layers', hint: (groupOpts.find((x) => x[0] === groupCur) || [, ''])[1], sub: radio('Group by', 'layers', groupOpts, groupCur, (k) => set('group', board && k === 'column' ? '' : k)) });
    }
    if (v === 'grid' || v === 'list') {
      items.push({ label: 'Sort', icon: 'up', hint: (V.SORTS.find((x) => x[0] === pref.sort) || [, ''])[1], sub: radio('Sort', 'up', V.SORTS, pref.sort, (k) => set('sort', k)) });
    }
    if (v === 'kanban' || v === 'calendar' || v === 'grid') {
      items.push({ label: 'Card size', icon: 'grid', hint: (SIZES.find((x) => x[0] === pref.size) || [, ''])[1], sub: radio('Card size', 'grid', SIZES, pref.size, (k) => set('size', k)) });
    }
    if (v === 'grid') items.push({ label: 'Equal heights', icon: 'grid', checked: pref.equal !== false, action: () => set('equal', pref.equal === false) });
    if (v === 'list') items.push({ label: 'Details', icon: 'list', checked: !!pref.details, disabled: isPhone(), hint: isPhone() ? 'Wider screens' : '', action: () => set('details', !pref.details) });
    if (v === 'calendar') items.push({ label: 'Columns', icon: 'calendar', hint: { day: 'Days', week: 'Weeks', month: 'Months' }[pref.calScale], sub: radio('Columns', 'calendar', [['day', 'Days'], ['week', 'Weeks'], ['month', 'Months']], pref.calScale, (k) => { pref.calOffset = 0; set('calScale', k); }) });
    if (v === 'canvas') {
      const F = window.PaperDeskFences;
      if (!b.isGroup) {
        items.push({ label: 'Arrange', icon: 'tidy', sub: [{ head: 'Arrange', icon: 'tidy' }, { label: 'Arrange in a grid', icon: 'grid', action: A.arrangeGrid }, ...(F ? F.arrangeItems(b) : []), ...(b.tidy ? [{ sep: true }, { label: 'Put notes back where they were', icon: 'undo', action: A.restoreTidy }] : [])] });
        if (F) items.push(...F.viewItems(b));
      }
      items.push({ label: 'Overview map', icon: 'map', checked: !!S.showMap, action: () => { S.showMap = !S.showMap; A.renderCanvas(); A.save(); } });
    }
    const SV = window.PaperDeskSavedViews;
    if (SV?.items) items.push({ sep: true }, { label: 'Saved views', icon: 'layers', sub: [{ head: 'Saved views', icon: 'layers' }, ...SV.items()] });
    return items;
  }

  /* ------------------------------------------------------------ More menu */
  function moreItems() {
    const M = window.PaperDeskMenus;
    const v = view();
    const inst = A.getInstall?.();
    return [
      ...(isPhone() ? [
        { lbl: 'View' },
        ...VIEWS.map(([k, l, ic]) => ({ label: l, icon: ic, checked: v === k, action: () => setViewGroup(k) })),
        { label: 'Filter…', icon: 'filter', hint: active().length ? String(active().length) : '', action: () => openFilter() },
        { label: 'View options…', icon: 'sliders', action: () => openView() },
        { label: 'Redo', icon: 'redo', disabled: !S.redo.length, action: A.redo },
        { sep: true },
      ] : []),
      { label: 'Desk style…', icon: 'palette', action: () => window.PaperDeskLook?.open() },
      { label: S.theme === 'dark' ? 'Warm paper theme' : 'Dark slate theme', icon: S.theme === 'dark' ? 'sun' : 'moon', action: () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; redraw(); } },
      { sep: true },
      ...(M ? M.fileItems() : []),
      { sep: true },
      { label: 'Sync and backup…', icon: 'cloud', action: () => A.syncDialog() },
      ...((M?.install || inst) && !matchMedia('(display-mode: standalone)').matches && !navigator.standalone ? [{ label: 'Install as an app…', icon: 'download', action: () => (M?.install ? M.install() : inst.prompt()) }] : []),
    ];
  }
  // Menus open under their button; on a phone, where Filter and View sit in More, they open from More.
  const anchor = (id) => { const el = $(id); return el && el.getClientRects().length ? el : $('#more-phone'); };
  const openFilter = () => showMenu(anchor('#filter-btn'), filterItems());
  const openView = () => showMenu(anchor('#view-btn'), viewItems());
  $('#filter-btn')?.addEventListener('click', openFilter);
  $('#view-btn')?.addEventListener('click', openView);
  $('#more-phone')?.addEventListener('click', (e) => showMenu(e.currentTarget, moreItems()));

  /* ------------------------------------------------------------ keys 1 to 5 */
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const k = A.keyOf(e); const i = '12345'.indexOf(k); if (i < 0 || k === '') return;
    const a = document.activeElement; if (a && a.matches('input, textarea, select, [contenteditable="true"]')) return;
    if (document.querySelector('dialog[open]') || A.menuOpen?.() || S.previewId || S.maxId || document.body.classList.contains('focus-on')) return;
    e.preventDefault(); setViewGroup(VIEWS[i][0]);
  });

  ext.afterTopbar.push(drawChips);
  window.PaperDeskViewBar = { filterItems, viewItems, moreItems, active, clearAll, openFilter, openView };
  renderAll({ preview: false });
})();
