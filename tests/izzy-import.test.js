// IzzyTasks import: damaged or hand-edited files are refused or read safely, never crash the app.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load() {
  let n = 0;
  const app = {
    S: { boards: [], activeId: null },
    uid: (p) => `${p}_${++n}`,
    newNote: (o = {}) => Object.assign({ id: `n_${++n}`, type: 'text', title: '', body: '', url: '', badges: [], tasks: [], meta: {}, scribbles: [], x: 0, y: 0, w: 260, h: 150 }, o),
    pushUndo() {}, renderAll() {}, toast() {},
  };
  const window = { PaperDeskApp: app, PDColumns: require('../web/columns-core.js') };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/izzy-import.js'), 'utf8'), { window, document: {}, console });
  return window.PaperDeskIzzy;
}
const I = load();
// The importer runs in its own context, so its arrays are copied before comparing.
const plain = (v) => JSON.parse(JSON.stringify(v));
const good = () => ({
  board: { name: 'Work' },
  columns: [{ title: 'To do', order: 0, originalId: 'c1', taskOrder: ['t2', 't1'] }, { title: 'Done', order: 1, originalId: 'c2' }],
  tasks: [
    { originalId: 't1', originalColumnId: 'c1', title: 'First', tags: ['#a', 'a', ' b '], order: 0, isCompleted: false },
    { originalId: 't2', originalColumnId: 'c1', title: 'Second', order: 1, subtasks: [{ title: 'Sub', subtasks: [{ title: 'Deep' }] }] },
    { originalId: 't3', originalColumnId: 'c2', title: 'Old', isCompleted: true },
  ],
});

test('parse refuses what is not an IzzyTasks export', () => {
  for (const text of ['', 'not json', 'null', '[]', '{}', '{"board":{},"columns":[],"tasks":[]}',
    '{"board":{"name":"x"},"columns":{},"tasks":[]}', '{"board":{"name":"x"},"columns":[null],"tasks":[]}',
    '{"board":{"name":"x"},"columns":[],"tasks":[{"title":5}]}']) {
    assert.equal(I.parse(text), null, text);
  }
});

test('build keeps columns, task order and subtasks', () => {
  const { board, cards } = I.build(I.parse(JSON.stringify(good())));
  assert.equal(cards, 3);
  assert.equal(Object.keys(board.columns).length, 2);
  const todo = board.notes.filter((n) => n.col && board.columns[n.col].title === 'To do').sort((a, b) => (a.rank < b.rank ? -1 : 1));
  assert.deepEqual(plain(todo.map((n) => n.title)), ['Second', 'First']);   // the column's own task order wins
  const second = todo[0];
  assert.equal(second.type, 'checklist');
  assert.deepEqual(plain(second.tasks[0].sub.map((x) => x.title)), ['Deep']);
  assert.deepEqual(plain(todo[1].tags), ['a', 'b']);
});

test('build survives wrong types inside an otherwise valid file', () => {
  const d = good();
  d.columns[0].taskOrder = 'oops';
  d.columns[1].order = 'last';
  d.tasks[0].imageAttachments = { not: 'a list' };
  d.tasks[0].documentAttachments = 'nope';
  d.tasks[1].subtasks = 7;
  d.tasks[1].tags = 'x';
  d.tasks[2].dueDate = '2026-02-31';
  d.tasks[2].originalColumnId = 'missing';
  const { board, cards } = I.build(I.parse(JSON.stringify(d)));
  assert.equal(cards, 3);
  assert.equal(board.notes.length, 3);
  assert.equal(board.notes.find((n) => n.title === 'Old').due, undefined);   // an impossible date is dropped
  assert.equal(board.notes.find((n) => n.title === 'Old').col, undefined);   // an unknown column is the Inbox
});

test('attachments: only data: addresses become cards', () => {
  const d = good();
  d.tasks[0].imageAttachments = ['javascript:alert(1)', 'data:image/png;base64,AAAA'];
  d.tasks[0].documentAttachments = [{ name: 'a.pdf', type: 'application/pdf', dataUri: 'data:application/pdf;base64,AAAA' }, { name: 'b', dataUri: 'javascript:x' }, null];
  const { board, cards } = I.build(I.parse(JSON.stringify(d)));
  assert.equal(cards, 3);
  assert.equal(board.notes.length, 5);
  assert.ok(board.notes.some((n) => n.type === 'pdf'));
  assert.ok(!JSON.stringify(board.notes).includes('javascript:'));
});
