// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../web/reminder-core.js');

const at = (y, m, d, h, mi) => new Date(y, m - 1, d, h, mi);

test('rings at its time on its date, once', () => {
  const meta = { time24: '09:30', dateIso: '2026-12-06', repeat: 'once' };
  assert.equal(R.dueKey(meta, '', at(2026, 12, 6, 9, 29)), null);
  assert.equal(R.dueKey(meta, '', at(2026, 12, 6, 9, 30)), '2026-12-06 09:30');
  assert.equal(R.dueKey({ ...meta, lastFiredKey: '2026-12-06 09:30' }, '', at(2026, 12, 6, 9, 31)), null);
  assert.equal(R.dueKey(meta, '', at(2026, 12, 7, 9, 30)), null, 'not on another day');
});

test('a missed reminder rings late, up to two hours', () => {
  const meta = { time24: '09:30', dateIso: '2026-12-06' };
  assert.equal(R.dueKey(meta, '', at(2026, 12, 6, 11, 30)), '2026-12-06 09:30');
  assert.equal(R.dueKey(meta, '', at(2026, 12, 6, 11, 31)), null);
});

test('late ringing crosses midnight, using local dates', () => {
  const meta = { time24: '23:50', dateIso: '2026-12-06' };
  assert.equal(R.dueKey(meta, '', at(2026, 12, 7, 0, 20)), '2026-12-06 23:50');
});

test('daily reminders ring every day; muted ones never', () => {
  const meta = { time24: '07:00', dateIso: '2026-12-01', repeat: 'daily', lastFiredKey: '2026-12-05 07:00' };
  assert.equal(R.dueKey(meta, '', at(2026, 12, 6, 7, 0)), '2026-12-06 07:00');
  assert.equal(R.dueKey({ ...meta, armed: false }, '', at(2026, 12, 6, 7, 0)), null);
});

test('time comes from time24, alarmTime or the title', () => {
  assert.equal(R.timeOf({ time24: '7:05' }), '07:05');
  assert.equal(R.timeOf({ alarmTime: 'Today 18:45' }), '18:45');
  assert.equal(R.timeOf({}, 'Call at 9:15'), '09:15');
  assert.equal(R.timeOf({}, 'no time'), '');
});

test('isPast compares on the local calendar', () => {
  assert.equal(R.isPast('2026-12-06', '09:00', at(2026, 12, 6, 9, 1)), true);
  assert.equal(R.isPast('2026-12-06', '10:00', at(2026, 12, 6, 9, 1)), false);
  assert.equal(R.isPast('', '08:00', at(2026, 12, 6, 9, 1)), true);
});
