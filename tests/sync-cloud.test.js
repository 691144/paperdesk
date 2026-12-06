// Run with: node --test tests/*.test.js
// sync-cloud.js against fake Google Drive and OneDrive servers (a fake fetch).
const test = require('node:test');
const assert = require('node:assert/strict');

/* ---------- a browser-like setting for sync-cloud.js ---------- */
const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.location = { origin: 'https://app.test', pathname: '/', hash: '', search: '', assign() {} };
globalThis.history = { replaceState() {} };
globalThis.PDSyncCore = require('../web/sync-core.js');
require('../web/sync-cloud.js');
const Cloud = globalThis.PDCloud;
const C = globalThis.PDSyncCore;
const sleeps = [];
Cloud._test.timing.sleep = async (ms) => { sleeps.push(ms); };
const { request, retryAfterMs, payload } = Cloud._test;

const json = (v, status = 200, headers = {}) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const header = (opts, name) => { const h = opts.headers || {}; const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase()); return k ? h[k] : null; };
const text = (body) => (typeof body === 'string' ? body : new TextDecoder().decode(body));
const docWith = (...ids) => { const d = C.emptyDoc(); d.order = ['d']; d.boards.d = { id: 'd', title: 'd', _t: 1 }; for (const id of ids) d.notes[id] = { type: 'text', title: id, _b: 'd', _o: 0, _t: 1 }; return d; };
function signIn() {
  store.set('pd.auth.google', JSON.stringify({ access: 'g-token', exp: Date.now() + 3600e3, scopes: ['https://www.googleapis.com/auth/drive.appdata'], hint: 'me@gmail.test' }));
  store.set('pd.auth.microsoft', JSON.stringify({ access: 'm-token', exp: Date.now() + 3600e3, refresh: 'r-token', hint: 'me@outlook.test' }));
}

/* ---------- fake Google Drive ---------- */
function fakeGoogle() {
  const g = { files: new Map(), next: 1, sessions: new Map(), downloads: 0, calls: [], hook: null };
  g.add = (name, content, created = Date.now()) => { const id = 'f' + g.next++; g.files.set(id, { id, name, content, version: 1, createdTime: new Date(created).toISOString() }); return id; };
  const save = (id, name, content) => {
    if (id) { const f = g.files.get(id); f.content = content; f.version++; return f; }
    const nid = g.add(name, content); return g.files.get(nid);
  };
  g.fetch = async (url, opts = {}) => {
    const u = new URL(url); const method = (opts.method || 'GET').toUpperCase();
    g.calls.push(method + ' ' + u.pathname);
    if (g.hook) { const r = await g.hook(u, method, opts); if (r) return r; }
    if (header(opts, 'Authorization') !== 'Bearer g-token') return json({ error: 'unauthorized' }, 401);
    let m;
    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      const q = u.searchParams.get('q');
      const name = (/name = '([^']+)'/.exec(q) || [])[1];
      const list = [...g.files.values()].filter((f) => (name ? f.name === name : f.name.startsWith('blob-'))).sort((a, b) => a.createdTime.localeCompare(b.createdTime));
      return json({ files: list.map((f) => ({ id: f.id, name: f.name, version: String(f.version), createdTime: f.createdTime })) });
    }
    if ((m = /^\/drive\/v3\/files\/(\w+)$/.exec(u.pathname))) {
      const f = g.files.get(m[1]);
      if (!f) return json({}, 404);
      if (method === 'DELETE') { g.files.delete(f.id); return new Response(null, { status: 204 }); }
      g.downloads++; return new Response(f.content);
    }
    if ((m = /^\/upload\/drive\/v3\/files(?:\/(\w+))?$/.exec(u.pathname))) {
      const id = m[1] || null, type = u.searchParams.get('uploadType');
      if (type === 'resumable') {
        const meta = JSON.parse(opts.body || '{}'); const sid = String(g.next++);
        g.sessions.set(sid, { id, name: meta.name, total: Number(header(opts, 'X-Upload-Content-Length')), parts: [] });
        return new Response(null, { status: 200, headers: { Location: 'https://www.googleapis.com/upload/session/' + sid } });
      }
      if (type === 'multipart') {
        const boundary = /boundary=(\S+)/.exec(header(opts, 'Content-Type'))[1];
        const parts = opts.body.split('--' + boundary).slice(1, 3).map((p) => p.slice(p.indexOf('\r\n\r\n') + 4, -2));
        const f = save(null, JSON.parse(parts[0]).name, parts[1]);
        return json({ id: f.id, version: String(f.version) });
      }
      const f = save(id, null, text(opts.body));
      return json({ id: f.id, version: String(f.version) });
    }
    if ((m = /^\/upload\/session\/(\d+)$/.exec(u.pathname)) && method === 'PUT') {
      const s = g.sessions.get(m[1]); const range = header(opts, 'Content-Range');
      const got = s.parts.reduce((n, p) => n + p.length, 0);
      if (/^bytes \*\//.test(range)) return new Response(null, { status: 308, headers: got ? { Range: `bytes=0-${got - 1}` } : {} });
      const [, a, b] = /bytes (\d+)-(\d+)\//.exec(range).map(Number);
      if (a !== got) return json({ error: 'wrong offset' }, 400);
      s.parts.push(Buffer.from(opts.body));
      if (b + 1 < s.total) return new Response(null, { status: 308, headers: { Range: `bytes=0-${b}` } });
      const f = save(s.id, s.name, Buffer.concat(s.parts).toString('utf8'));
      return json({ id: f.id, version: String(f.version) });
    }
    return json({ error: 'not found ' + u.pathname }, 404);
  };
  return g;
}

