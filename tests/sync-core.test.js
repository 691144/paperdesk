// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../web/sync-core.js');

const note = (id, o = {}) => ({ id, type: 'text', title: id, body: '', x: 0, y: 0, w: 200, h: 120, badges: [], tasks: [], meta: {}, ...o });
const desk = (id, notes = [], o = {}) => ({ id, title: id, viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [], notes, links: [], ...o });
const clone = (v) => JSON.parse(JSON.stringify(v));
const find = (boards, id) => { for (const b of boards) for (const n of b.notes) if (n.id === id) return n; return null; };

/** In-memory "cloud drive" with versions, like Drive/OneDrive. checkVersion = false behaves like Google,
    which cannot refuse a write when the file changed in between. */
class FakeDrive {
  constructor() {
    this.file = null; this.meta = {}; this.version = 0; this.blobs = new Map(); this.blobCreated = new Map();
    this.writes = 0; this.blobWrites = 0; this.downloads = 0; this.beforeWrite = null; this.checkVersion = true; this.failBlob = null; this.clock = null;
  }
  provider(account = '') {
    return {
      account,
      read: async (known) => {
        if (!this.file) return null;
        if (known != null && known === this.version) return { unchanged: true, version: this.version };
        this.downloads++;
        return { doc: clone(this.file), version: this.version, ...clone(this.meta) };
      },
      write: async (doc, version, meta = {}) => {
        if (this.beforeWrite) { const f = this.beforeWrite; this.beforeWrite = null; await f(); }
        if (this.checkVersion && (this.file ? this.version : null) !== version) throw new C.ConflictError();
        this.file = clone(doc); this.meta = clone(meta); this.version++; this.writes++;
        return this.version;
      },
      readBlob: async (h) => this.blobs.get(h) ?? null,
      writeBlob: async (h, v) => {
        if (this.failBlob) { const e = this.failBlob; throw e; }
        this.blobs.set(h, v); this.blobCreated.set(h, this.clock ? this.clock.t : 0); this.blobWrites++;
      },
      listBlobs: async () => [...this.blobs.keys()].map((hash) => ({ hash, created: this.blobCreated.get(hash) })),
      deleteBlob: async (h) => { this.blobs.delete(h); },
    };
  }
}
function device(drive, boards, clock, { account = '', store = new Map() } = {}) {
  const dev = { boards, store };
  dev.engine = new C.SyncEngine({
    provider: drive.provider(account),
    kv: { get: (k) => (store.has(k) ? clone(store.get(k)) : null), set: (k, v) => store.set(k, clone(v)) },
    getBoards: () => dev.boards,
    applyBoards: (b) => { dev.boards = b; },
    now: () => clock.t,
  });
  return dev;
}

test('normalize/denormalize round trip keeps content and this device\'s view', async () => {
  const boards = [desk('d1', [note('a', { meta: { blobUrl: 'blob:x' } }), note('b')], { zoom: 2, panX: 5 })];
  boards[0].links.push({ id: 'l1', src: 'a', dst: 'b', group: 'G', label: '' });
  const doc = await C.normalize(boards, {});
  assert.equal(doc.boards.d1.zoom, undefined, 'view is not synced');
  assert.equal(doc.notes.a.meta.blobUrl, undefined, 'session URLs are not synced');
  const back = C.denormalize(doc, boards);
  assert.equal(back[0].zoom, 2);
  assert.deepEqual(back[0].notes.map((n) => n.id), ['a', 'b']);
  assert.equal(back[0].links[0].id, 'l1');
});

test('edits to different notes on two devices are both kept', async () => {
  const base = await C.normalize([desk('d', [note('a'), note('b')])], {});
  const l = clone(base); l.notes.a.title = 'A local'; l.notes.a._t = 10;
  const r = clone(base); r.notes.b.title = 'B remote'; r.notes.b._t = 11;
  const { doc, conflicts } = C.merge3(base, l, r);
  assert.equal(doc.notes.a.title, 'A local');
  assert.equal(doc.notes.b.title, 'B remote');
  assert.equal(conflicts, 0);
});

