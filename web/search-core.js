/* PaperDesk search operators — turns a search box entry like
 *     meeting tag:work due:<7d -is:done type:checklist
 * into free text plus filters. No DOM code, so it runs in the browser and in Node tests.
 *
 * Operators (prefix any with - to exclude):
 *   type:      note type, by id or label (type:checklist, type:voice)
 *   tag:       a note tag or a checklist item tag
 *   desk:      part of the desk name
 *   col:       part of the Kanban column name (col:inbox for notes in no column)
 *   priority:  high | medium | low
 *   due:       today | tomorrow | overdue | week (today to 7 days ahead, as in the Agenda) | none | any | <7d | >3d | YYYY-MM-DD
 *              A note matches when it, or one of its open checklist items, has a matching date.
 *              Dates only count while the note or item is open (not done); any and none only ask
 *              whether there is a date at all. <7d is the next 7 days counting today; >3d is later than 3 days from now.
 *   is:        done | open | late | recurring   (late also looks at checklist items)
 *   has:       due | tags | priority | link | audio | image | tasks
 * Values with spaces go in quotes: tag:"my tag". An operator whose value is still being typed
 * (tag: or tag:"my t) filters nothing yet.
 *
 * Free text: every word must appear somewhere in the note (in any order), ignoring case and accents,
 * so "ταξιδι" finds "Ταξίδι" and "meeting maria" finds "meeting with Maria". "an exact phrase" in quotes
 * must appear as written (still ignoring case and accents), and -word leaves out notes that contain it.
 * Words are folded by retrieve-core.js, the same way "Ask my notes" reads them.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDSearchCore = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const OPS = new Set(['type', 'tag', 'desk', 'col', 'priority', 'due', 'is', 'has']);
  const node = typeof module === 'object' && module.exports;
  // Looked up when needed: in the browser these cores load one after another.
  const plan = () => (node ? require('./plan-core.js') : root.PDPlanCore);
  const fold = (s) => (node ? require('./retrieve-core.js') : root.PDRetrieve).fold(s);

  /**
   * "meeting tag:work -is:done" → { text: 'meeting', words: [{ w: 'meeting', neg: false }], ops: [{key, val, neg}] }
   * text is the free text as typed (without operators); words is the same text split for matching, already folded.
   */
  function parse(input) {
    const ops = []; const text = []; const words = [];
    // 1-2: operator; 3: quoted value, 4: its closing quote; 5: plain value | 6: minus, 7: quoted phrase, 8: closing quote | 9: a word
    const re = /(-?)([a-z]+):(?:"([^"]*)("?)|(\S*))|(-?)"([^"]*)("?)|(\S+)/gi;
    let m;
    while ((m = re.exec(String(input || '')))) {
      if (m[2] && OPS.has(m[2].toLowerCase())) {
        // A quote that is not closed yet is still being typed, like "tag:" with nothing after it: it filters nothing.
        if (m[3] !== undefined && !m[4]) continue;
        const val = (m[3] !== undefined ? m[3] : m[5] || '').trim();
        if (val) ops.push({ key: m[2].toLowerCase(), val: val.toLowerCase(), neg: m[1] === '-' });
        continue;
      }
      if (m[7] !== undefined) {
        text.push(m[7]);
        const w = fold(m[7]).replace(/\s+/g, ' ').trim();
        if (w) words.push({ w, neg: m[6] === '-' });
        continue;
      }
      text.push(m[0]);
      const neg = m[0].length > 1 && m[0][0] === '-';
      const w = fold(neg ? m[0].slice(1) : m[0]);
      if (w) words.push({ w, neg });
    }
    return { text: text.join(' '), words, ops };
  }

  /** Does a text contain every word (and none of the -words)? words come from parse(). */
  function textMatches(words, text) {
    if (!words || !words.length) return true;
    const hay = fold(text).replace(/\s+/g, ' ');
    return words.every((x) => hay.includes(x.w) !== x.neg);
  }

  /** The dates a note answers to: its own (while open) and its open checklist items'. */
  function openDates(n) {
    const out = [];
    if (n.due && !n.done) out.push(n.due);
    for (const t of n.tasks || []) if (t && t.due && !t.done) out.push(t.due);
    return out;
  }
  const anyDate = (n) => !!n.due || (n.tasks || []).some((t) => t && t.due);

  function dueTest(val, n, now) {
    const P = plan(); const t = P.todayIso(now);
    if (val === 'any') return anyDate(n);
    if (val === 'none') return !anyDate(n);
    const dates = openDates(n);
    if (!dates.length) return false;
    let ok;
    if (val === 'today') ok = (d) => d === t;
    else if (val === 'tomorrow') { const tm = P.addDays(t, 1); ok = (d) => d === tm; }
    else if (val === 'overdue') ok = (d) => d < t;
    else if (val === 'week') { const end = P.addDays(t, 7); ok = (d) => d >= t && d <= end; }   // the Filter's "This week": today and the next seven days
    else {
      const rel = /^([<>])(\d+)d$/.exec(val);
      if (rel) {
        const lim = P.addDays(t, +rel[2]);
        // <7d: today and the 6 days after it (7 days); >3d: more than 3 days away.
        ok = rel[1] === '<' ? (d) => d >= t && d < lim : (d) => d > lim;
      } else ok = (d) => d === val;
    }
    return dates.some(ok);
  }

  /**
   * Does a note pass one operator? ctx supplies what the note cannot know about itself:
   * { typeLabel(n), deskTitle(n), colTitle(n), itemTags(n) }.
   */
  function test(op, n, ctx, now) {
    const has = (s) => String(s || '').toLowerCase().includes(op.val);
    switch (op.key) {
      case 'type': return n.type.toLowerCase() === op.val || has(ctx.typeLabel?.(n));
      case 'tag': { const all = [...(n.tags || []), ...(ctx.itemTags?.(n) || [])].map((x) => String(x).toLowerCase()); return all.some((x) => x === op.val.replace(/^#/, '')); }
      case 'desk': return has(ctx.deskTitle?.(n));
      case 'col': { const c = ctx.colTitle?.(n); return op.val === 'inbox' ? !c : has(c); }
      case 'priority': return (n.priority || '') === op.val;
      case 'due': return dueTest(op.val, n, now);
      case 'is':
        if (op.val === 'done') return !!n.done;
        if (op.val === 'open') return !n.done;
        if (op.val === 'late') return dueTest('overdue', n, now);
        if (op.val === 'recurring') return !!n.repeat || (n.tasks || []).some((t) => t.repeat);
        return false;
      case 'has':
        if (op.val === 'due') return anyDate(n);
        if (op.val === 'tags') return (n.tags || []).length > 0 || (ctx.itemTags?.(n) || []).length > 0;
        if (op.val === 'priority') return !!n.priority;
        if (op.val === 'link') return !!n.url && /^https?:/i.test(n.url);
        if (op.val === 'audio') return n.type === 'audio' || n.type === 'voice';
        if (op.val === 'image') return n.type === 'screenClip' || /^image/i.test(n.meta?.mimeType || '') || n.meta?.docKind === 'image';
        if (op.val === 'tasks') return (n.tasks || []).length > 0;
        return false;
      default: return true;
    }
  }

  /** A note matches when it passes every operator (negated ones must fail). */
  function matches(ops, n, ctx, now = new Date()) {
    return ops.every((op) => test(op, n, ctx, now) !== op.neg);
  }

  return { parse, matches, textMatches, OPS: [...OPS] };
});
