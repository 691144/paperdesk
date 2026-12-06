// Claude and OpenAI-compatible answers are read by one loop: each provider's stream becomes the same events.
// The Claude side runs the real vendored Anthropic SDK against a fake server, so no key or network is needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const R = require('../web/ai-render.js');

const SDK = pathToFileURL(path.join(__dirname, '../web/vendor/anthropic-sdk@1.17.0/anthropic-sdk.mjs')).href;
const enc = new TextEncoder();
/** A response body that hands out the text in the given pieces (split anywhere, even inside a character). */
function body(pieces, onCancel) {
  const bytes = pieces.map((p) => (typeof p === 'string' ? enc.encode(p) : p));
  let i = 0;
  return new ReadableStream({ pull(c) { if (i < bytes.length) c.enqueue(bytes[i++]); else c.close(); }, cancel() { onCancel?.(); } });
}
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');
const claudeStream = (texts, stop) => sse([
  { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 1 } } },
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  ...texts.map((t) => ({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } })),
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 9 } },
  { type: 'message_stop' },
]);
async function sdkClient(reply) {
  const { default: Anthropic } = await import(SDK);
  const seen = [];
  const fetch = async (url, init) => { seen.push({ url: String(url), init }); return reply(init); };
  return { Anthropic, seen, client: new Anthropic({ apiKey: 'test-key', fetch, maxRetries: 0, dangerouslyAllowBrowser: true }) };
}
const PARAMS = { model: 'claude-opus-5-5', max_tokens: 1000, messages: [{ role: 'user', content: 'Hi' }], betas: ['server-side-fallback-2026-07-01'] };
const okSse = (text) => new Response(body([text]), { status: 200, headers: { 'content-type': 'text/event-stream' } });

test('Claude through the official SDK: text as it grows, then how it ended', async () => {
  for (const [stop, want] of [['end_turn', 'end'], ['max_tokens', 'length'], ['model_context_window_exceeded', 'length'], ['refusal', 'refusal'], ['stop_sequence', 'end']]) {
    const { client, seen } = await sdkClient(() => okSse(claudeStream(['Γει', 'α σου', '!'], stop)));
    const grown = [];
    const a = await R.readAnswer(R.claudeEvents(client.beta.messages.stream(PARAMS)), (t) => grown.push(t));
    assert.deepEqual(a, { text: 'Γεια σου!', stop: want }, stop);
    assert.deepEqual(grown, ['Γει', 'Γεια σου', 'Γεια σου!']);
    assert.match(seen[0].url, /\/v1\/messages/);
    assert.equal(JSON.parse(seen[0].init.body).stream, true);
  }
});

test('Claude: the SDK errors reach the shared loop as the SDK error types, and Stop ends the stream', async () => {
  const { client, Anthropic } = await sdkClient(() => new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: 401, headers: { 'content-type': 'application/json' } }));
  await assert.rejects(R.readAnswer(R.claudeEvents(client.beta.messages.stream(PARAMS))), (e) => e instanceof Anthropic.AuthenticationError);

  // a server that sends the first word, then waits until the request is stopped
  const ctl = new AbortController();
  const slow = await sdkClient((init) => {
    const head = claudeStream(['First'], 'end_turn').split('event: content_block_stop')[0];
    return new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode(head)); init.signal?.addEventListener('abort', () => c.error(Object.assign(new Error('aborted'), { name: 'AbortError' }))); } }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
  });
  const got = [];
  const p = R.readAnswer(R.claudeEvents(slow.client.beta.messages.stream(PARAMS, { signal: ctl.signal })), (t) => { got.push(t); ctl.abort(); });
  await assert.rejects(p, (e) => e instanceof slow.Anthropic.APIUserAbortError || e.name === 'AbortError');
  assert.deepEqual(got, ['First']);
});

test('Claude: an answer with no text deltas takes the final message text', async () => {
  const fake = { async *[Symbol.asyncIterator]() { yield { type: 'message_start' }; }, finalMessage: async () => ({ stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: '{"a":1}' }] }) };
  assert.deepEqual(await R.readAnswer(R.claudeEvents(fake)), { text: '{"a":1}', stop: 'end' });
});

const oa = (texts, finish) => [...texts.map((t) => `data: ${JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] })}\n\n`), `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: finish }] })}\n\n`, 'data: [DONE]'].join('');

test('OpenAI-compatible: the same events from a byte stream cut anywhere', async () => {
  const all = enc.encode(oa(['Γει', 'α σου', '!'], 'stop'));
  for (const size of [1, 2, 3, 7, 64, all.length]) {   // pieces of 1 byte split the Greek letters in half
    const pieces = []; for (let i = 0; i < all.length; i += size) pieces.push(all.subarray(i, i + size));
    const grown = [];
    assert.deepEqual(await R.readAnswer(R.openaiEvents(body(pieces)), (t) => grown.push(t)), { text: 'Γεια σου!', stop: 'end' }, `pieces of ${size}`);
    assert.equal(grown.at(-1), 'Γεια σου!');
  }
  assert.equal((await R.readAnswer(R.openaiEvents(body([oa(['Long'], 'length')])))).stop, 'length');
  assert.equal((await R.readAnswer(R.openaiEvents(body([oa(['Hidden'], 'content_filter')])))).stop, 'refusal');
  await assert.rejects(R.readAnswer(R.openaiEvents(body(['data: {"error":{"message":"overloaded"}}\n\n']))), /stopped with an error: overloaded/);
});

test('both providers show the same growing text for the same answer', async () => {
  const pieces = ['One ', 'two ', 'three'];
  const a = [], b = [];
  const { client } = await sdkClient(() => okSse(claudeStream(pieces, 'end_turn')));
  await R.readAnswer(R.claudeEvents(client.beta.messages.stream(PARAMS)), (t) => a.push(t));
  await R.readAnswer(R.openaiEvents(body([oa(pieces, 'stop')])), (t) => b.push(t));
  assert.deepEqual(a, b);
});

test('OpenAI-compatible: giving up part-way stops reading the response', async () => {
  let cancelled = false;
  const src = body([oa(['a'], null).split('data: [DONE]')[0], oa(['b'], 'stop')], () => { cancelled = true; });
  await assert.rejects(R.readAnswer(R.openaiEvents(src), () => { throw new Error('enough'); }), /enough/);
  assert.ok(cancelled, 'the response body was cancelled');
});
