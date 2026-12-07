/* PaperDesk frames: on the canvas, columns can be shown as frames, a sizeable
   frame behind the notes of each column (the same columns as on the Board).

   - View > Show columns as frames (or G): show or hide them.
   - Drag a note into a frame to put it in that column (where you drop it
     sets its place in the column, the same order as on the Board);
     drag it out onto the paper to take it out (back to the Inbox). A note
     created by double-clicking inside a frame starts in that column.
   - Layout (View > Frames):
       All the same size   one size, in rows, kept arranged ("even")
       Fit to their notes  one width, heights follow the notes, packed in
                           columns, kept arranged ("mosaic")
       Free                move and resize frames yourself; they can fit their notes
     In the two arranged layouts, notes inside each frame are laid out automatically,
     and dragging a frame by its title onto another frame moves it to that
     frame's place (and the Board's columns follow). Dropping it on empty paper,
     or dragging a corner to resize, switches the desk to Free. In Free,
     dragging the title moves the frame with its notes.
   - Double-click a title to rename; the chevron collapses a frame to its
     title bar (its notes hide) and expands it again. Right-click the title
     (or its … button) for the column menu, the same as on the Board.

   Frames are stored on the column (board.columns[id].frame), the layout on
   the desk (board.fenceLayout, board.fencePerRow, board.fenceFit): all synced. */
