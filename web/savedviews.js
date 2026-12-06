/* PaperDesk saved views — a named combination of layout, filters, sort, grouping and scope.
 *
 * A view remembers: the layout of the desk you are on (canvas, Kanban, grid, list…), the search text,
 * the Type and Badge filters, sort / group / scope (views.js), and for Kanban the column filter,
 * grouping and Hide done. Pick one from the Views button in the top bar to apply it to the desk you are on.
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
  const kb = () => window.PaperDeskColumns;

  const MODE = { freeform: 'Canvas', kanban: 'Kanban', symmetricalGrid: 'Even grid', gallery: 'Gallery', asymmetricalGrid: 'Mosaic', list: 'Compact list', detailsList: 'Details' };

  function snapshot(name) {
    const b = activeBoard(); const p = kb()?.pref || {};
    return {
      name, mode: b.isGroup ? null : b.viewMode,
      search: S.search || '', type: S.typeFilter || '', badge: S.badgeFilter || '',
      views: V.snapshot(),
      kb: { colFilter: p.colFilter || '', groupBy: p.groupBy || 'column', hideDone: !!p.hideDone },
    };
  }

  function apply(v) {
    const b = activeBoard();
    if (v.mode && !b.isGroup) b.viewMode = v.mode;
    S.search = v.search || ''; S.typeFilter = v.type || ''; S.badgeFilter = v.badge || '';
    const box = $('#search'); if (box) box.value = S.search;
    $('#search-box')?.classList.toggle('open', !!S.search);   // on narrow screens the box is folded away unless open
    V.apply(v.views);
    const k = kb();
    if (k?.pref && v.kb) { Object.assign(k.pref, v.kb); k.savePref?.(); }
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

  function addButton() {
    if ($('#views-btn')) return;
    const b = document.createElement('button');
    b.className = 'ib'; b.id = 'views-btn'; b.type = 'button';
    b.setAttribute('aria-label', 'Saved views'); b.title = 'Saved views';
    b.innerHTML = icon('layers');
    b.addEventListener('click', () => menu(b));
    const sync = $('#sync-btn'); if (sync) sync.parentNode.insertBefore(b, sync);
  }
  addButton();

  window.PaperDeskSavedViews = { list: load, snapshot, apply, saveCurrent };
})();
