// The facts every note layout shows (canvas, Quick Look, Kanban card) come from one place.
const test = require('node:test');
const assert = require('node:assert/strict');
const NF = require('../web/note-facts.js');

test('mediaSrc: the stored file first, then the session copy, then an address of the right kind', () => {
  assert.equal(NF.mediaSrc({ meta: { dataUrl: 'data:image/png;base64,AA', blobUrl: 'blob:x' }, url: 'https://e.com/a.png' }, 'image'), 'data:image/png;base64,AA');
  assert.equal(NF.mediaSrc({ meta: { blobUrl: 'blob:x' } }, 'image'), 'blob:x');
  assert.equal(NF.mediaSrc({ meta: {}, url: 'https://e.com/a.PNG?x=1' }, 'image'), 'https://e.com/a.PNG?x=1');
  assert.equal(NF.mediaSrc({ meta: {}, url: 'https://e.com/page' }, 'image'), '');       // a web page is not a picture
  assert.equal(NF.mediaSrc({ meta: {}, url: 'https://e.com/a.mp4' }, 'image'), '');
  assert.equal(NF.mediaSrc({ meta: {}, url: 'https://e.com/a.mp4' }, 'video'), 'https://e.com/a.mp4');
  assert.equal(NF.mediaSrc({ meta: { audioDataUrl: 'data:audio/webm;base64,AA', dataUrl: 'data:image/png;base64,BB' } }, 'audio'), 'data:audio/webm;base64,AA');
  assert.equal(NF.mediaSrc({ meta: {}, url: 'data:text/html,<b>x</b>' }, 'pdf'), '');
  assert.equal(NF.mediaSrc({ meta: {}, url: 'javascript:alert(1)' }, 'image'), '');
  assert.equal(NF.mediaSrc({}, 'image'), '');
});

test('fileFacts: name, kind, pages, size and one line', () => {
  const f = NF.fileFacts({ type: 'fileAttachment', title: 'Budget', url: String.raw`C:\docs\budget.xlsx`, meta: { size: '12 KB' } });
  assert.deepEqual([f.name, f.ext, f.kind, f.size, f.line, f.stored], ['budget.xlsx', 'XLSX', 'excel', '12 KB', 'budget.xlsx · 12 KB', false]);
  const p = NF.fileFacts({ type: 'pdf', title: 'Plan', url: '', meta: { pages: 3, fileSize: '1 MB', dataUrl: 'data:application/pdf;base64,AA' } });
  assert.deepEqual([p.name, p.kind, p.line, p.stored], ['Plan', 'pdf', 'Plan · 3 · 1 MB', true]);
  assert.equal(NF.docKind('slides.pptx'), 'ppt');
  assert.equal(NF.docKind('x', 'application/pdf'), 'pdf');
});

test('dates, reminder times, RSVPs, tasks, transcripts and link domains', () => {
  const d = NF.dateFacts('2026-12-06', 'en');
  assert.deepEqual([d.mon, d.day], ['DEC', 6]);
  assert.match(d.long, /December 6, 2026/);
  assert.equal(NF.dateFacts('soon'), null);
  assert.equal(NF.alarmTime({ title: 'Call at 9:05', meta: {} }), '09:05');
  assert.equal(NF.alarmTime({ title: 'No time', meta: {} }), '');
  assert.deepEqual(NF.rsvpCount({ meta: { rsvp: '3 / 8 going' } }), { going: 3, total: 8 });
  assert.equal(NF.rsvpCount({ meta: {} }), null);
  assert.deepEqual(NF.taskProgress({ tasks: [{ done: true }, { done: false }, { done: true }] }), { done: 2, total: 3, pct: 67 });
  assert.deepEqual(NF.taskProgress({}), { done: 0, total: 0, pct: 0 });
  assert.equal(NF.transcriptOf({ meta: { transcript: { segments: [{ text: 'Γεια' }, { text: 'σου' }] } } }), 'Γεια σου');
  assert.equal(NF.linkDomain({ url: 'https://www.example.com/a/b?c' }), 'www.example.com');
  assert.equal(NF.linkDomain({ url: '' , body: '' }), '');
});
