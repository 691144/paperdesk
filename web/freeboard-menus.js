/* PaperDesk Freeboard: the right-click menus.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, icon, MOD, TYPES, S, save, pushUndo, undo, redo, groupTabs, activeBoard, viewOf, findNote, ownerBoard,
    visibleNotes, addNote, deleteNote, toggleBadge, viewCenter, renderAll, renderCanvas, toWorld, resetZoom, fitTo,
    select, switchTo, setTool, setViewGroup, openPreview, maximize, toggleTidy, toast, linkDialog, newDesk, BADGES
  } = App;
  const { workspaceFile: WF, pwa: PWA } = window.PaperDeskParts;
  const { saveWorkspaceToFile, openWorkspaceFromFile, exportDeskMarkdown, backupDialog: enhancedSyncDialog, download } = WF;
  const triggerOrShowPwaInstall = PWA.install;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    enhancedOpenPalette: { get: () => enhancedOpenPalette },
  });

  /* ------------------------------------------------------------------
     11. Custom Right-Click Context Menu System (with Submenus)
     ------------------------------------------------------------------ */
  // Right-click menus use the app's one menu (showMenu in app.js): keyboard use, submenus and phone sheets come with it.
  const showContextMenuAt = (x, y, items) => App.showMenu({ x, y }, items);

  /* Build Canvas Context Menu Items */
  function buildCanvasContextMenu(worldPt) {
    const board = activeBoard();
    const desks = S.boards;
    const groups = groupTabs();

    return [
      { head: `${board.title} · Desk Menu`, icon: 'desk' },
      { label: 'Desk Theme and Note Look…', icon: 'tag', action: () => window.PaperDeskLook?.open() },
      { sec: 'Create Note on Canvas' },
      { label: 'Text Note', icon: 'type', hint: 'Dbl-click', action: () => FB.createNoteOnCanvas('text', worldPt) },
      { label: 'Checklist', icon: 'checklist', action: () => FB.createNoteOnCanvas('checklist', worldPt) },
      { label: 'Voice Memo (Record & Play)', icon: 'mic', action: () => FB.createNoteOnCanvas('voice', worldPt) },
      { label: 'Drawing / Sketch Pad', icon: 'pen', action: () => FB.createNoteOnCanvas('drawing', worldPt) },
      { label: 'Reminder / Alarm', icon: 'alarm', action: () => FB.createNoteOnCanvas('alarm', worldPt) },
      ...(window.PaperDeskAI ? [
        { label: 'Chart', icon: 'chart', action: () => window.PaperDeskAI.newChart(worldPt) },
        { label: 'Dictate a Note (Speech to Text)', icon: 'mic', hint: 'D', action: () => window.PaperDeskAI.dictate(worldPt) },
        { label: 'Create with AI…', icon: 'sparkle', hint: 'A', action: () => window.PaperDeskAI.open({ at: worldPt }) },
      ] : []),
      {
        label: 'More On-Canvas Notes', icon: 'calendar',
        sub: [
          { head: 'Events & Stickers', icon: 'calendar' },
          { label: 'Calendar Event', icon: 'calendar', action: () => FB.createNoteOnCanvas('calendar', worldPt) },
          { label: 'Invitation (with RSVP)', icon: 'users', action: () => FB.createNoteOnCanvas('invitation', worldPt) },
          { label: 'Stamp / Sticker', icon: 'stamp', action: () => FB.createNoteOnCanvas('iconStamp', worldPt) },
        ]
      },
      { sep: true },
      { sec: 'External Files & Links' },
      { label: 'Add / Link File(s)…', icon: 'clip', hint: MOD + 'O', action: () => FB.pickEnhancedFiles(worldPt) },
      {
        label: 'Link External Element', icon: 'bookmark',
        sub: [
          { head: 'External Linked Items', icon: 'link' },
          { label: 'Add PDF / Office / Media File…', icon: 'file', action: () => FB.pickEnhancedFiles(worldPt) },
          { label: 'Web Bookmark…', icon: 'bookmark', action: () => FB.runBookmarkLinkAction('bookmark', worldPt) },
          { label: 'Web Hyperlink…', icon: 'link', action: () => FB.runBookmarkLinkAction('hyperlink', worldPt) },
          { label: 'Application Shortcut…', icon: 'zap', action: () => FB.runAppShortcutAction(worldPt) },
          { label: 'Email Deep-Link…', icon: 'mail', action: () => FB.runEmailAction(worldPt) },
        ]
      },
      { sep: true },
      { sec: 'Action Tools' },
      { label: 'Screen Clip Snipper', icon: 'scissors', action: () => FB.startScreenSnipper(worldPt) },
      { label: 'Capture Web Snapshot…', icon: 'globe', action: () => FB.runWebSnapshotAction(worldPt) },
      { label: 'Link Notes into Group', icon: 'link', hint: 'L', action: () => setTool('link') },
      { label: 'Compose Email Action…', icon: 'mail', action: () => FB.runEmailAction(worldPt) },
      { label: S.tool === 'draw' ? 'Exit Draw Tool' : 'Freehand Draw on Paper', icon: 'pen', hint: 'P', action: () => setTool(S.tool === 'draw' ? 'select' : 'draw') },
      { sep: true },
      {
        label: 'View & Arrange', icon: 'grid',
        sub: [
          { head: 'Layout & Zoom', icon: 'canvas' },
          ...(!board.isGroup ? [{ label: board.tidy ? 'Undo Tidy Grid' : 'Tidy Up Notes in Grid', icon: 'tidy', action: toggleTidy }, { sep: true }] : []),
          { label: 'Freeform Desk Canvas', icon: 'canvas', checked: board.viewMode === 'freeform', action: () => setViewGroup('canvas') },
          { label: 'Symmetrical Grid', icon: 'grid', checked: board.viewMode === 'symmetricalGrid', action: () => { viewOf(board).viewMode = 'symmetricalGrid'; renderAll(); } },
          { label: 'Gallery View', icon: 'image', checked: board.viewMode === 'gallery', action: () => { viewOf(board).viewMode = 'gallery'; renderAll(); } },
          { label: 'Mosaic Grid', icon: 'grid', checked: board.viewMode === 'asymmetricalGrid', action: () => { viewOf(board).viewMode = 'asymmetricalGrid'; renderAll(); } },
          { label: 'Details Table List', icon: 'list', checked: board.viewMode === 'detailsList', action: () => { viewOf(board).viewMode = 'detailsList'; renderAll(); } },
          { sep: true },
          { label: 'Zoom to Fit All Notes', icon: 'fit', hint: 'Shift 1', action: () => fitTo(visibleNotes()) },
          { label: 'Reset Zoom (100%)', hint: MOD + '0', action: resetZoom },
          { label: 'Toggle Overview Map', icon: 'map', checked: !!S.showMap, action: () => { S.showMap = !S.showMap; renderCanvas(); save(); } },
        ]
      },
      {
        label: 'Desks & Group Canvases', icon: 'layers',
        sub: [
          { head: 'Switch Desk', icon: 'desk' },
          ...desks.map((d) => ({ label: `${d.title} (${d.notes.length})`, icon: 'desk', checked: d.id === S.activeId, action: () => switchTo(d.id) })),
          ...(groups.length ? [{ sep: true }, { sec: 'Auto-Generated Groups' }, ...groups.map((g) => ({ label: `${g.title} (${g.notes.length})`, icon: 'layers', checked: g.id === S.activeId, action: () => switchTo(g.id) }))] : []),
          { sep: true },
          { label: 'New Desk…', icon: 'plus', action: newDesk },
        ]
      },
      {
        label: 'Save & Cloud Sync', icon: 'cloud',
        sub: [
          { head: 'Workspace Persistence', icon: 'cloud' },
          { label: 'Save Desk to File…', icon: 'download', hint: MOD + 'S', action: saveWorkspaceToFile },
          { label: 'Open Desk File…', icon: 'file', action: openWorkspaceFromFile },
          { label: 'Export Desk as Markdown…', icon: 'copy', action: exportDeskMarkdown },
          { label: 'Send Desk to Another App…', icon: 'send', action: () => window.PaperDeskSend?.open('desk') },
          { sep: true },
          { label: 'Cloud Sync & Backup Settings…', icon: 'cloud', action: enhancedSyncDialog },
          { label: 'Install PaperDesk as App (PWA)…', icon: 'download', action: triggerOrShowPwaInstall },
        ]
      },
      { sep: true },
      { label: 'Undo', icon: 'undo', hint: MOD + 'Z', disabled: !S.undo.length, action: undo },
      { label: 'Redo', icon: 'redo', hint: MOD + 'Y', disabled: !S.redo.length, action: redo },
    ];
  }

  /* Build Note Context Menu Items */
  function buildNoteContextMenu(n) {
    const t = TYPES[n.type] || TYPES.text;
    const owner = ownerBoard(n.id);
    const otherDesks = S.boards.filter((d) => d !== owner);

    const execLabel = n.type === 'voice' ? (n.recording ? 'Stop Recording' : n.playing ? 'Pause Voice Memo' : 'Play Voice Memo')
      : n.type === 'audio' || n.type === 'video' ? (n.playing ? 'Pause Media' : 'Play Media')
      : n.type === 'alarm' ? 'Test / Ring Reminder Now'
      : n.type === 'calendar' ? 'Export Event (.ics)'
      : n.type === 'appShortcut' ? 'Launch Application'
      : n.type === 'emailLink' ? 'Compose / Send Email'
      : ['webPreview', 'hyperlink', 'bookmark'].includes(n.type) ? 'Open Website in New Tab'
      : 'Open / Execute Note';

    return [
      { head: `${t.label}: ${n.title || 'Untitled'}`, icon: t.icon },
      { label: 'Quick Look Preview', icon: 'eye', hint: 'Space', action: () => openPreview(n.id) },
      { label: 'Colour and Style…', icon: 'tag', action: () => { select(n.id); window.PaperDeskLook?.open('sel'); } },
      { label: 'Send to Another App…', icon: 'send', hint: 'S', action: () => window.PaperDeskSend?.open('note', n.id) },
      ...(window.PaperDeskAI ? [{ label: 'AI', icon: 'sparkle', sub: [{ head: 'AI actions', icon: 'sparkle' }, ...window.PaperDeskAI.noteItems(n)] }] : []),
      { label: 'Expand to Full Canvas', icon: 'expand', hint: 'F', action: () => maximize(n.id) },
      { label: execLabel, icon: 'external', action: () => FB.enhancedOpenNative(n) },
      ...(n.type === 'voice' ? [{ label: n.recording ? 'Stop Microphone Recording' : 'Record Microphone Audio', icon: 'mic', action: () => FB.toggleVoiceRecording(n) }] : []),
      ...(n.type === 'webPreview' ? [{ label: n.meta?.liveIframe ? 'Reload Live Page' : 'Show Live Page', icon: 'refresh', action: () => App.reloadPreview(n) }, ...(n.meta?.liveIframe ? [{ label: 'Show Simple Card', icon: 'globe', action: () => { pushUndo(); n.meta.liveIframe = false; renderAll(); } }] : [])] : []),
      { sep: true },
      { label: 'Edit Title Inline', icon: 'type', hint: 'Enter', action: () => { select(n.id); $(`.note[data-id="${n.id}"] .pd-inline-title`)?.focus(); } },
      { label: 'Start Interactive Link from Note', icon: 'link', action: () => { setTool('link'); S.pendingLink = n.id; renderCanvas(); } },
      { label: 'Link to Note (Dialog)…', icon: 'layers', action: () => linkDialog(n.id) },
      {
        label: 'Badges & Markers', icon: 'tag',
        sub: [
          { head: 'Toggle Badges', icon: 'tag' },
          ...BADGES.map((b) => ({
            label: b.label,
            icon: b.icon,
            checked: App.hasBadge(n, b.id),
            action: () => toggleBadge(n.id, b.id),
          })),
        ]
      },
      ...(window.PaperDeskColumns ? window.PaperDeskColumns.noteMenuItems(n) : []),
      {
        label: 'Move to Desk', icon: 'move',
        sub: otherDesks.length
          ? otherDesks.map((d) => ({
              label: `${d.title} (${d.notes.length})`,
              icon: 'desk',
              action: () => App.moveNoteToDesk(n, d),
            }))
          : [{ label: 'New Desk…', icon: 'plus', action: newDesk }]
      },
      { sep: true },
      { label: 'Duplicate Note', icon: 'copy', action: () => duplicateNote(n) },
      { label: n.badges.includes('pin') ? 'Unpin Position' : 'Pin Note in Place', icon: 'pin', checked: n.badges.includes('pin'), action: () => toggleBadge(n.id, 'pin') },
      { label: 'Bring to Front', icon: 'up', action: () => bringNoteToFront(n) },
      { label: 'Zoom to Note', icon: 'fit', action: () => fitTo([n], 1.35) },
      { sep: true },
      { label: 'Delete Note', icon: 'trash', hint: 'Del', danger: true, action: () => deleteNote(n.id) },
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

  /* Global Right-Click Handler (Capture Phase so it overrides old behavior cleanly) */
  window.addEventListener('contextmenu', (e) => {
    // A Kanban card being dragged by touch: a long press must not open a menu under the finger.
    if (document.body.classList.contains('kb-dragging')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    // Text fields keep the browser's own menu (copy, paste, spelling).
    if (e.target.matches('input, textarea')) return;

    // 1. Right-click on a note on the canvas or in Structured Grid/List view
    const noteEl = e.target.closest('.note');
    const structEl = e.target.closest('#structured [data-open]');
    if (noteEl || structEl) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = noteEl ? noteEl.dataset.id : structEl.dataset.open;
      const n = findNote(id);
      if (!n) return;
      select(id);
      showContextMenuAt(e.clientX, e.clientY, buildNoteContextMenu(n));
      return;
    }

    // 2. Right-click on a Group Tab or Desk Tab in Topbar
    const tabEl = e.target.closest('#tabs .tab');
    if (tabEl) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const tabId = tabEl.dataset.tab;
      if (String(tabId).startsWith('group:')) {
        const gName = tabId.slice(6);
        showContextMenuAt(e.clientX, e.clientY, [
          { head: `Group: ${gName}`, icon: 'layers' },
          { label: 'Open Group Canvas', icon: 'canvas', action: () => switchTo(tabId) },
          { label: 'Rename Group…', icon: 'type', action: () => { switchTo(tabId); $('#group-rename')?.click(); } },
          { sep: true },
          { label: 'Ungroup…', icon: 'x', danger: true, action: () => { switchTo(tabId); $('#group-ungroup')?.click(); } },
        ]);
      } else {
        // the same desk menu as the desk button (rename, duplicate, delete with a question)
        if (S.boards.some((x) => x.id === tabId)) App.deskMenu({ x: e.clientX, y: e.clientY }, tabId);
      }
      return;
    }

    // 3. Right-click on the Canvas or Structured View background
    if (e.target.closest('#viewport, #structured')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const worldPt = activeBoard().viewMode === 'freeform' ? toWorld(e.clientX, e.clientY) : viewCenter();
      showContextMenuAt(e.clientX, e.clientY, buildCanvasContextMenu(worldPt));
    }
  }, true);

  // Also wire the "+ Add" buttons (#add-btn, #phone-add, #fab) and openPalette so they open the Context Menu or create on-canvas notes without the old form popup
  function enhancedOpenPalette(at = null) {
    const addBtn = $('#add-btn');
    const r = addBtn && addBtn.offsetParent ? addBtn.getBoundingClientRect() : { left: window.innerWidth / 2 - 120, top: window.innerHeight - 380 };
    showContextMenuAt(r.left, r.top - 12, buildCanvasContextMenu(at || viewCenter()));
  }
})();
