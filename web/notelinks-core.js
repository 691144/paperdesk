/* PaperDesk note links, the rules — [[Note title]] links, backlinks, unlinked mentions, renames and the [[ picker
 * list, with no DOM code, so the same rules run in the browser (notelinks.js) and in Node tests.
 *
 * Titles are compared folded: case, accents and Greek final sigma do not matter, so [[Σημειωση]] finds the note
 * "Σημείωση" (the folding is retrieve-core.js's, the same as search). Text inside `code` or a ``` block is never
 * a link and is never rewritten.
 */
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDNoteLinks = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';

  const node = typeof module === 'object' && module.exports;
  const fold = (s) => (node ? require('./retrieve-core.js') : root.PDRetrieve).fold(s);
  const WIKI = /\[\[([^[\]\n]+)\]\]/g;   // keep in step with markdown.js
  const WORD = /[\p{L}\p{N}_]/u;
  const URL_RE = /\b(?:https?:\/\/|mailto:|www\.)\S+/gi;

  /** A title as compared: folded, inner spaces collapsed. */
  function titleKey(t) { return fold(t).replace(/\s+/g, ' ').trim(); }

  const inside = (ranges, i) => ranges.some(([a, b]) => i >= a && i < b);
  /** Where the code is: ``` blocks (to the end if never closed) and `inline code`, as [start, end) ranges. */
  function codeRanges(text) {
    const s = String(text || ''); const out = []; let open = -1, m;
    const fence = /^[ \t]*```.*$/gm;
    while ((m = fence.exec(s))) {
      if (open < 0) open = m.index; else { out.push([open, m.index + m[0].length]); open = -1; }
    }
    if (open >= 0) out.push([open, s.length]);
    const tick = /`[^`\n]+`/g;
    while ((m = tick.exec(s))) if (!inside(out, m.index)) out.push([m.index, m.index + m[0].length]);
    return out;
  }

  /** The [[links]] in a text, outside code: [{ start, end, title }]. */
  function wikiLinks(text) {
    const s = String(text || ''); const code = codeRanges(s); const out = []; let m;
    const re = new RegExp(WIKI.source, 'g');
    while ((m = re.exec(s))) {
      const title = m[1].trim();
      if (title && !inside(code, m.index)) out.push({ start: m.index, end: m.index + m[0].length, title });
    }
    return out;
  }
  /** Titles linked in a text, e.g. "see [[Plan]]" → ["Plan"]. */
  const linkTitles = (text) => wikiLinks(text).map((l) => l.title);
  /** Does the text link to this title? */
  function linksTo(text, title) {
    const k = titleKey(title);
    return !!k && wikiLinks(text).some((l) => titleKey(l.title) === k);
  }

  /** Every [[old title]] (in any case or accents) becomes [[new title]]. Returns { text, count }. */
  function renameLinks(text, oldTitle, newTitle) {
    const s = String(text || ''); const k = titleKey(oldTitle); const next = `[[${String(newTitle).trim()}]]`;
    if (!k) return { text: s, count: 0 };
    let out = '', at = 0, count = 0;
    for (const l of wikiLinks(s)) {
      if (titleKey(l.title) !== k || s.slice(l.start, l.end) === next) continue;
      out += s.slice(at, l.start) + next; at = l.end; count++;
    }
    return { text: count ? out + s.slice(at) : s, count };
  }

  /** A text folded one character at a time, with where each folded character came from (to map a match back). */
  function foldMap(s) {
    let f = ''; const map = [];
    for (let i = 0; i < s.length; i++) { const c = fold(s[i]); for (let j = 0; j < c.length; j++) { f += c[j]; map.push(i); } }
    map.push(s.length);
    return { f, map };
  }

  /**
   * The first plain mention of a title in a text, as { start, end }, or null. Whole words only (in any script),
   * case and accents ignored; never inside code, an existing [[link]] or a web address. Titles under 3 letters are ignored.
   */
  function findMention(text, title) {
    const s = String(text || ''); const t = fold(title).replace(/\s+/g, ' ').trim();
    if (t.length < 3 || !fold(s).includes(t)) return null;   // quick check before the slower exact search
    const { f, map } = foldMap(s);
    const blocked = [...codeRanges(s), ...wikiLinks(s).map((l) => [l.start, l.end])];
    for (const m of s.matchAll(URL_RE)) blocked.push([m.index, m.index + m[0].length]);
    for (let i = f.indexOf(t); i >= 0; i = f.indexOf(t, i + 1)) {
      if ((i > 0 && WORD.test(f[i - 1])) || (i + t.length < f.length && WORD.test(f[i + t.length]))) continue;
      const start = map[i], end = map[i + t.length];
      if (!blocked.some(([a, b]) => start < b && end > a)) return { start, end };
    }
    return null;
  }
  /** Turns the first plain mention into [[title]]. Returns the new text, or null when there is no mention to link. */
  function linkMention(text, title) {
    const s = String(text || ''); const at = findMention(s, title);
    return at ? s.slice(0, at.start) + `[[${String(title).trim()}]]` + s.slice(at.end) : null;
  }

  /** Notes that link to a note, and notes that mention its title without a link. notes: [{ id, title, body }]. */
  function backlinks(target, notes) {
    const title = String(target.title || '').trim(); const linked = [], mentions = [];
    if (!title) return { linked, mentions };
    for (const m of notes) {
      if (m.id === target.id) continue;
      if (linksTo(m.body, title)) linked.push(m);
      else if (findMention(m.body, title)) mentions.push(m);
    }
    return { linked, mentions };
  }

  /**
   * Choices for the [[ picker. notes: [{ id, title, desk }]. Titles that start with the query come first, then
   * titles that contain it (case and accents ignored). Notes that share a title are all listed, with dup: true,
   * so the picker can show each one's desk.
   */
  function candidates(notes, query, exceptId, limit = 8) {
    const q = titleKey(query); const count = new Map(); const out = [];
    for (const n of notes) { const k = titleKey(n.title); if (k) count.set(k, (count.get(k) || 0) + 1); }
    for (const n of notes) {
      const t = String(n.title || '').trim(); if (!t || n.id === exceptId) continue;
      const k = titleKey(t); const at = q ? k.indexOf(q) : 0;
      if (at < 0) continue;
      out.push({ id: n.id, t, desk: n.desk || '', dup: count.get(k) > 1, rank: !q ? 2 : at === 0 ? 0 : 1 });
    }
    return out.sort((a, b) => a.rank - b.rank || a.t.localeCompare(b.t) || a.desk.localeCompare(b.desk)).slice(0, limit);
  }

  /**
   * Renames since last time. prev: Map id → title as last seen; notes: [{ id, title }] now.
   * Returns { renames: [{ old, next }], now: Map id → title }. When another note still carries the old title
   * (or the change is only case or accents), its links still find a note, so they are left alone.
   */
  function planRenames(prev, notes) {
    const now = new Map(), owners = new Map(), renames = [];
    for (const n of notes) { const k = titleKey(n.title); if (k) owners.set(k, (owners.get(k) || 0) + 1); }
    for (const n of notes) {
      const t = String(n.title || ''); now.set(n.id, t);
      const old = prev.get(n.id);
      if (old === undefined || !old.trim() || !t.trim() || old.trim() === t.trim()) continue;
      if (owners.get(titleKey(old))) continue;
      renames.push({ old: old.trim(), next: t.trim() });
    }
    return { renames, now };
  }

  return { titleKey, codeRanges, wikiLinks, linkTitles, linksTo, renameLinks, findMention, linkMention, backlinks, candidates, planRenames };
});
