/* PaperDesk Freeboard: stamp catalog and office document helpers.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    localIso: { get: () => localIso },
    STAMPS: { get: () => STAMPS },
    detectDocKind: { get: () => detectDocKind },
    formatBytes: { get: () => formatBytes },
    parseCsvPreview: { get: () => parseCsvPreview },
  });

  /* ------------------------------------------------------------------
     1. Stamp Catalog & Office Document Helpers
     ------------------------------------------------------------------ */
  /** Today's date on this device's calendar (toISOString would give the UTC date). */
  const localIso = (d = new Date()) => window.PDPlanCore.iso(d);
  const STAMPS = [
    { id: 'bulb', emoji: '💡', label: 'Breakthrough', color: '#C88A00' },
    { id: 'check', emoji: '✅', label: 'Approved', color: '#0B7342' },
    { id: 'fire', emoji: '🔥', label: 'Hot / Urgent', color: '#B42318' },
    { id: 'star', emoji: '⭐', label: 'Featured', color: '#D97706' },
    { id: 'rocket', emoji: '🚀', label: 'Launch Ready', color: '#2D55D9' },
    { id: 'trophy', emoji: '🏆', label: 'Milestone', color: '#7C3AED' },
    { id: 'warn', emoji: '⚠️', label: 'Attention', color: '#C2410C' },
    { id: 'heart', emoji: '❤️', label: 'Loved', color: '#E11D48' },
    { id: 'pin', emoji: '📌', label: 'Key Point', color: '#0F766E' },
    { id: 'target', emoji: '🎯', label: 'Goal', color: '#0369A1' },
  ];

  function detectDocKind(nameOrUrl = '', mime = '') {
    const ext = (nameOrUrl.split('?')[0].split('.').pop() || '').toLowerCase();
    if (ext === 'pdf' || /pdf/i.test(mime)) return 'pdf';
    if (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext) || /spreadsheet|excel|csv/i.test(mime)) return 'excel';
    if (['docx', 'doc', 'rtf', 'odt'].includes(ext) || /word/i.test(mime)) return 'word';
    if (['pptx', 'ppt', 'odp', 'key'].includes(ext) || /presentation|powerpoint/i.test(mime)) return 'ppt';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext) || /^image\//i.test(mime)) return 'image';
    if (['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext) || /^video\//i.test(mime)) return 'video';
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext) || /^audio\//i.test(mime)) return 'audio';
    if (['txt', 'md', 'json', 'js', 'ts', 'py', 'html', 'css', 'xml', 'yaml', 'yml'].includes(ext) || /^text\//i.test(mime)) return 'text';
    return 'file';
  }

  function formatBytes(bytes) {
    if (!bytes || isNaN(bytes)) return '';
    return bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function parseCsvPreview(text, maxRows = 4, maxCols = 4) {
    const lines = String(text || '').trim().split(/\r?\n/).slice(0, maxRows);
    return lines.map((l) => l.split(/[,\t;]/).slice(0, maxCols).map((c) => c.replace(/^["']|["']$/g, '').trim()));
  }
})();
