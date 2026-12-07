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

test('due buckets: overdue, today, tomorrow, this week, later, no date; a done item in the past is not overdue', () => {
  const now = at('2026-03-10');
  const b = (d, done) => P.dueBucket(d, done, now);
  assert.equal(b('2026-03-08'), 'late');
  assert.equal(b('2026-03-08', true), 'later');
  assert.equal(b('2026-03-10'), 'today');
  assert.equal(b('2026-03-11'), 'tomorrow');
  assert.equal(b('2026-03-17'), 'week');
  assert.equal(b('2026-03-18'), 'later');
  assert.equal(b(''), '');
  assert.deepEqual(P.DUE_BUCKETS.map((x) => x[0]), ['late', 'today', 'tomorrow', 'week', 'later', '']);
});

test('dropping into a due bucket picks a date inside it, keeps one already inside, and refuses Overdue', () => {
  const now = at('2026-03-10');
  assert.equal(P.dueForBucket('today', '', now), '2026-03-10');
  assert.equal(P.dueForBucket('tomorrow', '2026-04-01', now), '2026-03-11');
  assert.equal(P.dueForBucket('week', '2026-03-14', now), '2026-03-14');
  assert.equal(P.dueForBucket('week', '', now), '2026-03-12');
  assert.equal(P.dueForBucket('later', '2026-04-01', now), '2026-04-01');
  assert.equal(P.dueForBucket('later', '2026-03-12', now), '2026-03-18');
  assert.equal(P.dueForBucket('', '2026-03-12', now), '');
  assert.equal(P.dueForBucket('late', '2026-03-12', now), null);
});

test('mondayOf: the Monday of the week', () => {
  assert.equal(P.mondayOf('2026-03-15'), '2026-03-09');   // a Sunday
  assert.equal(P.mondayOf('2026-03-09'), '2026-03-09');
  assert.equal(P.mondayOf('2027-01-01'), '2026-12-28');
});

test('calendar lanes by day: Overdue, seven days from today, Later, No date; the next page starts a week on', () => {
  const now = at('2026-03-10');
  const l = P.calendarLanes('day', 0, now, 'en-GB');
  assert.equal(l.length, 10);
  assert.deepEqual([l[0].key, l[0].title, l[0].before], ['cal:before', 'Overdue', '2026-03-10']);
  assert.deepEqual([l[1].key, l[1].title, l[1].today], ['cal:2026-03-10', 'Today', true]);
  assert.equal(l[2].title, 'Tomorrow');
  assert.deepEqual([l[7].start, l[7].end], ['2026-03-16', '2026-03-17']);
  assert.deepEqual([l[8].key, l[8].after], ['cal:after', '2026-03-17']);
  assert.equal(l[9].key, 'cal:none');
  const next = P.calendarLanes('day', 1, now, 'en-GB');
  assert.equal(next[1].start, '2026-03-17');
  assert.equal(next[0].title, 'Earlier');   // the page no longer starts today: nothing before it is "overdue" by position
});

test('calendar lanes by week and by month', () => {
  const now = at('2026-03-10');
  const w = P.calendarLanes('week', 0, now, 'en-GB');
  assert.equal(w.length, 9);
  assert.deepEqual([w[1].start, w[1].end, w[1].title, w[1].today], ['2026-03-09', '2026-03-16', 'This week', true]);
  assert.equal(w[2].title, 'Next week');
  assert.equal(w[3].title, '23 Mar – 29 Mar');
  assert.equal(P.calendarLanes('week', -1, now, 'en-GB')[1].start, '2026-01-26');
  const m = P.calendarLanes('month', 0, now, 'en-GB');
  assert.deepEqual([m[1].start, m[1].end, m[1].title, m[1].today], ['2026-03-01', '2026-04-01', 'March', true]);
  assert.equal(m[6].start, '2026-08-01');
  const m2 = P.calendarLanes('month', 1, now, 'en-GB');
  assert.equal(m2[1].start, '2026-09-01');
  assert.equal(m2[5].title, 'January 2027');   // another year shows the year
});

test('which calendar lane a date falls in, and the date a drop gives', () => {
  const now = at('2026-03-10');
  const d = P.calendarLanes('day', 0, now, 'en-GB');
  assert.equal(P.calendarLaneOf('', d), 'cal:none');
  assert.equal(P.calendarLaneOf('2026-03-01', d), 'cal:before');
  assert.equal(P.calendarLaneOf('2026-03-12', d), 'cal:2026-03-12');
  assert.equal(P.calendarLaneOf('2026-03-17', d), 'cal:after');
  const w = P.calendarLanes('week', 0, now, 'en-GB');
  assert.equal(P.calendarLaneOf('2026-03-15', w), 'cal:2026-03-09');
  assert.equal(P.dueForLane('cal:2026-03-16', '2026-03-18', w), '2026-03-18');   // already in that week: kept
  assert.equal(P.dueForLane('cal:2026-03-16', '2026-03-01', w), '2026-03-16');   // else the first day
  assert.equal(P.dueForLane('cal:none', '2026-03-01', w), '');
  assert.equal(P.dueForLane('cal:before', '', w), null);
  assert.equal(P.dueForLane('cal:after', '', w), null);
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
