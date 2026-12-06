/* PaperDesk Freeboard: reminders: when they ring, the popup and system notifications.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, esc, icon, S, save, findNote, ownerBoard, renderAll, reveal, select, switchTo, toast
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    RC: { get: () => RC },
    extractAlarmTime24: { get: () => extractAlarmTime24 },
    triggerAlarmPopup: { get: () => triggerAlarmPopup },
    alarmCountdownText: { get: () => alarmCountdownText },
  });

  /* ------------------------------------------------------------------
     3. Reminders: when they ring (reminder-core.js), the popup, and system notifications
     ------------------------------------------------------------------ */
  const RC = window.PDReminderCore;
  let alarmModalEl = null;
  let activeAlarmNoteId = null;
  let alarmOpener = null;   // the element that had focus before the popup, to return to

  function closeAlarmPopup() {
    if (!alarmModalEl) return;
    alarmModalEl.classList.remove('show');
    alarmModalEl.hidden = true;
    activeAlarmNoteId = null;
    if (alarmOpener?.isConnected) alarmOpener.focus();
    alarmOpener = null;
  }

  function ensureAlarmModal() {
    if (alarmModalEl) return alarmModalEl;
    alarmModalEl = document.createElement('div');
    alarmModalEl.id = 'pd-alarm-modal';
    alarmModalEl.setAttribute('role', 'alertdialog');
    alarmModalEl.setAttribute('aria-modal', 'false');
    alarmModalEl.setAttribute('aria-labelledby', 'pd-alarm-title');
    alarmModalEl.setAttribute('aria-describedby', 'pd-alarm-body');
    alarmModalEl.tabIndex = -1;
    alarmModalEl.hidden = true;
    document.body.appendChild(alarmModalEl);
    alarmModalEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); alarmModalEl.querySelector('[data-alarm-act="dismiss"]')?.click(); }
    });
    alarmModalEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-alarm-act]');
      if (!btn) return;
      const n = activeAlarmNoteId ? findNote(activeAlarmNoteId) : null;
      const act = btn.dataset.alarmAct;
      if (act === 'dismiss') {
        if (n) {
          n.meta.ringing = false;
          if (!n.meta.repeat || n.meta.repeat === 'once') n.meta.armed = false;
        }
        closeAlarmPopup();
        save(); renderAll();
      } else if (act === 'snooze5' || act === 'snooze15') {
        const mins = act === 'snooze5' ? 5 : 15;
        if (n) {
          const next = new Date(Date.now() + mins * 60000);
          n.meta.time24 = RC.minuteKey(next).slice(11);
          n.meta.dateIso = RC.isoOf(next);
          n.meta.alarmTime = `Today ${n.meta.time24}`;
          n.meta.armed = true;
          n.meta.ringing = false;
          toast(`Snoozed for ${mins} minutes (until ${n.meta.time24})`);
        }
        closeAlarmPopup();
        save(); renderAll();
      } else if (act === 'open' && n) {
        closeAlarmPopup();
        const ob = ownerBoard(n.id);
        if (ob && S.activeId !== ob.id) switchTo(ob.id);
        select(n.id);
        reveal(n);
      }
    });
    return alarmModalEl;
  }

  const extractAlarmTime24 = (n) => RC.timeOf(n.meta || {}, n.title) || '17:30';

  /** A system notification, through the service worker where there is one (Android needs that; `new Notification` throws there). */
  async function systemNotify(note, body) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const title = `PaperDesk reminder: ${note.title || 'Reminder'}`;
    const opts = { body, tag: `pd-reminder-${note.id}`, renotify: true, icon: './icons/icon-192.png', data: { noteId: note.id } };
    try {
      const reg = await navigator.serviceWorker?.getRegistration?.();
      if (reg?.showNotification) { await reg.showNotification(title, opts); return; }
    } catch { /* fall back below */ }
    try { new Notification(title, opts); } catch { /* not supported here */ }
  }

  function triggerAlarmPopup(note, key) {
    note.meta = note.meta || {};
    note.meta.ringing = true;
    note.meta.lastFiredKey = key || RC.minuteKey();
    activeAlarmNoteId = note.id;
    FB.playAlarmChime();

    const modal = ensureAlarmModal();
    const tm = extractAlarmTime24(note);
    const late = key && key.slice(11) !== RC.minuteKey().slice(11) ? ' · missed, ringing late' : '';
    modal.innerHTML = `
      <div class="row" style="justify-content:space-between">
        <span class="chip t-red" style="height:24px">${icon('alarm', 's14')}Reminder due ${esc(tm)}${esc(late)}</span>
        <button class="ib sm" data-alarm-act="dismiss" aria-label="Dismiss">${icon('x', 's14')}</button>
      </div>
      <div id="pd-alarm-title" style="font-size:16px;font-weight:700;color:var(--ink)">${esc(note.title || 'Untitled reminder')}</div>
      <div id="pd-alarm-body" style="font-size:13px;color:var(--ink-2)">${esc(note.body || '')}</div>
      <div class="row" style="gap:6px;margin-top:4px;flex-wrap:wrap">
        <button class="btn primary" data-alarm-act="dismiss">Dismiss</button>
        <button class="btn" data-alarm-act="snooze5">Snooze 5 min</button>
        <button class="btn" data-alarm-act="snooze15">Snooze 15 min</button>
        <button class="btn ghost" data-alarm-act="open">Show note</button>
      </div>
    `;
    if (!alarmOpener) alarmOpener = document.activeElement;
    modal.hidden = false;
    modal.classList.add('show');
    modal.querySelector('.btn.primary')?.focus({ preventScroll: true });

    systemNotify(note, (note.body || '').slice(0, 160) || `Due ${tm}${late}`);
    save();
    renderAll();
  }

  function alarmCountdownText(n) {
    const m = n.meta || {};
    if (m.ringing) return '⏰ Ringing now';
    if (m.armed === false) return 'Muted';
    const tm = extractAlarmTime24(n);
    const [hh, mm] = tm.split(':').map(Number);
    if (isNaN(hh) || isNaN(mm)) return m.alarmTime || '';
    const now = new Date();
    const target = new Date(now);
    if (m.dateIso) {
      const [Y, M, D] = m.dateIso.split('-').map(Number);
      if (Y && M && D) target.setFullYear(Y, M - 1, D);
    }
    target.setHours(hh, mm, 0, 0);
    const diffSec = Math.floor((target - now) / 1000);
    if (diffSec < -60 && (!m.dateIso || m.repeat === 'daily')) {
      target.setDate(target.getDate() + 1);
    }
    const rem = Math.floor((target - now) / 1000);
    if (rem <= 0 && rem > -60) return 'Due now';
    if (rem < 0) return 'Past due';
    if (rem < 3600) return `In ${Math.ceil(rem / 60)} min`;
    const hrs = Math.floor(rem / 3600);
    const mins = Math.floor((rem % 3600) / 60);
    return hrs < 24 ? `In ${hrs}h ${mins}m` : `${m.dateIso || ''} ${tm}`;
  }

  // Checks every 5 s, and at once when the app comes back to the front (timers sleep in background tabs).
  // reminder-core decides: a due time rings once, and a missed one still rings up to two hours late.
  function checkReminders() {
    if (activeAlarmNoteId) return;   // one popup at a time
    const now = new Date();
    for (const b of S.boards) {
      for (const n of b.notes) {
        if (n.type !== 'alarm') continue;
        const key = RC.dueKey(n.meta || {}, n.title, now);
        if (key) { triggerAlarmPopup(n, key); return; }   // one popup at a time; the next check rings the next
      }
    }
  }
  setInterval(checkReminders, 5000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkReminders(); });
  setTimeout(checkReminders, 1500);
})();
