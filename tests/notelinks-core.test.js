// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../web/notelinks-core.js');

test('linkTitles lists the titles linked in a text, but not inside code', () => {
  assert.deepEqual(L.linkTitles('x [[Alpha]] y [[ Beta ]] [[]] [[ ]]'), ['Alpha', 'Beta']);
  assert.deepEqual(L.linkTitles('`[[Inline]]` and\n```\n[[Fenced]]\n```\n[[Real]]'), ['Real']);
  assert.deepEqual(L.linkTitles('[[' + 'x'.repeat(200) + ']]'), ['x'.repeat(200)]);
});

test('titles match whatever their case, accents or final sigma', () => {
  assert.equal(L.titleKey('  Σημείωση  Ταξιδιού '), L.titleKey('σημειωση ταξιδιου'));
  assert.equal(L.titleKey('ΠΟΣΟΣ'), L.titleKey('πόσος'));
  assert.ok(L.linksTo('see [[Σημειωση]]', 'Σημείωση'));
  assert.ok(L.linksTo('see [[plan]]', 'Plan'));
  assert.ok(!L.linksTo('see [[Planet]]', 'Plan'));
});

test('renameLinks rewrites every link to the old title, in any case or accents, but not in code', () => {
  const r = L.renameLinks('a [[Plan]] b [[ plan ]] c `[[Plan]]` d [[Planet]]', 'Plan', 'Roadmap');
  assert.equal(r.text, 'a [[Roadmap]] b [[Roadmap]] c `[[Plan]]` d [[Planet]]');
  assert.equal(r.count, 2);
  assert.deepEqual(L.renameLinks('nothing here', 'Plan', 'X'), { text: 'nothing here', count: 0 });
  assert.equal(L.renameLinks('[[Café]]', 'cafe', 'Bar').text, '[[Bar]]');
  assert.equal(L.renameLinks('[[a.b (c)]]', 'a.b (c)', 'd').text, '[[d]]');   // special characters are literal
});

test('findMention: whole words in any script, ignoring accents; never in code, links or addresses', () => {
  assert.deepEqual(L.findMention('about the plan today', 'Plan'), { start: 10, end: 14 });
  assert.equal(L.findMention('planet', 'Plan'), null);
  assert.equal(L.findMention('Το ταξίδι μας', 'Ταξιδι') && 'found', 'found');
  assert.equal(L.findMention('ταξιδιώτης', 'ταξίδι'), null);           // part of a longer Greek word
  assert.equal(L.findMention('`plan` and [[plan]]', 'Plan'), null);
  assert.equal(L.findMention('https://example.com/plan/x', 'Plan'), null);
  assert.equal(L.findMention('go', 'go'), null);                          // too short to mean anything
  const s = 'see `plan` then the plan';
  const at = L.findMention(s, 'plan');
  assert.equal(s.slice(at.start, at.end), 'plan');
  assert.equal(at.start, s.length - 4);
});

test('findMention maps back through decomposed accents', () => {
  const s = 'my cafe' + String.fromCharCode(0x301) + ' list';   // e followed by a separate accent mark
  const at = L.findMention(s, 'Café');
  assert.ok(at);
  assert.equal(s.slice(0, at.start), 'my ');
  assert.equal(s.slice(at.end), ' list');
});

test('linkMention links the first plain mention, or says there is none', () => {
  assert.equal(L.linkMention('see https://x.co/plan and the Plan.', 'Plan'), 'see https://x.co/plan and the [[Plan]].');
  assert.equal(L.linkMention('only `plan` here', 'Plan'), null);
  assert.equal(L.linkMention('Σημειωση εδώ', 'Σημείωση'), '[[Σημείωση]] εδώ');
});

test('backlinks: linked notes, and mentions only where a Link button can act', () => {
  const notes = [
    { id: 't', title: 'Plan', body: '' },
    { id: 'a', title: 'A', body: 'see [[plan]]' },
    { id: 'b', title: 'B', body: 'the plan is ready' },
    { id: 'c', title: 'Plan notes', body: 'nothing' },      // mention in the title only: no button could link it
    { id: 'd', title: 'D', body: '`plan`' },
  ];
  const r = L.backlinks(notes[0], notes);
  assert.deepEqual(r.linked.map((n) => n.id), ['a']);
  assert.deepEqual(r.mentions.map((n) => n.id), ['b']);
  assert.deepEqual(L.backlinks({ id: 'x', title: '' }, notes), { linked: [], mentions: [] });
});

test('picker candidates: prefix first, accents ignored, duplicates listed with their desks', () => {
  const notes = [
    { id: '1', title: 'Ταξίδι', desk: 'Home' },
    { id: '2', title: 'Ταξίδι', desk: 'Work' },
    { id: '3', title: 'Το ταξίδι μας', desk: 'Home' },
    { id: '4', title: 'Other', desk: 'Home' },
    { id: '5', title: '', desk: 'Home' },
  ];
  const c = L.candidates(notes, 'ταξιδι', '9');
  assert.deepEqual(c.map((x) => x.id), ['1', '2', '3']);
  assert.deepEqual(c.map((x) => x.dup), [true, true, false]);
  assert.deepEqual(c.map((x) => x.desk), ['Home', 'Work', 'Home']);
  assert.deepEqual(L.candidates(notes, '', '4').map((x) => x.id), ['1', '2', '3']);
  assert.equal(L.candidates(notes, 'zzz', null).length, 0);
});

test('planRenames: a changed title is a rename unless another note still has the old one', () => {
  const prev = new Map([['a', 'Plan'], ['b', 'Old'], ['c', 'Same']]);
  const r = L.planRenames(prev, [{ id: 'a', title: 'Roadmap' }, { id: 'b', title: 'Newer' }, { id: 'c', title: 'Same' }, { id: 'd', title: 'Old' }]);
  assert.deepEqual(r.renames, [{ old: 'Plan', next: 'Roadmap' }]);
  assert.equal(r.now.get('a'), 'Roadmap');
  assert.deepEqual(L.planRenames(new Map([['a', 'Plan']]), [{ id: 'a', title: '' }]).renames, []);       // emptied: not a rename
  assert.deepEqual(L.planRenames(new Map([['a', 'Plan']]), [{ id: 'a', title: 'PLAN' }]).renames, []);   // links still find it
  assert.deepEqual(L.planRenames(new Map(), [{ id: 'a', title: 'New' }]).renames, []);                    // a new note
});
