/* PaperDesk Freeboard: the screen clip snipper.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, icon, MOD, clamp, pushUndo, findNote, addNote, viewCenter, renderAll, toast
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    startScreenSnipper: { get: () => startScreenSnipper },
  });

  /* ------------------------------------------------------------------
     4. Interactive Screen Clip Snipper Tool
     ------------------------------------------------------------------ */
  let snipperEl = null;

  /** Takes one frame of a screen, window or tab the person picks. Returns a canvas, or null when they cancel. */
  async function grabScreenFrame() {
    if (!navigator.mediaDevices?.getDisplayMedia) { toast(`This browser cannot capture the screen. Take a screenshot and paste it (${MOD}V).`); return null; }
    let stream;
    try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); }
    catch { return null; }   // the picker was cancelled or capture was refused: nothing to add
    try {
      const vid = document.createElement('video');
      vid.muted = true; vid.playsInline = true; vid.srcObject = stream;
      await vid.play();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // let a real frame arrive
      const cv = document.createElement('canvas');
      cv.width = vid.videoWidth; cv.height = vid.videoHeight;
      if (!cv.width || !cv.height) return null;
      cv.getContext('2d').drawImage(vid, 0, 0);
      return cv;
    } catch { return null; }
    finally { stream.getTracks().forEach((t) => t.stop()); }
  }

  /** Shows the frame full screen; drag to choose the part to keep. Enter keeps the selection (or everything), Esc cancels. */
  function cropFrame(frame) {
    return new Promise((resolve) => {
      snipperEl?.remove();
      snipperEl = document.createElement('div');
      snipperEl.id = 'pd-snipper-overlay';
      snipperEl.className = 'show';
      snipperEl.setAttribute('role', 'dialog');
      snipperEl.setAttribute('aria-modal', 'true');
      snipperEl.setAttribute('aria-label', 'Choose the part of the screen to keep');
      snipperEl.innerHTML = `
        <div class="pd-snip-bar">
          ${icon('scissors', 's16')}
          <span>Drag to choose the part to keep</span>
          <button type="button" class="btn primary" data-snip="keep">Keep selection</button>
          <button type="button" class="btn" data-snip="all">Keep whole screen</button>
          <button type="button" class="btn" data-snip="cancel">Cancel (Esc)</button>
        </div>
        <div id="pd-snip-rect"></div>`;
      const img = document.createElement('canvas');
      img.width = frame.width; img.height = frame.height;
      img.getContext('2d').drawImage(frame, 0, 0);
      Object.assign(img.style, { position: 'absolute', inset: '0', margin: 'auto', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', cursor: 'crosshair' });
      snipperEl.prepend(img);
      document.body.appendChild(snipperEl);
      const rectEl = $('#pd-snip-rect', snipperEl);
      const keepBtn = snipperEl.querySelector('[data-snip="keep"]');
      let drag = null, sel = null;
      keepBtn.disabled = true;

      const done = (rect) => {
        document.removeEventListener('keydown', onKey, true);
        snipperEl.remove(); snipperEl = null;
        resolve(rect);
      };
      // screen pixels on the shown picture -> pixels of the captured frame
      const toFrame = (x, y) => {
        const r = img.getBoundingClientRect();
        return { x: clamp((x - r.left) / r.width, 0, 1) * frame.width, y: clamp((y - r.top) / r.height, 0, 1) * frame.height };
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(sel || { x: 0, y: 0, w: frame.width, h: frame.height }); }
      };
      document.addEventListener('keydown', onKey, true);

      img.addEventListener('pointerdown', (e) => {
        drag = { sx: e.clientX, sy: e.clientY };
        try { img.setPointerCapture(e.pointerId); } catch {}
        Object.assign(rectEl.style, { display: 'block', left: e.clientX + 'px', top: e.clientY + 'px', width: '0px', height: '0px' });
      });
      img.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const x = Math.min(drag.sx, e.clientX), y = Math.min(drag.sy, e.clientY);
        Object.assign(rectEl.style, { left: x + 'px', top: y + 'px', width: Math.abs(e.clientX - drag.sx) + 'px', height: Math.abs(e.clientY - drag.sy) + 'px' });
        const a = toFrame(drag.sx, drag.sy), b = toFrame(e.clientX, e.clientY);
        sel = { x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), w: Math.round(Math.abs(b.x - a.x)), h: Math.round(Math.abs(b.y - a.y)) };
      });
      const endDrag = () => {
        drag = null;
        if (sel && (sel.w < 8 || sel.h < 8)) { sel = null; rectEl.style.display = 'none'; }
        keepBtn.disabled = !sel;
      };
      img.addEventListener('pointerup', endDrag);
      img.addEventListener('pointercancel', () => { sel = null; rectEl.style.display = 'none'; endDrag(); });
      snipperEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-snip]'); if (!b) return;
        if (b.dataset.snip === 'cancel') done(null);
        else if (b.dataset.snip === 'all') done({ x: 0, y: 0, w: frame.width, h: frame.height });
        else if (sel) done(sel);
      });
      snipperEl.querySelector('[data-snip="all"]').focus();
    });
  }

  /** Snip: the browser asks which screen, window or tab; you then crop the picture. Cancelling at any step adds nothing. */
  async function startScreenSnipper(at = null, replaceId = null) {
    const pos = at || viewCenter();
    const frame = await grabScreenFrame();
    if (!frame) return null;
    const rect = await cropFrame(frame);
    if (!rect) return null;
    const out = document.createElement('canvas');
    // Keep pictures a sensible size: at most 2400 px on the long side.
    const scale = Math.min(1, 2400 / Math.max(rect.w, rect.h));
    out.width = Math.max(1, Math.round(rect.w * scale)); out.height = Math.max(1, Math.round(rect.h * scale));
    out.getContext('2d').drawImage(frame, rect.x, rect.y, rect.w, rect.h, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL('image/png');
    const dims = `${out.width} × ${out.height} px`;
    const existing = replaceId ? findNote(replaceId) : null;
    if (existing) {
      pushUndo();
      existing.meta = existing.meta || {};
      existing.meta.dataUrl = dataUrl; existing.meta.dimensions = dims;
      renderAll(); toast('Picture replaced', true);
      return existing;
    }
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const n = addNote({ type: 'screenClip', title: `Screen clip ${time}`, body: '', url: '', w: 290, h: 225, x: pos.x - 145, y: pos.y - 112, meta: { dimensions: dims, dataUrl } });
    toast('Screen clip added', true);
    return n;
  }
})();