test('different fields of the same note merge; same field goes to the newer edit with a conflict copy', async () => {
  const base = await C.normalize([desk('d', [note('a', { body: 'old' })])], {});
  const l = clone(base); l.notes.a.x = 300; l.notes.a._t = 10;
  const r = clone(base); r.notes.a.title = 'renamed'; r.notes.a._t = 20;
  let m = C.merge3(base, l, r).doc;
  assert.equal(m.notes.a.x, 300); assert.equal(m.notes.a.title, 'renamed');
  const l2 = clone(base); l2.notes.a.body = 'mine'; l2.notes.a._t = 30;
  const r2 = clone(base); r2.notes.a.body = 'theirs'; r2.notes.a._t = 40;
  const res = C.merge3(base, l2, r2);
  assert.equal(res.doc.notes.a.body, 'theirs', 'newer edit wins');
  const copies = Object.values(res.doc.notes).filter((n) => n.title.startsWith('Conflict copy'));
  assert.equal(copies.length, 1); assert.equal(copies[0].body, 'mine', 'the other version is kept as a copy');
});

test('an edit beats a delete; an untouched note follows the delete', async () => {
  const base = await C.normalize([desk('d', [note('a'), note('b')])], {});
  const l = clone(base); delete l.notes.a; delete l.notes.b;
  const r = clone(base); r.notes.a.title = 'edited'; r.notes.a._t = 5;
  const { doc } = C.merge3(base, l, r);
  assert.equal(doc.notes.a.title, 'edited');
  assert.equal(doc.notes.b, undefined);
});

test('a note on a desk deleted elsewhere moves to the first desk; dangling links are dropped', async () => {
  const boards = [desk('d1'), desk('d2', [note('a'), note('b')])];
  boards[1].links.push({ id: 'l', src: 'a', dst: 'b', group: 'G' });
  const base = await C.normalize(boards, {});
  const l = clone(base); l.notes.a.title = 'kept'; l.notes.a._t = 9;
  const r = clone(base); delete r.boards.d2; r.order = ['d1']; delete r.notes.a; delete r.notes.b; delete r.links.l;
  const { doc } = C.merge3(base, l, r);
  assert.equal(doc.notes.a._b, 'd1');
  assert.equal(doc.notes.b, undefined);
  assert.equal(doc.links.l, undefined);
});

test('two devices sync through the drive without losing either side', async () => {
  const drive = new FakeDrive(); const clock = { t: 1000 };
  const start = [desk('d', [note('a'), note('b')])];
  const A = device(drive, clone(start), clock), B = device(drive, clone(start), clock);
  await A.engine.sync(); await B.engine.sync();
  clock.t = 2000; find(A.boards, 'a').title = 'from A';
  clock.t = 3000; find(B.boards, 'b').title = 'from B'; B.boards[0].notes.push(note('c'));
  await A.engine.sync(); await B.engine.sync(); await A.engine.sync();
  for (const dev of [A, B]) {
    assert.equal(find(dev.boards, 'a').title, 'from A');
    assert.equal(find(dev.boards, 'b').title, 'from B');
    assert.ok(find(dev.boards, 'c'));
  }
  const w = drive.writes; await A.engine.sync(); await B.engine.sync();
  assert.equal(drive.writes, w, 'nothing to upload when both are up to date');
});

test('the same text edited on both devices ends up identical on both, with one conflict copy', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a', { body: 'v0' })])], clock);
  await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock);
  await B.engine.sync();
  clock.t = 10; find(A.boards, 'a').body = 'A text';
  clock.t = 20; find(B.boards, 'a').body = 'B text';
  await A.engine.sync(); await B.engine.sync(); await A.engine.sync(); await B.engine.sync();
  const ids = (dev) => dev.boards[0].notes.map((n) => n.id + '=' + n.body).sort();
  assert.deepEqual(ids(A), ids(B));
  assert.equal(find(A.boards, 'a').body, 'B text');
  assert.equal(A.boards[0].notes.filter((n) => n.title.startsWith('Conflict copy')).length, 1);
});

