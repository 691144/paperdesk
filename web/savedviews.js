/* PaperDesk saved views — a named combination of layout, filters, sort, grouping and scope.
 *
 * A view remembers: the view of the desk you are on (canvas, board, calendar, grid, list), the search text,
 * the Type and Badge filters, and every view setting in views.js (sort, group by, scope, card size, layouts and
 * the other filters). Pick one from View ▸ Saved views in the top bar to apply it to the desk you are on.
 * Saved views are kept on this device. A view with search text opens the search box, also on narrow screens
 * where it is folded into an icon, so a hidden search never filters the desk unseen. Deleting a view can be undone
 * from the toast, or later from the menu ("Bring back …") until the page is reloaded.
 */
(function () {
  const A = window.PaperDeskApp, V = window.PaperDeskViews;
  if (!A || !V) return;
  const { S, $, icon, showMenu, promptText, renderAll, toast, activeBoard } = A;

  const KEY = 'pd.savedViews';
  const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } };
  const store = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { toast('Could not save: this browser blocked storage'); } };
  const MODE = { freeform: 'Canvas', kanban: 'Board', calendar: 'Calendar', symmetricalGrid: 'Grid', gallery: 'Grid', asymmetricalGrid: 'Grid', list: 'List', detailsList: 'List' };

  function snapshot(name) {
    const b = activeBoard();
    return {
      name, mode: b.isGroup ? null : b.viewMode,
      search: S.search || '', type: S.typeFilter || '', badge: S.badgeFilter || '',
      views: V.snapshot(),
    };
  }

  function apply(v) {
    const b = activeBoard();
    if (v.mode && !b.isGroup) b.viewMode = v.mode;
    S.search = v.search || ''; S.typeFilter = v.type || ''; S.badgeFilter = v.badge || '';
    const box = $('#search'); if (box) box.value = S.search;
    $('#search-box')?.classList.toggle('open', !!S.search);   // on narrow screens the box is folded away unless open
    // Views saved before the settings were shared kept the board's own column filter, grouping and Hide done.
    const old = v.kb ? { col: v.kb.colFilter || '', hideDone: !!v.kb.hideDone, ...(v.kb.groupBy === 'tag' ? { group: 'tag' } : {}) } : {};
    V.apply({ ...old, ...v.views });
    S.sel = null; S.multi?.clear?.();
    renderAll({ preview: false });
    toast(`View: ${v.name}`);
  }

  async function saveCurrent() {
    const name = (await promptText('Save view', 'Name', '', 'Save', 'e.g. This week, High priority, All desks by type'))?.trim();
    if (!name) return;
    const list = load();
    const i = list.findIndex((x) => x.name.toLowerCase() === name.toLowerCase());
    const v = snapshot(name);
    if (i >= 0) list[i] = v; else list.push(v);
    store(list);
    toast(i >= 0 ? `Updated view “${name}”` : `Saved view “${name}”`);
  }

  /* Deleting: the last deleted view is kept in memory, so it can come back, from the toast's Undo or the menu. */
  let deleted = null;   // { view, index }
  function remove(v) {
    const list = load(); const index = list.findIndex((x) => x.name === v.name); if (index < 0) return;
    deleted = { view: list[index], index };
    list.splice(index, 1); store(list);
    toast(`Deleted view “${v.name}”`, restore);
  }
  function restore() {
    if (!deleted) return;
    const list = load(); const { view, index } = deleted; deleted = null;
    if (!list.some((x) => x.name.toLowerCase() === view.name.toLowerCase())) { list.splice(Math.min(index, list.length), 0, view); store(list); }
    toast(`Brought back view “${view.name}”`);
  }

  function menu(anchor) {
    const list = load();
    showMenu(anchor, [
      { lbl: 'Saved views' },
      ...(list.length ? list.map((v) => ({ label: v.name, icon: 'layers', hint: v.mode ? MODE[v.mode] || '' : '', action: () => apply(v) }))
        : [{ label: 'No saved views yet', disabled: true }]),
      { sep: true },
      { label: 'Save current view…', icon: 'plus', action: saveCurrent },
      ...(list.length ? [{ label: 'Delete a view', icon: 'trash', sub: [{ head: 'Delete a view', icon: 'trash' },
        ...list.map((v) => ({ label: v.name, danger: true, action: () => remove(v) }))] }] : []),
      ...(deleted ? [{ label: `Bring back “${deleted.view.name}”`, icon: 'refresh', action: restore }] : []),
    ]);
  }

  /** The saved views as menu items, for the View menu (viewbar.js). */
  function items() {
    const list = load();
    return [
      ...(list.length ? list.map((v) => ({ label: v.name, icon: 'layers', hint: v.mode ? MODE[v.mode] || '' : '', action: () => apply(v) }))
        : [{ label: 'No saved views yet', disabled: true }]),
      { sep: true },
      { label: 'Save current view…', icon: 'plus', action: saveCurrent },
      ...(list.length ? [{ label: 'Delete a view', icon: 'trash', sub: [{ head: 'Delete a view', icon: 'trash' },
        ...list.map((v) => ({ label: v.name, danger: true, action: () => remove(v) }))] }] : []),
      ...(deleted ? [{ label: `Bring back “${deleted.view.name}”`, icon: 'refresh', action: restore }] : []),
    ];
  }

  window.PaperDeskSavedViews = { list: load, snapshot, apply, saveCurrent, items, menu };
})();
