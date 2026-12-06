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

  /** Short weekday names, Monday first, in the given locale (undefined = the device's language). */
  function weekdayNames(locale, style = 'short') {
    const f = new Intl.DateTimeFormat(locale, { weekday: style });
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 1 + i, 12)));   // 1 January 2024 was a Monday
  }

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

  /** Agenda buckets for dated, open items: overdue, today, tomorrow, the next six days, later. Empty buckets are dropped. */
  function agendaBuckets(items, now = new Date()) {
    const t = todayIso(now), tm = addDays(t, 1), wk = addDays(t, 7);
    const defs = [
      { key: 'late', title: 'Overdue' },
      { key: 'today', title: 'Today' },
      { key: 'tomorrow', title: 'Tomorrow' },
      { key: 'week', title: 'Next six days' },
      { key: 'later', title: 'Later' },
    ];
    const out = new Map(defs.map((d) => [d.key, { ...d, items: [] }]));
    for (const it of items) {
      if (!it.due || it.done) continue;
      const key = it.due < t ? 'late' : it.due === t ? 'today' : it.due === tm ? 'tomorrow' : it.due <= wk ? 'week' : 'later';
      out.get(key).items.push(it);
    }
    for (const b of out.values()) b.items.sort((a, c) => compareDue(a, c) || (a.title || '').localeCompare(c.title || ''));
    return defs.map((d) => out.get(d.key)).filter((b) => b.items.length);
  }

  /** Weeks of a month for a calendar grid: arrays of 7 ISO dates, Monday first. Cells outside the month are included. */
  function monthGrid(year, month) {
    const offset = (new Date(year, month, 1, 12).getDay() + 6) % 7;   // Monday = 0
    const days = new Date(year, month + 1, 0).getDate();
    const weeks = Math.ceil((offset + days) / 7);
    const start = new Date(year, month, 1 - offset, 12);
    const out = [];
    for (let w = 0; w < weeks; w++) {
      const row = [];
      for (let d = 0; d < 7; d++) { const c = new Date(start); c.setDate(start.getDate() + w * 7 + d); row.push(iso(c)); }
      out.push(row);
    }
    return out;
  }

  return { monthGrid, agendaBuckets, PRIORITIES, PRIORITY_LABEL, priorityRank, compareDue, weekdayNames, pad2, iso, parseIso, todayIso, addDays, addMonths, parseRepeat, parseRepeatInput, repeatLabel, nextDue, urgency, advance };
});