test('attachments travel as separate blob files, uploaded once', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const big = 'data:image/png;base64,' + 'A'.repeat(5000);
  const A = device(drive, [desk('d', [note('img', { type: 'image', meta: { dataUrl: big } })])], clock);
  const B = device(drive, [desk('d', [])], clock);
  await A.engine.sync();
  assert.ok(!JSON.stringify(drive.file).includes('AAAA'), 'the sync file holds a reference, not the data');
  assert.equal(drive.blobWrites, 1);
  await B.engine.sync();
  assert.equal(find(B.boards, 'img').meta.dataUrl, big);
  clock.t = 5; find(A.boards, 'img').title = 'renamed';
  await A.engine.sync();
  assert.equal(drive.blobWrites, 1, 'unchanged attachment is not uploaded again');
});

test('a save collision re-merges instead of overwriting', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a'), note('b')])], clock);
  await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  clock.t = 5; find(A.boards, 'a').title = 'A';
  clock.t = 6; find(B.boards, 'b').title = 'B';
  drive.beforeWrite = () => B.engine.sync();   // B saves while A is mid-sync
  await A.engine.sync();
  assert.equal(find(A.boards, 'a').title, 'A'); assert.equal(find(A.boards, 'b').title, 'B');
  const cloud = C.denormalize(drive.file, []);
  assert.equal(find(cloud, 'a').title, 'A'); assert.equal(find(cloud, 'b').title, 'B');
});

test('edits made while a sync is running are kept', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a')])], clock);
  await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  clock.t = 5; find(B.boards, 'a').x = 400; await B.engine.sync();
  const prov = A.engine.provider; const read = prov.read;
  prov.read = async () => { const r = await read(); clock.t = 9; find(A.boards, 'a').title = 'typed during sync'; prov.read = read; return r; };
  await A.engine.sync();
  assert.equal(find(A.boards, 'a').title, 'typed during sync');
  assert.equal(find(A.boards, 'a').x, 400);
  assert.equal(find(C.denormalize(drive.file, []), 'a').title, 'typed during sync', 'and uploaded in a follow-up pass');
});

test('first connect of a second device merges both desks instead of replacing one', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a')])], clock); await A.engine.sync();
  clock.t = 2;
  const B = device(drive, [desk('d', [note('b')]), desk('e', [note('c')])], clock); await B.engine.sync();
  await A.engine.sync();
  for (const dev of [A, B]) { assert.ok(find(dev.boards, 'a')); assert.ok(find(dev.boards, 'b')); assert.ok(find(dev.boards, 'c')); }
});

test('a sync that would delete more than a fifth of the notes pauses and changes nothing until allowed', async () => {
  const drive = new FakeDrive(); const clock = { t: 1000 };
  const notes = Array.from({ length: 12 }, (_, i) => note('n' + i));
  const a = device(drive, [desk('d', clone(notes))], clock);
  await a.engine.sync();
  const b = device(drive, [desk('d', clone(notes))], clock);
  await b.engine.sync();
  // device b deletes 4 of 12 notes and syncs (33%)
  b.boards[0].notes = b.boards[0].notes.slice(4); clock.t = 2000;
  await b.engine.sync();
  // device a has not seen the deletion yet: its sync must pause, not apply it
  await assert.rejects(a.engine.sync(), (e) => e.code === 'mass-delete' && e.removed === 4 && e.total === 12);
  assert.equal(a.boards[0].notes.length, 12);
  await a.engine.sync({ allowDeletes: true });
  assert.equal(a.boards[0].notes.length, 8);
});

test('a small deletion goes through without asking', async () => {
  const drive = new FakeDrive(); const clock = { t: 1000 };
  const notes = Array.from({ length: 12 }, (_, i) => note('n' + i));
  const a = device(drive, [desk('d', clone(notes))], clock);
  await a.engine.sync();
  a.boards[0].notes = a.boards[0].notes.slice(1); clock.t = 2000;
  await a.engine.sync();
  assert.equal(drive.file.notes.n0, undefined);
});

