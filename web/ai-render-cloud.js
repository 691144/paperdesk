/* PaperDesk AI helpers, part "cloud": cloud models: strict JSON schemas, and reading their streamed answers.
   No browser APIs (tested in Node). ai-render.js joins the parts into PDAIRender. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else (root.PDAIRenderParts = root.PDAIRenderParts || {}).cloud = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------ cloud models */
  const LIMITS = ['minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum'];
  /** Claude's structured outputs need additionalProperties: false on every object and no length limits. */
  function strictSchema(s) {
    if (Array.isArray(s)) return s.map(strictSchema);
    if (!s || typeof s !== 'object') return s;
    const o = {};
    for (const [k, v] of Object.entries(s)) if (!LIMITS.includes(k)) o[k] = k === 'properties' ? Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, strictSchema(pv)])) : strictSchema(v);
    if (o.type === 'object') o.additionalProperties = false;
    return o;
  }
  /** OpenAI's strict mode wants every property listed in `required`: optional ones become nullable instead.
      (Claude's structured outputs allow optional properties, so strictSchema above leaves them alone.) */
  function openaiStrict(s) {
    if (Array.isArray(s)) return s.map(openaiStrict);
    if (!s || typeof s !== 'object') return s;
    const o = {};
    for (const [k, v] of Object.entries(s)) {
      if (LIMITS.includes(k)) continue;
      if (k === 'properties') o[k] = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, openaiStrict(pv)]));
      else o[k] = openaiStrict(v);
    }
    if (o.type === 'object' && o.properties) {
      const req = new Set(s.required || []);
      for (const pk of Object.keys(o.properties)) if (!req.has(pk)) o.properties[pk] = nullable(o.properties[pk]);
      o.required = Object.keys(o.properties);
      o.additionalProperties = false;
    }
    return o;
  }
  function nullable(p) {
    const q = { ...p };
    if (typeof q.type === 'string') q.type = [q.type, 'null'];
    else if (Array.isArray(q.type)) { if (!q.type.includes('null')) q.type = [...q.type, 'null']; }
    else return { anyOf: [p, { type: 'null' }] };
    if (Array.isArray(q.enum) && !q.enum.includes(null)) q.enum = [...q.enum, null];
    return q;
  }
  /** Removes the nulls openaiStrict made the model write for optional properties. */
  const dropNulls = (v) => (Array.isArray(v) ? v.map(dropNulls) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, dropNulls(x)])) : v);

  /**
   * Reads a server-sent events stream in pieces. push(text) returns the events completed so
   * far; end() also returns a last event that has no blank line (or newline) after it.
   * Each event is { event, data }, with several data lines joined by "\n".
   */
  function sseParser() {
    let buf = '', ev = '', data = [];
    const out = [];
    const line = (l) => {
      if (l.endsWith('\r')) l = l.slice(0, -1);
      if (l === '') { if (data.length) out.push({ event: ev || 'message', data: data.join('\n') }); ev = ''; data = []; return; }
      if (l.startsWith(':')) return;   // a comment, used as a keep-alive
      const i = l.indexOf(':'), field = i < 0 ? l : l.slice(0, i);
      let val = i < 0 ? '' : l.slice(i + 1); if (val.startsWith(' ')) val = val.slice(1);
      if (field === 'data') data.push(val); else if (field === 'event') ev = val;
    };
    return {
      push(chunk) { buf += chunk; let i; while ((i = buf.indexOf('\n')) >= 0) { line(buf.slice(0, i)); buf = buf.slice(i + 1); } return out.splice(0); },
      end() { if (buf) { line(buf); buf = ''; } line(''); return out.splice(0); },
    };
  }
  /** One chunk of an OpenAI-compatible chat stream: { text, finish } or { error } or { done }. */
  function openaiChunk(data) {
    if (String(data).trim() === '[DONE]') return { done: true };
    let j; try { j = JSON.parse(data); } catch { return {}; }
    if (j && j.error) return { error: typeof j.error === 'string' ? j.error : String(j.error.message || j.error.code || JSON.stringify(j.error)) };
    const ch = (j && j.choices && j.choices[0]) || {};
    return { text: (ch.delta && ch.delta.content) || '', finish: ch.finish_reason || null };
  }


  /* Every provider's stream becomes the same events: { text } pieces, then one { stop }: 'end', 'length'
     (cut off at the token limit) or 'refusal', with the whole answer in `full` when the provider gives it.
     readAnswer is the one loop that reads them, for Claude and OpenAI-compatible servers alike. */
  const OPENAI_STOP = { length: 'length', content_filter: 'refusal' };
  /** An OpenAI-compatible /chat/completions stream (the response body) as answer events. */
  async function* openaiEvents(body) {
    const reader = body.getReader(), dec = new TextDecoder(), sse = sseParser();
    let stop = 'end', finished = false;
    const take = function* (events) {
      for (const ev of events) {
        const c = openaiChunk(ev.data);
        if (c.error) throw new Error(`The provider stopped with an error: ${c.error}`);
        if (c.text) yield { text: c.text };
        if (c.finish) stop = OPENAI_STOP[c.finish] || 'end';
      }
    };
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; yield* take(sse.push(dec.decode(value, { stream: true }))); }
      yield* take(sse.push(dec.decode())); yield* take(sse.end());   // the last line may have no newline after it
      finished = true;
    } finally {
      if (!finished) reader.cancel().catch(() => {});   // read no further once the answer is given up
    }
    yield { stop };
  }
  const CLAUDE_STOP = { max_tokens: 'length', model_context_window_exceeded: 'length', refusal: 'refusal' };
  /** A stream from the official Anthropic SDK (messages.stream) as answer events: its text deltas, then how
      the final message ended. */
  async function* claudeEvents(stream) {
    for await (const ev of stream) if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') yield { text: ev.delta.text };
    const msg = await stream.finalMessage();
    yield { stop: CLAUDE_STOP[msg.stop_reason] || 'end', full: (msg.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('') };
  }
  /** Reads an answer: the text so far goes to onText as it grows. Returns { text, stop }. */
  async function readAnswer(events, onText) {
    let text = '', stop = 'end', full = '';
    for await (const ev of events) {
      if (ev.text) { text += ev.text; if (onText) onText(text); }
      if (ev.stop) { stop = ev.stop; full = ev.full || ''; }
    }
    return { text: text || full, stop };
  }

  return { strictSchema, openaiStrict, nullable, dropNulls, sseParser, openaiChunk, openaiEvents, claudeEvents, readAnswer };
});
