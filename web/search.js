/* PaperDesk search glue — gives the search box its operators (see search-core.js for the list).
 * The free text part searches titles, text, type, checklist items, badges and tags, word by word,
 * ignoring case and accents; -word leaves notes out. */
(function () {
  const A = window.PaperDeskApp, C = window.PDSearchCore;
  if (!A || !C) return;
  const { ext, TYPES, B, badgesOf, $ } = A;

  // The same fields the app searched before, in one string.
  const haystack = (n) => [n.title, n.body, TYPES[n.type]?.label || '', ...(n.tasks || []).map((t) => t.title),
    ...badgesOf(n).map((b) => B[b]?.label || ''), ...ext.searchText.map((f) => f(n) || '')].join(' ');

  ext.parseSearch = (s) => {
    const p = C.parse(s);
    if (!p.ops.length && !p.words.length) return { text: '', test: null };
    // On a group tab the board is the group, not the desk a note lives on: desk: and col: ask the note's own desk.
    let owners = null;
    const deskOf = (x, board) => {
      if (!board?.isGroup) return board;
      if (!owners) { owners = new Map(); for (const b of A.S.boards) for (const n of b.notes) owners.set(n.id, b); }
      return owners.get(x.id) || null;
    };
    const ctxFor = (board) => ({
      typeLabel: (x) => TYPES[x.type]?.label || x.type,
      deskTitle: (x) => deskOf(x, board)?.title || '',
      colTitle: (x) => { const d = deskOf(x, board); return d?.columns && x.col && d.columns[x.col] ? d.columns[x.col].title : ''; },
      itemTags: (x) => (window.PaperDeskTasks ? window.PaperDeskTasks.itemTags(x) : []),
    });
    return {
      // The words are matched here, so the app's own one-phrase match gets nothing to do.
      text: '',
      test: (n, board) => (!p.ops.length || C.matches(p.ops, n, ctxFor(board))) && C.textMatches(p.words, haystack(n)),
    };
  };

  const box = $('#search');
  if (box) box.title = 'Words in any order, accents ignored; -word leaves out. Operators: type: tag: desk: col: priority: due: is: has:  (e.g. tag:work due:<7d -is:done).';
})();