test('one snapshot per day, kept for 30 days, and restore brings back an older copy', async () => {
  const drive = new FakeDrive(); const day0 = new Date(2026, 0, 1, 12).getTime(); const clock = { t: day0 };
  const dev = device(drive, [desk('d', [note('keep'), note('gone')])], clock);
  await dev.engine.sync();
  await dev.engine.sync();
  assert.equal(dev.engine.listSnapshots().length, 1);
  for (let i = 1; i <= 35; i++) { clock.t = new Date(2026, 0, 1 + i, 12).getTime(); dev.boards[0].notes.push(note('x' + i)); await dev.engine.sync(); }
  assert.equal(dev.engine.listSnapshots().length, 30);
  // the oldest kept day (the first two are pruned) has keep, gone and x1..x6
  const oldest = dev.engine.listSnapshots().at(-1);
  assert.equal(oldest, '2026-01-07');
  await dev.engine.restoreSnapshot(oldest);
  const ids = dev.boards[0].notes.map((n) => n.id).sort();
  assert.deepEqual(ids, ['gone', 'keep', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6']);
});

test('a device whose clock is far behind still wins with an edit made after it synced', async () => {
  const drive = new FakeDrive(); const fast = { t: 1_000_000 }, slow = { t: 1000 };
  const A = device(drive, [desk('d', [note('a', { title: 'v0' })])], fast);
  await A.engine.sync();
  const B = device(drive, [desk('d', [])], slow);
  await B.engine.sync();
  fast.t += 10; find(A.boards, 'a').title = 'A edit (fast clock)';
  await A.engine.sync(); await B.engine.sync();
  assert.equal(find(B.boards, 'a').title, 'A edit (fast clock)');
  slow.t += 10; find(B.boards, 'a').title = 'B edit (later, slow clock)';   // later in real order, lower on the clock
  fast.t += 10; find(A.boards, 'a').title = 'A older edit';                  // concurrent with B's, unsynced
  await B.engine.sync(); await A.engine.sync(); await B.engine.sync();
  assert.equal(find(A.boards, 'a').title, find(B.boards, 'a').title, 'both end up identical');
});

test('sync reports how far another device\'s clock runs ahead', async () => {
  const drive = new FakeDrive(); const fast = { t: 10 * 60 * 1000 }, slow = { t: 1000 };
  const A = device(drive, [desk('d', [note('a')])], fast);
  await A.engine.sync();
  const B = device(drive, [desk('d', [])], slow);
  const r = await B.engine.sync();
  assert.ok(r.skewMs >= 9 * 60 * 1000, 'skew reported: ' + r.skewMs);
});

test('first connect to an existing cloud copy: sample desks give way, deleted samples stay deleted', async () => {
  const drive = new FakeDrive(), clock = { t: 1000 };
  // another device's real data: renamed sample desk, one sample note kept and edited, the rest deleted
  const other = device(drive, [desk('board_main_desk', [note('n_welcome_text', { title: 'Mine' }), note('real1')], { title: 'Home' })], clock);
  await other.engine.sync();
  clock.t = 5000;
  // a fresh install: untouched samples with fresh timestamps
  const fresh = device(drive, [desk('board_main_desk', [note('n_welcome_text', { title: 'PaperDesk thought-dumping board' }), note('n_web_preview'), note('n_checklist')], { title: 'Main desk' })], clock);
  await fresh.engine.sync();
  const ids = fresh.boards.flatMap((b) => b.notes.map((n) => n.id)).sort();
  assert.deepEqual(ids, ['n_welcome_text', 'real1'], 'sample notes deleted elsewhere do not come back');
  assert.equal(fresh.boards[0].title, 'Home');
  assert.equal(find(fresh.boards, 'n_welcome_text').title, 'Mine');
});

test('desk order: the side that did not reorder follows the side that did, and nothing is rewritten forever', async () => {
  const base = await C.normalize([desk('a'), desk('b'), desk('c')], {});
  const l = clone(base);                                  // this device did not touch the order
  const r = clone(base); r.order = ['c', 'a', 'b'];       // the other one moved c first
  assert.deepEqual(C.merge3(base, l, r).doc.order, ['c', 'a', 'b']);
  const m1 = C.merge3(base, r, l).doc;                    // and the other way round
  assert.deepEqual(m1.order, ['c', 'a', 'b']);
});

/* ---------- lists merge item by item (desk ink, note ink, checklists, badges, tags) ---------- */

test('ink drawn on both devices, and tags added on both, are all kept', async () => {
  const s1 = { color: '#000', width: 2, points: [[0, 0], [5, 5]] };
  const base = await C.normalize([desk('d', [note('a', { tags: ['work'], scribbles: [] })], { strokes: [s1] })], {});
  const l = clone(base), r = clone(base);
  const s2 = { color: '#f00', width: 2, points: [[1, 1], [9, 9]] }, s3 = { color: '#00f', width: 3, points: [[2, 2], [4, 8]] };
  l.boards.d.strokes.push(s2); l.notes.a.tags.push('home'); l.notes.a.scribbles.push(s2); l.boards.d._t = l.notes.a._t = 10;
  r.boards.d.strokes.push(s3); r.notes.a.tags.push('urgent'); r.notes.a.scribbles.push(s3); r.boards.d._t = r.notes.a._t = 11;
  const { doc, conflicts } = C.merge3(base, l, r);
  assert.equal(doc.boards.d.strokes.length, 3, 'both new desk strokes kept');
  assert.deepEqual(doc.notes.a.tags.slice().sort(), ['home', 'urgent', 'work']);
  assert.equal(doc.notes.a.scribbles.length, 2);
  assert.equal(conflicts, 0);
});

test('a stroke erased on one device while another draws stays erased', async () => {
  const s1 = { color: '#000', width: 2, points: [[0, 0], [5, 5]] }, s2 = { color: '#111', width: 2, points: [[3, 3]] };
  const base = await C.normalize([desk('d', [], { strokes: [s1, s2] })], {});
  const l = clone(base); l.boards.d.strokes = [s2]; l.boards.d._t = 5;                   // erased s1
  const r = clone(base); r.boards.d.strokes.push({ color: '#222', width: 1, points: [[7, 7]] }); r.boards.d._t = 6;
  const { doc } = C.merge3(base, l, r);
  assert.deepEqual(doc.boards.d.strokes.map((s) => s.color), ['#111', '#222']);
});

test('checklist items: ticked here, added there, both kept; items with ids merge field by field', async () => {
  const base = await C.normalize([desk('d', [note('c', { type: 'checklist', tasks: [{ title: 'one', done: false }, { title: 'two', done: false }] })])], {});
  const l = clone(base); l.notes.c.tasks[0].done = true; l.notes.c._t = 10;
  const r = clone(base); r.notes.c.tasks.push({ title: 'three', done: false }); r.notes.c._t = 11;
  let m = C.merge3(base, l, r);
  assert.deepEqual(m.doc.notes.c.tasks, [{ title: 'one', done: true }, { title: 'two', done: false }, { title: 'three', done: false }]);
  assert.equal(m.copies, 0);
  const base2 = await C.normalize([desk('d', [note('c', { tasks: [{ id: 't1', title: 'one', done: false }, { id: 't2', title: 'two', done: false }] })])], {});
  const l2 = clone(base2); l2.notes.c.tasks[0].done = true; l2.notes.c._t = 10;
  const r2 = clone(base2); r2.notes.c.tasks[0].title = 'one!'; r2.notes.c.tasks.reverse(); r2.notes.c._t = 11;
  m = C.merge3(base2, l2, r2);
  assert.deepEqual(m.doc.notes.c.tasks, [{ id: 't2', title: 'two', done: false }, { id: 't1', title: 'one!', done: true }], 'the reorder is followed and both field edits kept');
});

test('the same checklist item retitled on both devices makes a conflict copy and is counted', async () => {
  const base = await C.normalize([desk('d', [note('c', { tasks: [{ id: 't1', title: 'one', done: false }] })])], {});
  const l = clone(base); l.notes.c.tasks[0].title = 'mine'; l.notes.c._t = 10;
  const r = clone(base); r.notes.c.tasks[0].title = 'theirs'; r.notes.c._t = 11;
  const m = C.merge3(base, l, r);
  assert.equal(m.doc.notes.c.tasks[0].title, 'theirs');
  assert.equal(m.conflicts, 1); assert.equal(m.copies, 1);
  // a conflict on a field that is not text (position) counts, but makes no copy
  const l2 = clone(base); l2.notes.c.x = 5; l2.notes.c._t = 10;
  const r2 = clone(base); r2.notes.c.x = 9; r2.notes.c._t = 11;
  const m2 = C.merge3(base, l2, r2);
  assert.equal(m2.conflicts, 1); assert.equal(m2.copies, 0);
});

/* ---------- sync loop cases ---------- */

test('a sync interrupted by a network error loses nothing and finishes next time', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a')])], clock); await A.engine.sync();
  clock.t = 5; A.boards[0].notes.push(note('b'));
  const prov = A.engine.provider; const write = prov.write;
  prov.write = async () => { const e = new Error('offline'); e.code = 'network'; throw e; };
  await assert.rejects(A.engine.sync(), (e) => e.code === 'network');
  assert.ok(find(A.boards, 'b'), 'the local note is still there');
  prov.write = write;
  await A.engine.sync();
  assert.ok(find(C.denormalize(drive.file, []), 'b'), 'uploaded on the next try');
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  assert.ok(find(B.boards, 'a') && find(B.boards, 'b'));
});

test('"Allow these deletions" pressed while a sync is running is not lost', async () => {
  const drive = new FakeDrive(); const clock = { t: 1000 };
  const notes = Array.from({ length: 12 }, (_, i) => note('n' + i));
  const a = device(drive, [desk('d', clone(notes))], clock); await a.engine.sync();
  const b = device(drive, [desk('d', clone(notes))], clock); await b.engine.sync();
  b.boards[0].notes = b.boards[0].notes.slice(4); clock.t = 2000; await b.engine.sync();
  const running = a.engine.sync();                       // pauses on the mass delete
  const allowed = a.engine.sync({ allowDeletes: true }); // pressed while it runs
  await assert.rejects(running, (e) => e.code === 'mass-delete');
  await allowed;
  assert.equal(a.boards[0].notes.length, 8);
});

test('three devices editing at once all end up with every change', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a'), note('b'), note('c')])], clock); await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  const D = device(drive, [desk('d', [])], clock); await D.engine.sync();
  clock.t = 10; find(A.boards, 'a').title = 'A1'; A.boards[0].strokes.push({ color: '#a00', width: 1, points: [[1, 1]] });
  clock.t = 11; find(B.boards, 'b').title = 'B1'; B.boards[0].strokes.push({ color: '#0b0', width: 1, points: [[2, 2]] });
  clock.t = 12; D.boards[0].notes = D.boards[0].notes.filter((n) => n.id !== 'c'); D.boards[0].notes.push(note('d'));
  drive.beforeWrite = () => B.engine.sync();             // B saves while A is mid-sync
  await Promise.all([A.engine.sync(), D.engine.sync()]);
  for (let i = 0; i < 2; i++) for (const dev of [A, B, D]) await dev.engine.sync();
  for (const dev of [A, B, D]) {
    assert.equal(find(dev.boards, 'a').title, 'A1');
    assert.equal(find(dev.boards, 'b').title, 'B1');
    assert.equal(find(dev.boards, 'c'), null);
    assert.ok(find(dev.boards, 'd'));
    assert.deepEqual(dev.boards[0].strokes.map((s) => s.color).sort(), ['#0b0', '#a00']);
  }
});

