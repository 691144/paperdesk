/* PaperDesk AI helpers, part "ink": sketches and diagrams as ink strokes.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  // dep(part): another part's helpers (in Node through require, in the browser the part loaded before this one)
  if (typeof module === 'object' && module.exports) module.exports = factory((p) => require(`./ai-render-${p}.js`));
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).ink = factory((p) => root.PDAIRenderParts[p]);
})(typeof self !== 'undefined' ? self : this, function (dep) {
  'use strict';
  const { num } = dep('chart');
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r1 = (v) => Math.round(v * 10) / 10;

  /* ------------------------------------------------------------ sketches and diagrams */
  const INK = { black: '#1C1B18', ink: '#1C1B18', dark: '#1C1B18', red: '#B42318', blue: '#2D55D9', green: '#0B7342', orange: '#C2410C', purple: '#7A3FC4', violet: '#7A3FC4', gray: '#6B665C', grey: '#6B665C', brown: '#7A4B26', yellow: '#C99A06', pink: '#C2417A', teal: '#0E7C86' };
  const colorOf = (c, d = '#1C1B18') => (/^#[0-9a-f]{6}$/i.test(String(c || '')) ? String(c) : INK[String(c || '').toLowerCase().trim()] || d);
  const SHAPE_ALIAS = { box: 'rect', rectangle: 'rect', square: 'rect', process: 'rect', circle: 'ellipse', oval: 'ellipse', round: 'ellipse', start: 'ellipse', end: 'ellipse', decision: 'diamond', rhombus: 'diamond', triangle: 'triangle', star: 'star', arrow: 'arrow', line: 'line', text: 'text', label: 'text' };
  const shapeName = (s) => { const k = String(s || '').toLowerCase().trim(); return ['rect', 'ellipse', 'diamond', 'triangle', 'star', 'line', 'arrow', 'text'].includes(k) ? k : SHAPE_ALIAS[k] || 'rect'; };

  function outline(shape, x, y, w, h) {
    const cx = x + w / 2, cy = y + h / 2, rx = w / 2, ry = h / 2;
    if (shape === 'ellipse') return Array.from({ length: 41 }, (_, i) => { const a = (i / 40) * Math.PI * 2; return [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]; });
    if (shape === 'diamond') return [[cx, y], [x + w, cy], [cx, y + h], [x, cy], [cx, y]];
    if (shape === 'triangle') return [[cx, y], [x + w, y + h], [x, y + h], [cx, y]];
    if (shape === 'star') return Array.from({ length: 11 }, (_, i) => { const k = i % 10, rad = k % 2 ? 0.45 : 1, a = -Math.PI / 2 + (k * Math.PI) / 5; return [cx + Math.cos(a) * rx * rad, cy + Math.sin(a) * ry * rad]; });
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
  }
  function arrowPoints(a, b, width = 2.6) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), len = Math.hypot(b[0] - a[0], b[1] - a[1]), head = Math.min(14, Math.max(7, width * 3.2), len * 0.4);
    return [a, b, [b[0] - head * Math.cos(ang - 0.45), b[1] - head * Math.sin(ang - 0.45)], b, [b[0] - head * Math.cos(ang + 0.45), b[1] - head * Math.sin(ang + 0.45)]];
  }
  const textW = (t, size) => Math.max(size, String(t).length * size * 0.56);
  function textStroke(text, x, y, size = 12, color = '#1C1B18', anchor = 'middle') {
    text = String(text).slice(0, 80);   // the box fits the text that is shown
    const tw = textW(text, size), x0 = anchor === 'middle' ? x - tw / 2 : anchor === 'end' ? x - tw : x;
    return { kind: 'text', text, x: r1(x), y: r1(y), size: r1(size), color, anchor, points: [[x0, y - size / 2], [x0 + tw, y - size / 2], [x0 + tw, y + size / 2], [x0, y + size / 2], [x0, y - size / 2]].map((p) => p.map(r1)) };
  }
  /** Splits a label into lines of about maxChars. */
  function wrap(label, maxChars) {
    const words = String(label || '').split(/\s+/).filter(Boolean), lines = [];
    let cur = '';
    for (const w of words) { if ((cur + ' ' + w).trim().length > maxChars && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
    if (cur) lines.push(cur);
    return lines.slice(0, 3);
  }
  // Where the line from a box centre towards (tx, ty) leaves the box.
  function borderPoint(b, tx, ty) {
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2, dx = tx - cx, dy = ty - cy;
    if (!dx && !dy) return [cx, cy];
    if (b.shape === 'ellipse') { const t = 1 / Math.sqrt((dx * dx) / ((b.w / 2) ** 2) + (dy * dy) / ((b.h / 2) ** 2)); return [cx + dx * t, cy + dy * t]; }
    if (b.shape === 'diamond') { const t = 1 / (Math.abs(dx) / (b.w / 2) + Math.abs(dy) / (b.h / 2)); return [cx + dx * t, cy + dy * t]; }
    const t = Math.min(Math.abs((b.w / 2) / (dx || 1e-9)), Math.abs((b.h / 2) / (dy || 1e-9)));
    return [cx + dx * t, cy + dy * t];
  }

  /** Lays out a node-and-edge diagram: "down"/"right" as layers, "radial" as a mind map. */
  function layoutDiagram(nodes, edges, dir = 'down') {
    const ids = nodes.map((n) => n.id), idx = new Map(ids.map((id, i) => [id, i]));
    const E = edges.filter((e) => idx.has(e.from) && idx.has(e.to) && e.from !== e.to);
    const boxes = nodes.map((n) => {
      const lines = wrap(n.label || n.id, 18), shape = shapeName(n.shape || 'rect');
      const w = Math.max(64, Math.min(170, Math.max(...lines.map((l) => textW(l, 12))) + 24)) * (shape === 'diamond' ? 1.4 : shape === 'ellipse' ? 1.15 : 1);
      const h = (lines.length * 15 + 16) * (shape === 'diamond' ? 1.5 : 1);
      return { id: n.id, lines, shape, w, h, x: 0, y: 0, color: colorOf(n.color, '#1C1B18'), fill: n.fill !== false };
    });
    if (dir === 'radial') {
      const deg = boxes.map((_, i) => E.filter((e) => idx.get(e.from) === i || idx.get(e.to) === i).length);
      const root = E.length ? deg.indexOf(Math.max(...deg)) : 0;
      const level = new Map([[root, 0]]), parent = new Map(), q = [root];
      while (q.length) { const u = q.shift(); for (const e of E) { const a = idx.get(e.from), b = idx.get(e.to), v = a === u ? b : b === u ? a : -1; if (v >= 0 && !level.has(v)) { level.set(v, level.get(u) + 1); parent.set(v, u); q.push(v); } } }
      boxes.forEach((_, i) => { if (!level.has(i)) { level.set(i, 1); parent.set(i, root); } });
      const first = boxes.map((_, i) => i).filter((i) => level.get(i) === 1);
      const R1 = Math.max(150, first.length * 34);
      boxes[root].x = -boxes[root].w / 2; boxes[root].y = -boxes[root].h / 2;
      const angle = new Map();
      first.forEach((i, k) => { const a = (k / first.length) * Math.PI * 2 - Math.PI / 2; angle.set(i, a); boxes[i].x = Math.cos(a) * R1 * 1.25 - boxes[i].w / 2; boxes[i].y = Math.sin(a) * R1 * 0.8 - boxes[i].h / 2; });
      const deepest = Math.max(1, ...level.values());
      for (let L = 2; L <= deepest; L++) {
        const at = boxes.map((_, i) => i).filter((i) => level.get(i) === L);
        const byParent = new Map(); for (const i of at) { const p = parent.get(i); byParent.set(p, [...(byParent.get(p) || []), i]); }
        for (const [p, kids] of byParent) {
          const base = angle.get(p) ?? 0, spread = Math.min(1.1, 0.42 * kids.length);
          kids.forEach((i, k) => { const a = base + (kids.length > 1 ? -spread / 2 + (spread * k) / (kids.length - 1) : 0); angle.set(i, a); const R = R1 + (L - 1) * 130; boxes[i].x = Math.cos(a) * R * 1.25 - boxes[i].w / 2; boxes[i].y = Math.sin(a) * R * 0.8 - boxes[i].h / 2; });
        }
      }
    } else {
      // Longest-path layers (cycles are cut by a step limit), ordered by parents' positions.
      const layer = boxes.map(() => 0);
      for (let k = 0; k < boxes.length; k++) { let moved = false; for (const e of E) { const a = idx.get(e.from), b = idx.get(e.to); if (layer[b] < layer[a] + 1 && layer[a] + 1 < boxes.length) { layer[b] = layer[a] + 1; moved = true; } } if (!moved) break; }
      const layers = []; layer.forEach((l, i) => (layers[l] = layers[l] || []).push(i));
      const order = new Map();
      layers.forEach((L, li) => {
        if (li) L.sort((a, b) => { const pa = E.filter((e) => idx.get(e.to) === a).map((e) => order.get(idx.get(e.from)) ?? 0), pb = E.filter((e) => idx.get(e.to) === b).map((e) => order.get(idx.get(e.from)) ?? 0); return (pa.length ? pa.reduce((x, y) => x + y) / pa.length : 0) - (pb.length ? pb.reduce((x, y) => x + y) / pb.length : 0); });
        L.forEach((i, k) => order.set(i, k));
      });
      const gapMain = 56, gapCross = 28;
      let main = 0;
      for (const L of layers.filter(Boolean)) {
        const sizeMain = Math.max(...L.map((i) => (dir === 'right' ? boxes[i].w : boxes[i].h)));
        const total = L.reduce((s, i) => s + (dir === 'right' ? boxes[i].h : boxes[i].w), 0) + gapCross * (L.length - 1);
        let cross = -total / 2;
        for (const i of L) {
          const b = boxes[i];
          if (dir === 'right') { b.x = main + (sizeMain - b.w) / 2; b.y = cross; cross += b.h + gapCross; }
          else { b.y = main + (sizeMain - b.h) / 2; b.x = cross; cross += b.w + gapCross; }
        }
        main += sizeMain + gapMain;
      }
    }
    return { boxes, edges: E.map((e) => ({ a: idx.get(e.from), b: idx.get(e.to), label: e.label || '', arrow: e.arrow !== false })) };
  }

  /**
   * Turns an AI sketch spec into ink strokes in pixels. The spec may hold a diagram
   * ({nodes, edges, layout}) and/or free shapes on a 0–100 grid ({shapes, lines, texts}).
   * Returns { strokes, width, height } with everything starting near (0, 0).
   */
  function sketchToStrokes(spec, { width = 360, height = 260, pen = 2.2 } = {}) {
    spec = spec && typeof spec === 'object' ? spec : {};
    const strokes = [];
    const nodes = Array.isArray(spec.nodes) ? spec.nodes.filter((n) => n && (n.id != null || n.label)).slice(0, 40).map((n, i) => ({ ...n, id: String(n.id ?? n.label ?? i) })) : [];
    if (nodes.length) {
      const edges = (Array.isArray(spec.edges) ? spec.edges : []).filter(Boolean).slice(0, 80).map((e) => ({ from: String(e.from ?? e.source ?? ''), to: String(e.to ?? e.target ?? ''), label: e.label, arrow: e.arrow }));
      const dir = /radial|mind|center|centre/i.test(spec.layout || '') ? 'radial' : /right|horizontal|left/i.test(spec.layout || '') ? 'right' : 'down';
      const { boxes, edges: E } = layoutDiagram(nodes, edges, dir);
      for (const e of E) {
        const A = boxes[e.a], Bx = boxes[e.b];
        const p1 = borderPoint(A, Bx.x + Bx.w / 2, Bx.y + Bx.h / 2), p2 = borderPoint(Bx, A.x + A.w / 2, A.y + A.h / 2);
        strokes.push({ kind: 'shape', shape: e.arrow ? 'arrow' : 'line', fill: false, color: '#6B665C', width: 1.6, points: (e.arrow ? arrowPoints(p1, p2, 1.6) : [p1, p2]).map((p) => p.map(r1)) });
        if (e.label) strokes.push(textStroke(e.label, (p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2 - 7, 10, '#6B665C'));
      }
      for (const b of boxes) {
        strokes.push({ kind: 'shape', shape: b.shape === 'text' ? 'rect' : b.shape, fill: b.fill, color: b.color, width: pen, points: outline(b.shape === 'text' ? 'rect' : b.shape, b.x, b.y, b.w, b.h).map((p) => p.map(r1)) });
        b.lines.forEach((l, i) => strokes.push(textStroke(l, b.x + b.w / 2, b.y + b.h / 2 + (i - (b.lines.length - 1) / 2) * 15, 12, '#1C1B18')));
      }
    }
    // Free drawing on a 0–100 grid, placed under or beside the diagram.
    const seen = new Set();
    const shapes = (Array.isArray(spec.shapes) ? spec.shapes : []).filter((s) => { if (!s || typeof s !== 'object') return false; const k = JSON.stringify(s); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 80);
    const lines = (Array.isArray(spec.lines) ? spec.lines : []).filter(Boolean).slice(0, 80);
    const texts = (Array.isArray(spec.texts) ? spec.texts : []).filter(Boolean).slice(0, 40);
    if (shapes.length || lines.length || texts.length) {
      const bb = bbox(strokes), ox = 0, oy = strokes.length ? bb.y + bb.h + 30 : 0;
      const sx = width / 100, sy = height / 100, g = (v) => clamp(num(v), -10, 110);
      for (const s of shapes) {
        const shape = shapeName(s.shape), col = colorOf(s.color);
        if (shape === 'line' || shape === 'arrow') { lines.push({ ...s, arrow: shape === 'arrow' }); continue; }
        if (shape === 'text') { texts.push(s); continue; }
        const x = ox + g(s.x) * sx, y = oy + g(s.y) * sy, w = Math.max(4, g(s.w ?? s.width ?? 10) * sx), h = Math.max(4, g(s.h ?? s.height ?? s.w ?? 10) * sy);
        strokes.push({ kind: 'shape', shape, fill: !!s.fill, color: col, width: pen, points: outline(shape, x, y, w, h).map((p) => p.map(r1)) });
        if (s.label) strokes.push(textStroke(s.label, x + w / 2, y + h / 2, 11, '#1C1B18'));
      }
      for (const l of lines) {
        const a = [ox + g(l.x1 ?? l.x) * sx, oy + g(l.y1 ?? l.y) * sy], b = [ox + g(l.x2 ?? (num(l.x) + num(l.w))) * sx, oy + g(l.y2 ?? (num(l.y) + num(l.h))) * sy];
        const arrow = l.arrow === true || shapeName(l.shape) === 'arrow';
        strokes.push({ kind: 'shape', shape: arrow ? 'arrow' : 'line', fill: false, color: colorOf(l.color), width: pen, points: (arrow ? arrowPoints(a, b, pen) : [a, b]).map((p) => p.map(r1)) });
        if (l.label) strokes.push(textStroke(l.label, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 8, 10, '#6B665C'));
      }
      for (const t of texts) strokes.push(textStroke(t.text ?? t.label ?? '', ox + g(t.x) * sx, oy + g(t.y) * sy, clamp(num(t.size) || 12, 8, 28), colorOf(t.color)));
    }
    return normalizeStrokes(strokes);
  }
  function bbox(strokes) {
    const pts = strokes.flatMap((s) => s.points || []);
    if (!pts.length) return { x: 0, y: 0, w: 0, h: 0 };
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys);
    return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  /** Moves strokes so they start at (pad, pad); returns the size they need. */
  function normalizeStrokes(strokes, pad = 8) {
    const b = bbox(strokes);
    const dx = pad - b.x, dy = pad - b.y;
    const out = strokes.map((s) => ({ ...s, points: s.points.map(([x, y]) => [r1(x + dx), r1(y + dy)]), ...(s.kind === 'text' ? { x: r1(s.x + dx), y: r1(s.y + dy) } : {}) }));
    return { strokes: out, width: Math.ceil(b.w + pad * 2), height: Math.ceil(b.h + pad * 2) };
  }
  /** Scales strokes (and text sizes) into a box, keeping proportions and centring. */
  function fitStrokes(strokes, srcW, srcH, boxW, boxH, maxScale = 1.6) {
    const k = Math.min(boxW / Math.max(1, srcW), boxH / Math.max(1, srcH), maxScale);
    const ox = (boxW - srcW * k) / 2, oy = (boxH - srcH * k) / 2;
    return strokes.map((s) => ({
      ...s, points: s.points.map(([x, y]) => [r1(ox + x * k), r1(oy + y * k)]),
      ...(s.kind === 'text' ? { x: r1(ox + s.x * k), y: r1(oy + s.y * k), size: r1(Math.max(6, s.size * k)) } : { width: r1(Math.max(1, (s.width || 2.2) * Math.min(1, Math.max(0.6, k)))) }),
    }));
  }

  return { colorOf, outline, arrowPoints, textStroke, layoutDiagram, sketchToStrokes, normalizeStrokes, fitStrokes, bbox };
});
