/* PaperDesk Freeboard: how each note type is drawn (canvas, Quick Look, expanded view) and opened.
   Part of the note features (see freeboard_features.js); shares functions with the other parts through window.PaperDeskParts.fb. */
(function () {
  'use strict';

  const App = window.PaperDeskApp;
  if (!App) return;

  const {
    $, esc, icon, TYPES, B, INKS, S, undo, findNote, host, emailOf, initials, fileName, openPreview, toast, orig
  } = App;
  const { workspaceFile: WF, pwa: PWA } = window.PaperDeskParts;
  const { download, sendCtx } = WF;
  const FB = (window.PaperDeskParts = window.PaperDeskParts || {}).fb || (window.PaperDeskParts.fb = {});

  // what the other parts use from this one
  Object.defineProperties(FB, {
    typeBodyExt: { get: () => typeBodyExt, set: (v) => { typeBodyExt = v; } },
    viewerExt: { get: () => viewerExt, set: (v) => { viewerExt = v; } },
    enhancedTypeBody: { get: () => enhancedTypeBody },
    enhancedNoteHtml: { get: () => enhancedNoteHtml },
    enhancedOpenNative: { get: () => enhancedOpenNative },
    mailtoOf: { get: () => mailtoOf },
    enhancedViewerStage: { get: () => enhancedViewerStage },
  });

  /* ------------------------------------------------------------------
     8. Rich Thumbnail & Control Renderer for All 18 Note Types
     ------------------------------------------------------------------ */
  function renderOfficeOrPdfThumb(n) {
    const m = n.meta || {};
    const kind = m.docKind || FB.detectDocKind(n.url || n.title, m.mimeType);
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
        const tm = FB.extractAlarmTime24(n);
        const armed = m.armed !== false;
        const statusTxt = FB.alarmCountdownText(n);
        return `
          <div class="pd-alarm-card">
            <div class="pd-alarm-top">
              <input type="time" class="pd-alarm-time-in" data-alarm-time value="${esc(tm)}" aria-label="Reminder time"/>
              <input type="date" class="pd-alarm-date-in" data-alarm-date value="${esc(m.dateIso || FB.localIso())}" aria-label="Reminder date"/>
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
        const dateVal = m.date || FB.localIso();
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
        const st = FB.STAMPS.find((s) => s.id === m.stampId) || FB.STAMPS[0];
        return `
          <div class="pd-stamp-box">
            <div class="pd-stamp-glyph" data-stamp-cycle title="Click to cycle stamp">${st.emoji}</div>
            <div class="pd-stamp-picker">
              ${FB.STAMPS.map((s) => `<button type="button" class="${s.id === st.id ? 'on' : ''}" data-stamp-pick="${s.id}" title="${esc(s.label)}">${s.emoji}</button>`).join('')}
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
    else if (n.type === 'alarm') ctx = FB.extractAlarmTime24(n);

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
      FB.togglePlayMedia(n);
      return;
    }
    if (n.type === 'alarm') {
      FB.triggerAlarmPopup(n);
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
  function mailtoOf(to, subject, body = '') {
    const list = String(to || '').split(/[,;]/).map((x) => x.trim()).filter(Boolean).join(',');
    return window.PDSendFormats ? window.PDSendFormats.mailtoUrl({ to: list, subject, body }).url
      : `mailto:${encodeURIComponent(list).replace(/%40/g, '@').replace(/%2C/g, ',')}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;
  }
  function exportCalendarIcs(n) {
    if (!window.PDSendFormats) { toast('Calendar export is still loading. Try again in a moment.'); return; }
    download(window.PDSendFormats.noteToICS(n, sendCtx()), `${App.fileSlug(n.title, 'event')}.ics`, 'text/calendar;charset=utf-8');
    toast('Calendar file (.ics) saved');
  }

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
    if ((n.type === 'pdf' || n.type === 'fileAttachment') && (m.dataUrl || m.blobUrl || m.sheetRows || m.textPreview || FB.detectDocKind(n.url || n.title, m.mimeType) !== 'file')) {
      const kind = m.docKind || FB.detectDocKind(n.url || n.title, m.mimeType);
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
      if (n) FB.togglePlayMedia(n);
    }, true);
  }


  // Handle PWA shortcut launches (?create=text|voice|checklist|alarm)
  const urlParams = new URLSearchParams(location.search);
  const createParam = urlParams.get('create');
  if (createParam && TYPES[createParam]) {
    history.replaceState(null, '', location.pathname);
    setTimeout(() => FB.createNoteOnCanvas(createParam), 120);
  }
})();
