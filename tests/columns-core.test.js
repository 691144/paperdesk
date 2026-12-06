// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const K = require('../web/columns-core.js');
const C = require('../web/sync-core.js');

const note = (id, o = {}) => ({ id, type: 'text', title: id, body: '', x: 0, y: 0, w: 200, h: 120, badges: [], tasks: [], meta: {}, ...o });
const desk = (id, notes = [], o = {}) => ({ id, title: id, viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [], notes, links: [], ...o });
const clone = (v) => JSON.parse(JSON.stringify(v));

test('rankBetween always sorts strictly between its neighbours', () => {
  let ranks = [K.rankBetween('', null)];
  // insert many times at the front, the back and in the middle
  for (let i = 0; i < 300; i++) {
    const at = i % 3 === 0 ? 0 : i % 3 === 1 ? ranks.length : Math.floor(ranks.length / 2);
    const r = K.rankBetween(at > 0 ? ranks[at - 1] : '', at < ranks.length ? ranks[at] : null);
    ranks.splice(at, 0, r);
  }
  const sorted = [...ranks].sort();
  assert.deepEqual(ranks, sorted, 'insertion order equals sort order');
  assert.equal(new Set(ranks).size, ranks.length, 'all distinct');
  assert.ok(ranks.every((r) => !r.endsWith('0')), 'never ends in 0');
  assert.ok(Math.max(...ranks.map((r) => r.length)) < 60, 'stays short');
});

test('default columns, adding, moving and deleting columns', () => {
  const b = desk('d', [note('a'), note('b')]);
  assert.equal(K.ensureColumns(b), true);
  assert.equal(K.ensureColumns(b), false, 'only once');
  const titles = () => K.columnsOf(b).map((c) => c.title);
  assert.deepEqual(titles(), ['To do', 'Doing', 'Done']);
  const [todo, doing] = K.columnsOf(b);
  const later = K.addColumn(b, 'Later', null, todo.id);
  assert.deepEqual(titles(), ['To do', 'Later', 'Doing', 'Done']);
  K.moveColumn(b, later, null);
  assert.deepEqual(titles(), ['To do', 'Doing', 'Done', 'Later']);
  K.placeCard(b, b.notes[0], doing.id, null);
  assert.equal(K.colOf(b, b.notes[0]), doing.id);
  const changed = K.deleteColumn(b, doing.id);
  assert.equal(changed.length, 1);
  assert.equal(K.colOf(b, b.notes[0]), null, 'back in the Inbox');
});

test('placing cards keeps order and only touches the moved card', () => {
  const b = desk('d', ['a', 'b', 'c', 'd'].map((id) => note(id)));
  K.ensureColumns(b);
  const [todo, doing] = K.columnsOf(b);
  for (const n of b.notes) K.placeCard(b, n, todo.id, null);
  assert.deepEqual(K.cardsIn(b, todo.id).map((n) => n.id), ['a', 'b', 'c', 'd']);
  const before = clone(b.notes);
  K.placeCard(b, b.notes[3], todo.id, 'b');          // d before b
  assert.deepEqual(K.cardsIn(b, todo.id).map((n) => n.id), ['a', 'd', 'b', 'c']);
  assert.deepEqual(b.notes.filter((n, i) => JSON.stringify(n) !== JSON.stringify(before[i])).map((n) => n.id), ['d']);
  K.placeCard(b, b.notes[0], doing.id, null);
  assert.deepEqual(K.cardsIn(b, doing.id).map((n) => n.id), ['a']);
  assert.equal(K.stepColumn(b, b.notes[0], 1), true);
  assert.equal(K.colOf(b, b.notes[0]), K.columnsOf(b)[2].id);
  assert.equal(K.stepColumn(b, b.notes[0], 1), false, 'already last');
  K.stepColumn(b, b.notes[1], -1);
  assert.equal(K.colOf(b, b.notes[1]), null, 'left of the first column is the Inbox');
});

test('moving to another desk keeps a column with the same name', () => {
  const a = desk('a', [note('x')]); const b = desk('b');
  K.ensureColumns(a); K.ensureColumns(b);
  K.placeCard(a, a.notes[0], K.columnsOf(a)[1].id, null);
  K.carryColumn(a, b, a.notes[0]);
  assert.equal(a.notes[0].col, K.columnsOf(b)[1].id);
  const c = desk('c');
  K.carryColumn(b, c, a.notes[0]);
  assert.equal(a.notes[0].col, undefined);
});

