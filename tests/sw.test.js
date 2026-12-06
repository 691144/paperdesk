// Run with: node --test tests/*.test.js
// The service worker (sw.js) and the launch actions (launch.js), run in a sandbox with a fake Cache Storage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const BASE = 'https://app.test/';
const abs = (u) => new URL(typeof u === 'string' ? u : u.url, BASE).href;

/** Cache Storage in memory, enough of it for sw.js and launch.js. */
function fakeCaches() {
  const all = new Map();
  const strip = (u) => u.split('?')[0];
  const cacheOf = (name) => {
    if (!all.has(name)) {
      const m = new Map();
      all.set(name, {
        entries: m,
        put: async (req, res) => { m.set(abs(req), res); },
        match: async (req, o = {}) => { const k = abs(req); if (m.has(k)) return m.get(k).clone(); if (o.ignoreSearch) for (const [x, r] of m) if (strip(x) === strip(k)) return r.clone(); return undefined; },
        keys: async () => [...m.keys()].map((u) => ({ url: u })),
        delete: async (req) => m.delete(abs(req)),
        addAll: async (reqs) => {   // as in browsers, a repeated request fails the whole call (and so the install)
          const urls = reqs.map(abs);
          if (new Set(urls).size !== urls.length) throw new DOMException('Cache.addAll(): duplicate requests', 'InvalidStateError');
          for (const u of urls) m.set(u, new Response('cached ' + u));
        },
      });
    }
    return all.get(name);
  };
  return {
    all,
    open: async (name) => cacheOf(name),
    keys: async () => [...all.keys()],
    delete: async (name) => all.delete(name),
    match: async (req, o) => { for (const name of all.keys()) { const hit = await cacheOf(name).match(req, o); if (hit) return hit; } return undefined; },
  };
}

function loadSw({ caches = fakeCaches(), fetch = async () => new Response('net') } = {}) {
  const listeners = {};
  const self = { addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting() {}, clients: { claim() {} }, registration: { scope: BASE } };
  class Req extends Request { constructor(u, o) { super(typeof u === 'string' ? new URL(u, BASE).href : u, o); } }
  const ctx = vm.createContext({ self, caches, fetch, location: new URL(BASE + 'sw.js'), URL, Request: Req, Response, setTimeout, clearTimeout, Promise, console });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../web/sw.js'), 'utf8'), ctx);
  const fire = async (type, extra = {}) => {
    let waited = null, responded = null;
    listeners[type]({ ...extra, waitUntil: (p) => { waited = p; }, respondWith: (p) => { responded = p; } });
    if (waited) await waited;
    return responded ? await responded : null;
  };
  return { ctx, caches, fire };
}

test('sw: the app version cache is current and old app caches are removed; libraries, shares and AI models stay', async () => {
  const sw = loadSw();
  const name = vm.runInContext('CACHE', sw.ctx), libs = vm.runInContext('LIBS', sw.ctx);
  for (const n of ['paperdesk-v28', name, 'paperdesk-libs-v1', libs, 'paperdesk-fonts-v1', 'paperdesk-share', 'transformers-cache']) await sw.caches.open(n);
  await sw.fire('install');
  assert.ok((await sw.caches.open(name)).entries.has(BASE + 'index.html'), 'the shell is cached on install');
  assert.ok((await sw.caches.open(name)).entries.has(BASE + 'fonts/Geist-Variable.woff2'), 'the fonts are part of the shell');
  await sw.fire('activate');
  assert.deepEqual([...sw.caches.all.keys()].sort(), [name, libs, 'paperdesk-share', 'transformers-cache'].sort());
});

test('sw: library files of old versions are pruned, two newest of each package stay', async () => {
  const sw = loadSw();
  const stale = vm.runInContext('staleLibUrls', sw.ctx);
  const u = (p) => BASE + 'vendor/' + p;
  const urls = [u('transformers@4.2.0/a.js'), u('transformers@4.10.1/a.js'), u('transformers@4.3.1/a.js'), u('pdfjs-dist@6.5.438/pdf.min.mjs'), u('anthropic-sdk@1.17.0/anthropic-sdk.mjs'), u('tessdata/4.0.0_best_int/eng.traineddata.gz')];
  assert.deepEqual(Array.from(stale(urls)), [u('transformers@4.2.0/a.js')], 'numeric order: 4.10 is newer than 4.3; unversioned folders stay');
  const libs = await sw.caches.open(vm.runInContext('LIBS', sw.ctx));
  for (const x of urls) await libs.put(x, new Response('lib'));
  await sw.fire('activate');
  assert.equal(libs.entries.size, 5);
});

test('sw: vendor libraries go to their own cache, so a new app version does not download them again', async () => {
  let fetched = 0;
  const sw = loadSw({ fetch: async () => { fetched++; return new Response('lib'); } });
  const req = new Request(BASE + 'vendor/pdfjs-dist@6.5.438/pdf.min.mjs');
  await sw.fire('fetch', { request: req });
  assert.ok((await sw.caches.open(vm.runInContext('LIBS', sw.ctx))).entries.has(req.url));
  await sw.fire('activate');
  await sw.fire('fetch', { request: req });
  assert.equal(fetched, 1, 'served from the cache after the update');
});

test('sw: nothing is fetched from a CDN any more', () => {
  const src = fs.readFileSync(path.join(__dirname, '../web/sw.js'), 'utf8');
  assert.doesNotMatch(src, /jsdelivr|fonts\.g(oogleapis|static)/);
});

