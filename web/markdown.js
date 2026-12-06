/* PaperDesk Markdown — turns note text into safe HTML for cards and Quick Look.
 *
 * Supported: # headings (as h3–h5), **bold**, *italic*, ~~strike~~, `code`, fenced ``` code (also inside lists),
 * - and 1. lists (nested by indenting; a numbered list starts at its first number), - [ ] / - [x] checkboxes,
 * > quotes (consecutive lines make one quote, and may hold lists), ---, [text](https://…) links,
 * bare https:// addresses, and [[Note title]] links. Tables are not supported yet.
 * Everything is escaped first; the only HTML that comes out is the tags above. Links accept only
 * http, https and mailto. Code, links and addresses are set aside before emphasis is applied, so
 * a * or ` inside a [[title]] or an address is left alone.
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

  // One left-to-right pass over escaped text finds, whichever comes first:
  //   1 `code`   2 [[Note title]]   3-4 [text](address)   5-6 a bare https:// address (5 is the character before it).
  // Address characters: anything but spaces, & (except &amp;, an escaped &) and parentheses, which may come in pairs
  // as in https://en.wikipedia.org/wiki/Bar_(law). [[…]] and [text] stop at the next bracket, so a line full of [
  // stays fast. Keep the [[…]] part in step with notelinks-core.js.
  const TOKEN = /`([^`\n]+)`|\[\[([^[\]\n]+)\]\]|\[([^[\]\n]+)\]\(((?:https?:\/\/|mailto:)(?:&amp;|[^\s()&]|\((?:&amp;|[^\s()&])*\))+)\)|(^|[^\w/@.-])(https?:\/\/(?:&amp;|[^\s()&]|\((?:&amp;|[^\s()&])*\))+)/g;
  const LINK_ATTRS = 'target="_blank" rel="noopener noreferrer"';

  /** **bold**, *italic*, ~~strike~~ on escaped text. Italic * must touch its words and not sit inside a word (any script). */
  function emph(s) {
    return s
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*\p{L}\p{N}_])\*([^*\s](?:[^*\n]*[^*\s])?)\*(?![*\p{L}\p{N}_])/gu, '$1<em>$2</em>')
      .replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
  }

  /** Inline formatting on escaped text. opts.resolve(title) → true if a note has that title. */
  function inline(s, opts) {
    const keep = [];
    // Finished HTML waits behind a marker (NUL, removed from note text up front) until emphasis is done.
    const stash = (html) => `\x00${keep.push(html) - 1}\x00`;
    const codes = (t) => t.replace(/`([^`\n]+)`/g, (_, c) => stash(`<code>${c}</code>`));
    s = s.replace(TOKEN, (m, code, wiki, text, href, before, url) => {
      if (code !== undefined) return stash(`<code>${code}</code>`);
      if (wiki !== undefined) {
        const t = wiki.trim(); if (!t) return m;
        const missing = opts.resolve && !opts.resolve(unesc(t));
        return stash(`<a class="wikilink${missing ? ' missing' : ''}" href="#" data-wiki="${t}">${t}</a>`);
      }
      if (href !== undefined) return stash(`<a href="${href}" ${LINK_ATTRS}>${emph(codes(text))}</a>`);
      // A sentence may end right after an address: the full stop is not part of it.
      const tail = (/[.,;:!?]+$/.exec(url) || [''])[0];
      const u = tail ? url.slice(0, -tail.length) : url;
      return before + stash(`<a href="${u}" ${LINK_ATTRS}>${u}</a>`) + tail;
    });
    const back = (t) => t.replace(/\x00(\d+)\x00/g, (_, i) => back(keep[+i]));
    return back(emph(s));
  }

  const indentOf = (s) => s.replace(/\t/g, '    ').length;

  /** Note text → HTML. */
  function md(text, opts = {}) {
    const lines = String(text || '').replace(/\x00/g, '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let para = [], quote = [], code = null, gap = false;
    const lists = [];   // open lists, outermost first: { tag, indent }; the last <li> of each is still open
    const il = (s) => inline(esc(s), opts);
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(il).join('<br>')}</p>`); para = []; } };
    const flushQuote = () => { if (quote.length) { out.push(`<blockquote>${md(quote.join('\n'), opts)}</blockquote>`); quote = []; } };
    const closeLists = (keep = 0) => { while (lists.length > keep) out.push(`</li></${lists.pop().tag}>`); };
    const endBlocks = () => { flushPara(); flushQuote(); closeLists(); };

    function listItem(tag, indent, start, li) {
      flushPara(); flushQuote();
      while (lists.length && indent < lists[lists.length - 1].indent) closeLists(lists.length - 1);
      const top = lists[lists.length - 1];
      const open = () => { lists.push({ tag, indent }); out.push(tag === 'ol' && start !== 1 ? `<ol start="${start}">` : `<${tag}>`); };
      if (top && indent < top.indent + 2) {            // same level: a sibling
        if (top.tag === tag) out.push('</li>');
        else { closeLists(lists.length - 1); open(); }   // - after 1. at the same level starts a new list
      } else open();                                    // indented further (or the first item): a list inside the open item
      out.push(li);
    }

    for (const raw of lines) {
      if (code) {
        if (/^\s*```/.test(raw)) { out.push(`<pre><code>${esc(code.lines.join('\n'))}</code></pre>`); code = null; }
        else code.lines.push(code.pad && raw.startsWith(code.pad) ? raw.slice(code.pad.length) : raw);
        continue;
      }
      if (!raw.trim()) { flushPara(); flushQuote(); gap = lists.length > 0; continue; }

      const lead = /^[ \t]*/.exec(raw)[0];
      const indent = indentOf(lead);
      const fence = /^```/.test(raw.slice(lead.length));
      const task = /^[ \t]*[-*+]\s+\[( |x|X)\]\s+(.*)$/.exec(raw);
      const ul = /^[ \t]*[-*+]\s+(.*)$/.exec(raw);
      const ol = /^[ \t]*(\d{1,9})[.)]\s+(.*)$/.exec(raw);
      const hr = /^(-{3,}|\*{3,}|_{3,})$/.test(raw.trim());
      const inList = lists.length > 0 && indent > 0;    // an indented line under a list item belongs to it
      // A blank line ends a list unless the list goes on (another item, or an indented line under the last one).
      if (gap && !(task || (ul && !hr) || ol || inList)) closeLists();
      gap = false;
      const quoteLine = /^ {0,3}>\s?(.*)$/.exec(raw);
      if (!quoteLine) flushQuote();

      if (fence) {
        flushPara();
        if (!inList) closeLists();                      // an indented fence under a list item stays in that item
        code = { lines: [], pad: lead };
        continue;
      }
      const h = /^(#{1,3})\s+(.*)$/.exec(raw);
      if (h) { endBlocks(); const tag = `h${h[1].length + 2}`; out.push(`<${tag}>${il(h[2])}</${tag}>`); }
      else if (hr) { endBlocks(); out.push('<hr>'); }
      else if (task) {
        const done = task[1] !== ' ';
        listItem('ul', indent, 1, `<li class="md-task${done ? ' done' : ''}"><input type="checkbox" disabled${done ? ' checked' : ''} aria-label="${esc(task[2].replace(/[*_`~]|\[\[|\]\]/g, '').trim())}"> <span>${il(task[2])}</span>`);
      }
      else if (ul) listItem('ul', indent, 1, `<li>${il(ul[1])}`);
      else if (ol) listItem('ol', indent, +ol[1], `<li>${il(ol[2])}`);
      else if (quoteLine) { flushPara(); closeLists(); quote.push(quoteLine[1]); }
      else if (inList) out.push(`<br>${il(raw.trim())}`);
      else { closeLists(); para.push(raw); }
    }
    if (code) out.push(`<pre><code>${esc(code.lines.join('\n'))}</code></pre>`);
    endBlocks();
    return out.join('');
  }

  return { md, esc };
});
