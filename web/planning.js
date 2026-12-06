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

  const PRI = P.PRIORITY_LABEL;
  const REPEAT_HELP = 'Try: daily, weekly, monthly, or a number of days (2 or more), such as "every 3 days"';

  /* ---------- menus ---------- */
  /** Sets a repeat from typed text (see PDPlanCore.parseRepeatInput). Returns false, changing nothing, when the text makes no sense. */
  function setRepeat(o, raw) {
    const rep = P.parseRepeatInput(raw);
    if (rep === null) { toast(REPEAT_HELP); return false; }
    if (!rep) { delete o.repeat; return true; }
    o.repeat = rep;
    if (!o.due) o.due = P.todayIso();
    return true;
  }
  async function repeatDialog(o) {
    let initial = o.repeat ? P.repeatLabel(o.repeat).toLowerCase() : '', label = 'daily, weekly, monthly, or every N days';
    for (;;) {
      const v = await promptText('Repeat', label, initial, 'Save', 'e.g. weekly, or every 3 days (clear to stop)');
      if (v == null) return;
      // Check first: a step that changes nothing must not land on the undo list. Ask again, keeping what was typed.
      if (P.parseRepeatInput(v) === null) { initial = v; label = `Not understood. ${REPEAT_HELP}`; continue; }
      pushUndo();
      setRepeat(o, v); renderAll();
      return;
    }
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
