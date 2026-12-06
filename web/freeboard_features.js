/* ====================================================================
   PaperDesk Freeboard — Complete Feature Module
   - Right-click Context Menus (Canvas, Notes, Structured Views, Tabs)
   - Direct On-Canvas Note Containers with Inline Title & Built-in Controls
   - Action Tools (Screen Clip Snipper, Web Snapshot, Link Tool, Email Action)
   - Rich Content Previews (PDF, Word/Excel/PPT/CSV, Images, Video, Audio, Web)
   - Live Voice Recording (MediaRecorder) & Embedded Mini Player + Web Audio
   - Interactive On-Canvas Drawing Pad
   - Live Reminder Scheduler with Audible & Visual Alarm Popup
   - Real File Save/Load (File System Access API) & Cloud Sync
   ==================================================================== */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, $$, esc, icon, MOD, uid, clamp, isPhone,
    TYPES, BADGES, B, INKS,
    S, PAL, vpEl,
    save, pushUndo, undo, redo,
    groupNames, gColor, groupTabs,
    activeBoard, viewOf, homeBoard, findNote, ownerBoard, linksFor, visibleNotes,
    addNote, deleteNote, toggleBadge, createLink, viewCenter,
    shortAgo, timeAgo, host, emailOf, nameFromEmail, initials, fileName, pathOf,
    renderAll, renderTopbar, renderGroupBar, renderMain, renderCanvas, renderLinks, renderInk,
    applyTransform, positionNoteBar, drawOverview, renderRail, renderViewers,
    toWorld, zoomStep, resetZoom, fitTo, reveal,
    select, startEdit, commitEdit, switchTo, setTool, setViewGroup,
    openPreview, maximize, toggleTidy,
    toast, openDialog, promptText, confirmDialog,
    linkDialog, editLinkDialog, newDesk, orig
  } = App;

  /* ------------------------------------------------------------------
     1. Stamp Catalog & Office Document Helpers
     ------------------------------------------------------------------ */
  /** Today's date on this device's calendar (toISOString would give the UTC date). */
  const localIso = (d = new Date()) => window.PDPlanCore.iso(d);
  const STAMPS = [
    { id: 'bulb', emoji: '💡', label: 'Breakthrough', color: '#C88A00' },
    { id: 'check', emoji: '✅', label: 'Approved', color: '#0B7342' },
    { id: 'fire', emoji: '🔥', label: 'Hot / Urgent', color: '#B42318' },
    { id: 'star', emoji: '⭐', label: 'Featured', color: '#D97706' },
    { id: 'rocket', emoji: '🚀', label: 'Launch Ready', color: '#2D55D9' },
    { id: 'trophy', emoji: '🏆', label: 'Milestone', color: '#7C3AED' },
    { id: 'warn', emoji: '⚠️', label: 'Attention', color: '#C2410C' },
    { id: 'heart', emoji: '❤️', label: 'Loved', color: '#E11D48' },
    { id: 'pin', emoji: '📌', label: 'Key Point', color: '#0F766E' },
    { id: 'target', emoji: '🎯', label: 'Goal', color: '#0369A1' },
  ];

  function detectDocKind(nameOrUrl = '', mime = '') {
    const ext = (nameOrUrl.split('?')[0].split('.').pop() || '').toLowerCase();
    if (ext === 'pdf' || /pdf/i.test(mime)) return 'pdf';
    if (['xlsx', 'xls', 'csv', 'tsv', 'ods'].includes(ext) || /spreadsheet|excel|csv/i.test(mime)) return 'excel';
    if (['docx', 'doc', 'rtf', 'odt'].includes(ext) || /word/i.test(mime)) return 'word';
    if (['pptx', 'ppt', 'odp', 'key'].includes(ext) || /presentation|powerpoint/i.test(mime)) return 'ppt';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp'].includes(ext) || /^image\//i.test(mime)) return 'image';
    if (['mp4', 'webm', 'mov', 'mkv', 'avi'].includes(ext) || /^video\//i.test(mime)) return 'video';
    if (['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'].includes(ext) || /^audio\//i.test(mime)) return 'audio';
    if (['txt', 'md', 'json', 'js', 'ts', 'py', 'html', 'css', 'xml', 'yaml', 'yml'].includes(ext) || /^text\//i.test(mime)) return 'text';
    return 'file';
  }

  function formatBytes(bytes) {
    if (!bytes || isNaN(bytes)) return '';
    return bytes > 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }

  function parseCsvPreview(text, maxRows = 4, maxCols = 4) {
    const lines = String(text || '').trim().split(/\r?\n/).slice(0, maxRows);
    return lines.map((l) => l.split(/[,\t;]/).slice(0, maxCols).map((c) => c.replace(/^["']|["']$/g, '').trim()));
  }

  /* ------------------------------------------------------------------
     2. Audio: playback of recorded memos and files, recording with MediaRecorder, the reminder chime
     ------------------------------------------------------------------ */
  const audioPlayers = new Map(); // noteId -> HTMLAudioElement
  const activeRecorders = new Map(); // noteId -> { recorder, stream, timer, chunks, startTime, live }
  let audioCtx = null;

  function getAudioCtx() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playSynthNote(freq = 440, dur = 0.25, type = 'sine', gainVal = 0.08) {
    const ctx = getAudioCtx();
    if (!ctx) return;
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(gainVal, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + dur);
    } catch { /* ignore audio errors */ }
  }

  function playAlarmChime() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      setTimeout(() => playSynthNote(f, 0.32, 'triangle', 0.14), idx * 140);
    });
  }

  function formatDurationSec(sec) {
    const s = Math.max(0, Math.round(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  }

  function togglePlayMedia(note, seekRatio = null) {
    if (!note) return;
    // Videos play in their own element on the card (it is kept across redraws, so playback is not interrupted).
    if (note.type === 'video') {
      const id = CSS.escape(note.id);
      const v = document.querySelector(`[data-vnote="${id}"] video`) || document.querySelector(`.note[data-id="${id}"] video`);
      if (!v) { toast('This video is not stored on this device, so it cannot be played.'); return; }
      const btn = v.parentElement?.querySelector('[data-play]');
      v.controls = true;
      v.onplay = () => { if (btn) btn.hidden = true; };
      v.onpause = v.onended = () => { if (btn) btn.hidden = false; };
      if (v.paused) v.play().catch(() => toast('The video could not be played')); else v.pause();
      return;
    }
    const src = note.meta?.dataUrl || note.meta?.audioDataUrl || (note.url && /^(blob:|data:|https?:)/i.test(note.url) ? note.url : '');
    if (src && (note.type === 'voice' || note.type === 'audio')) {
      let el = audioPlayers.get(note.id);
      if (!el || el.src !== src) {
        el?.pause();
        el = new Audio(src);
        audioPlayers.set(note.id, el);
        el.addEventListener('timeupdate', () => {
          if (el.duration && isFinite(el.duration)) {
            note.progress = el.currentTime / el.duration;
            note.meta.elapsed = formatDurationSec(el.currentTime);
            note.meta.duration = formatDurationSec(el.duration);
            updateNotePlayerDom(note);
          }
        });
        el.addEventListener('ended', () => {
          note.playing = false;
          note.progress = 0;
          note.meta.elapsed = '00:00';
          renderAll();
        });
      }
      if (seekRatio !== null) {
        if (el.duration && isFinite(el.duration)) el.currentTime = clamp(seekRatio, 0, 1) * el.duration;
        note.progress = clamp(seekRatio, 0, 1);
        if (!note.playing) { note.playing = true; el.play().catch(() => {}); }
        renderAll();
        return;
      }
      if (note.playing) {
        el.pause();
        note.playing = false;
      } else {
        note.playing = true;
        el.play().catch(() => {});
      }
      renderAll();
      return;
    }

    // No recorded audio to play (an empty voice note, or a file kept only by name): say so instead of pretending.
    note.playing = false;
    toast(note.type === 'voice' ? 'This voice memo has no recording yet. Press Rec to record.' : 'This file is not stored on this device, so it cannot be played.');
  }

  function updateNotePlayerDom(note) {
    const card = $(`.note[data-id="${note.id}"]`);
    if (card) {
      const bars = $$('.pd-wave-scrub i', card);
      const played = Math.round(bars.length * (note.progress || 0));
      bars.forEach((b, i) => b.classList.toggle('on', i < played));
      const tl = $('.pd-time-lbl', card);
      if (tl) tl.textContent = `${note.meta?.elapsed || '00:00'} / ${note.meta?.duration || '00:30'}`;
    }
  }

  async function toggleVoiceRecording(note) {
    if (!note) return;
    // Callbacks below run later: they look the note up again, because undo or a sync replaces note objects.
    const cur = () => findNote(note.id);
    if (activeRecorders.has(note.id)) {
      const rec = activeRecorders.get(note.id);
      clearInterval(rec.timer);
      try { rec.live?.stop(); } catch {}
      try { rec.recorder?.stop(); } catch {}
      try { rec.stream?.getTracks().forEach((t) => t.stop()); } catch {}
      activeRecorders.delete(note.id);
      if (cur()) cur().recording = false;
      renderAll();
      toast('Voice memo saved to note');
      return;
    }

    // Try real microphone recording via MediaRecorder
    if (navigator.mediaDevices?.getUserMedia && window.MediaRecorder) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const chunks = [];
        const recorder = new MediaRecorder(stream);
        const startTime = Date.now();
        note.recording = true;
        note.playing = false;
        note.meta = note.meta || {};
        note.meta.duration = '00:00';

        // Live transcript with Whisper on this device, when the speech model is set up.
        // (The browser's own speech recognition is not used: in Chrome it sends the audio to Google.)
        const live = window.PaperDeskAI?.startLive?.(note, stream) || null;
        recorder.ondataavailable = (ev) => { if (ev.data?.size > 0) chunks.push(ev.data); };
        recorder.onstop = () => {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const reader = new FileReader();
          reader.onload = () => {
            const target = cur();
            if (!target) { toast('The note was removed while recording, so the memo was not kept'); return; }
            target.meta = target.meta || {};
            target.meta.audioDataUrl = reader.result;
            if (!target.body || target.body === 'Recording voice memo…') {
              target.body = `Recorded voice memo (${target.meta.duration || note.meta.duration})`;
            }
            save();
            renderAll();
          };
          reader.readAsDataURL(blob);
        };

        recorder.start(200);
        const timer = setInterval(() => {
          const n = cur();
          if (!n) {   // the note was deleted: stop listening
            clearInterval(timer); activeRecorders.delete(note.id);
            try { recorder.stop(); } catch {}
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const sec = Math.floor((Date.now() - startTime) / 1000);
          n.meta.duration = formatDurationSec(sec);
          n.meta.elapsed = n.meta.duration;
          n.progress = (sec % 20) / 20;
          updateNotePlayerDom(n);
        }, 300);

        activeRecorders.set(note.id, { recorder, stream, timer, chunks, startTime, live });
        if (!note.body || note.body === 'Transcript will appear here.') note.body = 'Recording voice memo…';
        renderAll();
        toast('Recording microphone… Click Stop when finished');
        return;
      } catch {
        note.recording = false;
        toast('Could not use the microphone. Allow microphone access for this site and try again.');
        return;
      }
    }
    toast('This browser cannot record audio.');
  }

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
    playAlarmChime();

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

  /* ------------------------------------------------------------------
     4. Interactive Screen Clip Snipper Tool
     ------------------------------------------------------------------ */
  let snipperEl = null;

  /** Takes one frame of a screen, window or tab the person picks. Returns a canvas, or null when they cancel. */
  async function grabScreenFrame() {
    if (!navigator.mediaDevices?.getDisplayMedia) { toast(`This browser cannot capture the screen. Take a screenshot and paste it (${MOD}V).`); return null; }
    let stream;
    try { stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }); }
    catch { return null; }   // the picker was cancelled or capture was refused: nothing to add
    try {
      const vid = document.createElement('video');
      vid.muted = true; vid.playsInline = true; vid.srcObject = stream;
      await vid.play();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));   // let a real frame arrive
      const cv = document.createElement('canvas');
      cv.width = vid.videoWidth; cv.height = vid.videoHeight;
      if (!cv.width || !cv.height) return null;
      cv.getContext('2d').drawImage(vid, 0, 0);
      return cv;
    } catch { return null; }
    finally { stream.getTracks().forEach((t) => t.stop()); }
  }

  /** Shows the frame full screen; drag to choose the part to keep. Enter keeps the selection (or everything), Esc cancels. */
  function cropFrame(frame) {
    return new Promise((resolve) => {
      snipperEl?.remove();
      snipperEl = document.createElement('div');
      snipperEl.id = 'pd-snipper-overlay';
      snipperEl.className = 'show';
      snipperEl.setAttribute('role', 'dialog');
      snipperEl.setAttribute('aria-modal', 'true');
      snipperEl.setAttribute('aria-label', 'Choose the part of the screen to keep');
      snipperEl.innerHTML = `
        <div class="pd-snip-bar">
          ${icon('scissors', 's16')}
          <span>Drag to choose the part to keep</span>
          <button type="button" class="btn primary" data-snip="keep">Keep selection</button>
          <button type="button" class="btn" data-snip="all">Keep whole screen</button>
          <button type="button" class="btn" data-snip="cancel">Cancel (Esc)</button>
        </div>
        <div id="pd-snip-rect"></div>`;
      const img = document.createElement('canvas');
      img.width = frame.width; img.height = frame.height;
      img.getContext('2d').drawImage(frame, 0, 0);
      Object.assign(img.style, { position: 'absolute', inset: '0', margin: 'auto', maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', cursor: 'crosshair' });
      snipperEl.prepend(img);
      document.body.appendChild(snipperEl);
      const rectEl = $('#pd-snip-rect', snipperEl);
      const keepBtn = snipperEl.querySelector('[data-snip="keep"]');
      let drag = null, sel = null;
      keepBtn.disabled = true;

      const done = (rect) => {
        document.removeEventListener('keydown', onKey, true);
        snipperEl.remove(); snipperEl = null;
        resolve(rect);
      };
      // screen pixels on the shown picture -> pixels of the captured frame
      const toFrame = (x, y) => {
        const r = img.getBoundingClientRect();
        return { x: clamp((x - r.left) / r.width, 0, 1) * frame.width, y: clamp((y - r.top) / r.height, 0, 1) * frame.height };
      };
      const onKey = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); }
        else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(sel || { x: 0, y: 0, w: frame.width, h: frame.height }); }
      };
      document.addEventListener('keydown', onKey, true);

      img.addEventListener('pointerdown', (e) => {
        drag = { sx: e.clientX, sy: e.clientY };
        try { img.setPointerCapture(e.pointerId); } catch {}
        Object.assign(rectEl.style, { display: 'block', left: e.clientX + 'px', top: e.clientY + 'px', width: '0px', height: '0px' });
      });
      img.addEventListener('pointermove', (e) => {
        if (!drag) return;
        const x = Math.min(drag.sx, e.clientX), y = Math.min(drag.sy, e.clientY);
        Object.assign(rectEl.style, { left: x + 'px', top: y + 'px', width: Math.abs(e.clientX - drag.sx) + 'px', height: Math.abs(e.clientY - drag.sy) + 'px' });
        const a = toFrame(drag.sx, drag.sy), b = toFrame(e.clientX, e.clientY);
        sel = { x: Math.round(Math.min(a.x, b.x)), y: Math.round(Math.min(a.y, b.y)), w: Math.round(Math.abs(b.x - a.x)), h: Math.round(Math.abs(b.y - a.y)) };
      });
      const endDrag = () => {
        drag = null;
        if (sel && (sel.w < 8 || sel.h < 8)) { sel = null; rectEl.style.display = 'none'; }
        keepBtn.disabled = !sel;
      };
      img.addEventListener('pointerup', endDrag);
      img.addEventListener('pointercancel', () => { sel = null; rectEl.style.display = 'none'; endDrag(); });
      snipperEl.addEventListener('click', (e) => {
        const b = e.target.closest('[data-snip]'); if (!b) return;
        if (b.dataset.snip === 'cancel') done(null);
        else if (b.dataset.snip === 'all') done({ x: 0, y: 0, w: frame.width, h: frame.height });
        else if (sel) done(sel);
      });
      snipperEl.querySelector('[data-snip="all"]').focus();
    });
  }

  /** Snip: the browser asks which screen, window or tab; you then crop the picture. Cancelling at any step adds nothing. */
  async function startScreenSnipper(at = null, replaceId = null) {
    const pos = at || viewCenter();
    const frame = await grabScreenFrame();
    if (!frame) return null;
    const rect = await cropFrame(frame);
    if (!rect) return null;
    const out = document.createElement('canvas');
    // Keep pictures a sensible size: at most 2400 px on the long side.
    const scale = Math.min(1, 2400 / Math.max(rect.w, rect.h));
    out.width = Math.max(1, Math.round(rect.w * scale)); out.height = Math.max(1, Math.round(rect.h * scale));
    out.getContext('2d').drawImage(frame, rect.x, rect.y, rect.w, rect.h, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL('image/png');
    const dims = `${out.width} × ${out.height} px`;
    const existing = replaceId ? findNote(replaceId) : null;
    if (existing) {
      pushUndo();
      existing.meta = existing.meta || {};
      existing.meta.dataUrl = dataUrl; existing.meta.dimensions = dims;
      renderAll(); toast('Picture replaced', true);
      return existing;
    }
    const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const n = addNote({ type: 'screenClip', title: `Screen clip ${time}`, body: '', url: '', w: 290, h: 225, x: pos.x - 145, y: pos.y - 112, meta: { dimensions: dims, dataUrl } });
    toast('Screen clip added', true);
    return n;
  }

  /* ------------------------------------------------------------------
     5. Direct On-Canvas Note Creation & Action Tools
     ------------------------------------------------------------------ */
  function createNoteOnCanvas(type, at = null) {
    const pos = at || viewCenter();
    const coords = { x: Math.round(pos.x - 120), y: Math.round(pos.y - 70) };
    const nowTime = new Date(Date.now() + 15 * 60000);
    const timeStr = `${String(nowTime.getHours()).padStart(2, '0')}:${String(nowTime.getMinutes()).padStart(2, '0')}`;
    const todayIso = localIso();

    switch (type) {
      case 'text':
        return addNote({ type: 'text', title: '', body: '', w: 268, h: 164, ...coords }, { edit: true });

      case 'checklist':
        return addNote({
          type: 'checklist',
          title: '',
          w: 272,
          h: 210,
          tasks: [],
          ...coords
        });

      case 'voice': {
        const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const n = addNote({
          type: 'voice',
          title: `Voice memo ${t}`,
          body: 'Click Rec to record microphone or type transcript here.',
          url: `voice_${Date.now()}.webm`,
          w: 288,
          h: 188,
          meta: { duration: '00:00', elapsed: '00:00' },
          ...coords
        });
        return n;
      }

      case 'drawing':
        return addNote({
          type: 'drawing',
          title: 'Sketch pad',
          body: '',
          w: 296,
          h: 224,
          scribbles: [],
          meta: { penColor: S.ink || '#2D55D9' },
          ...coords
        });

      case 'alarm':
        if ('Notification' in window && Notification.permission === 'default') {
          Notification.requestPermission().catch(() => {});
        }
        return addNote({
          type: 'alarm',
          title: 'Reminder',
          body: 'What should you remember?',
          w: 276,
          h: 184,
          meta: {
            time24: timeStr,
            dateIso: todayIso,
            alarmTime: `Today ${timeStr}`,
            repeat: 'once',
            armed: true,
          },
          ...coords
        });

      case 'calendar':
        return addNote({
          type: 'calendar',
          title: 'New Event',
          body: 'Agenda & notes…',
          w: 280,
          h: 196,
          meta: { date: todayIso, time: '10:00', location: '' },
          ...coords
        });

      case 'invitation':
        return addNote({
          type: 'invitation',
          title: '',
          body: '',
          url: '',
          w: 284,
          h: 198,
          meta: { myRsvp: 'pending', date: todayIso },
          ...coords
        });

      case 'iconStamp':
        return addNote({
          type: 'iconStamp',
          title: 'Breakthrough',
          body: 'Tap a sticker icon above to switch stamp',
          w: 236,
          h: 176,
          meta: { stampId: 'bulb' },
          ...coords
        });

      // Action tools & external linked elements
      case 'screenClip':
        startScreenSnipper(pos);
        return null;

      case 'webPreview':
        runWebSnapshotAction(pos);
        return null;

      case 'hyperlink':
      case 'bookmark':
        runBookmarkLinkAction(type, pos);
        return null;

      case 'appShortcut':
        runAppShortcutAction(pos);
        return null;

      case 'emailLink':
        runEmailAction(pos);
        return null;

      case 'pdf':
      case 'video':
      case 'audio':
      case 'fileAttachment':
        pickEnhancedFiles(pos, type);
        return null;

      default:
        return addNote({ type, title: TYPES[type]?.label || 'Note', w: 268, h: 176, ...coords });
    }
  }

  /* ------------------------------------------------------------------
     6. Action Tool Dialogs (Web Snapshot, Bookmark/Link, App Shortcut, Email, File Picker)
     ------------------------------------------------------------------ */
  function normalizeUrl(u) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^(https?:|mailto:|vscode:|slack:|figma:|notion:|obsidian:|calc:|file:)/i.test(s)) return s;
    return 'https://' + s;
  }

  function runWebSnapshotAction(at = null) {
    const pos = at || viewCenter();
    const d = openDialog(`
      <h2>${icon('globe', 's18')} Capture Web Snapshot</h2>
      <p>Enter a webpage URL to capture a live preview snapshot card onto your desk.</p>
      <label>Website URL<input class="field mono" name="url" placeholder="https://news.ycombinator.com" value="https://" autofocus/></label>
      <label>Title (optional)<input class="field" name="title" placeholder="Automatically derived from domain"/></label>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Capture Snapshot</button>
      </div>
    `);
    d.addEventListener('close', () => {
      if (d.returnValue !== 'ok') return;
      const rawUrl = d.querySelector('[name=url]').value.trim();
      if (!rawUrl || rawUrl === 'https://') return;
      const url = normalizeUrl(rawUrl);
      const ttl = d.querySelector('[name=title]').value.trim() || host(url).split('/')[0] || 'Web snapshot';
      addNote({
        type: 'webPreview',
        title: ttl,
        url,
        body: `Live snapshot of ${host(url)}`,
        x: pos.x - 135,
        y: pos.y - 110,
        w: 284,
        h: 244,
        rev: 1,
        refreshedAt: Date.now(),
        meta: { liveIframe: false }
      });
      toast('Web snapshot placed on desk', true);
    }, { once: true });
  }

  function runBookmarkLinkAction(type = 'bookmark', at = null) {
    const pos = at || viewCenter();
    const isBm = type === 'bookmark';
    const d = openDialog(`
      <h2>${icon(isBm ? 'bookmark' : 'link', 's18')} Add ${isBm ? 'Web Bookmark' : 'Hyperlink'}</h2>
      <label>Web Address (URL)<input class="field mono" name="url" type="url" placeholder="https://…" value="https://" autofocus/></label>
      <label>Title<input class="field" name="title" placeholder="Page title"/></label>
      <label>Notes / Summary<input class="field" name="body" placeholder="Why this link matters…"/></label>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Add to Desk</button>
      </div>
    `);
    d.addEventListener('close', () => {
      if (d.returnValue !== 'ok') return;
      const rawUrl = d.querySelector('[name=url]').value.trim();
      if (!rawUrl || rawUrl === 'https://') { toast('No address given, so nothing was added'); return; }
      const url = normalizeUrl(rawUrl);
      const title = d.querySelector('[name=title]').value.trim() || host(url) || (isBm ? 'Bookmark' : 'Link');
      const body = d.querySelector('[name=body]').value.trim();
      addNote({
        type,
        title,
        url,
        body,
        x: pos.x - 130,
        y: pos.y - 80,
        w: 270,
        h: 170
      });
    }, { once: true });
  }

  function runAppShortcutAction(at = null) {
    const pos = at || viewCenter();
    const presets = [
      ['Calculator', 'ms-calculator:'],
      ['System Settings', 'ms-settings:'],
      ['Screen Snipping Tool', 'ms-screenclip:'],
      ['Figma Desktop', 'figma://'],
      ['Slack Client', 'slack://open'],
    ];
    const d = openDialog(`
      <h2>${icon('zap', 's18')} Add Application Shortcut</h2>
      <p>Pick a quick launcher preset or enter any URI protocol / application path.</p>
      <div class="chips-row">${presets.map(([l, u]) => `<button type="button" class="pick" data-preset="${esc(u)}" data-lbl="${esc(l)}">${esc(l)}</button>`).join('')}</div>
      <label>App URI / Command / Path<input class="field mono" name="url" placeholder="e.g. ms-settings: or vscode://file/C:/path/to/folder" autofocus/></label>
      <label>Shortcut Title<input class="field" name="title" placeholder="e.g. Launch VS Code"/></label>
      <div class="actions">
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Create Shortcut</button>
      </div>
    `, (dl) => {
      dl.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
        dl.querySelector('[name=url]').value = b.dataset.preset;
        dl.querySelector('[name=title]').value = b.dataset.lbl;
      }));
    });
    d.addEventListener('close', () => {
      if (d.returnValue !== 'ok') return;
      const url = d.querySelector('[name=url]').value.trim();
      if (!url) { toast('No app link given, so nothing was added'); return; }
      const title = d.querySelector('[name=title]').value.trim() || 'App Shortcut';
      addNote({
        type: 'appShortcut',
        title,
        url,
        body: 'Executable shortcut on desk',
        x: pos.x - 130,
        y: pos.y - 80,
        w: 268,
        h: 168
      });
    }, { once: true });
  }

  function runEmailAction(at = null) {
    const pos = at || viewCenter();
    const d = openDialog(`
      <h2>${icon('mail', 's18')} Email Action & Note</h2>
      <label>To (Recipient Email)<input class="field mono" name="to" placeholder="colleague@company.com" autofocus/></label>
      <label>Subject<input class="field" name="subject" placeholder="Re: Project update"/></label>
      <label>Message / Notes<textarea class="field" name="body" rows="3" placeholder="Email draft or summary…"></textarea></label>
      <div class="actions">
        <button type="button" class="btn ghost left" id="pd-email-send-now">${icon('external', 's14')}Compose in Mail App & Place</button>
        <button class="btn" value="cancel">Cancel</button>
        <button class="btn primary" value="ok">Place Email Note</button>
      </div>
    `, (dl) => {
      $('#pd-email-send-now', dl).addEventListener('click', () => {
        dl.dataset.sendNow = '1';
        dl.close('ok');
      });
    });
    d.addEventListener('close', () => {
      if (d.returnValue !== 'ok') return;
      const to = d.querySelector('[name=to]').value.trim();
      const subject = d.querySelector('[name=subject]').value.trim() || 'Note from PaperDesk';
      const body = d.querySelector('[name=body]').value.trim();
      const mailto = mailtoOf(to, subject, body);
      addNote({
        type: 'emailLink',
        title: subject,
        url: mailto,
        body,
        x: pos.x - 130,
        y: pos.y - 80,
        w: 274,
        h: 192,
        meta: { sender: to, subject }
      });
      if (d.dataset.sendNow === '1') {
        window.open(mailto, '_blank', 'noopener');
      }
    }, { once: true });
  }

  /* ------------------------------------------------------------------
     7. Enhanced File Picker & Drag-and-Drop (PDF, Office, Image, Media)
     ------------------------------------------------------------------ */
  function pickEnhancedFiles(at = null, filterType = null) {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.multiple = true;
    if (filterType === 'pdf') inp.accept = '.pdf,application/pdf';
    else if (filterType === 'video') inp.accept = 'video/*';
    else if (filterType === 'audio') inp.accept = 'audio/*';
    inp.onchange = () => {
      if (inp.files?.length) handleEnhancedFiles([...inp.files], at || PAL.at || viewCenter());
      if ($('#palette')?.open) $('#palette').close();
    };
    inp.click();
  }

  /** Files up to this size are stored with their note; larger ones keep only their name. */
  const FILE_LIMIT = 25 * 1024 * 1024;
  /** Adds a note for each file. Returns a promise that settles once every file's contents are in its note
      (callers that need them, like the share target, wait on it; others ignore it). */
  function handleEnhancedFiles(files, at) {
    if (!files || !files.length) return Promise.resolve();
    const c = at || viewCenter();
    pushUndo();   // all the files dropped at once are one undo step
    const reads = [];
    files.forEach((f, i) => {
      const kind = detectDocKind(f.name, f.type);
      const type = kind === 'pdf' ? 'pdf'
        : kind === 'video' ? 'video'
        : kind === 'audio' ? 'audio'
        : kind === 'image' ? 'screenClip'
        : 'fileAttachment';
      const sizeStr = formatBytes(f.size);
      const meta = {
        docKind: kind,
        fileName: f.name,
        mimeType: f.type || kind.toUpperCase(),
        size: sizeStr,
        fileSize: sizeStr,
      };
      const note = addNote({
        type,
        title: f.name,
        body: `${kind.toUpperCase()} document · ${sizeStr}`,
        url: f.name,
        x: c.x + i * 28,
        y: c.y + i * 28,
        w: 280,
        h: type === 'audio' ? 176 : 228,
        meta,
      }, { undo: false });

      // Every file up to FILE_LIMIT is stored with its note (in its own record, see app.js), so it still opens after a reload.
      // Pictures, PDFs, audio and video show at once from a session link while the file is read.
      if (kind === 'image' || kind === 'pdf' || kind === 'audio' || kind === 'video') note.meta.blobUrl = URL.createObjectURL(f);
      const live = () => findNote(note.id);   // undo or a sync may replace the note object while the file is read
      if (f.size <= FILE_LIMIT) {
        const reader = new FileReader();
        reads.push(new Promise((done) => { reader.addEventListener('loadend', done); }));
        reader.onerror = () => toast(`Could not read “${f.name}”`);
        reader.onload = () => {
          const target = live(); if (!target) return;
          target.meta.dataUrl = reader.result;
          if (kind === 'image') {
            const img = new Image();
            img.onload = () => { const t = live(); if (t) { t.meta.dimensions = `${img.naturalWidth} × ${img.naturalHeight} px`; save(); renderAll(); } };
            img.src = reader.result;
          }
          save(); renderAll();
        };
        reader.readAsDataURL(f);
      } else {
        toast(`“${f.name}” is over ${Math.round(FILE_LIMIT / 1048576)} MB, so only its name is kept. It opens only until the app is closed.`);
      }
      // A text preview for plain-text formats only (an .xlsx is a zip file: reading it as text gives garbage).
      if (/\.(csv|tsv|txt|md|json)$/i.test(f.name) || (kind === 'text' && f.size < 2e6)) {
        const reader = new FileReader();
        reader.onload = () => {
          const target = live(); if (!target) return;
          const txt = String(reader.result || '').slice(0, 2000);
          target.meta.textPreview = txt;
          if (/\.(csv|tsv)$/i.test(f.name)) target.meta.sheetRows = parseCsvPreview(txt, 5, 4);
          save(); renderAll();
        };
        reader.readAsText(f.slice(0, 64 * 1024));
      }
    });
    toast(files.length === 1 ? `Added "${files[0].name}"` : `${files.length} files added to desk`, true);
    return Promise.all(reads).then(() => undefined);
  }

  /* ------------------------------------------------------------------
     8. Rich Thumbnail & Control Renderer for All 18 Note Types
     ------------------------------------------------------------------ */
  function renderOfficeOrPdfThumb(n) {
    const m = n.meta || {};
    const kind = m.docKind || detectDocKind(n.url || n.title, m.mimeType);
    const fname = fileName(n.url || n.title) || n.title || 'Document';
    const size = m.fileSize || m.size || '';

    if (kind === 'pdf' || n.type === 'pdf') {
      const pdfSrc = App.safeUrl(m.dataUrl || m.blobUrl, /^application\/pdf$/);
      return `
        <div class="pd-doc-thumb">
          <span class="pd-doc-badge pdf">PDF</span>
          ${pdfSrc
            ? `<iframe src="${esc(pdfSrc)}#toolbar=0&navpanes=0&scrollbar=0" style="width:100%;height:100%;border:0;pointer-events:none" tabindex="-1" title="${esc(fname)}"></iframe>`
            : `<div class="pd-mini-page">
                <b>${esc(n.title || fname)}</b>
                <span>${esc(n.body || 'The file itself is not stored on this device.')}</span>
              </div>`
          }
        </div>
        <div class="row" style="justify-content:space-between;font-size:11px;color:var(--ink-3)">
          <span class="monoline">${esc([fname, m.pages, size].filter(Boolean).join(' · '))}</span>
          <button class="btn ghost" data-launch style="height:22px;padding:0 6px;font-size:11px">${icon('external', 's12')}Open</button>
        </div>
      `;
    }

    if (kind === 'excel') {
      const rows = Array.isArray(m.sheetRows) && m.sheetRows.length ? m.sheetRows : null;
      const ext = (fname.split('.').pop() || 'xlsx').toUpperCase().slice(0, 5);
      return `
        <div class="pd-doc-thumb">
          <span class="pd-doc-badge excel">${esc(ext)}</span>
          ${rows
            ? `<table class="pd-mini-sheet">
                <thead><tr>${rows[0].map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
                <tbody>${rows.slice(1, 4).map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
              </table>`
            : `<div class="pd-mini-page"><b>${esc(n.title || fname)}</b><span>${m.dataUrl ? 'Spreadsheet stored with the note. Open it in your spreadsheet app.' : 'Only the file name is stored.'}</span></div>`}
        </div>
        <div class="row" style="justify-content:space-between;font-size:11px;color:var(--ink-3)">
          <span class="monoline">${esc([fname, size].filter(Boolean).join(' · '))}</span>
          <button class="btn ghost" data-launch style="height:22px;padding:0 6px;font-size:11px">${icon('external', 's12')}Open</button>
        </div>
      `;
    }

    if (kind === 'ppt') {
      return `
        <div class="pd-doc-thumb" style="background:linear-gradient(135deg,#2B1610,#4A2218);color:#fff;padding:8px 10px;justify-content:center">
          <span class="pd-doc-badge ppt">PPTX</span>
          <div style="font-size:11px;font-weight:700;opacity:.95">${esc(n.title || fname)}</div>
          <div style="font-size:9.5px;opacity:.75;margin-top:3px">${esc(n.body || (m.dataUrl ? 'Presentation stored with the note' : 'Only the file name is stored'))}</div>
        </div>
        <div class="row" style="justify-content:space-between;font-size:11px;color:var(--ink-3)">
          <span class="monoline">${esc([fname, size].filter(Boolean).join(' · '))}</span>
          <button class="btn ghost" data-launch style="height:22px;padding:0 6px;font-size:11px">${icon('external', 's12')}Open</button>
        </div>
      `;
    }

    const badgeCls = kind === 'word' ? 'word' : 'file';
    const badgeTxt = kind === 'word' ? 'DOCX' : (fname.split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
    return `
      <div class="pd-doc-thumb">
        <span class="pd-doc-badge ${badgeCls}">${esc(badgeTxt)}</span>
        <div class="pd-mini-page">
          <b>${esc(n.title || fname)}</b>
          <span>${esc(m.textPreview || n.body || (m.dataUrl ? 'Stored with the note. Open it in its app.' : 'Only the file name is stored.'))}</span>
        </div>
      </div>
      <div class="row" style="justify-content:space-between;font-size:11px;color:var(--ink-3)">
        <span class="monoline">${esc([fname, size].filter(Boolean).join(' · '))}</span>
        <button class="btn ghost" data-launch style="height:22px;padding:0 6px;font-size:11px">${icon('external', 's12')}Open</button>
      </div>
    `;
  }

  let typeBodyExt = null, viewerExt = null;
  function enhancedTypeBody(n) {
    if (typeBodyExt) { const h = typeBodyExt(n); if (h != null) return h; }
    const m = n.meta || {};
    switch (n.type) {
      case 'text':
        return `<textarea class="pd-inline-body edit-body" data-note-field="body" placeholder="Write anything on the paper…">${esc(n.body)}</textarea>`;

      case 'checklist': {
        const done = n.tasks.filter((t) => t.done).length;
        const pct = n.tasks.length ? Math.round((done / n.tasks.length) * 100) : 0;
        return `
          <div class="pd-cl-bar" title="${pct}% complete"><i style="width:${pct}%"></i></div>
          <div class="pd-cl-wrap">
            ${n.tasks.map((t, i) => `
              <div class="pd-cl-row ${t.done ? 'done' : ''}">
                <input type="checkbox" data-task="${i}" ${t.done ? 'checked' : ''}/>
                <input class="pd-task-in" data-task-edit="${i}" value="${esc(t.title)}" placeholder="Task item…"/>
                <button class="pd-task-del" data-task-del="${i}" title="Remove item" aria-label="Remove item">×</button>
              </div>
            `).join('')}
          </div>
          <div class="pd-cl-add">
            ${icon('plus', 's12')}
            <input data-task-new placeholder="Add task & press Enter…" aria-label="Add task"/>
          </div>
        `;
      }

      case 'voice':
      case 'audio': {
        const count = Math.max(12, Math.floor((n.w - 130) / 5));
        const bars = Array.from({ length: count }, (_, i) => {
          const h = Math.max(4, Math.round(22 * [0.25, 0.5, 0.8, 0.45, 0.95, 0.6, 0.35, 0.75, 0.9, 0.4][i % 10]));
          const on = i < Math.round(count * (n.playing || n.recording ? Math.max(n.progress || 0.25, 0.15) : (n.progress || 0)));
          return `<i class="${on ? 'on' : ''}" data-scrub="${(i / count).toFixed(2)}" style="height:${h}px"></i>`;
        }).join('');
        return `
          <div class="pd-audio-card">
            <div class="pd-player-row">
              <button class="play" data-play style="width:26px;height:26px" title="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill s12')}</button>
              ${n.type === 'voice' ? `<button class="pd-rec-btn ${n.recording ? 'recording' : ''}" data-rec title="${n.recording ? 'Stop recording' : 'Record microphone'}"><span class="pd-rec-dot"></span>${n.recording ? 'Stop' : 'Rec'}</button>` : ''}
              <div class="pd-wave-scrub ${n.recording ? 'recording' : ''}" data-wave-scrub title="Click to seek">${bars}</div>
              <span class="pd-time-lbl">${esc(m.elapsed || '00:00')} / ${esc(m.duration || '00:30')}</span>
            </div>
            <textarea class="pd-inline-body" data-note-field="body" placeholder="${n.type === 'voice' ? 'Voice transcript or notes…' : 'Audio notes…'}">${esc(n.body)}</textarea>
          </div>
        `;
      }

      case 'drawing': {
        const activeInk = m.penColor || S.ink || '#2D55D9';
        const paths = App.inkLayer(n.scribbles || []);
        return `
          <div class="pd-draw-wrap" data-draw-pad="${n.id}">
            <svg class="pd-draw-surface" viewBox="0 0 ${Math.max(160, n.w - 26)} ${Math.max(70, n.h - 76)}" preserveAspectRatio="none">
              ${paths}
            </svg>
            <div class="pd-draw-bar">
              ${INKS.map(([c, name]) => `<button type="button" class="pd-ink-dot ${activeInk === c ? 'active' : ''}" data-pad-ink="${c}" title="${name}" style="--c:${c}"></button>`).join('')}
              <button type="button" class="pd-draw-act" data-pad-undo title="Undo stroke">Undo</button>
              <button type="button" class="pd-draw-act" data-pad-clear title="Clear pad">Clear</button>
            </div>
          </div>
        `;
      }

      case 'alarm': {
        const tm = extractAlarmTime24(n);
        const armed = m.armed !== false;
        const statusTxt = alarmCountdownText(n);
        return `
          <div class="pd-alarm-card">
            <div class="pd-alarm-top">
              <input type="time" class="pd-alarm-time-in" data-alarm-time value="${esc(tm)}" aria-label="Reminder time"/>
              <input type="date" class="pd-alarm-date-in" data-alarm-date value="${esc(m.dateIso || localIso())}" aria-label="Reminder date"/>
              <button type="button" class="pd-alarm-toggle ${m.ringing ? 'ringing' : armed ? 'armed' : ''}" data-alarm-arm title="Toggle reminder alarm">
                ${icon('alarm', 's12')}${m.ringing ? 'Ringing!' : armed ? 'Armed' : 'Muted'}
              </button>
            </div>
            <div class="pd-alarm-status">
              <span>${esc(statusTxt)}</span>
              <button type="button" class="btn ghost" data-alarm-test style="height:20px;padding:0 5px;font-size:10.5px">Test bell</button>
            </div>
            <textarea class="pd-inline-body" data-note-field="body" placeholder="Reminder details…">${esc(n.body)}</textarea>
          </div>
        `;
      }

      case 'calendar': {
        const dateVal = m.date || localIso();
        const dObj = new Date(dateVal + 'T12:00:00');
        const mon = !isNaN(dObj) ? dObj.toLocaleString(undefined, { month: 'short' }).toUpperCase() : '';
        const dayNum = !isNaN(dObj) ? dObj.getDate() : '–';
        return `
          <div class="pd-cal-row">
            <div class="datebox">
              <small>${esc(mon)}</small>
              <b>${dayNum}</b>
            </div>
            <div class="pd-cal-fields">
              <div class="row" style="gap:4px">
                <input type="date" class="pd-mini-in" data-cal-date value="${esc(dateVal)}" style="flex:1" aria-label="Event date"/>
                <input type="time" class="pd-mini-in" data-cal-time value="${esc(m.time || '10:00')}" style="width:78px" aria-label="Event time"/>
              </div>
              <input type="text" class="pd-mini-in" data-cal-loc value="${esc(m.location || '')}" placeholder="Location or meeting link…"/>
              <textarea class="pd-inline-body" data-note-field="body" placeholder="Agenda & notes…">${esc(n.body)}</textarea>
            </div>
          </div>
        `;
      }

      case 'invitation': {
        const my = m.myRsvp || 'pending';
        return `
          <div class="pd-cal-fields" style="flex:1">
            <input type="text" class="pd-mini-in" data-note-field="body" value="${esc(n.body)}" placeholder="Time & room (e.g. Thu 15:00 · Studio B)"/>
            <input type="text" class="pd-mini-in mono" data-note-field="url" value="${esc(n.url)}" placeholder="https://meet.google.com/..."/>
            <div class="pd-rsvp-row">
              <span class="mono muted" style="font-size:11px;margin-right:auto">${icon('users', 's12')} Your answer</span>
              <button type="button" class="pd-rsvp-btn ${my === 'accepted' ? 'on' : ''}" data-rsvp="accepted">✓ Going</button>
              <button type="button" class="pd-rsvp-btn ${my === 'maybe' ? 'on' : ''}" data-rsvp="maybe">? Maybe</button>
              <button type="button" class="pd-rsvp-btn ${my === 'declined' ? 'on' : ''}" data-rsvp="declined">✕ No</button>
              ${n.url ? `<button type="button" class="btn primary" data-launch style="height:23px;padding:0 7px;font-size:11px">Join</button>` : ''}
            </div>
          </div>
        `;
      }

      case 'iconStamp': {
        const st = STAMPS.find((s) => s.id === m.stampId) || STAMPS[0];
        return `
          <div class="pd-stamp-box">
            <div class="pd-stamp-glyph" data-stamp-cycle title="Click to cycle stamp">${st.emoji}</div>
            <div class="pd-stamp-picker">
              ${STAMPS.map((s) => `<button type="button" class="${s.id === st.id ? 'on' : ''}" data-stamp-pick="${s.id}" title="${esc(s.label)}">${s.emoji}</button>`).join('')}
            </div>
          </div>
          <input class="pd-mini-in" data-note-field="body" value="${esc(n.body)}" placeholder="Stamp label or caption…" style="text-align:center"/>
        `;
      }

      case 'pdf':
      case 'fileAttachment':
        return renderOfficeOrPdfThumb(n);

      case 'video': {
        const vidSrc = App.safeUrl(m.dataUrl || m.blobUrl || n.url, /^video\//);
        return `
          <div class="thumb video" style="position:relative">
            ${vidSrc
              ? `<video src="${esc(vidSrc)}" style="width:100%;height:100%;object-fit:cover" preload="metadata" playsinline></video>`
              : `<div style="position:absolute;inset:0;background:radial-gradient(circle at 30% 35%,#3B82F633,transparent 60%),linear-gradient(135deg,#0F172A,#1E293B)"></div>`
            }
            ${vidSrc ? `<button class="playbig" data-play aria-label="Play video" style="z-index:2">${icon('play', 'fill s16')}</button>` : ''}
            ${m.duration ? `<span class="duration">${esc(m.duration)}</span>` : ''}
          </div>
          <input class="pd-mini-in" data-note-field="body" value="${esc(n.body)}" placeholder="Video notes or caption…"/>
        `;
      }

      case 'screenClip': {
        const imgSrc = App.safeUrl(m.dataUrl || m.blobUrl || n.url, /^image\//);
        return `
          <div class="thumb clip" style="overflow:hidden;position:relative">
            ${imgSrc
              ? `<img class="pd-img-thumb" src="${esc(imgSrc)}" alt="${esc(n.title)}"/>`
              : `<div style="padding:8px;display:flex;flex-direction:column;align-items:center;gap:4px">
                  ${icon('image')}
                  <span class="mono" style="font-size:10.5px">${esc(m.dimensions || 'No picture yet')}</span>
                </div>`
            }
            <button type="button" class="btn" data-resnip style="position:absolute;right:6px;bottom:6px;height:22px;padding:0 7px;font-size:10.5px;opacity:.9">${icon('scissors', 's12')}Snip</button>
          </div>
          <input class="pd-mini-in" data-note-field="body" value="${esc(n.body)}" placeholder="Caption…"/>
        `;
      }

      case 'webPreview': {
        const domain = host(n.url || '');
        const fav = domain ? App.faviconOf(domain.split('/')[0]) : '';
        return `
          <div class="thumb web" style="padding:0;gap:0">
            <div style="display:flex;align-items:center;gap:6px;padding:5px 8px;background:var(--surface-2);border-bottom:1px solid var(--line)">
              ${fav ? `<img src="${fav}" width="13" height="13" alt="" style="border-radius:2px"/>` : icon('globe', 's12')}
              <span class="monoline" style="flex:1;font-size:10.5px">${esc(domain || 'No address yet')}</span>
              <button type="button" class="btn ghost" data-launch style="height:20px;padding:0 5px;font-size:10.5px">${icon('external', 's12')}Open</button>
            </div>
            ${m.liveIframe && /^https?:/i.test(n.url || '')
              ? `<iframe src="${esc(n.url)}" style="width:100%;flex:1;border:0" sandbox="allow-scripts allow-popups" referrerpolicy="no-referrer" loading="lazy" title="${esc(n.title)}"></iframe>`
              : `<div style="padding:8px 10px;display:flex;flex-direction:column;gap:5px;flex:1;cursor:pointer" data-launch title="Click to open ${esc(n.url)}">
                  <div class="bar h" style="width:68%"></div>
                  <div class="bar" style="width:92%"></div>
                  <div class="bar" style="width:80%"></div>
                  <div class="cells" style="margin-top:2px"><i></i><i></i><i></i></div>
                </div>`
            }
          </div>
          <input class="pd-mini-in mono" data-note-field="url" value="${esc(n.url)}" placeholder="https://..."/>
        `;
      }

      case 'emailLink': {
        const e = emailOf(n) || '';
        return `
          <div class="person">
            <span class="avatar">${esc(initials(e))}</span>
            <span class="who" style="flex:1">
              <input class="pd-mini-in mono" data-email-to value="${esc(e)}" placeholder="recipient@domain.com"/>
            </span>
            <button type="button" class="btn primary" data-launch style="height:26px;padding:0 8px;font-size:11.5px">${icon('mail', 's12')}Send</button>
          </div>
          <textarea class="pd-inline-body" data-note-field="body" placeholder="Email message or notes…">${esc(n.body)}</textarea>
        `;
      }

      case 'appShortcut':
        return `
          <input class="pd-mini-in mono" data-note-field="url" value="${esc(n.url || n.body)}" placeholder="vscode:// or app command"/>
          <div class="row" style="justify-content:space-between;margin-top:auto">
            <span class="sub" style="font-size:11.5px">${esc(n.body || 'Ready to launch')}</span>
            <button type="button" class="btn primary" data-launch style="height:28px;padding:0 10px;font-size:12px">${icon('zap', 's14')}Launch</button>
          </div>
        `;

      case 'hyperlink':
      case 'bookmark': {
        const domain = host(n.url).split('/')[0];
        const fav = domain ? App.faviconOf(domain) : '';
        return `
          <div class="row" style="gap:6px">
            ${fav ? `<img src="${fav}" width="15" height="15" alt="" style="border-radius:3px"/>` : icon(n.type === 'bookmark' ? 'bookmark' : 'globe', 's14')}
            <input class="pd-mini-in mono" data-note-field="url" value="${esc(n.url)}" placeholder="https://..." style="flex:1"/>
            <button type="button" class="btn" data-launch style="height:25px;padding:0 7px;font-size:11px">${icon('external', 's12')}Go</button>
          </div>
          <textarea class="pd-inline-body" data-note-field="body" placeholder="Notes about this link…">${esc(n.body === n.url ? '' : n.body)}</textarea>
        `;
      }

      default:
        return orig.typeBody(n);
    }
  }

  function enhancedNoteHtml(n) {
    const t = TYPES[n.type] || TYPES.text;
    const editing = S.editingId === n.id;
    const pinned = n.badges.includes('pin');
    const cls = ['note', (S.sel === n.id || S.multi.has(n.id)) ? 'selected' : '', editing ? 'editing' : '', S.pendingLink === n.id ? 'link-source' : ''].join(' ');
    const chips = App.chipsOf(n);

    let ctx = '';
    if (n.type === 'checklist' && n.tasks.length) ctx = `${n.tasks.filter((x) => x.done).length}/${n.tasks.length}`;
    else if (n.type === 'webPreview') ctx = n.meta?.liveIframe ? 'Live' : '';
    else if (['voice', 'audio', 'video'].includes(n.type)) ctx = n.meta?.duration || '';
    else if (n.type === 'pdf') ctx = n.meta?.pages || '';
    else if (n.type === 'fileAttachment') ctx = n.meta?.size || n.meta?.fileSize || '';
    else if (n.type === 'alarm') ctx = extractAlarmTime24(n);

    const chipHtml = (id) => {
      const b = B[id];
      return b ? `<span class="chip t-${b.tone}">${icon(b.icon, 's12')}${esc(b.label)}</span>` : '';
    };

    const meta = `<div class="meta">
      ${icon(t.icon, 's14')}
      <span class="type">${t.label}</span>
      ${ctx ? `<span class="ctx">${esc(ctx)}</span>` : ''}
      ${n.type === 'webPreview' ? `<button class="mini" data-refresh aria-label="${n.meta?.liveIframe ? 'Reload the live page' : 'Show the live page'}" title="${n.meta?.liveIframe ? 'Reload the live page' : 'Show the live page'}">${icon('refresh', 's14')}</button>` : ''}
      <button class="mini max" data-ql aria-label="Quick Look" title="Quick Look (Space)">${icon('eye', 's14')}</button>
      <button class="mini max" data-max aria-label="Expand to canvas" title="Expand to canvas (F)">${icon('expand', 's14')}</button>
      ${n.badges.includes('star') ? `<span class="star" title="Starred">${icon('star', 'fill s14')}</span>` : ''}
      ${pinned ? `<span title="Pinned — position locked">${icon('pin', 's14')}</span>` : `<span class="grip">${icon('grip', 's14')}</span>`}
    </div>`;

    // Inline editable title on ALL note containers on the canvas
    const titleInput = `<input class="pd-inline-title edit-title" data-note-field="title" value="${esc(n.title)}" placeholder="Untitled ${t.label.toLowerCase()}…" aria-label="Note title"/>`;

    const inner = `${meta}${titleInput}<div class="content">${enhancedTypeBody(n)}</div>${chips.length ? `<div class="badges">${chips.map(chipHtml).join('')}</div>` : ''}`;

    const ring = n.badges.includes('circle')
      ? `<svg class="ring" viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="none"><path d="M${n.w * .12} ${n.h * .02} C ${n.w * .45} ${-n.h * .16}, ${n.w * 1.02} ${-n.h * .08}, ${n.w * 1.04} ${n.h * .38} C ${n.w * 1.07} ${n.h * .86}, ${n.w * .74} ${n.h * 1.1}, ${n.w * .45} ${n.h * 1.07} C ${n.w * .1} ${n.h * 1.04}, ${-n.w * .06} ${n.h * .78}, ${-n.w * .04} ${n.h * .45} C ${-n.w * .02} ${n.h * .16}, ${n.w * .12} ${-n.h * .02}, ${n.w * .36} ${-n.h * .06}" fill="none" stroke="var(--danger)" stroke-opacity=".8" stroke-width="2.25" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>` : '';
    const scribbles = n.type !== 'drawing' && n.scribbles?.length
      ? `<svg class="scribbles" width="${n.w}" height="${n.h}">${App.inkLayer(n.scribbles)}</svg>` : '';

    return `<div class="${cls}" data-id="${n.id}" tabindex="0" role="group" aria-label="${esc(t.label + ': ' + (n.title || 'Untitled'))}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">
      <div class="card">${inner}</div>${ring}${scribbles}
      <span class="handle tl" data-h="tl"></span><span class="handle tr" data-h="tr"></span><span class="handle bl" data-h="bl"></span><span class="handle br" data-h="br"></span>
    </div>`;
  }

  /* ------------------------------------------------------------------
     9. Executable / Actionable Note Launcher (`openNative`)
     ------------------------------------------------------------------ */
  function enhancedOpenNative(n) {
    if (!n) return;
    const m = n.meta || {};
    const u = (n.url || '').trim();

    if (n.type === 'voice' || n.type === 'audio') {
      togglePlayMedia(n);
      return;
    }
    if (n.type === 'alarm') {
      triggerAlarmPopup(n);
      return;
    }
    if (n.type === 'calendar') {
      exportCalendarIcs(n);
      return;
    }
    if (n.type === 'emailLink') {
      const to = emailOf(n) || '';
      const href = /^mailto:/i.test(u) ? u : mailtoOf(to, n.title || '', n.body || '');
      window.open(href, '_blank', 'noopener');
      toast(to ? `Opening your email app for ${to}` : 'Opening your email app');
      return;
    }
    if (m.dataUrl || m.blobUrl) {
      const a = document.createElement('a');
      a.href = m.dataUrl || m.blobUrl;
      a.target = '_blank';
      a.rel = 'noopener';
      if (n.type === 'fileAttachment') a.download = m.fileName || n.title || 'file';
      a.click();
      return;
    }
    if (/^(https?:|mailto:|vscode:|slack:|figma:|notion:|obsidian:|ms-[a-z]+:|calc:)/i.test(u)) {
      window.open(u, '_blank', 'noopener');
      toast(`Launched ${TYPES[n.type]?.label || 'link'}`);
      return;
    }
    if (u && /^[a-z0-9\-]+\.[a-z]{2,}/i.test(u) && !/^[a-z]:\\/i.test(u)) {
      window.open('https://' + u, '_blank', 'noopener');
      return;
    }
    openPreview(n.id);
  }

  /* Calendar files, Markdown and mailto: links are made by Send's formats (send-formats.js), the one place that
     escapes them properly (long lines, emoji, commas and semicolons in ICS; long bodies in mailto:). */
  const sendCtx = () => ({ types: TYPES, badges: App.B, desk: activeBoard()?.title || '' });
  function mailtoOf(to, subject, body = '') {
    const list = String(to || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean).join(',');
    return window.PDSendFormats ? window.PDSendFormats.mailtoUrl({ to: list, subject, body }).url
      : `mailto:${encodeURIComponent(list).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;
  }
  function download(text, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportCalendarIcs(n) {
    if (!window.PDSendFormats) { toast('Calendar export is still loading. Try again in a moment.'); return; }
    download(window.PDSendFormats.noteToICS(n, sendCtx()), `${App.fileSlug(n.title, 'event')}.ics`, 'text/calendar;charset=utf-8');
    toast('Calendar file (.ics) saved');
  }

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
      n.url = mailtoOf(n.meta.sender, n.title || '');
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
      if (RC.isPast(n.meta.dateIso, n.meta.time24)) n.meta.lastFiredKey = `${n.meta.dateIso || localIso()} ${n.meta.time24}`;
      save(); renderAll();
      toast(`Reminder set for ${e.target.value}`);
    } else if (e.target.hasAttribute('data-alarm-date')) {
      pushUndo();
      n.meta.dateIso = e.target.value;
      n.meta.alarmTime = `${e.target.value} ${extractAlarmTime24(n)}`;
      n.meta.ringing = false;
      if (RC.isPast(n.meta.dateIso, extractAlarmTime24(n))) n.meta.lastFiredKey = `${n.meta.dateIso} ${extractAlarmTime24(n)}`;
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
      toggleVoiceRecording(n);
      return;
    }
    const scrubBar = e.target.closest('[data-scrub]');
    if (scrubBar) {
      e.stopPropagation();
      togglePlayMedia(n, parseFloat(scrubBar.dataset.scrub));
      return;
    }
    if (e.target.closest('[data-play]')) {
      e.stopImmediatePropagation();
      togglePlayMedia(n);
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
      triggerAlarmPopup(n);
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
      const st = STAMPS.find((s) => s.id === stampPick.dataset.stampPick);
      if (st) {
        n.meta.stampId = st.id;
        if (STAMPS.some((s) => s.label === n.title)) n.title = st.label;
      }
      renderAll();
      return;
    }
    if (e.target.closest('[data-stamp-cycle]')) {
      e.stopPropagation();
      pushUndo();
      const idx = STAMPS.findIndex((s) => s.id === n.meta.stampId);
      const st = STAMPS[(idx + 1) % STAMPS.length];
      n.meta.stampId = st.id;
      renderAll();
      return;
    }
    if (e.target.closest('[data-resnip]')) {
      e.stopPropagation();
      startScreenSnipper(null, n.id);   // replaces this note's picture
      return;
    }
  }, true);

  /* ------------------------------------------------------------------
     11. Custom Right-Click Context Menu System (with Submenus)
     ------------------------------------------------------------------ */
  // Right-click menus use the app's one menu (showMenu in app.js): keyboard use, submenus and phone sheets come with it.
  const showContextMenuAt = (x, y, items) => App.showMenu({ x, y }, items);

  /* Build Canvas Context Menu Items */
  function buildCanvasContextMenu(worldPt) {
    const board = activeBoard();
    const desks = S.boards;
    const groups = groupTabs();

    return [
      { head: `${board.title} · Desk Menu`, icon: 'desk' },
      { label: 'Desk Theme and Note Look…', icon: 'tag', action: () => window.PaperDeskLook?.open() },
      { sec: 'Create Note on Canvas' },
      { label: 'Text Note', icon: 'type', hint: 'Dbl-click', action: () => createNoteOnCanvas('text', worldPt) },
      { label: 'Checklist', icon: 'checklist', action: () => createNoteOnCanvas('checklist', worldPt) },
      { label: 'Voice Memo (Record & Play)', icon: 'mic', action: () => createNoteOnCanvas('voice', worldPt) },
      { label: 'Drawing / Sketch Pad', icon: 'pen', action: () => createNoteOnCanvas('drawing', worldPt) },
      { label: 'Reminder / Alarm', icon: 'alarm', action: () => createNoteOnCanvas('alarm', worldPt) },
      ...(window.PaperDeskAI ? [
        { label: 'Chart', icon: 'chart', action: () => window.PaperDeskAI.newChart(worldPt) },
        { label: 'Dictate a Note (Speech to Text)', icon: 'mic', hint: 'D', action: () => window.PaperDeskAI.dictate(worldPt) },
        { label: 'Create with AI…', icon: 'sparkle', hint: 'A', action: () => window.PaperDeskAI.open({ at: worldPt }) },
      ] : []),
      {
        label: 'More On-Canvas Notes', icon: 'calendar',
        sub: [
          { head: 'Events & Stickers', icon: 'calendar' },
          { label: 'Calendar Event', icon: 'calendar', action: () => createNoteOnCanvas('calendar', worldPt) },
          { label: 'Invitation (with RSVP)', icon: 'users', action: () => createNoteOnCanvas('invitation', worldPt) },
          { label: 'Stamp / Sticker', icon: 'stamp', action: () => createNoteOnCanvas('iconStamp', worldPt) },
        ]
      },
      { sep: true },
      { sec: 'External Files & Links' },
      { label: 'Add / Link File(s)…', icon: 'clip', hint: MOD + 'O', action: () => pickEnhancedFiles(worldPt) },
      {
        label: 'Link External Element', icon: 'bookmark',
        sub: [
          { head: 'External Linked Items', icon: 'link' },
          { label: 'Add PDF / Office / Media File…', icon: 'file', action: () => pickEnhancedFiles(worldPt) },
          { label: 'Web Bookmark…', icon: 'bookmark', action: () => runBookmarkLinkAction('bookmark', worldPt) },
          { label: 'Web Hyperlink…', icon: 'link', action: () => runBookmarkLinkAction('hyperlink', worldPt) },
          { label: 'Application Shortcut…', icon: 'zap', action: () => runAppShortcutAction(worldPt) },
          { label: 'Email Deep-Link…', icon: 'mail', action: () => runEmailAction(worldPt) },
        ]
      },
      { sep: true },
      { sec: 'Action Tools' },
      { label: 'Screen Clip Snipper', icon: 'scissors', action: () => startScreenSnipper(worldPt) },
      { label: 'Capture Web Snapshot…', icon: 'globe', action: () => runWebSnapshotAction(worldPt) },
      { label: 'Link Notes into Group', icon: 'link', hint: 'L', action: () => setTool('link') },
      { label: 'Compose Email Action…', icon: 'mail', action: () => runEmailAction(worldPt) },
      { label: S.tool === 'draw' ? 'Exit Draw Tool' : 'Freehand Draw on Paper', icon: 'pen', hint: 'P', action: () => setTool(S.tool === 'draw' ? 'select' : 'draw') },
      { sep: true },
      {
        label: 'View & Arrange', icon: 'grid',
        sub: [
          { head: 'Layout & Zoom', icon: 'canvas' },
          ...(!board.isGroup ? [{ label: board.tidy ? 'Undo Tidy Grid' : 'Tidy Up Notes in Grid', icon: 'tidy', action: toggleTidy }, { sep: true }] : []),
          { label: 'Freeform Desk Canvas', icon: 'canvas', checked: board.viewMode === 'freeform', action: () => setViewGroup('canvas') },
          { label: 'Symmetrical Grid', icon: 'grid', checked: board.viewMode === 'symmetricalGrid', action: () => { viewOf(board).viewMode = 'symmetricalGrid'; renderAll(); } },
          { label: 'Gallery View', icon: 'image', checked: board.viewMode === 'gallery', action: () => { viewOf(board).viewMode = 'gallery'; renderAll(); } },
          { label: 'Mosaic Grid', icon: 'grid', checked: board.viewMode === 'asymmetricalGrid', action: () => { viewOf(board).viewMode = 'asymmetricalGrid'; renderAll(); } },
          { label: 'Details Table List', icon: 'list', checked: board.viewMode === 'detailsList', action: () => { viewOf(board).viewMode = 'detailsList'; renderAll(); } },
          { sep: true },
          { label: 'Zoom to Fit All Notes', icon: 'fit', hint: 'Shift 1', action: () => fitTo(visibleNotes()) },
          { label: 'Reset Zoom (100%)', hint: MOD + '0', action: resetZoom },
          { label: 'Toggle Overview Map', icon: 'map', checked: !!S.showMap, action: () => { S.showMap = !S.showMap; renderCanvas(); save(); } },
        ]
      },
      {
        label: 'Desks & Group Canvases', icon: 'layers',
        sub: [
          { head: 'Switch Desk', icon: 'desk' },
          ...desks.map((d) => ({ label: `${d.title} (${d.notes.length})`, icon: 'desk', checked: d.id === S.activeId, action: () => switchTo(d.id) })),
          ...(groups.length ? [{ sep: true }, { sec: 'Auto-Generated Groups' }, ...groups.map((g) => ({ label: `${g.title} (${g.notes.length})`, icon: 'layers', checked: g.id === S.activeId, action: () => switchTo(g.id) }))] : []),
          { sep: true },
          { label: 'New Desk…', icon: 'plus', action: newDesk },
        ]
      },
      {
        label: 'Save & Cloud Sync', icon: 'cloud',
        sub: [
          { head: 'Workspace Persistence', icon: 'cloud' },
          { label: 'Save Desk to File…', icon: 'download', hint: MOD + 'S', action: saveWorkspaceToFile },
          { label: 'Open Desk File…', icon: 'file', action: openWorkspaceFromFile },
          { label: 'Export Desk as Markdown…', icon: 'copy', action: exportDeskMarkdown },
          { label: 'Send Desk to Another App…', icon: 'send', action: () => window.PaperDeskSend?.open('desk') },
          { sep: true },
          { label: 'Cloud Sync & Backup Settings…', icon: 'cloud', action: enhancedSyncDialog },
          { label: 'Install PaperDesk as App (PWA)…', icon: 'download', action: triggerOrShowPwaInstall },
        ]
      },
      { sep: true },
      { label: 'Undo', icon: 'undo', hint: MOD + 'Z', disabled: !S.undo.length, action: undo },
      { label: 'Redo', icon: 'redo', hint: MOD + 'Y', disabled: !S.redo.length, action: redo },
    ];
  }

  /* Build Note Context Menu Items */
  function buildNoteContextMenu(n) {
    const t = TYPES[n.type] || TYPES.text;
    const owner = ownerBoard(n.id);
    const otherDesks = S.boards.filter((d) => d !== owner);

    const execLabel = n.type === 'voice' ? (n.recording ? 'Stop Recording' : n.playing ? 'Pause Voice Memo' : 'Play Voice Memo')
      : n.type === 'audio' || n.type === 'video' ? (n.playing ? 'Pause Media' : 'Play Media')
      : n.type === 'alarm' ? 'Test / Ring Reminder Now'
      : n.type === 'calendar' ? 'Export Event (.ics)'
      : n.type === 'appShortcut' ? 'Launch Application'
      : n.type === 'emailLink' ? 'Compose / Send Email'
      : ['webPreview', 'hyperlink', 'bookmark'].includes(n.type) ? 'Open Website in New Tab'
      : 'Open / Execute Note';

    return [
      { head: `${t.label}: ${n.title || 'Untitled'}`, icon: t.icon },
      { label: 'Quick Look Preview', icon: 'eye', hint: 'Space', action: () => openPreview(n.id) },
      { label: 'Colour and Style…', icon: 'tag', action: () => { select(n.id); window.PaperDeskLook?.open('sel'); } },
      { label: 'Send to Another App…', icon: 'send', hint: 'S', action: () => window.PaperDeskSend?.open('note', n.id) },
      ...(window.PaperDeskAI ? [{ label: 'AI', icon: 'sparkle', sub: [{ head: 'AI actions', icon: 'sparkle' }, ...window.PaperDeskAI.noteItems(n)] }] : []),
      { label: 'Expand to Full Canvas', icon: 'expand', hint: 'F', action: () => maximize(n.id) },
      { label: execLabel, icon: 'external', action: () => enhancedOpenNative(n) },
      ...(n.type === 'voice' ? [{ label: n.recording ? 'Stop Microphone Recording' : 'Record Microphone Audio', icon: 'mic', action: () => toggleVoiceRecording(n) }] : []),
      ...(n.type === 'webPreview' ? [{ label: n.meta?.liveIframe ? 'Reload Live Page' : 'Show Live Page', icon: 'refresh', action: () => App.reloadPreview(n) }, ...(n.meta?.liveIframe ? [{ label: 'Show Simple Card', icon: 'globe', action: () => { pushUndo(); n.meta.liveIframe = false; renderAll(); } }] : [])] : []),
      { sep: true },
      { label: 'Edit Title Inline', icon: 'type', hint: 'Enter', action: () => { select(n.id); $(`.note[data-id="${n.id}"] .pd-inline-title`)?.focus(); } },
      { label: 'Start Interactive Link from Note', icon: 'link', action: () => { setTool('link'); S.pendingLink = n.id; renderCanvas(); } },
      { label: 'Link to Note (Dialog)…', icon: 'layers', action: () => linkDialog(n.id) },
      {
        label: 'Badges & Markers', icon: 'tag',
        sub: [
          { head: 'Toggle Badges', icon: 'tag' },
          ...BADGES.map((b) => ({
            label: b.label,
            icon: b.icon,
            checked: App.hasBadge(n, b.id),
            action: () => toggleBadge(n.id, b.id),
          })),
        ]
      },
      ...(window.PaperDeskColumns ? window.PaperDeskColumns.noteMenuItems(n) : []),
      {
        label: 'Move to Desk', icon: 'move',
        sub: otherDesks.length
          ? otherDesks.map((d) => ({
              label: `${d.title} (${d.notes.length})`,
              icon: 'desk',
              action: () => App.moveNoteToDesk(n, d),
            }))
          : [{ label: 'New Desk…', icon: 'plus', action: newDesk }]
      },
      { sep: true },
      { label: 'Duplicate Note', icon: 'copy', action: () => duplicateNote(n) },
      { label: n.badges.includes('pin') ? 'Unpin Position' : 'Pin Note in Place', icon: 'pin', checked: n.badges.includes('pin'), action: () => toggleBadge(n.id, 'pin') },
      { label: 'Bring to Front', icon: 'up', action: () => bringNoteToFront(n) },
      { label: 'Zoom to Note', icon: 'fit', action: () => fitTo([n], 1.35) },
      { sep: true },
      { label: 'Delete Note', icon: 'trash', hint: 'Del', danger: true, action: () => deleteNote(n.id) },
    ];
  }

  function duplicateNote(n) {
    const clone = JSON.parse(JSON.stringify(n));
    delete clone.id;
    clone.title = (n.title || 'Note') + ' (copy)';
    clone.x = n.x + 28;
    clone.y = n.y + 28;
    addNote(clone);
    toast('Note duplicated', true);
  }

  function bringNoteToFront(n) {
    const b = ownerBoard(n.id);
    if (!b) return;
    pushUndo();
    b.notes = b.notes.filter((x) => x.id !== n.id);
    b.notes.push(n);
    renderAll();
  }

  /* Global Right-Click Handler (Capture Phase so it overrides old behavior cleanly) */
  window.addEventListener('contextmenu', (e) => {
    // A Kanban card being dragged by touch: a long press must not open a menu under the finger.
    if (document.body.classList.contains('kb-dragging')) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    // Text fields keep the browser's own menu (copy, paste, spelling).
    if (e.target.matches('input, textarea')) return;

    // 1. Right-click on a note on the canvas or in Structured Grid/List view
    const noteEl = e.target.closest('.note');
    const structEl = e.target.closest('#structured [data-open]');
    if (noteEl || structEl) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const id = noteEl ? noteEl.dataset.id : structEl.dataset.open;
      const n = findNote(id);
      if (!n) return;
      select(id);
      showContextMenuAt(e.clientX, e.clientY, buildNoteContextMenu(n));
      return;
    }

    // 2. Right-click on a Group Tab or Desk Tab in Topbar
    const tabEl = e.target.closest('#tabs .tab');
    if (tabEl) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const tabId = tabEl.dataset.tab;
      if (String(tabId).startsWith('group:')) {
        const gName = tabId.slice(6);
        showContextMenuAt(e.clientX, e.clientY, [
          { head: `Group: ${gName}`, icon: 'layers' },
          { label: 'Open Group Canvas', icon: 'canvas', action: () => switchTo(tabId) },
          { label: 'Rename Group…', icon: 'type', action: () => { switchTo(tabId); $('#group-rename')?.click(); } },
          { sep: true },
          { label: 'Ungroup…', icon: 'x', danger: true, action: () => { switchTo(tabId); $('#group-ungroup')?.click(); } },
        ]);
      } else {
        // the same desk menu as the desk button (rename, duplicate, delete with a question)
        if (S.boards.some((x) => x.id === tabId)) App.deskMenu({ x: e.clientX, y: e.clientY }, tabId);
      }
      return;
    }

    // 3. Right-click on the Canvas or Structured View background
    if (e.target.closest('#viewport, #structured')) {
      e.preventDefault();
      e.stopImmediatePropagation();
      const worldPt = activeBoard().viewMode === 'freeform' ? toWorld(e.clientX, e.clientY) : viewCenter();
      showContextMenuAt(e.clientX, e.clientY, buildCanvasContextMenu(worldPt));
    }
  }, true);

  // Also wire the "+ Add" buttons (#add-btn, #phone-add, #fab) and openPalette so they open the Context Menu or create on-canvas notes without the old form popup
  function enhancedOpenPalette(at = null) {
    const addBtn = $('#add-btn');
    const r = addBtn && addBtn.offsetParent ? addBtn.getBoundingClientRect() : { left: window.innerWidth / 2 - 120, top: window.innerHeight - 380 };
    showContextMenuAt(r.left, r.top - 12, buildCanvasContextMenu(at || viewCenter()));
  }

  /* ------------------------------------------------------------------
     12. Real Save / Load / Export & Functional Cloud Sync
     ------------------------------------------------------------------ */
  let fileHandle = null;

  async function workspacePayload() {
    return JSON.stringify({
      app: 'PaperDesk',
      version: 2,
      exportedAt: new Date().toISOString(),
      activeId: S.activeId,
      theme: S.theme,
      boards: await App.inlineFiles(S.boards),   // files as text, so the backup stands alone
    }, null, 2);
  }

  async function saveWorkspaceToFile() {
    const json = await workspacePayload();
    if (window.showSaveFilePicker) {
      try {
        if (!fileHandle) {
          fileHandle = await window.showSaveFilePicker({
            suggestedName: 'paperdesk-workspace.json',
            types: [{ description: 'PaperDesk Workspace JSON', accept: { 'application/json': ['.json'] } }]
          });
        }
        const writable = await fileHandle.createWritable();
        await writable.write(json);
        await writable.close();
        toast(`Saved to ${fileHandle.name}`);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    a.download = 'paperdesk-workspace.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast('Workspace downloaded as paperdesk-workspace.json');
  }

  async function openWorkspaceFromFile() {
    if (window.showOpenFilePicker) {
      try {
        const [handle] = await window.showOpenFilePicker({
          types: [{ description: 'PaperDesk Workspace JSON', accept: { 'application/json': ['.json'] } }]
        });
        fileHandle = handle;
        const file = await handle.getFile();
        const text = await file.text();
        restoreWorkspaceJson(text, file.name);
        return;
      } catch (err) {
        if (err?.name === 'AbortError') return;
      }
    }
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.json,application/json';
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const text = await f.text();
      restoreWorkspaceJson(text, f.name);
    };
    inp.click();
  }

  /** Replaces the desks with a workspace file's, after asking. Returns true when they were replaced. */
  async function restoreWorkspaceJson(rawText, label = 'backup') {
    let data;
    try {
      data = JSON.parse(rawText);
      if (!Array.isArray(data.boards) || !data.boards.length || !data.boards.every((b) => b && typeof b === 'object')) throw new Error('Invalid');
    } catch { toast('Could not read that PaperDesk workspace file'); return false; }
    const notes = data.boards.reduce((n, b) => n + (Array.isArray(b.notes) ? b.notes.length : 0), 0);
    if (!(await App.confirmDialog('Replace your desks with this file?', `“${label}” has ${data.boards.length} desk${data.boards.length === 1 ? '' : 's'} and ${notes} note${notes === 1 ? '' : 's'}. Everything on this device is replaced. You can undo until the app is reloaded.`, 'Replace', true))) return false;
    pushUndo();
    S.sel = null; S.multi.clear();
    App.replaceBoards(data.boards, { activeId: data.activeId, keepViews: false });
    renderAll();
    toast(`Loaded workspace from ${label}`, true);
    return true;
  }

  function exportDeskMarkdown() {
    const b = activeBoard();
    if (!window.PDSendFormats) { toast('Markdown export is still loading. Try again in a moment.'); return; }
    download(window.PDSendFormats.notesToMarkdown(b.notes, { ...sendCtx(), heading: b.title }), `${App.fileSlug(b.title, 'desk')}.md`, 'text/markdown;charset=utf-8');
    toast('Desk saved as Markdown (.md)');
  }

  function enhancedSyncDialog() {
    const d = openDialog(`
      <h2>Files & backup</h2>
      <p>Save or open a workspace file, export Markdown, or copy a JSON backup.</p>
      <div class="chips-row">
        <button type="button" class="btn" data-bind-file>${icon('file', 's16')}${fileHandle ? `Save again to ${esc(fileHandle.name)}` : 'Save to a file…'}</button>
        <button type="button" class="btn" data-open-file>${icon('file', 's16')}Open File from Disk…</button>
        <button type="button" class="btn" data-export-md>${icon('file', 's16')}Export Markdown</button>
        ${window.PaperDeskIzzy ? `<button type="button" class="btn" data-import-izzy>${icon('kanban', 's16')}Import IzzyTasks board…</button>` : ''}
        <button type="button" class="btn" data-send-to>${icon('send', 's16')}Send to another app…</button>
        <button type="button" class="btn" data-install-pwa>${icon('download', 's16')}Install as App (Desktop / Mobile)…</button>
      </div>
      <p class="muted" id="store-use" style="font-size:12.5px;margin:0">Every change is saved on this device as you go.</p>
      <details data-json-box>
        <summary style="cursor:pointer;font-weight:600;padding:4px 0">Workspace JSON Backup & Restore</summary>
        <textarea class="field mono" name="json" rows="5" style="margin-top:6px"></textarea>
        <div class="chips-row" style="margin-top:6px">
          <button type="button" class="btn ghost" data-copy>${icon('copy', 's16')}Copy JSON</button>
          <button type="button" class="btn ghost" data-dl>${icon('download', 's16')}Download .json</button>
          <button type="button" class="btn ghost" data-restore>Restore from JSON above</button>
        </div>
      </details>
      <div class="actions">
        <button class="btn" value="cancel">Close</button>
      </div>
    `, (dl) => {
      // The JSON copy of everything (files included) is only built when this section is opened.
      dl.querySelector('[data-json-box]').addEventListener('toggle', (e) => { const ta = dl.querySelector('[name=json]'); if (e.target.open && !ta.value) workspacePayload().then((t) => { ta.value = t; }); });
      window.PDStore?.estimate?.().then((u) => { const el = dl.querySelector('#store-use'); if (u?.usage && el) el.textContent = `Every change is saved on this device as you go. This browser is using ${(u.usage / 1048576).toFixed(1)} MB${u.quota ? ' of about ' + Math.round(u.quota / 1048576) + ' MB' : ''}.`; });
      dl.querySelector('[data-bind-file]').addEventListener('click', async () => {
        fileHandle = null;
        await saveWorkspaceToFile();
        dl.close();
      });
      dl.querySelector('[data-import-izzy]')?.addEventListener('click', () => { dl.close(); window.PaperDeskIzzy.pick(); });
      dl.querySelector('[data-open-file]').addEventListener('click', async () => {
        dl.close();
        await openWorkspaceFromFile();
      });
      dl.querySelector('[data-send-to]')?.addEventListener('click', () => { dl.close(); window.PaperDeskSend?.open('desk'); });
      dl.querySelector('[data-export-md]').addEventListener('click', () => {
        exportDeskMarkdown();
      });
      dl.querySelector('[data-install-pwa]').addEventListener('click', () => {
        dl.close();
        triggerOrShowPwaInstall();
      });
      const jsonVal = () => dl.querySelector('[name=json]').value;
      dl.querySelector('[data-copy]').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(jsonVal()); toast('Workspace JSON copied'); }
        catch { dl.querySelector('[name=json]').select(); toast('Press Ctrl+C to copy selected JSON'); }
      });
      dl.querySelector('[data-dl]').addEventListener('click', () => saveWorkspaceToFile());
      dl.querySelector('[data-restore]').addEventListener('click', () => {
        restoreWorkspaceJson(jsonVal(), 'JSON editor');
      });
    });
    return d;
  }

  // Ctrl+S shortcut to save workspace file directly
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && (App.keyOf ? App.keyOf(e) : e.key.toLowerCase()) === 's') {
      e.preventDefault();
      saveWorkspaceToFile();
    }
  });

  // Intercept #sync-btn click in capture phase to open enhancedSyncDialog
  $('#sync-btn')?.addEventListener('click', (e) => {
    e.stopImmediatePropagation();
    (window.PaperDeskSync?.openDialog || enhancedSyncDialog)();
  }, true);

  /* ------------------------------------------------------------------
     13. Enhanced Quick Look & Expanded View Stage (`viewerStage`)
     ------------------------------------------------------------------ */
  function enhancedViewerStage(n, lg) {
    if (viewerExt) { const h = viewerExt(n, lg, baseViewerStage); if (h != null) return h; }
    return baseViewerStage(n, lg);
  }
  function baseViewerStage(n, lg) {
    const m = n.meta || {};
    if (n.type === 'screenClip' && (m.dataUrl || m.blobUrl)) {
      return `<div class="vs ${lg ? 'lg' : ''}">
        <div class="clipimg" style="padding:8px;background:var(--surface-2)"><img src="${esc(App.safeUrl(m.dataUrl || m.blobUrl, /^image\//))}" alt="${esc(n.title)}" style="max-width:100%;max-height:420px;border-radius:8px;object-fit:contain"/></div>
        <div class="cap">${esc(m.dimensions || '')}</div>
        <section><div class="sec-h">Notes</div><textarea class="field" data-vf="body" placeholder="Add notes…">${esc(n.body)}</textarea></section>
      </div>`;
    }
    if ((n.type === 'pdf' || n.type === 'fileAttachment') && (m.dataUrl || m.blobUrl || m.sheetRows || m.textPreview || detectDocKind(n.url || n.title, m.mimeType) !== 'file')) {
      const kind = m.docKind || detectDocKind(n.url || n.title, m.mimeType);
      if ((kind === 'pdf' || n.type === 'pdf') && (m.dataUrl || m.blobUrl)) {
        return `<div class="vs ${lg ? 'lg' : ''}">
          <iframe src="${esc(App.safeUrl(m.dataUrl || m.blobUrl, /^application\/pdf$/))}" style="width:100%;height:${lg ? '540px' : '400px'};border:1px solid var(--line);border-radius:12px;background:#fff" title="${esc(n.title)}"></iframe>
          <section><div class="sec-h">Notes</div><textarea class="field" data-vf="body" placeholder="Add notes…">${esc(n.body)}</textarea></section>
        </div>`;
      }
      if (kind === 'excel') {
        const rows = m.sheetRows || [
          ['Metric', 'Q1', 'Q2', 'Q3', 'Q4 Forecast'],
          ['ARR ($M)', '1.42', '1.95', '2.68', '3.40'],
          ['Net Retention', '94%', '96%', '97%', '98%'],
          ['Gross Margin', '71%', '74%', '78%', '80%'],
          ['Active Teams', '410', '620', '890', '1,250'],
        ];
        return `<div class="vs ${lg ? 'lg' : ''}">
          <div style="border:1px solid var(--line);border-radius:12px;overflow:hidden">
            <table class="pd-mini-sheet" style="font-size:13px">
              <thead><tr>${rows[0].map((h) => `<th style="padding:8px 12px">${esc(h)}</th>`).join('')}</tr></thead>
              <tbody>${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td style="padding:8px 12px;max-width:none">${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
            </table>
          </div>
          <div class="cap">${esc(fileName(n.url) || n.title)} ${m.size ? `· ${esc(m.size)}` : ''}</div>
          <section><div class="sec-h">Notes</div><textarea class="field" data-vf="body" placeholder="Spreadsheet notes…">${esc(n.body)}</textarea></section>
        </div>`;
      }
    }
    return orig.viewerStage(n, lg);
  }

  for (const root of [$('#ql'), $('#maxview')]) {
    root?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v="play"]');
      if (!b) return;
      e.stopImmediatePropagation();
      const n = findNote(root.id === 'ql' ? S.previewId : S.maxId);
      if (n) togglePlayMedia(n);
    }, true);
  }

  /* ------------------------------------------------------------------
     14. Desktop & Mobile PWA Installation Assistant + Topbar Button
     ------------------------------------------------------------------ */
  function isStandalonePwa() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function ensureTopbarInstallBtn() {
    const syncBtn = $('#sync-btn');
    if (!syncBtn || $('#pd-install-btn')) return;
    const btn = document.createElement('button');
    btn.id = 'pd-install-btn';
    btn.className = 'btn ghost';
    btn.style.cssText = 'height:32px;padding:0 10px;font-size:12.5px;gap:6px';
    btn.title = 'Install PaperDesk as a Desktop or Mobile App (PWA)';
    btn.innerHTML = `${icon('download', 's16')}<span class="tidy-label">Install App</span>`;
    btn.addEventListener('click', triggerOrShowPwaInstall);
    syncBtn.parentNode.insertBefore(btn, syncBtn);
    updateInstallBtnState();
  }

  function updateInstallBtnState() {
    const btn = $('#pd-install-btn');
    if (!btn) return;
    if (isStandalonePwa()) {
      btn.style.display = 'none';
      return;
    }
    btn.style.display = '';
    const hasPrompt = !!App.getInstallPrompt?.();
    if (hasPrompt) {
      btn.className = 'btn primary';
      btn.style.height = '32px';
    } else {
      btn.className = 'btn ghost';
    }
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    App.setInstallPrompt?.(e);
    updateInstallBtnState();
  });

  window.addEventListener('appinstalled', () => {
    App.setInstallPrompt?.(null);
    updateInstallBtnState();
    toast('PaperDesk installed as an app!');
  });

  async function triggerOrShowPwaInstall() {
    const promptEv = App.getInstallPrompt?.();
    if (promptEv) {
      try {
        promptEv.prompt();
        const choice = await promptEv.userChoice;
        if (choice?.outcome === 'accepted') {
          App.setInstallPrompt?.(null);
          updateInstallBtnState();
        }
        return;
      } catch {}
    }

    const isFile = location.protocol === 'file:';
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/i.test(navigator.userAgent);
    const shareUrl = !isFile ? location.href.split('?')[0] : 'http://localhost:8080';

    openDialog(`
      <h2>${icon('download', 's18')} Install PaperDesk (Desktop & Mobile PWA)</h2>
      ${isStandalonePwa()
        ? `<div style="padding:10px 12px;border-radius:10px;background:var(--green-bg);color:var(--green);font-weight:600;font-size:13px">✓ PaperDesk is currently running as an installed standalone app!</div>`
        : isFile
        ? `<div style="padding:10px 12px;border-radius:10px;background:var(--amber-bg);color:var(--amber);font-size:12.5px;line-height:1.45">
             <b>Opened via <code>file:///</code>:</b> Browsers require <code>http://localhost</code> or <code>https://</code> to enable 1-click PWA installation and offline Service Workers.<br/>
             Double-click <b><code>Start_PaperDesk_PWA.bat</code></b> in your project folder to launch PaperDesk on <code>http://localhost:8080</code> (and on your Wi-Fi LAN for mobile phones).
           </div>`
        : `<p>Install PaperDesk so it launches in its own standalone window with offline support and taskbar / home-screen shortcuts.</p>`
      }
      <div style="display:flex;flex-direction:column;gap:10px;font-size:12.5px;color:var(--ink-2)">
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--line)">
          <b style="color:var(--ink);display:block;margin-bottom:3px">💻 Desktop (Chrome / Edge on Windows, macOS, Linux)</b>
          Click the <b>Install PaperDesk</b> icon (${icon('download', 's12')}) on the right side of the browser address bar, or open the browser menu <b>⋮ → Save and share → Install PaperDesk…</b>
        </div>
        <div style="padding:10px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--line);display:flex;gap:12px;align-items:center">
          <div style="flex:1">
            <b style="color:var(--ink);display:block;margin-bottom:3px">📱 Mobile (${isIOS ? 'iPhone / iPad Safari' : isAndroid ? 'Android Chrome' : 'iOS & Android'})</b>
            <div><b>Android (Chrome / Edge):</b> Tap <b>⋮ → Add to Home screen / Install app</b>.</div>
            <div style="margin-top:3px"><b>iPhone / iPad (Safari):</b> Tap the <b>Share</b> button (⬆️) at the bottom/top of Safari, then tap <b>Add to Home Screen</b>.</div>
          </div>
          ${!isFile ? `<button type="button" class="btn" data-copy-url="${esc(shareUrl)}" style="flex:none">${icon('copy', 's14')}Copy link</button>` : ''}
        </div>
      </div>
      <div class="actions">
        <button class="btn primary" value="ok">Done</button>
      </div>
    `, (dl) => {
      dl.querySelector('[data-copy-url]')?.addEventListener('click', (e) => {
        const url = e.currentTarget.dataset.copyUrl;
        navigator.clipboard?.writeText(url).then(() => toast('Link copied: open it on your phone'), () => toast(url));
      });
    });
  }

  ensureTopbarInstallBtn();

  // Handle PWA shortcut launches (?create=text|voice|checklist|alarm)
  const urlParams = new URLSearchParams(location.search);
  const createParam = urlParams.get('create');
  if (createParam && TYPES[createParam]) {
    history.replaceState(null, '', location.pathname);
    setTimeout(() => createNoteOnCanvas(createParam), 120);
  }

  /* ------------------------------------------------------------------
     15. Register Hooks into PaperDesk Core & Re-render
     ------------------------------------------------------------------ */
  window.PaperDeskFeatures = {
    backupDialog: enhancedSyncDialog, toggleVoiceRecording, togglePlayMedia, createNoteOnCanvas,
    workspacePayload, restoreWorkspaceJson, saveWorkspaceToFile, openWorkspaceFromFile,   // the whole workspace as JSON (move.js)
    // Other modules render their own note types: fn(n) / fn(n, lg, base) returns HTML, or null to pass.
    extendTypeBody(fn) { const prev = typeBodyExt; typeBodyExt = prev ? (n) => fn(n) ?? prev(n) : fn; },
    extendViewerStage(fn) { const prev = viewerExt; viewerExt = prev ? (n, lg, base) => fn(n, lg, base) ?? prev(n, lg, base) : fn; },
  };

  App.setHooks({
    typeBody: enhancedTypeBody,
    noteHtml: enhancedNoteHtml,
    viewerStage: enhancedViewerStage,
    openNative: enhancedOpenNative,
    openPalette: enhancedOpenPalette,
    syncDialog: enhancedSyncDialog,
    addFiles: handleEnhancedFiles,
    pickFiles: pickEnhancedFiles,
  });

  renderAll();
})();