/* ---------- fake OneDrive ---------- */
function fakeOneDrive() {
  const o = { items: new Map(), n: 1, token: null, calls: [], hook: null, sessions: new Map() };
  const keyOf = (url) => decodeURIComponent(/approot:\/([^:?]+)/.exec(url)?.[1] || '');
  const put = (key, content) => { const it = { content, eTag: `"e${o.n++}"` }; o.items.set(key, it); return it; };
  o.fetch = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase(); o.calls.push(method + ' ' + url);
    if (o.hook) { const r = await o.hook(url, method, opts); if (r) return r; }
    if (url.startsWith('https://login.microsoftonline.com/')) return o.token(new URLSearchParams(opts.body));
    if (url.startsWith('https://upload.test/')) {
      const s = o.sessions.get(url);
      if (method === 'GET') return json({ nextExpectedRanges: [`${s.parts.reduce((n, p) => n + p.length, 0)}-`] });
      const [, a, b, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(header(opts, 'Content-Range')).map(Number);
      if (header(opts, 'Authorization')) return json({ error: 'no token on upload urls' }, 401);
      s.parts.push(Buffer.from(opts.body));
      if (b + 1 < total) return json({ nextExpectedRanges: [`${b + 1}-`] }, 202);
      return json({ eTag: put(s.key, Buffer.concat(s.parts).toString('utf8')).eTag }, 201);
    }
    if (header(opts, 'Authorization') !== 'Bearer m-token' && header(opts, 'Authorization') !== 'Bearer m-token-2') return json({ error: { code: 'InvalidAuthenticationToken' } }, 401);
    const key = keyOf(url); const it = o.items.get(key);
    if (url.includes(':/createUploadSession')) {
      if (header(opts, 'If-Match') && (!it || it.eTag !== header(opts, 'If-Match'))) return json({}, 412);
      const uploadUrl = 'https://upload.test/s/' + o.n++; o.sessions.set(uploadUrl, { key, parts: [] });
      return json({ uploadUrl });
    }
    if (url.includes(':/content')) {
      if (method === 'GET') return it ? new Response(it.content) : json({}, 404);
      if (method === 'PUT') {
        if (header(opts, 'If-Match') && (!it || it.eTag !== header(opts, 'If-Match'))) return json({ error: { code: 'resourceModified' } }, 412);
        if (url.includes('conflictBehavior=fail') && it) return json({ error: { code: 'nameAlreadyExists' } }, 409);
        return json({ eTag: put(key, text(opts.body)).eTag }, 201);
      }
    }
    if (method === 'GET') return it ? json({ eTag: it.eTag }) : json({}, 404);
    return json({}, 404);
  };
  return o;
}

/* ---------- requests: retries, back-off, Retry-After ---------- */

test('Retry-After is read as seconds or as a date', () => {
  assert.equal(retryAfterMs('3'), 3000);
  assert.equal(retryAfterMs(new Date(Date.now() + 10000).toUTCString(), Date.now()) > 8000, true);
  assert.equal(retryAfterMs(null), null);
  assert.equal(retryAfterMs('soon'), null);
});

test('a temporary server error is retried after a growing wait; Retry-After is honoured', async () => {
  const seen = [];
  globalThis.fetch = async () => { seen.push(1); return seen.length === 1 ? new Response('', { status: 503, headers: { 'Retry-After': '2' } }) : seen.length === 2 ? new Response('', { status: 502 }) : new Response('fine'); };
  sleeps.length = 0;
  const res = await request('https://x.test/a');
  assert.equal(await res.text(), 'fine');
  assert.equal(seen.length, 3);
  assert.equal(sleeps[0], 2000, 'waited as the server asked');
  assert.ok(sleeps[1] > 0 && sleeps[1] < 2000, 'then a short back-off');
});

