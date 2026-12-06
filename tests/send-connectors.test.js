const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../web/send-formats.js');
const K = require('../web/send-connectors.js');

// Retries must not really wait in tests: record the waits instead.
const waits = [];
K.timing.sleep = async (ms) => { waits.push(ms); };

const reply = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: (k) => headers[k] ?? null },
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});
const blocked = () => { throw new TypeError('Failed to fetch'); }; // what a CORS refusal looks like
function fakeFetch(handler) {
  const calls = [];
  global.fetch = async (url, opts = {}) => { calls.push({ url: String(url), opts }); return handler(String(url), opts, calls.length); };
  return calls;
}
const items = (n) => Array.from({ length: n }, (_, i) => F.buildItem({ id: 'n' + i, type: 'hyperlink', title: 'Note ' + i, url: 'https://example.com/' + i }));
const ctx = (opts = {}) => ({ desk: 'Desk', opts, progress: () => {} });

test('retry waits: Retry-After seconds or date, Discord retry_after, else 1, 2, 4 s', () => {
  assert.equal(K.retryDelay(200, null, 0), -1);
  assert.equal(K.retryDelay(429, '3', 0), 3000);
  assert.equal(K.retryDelay(429, new Date(10000).toUTCString(), 0, null, 4000), 6000);
  assert.equal(K.retryDelay(429, null, 0, { retry_after: 0.5 }), 500);
  assert.deepEqual([0, 1, 2].map((a) => K.retryDelay(429, null, a)), [1000, 2000, 4000]);
  assert.equal(K.retryDelay(503, null, 0), -1, 'busy without a time is not retried');
  assert.equal(K.retryDelay(503, '2', 0), 2000);
});

test('"too many requests" is retried after the wait, then succeeds', async () => {
  waits.length = 0;
  const calls = fakeFetch((url, opts, n) => (n < 3 ? reply(429, {}, { 'Retry-After': '2' }) : reply(200, { id: 1 })));
  assert.deepEqual(await K.http('https://api.example/x'), { id: 1 });
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [2000, 2000]);
});

test('after a few tries, or a very long wait, it gives up with a clear rate-limit error', async () => {
  fakeFetch(() => reply(429));
  await assert.rejects(K.http('https://api.example/x'), (e) => e.code === 'rate' && /Too many requests/.test(e.message));
  const calls = fakeFetch(() => reply(429, {}, { 'Retry-After': '3600' }));
  await assert.rejects(K.http('https://api.example/x'), (e) => e.code === 'rate');
  assert.equal(calls.length, 1, 'an hour is too long to wait in a dialog');
});

test('the send loop records note ids and marks the rest "Not sent" after a rate limit', async () => {
  let n = 0;
  const out = await K.each(items(4), ctx(), async () => { if (++n === 2) throw new K.SendError('slow down', 'rate'); return { url: 'u' }; });
  assert.deepEqual(out.map((r) => [r.ids[0], r.ok, r.code]), [['n0', true, undefined], ['n1', false, 'rate'], ['n2', false, 'notsent'], ['n3', false, 'notsent']]);
  const other = await K.each(items(3), ctx(), async (it) => { if (it.id === 'n1') throw new K.SendError('bad', 'http'); });
  assert.deepEqual(other.map((r) => r.ok), [true, false, true], 'other errors do not stop the rest');
});

test('batches: one row per batch, or one per item with results matched by position', async () => {
  const seen = [];
  const rows = await K.each(items(25), ctx(), async (chunk) => { seen.push(chunk.length); return chunk.map((it) => ({ url: it.id })); }, { batch: 10, perItem: true });
  assert.deepEqual(seen, [10, 10, 5]);
  assert.equal(rows.length, 25);
  assert.equal(rows[24].url, 'n24');
  const one = await K.each(items(3), ctx(), async () => ({}), { batch: 3, title: () => 'All' });
  assert.deepEqual(one.map((r) => [r.title, r.ids.length]), [['All', 3]]);
  assert.deepEqual(await K.each([], ctx(), async () => ({}), { batch: 0 }), []);
});