test('a write overwritten by another device (Google has no "only if unchanged") is detected and merged back', async () => {
  const drive = new FakeDrive(); drive.checkVersion = false; const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a')])], clock); await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  clock.t = 5; A.boards[0].notes.push(note('fromA'));
  clock.t = 6; B.boards[0].notes.push(note('fromB'));
  drive.beforeWrite = () => B.engine.sync();   // B writes between A's read and A's write; A then overwrites B
  await A.engine.sync();
  assert.equal(find(C.denormalize(drive.file, []), 'fromB'), null, 'B\'s write was erased in the cloud');
  await B.engine.sync();                        // B sees its write is not in the file's history
  assert.ok(find(B.boards, 'fromB'), 'B keeps its note instead of reading it as deleted elsewhere');
  assert.ok(find(C.denormalize(drive.file, []), 'fromB'), 'and puts it back in the cloud');
  await A.engine.sync();
  for (const dev of [A, B]) { assert.ok(find(dev.boards, 'fromA')); assert.ok(find(dev.boards, 'fromB')); }
});

test('an unchanged cloud file is not downloaded again', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('a')])], clock); await A.engine.sync();
  await A.engine.sync();
  const before = drive.downloads;
  await A.engine.sync(); await A.engine.sync();
  assert.equal(drive.downloads, before, 'only the version was checked');
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  clock.t = 9; find(B.boards, 'a').title = 'changed'; await B.engine.sync();
  await A.engine.sync();
  assert.equal(find(A.boards, 'a').title, 'changed', 'a new version is downloaded');
});

