/* ====================================================================
   PaperDesk Freeboard: joins the parts and hands them to the app.
   The note features live in freeboard-*.js (loaded before this file, in order); they share their functions through
   window.PaperDeskParts.fb. This file hands them to the app (setHooks) and to other modules (PaperDeskFeatures).
   ==================================================================== */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    renderAll
  } = App;
  const { workspaceFile: WF, pwa: PWA } = window.PaperDeskParts;
  const { workspacePayload, saveWorkspaceToFile, openWorkspaceFromFile, restoreWorkspaceJson, backupDialog: enhancedSyncDialog } = WF;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  /* ------------------------------------------------------------------
     15. Register Hooks into PaperDesk Core & Re-render
     ------------------------------------------------------------------ */
  window.PaperDeskFeatures = {
    backupDialog: enhancedSyncDialog, toggleVoiceRecording: FB.toggleVoiceRecording, togglePlayMedia: FB.togglePlayMedia, createNoteOnCanvas: FB.createNoteOnCanvas,
    workspacePayload, restoreWorkspaceJson, saveWorkspaceToFile, openWorkspaceFromFile,   // the whole workspace as JSON (move.js)
    // Other modules render their own note types: fn(n) / fn(n, lg, base) returns HTML, or null to pass.
    extendTypeBody(fn) { const prev = FB.typeBodyExt; FB.typeBodyExt = prev ? (n) => fn(n) ?? prev(n) : fn; },
    extendViewerStage(fn) { const prev = FB.viewerExt; FB.viewerExt = prev ? (n, lg, base) => fn(n, lg, base) ?? prev(n, lg, base) : fn; },
  };

  App.setHooks({
    typeBody: FB.enhancedTypeBody,
    noteHtml: FB.enhancedNoteHtml,
    viewerStage: FB.enhancedViewerStage,
    openNative: FB.enhancedOpenNative,
    openPalette: FB.enhancedOpenPalette,
    syncDialog: enhancedSyncDialog,
    addFiles: FB.handleEnhancedFiles,
    pickFiles: FB.pickEnhancedFiles,
  });

  renderAll();
})();
