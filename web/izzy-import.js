/* PaperDesk — one-time import of an IzzyTasks board export (the JSON from IzzyTasks' "Export board").
 *
 * Format (IzzyTasks src/types/kanban.ts, ExportedBoardData):
 *   { board: { name, tagOrder? },
 *     columns: [{ title, order, taskOrder: [taskId…], originalId, color? }],
 *     tasks: [{ originalId, originalColumnId, title, description?, tags[], order, isCompleted,
 *               dueDate?, dueTime?, color?, imageAttachments?: [dataUri], documentAttachments?: [{ name, dataUri, type }],
 *               subtasks?: [same shape, nested] }] }
 *
 * Each board becomes a new desk: columns stay columns (shown as frames on the canvas), tasks become cards,
 * a task with subtasks becomes a checklist (its subtasks' own subtasks become item subtasks), and
 * attachments become picture or file cards linked to their task.
 */
(function () {
  const A = window.PaperDeskApp, K = window.PDColumns;
  if (!A || !K) return;
  const { S, uid, pushUndo, renderAll, toast } = A;

  const NOTE_COLOR = { 'light-red': 'pink', 'light-blue': 'blue', 'light-green': 'green', 'light-yellow': 'yellow', 'light-purple': 'purple', 'light-orange': 'orange', 'light-teal': 'green', 'light-pink': 'pink' };
  const COL_COLOR = { 'light-red': 'red', 'light-blue': 'blue', 'light-green': 'green', 'light-yellow': 'yellow', 'light-purple': 'purple', 'light-orange': 'orange', 'light-teal': 'green', 'light-pink': 'pink' };

  /** Validates like IzzyTasks' own parseJsonToBoardData. Returns the board data or null. */
  function parse(text) {
    let d; try { d = JSON.parse(text); } catch { return null; }
    if (!d || typeof d !== 'object' || !d.board || typeof d.board.name !== 'string' || !Array.isArray(d.columns) || !Array.isArray(d.tasks)) return null;
    if (d.tasks.some((t) => typeof t?.title !== 'string') || d.columns.some((c) => typeof c?.title !== 'string')) return null;
    return d;
  }

  const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) && !Number.isNaN(Date.parse(v.slice(0, 10))) && new Date(v.slice(0, 10)).toISOString().slice(0, 10) === v.slice(0, 10) ? v.slice(0, 10) : undefined);
  const time = (v) => (typeof v === 'string' && /^\d{1,2}:\d{2}/.test(v) ? v.slice(0, 5).padStart(5, '0') : undefined);
  const tagList = (t) => (Array.isArray(t) ? [...new Set(t.map((x) => String(x).trim().replace(/^#/, '')).filter(Boolean))] : []);
  const lines = (s) => (s || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 36)), 0);
  // A hand-edited or damaged file may hold anything where a list or a number is expected.
  const arr = (v) => (Array.isArray(v) ? v : []);
  const num = (v) => (Number.isFinite(v) ? v : 0);
  function opt(o) { for (const k of Object.keys(o)) if (o[k] === undefined || (Array.isArray(o[k]) && !o[k].length)) delete o[k]; return o; }

  function baseNote(o) {
    return A.newNote({ x: 0, y: 0, ...o });
  }
  /** One IzzyTasks task → a PaperDesk card. */
  function taskNote(t) {
    const subs = Array.isArray(t.subtasks) ? t.subtasks : [];
    const common = opt({ title: t.title || 'Untitled', body: t.description || '', done: t.isCompleted ? true : undefined, due: day(t.dueDate), dueTime: day(t.dueDate) ? time(t.dueTime) : undefined, tags: tagList(t.tags), color: (Object.hasOwn(NOTE_COLOR, t.color) ? NOTE_COLOR[t.color] : undefined) });
    if (!subs.length) return baseNote({ ...common, h: Math.max(130, Math.min(360, 96 + lines(common.body) * 18)) });
    const tasks = subs.map((s) => opt({
      title: s.title || 'Untitled', done: !!s.isCompleted, due: day(s.dueDate), dueTime: day(s.dueDate) ? time(s.dueTime) : undefined, tags: tagList(s.tags),
      // IzzyTasks nests without limit; PaperDesk items have one level of subtasks, so deeper levels are flattened into it.
      sub: flatten(s.subtasks).map((x) => ({ title: x.title || 'Untitled', done: !!x.isCompleted })),
    }));
    const rows = tasks.reduce((n, x) => n + 1 + (x.sub?.length || 0), 0);
    return baseNote({ ...common, type: 'checklist', tasks, h: Math.max(160, Math.min(440, 110 + rows * 26)) });
  }
  const flatten = (list) => (Array.isArray(list) ? list.flatMap((x) => [x, ...flatten(x.subtasks)]) : []);

  /** Attachments → picture / file cards. */
  function attachmentNotes(t) {
    const out = [];
    for (const [i, uri] of arr(t.imageAttachments).entries()) {
      if (typeof uri !== 'string' || !uri.startsWith('data:')) continue;
      out.push(baseNote({ type: 'screenClip', title: `${t.title} — picture ${i + 1}`, body: '', w: 280, h: 228, meta: { docKind: 'image', mimeType: (uri.match(/^data:([^;,]+)/) || [])[1] || 'image', dataUrl: uri } }));
    }
    for (const doc of arr(t.documentAttachments)) {
      if (!doc || typeof doc.dataUri !== 'string' || !doc.dataUri.startsWith('data:')) continue;   // a javascript: address here would run when the file is opened
      const pdf = /pdf/i.test(doc.type || '') || /\.pdf$/i.test(doc.name || '');
      const size = Math.round((doc.dataUri.length * 3) / 4 / 1024);
      out.push(baseNote({ type: pdf ? 'pdf' : 'fileAttachment', title: doc.name || 'Attachment', body: `${pdf ? 'PDF' : 'File'} · ${size} KB`, url: doc.name || '', w: 280, h: 228, meta: { docKind: pdf ? 'pdf' : 'file', fileName: doc.name, mimeType: doc.type, size: `${size} KB`, fileSize: `${size} KB`, dataUrl: doc.dataUri } }));
    }
    return out;
  }

  /** Builds a new desk from one export. Returns { board, cards }. */
  function build(data) {
    const board = { id: uid('board'), title: data.board.name || 'IzzyTasks board', viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [], notes: [], links: [], columns: {} };
    const cols = [...data.columns].sort((a, b) => num(a.order) - num(b.order));
    const colOf = new Map();
    for (const c of cols) colOf.set(c.originalId, K.addColumn(board, c.title, (Object.hasOwn(COL_COLOR, c.color) ? COL_COLOR[c.color] : null), null));
    const groups = new Map([[null, []], ...[...colOf.values()].map((id) => [id, []])]);
    // Order inside a column: the column's taskOrder, then each task's own order.
    const pos = new Map(); for (const c of cols) arr(c.taskOrder).forEach((id, i) => pos.set(id, i));
    const tasks = [...data.tasks].sort((a, b) => (pos.get(a.originalId) ?? 1e6 + num(a.order)) - (pos.get(b.originalId) ?? 1e6 + num(b.order)));
    let cards = 0;
    for (const t of tasks) {
      const colId = colOf.get(t.originalColumnId) ?? null;
      const n = taskNote(t);
      board.notes.push(n); groups.get(colId).push(n); cards++;
      for (const a of attachmentNotes(t)) {
        board.notes.push(a); groups.get(colId).push(a);
        board.links.push({ id: uid('l'), src: n.id, dst: a.id, group: n.title.slice(0, 40), label: 'attachment' });
      }
    }
    // Ranks for a whole column at once, in task order (one pass, not one search of the desk per card).
    // Whether a column is the desk's Done column is Kanban's rule: setColumn on the first card tells, and the rest follow.
    for (const [colId, list] of groups) {
      const r = K.spreadRanks(list.length);
      list.forEach((x, i) => { if (colId) x.col = colId; else delete x.col; x.rank = r[i]; });
      const first = list[0];
      if (colId && first && window.PaperDeskColumns?.setColumn) {
        const wasDone = !!first.done, rank = first.rank;
        window.PaperDeskColumns.setColumn(first, colId, list[1]?.id || null, { board, quiet: true });
        first.rank = rank;
        if (first.done && !wasDone) for (const x of list) x.done = true;
      }
    }
    // Lay the canvas out as a mosaic of frames (one per column); cards without a column go underneath.
    const framed = [...colOf.values()].map((id) => ({ id, notes: groups.get(id) }));
    if (framed.length) {
      const res = K.arrange(framed, { mode: 'mosaic', origin: { x: 56, y: 48 } });
      for (const id in res.frames) board.columns[id].frame = res.frames[id];
      for (const n of board.notes) if (res.notes[n.id]) Object.assign(n, res.notes[n.id]);
      let x = 56; const y = res.bounds.y + res.bounds.h + 64;
      for (const n of groups.get(null)) { n.x = x; n.y = y; x += n.w + 16; }
      Object.assign(board, { fences: true, fenceLayout: 'mosaic' });
    } else {
      groups.get(null).forEach((n, i) => { n.x = 56 + (i % 4) * 280; n.y = 48 + Math.floor(i / 4) * 200; });
    }
    return { board, cards };
  }

  function importText(text, name = 'file') {
    const data = parse(text);
    if (!data) {
      let d = null; try { d = JSON.parse(text); } catch { /* not JSON */ }
      toast(d?.app === 'PaperDesk' ? `${name} is a PaperDesk workspace: use "Open File from Disk" instead` : `${name} is not an IzzyTasks board export`);
      return null;
    }
    const { board, cards } = build(data);
    pushUndo();
    S.boards.push(board); S.activeId = board.id; S.sel = null; S.multi?.clear?.();
    renderAll();
    A.setViewGroup?.('kanban');
    toast(`Imported "${board.title}": ${K.columnsOf(board).length} columns, ${cards} cards`, true);
    return board;
  }

  function pick() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.json,application/json'; inp.multiple = true;
    inp.onchange = async () => { for (const f of inp.files) importText(await f.text(), f.name); };
    inp.click();
  }

  window.PaperDeskIzzy = { pick, importText, parse, build };
})();
