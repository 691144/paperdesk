/* PaperDesk AI helpers, part "chart": charts: numbers in any format, the chart spec, SVG drawing and CSV.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).chart = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const r1 = (v) => Math.round(v * 10) / 10;

  /* ------------------------------------------------------------ charts */
  const CHART_TYPES = ['bar', 'hbar', 'line', 'area', 'pie', 'doughnut'];
  const PALETTE = ['#2D55D9', '#E0692B', '#0B8F5A', '#B42318', '#8A4FD6', '#C99A06', '#0E8FA8', '#6B665C'];
  // Values are kept within ±1e15: bigger ones are almost certainly mistakes, and near
  // Number.MAX_VALUE the axis arithmetic overflows to Infinity.
  const NUM_MAX = 1e15;
  // Saved charts keep up to this much data; only drawing is limited further (DRAW_*).
  const MAX_ROWS = 1000, MAX_SERIES = 24, DRAW_ROWS = 60, DRAW_SERIES = 8;
  /**
   * A number from model output or a table cell: "1,200" and "1.234,56" (Greek and other
   * European formats), "1 234", "€850", "12 %", "−3". With both separators the last one is
   * the decimal point; a lone comma is a thousands separator only before groups of three
   * digits ("1,200"), otherwise a decimal comma ("950,5"); several dot groups ("1.234.567")
   * are thousands.
   */
  function num(v) {
    if (typeof v === 'number') return Number.isFinite(v) ? clamp(v, -NUM_MAX, NUM_MAX) : 0;
    const t = String(v ?? '').replace(/[−–]/g, '-').replace(/(\d)[\s'’  ](?=\d{3}(\D|$))/g, '$1');
    const m = t.match(/-?\d[\d.,]*/);
    if (!m) return 0;
    let s = m[0].replace(/[.,]+$/, '');
    const neg = s.startsWith('-'); if (neg) s = s.slice(1);
    const dot = s.lastIndexOf('.'), com = s.lastIndexOf(',');
    if (dot >= 0 && com >= 0) s = dot > com ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
    else if (com >= 0) s = /^\d{1,3}(,\d{3})+$/.test(s) ? s.replace(/,/g, '') : s.replace(/,/g, '.');
    else if (/^\d{1,3}(\.\d{3}){2,}$/.test(s)) s = s.replace(/\./g, '');
    const n = parseFloat(s);
    return Number.isFinite(n) ? clamp(neg ? -n : n, -NUM_MAX, NUM_MAX) : 0;
  }
  function normalizeChart(c) {
    c = c && typeof c === 'object' ? c : {};
    let labels = Array.isArray(c.labels) ? c.labels.map((l) => String(l ?? '')) : [];
    let series = Array.isArray(c.series) ? c.series : [];
    if (!series.length && Array.isArray(c.data)) {
      if (c.data.every((d) => d && typeof d === 'object' && !Array.isArray(d))) {
        labels = c.data.map((d) => String(d.label ?? d.name ?? d.x ?? d.category ?? ''));
        series = [{ name: c.unit || 'Value', values: c.data.map((d) => d.value ?? d.y ?? d.count ?? d.amount) }];
      } else series = [{ name: c.unit || 'Value', values: c.data }];
    }
    if (!series.length && Array.isArray(c.values)) series = [{ name: c.unit || 'Value', values: c.values }];
    series = series.filter((s) => s && Array.isArray(s.values ?? s.data)).slice(0, MAX_ROWS).map((s, i) => ({ name: String(s.name ?? s.label ?? `Series ${i + 1}`), values: (s.values ?? s.data).slice(0, MAX_ROWS).map(num) }));
    // Small models often write one series per category, each with a single value: make that one series.
    if (series.length > 1 && series.every((s) => s.values.length <= 1)) {
      if (labels.length !== series.length) labels = series.map((s) => s.name);
      series = [{ name: String(c.unit || 'Value'), values: series.map((s) => s.values[0] ?? 0) }];
    }
    series = series.slice(0, MAX_SERIES);
    const n = Math.min(MAX_ROWS, Math.max(labels.length, ...series.map((s) => s.values.length), 0));
    labels = Array.from({ length: n }, (_, i) => labels[i] || `${i + 1}`);
    for (const s of series) s.values = Array.from({ length: n }, (_, i) => s.values[i] ?? 0);
    const alias = { column: 'bar', columns: 'bar', bars: 'bar', horizontal: 'hbar', donut: 'doughnut', ring: 'doughnut', lines: 'line', area: 'area' };
    const t = String(c.type || '').toLowerCase();
    const type = CHART_TYPES.includes(t) ? t : alias[t] || (/pie/.test(t) ? 'pie' : /line|trend/.test(t) ? 'line' : 'bar');
    return { type, title: String(c.title || ''), unit: String(c.unit || ''), labels, series };
  }
  function niceStep(range, ticks = 4) {
    if (!(range > 0)) return 1;
    const raw = range / ticks, mag = 10 ** Math.floor(Math.log10(raw)), f = raw / mag;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
  }
  function fmtNum(v) {
    const a = Math.abs(v);
    if (a >= 1e9) return r1(v / 1e9) + 'B';
    if (a >= 1e6) return r1(v / 1e6) + 'M';
    if (a >= 1e4) return r1(v / 1e3) + 'k';
    if (a >= 1 || a === 0) return String(Math.round(v * 100) / 100);
    return String(Number(v.toPrecision(2)));   // small values: 0.05, 0.0012 (not "0")
  }
  const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

  /** An SVG chart. Text uses class "t" so the app can theme it; the colours inline keep exports readable. */
  function chartSvg(spec, { w = 320, h = 200 } = {}) {
    // A missing or broken size (a note without a width) falls back instead of drawing NaN.
    w = Number.isFinite(+w) && +w > 0 ? +w : 320; h = Number.isFinite(+h) && +h > 0 ? +h : 200;
    const full = normalizeChart(spec);
    const head = `<svg class="ai-chart" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="Inter, system-ui, sans-serif" font-size="10">`;
    if (!full.series.length || !full.labels.length) return `${head}<text class="t" x="${w / 2}" y="${h / 2}" text-anchor="middle" fill="#6B665C">No data yet</text></svg>`;
    // Big tables are kept whole in the note; only the first rows and series are drawn.
    const c = { ...full, labels: full.labels.slice(0, DRAW_ROWS), series: full.series.slice(0, DRAW_SERIES).map((s) => ({ ...s, values: s.values.slice(0, DRAW_ROWS) })) };
    const cut = full.labels.length > c.labels.length || full.series.length > c.series.length;
    const pie = c.type === 'pie' || c.type === 'doughnut';
    let out = cut ? `<text class="t" x="${w - 4}" y="${pie ? h - 3 : 10}" text-anchor="end" font-size="8.5" fill="#6B665C">Showing ${c.labels.length} of ${full.labels.length} rows${full.series.length > c.series.length ? `, ${c.series.length} of ${full.series.length} series` : ''}</text>` : '';
    const legend = c.series.length > 1 && !pie;
    if (pie) {
      const vals = c.series[0].values.map((v) => Math.max(0, v)), sum = vals.reduce((a, b) => a + b, 0), total = sum || 1;
      const side = w > h * 1.25, R = Math.max(10, Math.min(side ? h / 2 - 8 : w / 2 - 8, side ? w * 0.28 : (h - 16 * Math.min(vals.length, 6)) / 2 - 6));
      const cx = side ? R + 8 : w / 2, cy = side ? h / 2 : R + 8;
      let a0 = -Math.PI / 2;
      // Nothing above zero: an empty ring and the labels without percentages.
      if (!sum) out += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="#8888" stroke-width="1.5" stroke-dasharray="4 3"/>`;
      vals.forEach((v, i) => {
        const a1 = a0 + (v / total) * Math.PI * 2, col = PALETTE[i % PALETTE.length];
        if (v / total >= 0.9999) out += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${col}"/>`;
        else if (v > 0) {
          const large = a1 - a0 > Math.PI ? 1 : 0;
          out += `<path d="M${r1(cx)} ${r1(cy)}L${r1(cx + R * Math.cos(a0))} ${r1(cy + R * Math.sin(a0))}A${r1(R)} ${r1(R)} 0 ${large} 1 ${r1(cx + R * Math.cos(a1))} ${r1(cy + R * Math.sin(a1))}Z" fill="${col}" stroke="#fff" stroke-width="1"/>`;
        }
        a0 = a1;
      });
      if (c.type === 'doughnut' && sum) out += `<circle class="hole" cx="${cx}" cy="${cy}" r="${r1(R * 0.55)}" fill="#fff"/>`;
      const maxRows = side ? Math.floor((h - 8) / 15) : Math.floor((h - (cy + R + 8)) / 15);
      const lx = side ? cx + R + 14 : 10, ly0 = side ? Math.max(10, cy - (Math.min(vals.length, maxRows) * 15) / 2 + 6) : cy + R + 16;
      const cols = side ? 1 : 2, colW = side ? w - lx - 4 : (w - 20) / 2;
      vals.slice(0, maxRows * cols).forEach((v, i) => {
        const x = lx + (i % cols) * colW, y = ly0 + Math.floor(i / cols) * 15;
        out += `<rect x="${r1(x)}" y="${r1(y - 7)}" width="9" height="9" rx="2" fill="${PALETTE[i % PALETTE.length]}"/><text class="t" x="${r1(x + 13)}" y="${r1(y + 1)}" fill="#3A3833">${esc(trunc(c.labels[i], Math.max(6, Math.floor(colW / 6.2) - 6)))}${sum ? ` ${Math.round((v / total) * 100)}%` : ''}</text>`;
      });
      return head + out + '</svg>';
    }
    const all = c.series.flatMap((s) => s.values);
    let lo = Math.min(0, ...all), hi = Math.max(0, ...all);
    if (hi === lo) hi = lo + 1;
    const step = niceStep(hi - lo); lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const top = legend ? 22 : cut ? 18 : 8, horiz = c.type === 'hbar';
    const labW = horiz ? Math.min(w * 0.38, 8 + 6 * Math.max(...c.labels.map((l) => Math.min(l.length, 18)))) : 0;
    const yLabW = horiz ? 0 : 8 + 6 * Math.max(...[lo, hi, step].map((v) => fmtNum(v).length));
    const L = horiz ? labW : yLabW, R = w - 8, T = top, B = h - (horiz ? 16 : 20);
    const n = c.labels.length;
    if (legend) {
      let x = L;
      c.series.forEach((s, i) => { const t = trunc(s.name, 16); out += `<rect x="${r1(x)}" y="5" width="9" height="9" rx="2" fill="${PALETTE[i % PALETTE.length]}"/><text class="t" x="${r1(x + 13)}" y="13" fill="#3A3833">${esc(t)}</text>`; x += 22 + t.length * 6; });
    }
    // Grid and value axis
    // Counted steps (not v += step) so rounding errors cannot leave a tick at 1e-17 instead of 0.
    for (let k = 0, steps = Math.round((hi - lo) / step); k <= steps; k++) {
      let v = lo + k * step; if (Math.abs(v) < step * 1e-9) v = 0;
      if (horiz) { const x = L + ((v - lo) / (hi - lo)) * (R - L); out += `<line x1="${r1(x)}" y1="${T}" x2="${r1(x)}" y2="${B}" stroke="#8884" stroke-width="${v === 0 ? 1 : 0.5}"/><text class="t" x="${r1(x)}" y="${B + 12}" text-anchor="middle" fill="#6B665C">${fmtNum(v)}</text>`; }
      else { const y = B - ((v - lo) / (hi - lo)) * (B - T); out += `<line x1="${L}" y1="${r1(y)}" x2="${R}" y2="${r1(y)}" stroke="#8884" stroke-width="${v === 0 ? 1 : 0.5}"/><text class="t" x="${L - 4}" y="${r1(y + 3)}" text-anchor="end" fill="#6B665C">${fmtNum(v)}</text>`; }
    }
    const band = ((horiz ? B - T : R - L) / n);
    const every = Math.max(1, Math.ceil((horiz ? 13 : 6.2 * Math.min(10, Math.max(...c.labels.map((l) => l.length)))) / band));
    c.labels.forEach((l, i) => {
      if (i % every) return;
      if (horiz) out += `<text class="t" x="${L - 4}" y="${r1(T + band * (i + 0.5) + 3)}" text-anchor="end" fill="#3A3833">${esc(trunc(l, 18))}</text>`;
      else out += `<text class="t" x="${r1(L + band * (i + 0.5))}" y="${B + 13}" text-anchor="middle" fill="#3A3833">${esc(trunc(l, Math.max(4, Math.floor((band * every) / 6))))}</text>`;
    });
    const pos = (v) => (horiz ? L + ((v - lo) / (hi - lo)) * (R - L) : B - ((v - lo) / (hi - lo)) * (B - T));
    const zero = pos(0);
    if (c.type === 'bar' || c.type === 'hbar') {
      const k = c.series.length, gap = band * 0.18, bw = (band - gap * 2) / k;
      c.series.forEach((s, si) => s.values.forEach((v, i) => {
        const a = (horiz ? T : L) + band * i + gap + bw * si, p = pos(v);
        out += horiz ? `<rect x="${r1(Math.min(p, zero))}" y="${r1(a)}" width="${r1(Math.max(0.5, Math.abs(p - zero)))}" height="${r1(Math.max(1, bw - 1))}" rx="1.5" fill="${PALETTE[si % PALETTE.length]}"/>`
          : `<rect x="${r1(a)}" y="${r1(Math.min(p, zero))}" width="${r1(Math.max(1, bw - 1))}" height="${r1(Math.max(0.5, Math.abs(p - zero)))}" rx="1.5" fill="${PALETTE[si % PALETTE.length]}"/>`;
      }));
    } else {
      c.series.forEach((s, si) => {
        const col = PALETTE[si % PALETTE.length];
        const pts = s.values.map((v, i) => [L + band * (i + 0.5), pos(v)]);
        const d = pts.map((p, i) => `${i ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`).join('');
        if (c.type === 'area') out += `<path d="${d}L${r1(pts[pts.length - 1][0])} ${r1(zero)}L${r1(pts[0][0])} ${r1(zero)}Z" fill="${col}" fill-opacity=".18"/>`;
        out += `<path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
        if (n <= 24) out += pts.map((p) => `<circle cx="${r1(p[0])}" cy="${r1(p[1])}" r="2.4" fill="${col}"/>`).join('');
      });
    }
    return head + out + '</svg>';
  }
  /** Table text for editing: "Label, Series 1, Series 2" then one row per label. */
  function chartToCSV(spec) {
    const c = normalizeChart(spec);
    const cell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    return [['Label', ...c.series.map((s) => s.name)], ...c.labels.map((l, i) => [l, ...c.series.map((s) => s.values[i])])].map((r) => r.map(cell).join(', ')).join('\n');
  }
  /** The column separator for a whole table: tabs (pasted from a spreadsheet), else semicolons
      (European CSV, where the comma is the decimal point), else commas. Quoted text is ignored. */
  function csvSeparator(lines) {
    const count = { '\t': 0, ';': 0, ',': 0 };
    for (const l of lines) { let q = false; for (const ch of l) { if (ch === '"') q = !q; else if (!q && ch in count) count[ch]++; } }
    return count['\t'] ? '\t' : count[';'] ? ';' : ',';
  }
  function chartFromCSV(text, base = {}) {
    const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean), sep = csvSeparator(lines);
    const rows = lines.map((l) => {
      const out = []; let cur = '', q = false;
      for (let i = 0; i < l.length; i++) {
        const ch = l[i];
        if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true; else if (ch === sep) { out.push(cur.trim()); cur = ''; } else cur += ch;
      }
      out.push(cur.trim()); return out;
    });
    if (!rows.length) return normalizeChart({ ...base, labels: [], series: [] });
    // A value cell: a number with an optional currency or percent sign ("€850", "850 EUR", "12%").
    const isNum = (v) => /\d/.test(v) && /^[-−+]?[\d.,\s' ]+$/.test(String(v).replace(/[€$£¥₹%]|\b(EUR|USD|GBP|CHF)\b|ευρώ/gi, '').trim());
    // A first row is a header if it names its columns, or starts with a word like "Label" (series may be years).
    const headWord = /^(label|labels|category|categories|name|item|items|x|month|year|date|day|ετικέτα|κατηγορία|όνομα|μήνας|έτος)$/i;
    const header = rows.length > 1 && (headWord.test(rows[0][0]) || rows[0].slice(1).some((v) => v && !isNum(v))) ? rows.shift() : null;
    const k = Math.max(1, ...rows.map((r) => r.length - 1));
    const series = Array.from({ length: k }, (_, j) => ({ name: header?.[j + 1] || (k === 1 ? base.series?.[0]?.name || 'Value' : `Series ${j + 1}`), values: rows.map((r) => num(r[j + 1])) }));
    return normalizeChart({ ...base, labels: rows.map((r) => r[0]), series });
  }

  return { CHART_TYPES, PALETTE, num, normalizeChart, chartSvg, chartToCSV, chartFromCSV };
});
