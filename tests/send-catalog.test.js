const test = require('node:test');
const assert = require('node:assert/strict');
const CAT = require('../web/send-catalog.js');
const K = require('../web/send-connectors.js');

test('every route has a key that is unique inside its destination, and every connector exists', () => {
  for (const d of CAT.D) {
    const keys = d.routes.map(CAT.routeKey);
    assert.equal(new Set(keys).size, keys.length, d.id);
    assert.ok(keys.every(Boolean), d.id);
    for (const r of d.routes) if (r.kind === 'direct') assert.ok(K.C[r.conn], `${d.id}: ${r.conn}`);
  }
  assert.equal(CAT.routeKey({ kind: 'file', format: 'csv:asana' }), 'file:csv:asana');
  assert.equal(CAT.routeKey({ kind: 'webhook' }), 'webhook:custom');
  assert.equal(CAT.routeKey(null), '');
});

test('scope: no Notion connector, Outlook gets events, generic-only tiles are gone', () => {
  assert.equal(K.C.notion, undefined);
  assert.ok(!CAT.destById('notion').routes.some((r) => r.kind === 'direct'));
  assert.equal(CAT.destById('outlookcal').routes[0].format, 'ics-events');
  for (const id of ['keep', 'logseq', 'joplin', 'reminders', 'ticktick', 'anynotes', 'word']) assert.equal(CAT.destById(id), null, id);
  assert.ok(CAT.destById('clip').aka.includes('keep'), 'the generic tile is found by the old names');
  assert.equal(CAT.HOOKS.teams.template, undefined);
});

test('old saved destinations get route keys from their old positions', () => {
  const todo = CAT.cleanSaved({ id: 's1', destId: 'todoist', routeIdx: 1, name: 'Todoist', cfg: {} });
  assert.equal(todo.routeKey, 'file:todoist');
  assert.equal(todo.routeIdx, undefined);
  // Notion's first route used to be the connector, now removed: kept, but with no usable route.
  const notion = CAT.cleanSaved({ id: 's2', destId: 'notion', routeIdx: 0, name: 'Notion · Inbox', cfg: { token: 'x' } });
  assert.equal(notion.routeKey, 'direct:notion');
  assert.equal(CAT.findRoute(CAT.destById('notion'), notion.routeKey), null);
  assert.equal(CAT.cleanSaved({ id: 's3', destId: 'notion', routeIdx: 1 }).routeKey, 'file:mdzip');
  // A position past the end no longer crashes: it simply has no route.
  assert.equal(CAT.cleanSaved({ id: 's4', destId: 'gtasks', routeIdx: 9 }).routeKey, '');
  assert.equal(CAT.cleanSaved({ id: 's5', destId: 'outlookcal', routeIdx: 0 }).routeKey, 'file:ics-events');
});

test('saved destinations of removed tiles move to the generic tile', () => {
  const s = CAT.cleanSaved({ id: 's1', destId: 'logseq', routeIdx: 2, name: 'Logseq · pages', cfg: { folderName: 'pages' } });
  assert.equal(s.destId, 'f-mdzip');
  assert.equal(CAT.findRoute(CAT.destById(s.destId), s.routeKey).kind, 'folder');
  assert.equal(CAT.cleanSaved({ id: 's2', destId: 'nowhere', routeKey: 'copy:md' }), null);
  assert.equal(CAT.cleanSaved(null), null);
  assert.equal(CAT.cleanSaved({ destId: 42 }), null);
});

test('custom tools get their route from the method, never from the file', () => {
  const s = CAT.cleanSaved({ id: 's1', destId: 'custom', name: 'Tracker', method: 'file:json', route: { kind: 'bogus' } });
  assert.deepEqual(s.route, { kind: 'file', format: 'json' });
  assert.equal(s.routeKey, 'file:json');
  assert.equal(CAT.cleanSaved({ id: 's2', destId: 'custom', method: 'evil', route: { kind: 'webhook' } }), null);
  const link = CAT.cleanSaved({ id: 's3', destId: 'custom', name: 'L', method: 'urltpl', cfg: { template: ' javascript:alert(1)' } });
  assert.equal(link.cfg.template, '');
  assert.equal(CAT.cleanSaved({ id: 's4', destId: 'custom', method: 'webhook' }).name, 'Your tool');
});

test('stored settings are cleaned: tokens trimmed, odd values and keys dropped', () => {
  const s = CAT.cleanSaved({ id: 'bad id!', destId: 'todoist', routeKey: 'direct:todoist', cfg: { token: '  abc \n', template: '  keep  ', n: 3, obj: { a: 1 }, __proto__x: 1, cols: [['title', 'T'], [1, 2]] }, opts: { tags: 'on', bad: 5 } });
  assert.equal(s.id, '', 'an unusable id is replaced by the app');
  assert.equal(s.cfg.token, 'abc');
  assert.equal(s.cfg.template, '  keep  ');
  assert.equal(s.cfg.n, 3);
  assert.equal(s.cfg.obj, undefined);
  assert.equal(s.cfg.__proto__x, undefined);
  assert.deepEqual(s.cfg.cols, [['title', 'T']]);
  assert.deepEqual(s.opts, { tags: 'on' });
});

test('the same place is recognised, so sending again does not add a copy', () => {
  const a = { destId: 'todoist', routeKey: 'direct:todoist', name: 'Todoist · Work' };
  assert.ok(CAT.sameSaved(a, { ...a, cfg: { token: 'new' } }));
  assert.ok(!CAT.sameSaved(a, { ...a, name: 'Todoist · Home' }));
  assert.ok(!CAT.sameSaved(a, { ...a, routeKey: 'file:todoist' }));
  assert.ok(!CAT.sameSaved({ destId: 'custom', routeKey: 'webhook:custom', name: 'X', method: 'webhook' }, { destId: 'custom', routeKey: 'webhook:custom', name: 'X', method: 'urltpl' }));
});

test('exports without secrets leave out tokens, addresses, topics and templates, also from the name', () => {
  const s = { destId: 'trello', name: 'Trello · board+abc@boards.trello.com', cfg: { key: 'k1234', token: 't1234', url: 'https://hooks.example/x', topic: 'secret-topic', template: 'https://x/?k=1', to: 'board+abc@boards.trello.com', board: 'b1', boardLabel: 'Work', folderName: 'Inbox' } };
  const out = CAT.stripSecrets(s);
  assert.deepEqual(out.cfg, { board: 'b1', boardLabel: 'Work', folderName: 'Inbox' });
  assert.equal(out.name, 'Trello · …');
  assert.equal(s.cfg.token, 't1234', 'the original is not changed');
  for (const k of ['token', 'key', 'url', 'topic', 'template', 'to', 'headers']) assert.ok(CAT.isSecretKey(k), k);
  assert.ok(!CAT.isSecretKey('board') && !CAT.isSecretKey('host'));
});
