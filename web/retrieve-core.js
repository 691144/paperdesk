/* PaperDesk retrieval — picks the notes most relevant to a question, so "Ask my notes" can read the right ones
 * out of hundreds. Plain BM25 over words (accents ignored, so Greek and English both work, and a crude
 * prefix stem so "meetings" finds "meeting"). No DOM code: runs in the browser and in Node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDRetrieve = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Lower case without accents, and Greek final sigma as plain sigma: "Ταξίδι" and "ταξιδι" fold the same.
   *  Search and Ask both compare text through this one function. */
  function fold(text) {
    return String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ς/g, 'σ');
  }
  /** Folded words (letters and digits), in order, nothing dropped. */
  function words(text) { return fold(text).match(/[\p{L}\p{N}]+/gu) || []; }

  // Stop words are folded the same way as the text, so accented and final-sigma forms are removed too.
  const STOP = new Set(words('a an and are as at be but by for from has have how i in is it its me my of on or our so that the their them then there these they this to was we what when where which who whom why will with you your ' +
    'ο η το οι τα των του της τον την και να με σε για απο από στο στη στην στον ειναι είναι ποια ποιο ποιος ποιες τι πως πώς που πού'));

  /** Words for ranking: folded, stop words and one-letter words dropped, long words cut to 6 letters as a stem. */
  function tokens(text) {
    const out = [];
    for (const w of words(text)) {
      if (w.length < 2 || STOP.has(w)) continue;
      out.push(w.length > 6 ? w.slice(0, 6) : w);
    }
    return out;
  }

  /**
   * docs: [{ id, title?, text }]. Returns the best k as [{ id, score }], best first.
   * Words in the title count three times.
   */
  function rank(query, docs, k = 8) {
    const q = [...new Set(tokens(query))];
    if (!q.length || !docs.length) return [];
    const bag = docs.map((d) => {
      const tf = new Map(); let len = 0;
      const add = (list, w) => { for (const t of list) { tf.set(t, (tf.get(t) || 0) + w); len += w; } };
      add(tokens(d.title), 3); add(tokens(d.text), 1);
      return { id: d.id, tf, len };
    });
    const avg = bag.reduce((n, b) => n + b.len, 0) / bag.length || 1;
    const df = new Map();
    for (const t of q) df.set(t, bag.reduce((n, b) => n + (b.tf.has(t) ? 1 : 0), 0));
    const N = bag.length, k1 = 1.4, b = 0.75;
    const scored = [];
    for (const d of bag) {
      let score = 0;
      for (const t of q) {
        const f = d.tf.get(t); if (!f) continue;
        const idf = Math.log(1 + (N - df.get(t) + 0.5) / (df.get(t) + 0.5));
        score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * d.len / avg));
      }
      if (score > 0) scored.push({ id: d.id, score });
    }
    return scored.sort((x, y) => y.score - x.score).slice(0, k);
  }

  return { fold, words, tokens, rank };
});