test('a POST is not repeated after a 5xx (it may have been carried out), but is after a 429', async () => {
  let n = 0;
  globalThis.fetch = async () => { n++; return new Response('', { status: 500 }); };
  assert.equal((await request('https://x.test/a', { method: 'POST' })).status, 500); assert.equal(n, 1);
  n = 0; globalThis.fetch = async () => (++n === 1 ? new Response('', { status: 429 }) : new Response('ok'));
  assert.equal((await request('https://x.test/a', { method: 'POST' })).status, 200); assert.equal(n, 2);
});

test('a long Retry-After is left to the caller, and the error says how long to wait', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  g.hook = () => new Response('slow down', { status: 429, headers: { 'Retry-After': '120' } });
  await assert.rejects(Cloud.providers.google.read(), (e) => e.status === 429 && e.retryAfterMs === 120000);
});

test('a network failure is retried, then reported as offline', async () => {
  let n = 0; globalThis.fetch = async () => { n++; throw new TypeError('Failed to fetch'); };
  await assert.rejects(request('https://x.test/a'), (e) => e.code === 'network');
  assert.equal(n, 4, 'first try and three retries');
});

/* ---------- Google Drive ---------- */

test('Google: a version that changed since reading is refused as a conflict', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  const id = g.add('paperdesk-sync.json', payload(docWith('a')));
  const p = Cloud.providers.google;
  const r = await p.read();
  g.files.get(id).version++;   // another device wrote meanwhile
  await assert.rejects(p.write(docWith('a', 'b'), r.version, {}), (e) => e.code === 'conflict');
  const v = await p.write(docWith('a', 'b'), String(g.files.get(id).version), { writeId: 'w1', lineage: [] });
  assert.equal(v, String(g.files.get(id).version), 'the new version comes back');
  assert.equal(JSON.parse(g.files.get(id).content).writeId, 'w1');
});

test('Google: an unchanged file is not downloaded again', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  g.add('paperdesk-sync.json', payload(docWith('a')));
  const p = Cloud.providers.google;
  const r = await p.read();
  assert.equal(g.downloads, 1);
  const again = await p.read(r.version);
  assert.deepEqual(again, { unchanged: true, version: r.version });
  assert.equal(g.downloads, 1);
});

test('Google: duplicate sync files are merged into the oldest and the others removed', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  const first = g.add('paperdesk-sync.json', payload(docWith('a'), { writeId: 'wA', lineage: [] }), 1000);
  g.add('paperdesk-sync.json', payload(docWith('b'), { writeId: 'wB', lineage: [] }), 2000);
  const r = await Cloud.providers.google.read();
  assert.deepEqual(Object.keys(r.doc.notes).sort(), ['a', 'b']);
  assert.ok(r.lineage.includes('wA') && r.lineage.includes('wB'), 'neither device thinks its write was lost');
  assert.deepEqual([...g.files.keys()], [first], 'only the oldest file is left');
  assert.deepEqual(Object.keys(JSON.parse(g.files.get(first).content).doc.notes).sort(), ['a', 'b']);
});

test('Google: a 401 drops the expired token and asks to sign in again', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  g.hook = () => json({ error: 'expired' }, 401);
  await assert.rejects(Cloud.providers.google.read(), (e) => e.code === 'auth');
  assert.equal(JSON.parse(store.get('pd.auth.google')).access, undefined);
});

test('Google: a sync file from a newer PaperDesk is not merged or overwritten', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  g.add('paperdesk-sync.json', JSON.stringify({ app: 'PaperDesk', format: 2, doc: docWith('a') }));
  await assert.rejects(Cloud.providers.google.read(), (e) => e.code === 'format');
});

test('Google: an attachment over 4 MB goes up in parts and resumes after a lost part', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  const big = 'data:image/png;base64,' + 'x'.repeat(9 * 1024 * 1024);
  let dropped = false;
  g.hook = (u, method, opts) => {
    if (/\/upload\/session\//.test(u.pathname) && !dropped && /^bytes [1-9]/.test(header(opts, 'Content-Range'))) { dropped = true; throw new TypeError('connection reset'); }
    return null;
  };
  await Cloud.providers.google.writeBlob('abc123', big);
  const f = [...g.files.values()].find((x) => x.name === 'blob-abc123.txt');
  assert.ok(f, 'stored');
  assert.equal(f.content.length, big.length, 'every byte arrived once');
  assert.ok(dropped, 'a part was lost on the way');
  assert.ok(!g.calls.some((c) => c.includes('uploadType=multipart')), 'no simple upload was tried');
  assert.equal(await Cloud.providers.google.readBlob('abc123'), big);
});

