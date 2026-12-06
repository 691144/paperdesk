// Stored files are Blobs; data URLs (text form) are made only when something needs them.
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../web/files-core.js');
const Sync = require('../web/sync-core.js');

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3, 250, 251, 252, 253, 254, 255]);
const url = 'data:image/png;base64,' + png.toString('base64');

test('parseDataUrl: type, encoding and head', () => {
  const p = F.parseDataUrl(url);
  assert.equal(p.mime, 'image/png'); assert.equal(p.base64, true); assert.equal(p.head, 'data:image/png;base64,');
  assert.equal(F.parseDataUrl('data:text/plain;charset=utf-8,hi%20there').base64, false);
  assert.equal(F.parseDataUrl('https://example.com/a.png'), null);
  assert.equal(F.parseDataUrl('data:;base64,AAAA').mime, 'text/plain');
});

test('a data URL becomes a Blob with the same bytes and type, and back to the same text', async () => {
  const blob = F.dataUrlToBlob(url);
  assert.equal(blob.type, 'image/png'); assert.equal(blob.size, png.length);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), png);
  assert.equal(await F.blobToDataUrl(blob, 'data:image/png;base64,'), url);
  assert.equal(await F.blobToDataUrl(blob), url);
});

test('text data URLs (percent-encoded) keep their characters, Greek included', async () => {
  const blob = F.dataUrlToBlob('data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg>Καλημέρα</svg>'));
  assert.equal(await blob.text(), '<svg>Καλημέρα</svg>');
});

test('a big file survives the round trip (chunked encoding)', async () => {
  const big = Buffer.alloc(300000, 7); big[12345] = 200;
  const text = 'data:application/pdf;base64,' + big.toString('base64');
  assert.equal(await F.blobToDataUrl(F.dataUrlToBlob(text)), text);
});

test('garbage gives an empty file, not an error', () => {
  assert.equal(F.dataUrlToBytes('nonsense').length, 0);
  assert.equal(F.dataUrlToBlob('').size, 0);
});

test('sync: a file held as a short address is hashed and uploaded as the same data URL as before', async () => {
  const addr = 'blob:http://x/abc';
  const local = new Sync.BlobStore(undefined, { is: (v) => v === addr, data: async () => url });
  const plain = new Sync.BlobStore();
  const boards = (v) => [{ id: 'b1', name: 'D', notes: [{ id: 'n1', type: 'screenClip', url: '', meta: { dataUrl: v.padEnd(v.length) } }] }];
  const big = 'data:image/png;base64,' + Buffer.alloc(5000, 3).toString('base64');
  const local2 = new Sync.BlobStore(undefined, { is: (v) => v === addr, data: async () => big });
  const a = await Sync.normalize(boards(addr), { blobs: local2 });
  const b = await Sync.normalize(boards(big), { blobs: plain });
  assert.deepEqual(a.notes.n1.meta, b.notes.n1.meta);
  assert.match(a.notes.n1.meta.dataUrl, /^pdblob:/);
  assert.equal(local2.get(a.notes.n1.meta.dataUrl.slice(7)), big);
  assert.equal(local.isLocal('data:x'), false);
});