test('offline edits keep the time they were made', async () => {
  const drive = new FakeDrive(); const clockA = { t: 1000 }, clockB = { t: 1000 };
  const A = device(drive, [desk('d', [note('a')])], clockA); await A.engine.sync();
  const B = device(drive, [desk('d', [])], clockB); await B.engine.sync();
  clockA.t = 2000; find(A.boards, 'a').body = 'offline edit'; await A.engine.track();   // made offline, recorded now
  clockB.t = 3000; find(B.boards, 'a').body = 'newer online edit'; await B.engine.sync();
  clockA.t = 9000; await A.engine.sync();                                               // A comes back online much later
  await B.engine.sync();
  assert.equal(find(A.boards, 'a').body, 'newer online edit');
  assert.equal(find(B.boards, 'a').body, 'newer online edit');
});

test('switching accounts starts afresh instead of deleting notes missing from the new account', async () => {
  const one = new FakeDrive(), two = new FakeDrive(); const clock = { t: 1 };
  const notes = Array.from({ length: 12 }, (_, i) => note('n' + i));
  const store = new Map();
  const A = device(one, [desk('d', clone(notes))], clock, { account: 'me@one', store }); await A.engine.sync();
  const other = device(two, [desk('d', [note('elsewhere')])], clock, { account: 'me@two' }); await other.engine.sync();
  const A2 = device(two, A.boards, clock, { account: 'me@two', store });   // same device, signed in to account two
  await A2.engine.sync();
  assert.equal(A2.boards[0].notes.length, 13, 'all notes kept, and the new account\'s note added');
});

