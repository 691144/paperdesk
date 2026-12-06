// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../web/plan-core.js');

const at = (s) => new Date(s + 'T09:00:00');

test('daily, weekly and every-N repeats add days', () => {
  assert.equal(P.nextDue('2026-03-10', 'daily'), '2026-03-11');
  assert.equal(P.nextDue('2026-03-10', 'weekly'), '2026-03-17');
  assert.equal(P.nextDue('2026-03-10', 'every:3'), '2026-03-13');
});

test('monthly keeps the day, and clamps to the end of a short month', () => {
  assert.equal(P.nextDue('2026-01-15', 'monthly'), '2026-02-15');
  assert.equal(P.nextDue('2026-01-31', 'monthly'), '2026-02-28');
  assert.equal(P.nextDue('2028-01-31', 'monthly'), '2028-02-29');
  assert.equal(P.nextDue('2026-12-10', 'monthly'), '2027-01-10');
});

test('a repeat without a due date starts from today', () => {
  assert.equal(P.nextDue(null, 'daily', at('2026-05-04')), '2026-05-05');
});

test('invalid repeats are ignored', () => {
  assert.equal(P.parseRepeat('every:1'), null);
  assert.equal(P.parseRepeat('hourly'), null);
  assert.equal(P.nextDue('2026-03-10', 'hourly'), '2026-03-10');
});

test('advance reopens a ticked recurring item on its next date, and leaves others alone', () => {
  const item = { title: 'Water plants', done: true, due: '2026-03-10', repeat: 'weekly' };
  assert.equal(P.advance(item, at('2026-03-10')), true);
  assert.deepEqual(item, { title: 'Water plants', done: false, due: '2026-03-17', repeat: 'weekly' });
  assert.equal(P.advance({ done: true, due: '2026-03-10' }), false);
  assert.equal(P.advance({ done: false, due: '2026-03-10', repeat: 'daily' }), false);
});

test('urgency buckets: late, today, soon (within two days), later; done or undated have none', () => {
  const now = at('2026-03-10');
  assert.equal(P.urgency('2026-03-09', false, now), 'late');
  assert.equal(P.urgency('2026-03-10', false, now), 'today');
  assert.equal(P.urgency('2026-03-11', false, now), 'soon');
  assert.equal(P.urgency('2026-03-12', false, now), 'soon');
  assert.equal(P.urgency('2026-03-13', false, now), 'later');
  assert.equal(P.urgency('2026-03-09', true, now), '');
  assert.equal(P.urgency(null, false, now), '');
});

test('addDays crosses month and year ends', () => {
  assert.equal(P.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(P.addDays('2026-03-01', -1), '2026-02-28');
});

test('agenda buckets: overdue, today, tomorrow, next six days, later; done and undated items are left out', () => {
  const now = at('2026-03-10');
  const items = [
    { title: 'late', due: '2026-03-08' },
    { title: 'today-b', due: '2026-03-10', dueTime: '17:00' },
    { title: 'today-a', due: '2026-03-10', dueTime: '09:00' },
    { title: 'tmr', due: '2026-03-11' },
    { title: 'week', due: '2026-03-16' },
    { title: 'later', due: '2026-03-18' },
    { title: 'done', due: '2026-03-10', done: true },
    { title: 'nodate' },
  ];
  const b = P.agendaBuckets(items, now);
  assert.deepEqual(b.map((x) => x.key), ['late', 'today', 'tomorrow', 'week', 'later']);
  assert.deepEqual(b[1].items.map((x) => x.title), ['today-a', 'today-b']);
  assert.deepEqual(P.agendaBuckets([{ title: 'x', due: '2026-03-10', done: true }], now), []);
});

test('month grid: Monday-first weeks that cover the whole month', () => {
  const g = P.monthGrid(2026, 2); // March 2026 starts on a Sunday
  assert.equal(g[0][0], '2026-02-23');   // the Monday before
  assert.equal(g[0][6], '2026-03-01');   // Sunday
  const last = g[g.length - 1];
  assert.ok(last.includes('2026-03-31'));
  assert.ok(g.every((w) => w.length === 7));
  assert.equal(P.monthGrid(2026, 1)[0][0], '2026-01-26'); // February 2026 starts on a Sunday too
  assert.equal(P.monthGrid(2027, 1).length, 4);            // February 2027 fits in four weeks from Monday 1 Feb
});

test('a monthly item keeps its day of the month, and a late tick skips dates that have passed', () => {
  const P = require('../web/plan-core.js');
  const o = { due: '2026-01-31', repeat: 'monthly', done: true, tasks: [{ title: 'a', done: true }] };
  P.advance(o, new Date(2026, 0, 31, 12));
  assert.equal(o.due, '2026-02-28');
  o.done = true; P.advance(o, new Date(2026, 1, 28, 12));
  assert.equal(o.due, '2026-03-31');
  assert.equal(o.tasks[0].done, false, 'checklist items start open again');
  const late = { due: '2026-01-01', repeat: 'daily', done: true };
  P.advance(late, new Date(2026, 0, 11, 12));
  assert.equal(late.due, '2026-01-12', 'ticked ten days late: next is tomorrow, not still overdue');
});

test('repeat input: words, numbers and the label the dialog shows', () => {
  const R = P.parseRepeatInput;
  assert.equal(R('daily'), 'daily');
  assert.equal(R('Every day'), 'daily');
  assert.equal(R('weekly'), 'weekly');
  assert.equal(R('every week'), 'weekly');
  assert.equal(R('Monthly'), 'monthly');
  assert.equal(R('3'), 'every:3');
  assert.equal(R('3 days'), 'every:3');
  assert.equal(R('Every 3 days'), 'every:3');
  assert.equal(R(P.repeatLabel('every:10')), 'every:10');
  assert.equal(R('every 2 weeks'), 'every:14');
  assert.equal(R('1'), 'daily');
  assert.equal(R(''), '');
  assert.equal(R('never'), '');
  assert.equal(R('0'), null);
  assert.equal(R('sometimes'), null);
});

test('compareDue puts the soonest first, then by time, undated last; priorityRank orders high to none', () => {
  const list = [{ due: '2026-03-02' }, {}, { due: '2026-03-01', dueTime: '10:00' }, { due: '2026-03-01' }, { due: '2026-03-01', dueTime: '08:00' }];
  assert.deepEqual(list.sort(P.compareDue).map((x) => (x.due || '-') + (x.dueTime || '')), ['2026-03-0108:00', '2026-03-0110:00', '2026-03-01', '2026-03-02', '-']);
  assert.deepEqual(['low', undefined, 'high', 'medium'].sort((a, b) => P.priorityRank(a) - P.priorityRank(b)), ['high', 'medium', 'low', undefined]);
});

test('weekday names start on Monday and follow the locale', () => {
  assert.equal(P.weekdayNames('en-GB')[0], 'Mon');
  assert.equal(P.weekdayNames('en-GB')[6], 'Sun');
  assert.equal(P.weekdayNames('el-GR').length, 7);
});