test('Slack is posted once, blind, and counted as sent (its webhooks send no CORS headers)', async () => {
  const calls = fakeFetch(() => ({ ok: false, status: 0, type: 'opaque', headers: { get: () => null }, text: async () => '' }));
  const out = await K.C.slack.send(items(2), { url: 'https://hooks.slack.com/services/T/B/X' }, ctx({ combine: 'one' }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.mode, 'no-cors');
  assert.ok(calls[0].opts.body instanceof URLSearchParams);
  assert.equal(out.length, 1);
  assert.ok(out[0].ok && /cannot|confirm/.test(out[0].note));
  assert.deepEqual(out[0].ids, ['n0', 'n1']);
  fakeFetch(blocked);
  const off = await K.C.slack.send(items(1), { url: 'https://hooks.slack.com/x' }, ctx());
  assert.equal(off[0].code, 'net', 'a real network failure is still a failure');
});

test('webhooks: never sent twice, and custom headers are never silently dropped', async () => {
  const base = { url: 'https://hook.example/x' };
  // Simple request (text/plain, no extra headers): it went out, so no second copy.
  let calls = fakeFetch(blocked);
  let r = await K.postHook({ ...base, template: 'hi', contentType: 'text/plain' }, items(1), items(1), ctx());
  assert.equal(calls.length, 1);
  assert.match(r.note, /confirm/);
  // JSON: the pre-flight was refused, nothing arrived, so it is sent once as a simple request.
  calls = fakeFetch((url, opts, n) => (n === 1 ? blocked() : { ok: false, status: 0, type: 'opaque', headers: { get: () => null }, text: async () => '' }));
  r = await K.postHook(base, items(1), items(1), ctx());
  assert.equal(calls.length, 2);
  assert.equal(calls[1].opts.mode, 'no-cors');
  // Authorization header: refused, and reported as not sent rather than resent without it.
  calls = fakeFetch(blocked);
  await assert.rejects(K.postHook({ ...base, headers: 'Authorization: Bearer x' }, items(1), items(1), ctx()), (e) => e.code === 'net' && /nothing was sent/.test(e.message));
  assert.equal(calls.length, 1);
  // A method other than POST: the same.
  calls = fakeFetch(blocked);
  await assert.rejects(K.postHook({ ...base, method: 'PUT' }, items(1), items(1), ctx()));
  assert.equal(calls.length, 1);
});

test('Raindrop sends 150 links in requests of at most 100', async () => {
  const sizes = [];
  fakeFetch((url, opts) => { sizes.push(JSON.parse(opts.body).items.length); return reply(200, { result: true }); });
  const out = await K.C.raindrop.send([...items(150), F.buildItem({ id: 'x', type: 'text', title: 'No link' })], { token: 't' }, ctx());
  assert.deepEqual(sizes, [100, 50]);
  assert.equal(out.filter((r) => r.ok).length, 150);
  assert.equal(out.find((r) => r.ids[0] === 'x').code, 'skipped');
});

test('Trello sends the key and token in a header, not in the address', async () => {
  const calls = fakeFetch((url) => reply(200, url.endsWith('/cards') ? { id: 'c1', shortUrl: 'https://trello.com/c/1' } : { id: 'z' }));
  await K.C.trello.send([F.buildItem({ id: 'a', type: 'text', title: 'Card' })], { key: 'KEY', token: 'TOK', list: 'L1' }, ctx());
  assert.ok(calls.length >= 1);
  for (const c of calls) {
    assert.ok(!/KEY|TOK/.test(c.url), c.url);
    assert.match(c.opts.headers.Authorization, /^OAuth oauth_consumer_key="KEY", oauth_token="TOK"$/);
  }
  const tokenLink = K.C.trello.fields.find((f) => f.key === 'token').action.href({ key: 'KEY' });
  assert.match(tokenLink, /expiration=30days/);
});

test('pickers follow pages, and GitLab uses the server address', async () => {
  const calls = fakeFetch((url) => { const page = Number(new URL(url).searchParams.get('page')); return reply(200, Array.from({ length: page === 1 ? 100 : 7 }, (_, i) => ({ id: page * 1000 + i, path_with_namespace: 'g/p' + i }))); });
  const field = K.C.gitlab.fields.find((f) => f.key === 'project');
  const list = await field.load({ host: 'https://git.example.org/', token: ' t ' });
  assert.equal(list.length, 107);
  assert.ok(calls.every((c) => c.url.startsWith('https://git.example.org/api/v4/projects?')));
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer t', 'tokens are trimmed');
  assert.deepEqual(field.watch, ['host']);
});

test('pickers that a send needs are marked required', () => {
  const req = (conn, key) => K.C[conn].fields.find((f) => f.key === key).required === true;
  for (const [c, k] of [['trello', 'list'], ['trello', 'board'], ['planner', 'plan'], ['asana', 'workspace'], ['linear', 'team'], ['github', 'repo'], ['gitlab', 'project'], ['clickup', 'list'], ['monday', 'board'], ['airtable', 'base'], ['airtable', 'table']]) assert.ok(req(c, k), `${c}.${k}`);
  // Pickers with a sensible default stay optional.
  for (const [c, k] of [['todoist', 'project'], ['onenote', 'section'], ['raindrop', 'collection'], ['gtasks', 'list']]) assert.ok(!req(c, k), `${c}.${k}`);
});