test('when the cloud copy is deleted, attachments are uploaded again', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const big = 'data:image/png;base64,' + 'B'.repeat(5000);
  const A = device(drive, [desk('d', [note('img', { meta: { dataUrl: big } })])], clock); await A.engine.sync();
  drive.file = null; drive.blobs.clear();                 // "Delete hidden app data"
  await A.engine.sync();
  assert.equal(drive.blobs.size, 1, 'the attachment is back');
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  assert.equal(find(B.boards, 'img').meta.dataUrl, big);
});

test('an attachment that fails to upload is skipped and tried again next time', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const big = 'data:image/png;base64,' + 'C'.repeat(5000);
  const A = device(drive, [desk('d', [note('img', { meta: { dataUrl: big } }), note('t')])], clock);
  drive.failBlob = Object.assign(new Error('too big'), { code: 'http', status: 413 });
  const r = await A.engine.sync();
  assert.equal(r.blobErrors, 1);
  assert.ok(drive.file.notes.t, 'the rest still synced');
  drive.failBlob = null; clock.t = 5; find(A.boards, 't').title = 'again';
  await A.engine.sync();
  assert.equal(drive.blobs.size, 1);
});

test('attachments nothing uses are deleted from the cloud after a month, not before', async () => {
  const drive = new FakeDrive(); const clock = { t: Date.UTC(2026, 0, 1) }; drive.clock = clock;
  const big = 'data:image/png;base64,' + 'D'.repeat(5000);
  const A = device(drive, [desk('d', [note('img', { meta: { dataUrl: big } })])], clock); await A.engine.sync();
  clock.t += 86400000; A.boards[0].notes = []; await A.engine.sync();
  assert.equal(drive.blobs.size, 1, 'kept: a snapshot still uses it');
  for (let i = 0; i < 20; i++) { clock.t += 86400000; await A.engine.sync(); }
  assert.equal(drive.blobs.size, 1, 'kept while the daily copy that uses it is kept');
  // a change every day, so daily copies roll over and the one that used the picture is dropped
  for (let i = 0; i < 70; i++) { clock.t += 86400000; A.boards[0].notes.push(note('day' + i)); await A.engine.sync(); }
  assert.equal(drive.blobs.size, 0, 'deleted once no snapshot uses it and it was unused for a month');
});

