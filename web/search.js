/* PaperDesk search glue — gives the search box its operators (see search-core.js for the list).
 * The free text part still searches titles, text, tags, checklist items and badges as before. */
(function () {
  const A = window.PaperDeskApp, C = window.PDSearchCore;
  if (!A || !C) return;
  const { ext, TYPES, $ } = A;

  ext.parseSearch = (s) => {
    const p = C.parse(s);
    if (!p.ops.length) return { text: p.text, test: null };
    return {
      text: p.text,
      test: (n, board) => C.matches(p.ops, n, {
        typeLabel: (x) => TYPES[x.type]?.label || x.type,
        deskTitle: () => board?.title || '',
        colTitle: (x) => (board?.columns && x.col && board.columns[x.col] ? board.columns[x.col].title : ''),
        itemTags: (x) => (window.PaperDeskTasks ? window.PaperDeskTasks.itemTags(x) : []),
      }),
    };
  };

  const box = $('#search');
  if (box) box.title = 'Operators: type: tag: desk: col: priority: due: is: has:  (e.g. tag:work due:<7d -is:done). Use - to exclude.';
})();
