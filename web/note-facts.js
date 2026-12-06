/* What each note type shows, worked out in one place.
 *
 * A note is drawn in three layouts: on the canvas (freeboard-render.js), in Quick Look and the expanded view
 * (app.js viewerStage, freeboard-render.js for files) and as a Kanban card (kanban.js). The layouts differ on
 * purpose; the facts they show (which picture or recording to play, the file's name and size, the reminder time,
 * the date of an event, how many tasks are done...) come from here, so the three cannot drift apart.
 * No DOM: this file is also run by the tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./reminder-core.js'));
  else root.PDNoteFacts = factory(root.PDReminderCore);
})(typeof self !== 'undefined' ? self : this, function (RC) {
  'use strict';

  const MEDIA_EXT = {
    image: /\.(png|jpe?g|gif|webp|svg|bmp|avif)(\?|#|$)/i,
    video: /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i,
    audio: /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)(\?|#|$)/i,
    pdf: /\.pdf(\?|#|$)/i,
  };
  const DATA_KIND = { image: /^data:image\//i, video: /^data:video\//i, audio: /^data:audio\//i, pdf: /^data:application\/pdf[;,]/i };

  /** The file name at the end of a path or address. */
  const fileName = (u) => String(u || '').split(/[\\/]/).pop().split(/[?#]/)[0];
  /** host + path of an address, or the text itself when it is not one. */
  const host = (u) => { try { const x = new URL(u); return x.host + (x.pathname.length > 1 ? x.pathname : ''); } catch { return String(u || ''); } };

  /**
   * The picture, video, recording or PDF a note holds, for src (kind: image | video | audio | pdf): the stored file,
   * else this session's blob: copy, else its address when that looks like a file of that kind. '' when there is none.
   * Callers still pass it through App.safeUrl where the address could be a web page.
   */
  function mediaSrc(n, kind) {
    const m = (n && n.meta) || {};
    const stored = (kind === 'audio' ? m.audioDataUrl : '') || m.dataUrl || m.blobUrl || '';
    if (stored) return stored;
    const u = String((n && n.url) || '');
    if (/^blob:/i.test(u) || (DATA_KIND[kind] && DATA_KIND[kind].test(u))) return u;
    if (/^https?:\/\//i.test(u) && MEDIA_EXT[kind] && MEDIA_EXT[kind].test(u)) return u;
    return '';
  }

  /** What kind of document a file name or type is: pdf, excel, word, ppt, image, video, audio, text or file. */
  function docKind(nameOrUrl = '', mime = '') {
    const ext = (String(nameOrUrl).split('?')[0].split('.').pop() || '').toLowerCase();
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

  /** A file note: { name, ext, kind, pages, size, stored, line } (line: "name · pages · size"). */
  function fileFacts(n) {
    const m = (n && n.meta) || {};
    const name = fileName(n.url) || m.fileName || n.title || 'Document';
    const kind = n.type === 'pdf' ? 'pdf' : (m.docKind || docKind(n.url || n.title || name, m.mimeType));
    const ext = (name.includes('.') ? name.split('.').pop() : '').toUpperCase().slice(0, 5);
    const pages = m.pages ? String(m.pages) : '';
    const size = String(m.fileSize || m.size || '');
    return { name, ext, kind, pages, size, stored: !!(m.dataUrl || m.blobUrl), line: [name, pages, size].filter(Boolean).join(' · ') };
  }

  /** A calendar date ("2026-12-06"): { iso, mon: "DEC", day: 6, long: "Sunday, December 6, 2026" }, or null. */
  function dateFacts(iso, locale) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return null;
    const d = new Date(iso + 'T12:00:00');
    if (isNaN(d)) return null;
    return {
      iso,
      mon: d.toLocaleString(locale, { month: 'short' }).toUpperCase(),
      day: d.getDate(),
      long: d.toLocaleDateString(locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }),
    };
  }

  /** The time a reminder rings ("HH:MM"), as the reminder engine reads it; '' when it has none. */
  const alarmTime = (n) => (RC ? RC.timeOf((n && n.meta) || {}, (n && n.title) || '') : '') || '';

  /** "3 / 8" in an invitation's RSVP: { going: 3, total: 8 }, or null. */
  function rsvpCount(n) {
    const r = String((n && n.meta && n.meta.rsvp) || '').match(/(\d+)\s*\/\s*(\d+)/);
    return r ? { going: +r[1], total: +r[2] } : null;
  }

  /** Checklist progress: { done, total, pct }. */
  function taskProgress(n) {
    const tasks = (n && n.tasks) || [];
    const done = tasks.filter((t) => t.done).length;
    return { done, total: tasks.length, pct: tasks.length ? Math.round((done / tasks.length) * 100) : 0 };
  }

  /** A recording's transcript as plain text. */
  function transcriptOf(n) {
    const t = n && n.meta && n.meta.transcript;
    if (!t) return '';
    return String(t.text || (t.segments || []).map((s) => s.text).join(' ')).trim();
  }

  /** The domain of a link note ("example.com"), '' when it has no address. */
  const linkDomain = (n) => host((n && (n.url || n.body)) || '').split('/')[0];

  return { fileName, host, mediaSrc, docKind, fileFacts, dateFacts, alarmTime, rsvpCount, taskProgress, transcriptOf, linkDomain };
});