test('restoring a snapshot fetches attachments this device no longer has', async () => {
  const drive = new FakeDrive(); const clock = { t: new Date(2026, 0, 1, 12).getTime() };
  const big = 'data:image/png;base64,' + 'E'.repeat(5000);
  const A = device(drive, [desk('d', [note('img', { meta: { dataUrl: big } })])], clock); await A.engine.sync();
  const day = A.engine.listSnapshots()[0];
  // a fresh engine on the same device (after a reload) whose notes no longer hold the picture
  A.boards[0].notes = [];
  const A2 = device(drive, A.boards, clock, { store: A.store });
  const r = await A2.engine.restoreSnapshot(day);
  assert.equal(r.missing, 0);
  assert.equal(find(A2.boards, 'img').meta.dataUrl, big);
});

test('devices that renumber or re-lay out notes the same way settle after a few syncs', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  // what the app does while drawing: give every note a rank by its position in the list
  const relayout = (dev) => { for (const b of dev.boards) b.notes.forEach((n, i) => { n.rank = i; }); };
  const mk = (boards) => { const dev = device(drive, boards, clock); const apply = dev.engine.applyBoards; dev.engine.applyBoards = (b) => { apply(b); relayout(dev); }; return dev; };
  const A = mk([desk('d', [note('a'), note('b')])]); relayout(A); await A.engine.sync();
  const B = mk([desk('d', [])]); await B.engine.sync();
  clock.t = 5; A.boards[0].notes.unshift(note('x')); relayout(A);
  clock.t = 6; B.boards[0].notes.push(note('y')); relayout(B);
  for (let i = 0; i < 3; i++) { await A.engine.sync(); await B.engine.sync(); }
  const w = drive.writes;
  for (let i = 0; i < 3; i++) { await A.engine.sync(); await B.engine.sync(); }
  assert.equal(drive.writes, w, 'no more writes once settled');
  assert.deepEqual(A.boards[0].notes.map((n) => n.id + n.rank), B.boards[0].notes.map((n) => n.id + n.rank));
});

test('a recording running on this device is not ended by a sync', async () => {
  const drive = new FakeDrive(); const clock = { t: 1 };
  const A = device(drive, [desk('d', [note('v', { type: 'voice' })])], clock); await A.engine.sync();
  const B = device(drive, [desk('d', [])], clock); await B.engine.sync();
  find(A.boards, 'v').recording = true;
  clock.t = 5; find(B.boards, 'v').title = 'renamed'; await B.engine.sync();
  await A.engine.sync();
  assert.equal(find(A.boards, 'v').title, 'renamed');
  assert.equal(find(A.boards, 'v').recording, true, 'still recording here');
  assert.equal(drive.file.notes.v.recording, undefined, 'and never sent to other devices');
});

test('snapshot days follow this device\'s calendar, not UTC', () => {
  const late = new Date(2026, 4, 3, 23, 30).getTime();
  assert.equal(C.dayOf(late), '2026-05-03');
});
