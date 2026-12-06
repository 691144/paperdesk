// The third-party code in web/vendor (and the fonts in web/fonts) is copied by tools/vendor.mjs, which records each
// file's SHA-256 in web/vendor/manifest.json. These tests catch a changed, missing or unlisted file, and any
// app file that would still load code or fonts from a CDN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WEB = path.join(__dirname, '../web');
const manifest = JSON.parse(fs.readFileSync(path.join(WEB, 'vendor/manifest.json'), 'utf8'));
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const rel = (f) => path.relative(WEB, f).split(path.sep).join('/');

test('every vendored file matches the hash in the manifest', () => {
  const files = Object.entries(manifest.files);
  assert.ok(files.length > 50);
  for (const [f, hash] of files) {
    const p = path.join(WEB, f);
    assert.ok(fs.existsSync(p), `missing: ${f}`);
    assert.equal(crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'), hash, `changed: ${f} (run tools/vendor.mjs)`);
  }
});

test('nothing in vendor/ or fonts/ is missing from the manifest', () => {
  const listed = new Set(Object.keys(manifest.files));
  for (const f of [...walk(path.join(WEB, 'vendor')), ...walk(path.join(WEB, 'fonts'))].map(rel)) {
    if (f === 'vendor/manifest.json') continue;
    assert.ok(listed.has(f), `not in the manifest: ${f}`);
  }
});

test('every package has a licence file and a recorded integrity hash', () => {
  for (const p of manifest.packages) {
    assert.ok(p.integrity || p.bundled, `${p.name}: no integrity`);
    assert.ok(Object.keys(manifest.files).some((f) => f.startsWith(p.dest + '/') && /LICENSE/i.test(f)), `${p.name}: no licence in ${p.dest}`);
  }
});

test('no app file loads code or fonts from a CDN', () => {
  for (const f of walk(WEB).filter((x) => /\.(js|mjs|html|css|json)$/.test(x) && !rel(x).startsWith('vendor/'))) {
    const src = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /cdn\.jsdelivr\.net|unpkg\.com|fonts\.googleapis\.com|fonts\.gstatic\.com|esm\.sh|cdnjs\./, rel(f));
  }
});

test('every vendor path the app names exists', () => {
  const names = new Set();
  for (const f of walk(WEB).filter((x) => /\.(js|html|css)$/.test(x) && !rel(x).startsWith('vendor/'))) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/(?:\.\/)?((?:vendor|fonts)\/[A-Za-z0-9@._\-/]+)/g)) names.add(m[1]);
  }
  assert.ok(names.size >= 10);
  for (const n of names) {
    const p = path.join(WEB, n.replace(/\/$/, ''));
    assert.ok(fs.existsSync(p), `not found: web/${n}`);
  }
});
