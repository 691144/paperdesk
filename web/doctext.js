/* PaperDesk document text — makes PDFs and pictures searchable.
 *
 * - PDFs: the text inside is read automatically (a moment after you add one) and kept on the note as meta.text.
 *   Search, "Ask my notes" and the AI note actions then see it. A scanned PDF has no text inside; use
 *   "Read text (OCR)" on it.
 * - Pictures (and scanned PDFs): "Read text (OCR)" in the note's AI menu reads the words with Tesseract.
 *   Nothing leaves the device: the reader code and language data are part of the app (vendor/).
 * Files kept only for this session (bigger than 4.5 MB) are read while they are still open; reopen the app and
 * they are gone, as before.
 */
(function () {
  const A = window.PaperDeskApp, AI = window.PaperDeskAI;
  if (!A) return;
  const { S, esc, toast, openDialog, save, renderAll } = A;

  // Libraries in vendor/ (tools/vendor.mjs). Absolute URLs: Tesseract's worker resolves them from its own address.
  const V = (p) => new URL('vendor/' + p, location.href).href;
  const PDF_DIR = V('pdfjs-dist@6.5.438/');
  const PDFJS = PDF_DIR + 'pdf.min.mjs', PDFJS_WORKER = PDF_DIR + 'pdf.worker.min.mjs';
  // fonts, character maps and image decoders pdf.js would otherwise leave out (for some PDFs)
  const PDF_OPTS = { wasmUrl: PDF_DIR + 'wasm/', cMapUrl: PDF_DIR + 'cmaps/', cMapPacked: true, standardFontDataUrl: PDF_DIR + 'standard_fonts/' };
  const TESS = V('tesseract.js@7.0.0/tesseract.min.js');
  const TESS_OPTS = { workerPath: V('tesseract.js@7.0.0/worker.min.js'), corePath: V('tesseract.js-core@7.0.0/'), langPath: V('tessdata/4.0.0_best_int') };
  // 30,000 characters (about 15 pages) is plenty for search and the AI actions, and keeps each
  // saved desk (and every sync of it) small; the file itself is still there to read in full.
  const MAX_CHARS = 30000, OCR_PAGES = 10, MAX_TRIES = 3;

  let pdfP = null, tessP = null;
  const pdfjs = () => pdfP || (pdfP = import(PDFJS).then((m) => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; }).catch((e) => { pdfP = null; throw e; }));
  const tesseract = () => tessP || (tessP = new Promise((res, rej) => {
    if (window.Tesseract) return res(window.Tesseract);
    const s = document.createElement('script'); s.src = TESS; s.onload = () => res(window.Tesseract); s.onerror = () => { tessP = null; rej(new Error('Could not load the text reader. Check your connection.')); };
    document.head.appendChild(s);
  }));

  const ocrLangs = () => { const m = { en: 'eng', el: 'ell', de: 'deu', fr: 'fra', es: 'spa', it: 'ita' }; const l = (AI?.cfg?.langs || ['en']).map((x) => m[x]).filter(Boolean); return (l.length ? l : ['eng']).join('+'); };
  const kindOf = (n) => (n.type === 'pdf' || n.meta?.docKind === 'pdf' ? 'pdf' : n.type === 'screenClip' || n.meta?.docKind === 'image' || /^image/i.test(n.meta?.mimeType || '') ? 'image' : '');
  const source = (n) => window.PDNoteFacts.mediaSrc(n, kindOf(n) || 'pdf');
  const bytes = async (n) => (await fetch(source(n))).arrayBuffer();
  const clean = (t) => String(t || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_CHARS);

  /** The text layer of a PDF, page by page. */
  async function pdfText(n) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: new Uint8Array(await bytes(n)), ...PDF_OPTS }).promise;
    let out = '';
    for (let p = 1; p <= doc.numPages && out.length < MAX_CHARS; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      out += tc.items.map((i) => i.str + (i.hasEOL ? '\n' : '')).join(' ') + '\n\n';
    }
    const pages = doc.numPages; doc.destroy?.();
    return { text: clean(out), pages };
  }

  /** OCR a picture, or the first pages of a PDF drawn onto a canvas. */
  async function ocr(n, onProgress) {
    const T = await tesseract();
    const worker = await T.createWorker(ocrLangs(), 1, { ...TESS_OPTS, logger: (m) => { if (m.status && onProgress) onProgress(m.status, m.progress); } });
    try {
      let out = '';
      if (kindOf(n) === 'pdf') {
        const lib = await pdfjs();
        const doc = await lib.getDocument({ data: new Uint8Array(await bytes(n)), ...PDF_OPTS }).promise;
        for (let p = 1; p <= Math.min(doc.numPages, OCR_PAGES); p++) {
          const page = await doc.getPage(p); const vp = page.getViewport({ scale: 2 });
          const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
          await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
          out += (await worker.recognize(cv)).data.text + '\n\n';
        }
        doc.destroy?.();
      } else {
        out = (await worker.recognize(await (await fetch(source(n))).blob())).data.text;
      }
      return clean(out);
    } finally { await worker.terminate(); }
  }

  const setText = (n, text, how) => {
    const { textForgot, textTried, ...meta } = n.meta || {};   // read on request: no longer "forgotten"
    n.meta = { ...meta, text, textHow: how, textAt: Date.now() };
    renderAll({ preview: false });   // renderAll saves too
  };

  /* ---------- automatic: PDF text layers ---------- */
  // A failed read (offline the first time, the reader code not loaded yet) is tried again, up to
  // MAX_TRIES times in a session and again when the connection comes back. Only a definite answer
  // is saved on the note: the text, "scanned" (no text layer), or "forgotten" by the user.
  let busy = false;
  const tries = new Map();
  async function sweep() {
    if (busy) return; busy = true;
    try {
      for (const b of S.boards) for (const n of b.notes || []) {
        if (kindOf(n) !== 'pdf' || n.meta?.text != null || n.meta?.textScanned || n.meta?.textForgot || !source(n)) continue;
        if ((tries.get(n.id) || 0) >= MAX_TRIES) continue;
        tries.set(n.id, (tries.get(n.id) || 0) + 1);
        try {
          const r = await pdfText(n);
          if (r.text.length >= 20) setText(n, r.text, 'pdf');
          else { n.meta = { ...(n.meta || {}), textScanned: true }; save(); }
        } catch { /* not readable now: tried again later (see above) */ }
      }
    } finally { busy = false; }
  }
  document.addEventListener('pd:saved', () => setTimeout(sweep, 1500));
  // Back online: what failed for lack of a connection gets a fresh set of tries.
  addEventListener('online', () => { tries.clear(); setTimeout(sweep, 1000); });
  setTimeout(sweep, 4000);

  /* ---------- manual: OCR and showing the text ---------- */
  async function readText(n) {
    if (!source(n)) { toast('This file is not stored on this device any more'); return; }
    const d = openDialog(`<h2>Reading text</h2><p class="muted" id="dt-st">Loading the text reader. The first time this downloads about 10 MB of language data.</p><div class="actions"><button class="btn" value="cancel">Hide</button></div>`);
    try {
      const t = await ocr(n, (s, p) => { const el = d.querySelector('#dt-st'); if (el) el.textContent = `${s}${p != null ? ' ' + Math.round(p * 100) + '%' : ''}`; });
      if (!t) { if (d.open) d.querySelector('#dt-st').textContent = 'No text was found in this file.'; return; }
      setText(n, t, 'ocr'); if (d.open) d.close('cancel'); toast('Text read. Search now finds this file.');
    } catch (e) { if (d.open) d.querySelector('#dt-st').textContent = e.message || 'Could not read the text.'; }
  }
  function showText(n) {
    const d = openDialog(`<h2>Text in ${esc(n.title || 'this file')}</h2>
      <textarea class="field" rows="12" readonly style="min-height:200px">${esc(n.meta.text)}</textarea>
      <div class="actions"><button type="button" class="btn ghost left" data-clear>Forget this text</button><button class="btn" value="cancel">Close</button></div>`, (dl) => {
      dl.querySelector('[data-clear]').addEventListener('click', () => { const m = { ...n.meta }; delete m.text; delete m.textHow; delete m.textAt; delete m.textTried; m.textForgot = true; n.meta = m; renderAll({ preview: false }); dl.close('cancel'); });
    });
    return d;
  }

  AI?.addNoteItems((n) => {
    const k = kindOf(n); if (!k) return [];
    const items = [];
    if (n.meta?.text) items.push({ label: 'Show extracted text…', icon: 'file', action: () => showText(n) });
    items.push({ label: n.meta?.text ? 'Read text again (OCR)…' : n.meta?.textScanned ? 'Read scanned text (OCR)…' : 'Read text (OCR)…', icon: 'scissors', action: () => readText(n) });
    return items;
  });

  // What this adds to search: the document's own text.
  A.ext.searchText.push((n) => n.meta?.text || '');

  window.PaperDeskDocText = { pdfText, ocr, readText, showText, sweep, kindOf };
})();
