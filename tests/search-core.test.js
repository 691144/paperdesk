// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../web/search-core.js');

const at = (s) => new Date(s + 'T09:00:00');
const now = at('2026-03-10');
const ctx = {
  typeLabel: (n) => ({ text: 'Text', checklist: 'Checklist', voice: 'Voice memo' })[n.type] || n.type,
  deskTitle: (n) => n._desk || 'Main desk',
  colTitle: (n) => n._col || '',
  itemTags: (n) => (n.tasks || []).flatMap((t) => t.tags || []),
};
const note = (o) => ({ type: 'text', title: 'x', body: '', badges: [], tasks: [], ...o });
const pass = (q, n) => { const p = S.parse(q); return S.matches(p.ops, n, ctx, now); };

test('parse splits operators from free text, with quotes and negation', () => {
  assert.deepEqual(S.parse('meeting tag:work -is:done'), { text: 'meeting', words: [{ w: 'meeting', neg: false }], ops: [{ key: 'tag', val: 'work', neg: false }, { key: 'is', val: 'done', neg: true }] });
  assert.deepEqual(S.parse('tag:"my tag" "exact phrase"').ops, [{ key: 'tag', val: 'my tag', neg: false }]);
  assert.equal(S.parse('tag:"my tag" "exact phrase"').text, 'exact phrase');
});

test('unknown operators, links and half-typed operators stay as text', () => {
  assert.equal(S.parse('https://example.com note').text, 'https://example.com note');
  assert.equal(S.parse('foo:bar').text, 'foo:bar');
  assert.deepEqual(S.parse('tag:').ops, []);
  assert.equal(S.parse('tag: foo').text, 'foo');
});

test('type, tag (including checklist item tags), desk and column', () => {
  assert.ok(pass('type:checklist', note({ type: 'checklist' })));
  assert.ok(pass('type:voice', note({ type: 'voice' })));
  assert.ok(!pass('type:voice', note({ type: 'text' })));
  assert.ok(pass('tag:home', note({ tags: ['Home'] })));
  assert.ok(pass('tag:#home', note({ tags: ['home'] })));
  assert.ok(pass('tag:errand', note({ type: 'checklist', tasks: [{ title: 'a', tags: ['errand'] }] })));
  assert.ok(pass('desk:scratch', note({ _desk: 'Side scratchpad' })));
  assert.ok(pass('col:doing', note({ _col: 'Doing now' })));
  assert.ok(pass('col:inbox', note({})));
  assert.ok(!pass('col:inbox', note({ _col: 'Todo' })));
});

test('due: today, tomorrow, overdue, week, none, relative and exact dates', () => {
  const d = (s, o = {}) => note({ due: s, ...o });
  assert.ok(pass('due:today', d('2026-03-10')));
  assert.ok(pass('due:tomorrow', d('2026-03-11')));
  assert.ok(pass('due:overdue', d('2026-03-09')));
  assert.ok(!pass('due:overdue', d('2026-03-09', { done: true })));
  assert.ok(pass('due:week', d('2026-03-17')));
  assert.ok(!pass('due:week', d('2026-03-18')));
  assert.ok(pass('due:<7d', d('2026-03-14')));
  assert.ok(!pass('due:<7d', d('2026-03-09')));
  assert.ok(pass('due:>3d', d('2026-03-20')));
  assert.ok(pass('due:none', note({})));
  assert.ok(pass('due:any', d('2026-01-01')));
  assert.ok(pass('due:2026-03-12', d('2026-03-12')));
});

