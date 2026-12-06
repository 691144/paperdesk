/* PaperDesk agenda and calendar — every open note and checklist item with a due date, across all desks.
 *
 * Agenda: grouped as overdue, today, tomorrow, the next six days, and later. Each row has a date box to
 * reschedule it (works with the keyboard and on touch) and a Tomorrow button.
 * Month: a calendar grid. Drag an item onto another day to reschedule it, or focus it and press
 * Shift+Arrow keys (left/right a day, up/down a week). "+N more" shows the rest of a busy day.
 * From either you can tick an item off, move it, or open it. A recurring item moves on to its next
 * date when it is ticked (planning.js), so the list is redrawn a moment later.
 * Dates come from PDPlanCore; weekday and month names follow the device language.
 */
(function () {
  const A = window.PaperDeskApp, P = window.PDPlanCore;
  if (!A || !P) return;
  const { S, $, esc, icon, openDialog, pushUndo, renderAll, save, openPreview, toast } = A;

  let cur = [];          // the rows on screen, by index
  let mode = 'agenda';   // 'agenda' | 'month'
  let month = null;      // first day of the shown month, as {y, m}
  let expanded = new Set(); // month view: days whose full list is shown ("+N more" pressed)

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
  const dayLabel = (iso) => P.parseIso(iso).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  const longDay = (iso) => P.parseIso(iso).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const monthLabel = (y, m) => new Date(y, m, 1, 12).toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const thisMonth = () => { const t = P.parseIso(P.todayIso()); return { y: t.getFullYear(), m: t.getMonth() }; };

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
          <label class="ag-check"><input type="checkbox" data-ag-done="${i}" ${it.done ? 'checked' : ''} aria-label="Done: ${esc(it.title)}"/></label>
          <button type="button" class="ag-main" data-ag-open="${i}">
            <b>${esc(it.title)}</b>
            <small>${esc(it.sub)}</small>
          </button>
          <span class="ag-when">${[when, it.dueTime].filter(Boolean).map(esc).join(' ')}</span>
          <input type="date" class="ag-date" data-ag-date="${i}" value="${esc(it.due)}" aria-label="Due date: ${esc(it.title)}" title="Pick a new date"/>
          <button type="button" class="btn ghost ag-tom" data-ag-tomorrow="${i}">Tomorrow</button>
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
    const head = P.weekdayNames(undefined).map((d) => `<div class="cal-dow">${esc(d)}</div>`).join('');
    const cells = weeks.map((w) => w.map((day) => {
      const list = (byDay.get(day) || []).sort((a, b) => P.compareDue(a, b) || a.title.localeCompare(b.title));
      const all = expanded.has(day);
      const shown = all ? list : list.slice(0, LIMIT);
      const inMonth = +day.slice(5, 7) - 1 === month.m;
      return `<div class="cal-day ${inMonth ? '' : 'other'} ${day === today ? 'today' : ''} ${day < today ? 'past' : ''}" data-day="${day}" role="group" aria-label="${esc(longDay(day))}">
        <div class="cal-num">${+day.slice(8, 10)}</div>
        ${shown.map((it) => `<button type="button" class="cal-chip ${P.urgency(it.due, false) === 'late' ? 'late' : ''}" draggable="true" data-ag-drag="${idx.get(it)}" data-ag-open="${idx.get(it)}" title="${esc(it.title)} · ${esc(it.sub)} (Shift+Arrow keys move it)">${it.dueTime ? `<i>${esc(it.dueTime)}</i> ` : ''}${esc(it.title)}</button>`).join('')}
        ${list.length > LIMIT ? `<button type="button" class="cal-more" data-ag-more="${day}" aria-expanded="${all}">${all ? 'Show less' : `+${list.length - LIMIT} more`}</button>` : ''}
      </div>`;
    }).join('')).join('');
    return `<div class="cal-bar">
        <button type="button" class="btn ghost" data-cal="prev" aria-label="Previous month">${icon('chev-l')}</button>
        <b>${esc(monthLabel(month.y, month.m))}</b>
        <button type="button" class="btn ghost" data-cal="next" aria-label="Next month">${icon('chev-r')}</button>
        <button type="button" class="btn ghost" data-cal="today">Today</button>
      </div>
      <div class="cal-grid">${head}${cells}</div>
      <p class="ag-note">Drag an item to another day, or focus it and press Shift+Arrow keys, to reschedule it. Click it to open the note.</p>`;
  }

  function bodyHtml() { return mode === 'month' ? monthHtml() : agendaHtml(); }
  function rebuild(dl) {
    const body = dl.querySelector('#ag-body'); if (body) body.innerHTML = bodyHtml();
    dl.classList.toggle('ag-wide', mode === 'month');   // the month grid needs more room than a normal dialog
    dl.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === mode)));
  }
  function setDue(it, day) {
    pushUndo();
    it.ref.due = day;
    save(); renderAll({ preview: false });
  }
  // After a redraw, focus goes back to the moved item, so keyboard moves can continue.
  function refocus(dl, ref) {
    const i = cur.findIndex((x) => x.ref === ref);
    if (i >= 0) dl.querySelector(`[data-ag-drag="${i}"], [data-ag-date="${i}"]`)?.focus();
  }

  function open(initial = 'agenda') {
    mode = initial;
    month = thisMonth(); expanded = new Set();
    const dl = openDialog(`<h2>Agenda</h2>
      <div class="seg ag-seg" role="group" aria-label="View">
        <button type="button" data-view="agenda" aria-pressed="${mode === 'agenda'}">Agenda</button>
        <button type="button" data-view="month" aria-pressed="${mode === 'month'}">Month</button>
      </div>
      <p class="ag-note">Open tasks and notes with a due date, from every desk.</p>
      <div id="ag-body" class="ag">${bodyHtml()}</div>
      <div class="actions"><button class="btn" value="cancel">Close</button></div>`, (d) => {
      d.classList.toggle('ag-wide', mode === 'month');
      d.addEventListener('change', (e) => {
        const date = e.target.closest?.('[data-ag-date]');
        if (date) {
          const it = cur[+date.dataset.agDate]; if (!it || !date.value || date.value === it.due) return;
          setDue(it, date.value);
          toast(`Moved to ${dayLabel(date.value)}`);
          rebuild(d); refocus(d, it.ref);
          return;
        }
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
          if (cal.dataset.cal === 'today') month = thisMonth();
          else { const step = cal.dataset.cal === 'next' ? 1 : -1; const dt = new Date(month.y, month.m + step, 1, 12); month = { y: dt.getFullYear(), m: dt.getMonth() }; }
          rebuild(d); return;
        }
        const more = e.target.closest?.('[data-ag-more]');
        if (more) {
          const day = more.dataset.agMore;
          if (expanded.has(day)) expanded.delete(day); else expanded.add(day);
          rebuild(d); d.querySelector(`[data-ag-more="${day}"]`)?.focus();
          return;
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
      // Month view, keyboard: Shift+Left/Right moves the focused item a day, Shift+Up/Down a week.
      d.addEventListener('keydown', (e) => {
        // Enter in a date box would submit the dialog's form and close it; the date is taken on change anyway.
        if (e.key === 'Enter' && e.target.matches?.('[data-ag-date]')) { e.preventDefault(); e.stopPropagation(); return; }
        const chip = e.target.closest?.('[data-ag-drag]');
        const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
        if (!chip || !e.shiftKey || !step || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const it = cur[+chip.dataset.agDrag]; if (!it) return;
        const day = P.addDays(it.due, step);
        setDue(it, day);
        const dt = P.parseIso(day);
        if (dt.getMonth() !== month.m || dt.getFullYear() !== month.y) month = { y: dt.getFullYear(), m: dt.getMonth() };   // follow it into the next month
        rebuild(d); refocus(d, it.ref);
        toast(`Moved to ${dayLabel(day)}`);
      });
      // Month view: drag an item onto a day. The day under the pointer is highlighted.
      let over = null;
      const mark = (cell) => { if (over === cell) return; over?.classList.remove('drop-on'); over = cell; over?.classList.add('drop-on'); };
      d.addEventListener('dragstart', (e) => {
        const chip = e.target.closest?.('[data-ag-drag]'); if (!chip) return;
        e.dataTransfer.setData('text/plain', chip.dataset.agDrag);
        e.dataTransfer.effectAllowed = 'move';
      });
      d.addEventListener('dragover', (e) => { const cell = e.target.closest?.('[data-day]'); mark(cell || null); if (cell) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; } });
      d.addEventListener('dragleave', (e) => { if (!d.contains(e.relatedTarget)) mark(null); });
      d.addEventListener('dragend', () => mark(null));
      d.addEventListener('drop', (e) => {
        const cell = e.target.closest?.('[data-day]'); mark(null); if (!cell) return;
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
