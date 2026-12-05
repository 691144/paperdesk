// Run with: node --test tests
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
