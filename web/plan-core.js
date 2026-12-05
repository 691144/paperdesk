/* PaperDesk planning rules — priority, repeats and due-date urgency, with no DOM code,
 * so the same rules run in the browser and in Node tests.
 *
 * A note or checklist item may carry:
 *   priority: 'high' | 'medium' | 'low'
 *   repeat:   'daily' | 'weekly' | 'monthly' | 'every:N'   (N days, N >= 2)
 *   due:      'YYYY-MM-DD'
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDPlanCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PRIORITIES = ['high', 'medium', 'low'];
  const PRIORITY_LABEL = { high: 'High', medium: 'Medium', low: 'Low' };
  const pad2 = (v) => String(v).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseIso = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); };

  function todayIso(now = new Date()) { return iso(now); }
  function addDays(s, n) { const d = parseIso(s); d.setDate(d.getDate() + n); return iso(d); }
  /** Adds months, keeping the day when the month is long enough (Jan 31 + 1 month = Feb 28/29). */
  function addMonths(s, n) {
    const d = parseIso(s); const day = d.getDate();
    d.setDate(1); d.setMonth(d.getMonth() + n);
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return iso(d);
  }

  /** Parses a repeat value; returns { kind, n } or null. */
  function parseRepeat(s) {
    if (s === 'daily') return { kind: 'days', n: 1 };
    if (s === 'weekly') return { kind: 'days', n: 7 };
    if (s === 'monthly') return { kind: 'months', n: 1 };
    const m = /^every:(\d+)$/.exec(String(s || ''));
    if (m && +m[1] >= 2) return { kind: 'days', n: +m[1] };
    return null;
  }
  function repeatLabel(s) {
    const r = parseRepeat(s);
    if (!r) return 'Does not repeat';
    if (r.kind === 'months') return 'Monthly';
    if (s === 'daily') return 'Daily';
    if (s === 'weekly') return 'Weekly';
    return `Every ${r.n} days`;
  }

  /** The next due date after `due` (or today when there is none). */
  function nextDue(due, repeat, now = new Date()) {
    const r = parseRepeat(repeat); if (!r) return due || null;
    const from = due || todayIso(now);
    return r.kind === 'months' ? addMonths(from, r.n) : addDays(from, r.n);
  }

  /** Urgency of a due date: 'late' | 'today' | 'soon' (tomorrow or the day after) | 'later' | '' (no date or done). */
  function urgency(due, done, now = new Date()) {
    if (!due || done) return '';
    const t = todayIso(now);
    if (due < t) return 'late';
    if (due === t) return 'today';
    if (due <= addDays(t, 2)) return 'soon';
    return 'later';
  }

  /** Recurring item: when it is ticked, it becomes open again on its next date. Returns true if it changed. */
  function advance(obj, now = new Date()) {
    if (!obj || !obj.done || !parseRepeat(obj.repeat)) return false;
    obj.due = nextDue(obj.due, obj.repeat, now);
    obj.done = false;
    return true;
  }

  return { PRIORITIES, PRIORITY_LABEL, todayIso, addDays, addMonths, parseRepeat, repeatLabel, nextDue, urgency, advance };
});