test('is:, has: and priority:', () => {
  assert.ok(pass('is:done', note({ done: true })));
  assert.ok(pass('is:open', note({})));
  assert.ok(pass('is:late', note({ due: '2026-03-01' })));
  assert.ok(pass('is:recurring', note({ tasks: [{ title: 'a', repeat: 'daily' }] })));
  assert.ok(pass('has:due', note({ tasks: [{ title: 'a', due: '2026-03-10' }] })));
  assert.ok(pass('has:link', note({ url: 'https://a.co' })));
  assert.ok(!pass('has:link', note({ url: 'C:/file.pdf' })));
  assert.ok(pass('has:audio', note({ type: 'voice' })));
  assert.ok(pass('has:image', note({ type: 'screenClip' })));
  assert.ok(pass('priority:high', note({ priority: 'high' })));
  assert.ok(!pass('priority:high', note({ priority: 'low' })));
});

test('negation and combining operators', () => {
  assert.ok(pass('-is:done type:text', note({})));
  assert.ok(!pass('-is:done', note({ done: true })));
  assert.ok(pass('tag:work due:<7d -priority:low', note({ tags: ['work'], due: '2026-03-12', priority: 'high' })));
  assert.ok(!pass('tag:work due:<7d -priority:low', note({ tags: ['work'], due: '2026-03-12', priority: 'low' })));
});

test('free text: words in any order, case and accents ignored, quoted phrases, -word excludes', () => {
  const m = (q, text) => S.textMatches(S.parse(q).words, text);
  assert.ok(m('ταξιδι', 'Ταξίδι στην Κρήτη'));
  assert.ok(m('ΤΑΞΊΔΙ', 'ταξιδι'));
  assert.ok(m('meeting maria', 'Meeting with Maria about pricing'));
  assert.ok(!m('meeting maria', 'Meeting with Nikos'));
  assert.ok(m('"with maria"', 'Meeting with   Maria'));
  assert.ok(!m('"maria with"', 'Meeting with Maria'));
  assert.ok(m('meeting -nikos', 'Meeting with Maria'));
  assert.ok(!m('meeting -nikos', 'Meeting with Nikos'));
  assert.ok(!m('-"with nikos"', 'Meeting with Nikos'));
  assert.ok(m('café', 'Cafe on the corner'));
  assert.ok(m('', 'anything'));
});

test('a half-typed quoted operator filters nothing and does not become text', () => {
  const p = S.parse('tag:"my t');
  assert.deepEqual(p.ops, []);
  assert.deepEqual(p.words, []);
  assert.deepEqual(S.parse('tag:"my tag" x').ops, [{ key: 'tag', val: 'my tag', neg: false }]);
  assert.deepEqual(S.parse('"open phrase').words, [{ w: 'open phrase', neg: false }]);
});

test('due: and is:late also look at open checklist items, and skip done ones', () => {
  const list = (items, o = {}) => note({ type: 'checklist', tasks: items, ...o });
  assert.ok(pass('due:today', list([{ title: 'a', due: '2026-03-10' }])));
  assert.ok(!pass('due:today', list([{ title: 'a', due: '2026-03-10', done: true }])));
  assert.ok(pass('due:overdue', list([{ title: 'a', due: '2026-03-01' }])));
  assert.ok(pass('is:late', list([{ title: 'a', due: '2026-03-01' }])));
  assert.ok(!pass('is:late', list([{ title: 'a', due: '2026-03-01', done: true }])));
  assert.ok(!pass('due:none', list([{ title: 'a', due: '2026-03-20' }])));
  assert.ok(pass('due:any', list([{ title: 'a', due: '2026-03-20' }])));
  assert.ok(pass('due:2026-03-20', list([{ title: 'a', due: '2026-03-20' }])));
});

test('due: today and overdue agree about done notes, and <Nd covers exactly N days', () => {
  assert.ok(!pass('due:today', note({ due: '2026-03-10', done: true })));
  assert.ok(pass('due:<7d', note({ due: '2026-03-16' })));     // today + 6
  assert.ok(!pass('due:<7d', note({ due: '2026-03-17' })));    // today + 7 is the 8th day
  assert.ok(pass('due:<1d', note({ due: '2026-03-10' })));
  assert.ok(!pass('due:>3d', note({ due: '2026-03-13' })));
  assert.ok(pass('due:>3d', note({ due: '2026-03-14' })));
});
