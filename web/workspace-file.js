/* PaperDesk: saving and opening a desk as a file, Markdown export, and the backup and cloud-sync dialog.
   Split out of freeboard_features.js: it needs only the app's own functions (window.PaperDeskApp) and hands what the
   rest needs to window.PaperDeskParts. Loaded before freeboard_features.js. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, $$, esc, icon, MOD, uid, clamp, isPhone,
    TYPES, BADGES, B, INKS,
    S, PAL, vpEl,
    save, pushUndo, undo, redo,
    groupNames, gColor, groupTabs,
    activeBoard, viewOf, homeBoard, findNote, ownerBoard, linksFor, visibleNotes,
    addNote, deleteNote, toggleBadge, createLink, viewCenter,
    shortAgo, timeAgo, host, emailOf, nameFromEmail, initials, fileName, pathOf,
    renderAll, renderTopbar, renderGroupBar, renderMain, renderCanvas, renderLinks, renderInk,
    applyTransform, positionNoteBar, drawOverview, renderRail, renderViewers,
    toWorld, zoomStep, resetZoom, fitTo, reveal,
    select, startEdit, commitEdit, switchTo, setTool, setViewGroup,
    openPreview, maximize, toggleTidy,
    toast, openDialog, promptText, confirmDialog,
    linkDialog, editLinkDialog, newDesk, orig
  } = App;

  /* ------------------------------------------------------------------
     12. Real Save / Load / Export & Functional Cloud Sync
     ------------------------------------------------------------------ */
  const sendCtx = () => ({ types: TYPES, badges: App.B, desk: activeBoard()?.title || '' });
  function download(text, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  let fileHandle = null;

  async function workspacePayload() {
    return JSON.stringify({
      app: 'PaperDesk',
      version: 2,
      exportedAt: new Date().toISOString(),
      activeId: S.activeId,
      theme: S.theme,
      boards: await App.inlineFiles(S.boards),   // files as text, so the backup stands alone
    }, null, 2);
  }

  async function saveWorkspaceToFile() {
    const json = await workspacePayload();
    if (window.showSaveFilePicker) {
      try {
        if (!fileHandle) {
          fileHandle = await window.showSaveFilePicker({
            suggestedName: 'paperdesk-workspace.json',
            types: [{ description: 'PaperDesk Workspace JSON', accept: { 'application/json': ['.json'] } }]
          });
        }
        const writable = await fileHandle.createWritable();
        await writable.write(json);
        await writable.close();
        toast(`Saved to ${fileHandle.name}`);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'paperdesk-workspace.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Workspace downloaded as paperdesk-workspace.json');
  }

  async function openWorkspaceFromFile() {
    if (window.showOpenFilePicker) {
      try {
        const [handle] = await window.showOpenFilePicker({
          types: [{ description: 'PaperDesk Workspace JSON', accept: { 'application/json': ['.json'] } }]
        });
        fileHandle = handle;
        const file = await handle.getFile();
        const text = await file.text();
        restoreWorkspaceJson(text, file.name);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const text = await f.text();
      restoreWorkspaceJson(text, f.name);
    };
    inp.click();
  }

  /** Replaces the desks with a workspace file's, after asking. Returns true when they were replaced. */
  async function restoreWorkspaceJson(rawText, label = 'backup', title = 'Replace your desks with this file?') {
    let data;
    try {
      data = JSON.parse(rawText);
      if (!Array.isArray(data.boards) || !data.boards.length || !data.boards.every((b) => b && typeof b === 'object')) throw new Error('Invalid');
    } catch { toast('Could not read that PaperDesk workspace file'); return false; }
    const notes = data.boards.reduce((n, b) => n + (Array.isArray(b.notes) ? b.notes.length : 0), 0);
    if (!(await App.confirmDialog(title, `“${label}” has ${data.boards.length} desk${data.boards.length === 1 ? '' : 's'} and ${notes} note${notes === 1 ? '' : 's'}. Everything on this device is replaced. You can undo until the app is reloaded.`, 'Replace', true))) return false;
    pushUndo();
    S.sel = null; S.multi.clear();
    App.replaceBoards(data.boards, { activeId: data.activeId, keepViews: false });
    renderAll();
    toast(`Loaded workspace from ${label}`, true);
    return true;
  }

  function exportDeskMarkdown() {
    const b = activeBoard();
    if (!window.PDSendFormats) { toast('Markdown export is still loading. Try again in a moment.'); return; }
    download(window.PDSendFormats.notesToMarkdown(b.notes, { ...sendCtx(), heading: b.title }), `${App.fileSlug(b.title, 'desk')}.md`, 'text/markdown;charset=utf-8');
    toast('Desk saved as Markdown (.md)');
  }

  function enhancedSyncDialog() {
    const d = openDialog(`
      <h2>Files & backup</h2>
      <p>Save or open a workspace file, export Markdown, or copy a JSON backup.</p>
      <div class="chips-row">
        <button type="button" class="btn" data-bind-file>${icon('file', 's16')}${fileHandle ? `Save again to ${esc(fileHandle.name)}` : 'Save to a file…'}</button>
        <button type="button" class="btn" data-open-file>${icon('file', 's16')}Open File from Disk…</button>
        <button type="button" class="btn" data-export-md>${icon('file', 's16')}Export Markdown</button>
        ${window.PaperDeskIzzy ? `<button type="button" class="btn" data-import-izzy>${icon('kanban', 's16')}Import IzzyTasks board…</button>` : ''}
        <button type="button" class="btn" data-send-to>${icon('send', 's16')}Send to another app…</button>
        <button type="button" class="btn" data-install-pwa>${icon('download', 's16')}Install as App (Desktop / Mobile)…</button>
      </div>
      <p class="muted" id="store-use" style="font-size:12.5px;margin:0">Every change is saved on this device as you go.</p>
      <details data-json-box>
        <summary style="cursor:pointer;font-weight:600;padding:4px 0">Workspace JSON Backup & Restore</summary>
        <textarea class="field mono" name="json" rows="5" style="margin-top:6px"></textarea>
        <div class="chips-row" style="margin-top:6px">
          <button type="button" class="btn ghost" data-copy>${icon('copy', 's16')}Copy JSON</button>
          <button type="button" class="btn ghost" data-dl>${icon('download', 's16')}Download .json</button>
          <button type="button" class="btn ghost" data-restore>Restore from JSON above</button>
        </div>
      </details>
      <div class="actions">
        <button class="btn" value="cancel">Close</button>
      </div>
    `, (dl) => {
      // The JSON copy of everything (files included) is only built when this section is opened.
      dl.querySelector('[data-json-box]').addEventListener('toggle', (e) => { const ta = dl.querySelector('[name=json]'); if (e.target.open && !ta.value) workspacePayload().then((t) => { ta.value = t; }); });
      window.PDStore?.estimate?.().then((u) => { const el = dl.querySelector('#store-use'); if (u?.usage && el) el.textContent = `Every change is saved on this device as you go. This browser is using ${(u.usage / 1048576).toFixed(1)} MB${u.quota ? ' of about ' + Math.round(u.quota / 1048576) + ' MB' : ''}.`; });
      dl.querySelector('[data-bind-file]').addEventListener('click', async () => {
        fileHandle = null;
        await saveWorkspaceToFile();
        dl.close();
      });
      dl.querySelector('[data-import-izzy]')?.addEventListener('click', () => { dl.close(); window.PaperDeskIzzy.pick(); });
      dl.querySelector('[data-open-file]').addEventListener('click', async () => {
        dl.close();
        await openWorkspaceFromFile();
      });
      dl.querySelector('[data-send-to]')?.addEventListener('click', () => { dl.close(); window.PaperDeskSend?.open('desk'); });
      dl.querySelector('[data-export-md]').addEventListener('click', () => {
        exportDeskMarkdown();
      });
      dl.querySelector('[data-install-pwa]').addEventListener('click', () => {
        dl.close();
        window.PaperDeskParts.pwa.install();
      });
      const jsonVal = () => dl.querySelector('[name=json]').value;
      dl.querySelector('[data-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(jsonVal()); toast('Workspace JSON copied'); }
        catch { dl.querySelector('[name=json]').select(); toast('Press Ctrl+C to copy selected JSON'); }
      });
      dl.querySelector('[data-dl]').addEventListener('click', () => saveWorkspaceToFile());
      dl.querySelector('[data-restore]').addEventListener('click', () => {
        restoreWorkspaceJson(jsonVal(), 'JSON editor', 'Replace your desks with this JSON?');
      });
    });
    return d;
  }

  // Ctrl+S shortcut to save workspace file directly
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (App.keyOf ? App.keyOf(e) : e.key.toLowerCase()) === 's') {
      e.preventDefault();
      saveWorkspaceToFile();
    }
  });

  // Intercept #sync-btn click in capture phase to open enhancedSyncDialog
  $('#sync-btn')?.addEventListener('click', (e) => {
    e.stopImmediatePropagation();
    (window.PaperDeskSync?.openDialog || enhancedSyncDialog)();
  }, true);

  (window.PaperDeskParts = window.PaperDeskParts || {}).workspaceFile = { workspacePayload, saveWorkspaceToFile, openWorkspaceFromFile, restoreWorkspaceJson, exportDeskMarkdown, backupDialog: enhancedSyncDialog, download, sendCtx };
})();
