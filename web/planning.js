/* PaperDesk planning — priority, repeats, "move to tomorrow", and due-date urgency on notes and checklist items.
 *
 * - Menus: a note's right-click menu and a checklist item's menu get Priority, Repeat and Move to tomorrow.
 * - Repeats: when a recurring note or item is ticked, it is open again on its next date (the same item,
 *   not a copy). The change is spotted after each save, so it happens a moment after the tick.
 * - Urgency: due dates are coloured late / today / soon (tomorrow or the day after).
 */
(function () {
  const A = window.PaperDeskApp, P = window.PDPlanCore;
  if (!A || !P) return;
  const { S, pushUndo, renderAll, save, toast, promptText } = A;

  const PRI = { high: 'High', medium: 'Medium', low: 'Low' };

  /* ---------- menus ---------- */
  function setRepeat(o, raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (!v || v === 'none' || v === 'never') { delete o.repeat; return true; }
    const n = /^(\d+)(\s*days?)?$/.exec(v);
    let rep = null;
    if (v === 'daily' || v === 'weekly' || v === 'monthly') rep = v;
    else if (n && +n[1] >= 2) rep = 'every:' + n[1];
    if (!rep) { toast('Try: daily, weekly, monthly, or a number of days (2 or more)'); return false; }
    o.repeat = rep;
    if (!o.due) o.due = P.todayIso();
    return true;
  }
  async function repeatDialog(o) {
    const v = await promptText('Repeat', 'daily, weekly, monthly, or a number of days', o.repeat ? P.repeatLabel(o.repeat).toLowerCase().replace('every ', '').replace(' days', '') : '', 'Save', 'e.g. weekly, or 3 for every 3 days (clear to stop)');
    if (v == null) return;
    pushUndo();
    if (setRepeat(o, v)) renderAll();
  }

  /** Menu entries for any note or checklist item (an object with due, repeat, priority, done). */
  function menuItems(o) {
    const pri = o.priority;
    return [
      { label: 'Move to tomorrow', icon: 'clock', action: () => { pushUndo(); o.due = P.addDays(P.todayIso(), 1); renderAll(); } },
      { label: 'Priority', icon: 'flag', sub: [{ head: 'Priority', icon: 'flag' },
        ...P.PRIORITIES.map((p) => ({ label: PRI[p], checked: pri === p, action: () => { pushUndo(); o.priority = p; renderAll(); } })),
        { label: 'No priority', checked: !pri, action: () => { pushUndo(); delete o.priority; renderAll(); } }] },
      { label: o.repeat ? `Repeats ${P.repeatLabel(o.repeat)}…` : 'Repeat…', icon: 'refresh', action: () => repeatDialog(o) },
    ];
  }
  const priorityChip = (o) => (o.priority && PRI[o.priority] ? `<span class="pri pri-${o.priority}">${PRI[o.priority]}</span>` : '');
  const urgencyOf = (o) => P.urgency(o.due, o.done);

  /* ---------- repeats: spot a tick after each save ---------- */
  // Last seen done state per object. Objects replaced by sync or undo start fresh, so they never repeat by mistake.
  const seen = new WeakMap();
  function sweep() {
    let changed = false;
    for (const b of S.boards) for (const n of b.notes) {
      const prev = seen.get(n);
      if (prev && !prev.done && n.done && P.advance(n)) changed = true;
      seen.set(n, { done: !!n.done });
      for (const t of n.tasks || []) {
        const pt = seen.get(t);
        if (pt && !pt.done && t.done && P.advance(t)) changed = true;
        seen.set(t, { done: !!t.done });
      }
    }
    return changed;
  }
  // Start from the current state, so the first save does not treat everything as new.
  sweep();
  document.addEventListener('pd:saved', () => {
    if (sweep()) { save(); renderAll(); toast('Repeats: next date set'); }
  });

  window.PaperDeskPlanning = { menuItems, priorityChip, urgencyOf, setRepeat };
})();
