/* PaperDesk fences: on the canvas, a sizeable frame behind the notes of each
   Kanban column, like the desktop utility Fences.

   - Frames button (or G): show or hide frames.
   - Drag a note into a frame to put it in that column (where you drop it
     sets its place in the column, the same order as on the Kanban board);
     drag it out onto the paper to take it out (back to the Inbox). A note
     created by double-clicking inside a frame starts in that column.
   - Layout (Frames menu):
       Even grid  frames share one size, in rows (symmetrical), kept arranged
       Mosaic     frames share a width, heights follow content, packed in
                  columns (asymmetrical), kept arranged
       Free       move and resize frames yourself; frames can fit their notes
     In Even and Mosaic, notes inside each frame are laid out automatically,
     and dragging a frame by its title onto another frame reorders the frames
     (and the Kanban columns). Dragging it elsewhere, or dragging a corner to
     resize, switches the desk to Free. In Free, dragging the title moves the
     frame with its notes.
   - Double-click a title to rename; the chevron rolls a frame up to its
     title bar (its notes hide) and down again.

   Frames are stored on the column (board.columns[id].frame), the layout on
   the desk (board.fenceLayout, board.fencePerRow, board.fenceFit): all synced. */
(function () {
  'use strict';
  const A = window.PaperDeskApp, K = window.PDColumns, KB = window.PaperDeskColumns;
  if (!A || !K || !KB) return;
  const { $, $$, esc, icon, S, pushUndo, findNote, activeBoard, renderAll, toast, showMenu, promptText, confirmDialog, ext, viewOf, fitTo, freeSpot } = A;
  const { PAD, HEAD, GAP, FGAP } = K.FENCE;
  const snap = (v) => Math.round(v / 8) * 8;
  const on = (b) => !!b && !b.isGroup && !!b.fences && K.hasColumns(b);
  const layoutOf = (b) => (b.fenceLayout === 'free' ? 'free' : b.fenceLayout === 'mosaic' ? 'mosaic' : 'even');
  const auto = (b) => layoutOf(b) !== 'free';
  const members = (b, colId) => b.notes.filter((n) => n.col === colId);
  const pinned = (n) => n.badges?.includes('pin');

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
  /** Free layout with auto-fit: each frame (not resized by hand) wraps its notes. */
  function fitFrames(b) {
    if (auto(b) || b.fenceFit === false) return;
    for (const c of K.columnsOf(b)) {
      const col = b.columns[c.id]; const f = col.frame; if (!f || col.rolled) continue;
      const ms = members(b, c.id); if (!ms.length) continue;
      let nf = K.fitFrame(ms, f);
      // A frame resized by hand keeps its size, but still grows so no note of its own sticks out.
      if (f.fixed) {
        const x = Math.min(f.x, nf.x), y = Math.min(f.y, nf.y);
        nf = { x, y, w: Math.max(f.x + f.w, nf.x + nf.w) - x, h: Math.max(f.y + f.h, nf.y + nf.h) - y, fixed: true };
      }
      if (nf.x !== f.x || nf.y !== f.y || nf.w !== f.w || nf.h !== f.h) col.frame = { ...nf };
    }
  }

  /* ------------------------------------------------------------ automatic layout (Even / Mosaic) */
  const lastSig = new WeakMap();
  function signature(b) {
    const box = framesBox(b);
    return JSON.stringify([layoutOf(b), b.fencePerRow || 0, K.columnsOf(b).map((c) => [c.id, !!c.rolled, K.cardsIn(b, c.id).filter((n) => !pinned(n)).map((n) => [n.id, n.x, n.y, n.w, n.h])]), box && [box.x, box.y]]);
  }
  /** Lays every frame and the notes in it out again. Returns true if anything moved. */
  function relayout(b, { force = false } = {}) {
    if (!on(b) || !auto(b)) return false;
    const sig = signature(b);
    if (!force && lastSig.get(b) === sig) return false;
    const cols = K.columnsOf(b);
    // Rolled-up frames take part with no notes: they stay a title bar in the grid.
    const groups = cols.map((c) => ({ id: c.id, notes: c.rolled ? [] : K.cardsIn(b, c.id).filter((n) => !pinned(n)) }));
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
    for (const id in res.notes) { const n = findNote(id); const x = snap(res.notes[id].x), y = snap(res.notes[id].y); if (n && (n.x !== x || n.y !== y)) { n.x = x; n.y = y; moved = true; } }
    if (pushOutLoose(b)) moved = true;
    lastSig.set(b, signature(b));
    return moved;
  }
  /** Inbox notes that a frame covers move out below the frames, so a frame only ever holds its own notes. */
  function pushOutLoose(b) {
    const frames = K.columnsOf(b).map((c) => c.frame).filter(Boolean);
    const loose = b.notes.filter((n) => !K.colOf(b, n) && !pinned(n) && frames.some((f) => K.overlaps(n, f)));
    if (!loose.length) return false;
    const box = framesBox(b);
    const taken = [...frames, ...b.notes.filter((n) => !loose.includes(n))];
    for (const n of loose) { const p = freeSpot(taken, { x: snap(n.x), y: snap(box.y + box.h + FGAP), w: n.w, h: n.h }); n.x = snap(p.x); n.y = snap(p.y); taken.push(n); }
    return true;
  }
  // Runs before every canvas draw, so notes are already in place when drawn.
  ext.beforeCanvas.push((b) => {
    if (!on(b)) return;
    ensureFrames(b);
    if (auto(b)) { if (relayout(b)) A.save(); }
    else fitFrames(b);
  });

  /** Lays out the notes inside each frame (Free layout), keeping the frames where they are. */
  function tidyFrames(ids) {
    const b = activeBoard(); if (!on(b)) return;
    pushUndo();
    for (const c of K.columnsOf(b)) {
      if (ids && !ids.includes(c.id)) continue;
      const col = b.columns[c.id]; const f = col.frame; if (!f) continue;
      const ms = K.cardsIn(b, c.id).filter((n) => !pinned(n));
      const p = K.packNotes(ms, Math.max(K.FENCE.MIN_W, f.w) - PAD * 2);
      for (const pl of p.places) { const n = findNote(pl.id); n.x = snap(f.x + pl.x); n.y = snap(f.y + pl.y); }
      col.frame = { x: f.x, y: f.y, w: Math.max(f.w, p.w), h: p.h };
    }
    pushOutLoose(b);
    renderAll();
  }
  function setLayout(mode) {
    const b = activeBoard(); if (b.isGroup) return;
    pushUndo();
    K.ensureColumns(b);
    b.fences = true; b.fenceLayout = mode;
    if (mode === 'free') { if (b.fenceFit === undefined) b.fenceFit = true; renderAll(); toast('Free layout: move and resize frames yourself', true); return; }
    ensureFrames(b);
    relayout(b, { force: true });
    renderAll();
    const box = framesBox(b);
    requestAnimationFrame(() => fitTo([...b.notes.filter((n) => n.col), box], 1));
    toast(mode === 'mosaic' ? 'Mosaic: frames share a width, heights follow their notes' : 'Even grid: every frame the same size', true);
  }

  /** Even/Mosaic → Free, keeping every frame where it is (a resize or a free move asks for it). */
  function goFree(b, why) {
    b.fenceLayout = 'free';
    if (b.fenceFit === undefined) b.fenceFit = true;
    lastSig.delete(b);
    toast(why === 'resize' ? 'Free layout: frames now keep the size you give them (Frames menu to go back to a grid)' : 'Free layout: frames now stay where you put them (Frames menu to go back to a grid)', true);
  }

  /* ------------------------------------------------------------ show / hide */
  function setOn(v) {
    const b = activeBoard(); if (b.isGroup) return;
    if (!v) { pushUndo(); b.fences = false; renderAll(); toast('Frames hidden (notes keep their columns)', true); return; }
    K.ensureColumns(b);
    const first = !K.columnsOf(b).some((c) => c.frame);
    if (first) { setLayout(b.fenceLayout || 'even'); return; }
    pushUndo();
    b.fences = true;
    ensureFrames(b);
    // Notes in a column but outside its frame (moved in another view) go in.
    if (!auto(b)) for (const n of b.notes) if (K.colOf(b, n)) bringInside(b, n);
    renderAll();
    toast('Frames on: drag notes into a frame to put them in that column', true);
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
    const id = K.frameAt(b, n); if (id) K.placeCard(b, n, id, nearestAfter(b, n, id));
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
  ext.notesDropped.push((notes, b) => {
    if (!on(b)) return;
    const changed = [];
    for (const n of notes) {
      const target = K.frameAt(b, n);
      const prev = K.colOf(b, n) || null;
      if (target) K.placeCard(b, n, target, notes.length === 1 ? nearestAfter(b, n, target) : null);
      else if (prev) K.placeCard(b, n, null, null);
      if (prev !== target) changed.push(n);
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
    const counts = {}; for (const n of b.notes) if (n.col) counts[n.col] = (counts[n.col] || 0) + 1;
    const free = !auto(b);
    layer.innerHTML = K.columnsOf(b).map((c) => {
      const f = c.frame; if (!f) return '';
      const h = c.rolled ? HEAD : f.h;
      return `<div class="fence ${c.rolled ? 'rolled' : ''} ${free && f.fixed ? 'fixed' : ''}" data-fence="${esc(c.id)}" style="left:${f.x}px;top:${f.y}px;width:${f.w}px;height:${h}px;--kc:${KB.colHex(c.color)}">
        <div class="fence-head" data-fence-grip title="${free ? 'Drag to move with its notes' : 'Drag onto another frame to reorder, or anywhere else to place it freely'} · double-click to rename">
          <i class="kb-dot"></i><span class="fence-title">${esc(c.title)}</span><span class="kb-count">${counts[c.id] || 0}</span>
          <button type="button" class="ib sm" data-fence-roll aria-label="${c.rolled ? 'Unroll' : 'Roll up'}" title="${c.rolled ? 'Show its notes' : 'Roll up (hide its notes)'}">${icon(c.rolled ? 'chev-r' : 'collapse', 's14')}</button>
          <button type="button" class="ib sm" data-fence-menu aria-label="Frame options" title="Frame options">${icon('more', 's14')}</button>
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
    g = { id, b, col, fence, h: handle?.dataset.fh, reorder, sx: e.clientX, sy: e.clientY, z: v.zoom, o: { ...col.frame }, ms: ms.map((n) => ({ n, x: n.x, y: n.y, el: $(`.note[data-id="${CSS.escape(n.id)}"]`) })), moved: false, pid: e.pointerId, dx: 0, dy: 0 };
    addEventListener('pointermove', onMove, true); addEventListener('pointerup', onUp, true); addEventListener('pointercancel', onUp, true);
  }, true);
  function onMove(e) {
    if (!g || e.pointerId !== g.pid) return;
    const dx = (e.clientX - g.sx) / g.z, dy = (e.clientY - g.sy) / g.z;
    if (!g.moved && Math.hypot(dx, dy) * g.z < 3) return;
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
    removeEventListener('pointermove', onMove, true); removeEventListener('pointerup', onUp, true); removeEventListener('pointercancel', onUp, true);
    const d = g; g = null;
    if (!d.moved) return;
    if (d.reorder) {
      // New place in the order: before the first other frame (reading order) that the dropped centre comes before.
      const fh = (f) => (d.b.columns[f.id]?.rolled ? HEAD : Math.min(f.frame.h, 240));
      const cx = d.o.x + d.dx + d.o.w / 2, cy = d.o.y + d.dy + Math.min(d.o.h, 240) / 2;
      const others = K.columnsOf(d.b).filter((c) => c.id !== d.id && c.frame);
      const rowOf = (c) => Math.round(c.frame.y / 40);
      others.sort((a, b) => rowOf(a) - rowOf(b) || a.frame.x - b.frame.x);
      const before = others.find((c) => { const f = c.frame; const top = f.y, bottom = f.y + fh(c); return cy < top || (cy <= bottom && cx < f.x + f.w / 2); });
      const order = () => K.columnsOf(d.b).map((c) => c.id).join('|');
      const was = order();
      K.moveColumn(d.b, d.id, before ? before.id : null);
      const clear = () => { d.fence.style.transform = ''; for (const m of d.ms) if (m.el) m.el.style.transform = ''; };
      if (order() !== was || Math.hypot(d.dx, d.dy) < 48) { clear(); renderAll({ preview: false }); return; }
      // Same order (e.g. the first frame dragged further left): place the frame where it was dropped, in Free layout.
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
      for (const n of d.b.notes) if (!K.colOf(d.b, n) && K.frameAt(d.b, n) === d.id) K.placeCard(d.b, n, d.id, null);
    }
    pushOutLoose(d.b);
    renderAll({ preview: false });
  }
  vp.addEventListener('dblclick', (e) => {
    const head = e.target.closest('.fence-head'); if (!head) return;
    e.stopPropagation(); e.preventDefault();
    if (!e.target.closest('button')) renameFrame(head.closest('.fence').dataset.fence);
  }, true);
  vp.addEventListener('click', (e) => {
    const fence = e.target.closest('.fence'); if (!fence) return;
    const id = fence.dataset.fence; const b = activeBoard(); const col = b.columns[id]; if (!col) return;
    if (e.target.closest('[data-fence-roll]')) { e.stopPropagation(); pushUndo(); col.rolled = !col.rolled; if (!col.rolled) delete col.rolled; renderAll({ preview: false }); }
    else if (e.target.closest('[data-fence-menu]')) { e.stopPropagation(); frameMenu(e.target.closest('[data-fence-menu]'), id); }
  }, true);

  async function renameFrame(id) {
    const b = activeBoard(); const col = b.columns[id]; if (!col) return;
    const v = await promptText('Rename', 'Name', col.title, 'Rename'); if (!v || v === col.title) return;
    pushUndo(); col.title = v; renderAll({ preview: false });
  }
  function frameMenu(btn, id) {
    const b = activeBoard(); const col = b.columns[id]; const f = col.frame;
    const ms = members(b, id); const free = !auto(b);
    const cols = K.columnsOf(b); const i = cols.findIndex((c) => c.id === id);
    showMenu(btn, [
      { lbl: col.title },
      { label: 'Rename…', icon: 'type', action: () => renameFrame(id) },
      ...Object.keys(KB.COLHEX).map((name) => ({ label: name === 'gray' ? 'Grey' : name[0].toUpperCase() + name.slice(1), icon: 'ring', checked: col.color === name, action: () => { pushUndo(); col.color = name; renderAll({ preview: false }); } })),
      { sep: true },
      ...(free ? [
        { label: 'Tidy the notes in this frame', icon: 'tidy', disabled: !ms.length, action: () => tidyFrames([id]) },
        { label: 'Fit this frame to its notes', icon: 'fit', checked: !f?.fixed && b.fenceFit !== false, action: () => { pushUndo(); if (f.fixed || b.fenceFit === false) { delete f.fixed; b.fenceFit = true; } else f.fixed = true; renderAll({ preview: false }); } },
      ] : [
        { label: 'Move earlier', icon: 'chev-l', disabled: i <= 0, action: () => { pushUndo(); K.moveColumn(b, id, cols[i - 1].id); renderAll({ preview: false }); } },
        { label: 'Move later', icon: 'chev-r', disabled: i >= cols.length - 1, action: () => { pushUndo(); K.moveColumn(b, id, cols[i + 2]?.id || null); renderAll({ preview: false }); } },
      ]),
      { label: col.rolled ? 'Unroll' : 'Roll up', icon: 'collapse', action: () => { pushUndo(); col.rolled = !col.rolled; if (!col.rolled) delete col.rolled; renderAll({ preview: false }); } },
      { label: 'Select its notes', icon: 'cursor', disabled: !ms.length || !!col.rolled, action: () => A.setSelection(ms.map((n) => n.id)) },
      { sep: true },
      { label: 'Delete column and frame…', icon: 'trash', action: async () => {
        if (ms.length && !(await confirmDialog('Delete this column?', `Its ${ms.length} ${ms.length === 1 ? 'note stays' : 'notes stay'} on the desk, in the Inbox.`, 'Delete', true))) return;
        pushUndo(); K.deleteColumn(b, id); pushOutLoose(b); renderAll({ preview: false });
      } },
    ]);
  }

  /* ------------------------------------------------------------ the Frames button and G */
  function mainMenu(anchor) {
    const b = activeBoard(); if (b.isGroup) { toast('Frames belong to a desk: open one of the desks in this group'); return; }
    const per = b.fencePerRow || 0; const lay = layoutOf(b); const shown = on(b);
    showMenu(anchor, [
      { lbl: 'Frames: one per Kanban column' },
      { label: 'Show frames  (G)', icon: 'fence', checked: shown, action: () => setOn(!shown) },
      { sep: true },
      { lbl: 'Layout' },
      { label: 'Even grid: all the same size', icon: 'grid', checked: shown && lay === 'even', action: () => setLayout('even') },
      { label: 'Mosaic: heights follow notes', icon: 'layers', checked: shown && lay === 'mosaic', action: () => setLayout('mosaic') },
      { label: 'Free: place frames yourself', icon: 'move', checked: shown && lay === 'free', action: () => setLayout('free') },
      ...(lay !== 'free' ? [{ label: `Frames per row: ${per || 'Auto'}…`, icon: 'kanban', action: async () => {
        const v = await promptText('Frames per row', 'A number, or empty for automatic', per ? String(per) : '', 'Save', 'Auto');
        if (v == null) return; const k = parseInt(v, 10); pushUndo(); if (k > 0) b.fencePerRow = Math.min(12, k); else delete b.fencePerRow; renderAll();
      } }] : [
        { label: 'Fit frames to their notes', icon: 'fit', checked: shown && b.fenceFit !== false, disabled: !shown, action: () => { pushUndo(); b.fenceFit = b.fenceFit === false; if (b.fenceFit) for (const c of K.columnsOf(b)) if (b.columns[c.id].frame) delete b.columns[c.id].frame.fixed; renderAll({ preview: false }); } },
        { label: 'Tidy notes inside each frame', icon: 'tidy', disabled: !shown, action: () => tidyFrames() },
      ]),
      { sep: true },
      { label: 'Add a frame (new column)…', icon: 'plus', action: async () => {
        const v = await promptText('New frame', 'Column name', '', 'Add', 'e.g. Waiting'); if (!v) return;
        pushUndo(); K.ensureColumns(b); K.addColumn(b, v); b.fences = true; ensureFrames(b); renderAll();
      } },
    ]);
  }
  $('#fence-btn')?.addEventListener('click', (e) => mainMenu(e.currentTarget));
  // With frames on, "Tidy up" re-arranges the frames instead of scattering their notes.
  $('#tidy-btn')?.addEventListener('click', (e) => { const b = activeBoard(); if (!on(b)) return; e.stopImmediatePropagation(); if (auto(b)) { pushUndo(); relayout(b, { force: true }); renderAll(); } else tidyFrames(); }, true);
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'g' && e.key !== 'G')) return;
    const a = document.activeElement; if (a && a.matches('input, textarea, select, [contenteditable="true"]')) return;
    if ($$('dialog').some((d) => d.open) || S.previewId || S.maxId || activeBoard().viewMode !== 'freeform') return;
    e.preventDefault(); setOn(!on(activeBoard()));
  });
  window.PaperDeskFences = { setLayout, tidyFrames, setOn, relayout, isOn: () => on(activeBoard()), mainMenu };
  renderAll();
})();
