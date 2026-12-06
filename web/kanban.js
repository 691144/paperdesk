/* PaperDesk Kanban: a board view of a desk, plus everything that lets the
   other views work with columns.

   A column is a property of a note (note.col), not a container, so the same
   notes show on the canvas, in grid/list and on the board. Moving a card
   changes only that card (note.col and note.rank, see columns-core.js), and
   sync merges those fields like any other.

   - Kanban view (K, or the board button in the top bar): columns, an Inbox
     for notes without a column, quick add (type and press Enter), drag and
     drop for cards and columns (mouse, pen and touch: press and hold), card
     density, hide done, column width, group by column or by tag.
   - Canvas: a column chip on every note (click it to change column), and
     [ / ] to move the selected notes one column left or right.
   - Grid and list: "Group by column / tag" and a column filter.
   - Quick Look: a Task section with column, done, due date and tags.
   - Right-click menu: Column, Mark done, Due date, Tags.

   Device-only preferences (density, width, collapsed columns) live in
   localStorage "pd.kanban". */
(function () {
  'use strict';
  const A = window.PaperDeskApp, K = window.PDColumns;
  if (!A || !K) return;
  const { $, $$, esc, icon, S, save, pushUndo, findNote, ownerBoard, activeBoard, homeBoard, renderAll, toast, showMenu, promptText, confirmDialog, TYPES, B, chipHtml, uid, isPhone, viewCenter, freeSpot, ext } = A;
  const FX = window.PaperDeskFeatures || {};

  /* ------------------------------------------------------------ preferences (this device) */
  const PREF_KEY = 'pd.kanban';
  const loadPref = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || 'null') || {}; } catch { return {}; } };
  const pref = Object.assign({ density: 'normal', hideDone: false, width: 'default', groupBy: 'column', collapsed: {}, listGroup: '', colFilter: '' }, loadPref());
  const savePref = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch { /* blocked */ } };

  /* ------------------------------------------------------------ colours */
  const COLHEX = { blue: '#2D55D9', orange: '#C2410C', green: '#0B7342', purple: '#7C3AED', pink: '#C0267A', yellow: '#B7791F', gray: '#6B665C', red: '#B42318' };
  const COLNAMES = { blue: 'Blue', orange: 'Orange', green: 'Green', purple: 'Purple', pink: 'Pink', yellow: 'Yellow', gray: 'Grey', red: 'Red' };
  const colHex = (c) => COLHEX[c] || (/^#/.test(c || '') ? c : COLHEX.gray);
  const noteHex = (n) => (window.PaperDeskLook?.COLORS || []).find((c) => c[0] === n.color)?.[2] || '';

  /* ------------------------------------------------------------ helpers */
  const deskOf = (n) => ownerBoard(n.id) || homeBoard();
  const isDone = (n) => !!n.done;
  const tags = K.tagsOf;
  const typing = () => { const a = document.activeElement; return a && a.matches('input, textarea, select, [contenteditable="true"]'); };
  const pad2 = (v) => String(v).padStart(2, '0');
  const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
  function dueInfo(n) {
    if (!n.due) return null;
    const t = todayIso();
    const d = new Date(n.due + 'T12:00:00');
    const label = (n.due === t ? 'Today' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + (n.dueTime ? ' ' + n.dueTime : '');
    return { label, overdue: !n.done && n.due < t, today: n.due === t, soon: window.PDPlanCore?.urgency(n.due, n.done) === 'soon' };
  }
  const listeners = { columnChanged: [] };

  /** Sets a note's column (null = Inbox). Other modules (fences) hear about it. */
  function setColumn(n, colId, beforeId = null, { board = deskOf(n) } = {}) {
    const prev = K.colOf(board, n);
    K.placeCard(board, n, colId, beforeId);
    if (prev !== (colId || null)) for (const f of listeners.columnChanged) f(n, board, prev);
  }
  /** Creates a note in a column (used by quick add and the importer). */
  function createCard(board, colId, o = {}) {
    const c = viewCenter();
    const n = Object.assign({
      id: uid('n'), type: 'text', title: '', body: '', url: '', badges: [], tasks: [], meta: {}, scribbles: [],
      x: Math.round(c.x - 130), y: Math.round(c.y - 80), w: 260, h: 150, rev: 1, refreshedAt: Date.now(), createdAt: Date.now(), progress: 0,
    }, o);
    Object.assign(n, freeSpot(board.notes, n));
    board.notes.push(n);
    K.placeCard(board, n, colId, null);
    for (const f of ext.noteAdded) f(n, board);
    for (const f of listeners.columnChanged) f(n, board, null);
    return n;
  }
  /** Quick add text: "#tag" words become tags, a lone web address becomes a link note. */
  function parseQuick(text) {
    const t = [];
    let title = text.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, tag) => { t.push(tag); return sp; }).replace(/\s+/g, ' ').trim();
    const o = { title, tags: t.length ? t : undefined };
    if (/^https?:\/\/\S+$/.test(title)) Object.assign(o, { type: 'hyperlink', url: title, title: (() => { try { return new URL(title).hostname.replace(/^www\./, ''); } catch { return title; } })() });
    return o;
  }

  /* ------------------------------------------------------------ groups */
  function columnGroups(board, notes, { inbox = 'auto' } = {}) {
    const out = [];
    const loose = K.cardsIn(board, null, notes);
    if (inbox === 'always' || (inbox === 'auto' && loose.length)) out.push({ key: '', colId: null, title: 'Inbox', color: COLHEX.gray, notes: loose, inbox: true });
    for (const c of K.columnsOf(board)) out.push({ key: c.id, colId: c.id, title: c.title, color: colHex(c.color), notes: K.cardsIn(board, c.id, notes), col: c });
    return out;
  }
  // A note's own tags plus the tags on its checklist items (tasks.js).
  const anyTags = (n) => [...tags(n), ...(window.PaperDeskTasks ? window.PaperDeskTasks.itemTags(n) : [])];
  function tagGroups(board, notes) {
    const all = K.allTags(board.notes.map((n) => ({ tags: anyTags(n) })));
    const out = all.map((t) => ({ key: 'tag:' + t, tag: t, title: '#' + t, color: COLHEX.purple, notes: notes.filter((n) => anyTags(n).some((x) => x.toLowerCase() === t.toLowerCase())).sort(K.byRank) }));
    const none = notes.filter((n) => !anyTags(n).length).sort(K.byRank);
    out.push({ key: 'tag:', tag: '', title: 'No tag', color: COLHEX.gray, notes: none });
    return out;
  }

  /* ------------------------------------------------------------ card previews */
  const imgSrc = (n) => { const m = n.meta || {}; return m.dataUrl || m.blobUrl || (/^(data:image|blob:|https?:.*\.(png|jpe?g|gif|webp|svg)(\?|$))/i.test(n.url || '') ? n.url : ''); };
  function preview(n) {
    const m = n.meta || {};
    const textBody = (s) => (s ? `<div class="kb-text">${esc(s)}</div>` : '');
    switch (n.type) {
      case 'checklist': {
        const done = n.tasks.filter((t) => t.done).length, total = n.tasks.length;
        const max = pref.density === 'rich' ? 8 : 4;
        return `${total ? `<div class="kb-prog" title="${done} of ${total} done"><i style="width:${Math.round(done / total * 100)}%"></i></div>` : ''}
          <div class="kb-tasks">${n.tasks.slice(0, max).map((t, i) => `<label class="kb-task ${t.done ? 'done' : ''}"><input type="checkbox" data-kb-task="${i}" ${t.done ? 'checked' : ''}/><span>${esc(t.title)}</span>${t.due ? `<em class="kb-tdue">${esc(t.due.slice(5))}</em>` : ''}${t.sub?.length ? `<em class="kb-tsub">${t.sub.filter((s) => s.done).length}/${t.sub.length}</em>` : ''}</label>`).join('')}
          ${total > max ? `<div class="kb-more">+${total - max} more</div>` : ''}</div>`;
      }
      case 'image': case 'screenClip': case 'model3d': {
        const src = imgSrc(n);
        return src ? `<div class="kb-media"><img src="${esc(src)}" alt="" loading="lazy"/>${n.type === 'model3d' ? `<span class="kb-badge">${icon('cube', 's12')}3D</span>` : ''}</div>${textBody(n.body)}`
          : `<div class="kb-media empty">${icon(n.type === 'model3d' ? 'cube' : 'image')}</div>${textBody(n.body)}`;
      }
      case 'drawing': {
        if (!n.scribbles?.length) return textBody(n.body) || `<div class="kb-media empty">${icon('pen')}</div>`;
        return `<div class="kb-media ink"><svg viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="xMidYMid meet">${A.inkLayer(n.scribbles)}</svg></div>`;
      }
      case 'sketch': {
        const k = m.sketch;
        return k ? `<div class="kb-media ink"><svg viewBox="0 0 ${k.w || k.width} ${k.h || k.height}" preserveAspectRatio="xMidYMid meet">${A.inkLayer(k.strokes || [])}</svg></div>` : textBody(n.body);
      }
      case 'chart': {
        const R = window.PDAIRender;
        return R && m.chart ? `<div class="kb-media chart">${R.chartSvg(m.chart, { w: 280, h: pref.density === 'rich' ? 170 : 120 })}</div>` : textBody(n.body);
      }
      case 'voice': case 'audio': {
        const tr = m.transcript?.text || (m.transcript?.segments || []).map((s) => s.text).join(' ');
        return `<div class="kb-audio"><button type="button" class="kb-play" data-kb-play aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill s14')}</button><span class="kb-wave" aria-hidden="true">${'<i></i>'.repeat(18)}</span><span class="kb-dur">${esc(m.duration || '')}</span></div>${textBody(tr || n.body)}`;
      }
      case 'video': {
        const src = m.blobUrl || m.dataUrl || (/^(blob:|data:|https?:)/i.test(n.url || '') ? n.url : '');
        return `<div class="kb-media video">${src ? `<video src="${esc(src)}" preload="metadata" muted playsinline></video>` : ''}<span class="kb-playbig">${icon('play', 'fill s16')}</span>${m.duration ? `<span class="kb-badge">${esc(m.duration)}</span>` : ''}</div>${textBody(n.body)}`;
      }
      case 'pdf': case 'fileAttachment': {
        const name = (n.url || '').split(/[\\/]/).pop() || n.title;
        return `<div class="kb-file">${icon(n.type === 'pdf' ? 'file' : 'clip', 's18')}<div><b>${esc(name)}</b><small>${esc([m.pages, m.fileSize || m.size].filter(Boolean).join(' · '))}</small></div></div>${textBody(m.textPreview || n.body)}`;
      }
      case 'webPreview': case 'hyperlink': case 'bookmark': {
        const host = A.host(n.url || n.body);
        const shot = m.dataUrl || m.snapshot;
        return `${shot ? `<div class="kb-media"><img src="${esc(shot)}" alt="" loading="lazy"/></div>` : ''}<div class="kb-site">${host ? `<img src="https://www.google.com/s2/favicons?domain=${encodeURIComponent(host.split('/')[0])}&sz=32" width="14" height="14" alt="" onerror="this.remove()"/>` : icon('globe', 's14')}<span>${esc(host || n.url)}</span></div>${textBody(n.body === n.url ? '' : n.body)}`;
      }
      case 'alarm': {
        const t = ((m.alarmTime || n.title).match(/\d{1,2}:\d{2}/) || [])[0] || m.time24;
        return `<div class="kb-when">${icon('alarm', 's14')}<b>${esc(t || '')}</b><span>${esc(m.dateIso || '')}</span></div>${textBody(n.body)}`;
      }
      case 'calendar': {
        const d = m.date ? new Date(m.date + 'T12:00:00') : null;
        return `<div class="kb-when">${d ? `<span class="kb-datebox"><small>${d.toLocaleString(undefined, { month: 'short' }).toUpperCase()}</small><b>${d.getDate()}</b></span>` : icon('calendar', 's14')}<span>${esc([m.time, m.location].filter(Boolean).join(' · '))}</span></div>${textBody(n.body)}`;
      }
      case 'emailLink': {
        const e = A.emailOf(n);
        return `<div class="kb-site">${icon('mail', 's14')}<span>${esc(e)}</span></div>${textBody(n.body)}`;
      }
      case 'appShortcut': return `<div class="kb-site">${icon('zap', 's14')}<span>${esc(n.url || n.body)}</span></div>`;
      case 'iconStamp': return `<div class="kb-media empty">${icon('bulb')}</div>`;
      default: return textBody(n.body);
    }
  }
  function cardHtml(n, board, group) {
    const t = TYPES[n.type] || { label: n.type, icon: 'type' };
    const due = dueInfo(n);
    const chips = n.badges.filter((b) => B[b]?.kind === 'chip');
    const links = A.linksFor(n.id).length;
    const nc = noteHex(n);
    const showCol = pref.groupBy === 'tag' && K.colOf(board, n);
    const foot = [
      due ? `<span class="kb-chip due ${due.overdue ? 'late' : due.today ? 'today' : due.soon ? 'soon' : ''}">${icon('clock', 's12')}${esc(due.label)}</span>` : '', window.PaperDeskPlanning?.priorityChip(n) || '',
      showCol ? `<span class="kb-chip" style="--kc:${colHex(board.columns[n.col].color)}"><i class="kb-dot"></i>${esc(board.columns[n.col].title)}</span>` : '',
      ...chips.map((c) => chipHtml(c)),
      ...tags(n).filter((x) => !group?.tag || x.toLowerCase() !== group.tag.toLowerCase()).map((x) => `<span class="kb-chip tag">#${esc(x)}</span>`),
      n.type !== 'checklist' && n.tasks?.length ? `<span class="kb-chip">${icon('checklist', 's12')}${n.tasks.filter((x) => x.done).length}/${n.tasks.length}</span>` : '',
      links ? `<span class="kb-chip">${icon('link', 's12')}${links}</span>` : '',
      n.scribbles?.length && n.type !== 'drawing' ? `<span class="kb-chip" title="Has ink">${icon('pen', 's12')}</span>` : '',
    ].filter(Boolean).join('');
    const body = pref.density === 'compact' ? '' : preview(n);
    return `<article class="kb-card ${isDone(n) ? 'is-done' : ''} ${S.sel === n.id ? 'sel' : ''}" data-open="${n.id}" data-card="${n.id}" tabindex="0" role="button" aria-label="${esc(t.label + ': ' + (n.title || 'Untitled'))}"${nc ? ` style="--card:${nc}"` : ''}>
      <div class="kb-card-top"><input type="checkbox" class="kb-done" data-kb-done ${isDone(n) ? 'checked' : ''} aria-label="Done" title="Done"/>
        <span class="kb-title ${n.title ? '' : 'empty'}">${esc(n.title || (n.type === 'text' ? (n.body || '').split('\n')[0] : '') || 'Untitled')}</span>
        <span class="kb-type" title="${esc(t.label)}">${icon(t.icon, 's14')}</span></div>
      ${body ? `<div class="kb-body">${body}</div>` : ''}
      ${foot ? `<div class="kb-foot">${foot}</div>` : ''}
    </article>`;
  }

  /* ------------------------------------------------------------ the board */
  function headHtml(board, count) {
    const seg = (name, cur, opts) => `<div class="seg text" role="group" aria-label="${name}">${opts.map(([v, l, tip]) => `<button type="button" data-kb-${name.toLowerCase()}="${v}" aria-pressed="${cur === v}" ${tip ? `title="${tip}"` : ''}>${l}</button>`).join('')}</div>`;
    return `<div class="sv-head kb-head"><h1>${esc(board.title)}</h1>
      ${seg('Group', pref.groupBy, [['column', 'Columns'], ['tag', 'Tags', 'A column per tag']])}
      ${seg('Density', pref.density, [['compact', 'Compact'], ['normal', 'Normal'], ['rich', 'Rich', 'Large previews']])}
      <select data-kb-width aria-label="Column width"><option value="narrow" ${pref.width === 'narrow' ? 'selected' : ''}>Width: Narrow</option><option value="default" ${pref.width === 'default' ? 'selected' : ''}>Width: Normal</option><option value="wide" ${pref.width === 'wide' ? 'selected' : ''}>Width: Wide</option></select>
      <label class="kb-toggle"><input type="checkbox" data-kb-hide ${pref.hideDone ? 'checked' : ''}/> Hide done</label>
      <span class="count">${count} ${count === 1 ? 'note' : 'notes'}</span>
      ${window.PaperDeskAITasks ? `<button type="button" class="btn" data-kb-ai title="Make a new column of tasks from a goal">${icon('sparkle', 's16')}<span>From a goal</span></button>` : ''}
    </div>`;
  }
  function columnHtml(g, board) {
    const collapsed = !!pref.collapsed[g.key];
    const tagMode = pref.groupBy === 'tag';
    return `<section class="kb-col ${collapsed ? 'collapsed' : ''} ${g.inbox ? 'inbox' : ''}" data-col="${esc(g.key)}" style="--kc:${g.color}">
      <header class="kb-col-head" ${!g.inbox && !tagMode ? 'data-kb-colgrip' : ''}>
        <i class="kb-dot"></i><span class="kb-col-title" ${!g.inbox ? 'data-kb-rename' : ''} title="${g.inbox ? 'Notes that are not in a column yet' : 'Double-click to rename'}">${esc(g.title)}</span><span class="kb-count">${g.notes.length}</span>
        <button type="button" class="ib sm" data-kb-collapse aria-label="${collapsed ? 'Expand' : 'Collapse'} column" title="${collapsed ? 'Expand' : 'Collapse'}">${icon(collapsed ? 'chev-r' : 'chev-l', 's14')}</button>
        ${!g.inbox && !(tagMode && !g.tag) ? `<button type="button" class="ib sm" data-kb-colmenu aria-label="Column options" title="Column options">${icon('more', 's14')}</button>` : ''}
      </header>
      <div class="kb-list" data-list="${esc(g.key)}">${g.notes.map((n) => cardHtml(n, board, g)).join('')}${!g.notes.length ? `<div class="kb-empty">${g.inbox ? 'All sorted' : 'Drop cards here'}</div>` : ''}</div>
      ${g.inbox ? '' : `<div class="kb-add">${icon('plus', 's14')}<input data-kb-add="${esc(g.key)}" placeholder="Add a card & press Enter" aria-label="Add a card to ${esc(g.title)}" enterkeyhint="done"/><button type="button" class="ib sm" data-kb-addtype aria-label="Add another kind of note" title="Add a checklist, voice memo, picture…">${icon('more', 's14')}</button></div>`}
    </section>`;
  }
  function renderKanban() {
    const board = activeBoard();
    if (board.isGroup) {
      $('#structured').innerHTML = `<div class="sv"><div class="sv-head"><h1>${esc(board.title)}</h1></div><p class="muted kb-note">A Kanban board belongs to a desk. This group links notes from ${esc(board.desks.join(', '))}; open one of those desks to see its board, or use grid or list here.</p></div>`;
      return;
    }
    if (K.ensureColumns(board)) save();
    let notes = A.visibleNotes(board);
    if (pref.hideDone) notes = notes.filter((n) => !isDone(n));
    const groups = pref.groupBy === 'tag' ? tagGroups(board, notes) : columnGroups(board, notes);
    const scroller = $('#structured .kb-cols');
    const keep = scroller ? { left: scroller.scrollLeft, lists: Object.fromEntries($$('.kb-list', scroller).map((l) => [l.dataset.list, l.scrollTop])) } : null;
    const focus = document.activeElement?.dataset?.kbAdd;
    $('#structured').innerHTML = `<div class="sv kb" data-density="${pref.density}" data-width="${pref.width}">${headHtml(board, notes.length)}
      <div class="kb-cols">${groups.map((g) => columnHtml(g, board)).join('')}
        ${pref.groupBy === 'column' ? `<button type="button" class="kb-newcol" data-kb-newcol>${icon('plus', 's16')}Add column</button>` : ''}</div></div>`;
    if (keep) { const s = $('#structured .kb-cols'); s.scrollLeft = keep.left; for (const l of $$('.kb-list', s)) if (keep.lists[l.dataset.list] != null) l.scrollTop = keep.lists[l.dataset.list]; }
    if (focus != null) $(`#structured [data-kb-add="${CSS.escape(focus)}"]`)?.focus();
  }
  A.setHooks({ renderStructured: () => (activeBoard().viewMode === 'kanban' ? renderKanban() : A.orig.renderStructured()) });

  /* ------------------------------------------------------------ board actions */
  const groupOf = (key) => (key.startsWith('tag:') ? { tag: key.slice(4) } : { colId: key || null });
  function noteFromEl(el) { const c = el.closest('[data-card]'); return c ? findNote(c.dataset.card) : null; }

  function addFromInput(input) {
    const raw = input.value.trim(); if (!raw) return;
    const board = activeBoard(); const g = groupOf(input.dataset.kbAdd);
    pushUndo();
    const o = parseQuick(raw);
    if (g.tag) o.tags = [...new Set([...(o.tags || []), g.tag])];
    if (!o.tags) delete o.tags;
    createCard(board, g.colId || null, o);
    input.value = '';
    renderAll({ preview: false });
  }
  function addTypeMenu(btn, key) {
    const board = activeBoard(); const g = groupOf(key);
    const kinds = [['checklist', 'Checklist'], ['text', 'Text note'], ['alarm', 'Reminder'], ['calendar', 'Event'], ['hyperlink', 'Link'], ['voice', 'Voice memo'], ['drawing', 'Drawing'], ['file', 'Picture or file…']];
    showMenu(btn, [{ lbl: 'Add to this column' }, ...kinds.map(([k, l]) => ({ label: l, icon: k === 'file' ? 'clip' : TYPES[k]?.icon || 'plus', action: () => {
      if (k === 'file') { pickInto(board, g); return; }
      pushUndo();
      const base = { type: k, tags: g.tag ? [g.tag] : undefined };
      if (k === 'checklist') Object.assign(base, { title: 'Checklist', h: 200 });
      if (k === 'alarm') Object.assign(base, { title: 'Reminder', meta: { time24: '09:00', dateIso: todayIso(), alarmTime: `${todayIso()} 09:00` } });
      if (k === 'calendar') Object.assign(base, { title: 'Event', meta: { date: todayIso() } });
      if (k === 'drawing') Object.assign(base, { title: 'Drawing', w: 280, h: 200 });
      if (!base.tags) delete base.tags;
      const n = createCard(board, g.colId, base);
      renderAll({ preview: false });
      if (k === 'voice' && FX.toggleVoiceRecording) FX.toggleVoiceRecording(n);
      else A.openPreview(n.id);
    } }))]);
  }
  /** Picks files and adds them as notes in the column (uses the app's own file handling). */
  function pickInto(board, g) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
    inp.addEventListener('change', () => {
      const before = new Set(board.notes.map((n) => n.id));
      A.addFilesNow([...inp.files]);
      // The file notes arrive asynchronously (reading files): put the new ones in the column when they show up.
      let tries = 0;
      const t = setInterval(() => {
        const fresh = board.notes.filter((n) => !before.has(n.id));
        if (fresh.length || ++tries > 40) {
          clearInterval(t);
          for (const n of fresh) { setColumn(n, g.colId, null, { board }); if (g.tag) n.tags = [...new Set([...tags(n), g.tag])]; }
          if (fresh.length) renderAll({ preview: false });
        }
      }, 150);
    });
    inp.click();
  }
  async function renameColumn(key) {
    const board = activeBoard();
    if (key.startsWith('tag:')) {
      const old = key.slice(4); if (!old) return;
      const v = await promptText('Rename tag', 'Tag', old, 'Rename'); if (!v || v === old) return;
      pushUndo();
      for (const n of board.notes) if (tags(n).some((t) => t.toLowerCase() === old.toLowerCase())) n.tags = [...new Set(tags(n).map((t) => (t.toLowerCase() === old.toLowerCase() ? v.replace(/^#/, '') : t)))];
      renderAll({ preview: false }); return;
    }
    const c = board.columns?.[key]; if (!c) return;
    const v = await promptText('Rename column', 'Name', c.title, 'Rename'); if (!v || v === c.title) return;
    pushUndo(); c.title = v; renderAll({ preview: false });
  }
  function columnMenu(btn, key) {
    const board = activeBoard();
    if (key.startsWith('tag:')) {
      const tag = key.slice(4);
      showMenu(btn, [{ lbl: '#' + tag },
        { label: 'Rename tag…', icon: 'type', action: () => renameColumn(key) },
        { label: 'Remove this tag from every note', icon: 'trash', action: () => { pushUndo(); for (const n of board.notes) if (n.tags) n.tags = n.tags.filter((t) => t.toLowerCase() !== tag.toLowerCase()); renderAll({ preview: false }); } }]);
      return;
    }
    const c = board.columns[key]; if (!c) return;
    const cols = K.columnsOf(board); const i = cols.findIndex((x) => x.id === key);
    const cards = K.cardsIn(board, key);
    showMenu(btn, [
      { lbl: c.title },
      { label: 'Rename…', icon: 'type', action: () => renameColumn(key) },
      ...Object.keys(COLHEX).map((name) => ({ label: COLNAMES[name], icon: 'ring', checked: c.color === name, action: () => { pushUndo(); c.color = name; renderAll({ preview: false }); } })),
      { sep: true },
      { label: 'Move left', icon: 'chev-l', disabled: i <= 0, action: () => { pushUndo(); K.moveColumn(board, key, cols[i - 1].id); renderAll({ preview: false }); } },
      { label: 'Move right', icon: 'chev-r', disabled: i >= cols.length - 1, action: () => { pushUndo(); K.moveColumn(board, key, cols[i + 2]?.id || null); renderAll({ preview: false }); } },
      { label: 'Add column after', icon: 'plus', action: () => newColumn(key) },
      { sep: true },
      { label: 'Sort by due date', icon: 'clock', disabled: cards.length < 2, action: () => { pushUndo(); const s = [...cards].sort((a, b) => (a.due || '9999') .localeCompare(b.due || '9999') || (a.dueTime || '').localeCompare(b.dueTime || '')); const r = K.spreadRanks(s.length); s.forEach((n, j) => { n.rank = r[j]; }); renderAll({ preview: false }); } },
      { label: 'Mark all done', icon: 'check', disabled: !cards.length, action: () => { pushUndo(); for (const n of cards) n.done = true; renderAll({ preview: false }); } },
      ...(window.PaperDeskAITasks ? [{ label: 'Suggest more cards (AI)…', icon: 'sparkle', action: () => window.PaperDeskAITasks.moreCards(board, key) }] : []),
      { sep: true },
      { label: 'Delete column…', icon: 'trash', action: async () => {
        if (cards.length && !(await confirmDialog('Delete column?', `“${c.title}” has ${cards.length} ${cards.length === 1 ? 'card' : 'cards'}. They move to the Inbox; nothing is deleted.`, 'Delete column', true))) return;
        pushUndo(); const moved = K.deleteColumn(board, key); for (const n of moved) for (const f of listeners.columnChanged) f(n, board, key); renderAll({ preview: false });
      } },
    ]);
  }
  async function newColumn(afterId) {
    const board = activeBoard();
    const v = await promptText('New column', 'Name', '', 'Add column', 'e.g. Waiting'); if (!v) return;
    pushUndo(); K.addColumn(board, v, null, afterId || null); renderAll({ preview: false });
    requestAnimationFrame(() => { const s = $('#structured .kb-cols'); if (s && !afterId) s.scrollLeft = s.scrollWidth; });
  }

  const st = $('#structured');
  // Capture phase: these controls sit inside cards that open Quick Look, so they stop the click first.
  let swallowClick = false;
  st.addEventListener('click', (e) => {
    if (!e.target.closest('.kb')) return;
    if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); return; }
    const t = e.target;
    const stop = () => { e.stopPropagation(); };
    const n = noteFromEl(t);
    if (t.matches('[data-kb-done]')) { stop(); pushUndo(); n.done = t.checked; renderAll({ preview: false }); return; }
    if (t.matches('[data-kb-task]')) { stop(); pushUndo(); n.tasks[+t.dataset.kbTask].done = t.checked; renderAll({ preview: false }); return; }
    if (t.closest('label.kb-task')) { stop(); return; }
    if (t.closest('[data-kb-play]')) { stop(); if (FX.togglePlayMedia) FX.togglePlayMedia(n); else { n.playing = !n.playing; } renderAll({ preview: false }); return; }
    const col = t.closest('.kb-col'); const key = col?.dataset.col ?? '';
    if (t.closest('[data-kb-collapse]')) { stop(); pref.collapsed[key] = !pref.collapsed[key]; if (!pref.collapsed[key]) delete pref.collapsed[key]; savePref(); renderKanban(); return; }
    if (t.closest('[data-kb-colmenu]')) { stop(); columnMenu(t.closest('[data-kb-colmenu]'), key); return; }
    if (t.closest('[data-kb-addtype]')) { stop(); addTypeMenu(t.closest('[data-kb-addtype]'), key); return; }
    if (t.closest('[data-kb-newcol]')) { stop(); newColumn(null); return; }
    if (t.closest('[data-kb-ai]')) { stop(); window.PaperDeskAITasks?.fromGoal(activeBoard()); return; }
    const opt = t.closest('[data-kb-group],[data-kb-density]');
    if (opt) { stop(); if (opt.dataset.kbGroup) pref.groupBy = opt.dataset.kbGroup; if (opt.dataset.kbDensity) pref.density = opt.dataset.kbDensity; savePref(); renderKanban(); return; }
    if (t.closest('.kb-add, .kb-head, .kb-col-head')) { stop(); return; }
    if (n) S.sel = n.id;
  }, true);
  st.addEventListener('dblclick', (e) => { const r = e.target.closest('.kb [data-kb-rename]'); if (r) renameColumn(r.closest('.kb-col').dataset.col); }, true);
  st.addEventListener('change', (e) => {
    if (e.target.matches('[data-kb-width]')) { pref.width = e.target.value; savePref(); renderKanban(); }
    else if (e.target.matches('[data-kb-hide]')) { pref.hideDone = e.target.checked; savePref(); renderKanban(); }
  });
  st.addEventListener('keydown', (e) => {
    if (e.target.matches?.('[data-kb-add]')) {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addFromInput(e.target); }
      else if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); e.stopPropagation(); }
      return;
    }
    const card = e.target.closest?.('.kb-card');
    if (card && (e.key === '[' || e.key === ']')) { e.preventDefault(); e.stopPropagation(); nudge([card.dataset.card], e.key === ']' ? 1 : -1); }
  }, true);
  st.addEventListener('focusin', (e) => { const c = e.target.closest?.('.kb-card'); if (c) S.sel = c.dataset.card; });

  /* ------------------------------------------------------------ drag and drop (pointer events: mouse, pen, touch) */
  let drag = null;
  st.addEventListener('dragstart', (e) => { if (e.target.closest?.('.kb')) e.preventDefault(); });   // no native image/text dragging
  document.addEventListener('touchmove', (e) => { if (drag?.started) e.preventDefault(); }, { passive: false });
  st.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.kb') || e.button !== 0) return;
    if (e.target.closest('input, button, select, textarea, label, a, video, audio, [data-kb-rename]:focus')) return;
    const card = e.target.closest('.kb-card');
    const grip = !card && e.target.closest('[data-kb-colgrip]');
    if (!card && !grip) return;
    const el = card || grip.closest('.kb-col');
    drag = { kind: card ? 'card' : 'col', el, id: card ? card.dataset.card : el.dataset.col, from: el.closest('.kb-col')?.dataset.col ?? '', sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, touch: e.pointerType === 'touch', started: false, timer: 0 };
    if (drag.touch) drag.timer = setTimeout(() => { if (drag && !drag.started) start(); }, 300);
    addEventListener('pointermove', onMove, true); addEventListener('pointerup', onUp, true); addEventListener('pointercancel', onCancel, true);
  });
  function start() {
    const d = drag; d.started = true;
    const r = d.el.getBoundingClientRect();
    d.dx = d.x - r.left; d.dy = d.y - r.top;
    d.ghost = d.el.cloneNode(true);
    d.ghost.classList.add('kb-ghost'); d.ghost.removeAttribute('data-open');
    Object.assign(d.ghost.style, { width: r.width + 'px', height: d.kind === 'col' ? Math.min(r.height, 420) + 'px' : r.height + 'px' });
    document.body.appendChild(d.ghost);
    d.el.classList.add('kb-placeholder');
    document.body.classList.add('kb-dragging');
    if (navigator.vibrate && d.touch) navigator.vibrate(12);
    place();
    d.raf = requestAnimationFrame(autoScroll);
  }
  function onMove(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    drag.x = e.clientX; drag.y = e.clientY;
    const dist = Math.hypot(drag.x - drag.sx, drag.y - drag.sy);
    if (!drag.started) {
      if (drag.touch) { if (dist > 8) cancel(); return; }   // a swipe scrolls instead
      if (dist > 5) start(); else return;
    }
    e.preventDefault();
    place();
  }
  function place() {
    const d = drag;
    d.ghost.style.transform = `translate(${d.x - d.dx}px, ${d.y - d.dy}px) rotate(${d.kind === 'card' ? 2 : 1}deg)`;
    const under = document.elementFromPoint(d.x, d.y);
    const col = under?.closest?.('.kb-col');
    if (!col) return;
    if (d.kind === 'card') {
      const list = $('.kb-list', col); if (!list) return;
      const cards = $$('.kb-card', list).filter((c) => c !== d.el);
      const before = cards.find((c) => { const r = c.getBoundingClientRect(); return d.y < r.top + r.height / 2; });
      $('.kb-empty', list)?.remove();
      if (before) { if (d.el.nextElementSibling !== before) list.insertBefore(d.el, before); }
      else if (list.lastElementChild !== d.el) list.appendChild(d.el);
    } else {
      if (col === d.el || col.classList.contains('inbox')) return;
      const r = col.getBoundingClientRect();
      const parent = col.parentElement;
      if (d.x < r.left + r.width / 2) { if (col.previousElementSibling !== d.el) parent.insertBefore(d.el, col); }
      else if (col.nextElementSibling !== d.el) parent.insertBefore(d.el, col.nextElementSibling);
    }
  }
  function autoScroll() {
    const d = drag; if (!d?.started) return;
    const s = $('#structured .kb-cols');
    if (s) {
      const r = s.getBoundingClientRect(), edge = 56;
      if (d.x < r.left + edge) s.scrollLeft -= Math.ceil((r.left + edge - d.x) / 4);
      else if (d.x > r.right - edge) s.scrollLeft += Math.ceil((d.x - r.right + edge) / 4);
      const list = document.elementFromPoint(d.x, d.y)?.closest?.('.kb-list');
      if (list) { const lr = list.getBoundingClientRect(); if (d.y < lr.top + 40) list.scrollTop -= 8; else if (d.y > lr.bottom - 40) list.scrollTop += 8; }
    }
    d.raf = requestAnimationFrame(autoScroll);
    place();
  }
  function cleanup() {
    removeEventListener('pointermove', onMove, true); removeEventListener('pointerup', onUp, true); removeEventListener('pointercancel', onCancel, true);
    if (!drag) return;
    clearTimeout(drag.timer); cancelAnimationFrame(drag.raf);
    drag.ghost?.remove(); drag.el.classList.remove('kb-placeholder'); document.body.classList.remove('kb-dragging');
  }
  function cancel() { cleanup(); drag = null; }
  function onCancel() { const was = drag?.started; cancel(); if (was) renderKanban(); }
  function onUp(e) {
    if (!drag || e.pointerId !== drag.pid) return;
    const d = drag; cleanup(); drag = null;
    if (!d.started) return;
    swallowClick = true; setTimeout(() => { swallowClick = false; }, 0);
    const board = activeBoard();
    pushUndo();
    if (d.kind === 'card') {
      const n = findNote(d.id); const col = d.el.closest('.kb-col');
      if (!n || !col) { renderKanban(); return; }
      const to = col.dataset.col; const next = d.el.nextElementSibling?.closest?.('.kb-card');
      if (pref.groupBy === 'tag') {
        const from = groupOf(d.from).tag, dest = groupOf(to).tag;
        if (from !== dest) {
          let t = tags(n).filter((x) => !from || x.toLowerCase() !== from.toLowerCase());
          if (dest && !t.some((x) => x.toLowerCase() === dest.toLowerCase())) t.push(dest);
          n.tags = t;
        }
        K.placeCard(board, n, K.colOf(board, n), next?.dataset.card || null);
      } else {
        setColumn(n, groupOf(to).colId, next?.dataset.card || null, { board });
        if (to !== d.from) { const c = board.columns?.[to]; toast(`Moved to ${c ? c.title : 'Inbox'}`, true); }
      }
    } else {
      const next = d.el.nextElementSibling?.closest?.('.kb-col');
      K.moveColumn(board, d.id, next?.dataset.col || null);
    }
    renderAll({ preview: false });
  }

  /* ------------------------------------------------------------ moving notes between columns from anywhere */
  function nudge(ids, dir) {
    const changed = [];
    pushUndo();
    for (const id of ids) {
      const n = findNote(id); if (!n) continue;
      const board = deskOf(n); K.ensureColumns(board);
      const prev = K.colOf(board, n);
      if (K.stepColumn(board, n, dir)) { changed.push(n); for (const f of listeners.columnChanged) f(n, board, prev); }
    }
    if (!changed.length) return;
    const b = deskOf(changed[0]); const c = K.colOf(b, changed[0]);
    renderAll({ preview: false });
    toast(`${changed.length > 1 ? changed.length + ' notes' : 'Moved'} to ${c ? b.columns[c].title : 'Inbox'}`, true);
    if (activeBoard().viewMode === 'kanban') requestAnimationFrame(() => $(`#structured [data-card="${CSS.escape(changed[0].id)}"]`)?.focus());
  }
  function columnItems(n, board) {
    K.ensureColumns(board);
    const cur = K.colOf(board, n);
    return [
      { label: 'Inbox (no column)', icon: 'ring', checked: !cur, action: () => moveTo(n, null) },
      ...K.columnsOf(board).map((c) => ({ label: c.title, icon: 'ring', checked: cur === c.id, action: () => moveTo(n, c.id) })),
    ];
  }
  function moveTo(n, colId) {
    const ids = S.multi.size > 1 && S.multi.has(n.id) ? [...S.multi] : [n.id];
    pushUndo();
    for (const id of ids) { const m = findNote(id); if (m) setColumn(m, colId, null); }
    const b = deskOf(n);
    renderAll({ preview: false });
    toast(`${ids.length > 1 ? ids.length + ' notes moved' : 'Moved'} to ${colId ? b.columns[colId].title : 'Inbox'}`, true);
  }

  /* ------------------------------------------------------------ due date and tags dialogs */
  function dueDialog(n) {
    const d = A.openDialog(`<h2>Due date</h2>
      <div class="kb-dlg-row"><label>Date<input class="field" type="date" name="d" value="${esc(n.due || '')}" autofocus/></label><label>Time<input class="field" type="time" name="t" value="${esc(n.dueTime || '')}"/></label></div>
      <div class="actions"><button class="btn" value="clear">Clear</button><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div>`);
    d.addEventListener('close', () => {
      if (d.returnValue === 'cancel' || !d.returnValue) return;
      pushUndo();
      if (d.returnValue === 'clear') { delete n.due; delete n.dueTime; }
      else { const v = d.querySelector('[name=d]').value, t = d.querySelector('[name=t]').value; if (v) n.due = v; else delete n.due; if (t && v) n.dueTime = t; else delete n.dueTime; }
      renderAll({ preview: false });
    }, { once: true });
  }
  async function tagsDialog(n) {
    const v = await promptText('Tags', 'Tags, separated by commas', tags(n).join(', '), 'Save', 'e.g. home, errands');
    if (v == null) return;
    pushUndo();
    const t = [...new Set(v.split(/[,\n]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean))];
    if (t.length) n.tags = t; else delete n.tags;
    renderAll({ preview: false });
  }

  /** Items for the note's right-click menu (freeboard_features.js adds them). */
  function noteMenuItems(n) {
    const board = ownerBoard(n.id); if (!board) return [];
    return [
      { label: 'Column', icon: 'kanban', sub: [{ head: 'Move to column', icon: 'kanban' }, ...columnItems(n, board)] },
      { label: n.done ? 'Mark Not Done' : 'Mark Done', icon: 'check', checked: !!n.done, action: () => { pushUndo(); n.done = !n.done; renderAll({ preview: false }); } },
      { label: n.due ? `Due ${dueInfo(n).label}…` : 'Due Date…', icon: 'clock', action: () => dueDialog(n) },
      { label: tags(n).length ? `Tags: ${tags(n).map((t) => '#' + t).join(' ')}…` : 'Tags…', icon: 'tag', action: () => tagsDialog(n) }, ...(window.PaperDeskPlanning ? window.PaperDeskPlanning.menuItems(n) : []),
    ];
  }

  /* ------------------------------------------------------------ Quick Look: a Task section */
  const baseInfo = A.orig.viewerInfo;
  let infoHook = null;
  function taskSection(n) {
    const board = ownerBoard(n.id); if (!board) return '';
    const cur = K.colOf(board, n);
    const cols = K.columnsOf(board);
    return `<section class="kb-props"><div class="sec-h">Task</div>
      <label class="kb-prop"><span>Column</span><select data-kbp="col"><option value="">Inbox (no column)</option>${cols.map((c) => `<option value="${esc(c.id)}" ${cur === c.id ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}${cols.length ? '' : '<option value="__new">Make To do / Doing / Done</option>'}</select></label>
      <label class="kb-prop"><span>Done</span><input type="checkbox" data-kbp="done" ${n.done ? 'checked' : ''}/></label>
      <label class="kb-prop"><span>Due</span><span class="kb-prop-due"><input class="field" type="date" data-kbp="due" value="${esc(n.due || '')}"/><input class="field" type="time" data-kbp="dueTime" value="${esc(n.dueTime || '')}"/></span></label>
      <label class="kb-prop"><span>Tags</span><input class="field" data-kbp="tags" value="${esc(tags(n).join(', '))}" placeholder="home, errands"/></label>
    </section>`;
  }
  // Wrap whatever viewerInfo is current (freeboard may have replaced it) once everything has loaded.
  function hookInfo() {
    if (infoHook) return;
    const current = A.viewerInfoNow ? A.viewerInfoNow() : baseInfo;
    infoHook = (n) => taskSection(n) + current(n);
    A.setHooks({ viewerInfo: infoHook });
  }
  hookInfo();
  document.addEventListener('change', (e) => {
    const f = e.target.dataset?.kbp; if (!f) return;
    const root = e.target.closest('#ql, #maxview'); if (!root) return;
    const n = findNote(S.previewId || S.maxId); if (!n) return;
    const board = ownerBoard(n.id);
    pushUndo();
    if (f === 'col') { if (e.target.value === '__new') { K.ensureColumns(board); setColumn(n, K.columnsOf(board)[0].id, null, { board }); } else setColumn(n, e.target.value || null, null, { board }); }
    else if (f === 'done') n.done = e.target.checked;
    else if (f === 'due') { if (e.target.value) n.due = e.target.value; else { delete n.due; delete n.dueTime; } }
    else if (f === 'dueTime') { if (e.target.value && n.due) n.dueTime = e.target.value; else delete n.dueTime; }
    else if (f === 'tags') { const t = [...new Set(e.target.value.split(',').map((x) => x.trim().replace(/^#/, '')).filter(Boolean))]; if (t.length) n.tags = t; else delete n.tags; }
    renderAll();
  });

  /* ------------------------------------------------------------ canvas: column chips on notes */
  ext.afterCanvas.push((board) => {
    if (board.isGroup || !K.hasColumns(board)) return;
    for (const el of $$('#notes .note')) {
      const n = findNote(el.dataset.id); if (!n) continue;
      const c = K.colOf(board, n) ? board.columns[n.col] : null;
      const due = dueInfo(n);
      const bits = [];
      bits.push(`<button type="button" class="col-chip ${c ? '' : 'none'}" data-colchip style="--kc:${c ? colHex(c.color) : 'var(--ink-3)'}" title="${c ? 'Column: ' + esc(c.title) + ' (click to change, [ ] to step)' : 'Not in a column (click to choose)'}"><i class="kb-dot"></i>${c ? esc(c.title) : 'Inbox'}</button>`);
      if (due) bits.push(`<span class="col-chip due ${due.overdue ? 'late' : ''}">${icon('clock', 's12')}${esc(due.label)}</span>`);
      if (n.done) bits.push(`<span class="col-chip done">${icon('check', 's12')}Done</span>`);
      el.insertAdjacentHTML('beforeend', `<div class="col-chips">${bits.join('')}</div>`);
      el.classList.toggle('is-done', !!n.done);
    }
  });
  $('#viewport').addEventListener('pointerdown', (e) => { if (e.target.closest('[data-colchip]')) e.stopPropagation(); }, true);
  $('#viewport').addEventListener('click', (e) => {
    const chip = e.target.closest('[data-colchip]'); if (!chip) return;
    e.stopPropagation();
    const n = findNote(chip.closest('.note').dataset.id); if (!n) return;
    showMenu(chip, [{ lbl: 'Move to column' }, ...columnItems(n, deskOf(n))]);
  }, true);

  /* ------------------------------------------------------------ grid and list: group by column / tag, column filter */
  ext.structuredHead.push((board) => {
    if (board.isGroup || board.viewMode === 'kanban') return '';
    const cols = K.columnsOf(board);
    return `      ${cols.length ? `<select data-kb-colfilter aria-label="Column"><option value="">Column: Any</option><option value="__inbox" ${pref.colFilter === '__inbox' ? 'selected' : ''}>Column: Inbox</option>${cols.map((c) => `<option value="${esc(c.id)}" ${pref.colFilter === c.id ? 'selected' : ''}>Column: ${esc(c.title)}</option>`).join('')}</select>` : ''}`;
  });
  ext.groupNotes = (board, notes) => {
    const gv = window.PaperDeskViews ? window.PaperDeskViews.group() : pref.listGroup;
    if (board.isGroup || (gv !== 'column' && gv !== 'tag') || (window.PaperDeskViews && window.PaperDeskViews.scope() === 'all')) return null;
    if (gv === 'tag') return tagGroups(board, notes);
    K.ensureColumns(board);
    return columnGroups(board, notes);
  };
  // Only the list-style views show this filter, so only they apply it: the canvas and Kanban always show every column.
  // Column ids belong to one desk; a filter picked on another desk is ignored here.
  ext.filters.push((n, board) => {
    if (!pref.colFilter || board.isGroup || board.viewMode === 'kanban' || board.viewMode === 'freeform') return true;
    if (pref.colFilter !== '__inbox' && !board.columns?.[pref.colFilter]) return true;
    const c = K.colOf(board, n);
    return pref.colFilter === '__inbox' ? !c : c === pref.colFilter;
  });
  ext.searchText.push((n) => [...tags(n).map((t) => '#' + t), n.due || ''].join(' '));
  st.addEventListener('change', (e) => {
    if (e.target.matches('[data-kb-listgroup]')) { pref.listGroup = e.target.value; savePref(); renderAll({ preview: false }); }
    else if (e.target.matches('[data-kb-colfilter]')) { pref.colFilter = e.target.value; savePref(); renderAll({ preview: false }); }
  });

  /* ------------------------------------------------------------ keyboard: K board, [ ] step column */
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing() || $$('dialog').some((d) => d.open) || $('#menu').classList.contains('show') || S.previewId || S.maxId) return;
    if (e.key === 'k' || e.key === 'K') { e.preventDefault(); A.setViewGroup(activeBoard().viewMode === 'kanban' ? 'canvas' : 'kanban'); return; }
    if ((e.key === '[' || e.key === ']') && (S.sel || S.multi.size)) { e.preventDefault(); nudge(S.multi.size ? [...S.multi] : [S.sel], e.key === ']' ? 1 : -1); }
  });

  // Phone: the "more" menu gets a Board entry (the view buttons are hidden on small screens).
  $('#more-phone')?.addEventListener('click', () => {
    requestAnimationFrame(() => {
      const m = $('#menu'); if (!m.classList.contains('show') || $('[data-kb-phone]', m)) return;
      const b = document.createElement('button'); b.setAttribute('role', 'menuitem'); b.dataset.kbPhone = '1';
      const on = activeBoard().viewMode === 'kanban';
      b.innerHTML = `${icon(on ? 'canvas' : 'kanban')}<span>${on ? 'Canvas view' : 'Kanban board'}</span>`;
      b.addEventListener('click', () => { m.classList.remove('show'); A.setViewGroup(on ? 'canvas' : 'kanban'); });
      m.insertBefore(b, m.firstChild);
    });
  });

  window.PaperDeskColumns = { pref, savePref, setColumn, createCard, parseQuick, noteMenuItems, columnItems, moveTo, nudge, dueDialog, tagsDialog, dueInfo, colHex, COLHEX, onColumnChanged: (f) => listeners.columnChanged.push(f), renderKanban, cardHtml };
  renderAll();
})();