test('arrange: even frames share one size; mosaic frames share a width only', () => {
  const groups = [
    { id: 'c1', notes: [note('a', { w: 260, h: 150 }), note('b', { w: 260, h: 150 }), note('c', { w: 260, h: 300 }), note('d', { w: 260, h: 150 })] },
    { id: 'c2', notes: [note('e', { w: 260, h: 150 })] },
    { id: 'c3', notes: [] },
  ];
  const even = K.arrange(groups, { mode: 'even', origin: { x: 0, y: 0 } });
  const ef = Object.values(even.frames);
  assert.equal(new Set(ef.map((f) => f.w + 'x' + f.h)).size, 1, 'all the same size');
  assert.equal(new Set(ef.map((f) => f.y)).size, 1, 'three frames sit in one row');
  for (const g of groups) for (const n of g.notes) {
    const p = even.notes[n.id], f = even.frames[g.id];
    assert.ok(K.inside({ ...n, ...p }, f), `${n.id} sits inside its frame`);
  }
  // no two notes overlap
  const placed = groups.flatMap((g) => g.notes.map((n) => ({ ...n, ...even.notes[n.id] })));
  for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) assert.ok(!K.overlaps(placed[i], placed[j]), `${placed[i].id}/${placed[j].id}`);

  const mosaic = K.arrange(groups, { mode: 'mosaic', origin: { x: 0, y: 0 }, perRow: 2 });
  const mf = mosaic.frames;
  assert.equal(new Set(Object.values(mf).map((f) => f.w)).size, 1, 'same width');
  assert.notEqual(mf.c1.h, mf.c2.h, 'heights follow content');
  assert.equal(mf.c3.x, mf.c2.x, 'third frame goes under the shorter column');
  assert.ok(mf.c3.y > mf.c2.y);
});

test('frameAt and fitFrame', () => {
  const b = desk('d', [note('a', { x: 100, y: 100 })]);
  K.ensureColumns(b);
  const [c1] = K.columnsOf(b);
  b.columns[c1.id].frame = { x: 50, y: 40, w: 400, h: 300 };
  assert.equal(K.frameAt(b, b.notes[0]), c1.id);
  assert.equal(K.frameAt(b, { x: 900, y: 900, w: 10, h: 10 }), null);
  const f = K.fitFrame([b.notes[0]]);
  assert.ok(K.inside(b.notes[0], f));
  assert.ok(f.w >= K.FENCE.MIN_W && f.h >= K.FENCE.MIN_H);
});

test('sync: columns added on two devices are both kept; card moves and text edits merge', async () => {
  const b = desk('d', [note('a'), note('b')]);
  K.ensureColumns(b);
  const base = await C.normalize([b], {});
  const l = clone(base), r = clone(base);
  l.boards.d.columns.colL = { title: 'Mine', color: 'red', rank: 'x' }; l.boards.d._t = 10;
  r.boards.d.columns.colR = { title: 'Theirs', color: 'blue', rank: 'y' }; r.boards.d._t = 20;
  const todo = Object.keys(base.boards.d.columns)[0];
  l.notes.a.col = todo; l.notes.a.rank = 'V'; l.notes.a._t = 10;
  r.notes.a.title = 'renamed'; r.notes.a._t = 20;
  const { doc, conflicts } = C.merge3(base, l, r);
  assert.ok(doc.boards.d.columns.colL && doc.boards.d.columns.colR, 'both new columns survive');
  assert.equal(Object.keys(doc.boards.d.columns).length, 5);
  assert.equal(doc.notes.a.col, todo); assert.equal(doc.notes.a.title, 'renamed');
  assert.equal(conflicts, 0);
});

test('sync: renaming one column while moving another frame merges inside the columns map', async () => {
  const b = desk('d'); K.ensureColumns(b);
  const [c1, c2] = K.columnsOf(b).map((c) => c.id);
  b.columns[c2].frame = { x: 0, y: 0, w: 300, h: 200 };
  const base = await C.normalize([b], {});
  const l = clone(base), r = clone(base);
  l.boards.d.columns[c1].title = 'Backlog'; l.boards.d._t = 5;
  r.boards.d.columns[c2].frame.x = 500; r.boards.d._t = 6;
  const { doc } = C.merge3(base, l, r);
  assert.equal(doc.boards.d.columns[c1].title, 'Backlog');
  assert.equal(doc.boards.d.columns[c2].frame.x, 500);
});

