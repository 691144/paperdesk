/* PaperDesk Markdown — turns note text into safe HTML for cards and Quick Look.
 *
 * Supported: # headings (as h3–h5), **bold**, *italic*, ~~strike~~, `code`, fenced ``` code,
 * - and 1. lists, - [ ] / - [x] checkboxes, > quotes, ---, [text](https://…) links, and [[Note title]] links.
 * Everything is escaped first; the only HTML that comes out is the tags above. Links accept only
 * http, https and mailto. Tables are not supported yet.
 *
 * No DOM code here, so it runs in the browser and in Node tests alike.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDMarkdown = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const UNESC = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
  const unesc = (s) => String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => UNESC[k]);
  const WIKI = /\[\[([^\[\]\n]{1,120})\]\]/g;

  /** Raw note titles linked in a text, e.g. "see [[Plan]]" → ["Plan"]. */
  function linkTitles(text) {
    const out = []; let m;
    const re = new RegExp(WIKI.source, 'g');
    while ((m = re.exec(String(text || '')))) out.push(m[1].trim());
    return out;
  }

  /** Inline formatting on already-escaped text. opts.resolve(title) → true if a note has that title. */
  function inline(s, opts = {}) {
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(`<code>${c}</code>`); return `\u0000${codes.length - 1}\u0000`; });
    s = s.replace(WIKI, (_, t) => {
      const title = unesc(t).trim();
      const missing = opts.resolve && !opts.resolve(title);
      return `<a class="wikilink${missing ? ' missing' : ''}" href="#" data-wiki="${t.trim()}">${t.trim()}</a>`;
    });
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+|mailto:[^\s)]+)\)/g, (_, t, u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${t}</a>`);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => codes[+i]);
  }

  /** Note text → HTML. */
  function md(text, opts = {}) {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const out = []; let para = [], list = null, code = null;
    const flush = () => { if (para.length) { out.push(`<p>${para.map((l) => inline(esc(l), opts)).join('<br>')}</p>`); para = []; } };
    const closeList = () => { if (list) { out.push(`</${list}>`); list = null; } };
    const openList = (tag) => { if (list !== tag) { closeList(); out.push(`<${tag}>`); list = tag; } };
    for (const raw of lines) {
      if (code !== null) {
        if (/^```/.test(raw)) { out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`); code = null; }
        else code.push(raw);
        continue;
      }
      if (/^```/.test(raw)) { flush(); closeList(); code = []; continue; }
      if (!raw.trim()) { flush(); closeList(); continue; }
      const h = raw.match(/^(#{1,3})\s+(.*)$/);
      const task = raw.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/);
      const ul = raw.match(/^\s*[-*]\s+(.*)$/);
      const ol = raw.match(/^\s*\d+[.)]\s+(.*)$/);
      const quote = raw.match(/^>\s?(.*)$/);
      if (h) { flush(); closeList(); const tag = `h${h[1].length + 2}`; out.push(`<${tag}>${inline(esc(h[2]), opts)}</${tag}>`); }
      else if (/^(---+|\*\*\*+)$/.test(raw.trim())) { flush(); closeList(); out.push('<hr>'); }
      else if (task) {
        flush(); openList('ul');
        const done = task[1] !== ' ';
        out.push(`<li class="md-task${done ? ' done' : ''}"><input type="checkbox" disabled${done ? ' checked' : ''}> <span>${inline(esc(task[2]), opts)}</span></li>`);
      }
      else if (ul) { flush(); openList('ul'); out.push(`<li>${inline(esc(ul[1]), opts)}</li>`); }
      else if (ol) { flush(); openList('ol'); out.push(`<li>${inline(esc(ol[1]), opts)}</li>`); }
      else if (quote) { flush(); closeList(); out.push(`<blockquote>${inline(esc(quote[1]), opts)}</blockquote>`); }
      else { closeList(); para.push(raw); }
    }
    flush(); closeList();
    if (code !== null) out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    return out.join('');
  }

  return { md, esc, inline, linkTitles };
});
