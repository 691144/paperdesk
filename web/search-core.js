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
 *   due:       today | tomorrow | overdue | week | none | any | <7d | >3d | YYYY-MM-DD
 *   is:        done | open | late | recurring
 *   has:       due | tags | priority | link | audio | image | tasks
 * Values with spaces go in quotes: tag:"my tag". Anything else is ordinary text.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDSearchCore = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const OPS = new Set(['type', 'tag', 'desk', 'col', 'priority', 'due', 'is', 'has']);
  const plan = () => (typeof module === 'object' && module.exports ? require('./plan-core.js') : root.PDPlanCore);

  /** "meeting tag:work -is:done" → { text: 'meeting', ops: [{key, val, neg}] } */
  function parse(input) {
    const ops = []; const text = [];
    const re = /(-?)([a-z]+):(?:"([^"]*)"|(\S*))|"([^"]*)"|(\S+)/gi;
    let m;
    while ((m = re.exec(String(input || '')))) {
      if (m[2] && OPS.has(m[2].toLowerCase())) {
        const val = (m[3] !== undefined ? m[3] : m[4] || '').trim();
        if (val) ops.push({ key: m[2].toLowerCase(), val: val.toLowerCase(), neg: m[1] === '-' });
        // "tag:" with nothing after it yet: still typing, so it filters nothing
      } else text.push(m[5] !== undefined ? m[5] : m[0]);
    }
    return { text: text.join(' '), ops };
  }

  function dueTest(val, n, now) {
    const P = plan(); const t = P.todayIso(now);
    if (val === 'any') return !!n.due;
    if (val === 'none') return !n.due;
    if (!n.due) return false;
    if (val === 'today') return n.due === t;
    if (val === 'tomorrow') return n.due === P.addDays(t, 1);
    if (val === 'overdue') return n.due < t && !n.done;
    if (val === 'week') return n.due >= t && n.due <= P.addDays(t, 7);
    const rel = /^([<>])(\d+)d$/.exec(val);
    if (rel) { const lim = P.addDays(t, +rel[2]); return rel[1] === '<' ? n.due <= lim && n.due >= t : n.due > lim; }
    return n.due === val;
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
        if (op.val === 'late') return !!n.due && !n.done && n.due < plan().todayIso(now);
        if (op.val === 'recurring') return !!n.repeat || (n.tasks || []).some((t) => t.repeat);
        return false;
      case 'has':
        if (op.val === 'due') return !!n.due || (n.tasks || []).some((t) => t.due);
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

  return { parse, matches, OPS: [...OPS] };
});