test('Google: attachments are listed and deleted (all copies of one)', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  g.add('blob-aa.txt', 'x', 1000); g.add('blob-aa.txt', 'x', 2000); g.add('blob-bb.txt', 'y', 3000); g.add('paperdesk-sync.json', payload(docWith()));
  const p = Cloud.providers.google;
  assert.deepEqual((await p.listBlobs()).map((b) => b.hash).sort(), ['aa', 'aa', 'bb']);
  await p.deleteBlob('aa');
  assert.deepEqual([...g.files.values()].map((f) => f.name).sort(), ['blob-bb.txt', 'paperdesk-sync.json']);
});

test('Google: disconnecting sync keeps a sign-in that Send to also uses', async () => {
  signIn(); const g = fakeGoogle(); globalThis.fetch = g.fetch;
  const p = Cloud.providers.google;
  assert.equal(await p.disconnect({ keepForSend: true }), true, 'sync-only sign-in is removed');
  assert.equal(p.connected, false);
  store.set('pd.auth.google', JSON.stringify({ access: 'g-token', exp: Date.now() + 3600e3, scopes: ['https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/tasks'] }));
  assert.equal(await p.disconnect({ keepForSend: true }), false, 'kept for Send');
  assert.equal(p.connected, true);
});

/* ---------- OneDrive ---------- */

test('OneDrive: 412 and 409 are conflicts', async () => {
  signIn(); const o = fakeOneDrive(); globalThis.fetch = o.fetch;
  const p = Cloud.providers.microsoft;
  const v1 = await p.write(docWith('a'), null, { writeId: 'w1' });
  assert.ok(v1);
  await assert.rejects(p.write(docWith('b'), null, {}), (e) => e.code === 'conflict', 'creating over an existing file');
  await assert.rejects(p.write(docWith('b'), '"stale"', {}), (e) => e.code === 'conflict', 'writing over a changed file');
  const r = await p.read();
  assert.equal(r.version, v1); assert.equal(r.writeId, 'w1');
  assert.deepEqual(await p.read(v1), { unchanged: true, version: v1 });
});

test('OneDrive: a 401 renews the token with the refresh token and retries', async () => {
  signIn(); const o = fakeOneDrive(); globalThis.fetch = o.fetch;
  let refreshed = 0;
  o.token = (form) => { refreshed++; assert.equal(form.get('refresh_token'), 'r-token'); return json({ access_token: 'm-token-2', refresh_token: 'r-token-2', expires_in: 3600 }); };
  store.set('pd.auth.microsoft', JSON.stringify({ access: 'old', exp: Date.now() + 3600e3, refresh: 'r-token' }));
  assert.equal(await Cloud.providers.microsoft.read(), null);
  assert.equal(refreshed, 1);
  assert.equal(JSON.parse(store.get('pd.auth.microsoft')).refresh, 'r-token-2');
});

test('OneDrive: a server error while renewing keeps the refresh token; a revoked one is dropped', async () => {
  signIn(); const o = fakeOneDrive(); globalThis.fetch = o.fetch;
  store.set('pd.auth.microsoft', JSON.stringify({ exp: 0, refresh: 'r-token' }));
  o.token = () => json({ error: 'temporarily_unavailable' }, 503);
  await assert.rejects(Cloud.providers.microsoft.read(), (e) => e.code === 'http' && e.status === 503);
  assert.equal(JSON.parse(store.get('pd.auth.microsoft')).refresh, 'r-token', 'still there');
  o.token = () => json({ error: 'invalid_grant', error_description: 'AADSTS70000: The refresh token has expired.' }, 400);
  await assert.rejects(Cloud.providers.microsoft.read(), (e) => e.code === 'auth');
  assert.equal(JSON.parse(store.get('pd.auth.microsoft')).refresh, undefined, 'dropped: it can never work again');
});

test('OneDrive: a big file goes through an upload session in parts', async () => {
  signIn(); const o = fakeOneDrive(); globalThis.fetch = o.fetch;
  const big = 'data:application/pdf;base64,' + 'y'.repeat(7 * 1024 * 1024);
  await Cloud.providers.microsoft.writeBlob('cafe', big);
  assert.equal(await Cloud.providers.microsoft.readBlob('cafe'), big);
  assert.ok(o.calls.filter((c) => c.startsWith('PUT https://upload.test/')).length >= 2, 'sent in more than one part');
});
