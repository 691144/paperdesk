const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../web/retrieve-core.js');

const docs = [
  { id: 'a', title: 'Trip to Crete', text: 'Flights booked for June. Hotel in Chania, rent a car.' },
  { id: 'b', title: 'Budget', text: 'Rent 900, food 400, transport 120. Review monthly.' },
  { id: 'c', title: 'Meeting notes', text: 'Discussed the launch plan with Maria. Follow up on pricing.' },
  { id: 'd', title: 'Ταξίδι στην Κρήτη', text: 'Πτήσεις για τον Ιούνιο. Ξενοδοχείο στα Χανιά.' },
];

test('tokens drop stop words, accents and short words', () => {
  assert.deepEqual(R.tokens('What is the Budget?'), ['budget']);
  assert.deepEqual(R.tokens('Ξενοδοχείο'), R.tokens('ξενοδοχειο'));
});

test('ranks the note that mentions the question terms first', () => {
  assert.equal(R.rank('how much is the rent', docs)[0].id, 'b');
  assert.equal(R.rank('hotel in Chania', docs)[0].id, 'a');
});

test('a prefix stem lets plural and singular match', () => {
  assert.equal(R.rank('meetings', docs)[0].id, 'c');
});

test('works in Greek, ignoring accents and final sigma', () => {
  assert.equal(R.rank('ξενοδοχειο χανια', docs)[0].id, 'd');
});

test('title words count for more than body words', () => {
  const r = R.rank('budget', [{ id: 'x', title: 'Other', text: 'budget budget' }, { id: 'y', title: 'Budget', text: '' }]);
  assert.equal(r[0].id, 'y');
});

test('nothing relevant gives an empty list, and k limits the result', () => {
  assert.deepEqual(R.rank('zzzz', docs), []);
  assert.deepEqual(R.rank('', docs), []);
  assert.equal(R.rank('the plan rent hotel', docs, 2).length, 2);
});

test('Greek stop words are dropped whatever their accents or final sigma', () => {
  assert.deepEqual(R.tokens('Ποιος είναι ο Γιώργος;'), ['γιωργο']);
  assert.deepEqual(R.tokens('ποιός ΠΟΙΟΣ πού είναι'), []);
});

test('fold lower-cases, drops accents and turns final sigma into sigma', () => {
  assert.equal(R.fold('Ταξίδι ΚΑΦΈΣ Café'), 'ταξιδι καφεσ cafe');
  assert.equal(R.fold('ς'), 'σ');
  assert.deepEqual(R.words('Hello, κόσμε!'), ['hello', 'κοσμε']);
});
