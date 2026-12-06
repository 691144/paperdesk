/* PaperDesk Freeboard: clicks and edits inside notes on the canvas.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, clamp, S, vpEl, save, pushUndo, undo, findNote, pathOf, renderAll, drawOverview, select, openPreview, toast
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  /* ------------------------------------------------------------------
     10. On-Canvas Interactive Event Delegation (Inline Edits, Drawing Pad,
         Checklist, Audio Scrubber, Alarm, Calendar, RSVP, Stamp)
     ------------------------------------------------------------------ */
  // Prevent note drag when interacting with inline controls inside notes
  vpEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.pd-wave-scrub, .pd-stamp-picker, .pd-stamp-glyph, .pd-rsvp-btn, .pd-alarm-toggle, .pd-rec-btn, select')) {
      e.stopPropagation();
    }
  }, true);

  // Select note automatically when focusing any inline field inside it
  vpEl.addEventListener('focusin', (e) => {
    const noteEl = e.target.closest('.note');
    if (noteEl && S.sel !== noteEl.dataset.id) {
      select(noteEl.dataset.id);
    }
  });

  // Prevent double-clicking text inside inline inputs/controls from opening Quick Look modal
  vpEl.addEventListener('dblclick', (e) => {
    if (e.target.closest('input, textarea, button, select, .pd-draw-wrap, .pd-wave-scrub, .pd-stamp-picker')) {
      e.stopPropagation();
    }
  }, true);

  // Interactive Drawing Pad inside `drawing` notes
  let padStroke = null;
  vpEl.addEventListener('pointerdown', (e) => {
    const svg = e.target.closest('.pd-draw-surface');
    if (!svg) return;
    e.stopPropagation();
    const wrap = svg.closest('.pd-draw-wrap');
    const n = findNote(wrap.dataset.drawPad);
    if (!n) return;
    pushUndo('draw_' + n.id);
    const r = svg.getBoundingClientRect();
    const vbW = Math.max(160, n.w - 26), vbH = Math.max(70, n.h - 76);
    const pt = [((e.clientX - r.left) / r.width) * vbW, ((e.clientY - r.top) / r.height) * vbH];
    const color = n.meta?.penColor || S.ink || '#2D55D9';
    const stroke = { color, width: 2.6, points: [pt] };
    n.scribbles = n.scribbles || [];
    n.scribbles.push(stroke);
    const pathEl = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    pathEl.setAttribute('fill', 'none');
    pathEl.setAttribute('stroke', color);
    pathEl.setAttribute('stroke-width', '2.6');
    pathEl.setAttribute('stroke-linecap', 'round');
    pathEl.setAttribute('stroke-linejoin', 'round');
    pathEl.setAttribute('d', pathOf(stroke.points));
    svg.appendChild(pathEl);
    padStroke = { svg, stroke, pathEl, vbW, vbH };
    try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  }, true);   // capture: runs before the canvas's own note-drag handler, which this stops

  vpEl.addEventListener('pointermove', (e) => {
    if (!padStroke) return;
    const r = padStroke.svg.getBoundingClientRect();
    const pt = [
      clamp(((e.clientX - r.left) / r.width) * padStroke.vbW, 0, padStroke.vbW),
      clamp(((e.clientY - r.top) / r.height) * padStroke.vbH, 0, padStroke.vbH)
    ];
    padStroke.stroke.points.push(pt);
    padStroke.pathEl.setAttribute('d', pathOf(padStroke.stroke.points));
  });

  vpEl.addEventListener('pointerup', () => {
    if (!padStroke) return;
    padStroke = null;
    save();
  });

  // Inline input changes on canvas note containers
  vpEl.addEventListener('input', (e) => {
    const noteEl = e.target.closest('.note');
    if (!noteEl) return;
    const n = findNote(noteEl.dataset.id);
    if (!n) return;

    const field = e.target.dataset.noteField;
    if (field) {
      pushUndo('inline_' + n.id);
      n[field] = e.target.value;
      save();
      (App.overviewSoon || drawOverview)();   // the minimap once per frame, not once per key
      return;
    }
    if (e.target.hasAttribute('data-task-edit')) {
      const idx = +e.target.dataset.taskEdit;
      if (n.tasks[idx]) {
        pushUndo('task_' + n.id);
        n.tasks[idx].title = e.target.value;
        save();
      }
      return;
    }
    if (e.target.hasAttribute('data-email-to')) {
      n.meta = n.meta || {};
      n.meta.sender = e.target.value.trim();
      n.url = FB.mailtoOf(n.meta.sender, n.title || '');
      save();
      return;
    }
    if (e.target.hasAttribute('data-cal-loc')) {
      n.meta = n.meta || {};
      n.meta.location = e.target.value;
      save();
    }
  });

  vpEl.addEventListener('change', (e) => {
    const noteEl = e.target.closest('.note');
    if (!noteEl) return;
    const n = findNote(noteEl.dataset.id);
    if (!n) return;
    n.meta = n.meta || {};

    if (e.target.hasAttribute('data-alarm-time')) {
      pushUndo();
      n.meta.time24 = e.target.value;
      n.meta.alarmTime = `${n.meta.dateIso || 'Today'} ${e.target.value}`;
      n.meta.armed = true;
      n.meta.ringing = false;
      // A time that has already passed is not rung for retroactively.
      if (FB.RC.isPast(n.meta.dateIso, n.meta.time24)) n.meta.lastFiredKey = `${n.meta.dateIso || FB.localIso()} ${n.meta.time24}`;
      save(); renderAll();
      toast(`Reminder set for ${e.target.value}`);
    } else if (e.target.hasAttribute('data-alarm-date')) {
      pushUndo();
      n.meta.dateIso = e.target.value;
      n.meta.alarmTime = `${e.target.value} ${FB.extractAlarmTime24(n)}`;
      n.meta.ringing = false;
      if (FB.RC.isPast(n.meta.dateIso, FB.extractAlarmTime24(n))) n.meta.lastFiredKey = `${n.meta.dateIso} ${FB.extractAlarmTime24(n)}`;
      else { n.meta.armed = true; delete n.meta.lastFiredKey; }
      save(); renderAll();
    } else if (e.target.hasAttribute('data-cal-date')) {
      pushUndo();
      n.meta.date = e.target.value;
      save(); renderAll();
    } else if (e.target.hasAttribute('data-cal-time')) {
      pushUndo();
      n.meta.time = e.target.value;
      save();
    }
  });

  vpEl.addEventListener('keydown', (e) => {
    const noteEl = e.target.closest('.note');
    if (!noteEl) return;
    const n = findNote(noteEl.dataset.id);
    if (!n) return;

    if (e.target.hasAttribute('data-task-new') && e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const val = e.target.value.trim();
      if (!val) return;
      pushUndo();
      n.tasks.push({ title: val, done: false });
      if (n.h < 120 + n.tasks.length * 26) n.h = Math.min(380, n.h + 26);
      renderAll();
      $(`.note[data-id="${n.id}"] [data-task-new]`)?.focus();
      return;
    }
    if (e.target.classList.contains('pd-inline-title') && e.key === 'Enter') {
      e.preventDefault();
      e.target.blur();
      const next = $(`.note[data-id="${n.id}"] .pd-inline-body, .note[data-id="${n.id}"] [data-task-new]`);
      next?.focus();
    }
  });

  vpEl.addEventListener('click', (e) => {
    const noteEl = e.target.closest('.note');
    if (!noteEl) return;
    const n = findNote(noteEl.dataset.id);
    if (!n) return;
    n.meta = n.meta || {};

    if (e.target.closest('[data-ql]')) {
      openPreview(n.id);
      return;
    }
    if (e.target.closest('[data-rec]')) {
      e.stopPropagation();
      FB.toggleVoiceRecording(n);
      return;
    }
    const scrubBar = e.target.closest('[data-scrub]');
    if (scrubBar) {
      e.stopPropagation();
      FB.togglePlayMedia(n, parseFloat(scrubBar.dataset.scrub));
      return;
    }
    if (e.target.closest('[data-play]')) {
      e.stopImmediatePropagation();
      FB.togglePlayMedia(n);
      return;
    }
    const taskDel = e.target.closest('[data-task-del]');
    if (taskDel) {
      e.stopPropagation();
      pushUndo();
      n.tasks.splice(+taskDel.dataset.taskDel, 1);
      renderAll();
      return;
    }
    const padInk = e.target.closest('[data-pad-ink]');
    if (padInk) {
      e.stopPropagation();
      n.meta.penColor = padInk.dataset.padInk;
      S.ink = padInk.dataset.padInk;
      renderAll();
      return;
    }
    if (e.target.closest('[data-pad-undo]')) {
      e.stopPropagation();
      if (n.scribbles?.length) { pushUndo(); n.scribbles.pop(); renderAll(); }
      return;
    }
    if (e.target.closest('[data-pad-clear]')) {
      e.stopPropagation();
      if (n.scribbles?.length) { pushUndo(); n.scribbles = []; renderAll(); }
      return;
    }
    if (e.target.closest('[data-alarm-arm]')) {
      e.stopPropagation();
      pushUndo();
      if (n.meta.ringing) { n.meta.ringing = false; n.meta.armed = false; }
      else n.meta.armed = n.meta.armed === false;
      renderAll();
      return;
    }
    if (e.target.closest('[data-alarm-test]')) {
      e.stopPropagation();
      FB.triggerAlarmPopup(n);
      return;
    }
    const rsvpBtn = e.target.closest('[data-rsvp]');
    if (rsvpBtn) {
      e.stopPropagation();
      pushUndo();
      const prev = n.meta.myRsvp;
      const next = rsvpBtn.dataset.rsvp;
      n.meta.myRsvp = prev === next ? 'pending' : next;
      delete n.meta.rsvp;   // the old made-up "4/5 going" count
      renderAll();
      toast(n.meta.myRsvp === 'pending' ? 'Answer cleared' : `Your answer: ${{ accepted: 'going', maybe: 'maybe', declined: 'not going' }[next]}`);
      return;
    }
    const stampPick = e.target.closest('[data-stamp-pick]');
    if (stampPick) {
      e.stopPropagation();
      pushUndo();
      const st = FB.STAMPS.find((s) => s.id === stampPick.dataset.stampPick);
      if (st) {
        n.meta.stampId = st.id;
        if (FB.STAMPS.some((s) => s.label === n.title)) n.title = st.label;
      }
      renderAll();
      return;
    }
    if (e.target.closest('[data-stamp-cycle]')) {
      e.stopPropagation();
      pushUndo();
      const idx = FB.STAMPS.findIndex((s) => s.id === n.meta.stampId);
      const st = FB.STAMPS[(idx + 1) % FB.STAMPS.length];
      n.meta.stampId = st.id;
      renderAll();
      return;
    }
    if (e.target.closest('[data-resnip]')) {
      e.stopPropagation();
      FB.startScreenSnipper(null, n.id);   // replaces this note's picture
      return;
    }
  }, true);
})();
