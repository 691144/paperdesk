/* PaperDesk AI helpers, part "text": reading model output (thinking blocks, JSON, grammars), splitting and cleaning text, task lists and note packing.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).text = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  /* ------------------------------------------------------------ model output */
  /**
   * Removes reasoning blocks some models add before the answer. A block that is never
   * closed is dropped only when there is an answer before it; otherwise the text after
   * the tag is kept, so a model that forgets "</think>" does not lose its whole answer.
   * A lone "</think>" (the opening tag came from the chat template) drops what is before it.
   */
  function stripThink(s) {
    let t = String(s ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '');
    const close = t.search(/<\/think>/i);
    if (close >= 0 && !/<think>/i.test(t.slice(0, close))) t = t.slice(close + 8);
    const open = t.search(/<think>/i);
    if (open >= 0) { const before = t.slice(0, open).trim(); t = before || t.slice(open + 7); }
    return t.trim();
  }

  /**
   * Small JSON repairs that never touch the inside of strings: drops trailing commas
   * before } or ], and puts quotes around bare keys ({title: "x"}).
   */
  function repairJSON(t) {
    let out = '', inStr = false, escp = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (inStr) { out += c; if (escp) escp = false; else if (c === '\\') escp = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') { inStr = true; out += c; continue; }
      if (c === ',') { const m = /^\s*[}\]]/.exec(t.slice(i + 1, i + 40)); if (m) continue; }
      if (/[A-Za-z_]/.test(c) && /[{,]\s*$/.test(out)) {
        const m = /^[A-Za-z_]\w*(?=\s*:)/.exec(t.slice(i));
        if (m) { out += `"${m[0]}"`; i += m[0].length - 1; continue; }
      }
      out += c;
    }
    return out;
  }

  /** Reads JSON from model output: tolerates code fences, text around it, trailing commas and a cut-off end. */
  function parseJSON(text) {
    let s = stripThink(text).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    try { return JSON.parse(s); } catch { /* repair below */ }
    const start = s.search(/[[{]/);
    if (start < 0) return null;
    const scan = (t) => {
      const stack = []; let inStr = false, escp = false;
      for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (inStr) { if (escp) escp = false; else if (c === '\\') escp = true; else if (c === '"') inStr = false; continue; }
        if (c === '"') inStr = true;
        else if (c === '{' || c === '[') stack.push(c);
        else if (c === '}' || c === ']') { stack.pop(); if (!stack.length) return { end: i }; }
      }
      return { end: -1, inStr, stack };
    };
    const t0 = s.slice(start), first = scan(t0);
    const bodies = [];
    if (first.end >= 0) bodies.push(t0.slice(0, first.end + 1));
    else {
      // Cut off (ran out of tokens): close what is open, dropping a half-written key if needed.
      for (const t of [t0, t0.replace(/,\s*"[^"]*"\s*:\s*$/, ''), t0.replace(/,\s*"[^"]*$/, ''), t0.replace(/[,:]\s*$/, '')]) {
        const r = scan(t); if (r.end >= 0) continue;
        bodies.push(t + (r.inStr ? '"' : '') + r.stack.reverse().map((c) => (c === '{' ? '}' : ']')).join(''));
      }
    }
    for (const body of bodies) {
      const tries = [body, repairJSON(body)];
      for (const t of tries) { try { return JSON.parse(t); } catch { /* next */ } }
    }
    return null;
  }

  /**
   * A grammar (EBNF, as XGrammar/WebLLM read it) for compact JSON matching a small
   * JSON schema: objects (required properties first, then optional ones, in order),
   * arrays, strings, numbers, booleans and string enums. No whitespace is allowed, so
   * the model spends no tokens on indentation.
   */
  function schemaToGrammar(schema) {
    const rules = [], names = new Map();
    const lit = (s) => JSON.stringify(s);
    const rule = (base, body) => { let n = base, i = 2; while (names.has(n)) n = `${base}_${i++}`; names.set(n, true); rules.push(`${n} ::= ${body}`); return n; };
    function emit(s, base) {
      if (s.enum) return rule(base, s.enum.map((v) => lit(JSON.stringify(v))).join(' | '));
      if (s.type === 'string') return 'str';
      if (s.type === 'number' || s.type === 'integer') return 'num';
      if (s.type === 'boolean') return 'bool';
      if (s.type === 'array') {
        const it = emit(s.items || { type: 'string' }, `${base}_item`);
        // maxItems bounds runaway lists (and so the time a small model can spend).
        const min = Math.max(0, s.minItems || 0), max = s.maxItems || 0;
        const more = max ? `{${Math.max(0, min - 1)},${max - 1}}` : min > 1 ? `{${min - 1},}` : '*';
        return rule(base, min ? `"[" ${it} ("," ${it})${more} "]"` : `"[" (${it} ("," ${it})${more})? "]"`);
      }
      if (s.type === 'object') {
        const props = Object.entries(s.properties || {}), req = new Set(s.required || []);
        const parts = [...props.filter(([k]) => req.has(k)), ...props.filter(([k]) => !req.has(k))].map(([k, v]) => ({ k, r: emit(v, `${base}_${k.replace(/\W/g, '')}`), need: req.has(k) }));
        if (!parts.length) return rule(base, '"{}"');
        const first = parts[0];
        let body = `"{" ${lit(JSON.stringify(first.k) + ':')} ${first.r}`;
        if (!first.need) body = `"{" (${lit(JSON.stringify(first.k) + ':')} ${first.r})?`; // only optional properties: rare
        for (const p of parts.slice(1)) body += p.need ? ` "," ${lit(JSON.stringify(p.k) + ':')} ${p.r}` : ` ("," ${lit(JSON.stringify(p.k) + ':')} ${p.r})?`;
        return rule(base, `${body} "}"`);
      }
      return 'str';
    }
    const top = emit(schema, 'obj');
    return [`root ::= ${top}`, ...rules,
      'str ::= "\\"" ([^"\\\\\\x00-\\x1f] | "\\\\" ["\\\\/bfnrt] | "\\\\u" [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F] [0-9a-fA-F])* "\\""',
      'num ::= "-"? ("0" | [1-9] [0-9]*) ("." [0-9]+)? ([eE] [-+]? [0-9]+)?',
      'bool ::= "true" | "false"'].join('\n');
  }

  /**
   * Splits long text into parts of about `max` characters at line ends, or sentence ends
   * inside very long lines, so a small model reads one manageable part at a time.
   */
  function splitText(text, max = 2200) {
    const units = [];
    // Pieces no longer than max: sentence ends first, then spaces, then a hard cut.
    const pieces = (line) => line.split(/(?<=[.!?;…。])\s+/).flatMap((s) => {
      if (s.length <= max) return [s];
      const words = [];
      for (const w of s.split(/\s+/)) for (let i = 0; i < w.length; i += max) words.push(w.slice(i, i + max));
      return words;
    });
    for (const line of String(text ?? '').split('\n')) {
      if (line.length <= max) { units.push(line); continue; }
      let cur = '';
      for (const s of pieces(line)) { if (cur && (cur + ' ' + s).length > max) { units.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s; }
      if (cur) units.push(cur);
    }
    const out = []; let buf = [], size = 0;
    for (const u of units) { if (buf.length && size + 1 + u.length > max) { out.push(buf.join('\n')); buf = []; size = 0; } buf.push(u); size += u.length + 1; }
    if (buf.length) out.push(buf.join('\n'));
    return out.filter((p) => p.trim());
  }

  /** Plain-text cleanup: no reasoning, no wrapping quotes or code fences. */
  function cleanText(s) {
    let t = stripThink(s).replace(/^```[a-z]*\n?|```$/gi, '').trim();
    if (/^"[^"]*"$/.test(t) || /^“[^”]*”$/.test(t)) t = t.slice(1, -1);
    return t.trim();
  }

  const cleanTask = (t) => String(t ?? '').replace(/^\s*(?:[-*•–]|\d+[.)\]]|\[[ xX]?\])\s*(?:\[[ xX]?\]\s*)?/, '').trim();
  /** Cleaned lines without empty ones and without repeats (ignoring case). */
  function cleanTasks(list) {
    const seen = new Set();
    return (list || []).map(cleanTask).filter((t) => { const k = t.toLowerCase(); if (!t || seen.has(k)) return false; seen.add(k); return true; });
  }

  /**
   * Packs note texts into one prompt of at most `budget` characters, the best ones first
   * (higher score; ties keep the given order). items: [{ head, text, score }]; each note gets
   * at most `perNote` characters. Returns { text, used, total }: how many notes went in, of
   * how many that have text.
   */
  function packNotes(items, { budget = 4500, perNote = 1500 } = {}) {
    const list = (items || []).filter((x) => x && x.text && String(x.text).trim()).map((x, i) => ({ ...x, i }))
      .sort((a, b) => (b.score || 0) - (a.score || 0) || a.i - b.i);
    let text = '', used = 0;
    for (const x of list) {
      const t = String(x.text), body = t.length > perNote ? `${t.slice(0, perNote - 1)}…` : t;
      const add = `${x.head ? `${x.head}\n` : ''}${body}\n\n`;
      if (text.length + add.length > budget) continue;   // a shorter note further down may still fit
      text += add; used++;
    }
    return { text: text.trim(), used, total: list.length };
  }

  return { esc, stripThink, parseJSON, repairJSON, cleanText, schemaToGrammar, splitText, cleanTask, cleanTasks, packNotes };
});
