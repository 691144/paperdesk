/* PaperDesk agenda and calendar — every open note and checklist item with a due date, across all desks.
 *
 * Agenda: grouped as overdue, today, tomorrow, the next six days, and later.
 * Month: a calendar grid. Drag an item onto another day to reschedule it (mouse; on touch use Tomorrow in the agenda).
 * From either you can tick an item off, move it to tomorrow, or open it. A recurring item moves on to its next
 * date when it is ticked (planning.js), so the list is redrawn a moment later.
 */
(function () {
  const A = window.PaperDeskApp, P = window.PDPlanCore;
  if (!A || !P) return;
  const { S, $, esc, icon, openDialog, pushUndo, renderAll, save, openPreview, toast } = A;

  let cur = [];          // the rows on screen, by index
  let mode = 'agenda';   // 'agenda' | 'month'
  let month = null;      // first day of the shown month, as {y, m}

  function collect() {
    const out = [];
    for (const b of S.boards) {
      if (b.isGroup) continue;
      for (const n of b.notes) {
        if (n.due) out.push({ kind: 'note', id: n.id, title: n.title || 'Untitled', sub: b.title, due: n.due, dueTime: n.dueTime, done: !!n.done, ref: n });
        (n.tasks || []).forEach((t) => {
          if (t.due) out.push({ kind: 'item', id: n.id, title: t.title || 'Checklist item', sub: `${b.title} · ${n.title || 'Checklist'}`, due: t.due, dueTime: t.dueTime, done: !!t.done, ref: t });
        });
      }
    }
    return out;
  }
  const dayLabel = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const monthLabel = (y, m) => new Date(y, m, 1, 12).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  /* ---------- agenda ---------- */
  function agendaHtml() {
    const buckets = P.agendaBuckets(collect());
    cur = [];
    const total = buckets.reduce((n, b) => n + b.items.length, 0);
    if (!total) return `<p class="muted ag-empty">Nothing due. Set a due date from a note's or an item's menu and it will show up here.</p>`;
    return buckets.map((b) => `<section class="ag-b ag-${b.key}">
      <h3>${esc(b.title)} <small>${b.items.length}</small></h3>
      ${b.items.map((it) => {
        const i = cur.push(it) - 1;
        const when = b.key === 'late' || b.key === 'today' ? '' : dayLabel(it.due);
        return `<div class="ag-row">
          <input type="checkbox" data-ag-done="${i}" ${it.done ? 'checked' : ''} aria-label="Done: ${esc(it.title)}"/>
          <button class="ag-main" data-ag-open="${i}">
            <b>${esc(it.title)}</b>
            <small>${esc(it.sub)}</small>
          </button>
          <span class="ag-when">${[when, it.dueTime].filter(Boolean).map(esc).join(' ')}</span>
          <button class="btn ghost ag-tom" data-ag-tomorrow="${i}">Tomorrow</button>
        </div>`;
      }).join('')}
    </section>`).join('');
  }

  /* ---------- month ---------- */
  function monthHtml() {
    const items = collect().filter((it) => !it.done);
    const byDay = new Map();
    for (const it of items) { if (!byDay.has(it.due)) byDay.set(it.due, []); byDay.get(it.due).push(it); }
    cur = items;   // indexes into this list, for drag and open
    const today = P.todayIso();
    const weeks = P.monthGrid(month.y, month.m);
    const idx = new Map(items.map((it, i) => [it, i]));
    const LIMIT = 3;
    const head = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => `<div class="cal-dow">${d}</div>`).join('');
    const cells = weeks.map((w) => w.map((day) => {
      const list = (byDay.get(day) || []).sort((a, b) => (a.dueTime || '99:99').localeCompare(b.dueTime || '99:99') || a.title.localeCompare(b.title));
      const shown = list.slice(0, LIMIT);
      const inMonth = +day.slice(5, 7) - 1 === month.m;
      return `<div class="cal-day ${inMonth ? '' : 'other'} ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}" data-day="${day}">
        <div class="cal-num">${+day.slice(8, 10)}</div>
        ${shown.map((it) => `<button class="cal-chip ${P.urgency(it.due, false) === 'late' ? 'late' : ''}" draggable="true" data-ag-drag="${idx.get(it)}" data-ag-open="${idx.get(it)}" title="${esc(it.title)} · ${esc(it.sub)}">${it.dueTime ? `<i>${esc(it.dueTime)}</i> ` : ''}${esc(it.title)}</button>`).join('')}
        ${list.length > LIMIT ? `<small class="cal-more">+${list.length - LIMIT} more</small>` : ''}
      </div>`;
    }).join('')).join('');
    return `<div class="cal-bar">
        <button class="btn ghost" data-cal="prev" aria-label="Previous month">${icon('chev-l')}</button>
        <b>${esc(monthLabel(month.y, month.m))}</b>
        <button class="btn ghost" data-cal="next" aria-label="Next month">${icon('chev-r')}</button>
        <button class="btn ghost" data-cal="today">Today</button>
      </div>
      <div class="cal-grid">${head}${cells}</div>
      <p class="ag-note">Drag an item to another day to reschedule it. Click it to open the note.</p>`;
  }

  function bodyHtml() { return mode === 'month' ? monthHtml() : agendaHtml(); }
  function rebuild(dl) {
    const body = dl.querySelector('#ag-body'); if (body) body.innerHTML = bodyHtml();
    dl.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === mode)));
  }
  function setDue(it, day) {
    pushUndo();
    it.ref.due = day;
    save(); renderAll({ preview: false });
  }

  function open(initial = 'agenda') {
    mode = initial;
    const now = new Date(); month = { y: now.getFullYear(), m: now.getMonth() };
    const dl = openDialog(`<h2>Agenda</h2>
      <div class="seg ag-seg" role="group" aria-label="View">
        <button type="button" data-view="agenda" aria-pressed="${mode === 'agenda'}">Agenda</button>
        <button type="button" data-view="month" aria-pressed="${mode === 'month'}">Month</button>
      </div>
      <p class="ag-note">Open tasks and notes with a due date, from every desk.</p>
      <div id="ag-body" class="ag">${bodyHtml()}</div>
      <div class="actions"><button class="btn" value="cancel">Close</button></div>`, (d) => {
      d.addEventListener('change', (e) => {
        const cb = e.target.closest?.('[data-ag-done]'); if (!cb) return;
        const it = cur[+cb.dataset.agDone]; if (!it) return;
        pushUndo();
        it.ref.done = cb.checked;
        save(); renderAll({ preview: false });
        setTimeout(() => rebuild(d), 350);   // a recurring item moves on after the save
      });
      d.addEventListener('click', (e) => {
        const view = e.target.closest?.('[data-view]');
        if (view) { mode = view.dataset.view; rebuild(d); return; }
        const cal = e.target.closest?.('[data-cal]');
        if (cal) {
          if (cal.dataset.cal === 'today') { const n = new Date(); month = { y: n.getFullYear(), m: n.getMonth() }; }
          else { const step = cal.dataset.cal === 'next' ? 1 : -1; const dt = new Date(month.y, month.m + step, 1); month = { y: dt.getFullYear(), m: dt.getMonth() }; }
          rebuild(d); return;
        }
        const tom = e.target.closest?.('[data-ag-tomorrow]');
        if (tom) {
          const it = cur[+tom.dataset.agTomorrow]; if (!it) return;
          setDue(it, P.addDays(P.todayIso(), 1)); rebuild(d); return;
        }
        const op = e.target.closest?.('[data-ag-open]');
        if (op) {
          const it = cur[+op.dataset.agOpen]; if (!it) return;
          d.close('cancel');
          setTimeout(() => openPreview(it.id), 0);
        }
      });
      // Month view: drag an item onto a day.
      d.addEventListener('dragstart', (e) => {
        const chip = e.target.closest?.('[data-ag-drag]'); if (!chip) return;
        e.dataTransfer.setData('text/plain', chip.dataset.agDrag);
        e.dataTransfer.effectAllowed = 'move';
      });
      d.addEventListener('dragover', (e) => { if (e.target.closest?.('[data-day]')) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
      d.addEventListener('drop', (e) => {
        const cell = e.target.closest?.('[data-day]'); if (!cell) return;
        e.preventDefault();
        const it = cur[+e.dataTransfer.getData('text/plain')]; if (!it || it.due === cell.dataset.day) return;
        setDue(it, cell.dataset.day);
        toast(`Moved to ${dayLabel(cell.dataset.day)}`);
        rebuild(d);
      });
    });
    return dl;
  }

  // Top-bar button, next to the sync button.
  function addButton() {
    if ($('#agenda-btn')) return;
    const b = document.createElement('button');
    b.className = 'ib'; b.id = 'agenda-btn'; b.type = 'button';
    b.setAttribute('aria-label', 'Agenda and calendar: due dates across all desks'); b.title = 'Agenda and calendar: due dates across all desks';
    b.innerHTML = icon('calendar');
    b.addEventListener('click', () => open('agenda'));
    const sync = $('#sync-btn'); if (sync) sync.parentNode.insertBefore(b, sync);
  }
  addButton();

  window.PaperDeskAgenda = { open };
})();