test('sw: the app page is stored as index.html and answers offline', async () => {
  let online = true;
  const sw = loadSw({ fetch: async () => { if (!online) throw new TypeError('offline'); return new Response('<html>app</html>'); } });
  await sw.fire('fetch', { request: { url: BASE + '?share=1', method: 'GET', mode: 'navigate' } });
  const name = vm.runInContext('CACHE', sw.ctx);
  assert.ok((await sw.caches.open(name)).entries.has(BASE + 'index.html'));
  online = false;
  const res = await sw.fire('fetch', { request: { url: BASE, method: 'GET', mode: 'navigate' } });
  assert.equal(await res.text(), '<html>app</html>');
});

const shareRequest = (fields) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return new Request(BASE + 'share-target', { method: 'POST', body: f });
};

test('sw: a second share does not wipe the first; a failed share is reported', async () => {
  const sw = loadSw();
  const r1 = await sw.fire('fetch', { request: shareRequest({ title: 'One', text: 'first', files: new File(['hello'], 'a.txt', { type: 'text/plain' }) }) });
  await new Promise((r) => setTimeout(r, 5));
  await sw.fire('fetch', { request: shareRequest({ title: 'Two', url: 'https://example.com/x' }) });
  assert.equal(r1.status, 303);
  assert.match(r1.headers.get('Location'), /index\.html\?share=1$/);
  const share = await sw.caches.open('paperdesk-share');
  const metas = [...share.entries.keys()].filter((k) => k.endsWith('/meta'));
  assert.equal(metas.length, 2, 'both shares are kept');
  const bad = await sw.fire('fetch', { request: new Request(BASE + 'share-target', { method: 'POST', body: 'not a form', headers: { 'Content-Type': 'text/plain' } }) });
  assert.match(bad.headers.get('Location'), /share=failed$/);
  return sw;
});

/* ---------- launch.js ---------- */

function loadLaunch({ caches, search = '' }) {
  const added = [], toasts = [];
  let flushed = 0;
  const S = { boards: [{ notes: [] }] };
  const A = {
    S, toast: (m) => toasts.push(m), openDialog() {}, icon: () => '', host: (u) => new URL(u).host,
    addNote: (o) => { const n = { id: 'n' + added.length, ...o }; S.boards[0].notes.push(n); added.push(n); return n; },
    addFilesNow: (files) => Promise.all(files.map((f) => { const n = { id: 'f' + added.length, title: f.name, meta: {} }; S.boards[0].notes.push(n); added.push(n); return new Promise((done) => setTimeout(() => { n.meta.dataUrl = 'data:' + f.type + ';base64,'; done(); }, 20)); })).then(() => undefined),
    flushSave: async () => { flushed++; },
  };
  const window = { PaperDeskApp: A };
  const ctx = vm.createContext({ window, caches, location: { search, pathname: '/' }, history: { replaceState() {} }, URLSearchParams, URL, File, setTimeout, Promise });
  window.caches = caches;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../web/launch.js'), 'utf8'), ctx);
  return { L: window.PaperDeskLaunch, added, toasts, flushed: () => flushed };
}

test('launch: every waiting share becomes notes, and is removed only after they are saved', async () => {
  const sw = loadSw();
  await sw.fire('fetch', { request: shareRequest({ title: 'One', text: 'first line\nsecond', files: new File(['hello'], 'a.txt', { type: 'text/plain' }) }) });
  await new Promise((r) => setTimeout(r, 5));
  await sw.fire('fetch', { request: shareRequest({ text: 'see https://example.com/page now' }) });
  const share = await sw.caches.open('paperdesk-share');
  let deletedBeforeSave = false;
  const del = share.delete;
  const app = loadLaunch({ caches: sw.caches });
  share.delete = async (k) => { if (!app.flushed()) deletedBeforeSave = true; return del(k); };
  const n = await app.L.handleShare();
  assert.equal(n, 3);
  assert.deepEqual(app.added.map((x) => x.type || 'file'), ['text', 'file', 'hyperlink']);
  assert.equal(app.added[0].title, 'One');
  assert.equal(app.added[2].url, 'https://example.com/page');
  assert.equal(app.added[2].title, 'example.com');
  assert.ok(app.added[1].meta.dataUrl, 'the file was read before saving');
  assert.equal(share.entries.size, 0, 'nothing left waiting');
  assert.equal(deletedBeforeSave, false);
});

test('launch: a share kept by an older version (one "share-meta") is still added', async () => {
  const caches = fakeCaches();
  const share = await caches.open('paperdesk-share');
  await share.put('./share-meta', new Response(JSON.stringify({ title: 'Old', text: 'kept', url: '', files: [] })));
  const app = loadLaunch({ caches });
  assert.equal(await app.L.handleShare(), 1);
  assert.equal(app.added[0].title, 'Old');
  assert.equal(share.entries.size, 0);
});

test('launch: shares are taken oldest first, and a link without a title uses its site', () => {
  const app = loadLaunch({ caches: fakeCaches() });
  const list = app.L.pendingShares([BASE + 'share/b/meta', BASE + 'share/b/file-0', BASE + 'share/a/meta']);
  assert.deepEqual([...list].map((s) => s.id), ['a', 'b']);
  assert.equal(list[1].belongs(BASE + 'share/b/file-0'), true);
  assert.equal(list[0].belongs(BASE + 'share/b/file-0'), false);
  assert.deepEqual({ ...app.L.shareNote({ text: 'Hello\nworld' }) }, { type: 'text', title: 'Hello', body: 'world' });
});
