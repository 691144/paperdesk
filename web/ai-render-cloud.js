/* PaperDesk AI helpers, part "cloud": cloud models: strict JSON schemas and the streaming (SSE) parser.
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

  return { strictSchema, openaiStrict, nullable, dropNulls, sseParser, openaiChunk };
});
