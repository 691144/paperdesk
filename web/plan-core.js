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
  function addMonths(s, n, keepDay) {
    const d = parseIso(s); const day = keepDay || d.getDate();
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
  /**
   * What a person typed in the Repeat box → a repeat value, '' to stop repeating, or null when it makes no sense.
   * Accepts daily / weekly / monthly, "every day", "every week", "every month", "3", "3 days", "every 3 days",
   * and whatever repeatLabel shows ("Every 3 days").
   */
  function parseRepeatInput(text) {
    const v = String(text == null ? '' : text).trim().toLowerCase().replace(/\s+/g, ' ');
    if (!v || v === 'none' || v === 'never' || v === 'does not repeat') return '';
    const word = { day: 'daily', daily: 'daily', week: 'weekly', weekly: 'weekly', month: 'monthly', monthly: 'monthly' };
    const plain = v.replace(/^every /, '');
    if (word[plain]) return word[plain];
    const m = /^(?:every )?(\d+)(?: ?(days?|weeks?))?$/.exec(v);
    if (!m) return null;
    const n = +m[1] * (m[2] && m[2][0] === 'w' ? 7 : 1);
    if (n === 1) return 'daily';
    if (n === 7 && m[2] && m[2][0] === 'w') return 'weekly';
    return n >= 2 && n <= 3650 ? 'every:' + n : null;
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
  function nextDue(due, repeat, now = new Date(), keepDay) {
    const r = parseRepeat(repeat); if (!r) return due || null;
    const from = due || todayIso(now);
    return r.kind === 'months' ? addMonths(from, r.n, keepDay) : addDays(from, r.n);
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

  /** Sort order for due dates: soonest first, by time on the same day, undated last. For Array.sort. */
  function compareDue(a, b) {
    const x = (a.due || '9999-99-99') + ' ' + (a.dueTime || '99:99'), y = (b.due || '9999-99-99') + ' ' + (b.dueTime || '99:99');
    return x < y ? -1 : x > y ? 1 : 0;
  }
  /** Rank of a priority for sorting: high 0, medium 1, low 2, none 3. */
  const priorityRank = (p) => { const i = PRIORITIES.indexOf(p); return i < 0 ? PRIORITIES.length : i; };

  /** Recurring item: when it is ticked, it becomes open again on its next date. Returns true if it changed. */
  function advance(obj, now = new Date()) {
    if (!obj || !obj.done || !parseRepeat(obj.repeat)) return false;
    // A monthly item keeps its day of the month (Jan 31 -> Feb 28 -> Mar 31, not Mar 28).
    const monthly = parseRepeat(obj.repeat).kind === 'months';
    if (monthly && !obj.anchorDay && obj.due) obj.anchorDay = +obj.due.slice(8, 10);
    let next = nextDue(obj.due, obj.repeat, now, obj.anchorDay);
    // Ticked late: skip the dates that have already passed, so it does not come back overdue.
    const today = todayIso(now);
    for (let i = 0; next <= today && i < 400; i++) next = nextDue(next, obj.repeat, now, obj.anchorDay);
    obj.due = next;
    obj.done = false;
    // The next round starts clean: sub-items and checklist items are open again.
    for (const t of obj.tasks || []) { t.done = false; for (const x of t.sub || []) x.done = false; }
    for (const x of obj.sub || []) x.done = false;
    return true;
  }

  /* One set of due-date buckets for every view (Group by due date, the Filter, the Board's due lanes). */
  const DUE_BUCKETS = [['late', 'Overdue'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'This week'], ['later', 'Later'], ['', 'No date']];
  /** The bucket of a due date: late, today, tomorrow, week (within 7 days), later, or '' (no date). A done item is never late. */
  function dueBucket(due, done, now = new Date()) {
    if (!due) return '';
    const t = todayIso(now);
    if (due < t) return done ? 'later' : 'late';
    return due === t ? 'today' : due === addDays(t, 1) ? 'tomorrow' : due <= addDays(t, 7) ? 'week' : 'later';
  }
  /** The date a note gets when it is dropped into a bucket: null when that bucket cannot be chosen (Overdue). */
  function dueForBucket(key, current, now = new Date()) {
    const t = todayIso(now);
    if (key === 'today') return t;
    if (key === 'tomorrow') return addDays(t, 1);
    if (key === 'week') return current && dueBucket(current, false, now) === 'week' ? current : addDays(t, 2);
    if (key === 'later') return current && current > addDays(t, 7) ? current : addDays(t, 8);
    if (key === '') return '';
    return null;
  }

  /* The Calendar view: a board whose columns are days, weeks or months, plus columns for earlier, later and undated notes. */
  const mondayOf = (s) => { const d = parseIso(s); return addDays(s, -((d.getDay() + 6) % 7)); };
  /**
   * Columns for scale 'day' (7 days), 'week' (6 weeks) or 'month' (6 months), moved by `offset` pages from today.
   * Each: { key, start, end (exclusive), title, today } for a range; and { key: 'cal:before' | 'cal:after' | 'cal:none' }.
   */
  function calendarLanes(scale, offset = 0, now = new Date(), locale) {
    const t = todayIso(now);
    const lanes = [];
    const fmt = (s, o) => parseIso(s).toLocaleDateString(locale, o);
    if (scale === 'month') {
      const first = `${t.slice(0, 8)}01`;
      for (let i = 0; i < 6; i++) {
        const start = addMonths(first, offset * 6 + i), end = addMonths(first, offset * 6 + i + 1);
        const sameYear = start.slice(0, 4) === t.slice(0, 4);
        lanes.push({ start, end, today: t >= start && t < end, title: fmt(start, sameYear ? { month: 'long' } : { month: 'long', year: 'numeric' }) });
      }
    } else if (scale === 'week') {
      const mon = addDays(mondayOf(t), offset * 42);
      for (let i = 0; i < 6; i++) {
        const start = addDays(mon, i * 7), end = addDays(start, 7);
        const k = offset * 6 + i;
        const title = k === 0 ? 'This week' : k === 1 ? 'Next week' : `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(addDays(end, -1), { day: 'numeric', month: 'short' })}`;
        lanes.push({ start, end, today: t >= start && t < end, title });
      }
    } else {
      const first = addDays(t, offset * 7);
      for (let i = 0; i < 7; i++) {
        const start = addDays(first, i), end = addDays(start, 1);
        const title = start === t ? 'Today' : start === addDays(t, 1) ? 'Tomorrow' : fmt(start, { weekday: 'short', day: 'numeric', month: 'short' });
        lanes.push({ start, end, today: start === t, title });
      }
    }
    for (const l of lanes) l.key = 'cal:' + l.start;
    const from = lanes[0].start, to = lanes[lanes.length - 1].end;
    return [
      { key: 'cal:before', title: from <= t ? 'Overdue' : 'Earlier', before: from },
      ...lanes,
      { key: 'cal:after', title: 'Later', after: to },
      { key: 'cal:none', title: 'No date' },
    ];
  }
  /** The key of the column a due date falls in. A done note before the range is not shown as overdue: it goes to Earlier. */
  function calendarLaneOf(due, lanes) {
    if (!due) return 'cal:none';
    const first = lanes[1], last = lanes[lanes.length - 3];
    if (due < first.start) return 'cal:before';
    if (due >= last.end) return 'cal:after';
    return lanes.find((l) => l.start && due >= l.start && due < l.end).key;
  }
  /** The due date for a note dropped on a calendar column: kept when it is already inside it, else the column's first day. null: not allowed. */
  function dueForLane(key, current, lanes) {
    if (key === 'cal:none') return '';
    const l = lanes.find((x) => x.key === key);
    if (!l || !l.start) return null;
    return current && current >= l.start && current < l.end ? current : l.start;
  }

  return { DUE_BUCKETS, dueBucket, dueForBucket, calendarLanes, calendarLaneOf, dueForLane, mondayOf, PRIORITIES, PRIORITY_LABEL, priorityRank, compareDue, pad2, iso, parseIso, todayIso, addDays, addMonths, parseRepeat, parseRepeatInput, repeatLabel, nextDue, urgency, advance };
});