test('cards with equal ranks (two devices added to the same empty column) can still be moved', () => {
  const b = desk('d', [note('a', { col: 'c', rank: 'V' }), note('b', { col: 'c', rank: 'V' }), note('c2', { col: 'c', rank: 'V' })], { columns: { c: { title: 'C', color: 'blue', rank: 'V' } } });
  assert.doesNotThrow(() => K.placeCard(b, b.notes[2], 'c', 'b'));
  const order = K.cardsIn(b, 'c').map((n) => n.id);
  assert.deepEqual(order, ['a', 'c2', 'b']);
});

test('default columns have fixed ids, so two devices creating them agree', () => {
  const x = desk('d'), y = desk('d');
  K.ensureColumns(x); K.ensureColumns(y);
  assert.deepEqual(Object.keys(x.columns), Object.keys(y.columns));
  assert.deepEqual(Object.keys(x.columns), ['col_todo', 'col_doing', 'col_done']);
});

test('stepTarget names the next column without moving the note', () => {
  const b = desk('d', [note('a')]); K.ensureColumns(b);
  const [todo, doing, done] = K.columnsOf(b).map((c) => c.id);
  assert.equal(K.stepTarget(b, b.notes[0], 1), todo, 'from the Inbox the first step is the first column');
  assert.equal(K.stepTarget(b, b.notes[0], -1), undefined, 'nothing left of the Inbox');
  K.placeCard(b, b.notes[0], doing, null);
  assert.equal(K.stepTarget(b, b.notes[0], -1), todo);
  assert.equal(K.stepTarget(b, b.notes[0], 1), done);
  assert.equal(K.colOf(b, b.notes[0]), doing, 'unchanged');
});

test('sameColumn maps a column to another desk by name, never by a foreign id', () => {
  const a = desk('a'); K.ensureColumns(a);
  const other = desk('b'); const later = K.addColumn(other, ' doing ');
  const [todo, doing] = K.columnsOf(a).map((c) => c.id);
  assert.equal(K.sameColumn(a, doing, a), doing, 'same desk keeps the id');
  assert.equal(K.sameColumn(a, doing, other), later, 'matched by name, ignoring case and spaces');
  assert.equal(K.sameColumn(a, todo, other), undefined, 'no such column there');
  assert.equal(K.sameColumn(a, null, other), null, 'the Inbox is the Inbox everywhere');
});

test('cardsByColumn groups every card in one pass, in rank order', () => {
  const b = desk('d', [note('a'), note('b'), note('c'), note('x', { col: 'gone' })]); K.ensureColumns(b);
  const [todo] = K.columnsOf(b).map((c) => c.id);
  K.placeCard(b, b.notes[1], todo, null); K.placeCard(b, b.notes[0], todo, 'b');
  const m = K.cardsByColumn(b);
  assert.deepEqual(m.get(todo).map((n) => n.id), ['a', 'b']);
  assert.deepEqual(m.get(null).map((n) => n.id), ['c', 'x'], 'a column that no longer exists counts as the Inbox');
  assert.equal(m.size, 4);
});

test('rankAt places between shown neighbours, or says it cannot', () => {
  const list = [{ rank: 'B' }, { rank: 'D' }, { rank: 'D' }];
  const r = K.rankAt(list, 1); assert.ok(r > 'B' && r < 'D');
  assert.ok(K.rankAt(list, 0) < 'B');
  assert.ok(K.rankAt(list, 3) > 'D');
  assert.equal(K.rankAt(list, 2), null, 'equal neighbours leave no room');
  assert.equal(K.rankAt([{ rank: 'B' }, {}], 1), null, 'a neighbour without a rank leaves no room');
});

test('tags group and list without regard to case', () => {
  const ns = [note('a', { tags: ['Home', 'home'] }), note('b', { tags: ['HOME', ' #work '] }), note('c')];
  assert.deepEqual(K.allTags(ns), ['Home', 'work']);
  const { groups, none } = K.groupByTag(ns);
  assert.deepEqual(groups.get('home').map((n) => n.id), ['a', 'b'], 'a note counts once per tag');
  assert.deepEqual(groups.get('work').map((n) => n.id), ['b']);
  assert.deepEqual(none.map((n) => n.id), ['c']);
  assert.deepEqual(K.parseTags('#Home, home; work\n'), ['Home', 'work']);
});
