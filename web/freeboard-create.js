/* PaperDesk Freeboard: making notes on the canvas, the action tool dialogs, files picked or dropped.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, esc, icon, TYPES, S, save, pushUndo, undo, findNote, addNote, viewCenter, host, fileName, renderAll, toast,
    openDialog, PAL
  } = App;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    createNoteOnCanvas: { get: () => createNoteOnCanvas },
    runWebSnapshotAction: { get: () => runWebSnapshotAction },
    runBookmarkLinkAction: { get: () => runBookmarkLinkAction },
    runAppShortcutAction: { get: () => runAppShortcutAction },
    runEmailAction: { get: () => runEmailAction },
    pickEnhancedFiles: { get: () => pickEnhancedFiles },
    handleEnhancedFiles: { get: () => handleEnhancedFiles },
  });

  /* ------------------------------------------------------------------
     5. Direct On-Canvas Note Creation & Action Tools
     ------------------------------------------------------------------ */
  function createNoteOnCanvas(type, at = null) {
    const pos = at || viewCenter();
    const coords = { x: Math.round(pos.x - 120), y: Math.round(pos.y - 70) };
    const nowTime = new Date(Date.now() + 15 * 60000);
    const timeStr = `${String(nowTime.getHours()).padStart(2, '0')}:${String(nowTime.getMinutes()).padStart(2, '0')}`;
    const todayIso = FB.localIso();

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
        FB.startScreenSnipper(pos);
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
      const mailto = FB.mailtoOf(to, subject, body);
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
      const kind = FB.detectDocKind(f.name, f.type);
      const type = kind === 'pdf' ? 'pdf'
        : kind === 'video' ? 'video'
        : kind === 'audio' ? 'audio'
        : kind === 'image' ? 'screenClip'
        : 'fileAttachment';
      const sizeStr = FB.formatBytes(f.size);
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
          if (/\.(csv|tsv)$/i.test(f.name)) target.meta.sheetRows = FB.parseCsvPreview(txt, 5, 4);
          save(); renderAll();
        };
        reader.readAsText(f.slice(0, 64 * 1024));
      }
    });
    toast(files.length === 1 ? `Added "${files[0].name}"` : `${files.length} files added to desk`, true);
    return Promise.all(reads).then(() => undefined);
  }
})();
