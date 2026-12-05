/* PaperDesk — richer checklist items.
 *
 * A checklist item is { title, done } in the core. This module adds, all optional:
 *   due: 'YYYY-MM-DD', dueTime: 'HH:MM', tags: ['home'], sub: [{ title, done }]   (one level of subtasks)
 * The canvas checklist keeps the core's data-task / data-task-edit / data-task-del / data-task-new
 * attributes (so the core still toggles, renames, deletes and adds items); subtasks and the item menu
 * use their own attributes and are handled here. Quick Look gets the same controls.
 *
 * Drag an item by its grip: drop it inside the note to reorder, drop it on the paper to make it a card.
 * "Make it a card" is also in each item's menu (it works in every view).
 */
(function () {
  const A = window.PaperDeskApp, F = window.PaperDeskFeatures, K = window.PDColumns;
  if (!A || !F || !K) return;
  const { $, esc, icon, pushUndo, findNote, ownerBoard, homeBoard, renderAll, toast, showMenu, promptText, save, toWorld, ext } = A;
  const KB = () => window.PaperDeskColumns;

  /* ------------------------------------------------------------ helpers */
  const pad2 = (v) => String(v).padStart(2, '0');
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  function dueLabel(t) {
    if (!t.due) return '';
    const d = new Date(t.due + 'T12:00:00');
    return (t.due === todayIso() ? 'Today' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + (t.dueTime ? ' ' + t.dueTime : '');
  }
  const overdue = (t) => !t.done && t.due && t.due < todayIso();
  const subs = (t) => (Array.isArray(t.sub) ? t.sub : []);
  const parse = (s) => { const [i, j] = String(s).split('.').map(Number); return { i, j }; };
  const deskOf = (n) => ownerBoard(n.id) || homeBoard();
  /** A note's tags plus the tags on its checklist items (used by the tag views and search). */
  const itemTags = (n) => (n.type === 'checklist' ? n.tasks.flatMap((t) => K.tagsOf(t)) : []);

  function metaHtml(t, cls) {
    const s = subs(t);
    const bits = [
      t.due ? `<span class="${cls}-due ${window.PaperDeskPlanning ? window.PaperDeskPlanning.urgencyOf(t) : (overdue(t) ? 'late' : '')}">${icon('clock', 's12')}${esc(dueLabel(t))}</span>` : '', window.PaperDeskPlanning?.priorityChip(t) || '',
      ...K.tagsOf(t).map((g) => `<span class="${cls}-tag">#${esc(g)}</span>`),
      s.length ? `<span class="${cls}-subn">${s.filter((x) => x.done).length}/${s.length}</span>` : '',
    ].filter(Boolean);
    return bits.length ? `<div class="${cls}-meta">${bits.join('')}</div>` : '';
  }

  /* ------------------------------------------------------------ canvas checklist */
  function canvasChecklist(n) {
    const done = n.tasks.filter((t) => t.done).length;
    const pct = n.tasks.length ? Math.round((done / n.tasks.length) * 100) : 0;
    return `
      <div class="pd-cl-bar" title="${pct}% complete"><i style="width:${pct}%"></i></div>
      <div class="pd-cl-wrap">
        ${n.tasks.map((t, i) => `
          <div class="pd-cl-item" data-ti="${i}">
            <div class="pd-cl-row ${t.done ? 'done' : ''}">
              <span class="pd-cl-grip" data-task-grip="${i}" title="Drag to reorder, or out onto the paper to make a card">${icon('grip', 's12')}</span>
              <input type="checkbox" data-task="${i}" ${t.done ? 'checked' : ''}/>
              <input class="pd-task-in" data-task-edit="${i}" value="${esc(t.title)}" placeholder="Task item…"/>
              <button class="pd-task-more" data-task-more="${i}" title="Item options" aria-label="Item options">${icon('more', 's12')}</button>
              <button class="pd-task-del" data-task-del="${i}" title="Remove item" aria-label="Remove item">×</button>
            </div>
            ${metaHtml(t, 'pd-cl')}
            ${subs(t).map((s, j) => `
              <div class="pd-cl-row sub ${s.done ? 'done' : ''}">
                <input type="checkbox" data-sub="${i}.${j}" ${s.done ? 'checked' : ''}/>
                <input class="pd-task-in" data-sub-edit="${i}.${j}" value="${esc(s.title)}" placeholder="Subtask…"/>
                <button class="pd-task-del" data-sub-del="${i}.${j}" title="Remove subtask" aria-label="Remove subtask">×</button>
              </div>`).join('')}
          </div>`).join('')}
      </div>
      <div class="pd-cl-add">
        ${icon('plus', 's12')}
        <input data-task-new placeholder="Add task & press Enter…" aria-label="Add task"/>
      </div>`;
  }
  F.extendTypeBody((n) => (n.type === 'checklist' ? canvasChecklist(n) : null));

  /* ------------------------------------------------------------ Quick Look checklist */
  function viewerTasks(n) {
    return `<div class="tasks" data-vnote="${esc(n.id)}">${n.tasks.map((t, i) => `
      <div class="vtask-item">
        <div class="vtask-row">
          <label class="vtask ${t.done ? 'done' : ''}"><input type="checkbox" data-vtask="${i}" ${t.done ? 'checked' : ''}/><span>${esc(t.title)}</span></label>
          <button class="ib sm" data-vtmore="${i}" title="Item options" aria-label="Item options">${icon('more', 's16')}</button>
        </div>
        ${metaHtml(t, 'vt')}
        ${subs(t).map((s, j) => `
          <div class="vsub ${s.done ? 'done' : ''}">
            <input type="checkbox" data-vsub="${i}.${j}" ${s.done ? 'checked' : ''}/>
            <input class="vsub-in" data-vsub-edit="${i}.${j}" value="${esc(s.title)}" placeholder="Subtask…"/>
            <button class="ib sm" data-vsub-del="${i}.${j}" title="Remove subtask" aria-label="Remove subtask">×</button>
          </div>`).join('')}
      </div>`).join('')}</div>
      <label class="newtask">`;
  }
  F.extendViewerStage((n, lg, base) => {
    if (n.type !== 'checklist') return null;
    const html = base(n, lg);
    const out = html.replace(/<div class="tasks">[\s\S]*?<\/div>\s*<label class="newtask">/, () => viewerTasks(n));
    return out === html ? null : out;
  });

  /* ------------------------------------------------------------ actions */
  const where = { canvas: (n, sel) => $(`.note[data-id="${n.id}"] ${sel}`), viewer: (n, sel) => $(`[data-vnote="${n.id}"] ${sel}`) };
  function refocus(n, sel) {
    // The canvas may redraw a frame or two later; keep trying briefly until the new input exists.
    let tries = 0;
    const go = () => {
      const el = where.viewer(n, sel.viewer) || where.canvas(n, sel.canvas);
      if (el && document.activeElement !== el) { el.focus(); el.select?.(); }
      if ((!el || document.activeElement !== el) && ++tries < 12) requestAnimationFrame(go);
    };
    requestAnimationFrame(go);
  }
  function grow(n, rows) { if (rows > 0 && n.h < 380) n.h = Math.min(380, n.h + 26 * rows); }

  function addSub(n, i) {
    const t = n.tasks[i]; if (!t) return;
    pushUndo();
    t.sub = [...subs(t), { title: '', done: false }];
    grow(n, 1); renderAll();
    const j = t.sub.length - 1;
    refocus(n, { canvas: `[data-sub-edit="${i}.${j}"]`, viewer: `[data-vsub-edit="${i}.${j}"]` });
  }
  function delSub(n, i, j) {
    const t = n.tasks[i]; if (!t || !subs(t)[j]) return;
    pushUndo(); t.sub.splice(j, 1); if (!t.sub.length) delete t.sub; renderAll();
  }
  function moveItem(n, from, to) {
    if (from === to || !n.tasks[from]) return;
    pushUndo();
    const [t] = n.tasks.splice(from, 1);
    n.tasks.splice(to > from ? to - 1 : to, 0, t);
    renderAll();
  }
  function dueDialog(t) {
    const d = A.openDialog(`<h2>Due date</h2><p class="muted" style="margin:-4px 0 10px">${esc(t.title || 'Checklist item')}</p>
      <div class="kb-dlg-row"><label>Date<input class="field" type="date" name="d" value="${esc(t.due || '')}" autofocus/></label><label>Time<input class="field" type="time" name="t" value="${esc(t.dueTime || '')}"/></label></div>
      <div class="actions"><button class="btn" value="clear">Clear</button><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div>`);
    d.addEventListener('close', () => {
      if (d.returnValue === 'cancel' || !d.returnValue) return;
      pushUndo();
      if (d.returnValue === 'clear') { delete t.due; delete t.dueTime; }
      else { const v = d.querySelector('[name=d]').value, tm = d.querySelector('[name=t]').value; if (v) t.due = v; else delete t.due; if (v && tm) t.dueTime = tm; else delete t.dueTime; }
      renderAll();
    }, { once: true });
  }
  async function tagsDialog(t) {
    const v = await promptText('Item tags', 'Tags, separated by commas', K.tagsOf(t).join(', '), 'Save', 'e.g. home, errands');
    if (v == null) return;
    pushUndo();
    const g = [...new Set(v.split(/[,\n]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean))];
    if (g.length) t.tags = g; else delete t.tags;
    renderAll();
  }

  /** Turns item i of checklist n into a note of its own. `at` is a desk point (from a drop), or null. */
  function makeCard(n, i, at = null) {
    const t = n.tasks[i]; if (!t) return null;
    const board = deskOf(n);
    pushUndo();
    const s = subs(t);
    const o = { title: t.title || 'Untitled task' };
    if (t.done) o.done = true;
    if (t.due) o.due = t.due;
    if (t.dueTime) o.dueTime = t.dueTime;
    if (K.tagsOf(t).length) o.tags = [...t.tags];
    if (s.length) Object.assign(o, { type: 'checklist', tasks: s.map((x) => ({ title: x.title, done: !!x.done })), h: Math.min(380, 110 + s.length * 26) });
    o.x = Math.round(at ? at.x - 130 : n.x + n.w + 24);
    o.y = Math.round(at ? at.y - 24 : n.y);
    let colId = K.colOf(board, n);
    // With frames showing, a drop decides the column: the frame under it, or the Inbox outside all frames.
    if (at && window.PaperDeskFences?.isOn(board)) colId = K.frameAt(board, { x: at.x, y: at.y, w: 1, h: 1 }) || null;
    n.tasks.splice(i, 1);
    let card;
    if (KB()) card = KB().createCard(board, colId, o);
    else { card = Object.assign({ id: A.uid('n'), type: 'text', body: '', url: '', badges: [], tasks: [], meta: {}, scribbles: [], w: 260, h: 150, createdAt: Date.now() }, o); board.notes.push(card); }
    // Without a drop point, the card goes right after its checklist in the column.
    if (!at && colId != null && K.colOf(board, card) === colId) {
      const list = K.cardsIn(board, colId); const k = list.findIndex((x) => x.id === n.id);
      K.placeCard(board, card, colId, list[k + 1] && list[k + 1].id !== card.id ? list[k + 1].id : null);
    }
    renderAll();
    toast(`"${o.title}" is now a card`, true);
    return card;
  }

  function itemMenu(btn, n, i) {
    const t = n.tasks[i]; if (!t) return;
    showMenu(btn, [
      { lbl: t.title || 'Checklist item' },
      { label: t.due ? `Due ${dueLabel(t)}…` : 'Due date…', icon: 'clock', action: () => dueDialog(t) },
      { label: K.tagsOf(t).length ? `Tags: ${t.tags.map((g) => '#' + g).join(' ')}…` : 'Tags…', icon: 'tag', action: () => tagsDialog(t) }, ...(window.PaperDeskPlanning ? window.PaperDeskPlanning.menuItems(t) : []),
      { label: 'Add subtask', icon: 'plus', action: () => addSub(n, i) },
      { label: 'Make it a card', icon: 'kanban', action: () => makeCard(n, i) },
      ...(window.PaperDeskAITasks ? window.PaperDeskAITasks.itemMenuItems(n, i) : []),
      { sep: true },
      { label: 'Move up', icon: 'up', disabled: i === 0, action: () => moveItem(n, i, i - 1) },
      { label: 'Move down', icon: 'chevron', disabled: i === n.tasks.length - 1, action: () => moveItem(n, i, i + 2) },
      { label: 'Delete item', icon: 'trash', danger: true, action: () => { pushUndo(); n.tasks.splice(i, 1); renderAll(); } },
    ]);
  }

  /* ------------------------------------------------------------ events: canvas and Quick Look */
  const noteOfEl = (el) => {
    const host = el.closest('.note[data-id], [data-vnote]');
    return host ? findNote(host.dataset.id || host.dataset.vnote) : null;
  };
  document.addEventListener('click', (e) => {
    const more = e.target.closest('[data-task-more], [data-vtmore]');
    if (more) {
      const n = noteOfEl(more); if (!n) return;
      e.preventDefault(); e.stopPropagation();
      itemMenu(more, n, +(more.dataset.taskMore ?? more.dataset.vtmore));
      return;
    }
    const del = e.target.closest('[data-sub-del], [data-vsub-del]');
    if (del) {
      const n = noteOfEl(del); if (!n) return;
      e.preventDefault(); e.stopPropagation();
      const { i, j } = parse(del.dataset.subDel ?? del.dataset.vsubDel); delSub(n, i, j);
    }
  }, true);
  document.addEventListener('change', (e) => {
    const cb = e.target.closest('input[data-sub], input[data-vsub]'); if (!cb) return;
    const n = noteOfEl(cb); if (!n) return;
    e.stopPropagation();
    const { i, j } = parse(cb.dataset.sub ?? cb.dataset.vsub); const s = subs(n.tasks[i] || {})[j]; if (!s) return;
    pushUndo(); s.done = cb.checked;
    // Ticking the last open subtask ticks the item; unticking one unticks it.
    const t = n.tasks[i];
    if (cb.checked && t.sub.every((x) => x.done)) t.done = true;
    if (!cb.checked && t.done) t.done = false;
    renderAll();
  }, true);
  document.addEventListener('input', (e) => {
    const el = e.target.closest('[data-sub-edit], [data-vsub-edit]'); if (!el) return;
    const n = noteOfEl(el); if (!n) return;
    e.stopPropagation();
    const { i, j } = parse(el.dataset.subEdit ?? el.dataset.vsubEdit); const s = subs(n.tasks[i] || {})[j]; if (!s) return;
    pushUndo('sub_' + n.id); s.title = el.value; save();
  }, true);
  document.addEventListener('keydown', (e) => {
    const el = e.target.closest?.('[data-sub-edit], [data-vsub-edit]'); if (!el) return;
    const n = noteOfEl(el); if (!n) return;
    const { i, j } = parse(el.dataset.subEdit ?? el.dataset.vsubEdit); const t = n.tasks[i]; if (!t) return;
    if (e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation();
      if (!el.value.trim()) { delSub(n, i, j); return; }
      pushUndo(); t.sub.splice(j + 1, 0, { title: '', done: false }); grow(n, 1); renderAll();
      refocus(n, { canvas: `[data-sub-edit="${i}.${j + 1}"]`, viewer: `[data-vsub-edit="${i}.${j + 1}"]` });
    } else if (e.key === 'Backspace' && !el.value) {
      e.preventDefault(); e.stopPropagation(); delSub(n, i, j);
      if (j > 0) refocus(n, { canvas: `[data-sub-edit="${i}.${j - 1}"]`, viewer: `[data-vsub-edit="${i}.${j - 1}"]` });
    } else if (e.key === 'Escape') { el.blur(); e.stopPropagation(); }
    else e.stopPropagation(); // typing in a subtask never triggers canvas shortcuts
  }, true);

  /* ------------------------------------------------------------ drag an item: reorder or make a card */
  let drag = null;
  document.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest('[data-task-grip]'); if (!grip || e.button > 0) return;
    const noteEl = grip.closest('.note[data-id]'); const n = noteEl && findNote(noteEl.dataset.id); if (!n) return;
    e.preventDefault(); e.stopPropagation();
    drag = { n, i: +grip.dataset.taskGrip, noteEl, x0: e.clientX, y0: e.clientY, started: false, ghost: null, pid: e.pointerId };
    try { grip.setPointerCapture(e.pointerId); } catch { /* not all browsers */ }
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pid) return;
    if (!drag.started) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 5) return;
      drag.started = true;
      const g = document.createElement('div');
      g.className = 'pd-cl-ghost'; g.textContent = drag.n.tasks[drag.i]?.title || 'Task';
      document.body.appendChild(g); drag.ghost = g;
    }
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY - 14}px)`;
    const r = drag.noteEl.getBoundingClientRect();
    const out = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    drag.ghost.classList.toggle('out', out);
    drag.ghost.dataset.hint = out ? 'Drop to make a card' : 'Drop to reorder';
    e.preventDefault();
  }, true);
  function endDrag(e, cancel) {
    if (!drag || (e && e.pointerId !== drag.pid)) return;
    const d = drag; drag = null; d.ghost?.remove();
    if (cancel || !d.started) return;
    const r = d.noteEl.getBoundingClientRect();
    const out = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (out) { makeCard(d.n, d.i, toWorld(e.clientX, e.clientY)); return; }
    const rows = [...d.noteEl.querySelectorAll('.pd-cl-item')];
    let to = rows.length;
    for (const [k, row] of rows.entries()) { const b = row.getBoundingClientRect(); if (e.clientY < b.top + b.height / 2) { to = k; break; } }
    moveItem(d.n, d.i, to);
  }
  document.addEventListener('pointerup', (e) => endDrag(e, false), true);
  document.addEventListener('pointercancel', (e) => endDrag(e, true), true);

  /* ------------------------------------------------------------ search and tag views know item tags */
  ext.searchText.push((n) => (n.type === 'checklist' ? n.tasks.flatMap((t) => [...K.tagsOf(t).map((g) => '#' + g), ...subs(t).map((s) => s.title)]).join(' ') : ''));

  window.PaperDeskTasks = { makeCard, addSub, itemTags, dueLabel, subs, itemMenu };
})();
