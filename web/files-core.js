/* Stored files (pictures, PDFs, voice memos) as Blobs.
 *
 * Files used to be kept as base64 text (data URLs): 33% bigger than the file, in the database and again in memory.
 * They are now Blobs: the database keeps the bytes, and notes show them through short blob: addresses. The few
 * places that need the text form (a sync upload, a backup file, an e-mail attachment) turn a file back into a data
 * URL when they need it. No DOM, no app: this file is also run by the tests.
 */
(function (root) {
  'use strict';

  /** { mime, base64, head, body } of a data URL, or null when it is not one. */
  function parseDataUrl(str) {
    const m = /^data:([^;,]*)((?:;[^;,]*)*),/i.exec(String(str || ''));
    if (!m) return null;
    return { mime: m[1] || 'text/plain', base64: /;base64$/i.test(m[2]), head: m[0], body: String(str).slice(m[0].length) };
  }

  /** The bytes of a data URL (base64 or percent-encoded text). */
  function dataUrlToBytes(str) {
    const p = parseDataUrl(str);
    if (!p) return new Uint8Array(0);
    if (!p.base64) {
      let text; try { text = decodeURIComponent(p.body); } catch { text = p.body; }
      return new TextEncoder().encode(text);
    }
    const bin = atob(p.body.replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /** A Blob with the bytes and type of a data URL. */
  function dataUrlToBlob(str) {
    const p = parseDataUrl(str);
    return new Blob([dataUrlToBytes(str)], { type: p ? p.mime : '' });
  }

  /** The data URL (base64) of a Blob. `head` keeps the exact start of the original text, when it is known. */
  async function blobToDataUrl(blob, head) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return (head && /;base64,$/i.test(head) ? head : `data:${blob.type || 'application/octet-stream'};base64,`) + btoa(bin);
  }

  const core = { parseDataUrl, dataUrlToBytes, dataUrlToBlob, blobToDataUrl };
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.PDFiles = core;
})(typeof window !== 'undefined' ? window : globalThis);
