/* PaperDesk Freeboard: the right-click menus, and the one Add menu.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb.

   One structure in every view:
   - Note menu: Open, Quick look, Expand · Done, Due date, Priority, Tags, Badges, Move to · Link, Style, AI, Send ·
     (canvas only: Bring to front, Pin, Zoom to note) · Duplicate, Delete.
   - Background menu: Add ▸, then what the view adds (canvas: draw, arrange, frames, zoom; board: add column;
     calendar: today), then Desk ▸ and Undo / Redo.
   - Column menu: right-click a board column's header or a canvas frame's title (the same menu as their "⋯").
   - Add: the same list from the Add button, the background menu and the phone's More. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, icon, MOD, TYPES, S, save, pushUndo, undo, redo, activeBoard, findNote, ownerBoard,
    visibleNotes, addNote, deleteNote, toggleBadge, viewCenter, renderAll, renderCanvas, toWorld, resetZoom, fitTo,
    select, setTool, openPreview, maximize, toast, linkDialog, newDesk, BADGES
  } = App;
  const { workspaceFile: WF, pwa: PWA } = window.PaperDeskParts;
  const { saveWorkspaceToFile, openWorkspaceFromFile, exportDeskMarkdown, backupDialog: enhancedSyncDialog } = WF;
  const triggerOrShowPwaInstall = PWA.install;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});
  const P = window.PDPlanCore;

  // what the other parts use from this one
  Object.defineProperties(FB, {
    enhancedOpenPalette: { get: () => enhancedOpenPalette },
  });

  // Right-click menus use the app's one menu (showMenu in app.js): keyboard use, submenus and phone sheets come with it.
  const showContextMenuAt = (x, y, items) => App.showMenu({ x, y }, items);
  const canvasView = () => activeBoard().viewMode === 'freeform';

  /* ------------------------------------------------------------------ Add */
  /** The one list of things to add, in the same order everywhere. at: where on the canvas (world point). */
  function addItems(at) {
    const mk = (type) => () => FB.createNoteOnCanvas(type, at);
    const AI = window.PaperDeskAI;
    return [
      { label: 'Note', icon: 'type', hint: 'T', action: mk('text') },
      { label: 'Checklist', icon: 'checklist', action: mk('checklist') },
      ...(window.PaperDeskFocus ? [{ label: 'Document', icon: 'expand', hint: 'W', action: () => window.PaperDeskFocus.newDocument() }] : []),
      { label: 'Voice memo', icon: 'mic', action: mk('voice') },
      { label: 'Drawing', icon: 'pen', action: mk('drawing') },
      { label: 'Reminder', icon: 'alarm', action: mk('alarm') },
      { label: 'Event', icon: 'calendar', action: mk('calendar') },
      { label: 'Picture or file…', icon: 'clip', hint: MOD + 'O', action: () => FB.pickEnhancedFiles(at) },
      { label: 'Link…', icon: 'link', action: () => FB.runBookmarkLinkAction('hyperlink', at) },
      { label: 'More', icon: 'plus', sub: [
        { head: 'More to add', icon: 'plus' },
        { label: 'Web snapshot…', icon: 'globe', action: () => FB.runWebSnapshotAction(at) },
        { label: 'Screen clip', icon: 'scissors', action: () => FB.startScreenSnipper(at) },
        { label: 'Bookmark…', icon: 'bookmark', action: () => FB.runBookmarkLinkAction('bookmark', at) },
        { label: 'Email…', icon: 'mail', action: () => FB.runEmailAction(at) },
        { label: 'App shortcut…', icon: 'zap', action: () => FB.runAppShortcutAction(at) },
        { label: 'Invitation', icon: 'users', action: mk('invitation') },
        { label: 'Stamp', icon: 'stamp', action: mk('iconStamp') },
        ...(AI ? [
          { sep: true },
          { label: 'Chart', icon: 'chart', action: () => AI.newChart(at) },
          { label: 'Dictate', icon: 'mic', hint: 'D', action: () => AI.dictate(at) },
          { label: 'Create with AI…', icon: 'sparkle', hint: 'A', action: () => AI.open({ at }) },
        ] : []),
      ] },
    ];
  }
  /** The desk's file and sharing actions (background menu Desk ▸ and the More menu). */
  function fileItems() {
    return [
      { label: 'Save desk to file…', icon: 'download', hint: MOD + 'S', action: saveWorkspaceToFile },
      { label: 'Open desk file…', icon: 'file', action: openWorkspaceFromFile },
      { label: 'Export as Markdown…', icon: 'copy', action: exportDeskMarkdown },
      { label: 'Send desk to an app…', icon: 'send', action: () => window.PaperDeskSend?.open('desk') },
    ];
  }

  /* ------------------------------------------------------------------ background menu */
  function buildCanvasContextMenu(worldPt) {
    const board = activeBoard();
    const view = App.viewGroup(board.viewMode);
    const F = window.PaperDeskFences;
    const viewPart = view === 'canvas' ? [
      { label: S.tool === 'draw' ? 'Stop drawing' : 'Draw', icon: 'pen', hint: 'P', action: () => setTool(S.tool === 'draw' ? 'select' : 'draw') },
      { label: 'Select all', icon: 'cursor', hint: MOD + 'A', action: () => App.setSelection(visibleNotes().map((n) => n.id)) },
      ...(!board.isGroup ? [{ label: 'Arrange', icon: 'tidy', sub: [{ head: 'Arrange', icon: 'tidy' }, ...arrangeItems(board)] }] : []),
      ...(F && !board.isGroup ? F.viewItems(board).slice(0, 1) : []),
      { label: 'Zoom to fit', icon: 'fit', hint: 'Shift 1', action: () => fitTo(visibleNotes()) },
      { label: 'Overview map', icon: 'map', checked: !!S.showMap, action: () => { S.showMap = !S.showMap; renderCanvas(); save(); } },
    ] : view === 'kanban' && window.PaperDeskColumns?.laneMode(board) === 'column' && !board.isGroup ? [
      { label: 'Add column…', icon: 'plus', action: () => $('#structured [data-kb-newcol]')?.click() },
    ] : view === 'calendar' ? [
      { label: 'Go to today', icon: 'calendar', action: () => $('#structured [data-kb-cal="0"]')?.click() },
    ] : [];
    return [
      { head: board.title, icon: board.isGroup ? 'layers' : 'desk' },
      { label: 'Add', icon: 'plus', sub: [{ head: 'Add', icon: 'plus' }, ...addItems(worldPt)] },
      ...(viewPart.length ? [{ sep: true }, ...viewPart] : []),
      { sep: true },
      ...(!board.isGroup ? [{ label: 'Desk', icon: 'desk', sub: [
        { head: board.title, icon: 'desk' },
        { label: 'Desk style…', icon: 'palette', action: () => window.PaperDeskLook?.open() },
        { label: 'Rename, duplicate or delete…', icon: 'type', action: () => App.deskMenu({ x: innerWidth / 2 - 100, y: innerHeight / 3 }, board.id) },
        { sep: true },
        ...fileItems(),
      ] }] : []),
      { label: 'Undo', icon: 'undo', hint: MOD + 'Z', disabled: !S.undo.length, action: undo },
      { label: 'Redo', icon: 'redo', hint: MOD + 'Shift Z', disabled: !S.redo.length, action: redo },
    ];
  }
  /** Arrange: in a grid (any desk), by column and inside frames (fences.js), and put back after an old "Tidy up". */
  function arrangeItems(board) {
    return [
      { label: 'Arrange in a grid', icon: 'grid', action: App.arrangeGrid },
      ...(window.PaperDeskFences ? window.PaperDeskFences.arrangeItems(board) : []),
      ...(board.tidy ? [{ sep: true }, { label: 'Put notes back where they were', icon: 'undo', action: App.restoreTidy }] : []),
    ];
  }

  /* ------------------------------------------------------------------ note menu */
  function openLabel(n) {
    return n.type === 'voice' ? (n.recording ? 'Stop recording' : n.playing ? 'Pause' : 'Play')
      : n.type === 'audio' || n.type === 'video' ? (n.playing ? 'Pause' : 'Play')
      : n.type === 'alarm' ? 'Ring now'
      : n.type === 'calendar' ? 'Export event (.ics)'
      : n.type === 'appShortcut' ? 'Launch app'
      : n.type === 'emailLink' ? 'Write the email'
      : ['webPreview', 'hyperlink', 'bookmark'].includes(n.type) ? 'Open website'
      : `Open in ${(TYPES[n.type] || TYPES.text).app}`;
  }
  function dueItems(n) {
    const KB = window.PaperDeskColumns, PL = window.PaperDeskPlanning;
    const set = (d) => () => { pushUndo(); if (d) n.due = d; else { delete n.due; delete n.dueTime; } renderAll(); };
    const t = P.todayIso();
    return [
      { head: n.due ? `Due ${P.parseIso(n.due).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}${n.dueTime ? ' ' + n.dueTime : ''}` : 'Due date', icon: 'clock' },
      { label: 'Pick a date…', icon: 'calendar', action: () => KB?.dueDialog(n) },
      { label: 'Today', checked: n.due === t, action: set(t) },
      { label: 'Tomorrow', checked: n.due === P.addDays(t, 1), action: set(P.addDays(t, 1)) },
      { label: 'Next week', checked: n.due === P.addDays(P.mondayOf(t), 7), action: set(P.addDays(P.mondayOf(t), 7)) },
      ...(PL ? [{ label: n.repeat ? `Repeats ${P.repeatLabel(n.repeat)}…` : 'Repeat…', icon: 'refresh', action: () => PL.menuItems(n).find((x) => x.icon === 'refresh')?.action() }] : []),
      ...(n.due ? [{ sep: true }, { label: 'No due date', icon: 'x', action: set('') }] : []),
    ];
  }
  function buildNoteContextMenu(n) {
    const t = TYPES[n.type] || TYPES.text;
    const owner = ownerBoard(n.id);
    const otherDesks = S.boards.filter((d) => d !== owner);
    const KB = window.PaperDeskColumns;
    const pri = n.priority;
    const columnSub = KB && owner ? KB.columnItems(n, owner) : [];
    return [
      { head: `${t.label}: ${n.title || 'Untitled'}`, icon: t.icon },
      { label: openLabel(n), icon: 'external', hint: 'Enter', action: () => FB.enhancedOpenNative(n) },
      ...(n.type === 'voice' && !n.recording ? [{ label: 'Record', icon: 'mic', action: () => FB.toggleVoiceRecording(n) }] : []),
      ...(n.type === 'webPreview' ? [{ label: n.meta?.liveIframe ? 'Reload the live page' : 'Show the live page', icon: 'refresh', action: () => App.reloadPreview(n) }] : []),
      { label: 'Quick look', icon: 'eye', hint: 'Space', action: () => openPreview(n.id) },
      { label: 'Expand', icon: 'expand', hint: 'F', action: () => maximize(n.id) },
      ...(n.type === 'text' && window.PaperDeskFocus ? [{ label: 'Focus mode', icon: 'type', hint: 'W', action: () => window.PaperDeskFocus.open(n) }] : []),
      { sep: true },
      ...(KB ? [{ label: n.done ? 'Mark not done' : 'Mark done', icon: 'check', checked: !!n.done, action: () => KB.toggleDone(n) }] : []),
      ...(P ? [{ label: 'Due date', icon: 'clock', hint: n.due ? P.parseIso(n.due).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '', sub: dueItems(n) }] : []),
      ...(P ? [{ label: 'Priority', icon: 'flag', hint: pri ? P.PRIORITY_LABEL[pri] : '', sub: [{ head: 'Priority', icon: 'flag' },
        ...P.PRIORITIES.map((p) => ({ label: P.PRIORITY_LABEL[p], checked: pri === p, action: () => { pushUndo(); n.priority = p; renderAll(); } })),
        { label: 'No priority', checked: !pri, action: () => { pushUndo(); delete n.priority; renderAll(); } }] }] : []),
      ...(KB ? [{ label: 'Tags…', icon: 'tag', hint: (n.tags || []).slice(0, 2).map((x) => '#' + x).join(' '), action: () => KB.tagsDialog(n) }] : []),
      { label: 'Badges', icon: 'star', sub: [{ head: 'Badges', icon: 'star' }, ...BADGES.map((b) => ({ label: b.label, icon: b.icon, checked: App.hasBadge(n, b.id), action: () => toggleBadge(n.id, b.id) }))] },
      { label: 'Move to', icon: 'move', sub: [
        { head: 'Move to', icon: 'move' },
        ...(columnSub.length ? [{ label: 'Column', icon: 'kanban', sub: [{ head: 'Column', icon: 'kanban' }, ...columnSub] }] : []),
        { label: 'Desk', icon: 'desk', sub: [{ head: 'Desk', icon: 'desk' },
          ...(otherDesks.length ? otherDesks.map((d) => ({ label: d.title, icon: 'desk', hint: String(d.notes.length), action: () => App.moveNoteToDesk(n, d) })) : [{ label: 'No other desks yet', disabled: true }]),
          { sep: true }, { label: 'New desk…', icon: 'plus', action: newDesk }] },
      ] },
      { sep: true },
      { label: 'Link to…', icon: 'link', action: () => linkDialog(n.id) },
      { label: 'Style…', icon: 'palette', action: () => { select(n.id); window.PaperDeskLook?.open('sel'); } },
      ...(window.PaperDeskAI ? [{ label: 'AI', icon: 'sparkle', sub: [{ head: 'AI', icon: 'sparkle' }, ...window.PaperDeskAI.noteItems(n)] }] : []),
      { label: 'Send to an app…', icon: 'send', hint: 'S', action: () => window.PaperDeskSend?.open('note', n.id) },
      ...(canvasView() ? [
        { sep: true },
        { label: 'Bring to front', icon: 'up', action: () => bringNoteToFront(n) },
        { label: 'Pin in place', icon: 'pin', checked: n.badges.includes('pin'), action: () => toggleBadge(n.id, 'pin') },
        { label: 'Zoom to note', icon: 'fit', action: () => fitTo([n], 1.35) },
      ] : []),
      { sep: true },
      { label: 'Duplicate', icon: 'copy', action: () => duplicateNote(n) },
      { label: 'Delete', icon: 'trash', hint: 'Del', danger: true, action: () => deleteNote(n.id) },
    ];
  }

  function duplicateNote(n) {
    const clone = JSON.parse(JSON.stringify(n));
    delete clone.id;
    clone.title = (n.title || 'Note') + ' (copy)';
    clone.x = n.x + 28;
    clone.y = n.y + 28;
    addNote(clone);
    toast('Note duplicated', true);
  }

  function bringNoteToFront(n) {
    const b = ownerBoard(n.id);
    if (!b) return;
    pushUndo();
    b.notes = b.notes.filter((x) => x.id !== n.id);
    b.notes.push(n);
    renderAll();
  }

  /* ------------------------------------------------------------------ which menu a right-click opens */
  window.addEventListener('contextmenu', (e) => {
    // A board card being dragged by touch: a long press must not open a menu under the finger.
    if (document.body.classList.contains('kb-dragging')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    // Text fields keep the browser's own menu (copy, paste, spelling).
    if (e.target.matches('input, textarea')) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };

    // A note on the canvas, or a card, row or cell anywhere in the other views
    const noteEl = e.target.closest('.note');
    const structEl = e.target.closest('#structured [data-open], #structured [data-xp-note]');
    if (noteEl || structEl) {
      stop();
      const id = noteEl ? noteEl.dataset.id : structEl.dataset.open || structEl.dataset.xpNote;
      const n = findNote(id);
      if (!n) return;
      if (noteEl) select(id); else S.sel = id;
      showContextMenuAt(e.clientX, e.clientY, buildNoteContextMenu(n));
      return;
    }

    // A column: a board column's header or a canvas frame's title opens the column menu (the same as their "⋯")
    const colHead = e.target.closest('#structured .kb-col-head');
    if (colHead) {
      const key = colHead.closest('.kb-col')?.dataset.col ?? '';
      const b = activeBoard();
      if (window.PaperDeskColumns && (b.columns?.[key] || (key.startsWith('tag:') && key.length > 4))) { stop(); window.PaperDeskColumns.columnMenu({ x: e.clientX, y: e.clientY }, key); return; }
    }
    const frame = e.target.closest('#viewport .fence');
    if (frame && e.target.closest('.fence-head, .fence-title, [data-fence-menu], header') && window.PaperDeskFences?.frameMenu) {
      stop(); window.PaperDeskFences.frameMenu({ x: e.clientX, y: e.clientY }, frame.dataset.fence); return;
    }

    // A desk tab or an open cluster's tab
    const tabEl = e.target.closest('#tabs .tab');
    if (tabEl) {
      stop();
      const tabId = tabEl.dataset.tab;
      if (String(tabId).startsWith('group:')) {
        const gName = tabId.slice(6);
        showContextMenuAt(e.clientX, e.clientY, [
          { head: `Cluster: ${gName}`, icon: 'layers' },
          { label: 'Rename cluster…', icon: 'type', action: () => $('#group-rename')?.click() },
          { sep: true },
          { label: 'Remove cluster…', icon: 'x', danger: true, action: () => $('#group-ungroup')?.click() },
        ]);
      } else if (S.boards.some((x) => x.id === tabId)) App.deskMenu({ x: e.clientX, y: e.clientY }, tabId);
      return;
    }

    // The paper, or the background of any other view
    if (e.target.closest('#viewport, #structured')) {
      stop();
      const worldPt = canvasView() ? toWorld(e.clientX, e.clientY) : viewCenter();
      showContextMenuAt(e.clientX, e.clientY, buildCanvasContextMenu(worldPt));
    }
  }, true);

  /** The Add button (and N): the one Add menu, above the button. */
  function enhancedOpenPalette(at = null) {
    const addBtn = $('#add-btn')?.offsetParent ? $('#add-btn') : $('#fab')?.offsetParent ? $('#fab') : null;
    const r = addBtn ? addBtn.getBoundingClientRect() : { left: window.innerWidth / 2 - 120, top: window.innerHeight - 380 };
    showContextMenuAt(r.left, r.top - 12, [{ head: 'Add', icon: 'plus' }, ...addItems(at || viewCenter())]);
  }

  window.PaperDeskMenus = { addItems, fileItems, noteMenu: buildNoteContextMenu, openAdd: enhancedOpenPalette, install: triggerOrShowPwaInstall, backup: enhancedSyncDialog };
})();