(function () {
  'use strict';
  const A = window.PaperDeskApp, K = window.PDColumns, KB = window.PaperDeskColumns;
  if (!A || !K || !KB) return;
  const { $, $$, esc, icon, S, pushUndo, activeBoard, renderAll, toast, showMenu, promptText, ext, viewOf, fitTo, freeSpot, toWorld } = A;
  const { PAD, HEAD, GAP, FGAP } = K.FENCE;
  const snap = (v) => Math.round(v / 8) * 8;
  const on = (b) => !!b && !b.isGroup && !!b.fences && K.hasColumns(b);
  const layoutOf = (b) => (b.fenceLayout === 'free' ? 'free' : b.fenceLayout === 'mosaic' ? 'mosaic' : 'even');
  const auto = (b) => layoutOf(b) !== 'free';
  const members = (b, colId) => b.notes.filter((n) => n.col === colId);
  const pinned = (n) => n.badges?.includes('pin');
  /** Puts a note in a column through Kanban's setColumn (so the Done column ticks it), without the
      "column changed" echo: these callers have already placed the note where it should be. */
  const putIn = (b, n, colId, beforeId = null) => KB.setColumn(n, colId, beforeId, { board: b, quiet: true });

  /* ------------------------------------------------------------ geometry helpers */
  function contentBox(notes) {
    if (!notes.length) { const v = viewOf(activeBoard()); return { x: Math.round(-v.panX / v.zoom) + 56, y: Math.round(-v.panY / v.zoom) + 48, w: 0, h: 0 }; }
    const x = Math.min(...notes.map((n) => n.x)), y = Math.min(...notes.map((n) => n.y));
    return { x, y, w: Math.max(...notes.map((n) => n.x + n.w)) - x, h: Math.max(...notes.map((n) => n.y + n.h)) - y };
  }
  function framesBox(b) {
    const fs = K.columnsOf(b).map((c) => c.frame && { ...c.frame, h: c.rolled ? HEAD : c.frame.h }).filter(Boolean);
    if (!fs.length) return null;
    const x = Math.min(...fs.map((f) => f.x)), y = Math.min(...fs.map((f) => f.y));
    return { x, y, w: Math.max(...fs.map((f) => f.x + f.w)) - x, h: Math.max(...fs.map((f) => f.y + f.h)) - y };
  }
  /** Frames for columns that have none yet: empty ones go in a row right of everything. */
  function ensureFrames(b) {
    let x = null, y = null;
    for (const c of K.columnsOf(b)) {
      if (b.columns[c.id].frame) continue;
      if (x == null) { const box = framesBox(b) || contentBox(b.notes); x = box.x + box.w + FGAP * 2; y = box.y; }
      b.columns[c.id].frame = { x: snap(x), y: snap(y), w: K.FENCE.MIN_W, h: 260 };
      x += K.FENCE.MIN_W + FGAP;
    }
  }
  /** Free layout: a note of a column that sits outside its frame (its column was set in another view, or by
      sync) goes inside, so the frame never stretches across the desk to reach it. Pinned notes stay put. */
  function gatherStrays(b, by) {
    let moved = false;
    for (const c of K.columnsOf(b)) {
      if (!c.frame || c.rolled) continue;
      for (const n of by.get(c.id)) if (!pinned(n) && !K.inside(n, b.columns[c.id].frame)) { bringInside(b, n); moved = true; }
    }
    return moved;
  }
  /** Free layout with auto-fit: each frame (not resized by hand) wraps its notes. Returns true if a frame changed. */
  function fitFrames(b, by = K.cardsByColumn(b)) {
    if (auto(b) || b.fenceFit === false) return false;
    let changed = false;
    for (const c of K.columnsOf(b)) {
      const col = b.columns[c.id]; const f = col.frame; if (!f || col.rolled) continue;
      const ms = by.get(c.id).filter((n) => !pinned(n) || K.inside(n, f)); if (!ms.length) continue;
      let nf = K.fitFrame(ms, f);
      // A frame resized by hand keeps its size, but still grows so no note of its own sticks out.
      if (f.fixed) {
        const x = Math.min(f.x, nf.x), y = Math.min(f.y, nf.y);
        nf = { x, y, w: Math.max(f.x + f.w, nf.x + nf.w) - x, h: Math.max(f.y + f.h, nf.y + nf.h) - y, fixed: true };
      }
      if (nf.x !== f.x || nf.y !== f.y || nf.w !== f.w || nf.h !== f.h) { col.frame = { ...nf }; changed = true; }
    }
    return changed;
  }

  /* ------------------------------------------------------------ automatic layout (Even / Mosaic) */
  const lastSig = new WeakMap();
  // What the automatic layout depends on, as one short string (runs on every draw, so no JSON and one pass over the cards).
  function signature(b, cols, by) {
    const box = framesBox(b);
    let s = layoutOf(b) + '|' + (b.fencePerRow || 0) + '|' + (box ? box.x + ',' + box.y : '');
    for (const c of cols) {
      s += '|' + c.id + (c.rolled ? '^' : '');
      for (const n of by.get(c.id)) if (!pinned(n)) s += ';' + n.id + ',' + n.x + ',' + n.y + ',' + n.w + ',' + n.h;
    }
    return s;
  }
  /** Lays every frame and the notes in it out again. Returns true if anything moved. */
  function relayout(b, { force = false } = {}) {
    if (!on(b) || !auto(b)) return false;
    const cols = K.columnsOf(b);
    const by = K.cardsByColumn(b);
    const sig = signature(b, cols, by);
    if (!force && lastSig.get(b) === sig) return false;
    // Rolled-up frames take part with no notes: they stay a title bar in the grid.
    const groups = cols.map((c) => ({ id: c.id, notes: c.rolled ? [] : by.get(c.id).filter((n) => !pinned(n)) }));
    const box = framesBox(b) || contentBox(b.notes);
    const origin = { x: snap(box.x), y: snap(box.y) };
    let res = K.arrange(groups, { mode: layoutOf(b), origin, perRow: b.fencePerRow || undefined });
    // Pinned loose notes are locked in place: the grid moves down below any it would cover.
    const stuck = b.notes.filter((n) => pinned(n) && !K.colOf(b, n));
    for (let i = 0; i < 6; i++) {
      const hit = stuck.filter((n) => Object.values(res.frames).some((f) => K.overlaps(n, f, GAP)));
      if (!hit.length) break;
      origin.y = snap(Math.max(...hit.map((n) => n.y + n.h)) + FGAP);
      res = K.arrange(groups, { mode: layoutOf(b), origin, perRow: b.fencePerRow || undefined });
    }
    let moved = false;
    for (const c of cols) {
      const nf = res.frames[c.id], col = b.columns[c.id], f = col.frame;
      if (!f || f.x !== nf.x || f.y !== nf.y || f.w !== nf.w || f.h !== nf.h || f.fixed) { col.frame = { ...nf }; moved = true; }
    }
    const byId = new Map(b.notes.map((n) => [n.id, n]));   // one lookup table, not a scan of every desk per note
    for (const id in res.notes) { const n = byId.get(id); const x = snap(res.notes[id].x), y = snap(res.notes[id].y); if (n && (n.x !== x || n.y !== y)) { n.x = x; n.y = y; moved = true; } }
    if (pushOutLoose(b)) moved = true;
    lastSig.set(b, signature(b, cols, by));
    return moved;
  }
  /** Inbox notes that a frame covers move out below the frames, so a frame only ever holds its own notes. */
  function pushOutLoose(b) {
    const frames = K.columnsOf(b).map((c) => c.frame).filter(Boolean);
    const loose = b.notes.filter((n) => !K.colOf(b, n) && !pinned(n) && frames.some((f) => K.overlaps(n, f)));
    if (!loose.length) return false;
    const box = framesBox(b);
    const out = new Set(loose);
    const taken = [...frames, ...b.notes.filter((n) => !out.has(n))];
    for (const n of loose) { const p = freeSpot(taken, { x: snap(n.x), y: snap(box.y + box.h + FGAP), w: n.w, h: n.h }); n.x = snap(p.x); n.y = snap(p.y); taken.push(n); }
    return true;
  }
  // Runs before every canvas draw, so notes are already in place when drawn.
  ext.beforeCanvas.push((b) => {
    if (!on(b)) return;
    ensureFrames(b);
    if (auto(b)) { if (relayout(b)) A.save(); return; }
    const by = K.cardsByColumn(b);
    const strays = gatherStrays(b, by);
    if (fitFrames(b, by) || strays) A.save();
  });

  /** Lays out the notes inside each frame (Free layout), keeping the frames where they are.
      A rolled-up frame is left alone (its notes are hidden); a frame sized by hand keeps its size, growing only to fit. */
  function tidyFrames(ids) {
    const b = activeBoard(); if (!on(b)) return;
    pushUndo();
    const by = K.cardsByColumn(b);
    for (const c of K.columnsOf(b)) {
      if (ids && !ids.includes(c.id)) continue;
      const col = b.columns[c.id]; const f = col.frame; if (!f || col.rolled) continue;
      const ms = by.get(c.id).filter((n) => !pinned(n));
      const p = K.packNotes(ms, Math.max(K.FENCE.MIN_W, f.w) - PAD * 2);
      const byId = new Map(ms.map((n) => [n.id, n]));
      for (const pl of p.places) { const n = byId.get(pl.id); n.x = snap(f.x + pl.x); n.y = snap(f.y + pl.y); }
      col.frame = f.fixed ? { ...f, w: Math.max(f.w, p.w), h: Math.max(f.h, p.h) } : { x: f.x, y: f.y, w: Math.max(f.w, p.w), h: p.h };
    }
    pushOutLoose(b);
    renderAll();
  }
  function setLayout(mode) {
    const b = activeBoard(); if (b.isGroup) return;
    pushUndo();
    K.ensureColumns(b);
    b.fences = true; b.fenceLayout = mode;
    if (mode === 'free') {
      if (b.fenceFit === undefined) b.fenceFit = true;
      // Notes of a column that sit elsewhere on the desk go into its frame first, so no frame stretches to reach them.
      ensureFrames(b); gatherStrays(b, K.cardsByColumn(b)); lastSig.delete(b);
      renderAll(); toast('Free layout: move and resize frames yourself', true); return;
    }
    ensureFrames(b);
    relayout(b, { force: true });
    renderAll();
    const box = framesBox(b);
    requestAnimationFrame(() => fitTo([...b.notes.filter((n) => n.col), box], 1));
    toast(mode === 'mosaic' ? 'Frames fit their notes: one width, heights follow the notes' : 'Frames all the same size', true);
  }

  /** Even/Mosaic → Free, keeping every frame where it is (a resize or a free move asks for it). */
  function goFree(b, why) {
    b.fenceLayout = 'free';
    if (b.fenceFit === undefined) b.fenceFit = true;
    lastSig.delete(b);
    toast(why === 'resize' ? 'Free frames: they keep the size you give them (View menu to line them up again)' : 'Free frames: they stay where you put them (View menu to line them up again)', true);
  }

  /* ------------------------------------------------------------ show / hide */
  function setOn(v) {
    const b = activeBoard(); if (b.isGroup) return;
    if (!v) { pushUndo(); b.fences = false; renderAll(); toast('Columns no longer shown as frames (notes keep their columns)', true); return; }
    K.ensureColumns(b);
    const first = !K.columnsOf(b).some((c) => c.frame);
    if (first) { setLayout(b.fenceLayout || 'even'); return; }
    pushUndo();
    b.fences = true;
    ensureFrames(b);
    // Notes in a column but outside its frame (moved in another view) go in.
    if (!auto(b)) gatherStrays(b, K.cardsByColumn(b));
    renderAll();
    toast('Columns shown as frames: drag a note into a frame to put it in that column', true);
  }

  /* ------------------------------------------------------------ keeping notes and frames in step */
  function bringInside(b, n) {
    const col = b.columns[n.col]; const f = col?.frame; if (!f || col.rolled) return;
    if (K.inside(n, f)) return;
    const others = members(b, n.col).filter((m) => m !== n && K.inside(m, f));
    const s = K.spotInFrame(f, n, others);
    n.x = s.x; n.y = s.y;
    if (b.fenceFit !== false && !f.fixed) col.frame = s.frame; else if (s.frame.h > f.h) col.frame = { ...f, h: s.frame.h };
  }
  function moveOutside(b, n) {
    const fs = K.columnsOf(b).map((c) => c.frame).filter(Boolean);
    if (!fs.some((f) => K.inside(n, f))) return;
    const box = framesBox(b);
    Object.assign(n, freeSpot(b.notes.filter((m) => m !== n), { x: box.x, y: box.y + box.h + FGAP, w: n.w, h: n.h }));
  }
  KB.onColumnChanged((n, b) => {
    if (!on(b)) return;
    ensureFrames(b);
    if (!K.colOf(b, n)) moveOutside(b, n);
    else if (!auto(b)) bringInside(b, n);      // Even/Mosaic place it at the next draw
    if (!auto(b)) { fitFrames(b); pushOutLoose(b); }
  });
  ext.noteAdded.unshift((n, b) => {
    if (!on(b) || K.colOf(b, n)) return;
    const id = K.frameAt(b, n); if (id) putIn(b, n, id, nearestAfter(b, n, id));
  });
  /** Where a note dropped inside a frame goes in that column's order: before the nearest note if it sits before it. */
  function nearestAfter(b, n, colId) {
    const others = K.cardsIn(b, colId).filter((m) => m.id !== n.id);
    if (!others.length) return null;
    const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
    let best = null, bd = Infinity;
    for (const m of others) { const d = Math.hypot(m.x + m.w / 2 - cx, m.y + m.h / 2 - cy); if (d < bd) { bd = d; best = m; } }
    const my = best.y + best.h / 2, mx = best.x + best.w / 2;
    const before = cy < my - best.h / 4 || (Math.abs(cy - my) <= best.h / 4 && cx < mx);
    if (before) return best.id;
    const i = others.indexOf(best);
    return others[i + 1]?.id || null;
  }
  // Sizes as last drawn, to tell a resize (same place in the column) from a move (a new place).
  const drawnSize = new Map();
  const resized = (n) => drawnSize.has(n.id) && drawnSize.get(n.id) !== n.w + 'x' + n.h;
  ext.notesDropped.push((notes, b, info) => {
    if (!on(b)) return;
    const changed = [];
    // Only a single note moved within its frame takes a new place there. Several notes dropped together keep
    // their order, and a resized note keeps its place: neither re-orders the column.
    const one = notes.length === 1 && !(info?.kind === 'resize' || resized(notes[0]));
    for (const n of notes.length > 1 ? [...notes].sort(K.byRank) : notes) {
      const target = K.frameAt(b, n);
      const prev = K.colOf(b, n) || null;
      if (target === prev) { if (target && one) putIn(b, n, target, nearestAfter(b, n, target)); continue; }
      putIn(b, n, target, target && notes.length === 1 ? nearestAfter(b, n, target) : null);
      changed.push(n);
    }
    if (!auto(b)) { fitFrames(b); pushOutLoose(b); }
    if (changed.length === 1) toast(`Moved to ${K.colOf(b, changed[0]) ? b.columns[changed[0].col].title : 'Inbox'}`, true);
    else if (changed.length > 1) toast(`${changed.length} notes moved`, true);
  });
  // A rolled-up frame hides its notes on the canvas.
  ext.filters.push((n, b) => !(on(b) && b.viewMode === 'freeform' && n.col && b.columns[n.col]?.rolled));

  /* ------------------------------------------------------------ drawing the frames */
  ext.afterCanvas.push((b) => {
    const layer = $('#fences'); if (!layer) return;
    document.body.classList.toggle('fences-on', on(b));
    if (!on(b)) { layer.innerHTML = ''; return; }
    const counts = {};
    drawnSize.clear();
    for (const n of b.notes) { drawnSize.set(n.id, n.w + 'x' + n.h); if (n.col) counts[n.col] = (counts[n.col] || 0) + 1; }
    const free = !auto(b);
    layer.innerHTML = K.columnsOf(b).map((c) => {
      const f = c.frame; if (!f) return '';
      const h = c.rolled ? HEAD : f.h;
      return `<div class="fence ${c.rolled ? 'rolled' : ''} ${free && f.fixed ? 'fixed' : ''}" data-fence="${esc(c.id)}" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${h}px;--kc:${KB.colHex(c.color)}">
        <div class="fence-head" data-fence-grip title="${free ? 'Drag to move with its notes' : 'Drag onto another frame to reorder, or anywhere else to place it freely'} · double-click to rename">
          <i class="kb-dot"></i><span class="fence-title">${esc(c.title)}</span><span class="kb-count">${counts[c.id] || 0}</span>
          <button type="button" class="ib sm" data-fence-roll aria-label="${c.rolled ? 'Unroll' : 'Roll up'}" title="${c.rolled ? 'Show its notes' : 'Roll up (hide its notes)'}">${icon(c.rolled ? 'chev-r' : 'collapse', 's14')}</button>
          <button type="button" class="ib sm" data-fence-menu aria-label="Column options" title="Column options">${icon('more', 's14')}</button>
        </div>
        ${!c.rolled ? '<span class="fence-handle tl" data-fh="tl"></span><span class="fence-handle tr" data-fh="tr"></span><span class="fence-handle bl" data-fh="bl"></span><span class="fence-handle br" data-fh="br"></span>' : ''}
      </div>`;
    }).join('');
  });

  /* ------------------------------------------------------------ frame gestures */
  const vp = $('#viewport');
  let g = null;
  vp.addEventListener('pointerdown', (e) => {
    const fence = e.target.closest('.fence'); if (!fence || e.button !== 0) return;
    if (e.target.closest('button')) { e.stopPropagation(); return; }
    const b = activeBoard(); const id = fence.dataset.fence; const col = b.columns[id]; if (!col?.frame) return;
    const handle = e.target.closest('[data-fh]');
    if (!handle && !e.target.closest('[data-fence-grip]')) return;
    e.stopPropagation(); e.preventDefault();
    const v = viewOf(b);
    const reorder = !handle && auto(b);
    const ms = !handle ? members(b, id).filter((n) => !pinned(n) && !col.rolled) : [];
    // How far the pointer must travel before it counts as a drag: a finger needs more room than a mouse,
    // so a tap on a phone does not become a resize (which would also switch the desk to Free).
    const slop = e.pointerType === 'touch' ? 12 : e.pointerType === 'pen' ? 6 : 4;
    g = { id, b, col, fence, h: handle?.dataset.fh, reorder, slop, sx: e.clientX, sy: e.clientY, at: toWorld(e.clientX, e.clientY), z: v.zoom, o: { ...col.frame },
      was: { layout: b.fenceLayout, fit: b.fenceFit }, ms: ms.map((n) => ({ n, x: n.x, y: n.y, el: $(`.note[data-id="${CSS.escape(n.id)}"]`) })), moved: false, pid: e.pointerId, dx: 0, dy: 0 };
    addEventListener('pointermove', onMove, true); addEventListener('pointerup', onUp, true); addEventListener('pointercancel', onCancel, true);
  }, true);
  function unlisten() { removeEventListener('pointermove', onMove, true); removeEventListener('pointerup', onUp, true); removeEventListener('pointercancel', onCancel, true); }
  /** The browser took the pointer away (a scroll, a call, a second finger): put everything back as it was. */
  function onCancel(e) {
    if (!g || e.pointerId !== g.pid) return;
    unlisten();
    const d = g; g = null;
    if (!d.moved) return;
    d.col.frame = { ...d.o };
    for (const m of d.ms) { m.n.x = m.x; m.n.y = m.y; if (m.el) m.el.style.transform = ''; }
    d.fence.style.transform = '';
    if (d.was.layout !== d.b.fenceLayout) { d.b.fenceLayout = d.was.layout; if (d.was.fit === undefined) delete d.b.fenceFit; else d.b.fenceFit = d.was.fit; }
    renderAll({ preview: false });
  }
  function onMove(e) {
    if (!g || e.pointerId !== g.pid) return;
    const dx = (e.clientX - g.sx) / g.z, dy = (e.clientY - g.sy) / g.z;
    if (!g.moved && Math.hypot(dx, dy) * g.z < g.slop) return;
    if (!g.moved) { pushUndo(); g.moved = true; if (g.h && auto(g.b)) goFree(g.b, 'resize'); $('#note-bar')?.classList.remove('show'); g.fence.classList.add('lifted'); }
    const f = g.col.frame, o = g.o, min = K.FENCE;
    g.dx = dx; g.dy = dy;
    if (g.reorder) {
      // Even/Mosaic: the frame floats with the pointer, its notes ride along; the order changes on drop.
      g.fence.style.transform = `translate(${dx}px, ${dy}px)`;
      for (const m of g.ms) if (m.el) m.el.style.transform = `translate(${dx}px, ${dy}px)`;
      return;
    }
    if (!g.h) {
      f.x = o.x + dx; f.y = o.y + dy;
      for (const m of g.ms) { m.n.x = m.x + dx; m.n.y = m.y + dy; if (m.el) { m.el.style.left = m.n.x + 'px'; m.el.style.top = m.n.y + 'px'; } }
      A.renderLinks();
    } else {
      if (g.h.includes('r')) f.w = Math.max(min.MIN_W, o.w + dx); else { f.w = Math.max(min.MIN_W, o.w - dx); f.x = o.x + o.w - f.w; }
      if (g.h.includes('b')) f.h = Math.max(min.MIN_H, o.h + dy); else { f.h = Math.max(min.MIN_H, o.h - dy); f.y = o.y + o.h - f.h; }
    }
    Object.assign(g.fence.style, { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: (g.col.rolled ? HEAD : f.h) + 'px' });
  }
  function onUp(e) {
    if (!g || e.pointerId !== g.pid) return;
    unlisten();
    const d = g; g = null;
    if (!d.moved) return;
    if (d.reorder) {
      // Where it was dropped decides: on another frame, it takes that frame's place in the order;
      // on its own old spot (or barely moved), nothing changes; anywhere else, it stays there, in Free layout.
      const clear = () => { d.fence.style.transform = ''; for (const m of d.ms) if (m.el) m.el.style.transform = ''; };
      const px = d.at.x + d.dx, py = d.at.y + d.dy;   // the pointer, on the desk
      const hit = (f, rolled) => px >= f.x && px <= f.x + f.w && py >= f.y && py <= f.y + (rolled ? HEAD : f.h);
      const cols = K.columnsOf(d.b);
      const target = cols.find((c) => c.id !== d.id && c.frame && hit(c.frame, c.rolled));
      if (target) {
        const from = cols.findIndex((c) => c.id === d.id), to = cols.findIndex((c) => c.id === target.id);
        // Dropped on a later frame: go after it; on an earlier one: go before it.
        K.moveColumn(d.b, d.id, from < to ? cols[to + 1]?.id || null : target.id);
        clear(); renderAll({ preview: false }); return;
      }
      if (hit(d.o, d.col.rolled) || Math.hypot(d.dx, d.dy) < 48) { clear(); renderAll({ preview: false }); return; }
      goFree(d.b, 'move');
      const f = d.col.frame; const mx = snap(d.o.x + d.dx) - d.o.x, my = snap(d.o.y + d.dy) - d.o.y;
      d.col.frame = { ...f, x: d.o.x + mx, y: d.o.y + my };
      for (const m of d.ms) { m.n.x = m.x + mx; m.n.y = m.y + my; }
      clear(); pushOutLoose(d.b); renderAll({ preview: false });
      return;
    }
    const f = d.col.frame;
    const ddx = snap(f.x) - f.x, ddy = snap(f.y) - f.y;
    f.x += ddx; f.y += ddy;
    if (!d.h) for (const m of d.ms) { m.n.x += ddx; m.n.y += ddy; }
    else {
      f.w = snap(f.w); f.h = snap(f.h);
      d.col.frame = { ...f, fixed: true };   // resized by hand: auto-fit leaves this frame alone
      for (const n of d.b.notes) if (!K.colOf(d.b, n) && K.frameAt(d.b, n) === d.id) putIn(d.b, n, d.id);
    }
    pushOutLoose(d.b);
    renderAll({ preview: false });
  }
  vp.addEventListener('dblclick', (e) => {
    const head = e.target.closest('.fence-head'); if (!head) return;
    e.stopPropagation(); e.preventDefault();
    if (!e.target.closest('button')) KB.renameColumn(activeBoard(), head.closest('.fence').dataset.fence);
  }, true);
  vp.addEventListener('click', (e) => {
    const fence = e.target.closest('.fence'); if (!fence) return;
    const id = fence.dataset.fence; const b = activeBoard(); const col = b.columns[id]; if (!col) return;
    if (e.target.closest('[data-fence-roll]')) { e.stopPropagation(); toggleRolled(col); }
    else if (e.target.closest('[data-fence-menu]')) { e.stopPropagation(); frameMenu(e.target.closest('[data-fence-menu]'), id); }
  }, true);

  // Rename, colours, order and delete come from kanban.js, so the board's column menu and this menu stay the same.
  function frameMenu(btn, id) {
    const b = activeBoard(); const col = b.columns[id]; const f = col.frame;
    const ms = members(b, id); const free = !auto(b);
    // "Select its notes" takes only the notes you can see: a search or filter may hide some.
    const shown = KB.shownCards(b, id);
    showMenu(btn, [
      { lbl: col.title },
      { label: 'Rename…', icon: 'type', action: () => KB.renameColumn(b, id) },
      { label: 'Colour', icon: 'palette', sub: [{ head: 'Colour', icon: 'palette' }, ...KB.colorItems(b, id)] },
      { sep: true },
      ...(free ? [] : KB.orderItems(b, id)),
      { label: col.rolled ? 'Expand' : 'Collapse', icon: 'collapse', action: () => toggleRolled(col) },
      { label: shown.length && shown.length < ms.length ? `Select its ${shown.length} shown notes` : 'Select its notes', icon: 'cursor', disabled: !shown.length || !!col.rolled, action: () => A.setSelection(shown.map((n) => n.id)) },
      ...(free ? [
        { label: 'Arrange its notes', icon: 'tidy', disabled: !ms.length || !!col.rolled, action: () => tidyFrames([id]) },
        { label: 'Fit the frame to its notes', icon: 'fit', checked: !f?.fixed && b.fenceFit !== false, action: () => { pushUndo(); if (f.fixed || b.fenceFit === false) { delete f.fixed; b.fenceFit = true; } else f.fixed = true; renderAll({ preview: false }); } },
      ] : []),
      { sep: true },
      { label: 'Delete column…', icon: 'trash', action: () => KB.deleteColumnAsk(b, id, { after: () => pushOutLoose(b) }) },
    ]);
  }
  /** Collapsed here is the same synced flag as "collapsed" on the board. */
  function toggleRolled(col) { pushUndo(); if (col.rolled) delete col.rolled; else col.rolled = true; renderAll({ preview: false }); }

  /* ------------------------------------------------------------ the canvas part of the View menu (viewbar.js), and G */
  async function addColumnFrame(b) {
    const v = await promptText('New column', 'Name', '', 'Add column', 'e.g. Waiting'); if (!v) return;
    pushUndo(); K.ensureColumns(b); K.addColumn(b, v); b.fences = true; ensureFrames(b); renderAll();
  }
  /** "Show columns as frames" and, while shown, how the frames are laid out. */
  function viewItems(b = activeBoard()) {
    if (b.isGroup) return [];
    const per = b.fencePerRow || 0; const lay = layoutOf(b); const shown = on(b);
    return [
      { label: 'Show columns as frames', icon: 'fence', hint: 'G', checked: shown, action: () => setOn(!shown) },
      ...(shown ? [{ label: 'Frames', icon: 'grid', sub: [
        { head: 'Frames', icon: 'fence' },
        { label: 'All the same size', icon: 'grid', checked: lay === 'even', action: () => setLayout('even') },
        { label: 'Fit to their notes', icon: 'layers', checked: lay === 'mosaic', action: () => setLayout('mosaic') },
        { label: 'Free: place them yourself', icon: 'move', checked: lay === 'free', action: () => setLayout('free') },
        { sep: true },
        ...(lay !== 'free' ? [{ label: `Frames per row: ${per || 'Auto'}…`, icon: 'kanban', action: async () => {
          const v = await promptText('Frames per row', 'A number, or empty for automatic', per ? String(per) : '', 'Save', 'Auto');
          if (v == null) return; const k = parseInt(v, 10); pushUndo(); if (k > 0) b.fencePerRow = Math.min(12, k); else delete b.fencePerRow; renderAll();
        } }] : [
          { label: 'Fit frames to their notes', icon: 'fit', checked: b.fenceFit !== false, action: () => { pushUndo(); b.fenceFit = b.fenceFit === false; if (b.fenceFit) for (const c of K.columnsOf(b)) if (b.columns[c.id].frame) delete b.columns[c.id].frame.fixed; renderAll({ preview: false }); } },
        ]),
      ] }] : []),
      { label: 'Add a column…', icon: 'plus', action: () => addColumnFrame(b) },
    ];
  }
  /** Arrange items for the canvas: by column into frames, and inside each frame. */
  function arrangeItems(b = activeBoard()) {
    if (b.isGroup) return [];
    const shown = on(b);
    return [
      { label: 'Arrange by column', icon: 'fence', action: () => { if (shown && auto(b)) { pushUndo(); relayout(b, { force: true }); renderAll(); toast('Frames lined up', true); } else setLayout(shown && !auto(b) ? 'even' : layoutOf(b) === 'free' ? 'even' : layoutOf(b)); } },
      ...(shown && !auto(b) ? [{ label: 'Arrange inside each frame', icon: 'tidy', action: () => tidyFrames() }] : []),
    ];
  }
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || A.keyOf(e) !== 'g') return;
    const a = document.activeElement; if (a && a.matches('input, textarea, select, [contenteditable="true"]')) return;
    if ($$('dialog').some((d) => d.open) || S.previewId || S.maxId || activeBoard().viewMode !== 'freeform') return;
    e.preventDefault(); setOn(!on(activeBoard()));
  });
  // isOn: tasks.js (a checklist item dropped on the canvas lands in the frame under it); the rest: viewbar.js and the right-click menu.
  window.PaperDeskFences = { isOn: (b = activeBoard()) => on(b), viewItems, arrangeItems, frameMenu, setOn };
  renderAll();
})();
