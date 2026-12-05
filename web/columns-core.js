/* PaperDesk columns core: Kanban columns, card order, and the layout of
   fences (frames behind the notes of each column on the canvas).
   No DOM code, so it runs in the browser and in Node tests.

   Data (all synced, merged field by field by sync-core):
     board.columns = { [colId]: { title, color, rank, frame?: {x,y,w,h}, rolled? } }
     board.fences  = true when frames show on the canvas
     board.fenceFit = true when frames follow their notes
     note.col  = column id (absent = Inbox, not in any column)
     note.rank = position in its column, a string that sorts between its
                 neighbours, so moving a card changes only that card. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDColumns = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- ranks: strings that sort between any two others ---------- */
  const D = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  /** A rank strictly between a and b. a: '' or null = start, b: null = end. Never ends in '0'. */
  function rankBetween(a, b) {
    a = a || ''; if (b === '' ) b = null;
    if (b != null && a >= b) throw new Error(`rankBetween: ${a} is not before ${b}`);
    let out = '', i = 0;
    for (;;) {
      const ca = i < a.length ? D.indexOf(a[i]) : 0;
      const cb = b != null && i < b.length ? D.indexOf(b[i]) : D.length;
      if (ca === cb) { out += D[ca]; i++; continue; }
      const m = Math.floor((ca + cb) / 2);
      if (m > ca) return out + D[m];
      out += D[ca]; i++; b = null;            // neighbours: go one digit deeper
    }
  }
  /** n ranks spread evenly from the start (for numbering a whole list). */
  function spreadRanks(n) {
    const out = []; let prev = '';
    for (let i = 0; i < n; i++) { prev = rankBetween(prev, null); out.push(prev); }
    return out;
  }
  const byRank = (a, b) => (a.rank || '') < (b.rank || '') ? -1 : (a.rank || '') > (b.rank || '') ? 1 : (a.createdAt || 0) - (b.createdAt || 0);

  /* ---------- columns ---------- */
  const COLORS = ['blue', 'orange', 'green', 'purple', 'pink', 'yellow', 'gray', 'red'];
  const DEFAULTS = [['To do', 'blue'], ['Doing', 'orange'], ['Done', 'green']];
  const uid = (p) => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function columnsOf(board) {
    const c = board?.columns || {};
    return Object.keys(c).map((id) => ({ id, ...c[id] })).sort(byRank);
  }
  function hasColumns(board) { return !!board && Object.keys(board.columns || {}).length > 0; }
  function ensureColumns(board) {
    if (hasColumns(board)) return false;
    board.columns = {};
    const ranks = spreadRanks(DEFAULTS.length);
    DEFAULTS.forEach(([title, color], i) => { board.columns[uid('col')] = { title, color, rank: ranks[i] }; });
    return true;
  }
  function addColumn(board, title, color, afterId) {
    board.columns = board.columns || {};
    const cols = columnsOf(board);
    let a = cols.length ? cols[cols.length - 1].rank : '', b = null;
    if (afterId) { const i = cols.findIndex((c) => c.id === afterId); if (i >= 0) { a = cols[i].rank; b = cols[i + 1]?.rank ?? null; } }
    const id = uid('col');
    board.columns[id] = { title: title || 'New column', color: color || COLORS[cols.length % COLORS.length], rank: rankBetween(a, b) };
    return id;
  }
  /** Moves a column so it sits before `beforeId` (null = last). */
  function moveColumn(board, id, beforeId) {
    const cols = columnsOf(board).filter((c) => c.id !== id);
    const i = beforeId ? cols.findIndex((c) => c.id === beforeId) : cols.length;
    const a = i > 0 ? cols[i - 1].rank : '', b = i >= 0 && i < cols.length ? cols[i].rank : null;
    board.columns[id].rank = rankBetween(a, b);
  }
  /** Removes a column; its notes go back to the Inbox. Returns the notes changed. */
  function deleteColumn(board, id) {
    delete board.columns[id];
    const out = [];
    for (const n of board.notes || []) if (n.col === id) { delete n.col; delete n.rank; out.push(n); }
    return out;
  }
  /** A note's column, if that column still exists on this desk. */
  function colOf(board, n) { return n.col && board.columns && board.columns[n.col] ? n.col : null; }

  /* ---------- cards ---------- */
  function cardsIn(board, colId, notes = board.notes || []) {
    return notes.filter((n) => (colOf(board, n) || null) === (colId || null)).sort(byRank);
  }
  /** Puts note into column colId (null = Inbox) before note `beforeId` (null = at the end). */
  function placeCard(board, note, colId, beforeId) {
    const list = cardsIn(board, colId).filter((n) => n.id !== note.id);
    // Ranks may be missing on notes that were never sorted: number the list first.
    if (list.some((n) => !n.rank)) { const r = spreadRanks(list.length); list.forEach((n, i) => { n.rank = r[i]; }); }
    const i = beforeId ? list.findIndex((n) => n.id === beforeId) : -1;
    const at = i < 0 ? list.length : i;
    const a = at > 0 ? list[at - 1].rank : '', b = at < list.length ? list[at].rank : null;
    if (colId) note.col = colId; else delete note.col;
    note.rank = rankBetween(a, b);
    return note;
  }
  /** Moves a note one column left (-1) or right (+1). The Inbox counts as the place before the first column. */
  function stepColumn(board, note, dir) {
    const ids = [null, ...columnsOf(board).map((c) => c.id)];
    const i = ids.indexOf(colOf(board, note));
    const j = Math.max(0, Math.min(ids.length - 1, i + dir));
    if (j === i) return false;
    placeCard(board, note, ids[j], null);
    return true;
  }
  /** When a note moves to another desk: keep a column with the same name there, else Inbox. */
  function carryColumn(fromBoard, toBoard, note) {
    const title = note.col && fromBoard.columns?.[note.col]?.title;
    const match = title && columnsOf(toBoard).find((c) => c.title.trim().toLowerCase() === title.trim().toLowerCase());
    if (match) placeCard(toBoard, note, match.id, null); else { delete note.col; delete note.rank; }
  }

  /* ---------- tags (free-text, per note) ---------- */
  const tagsOf = (n) => (Array.isArray(n.tags) ? n.tags : []);
  function allTags(notes) {
    const seen = new Map();
    for (const n of notes) for (const t of tagsOf(n)) { const k = t.toLowerCase(); if (!seen.has(k)) seen.set(k, t); }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }

  /* ---------- fences: frames behind each column's notes on the canvas ---------- */
  const PAD = 16, HEAD = 40, GAP = 16, FGAP = 40, MIN_W = 300, MIN_H = 180;
  const inside = (n, f) => { const cx = n.x + n.w / 2, cy = n.y + n.h / 2; return cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h; };
  const overlaps = (a, b, g = 0) => a.x < b.x + b.w + g && a.x + a.w + g > b.x && a.y < b.y + b.h + g && a.y + a.h + g > b.y;

  /** The frame whose area contains the note's centre (smallest wins when frames overlap). */
  function frameAt(board, n) {
    let best = null;
    for (const c of columnsOf(board)) {
      const f = c.frame; if (!f || c.rolled) continue;
      if (inside(n, f) && (!best || f.w * f.h < best.f.w * best.f.h)) best = { id: c.id, f };
    }
    return best ? best.id : null;
  }
  /** Smallest frame around a set of notes (keeps at least the minimum size and the old top-left if given). */
  function fitFrame(notes, old) {
    if (!notes.length) return old ? { ...old, w: Math.max(MIN_W, old.w), h: Math.max(MIN_H, old.h) } : null;
    const x1 = Math.min(...notes.map((n) => n.x)) - PAD, y1 = Math.min(...notes.map((n) => n.y)) - PAD - HEAD;
    const x2 = Math.max(...notes.map((n) => n.x + n.w)) + PAD, y2 = Math.max(...notes.map((n) => n.y + n.h)) + PAD;
    return { x: Math.round(x1), y: Math.round(y1), w: Math.round(Math.max(MIN_W, x2 - x1)), h: Math.round(Math.max(MIN_H, y2 - y1)) };
  }
  /** A free spot for note n inside frame f, avoiding the other notes there; grows f downward if needed. */
  function spotInFrame(f, n, others) {
    const step = 8;
    for (let y = f.y + HEAD + PAD; y < f.y + 4000; y += step * 3) {
      for (let x = f.x + PAD; x + n.w <= Math.max(f.x + f.w - PAD, f.x + PAD + n.w); x += step * 3) {
        const r = { x, y, w: n.w, h: n.h };
        if (!others.some((o) => overlaps(r, o, GAP / 2))) {
          const grown = { ...f, h: Math.max(f.h, y + n.h + PAD - f.y) };
          return { x: Math.round(x / 8) * 8, y: Math.round(y / 8) * 8, frame: grown };
        }
      }
    }
    return { x: f.x + PAD, y: f.y + f.h, frame: { ...f, h: f.h + n.h + PAD } };
  }

  /** Lays notes in masonry columns inside a frame of inner width `inner`. Returns { places: [{id,x,y}], w, h } relative to the frame. */
  function packNotes(notes, inner) {
    if (!notes.length) return { places: [], w: MIN_W, h: MIN_H };
    const cw = Math.max(...notes.map((n) => n.w));
    const cols = Math.max(1, Math.floor((inner + GAP) / (cw + GAP)));
    const hs = new Array(cols).fill(0); const places = [];
    for (const n of notes) {
      let c = 0; for (let i = 1; i < cols; i++) if (hs[i] < hs[c]) c = i;
      places.push({ id: n.id, x: PAD + c * (cw + GAP), y: HEAD + PAD + hs[c] });
      hs[c] += n.h + GAP;
    }
    const used = Math.min(cols, notes.length);
    return { places, w: Math.max(MIN_W, PAD * 2 + used * cw + (used - 1) * GAP), h: Math.max(MIN_H, HEAD + PAD + Math.max(...hs) - GAP + PAD) };
  }
  /** How many note columns a frame with k notes should start with (a squarish block). */
  const noteCols = (k) => Math.max(1, Math.min(3, Math.ceil(Math.sqrt(k))));

  /**
   * Arranges every column's notes inside its frame and the frames into a grid.
   *   groups: [{ id, notes: [{id, x, y, w, h}] }] in column order
   *   mode: 'even'   every frame the same size, in rows (a symmetrical grid)
   *         'mosaic' frames share a width, heights follow content, packed in columns (asymmetrical)
   *   origin: {x, y}; perRow: frames per row (default: all in one row up to 4, then a square-ish grid)
   * Returns { frames: {id: {x,y,w,h}}, notes: {noteId: {x,y}}, bounds: {x,y,w,h} }.
   */
  function arrange(groups, { mode = 'even', origin = { x: 56, y: 48 }, perRow } = {}) {
    const F = groups.length;
    if (!F) return { frames: {}, notes: {}, bounds: { x: origin.x, y: origin.y, w: 0, h: 0 } };
    const C = Math.max(1, Math.min(F, perRow || (F <= 4 ? F : Math.ceil(Math.sqrt(F)))));
    // A shared width: wide enough for the busiest column's squarish block of notes.
    const widthFor = (g) => { if (!g.notes.length) return MIN_W; const cw = Math.max(...g.notes.map((n) => n.w)); const k = noteCols(g.notes.length); return PAD * 2 + k * cw + (k - 1) * GAP; };
    const W = Math.max(MIN_W, ...groups.map(widthFor));
    const packed = groups.map((g) => ({ id: g.id, ...packNotes(g.notes, W - PAD * 2) }));
    const frames = {}, notes = {};
    if (mode === 'mosaic') {
      const hs = new Array(C).fill(0);
      for (const p of packed) {
        let c = 0; for (let i = 1; i < C; i++) if (hs[i] < hs[c]) c = i;
        frames[p.id] = { x: origin.x + c * (W + FGAP), y: origin.y + hs[c], w: W, h: p.h };
        hs[c] += p.h + FGAP;
      }
    } else {
      const H = Math.max(...packed.map((p) => p.h));
      packed.forEach((p, i) => { frames[p.id] = { x: origin.x + (i % C) * (W + FGAP), y: origin.y + Math.floor(i / C) * (H + FGAP), w: W, h: H }; });
    }
    for (const p of packed) for (const pl of p.places) notes[pl.id] = { x: frames[p.id].x + pl.x, y: frames[p.id].y + pl.y };
    const fs = Object.values(frames);
    const bx = Math.min(...fs.map((f) => f.x)), by = Math.min(...fs.map((f) => f.y));
    const bounds = { x: bx, y: by, w: Math.max(...fs.map((f) => f.x + f.w)) - bx, h: Math.max(...fs.map((f) => f.y + f.h)) - by };
    return { frames, notes, bounds };
  }

  /** Inbox notes covered by frames move below the frames, in a row. Returns {noteId: {x,y}}. */
  function clearFrames(frames, loose, bounds) {
    const out = {}; let x = bounds.x, y = bounds.y + bounds.h + FGAP, rowH = 0;
    const fs = Object.values(frames);
    for (const n of loose) {
      if (!fs.some((f) => overlaps(n, f, 8))) continue;
      if (x > bounds.x && x + n.w > bounds.x + Math.max(bounds.w, 900)) { x = bounds.x; y += rowH + GAP; rowH = 0; }
      out[n.id] = { x, y }; x += n.w + GAP; rowH = Math.max(rowH, n.h);
    }
    return out;
  }

  return {
    rankBetween, spreadRanks, byRank, COLORS,
    columnsOf, hasColumns, ensureColumns, addColumn, moveColumn, deleteColumn, colOf,
    cardsIn, placeCard, stepColumn, carryColumn, tagsOf, allTags,
    frameAt, fitFrame, spotInFrame, packNotes, arrange, clearFrames, inside, overlaps,
    FENCE: { PAD, HEAD, GAP, FGAP, MIN_W, MIN_H },
  };
});
