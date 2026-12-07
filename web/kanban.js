/* PaperDesk Board and Calendar: lanes of cards, plus everything that lets the
   other views work with columns.

   A column is a property of a note (note.col), not a container, so the same
   notes show on the canvas, in grid/list and on the board. Moving a card
   changes only that card (note.col and note.rank, see columns-core.js), and
   sync merges those fields like any other.

   - Board view (2 or K): columns and an Inbox for notes without a column, or,
     with View > Group by, a lane per tag, priority, due date, type or badge.
     Quick add (type and press Enter) and drag and drop (mouse, pen and touch:
     press and hold) set the lane's value; columns can be reordered.
   - Calendar view (3): the same lanes, one per day, week or month (View >
     Columns), with Overdue, Later and No date; dropping a card sets its date.
     Keyboard: Enter or Space opens a card, Alt+Up/Down moves it in its
     column, Alt+Left/Right (or [ / ]) to the next column; moves are announced.
   - Canvas: a column chip on every note (click it to change column), and
     [ / ] to move the selected notes one column left or right.
   - Grid: the same cards (cardHtml), at the shared card size.
   - Quick Look: a Task section with column, done, due date and tags.
   - Right-click menu: Column, Mark done, Due date, Tags.

   Card size, grouping, filters and the calendar scale are the shared view
   settings (views.js). Collapsed Inbox and tag lanes are kept on this device
   in localStorage "pd.kanban"; a real column's collapse is synced. */
(function () {
  'use strict';
  const A = window.PaperDeskApp, K = window.PDColumns, P = window.PDPlanCore, NF = window.PDNoteFacts;
  if (!A || !K || !P) return;
  const { $, $$, esc, icon, S, save, pushUndo, findNote, ownerBoard, activeBoard, homeBoard, renderAll, toast, showMenu, promptText, confirmDialog, TYPES, chipHtml, chipsOf, plainTags, uid, freeSpot, ext } = A;
  const FX = window.PaperDeskFeatures || {};

  /* ------------------------------------------------------------ preferences (this device) */
  // "collapsed" is only for the Inbox and the tag groups: a real column's collapsed state is its synced
  // "rolled" flag, the same one that rolls up its frame on the canvas (one idea, one place).
  const PREF_KEY = 'pd.kanban';
  const loadPref = () => { try { return JSON.parse(localStorage.getItem(PREF_KEY) || 'null') || {}; } catch { return {}; } };
  const pref = Object.assign({ collapsed: {} }, loadPref());
  // Old settings: group by, card density, width, hide done and the column filter now live with every view's
  // settings in views.js ("pd.views"), which brings them over once.
  for (const k of ['listGroup', 'density', 'width', 'hideDone', 'groupBy', 'colFilter']) delete pref[k];
  const savePref = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(pref)); } catch { /* blocked */ } };
  /* The shared view settings (views.js loads later; until then the defaults apply). */
  const vp = () => window.PaperDeskViews?.pref || { size: 'm', group: '', scope: 'desk', calScale: 'week', calOffset: 0 };
  const density = () => ({ s: 'compact', l: 'rich' }[vp().size] || 'normal');
  const widthOf = () => ({ s: 'narrow', l: 'wide' }[vp().size] || 'default');
  /** What the columns stand for: the desk's columns, or a property (Group by), or time (the Calendar view). */
  const LANE_MODES = ['tag', 'priority', 'type', 'badge', 'due'];
  function laneMode(board) {
    if (board.viewMode === 'calendar') return 'cal';
    const g = vp().group;
    return LANE_MODES.includes(g) ? g : 'column';
  }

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
  /** Due date label and urgency, from PDPlanCore (the one place that decides what "late" and "soon" mean). */
  function dueInfo(n) {
    if (!n.due) return null;
    const u = P.urgency(n.due, n.done);
    const label = (n.due === P.todayIso() ? 'Today' : P.parseIso(n.due).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })) + (n.dueTime ? ' ' + n.dueTime : '');
    return { label, overdue: u === 'late', today: u === 'today', soon: u === 'soon' };
  }
  const listeners = { columnChanged: [] };

  /* Screen readers hear moves made by keyboard here (polite: it waits for a pause). */
  const live = document.createElement('div');
  live.className = 'sr-only'; live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
  document.body.appendChild(live);
  function announce(msg) { live.textContent = ''; requestAnimationFrame(() => { live.textContent = msg; }); }

  /* "Done" is one idea: a note is done when it is ticked (n.done) and when it sits in the Done column. Each keeps the other in step. */
  const isDoneCol = (board, id) => !!id && !!board.columns?.[id] && (id === 'col_done' || board.columns[id].title.trim().toLowerCase() === 'done');
  const doneColOf = (board) => K.columnsOf(board).find((c) => isDoneCol(board, c.id))?.id || null;
  /** The one way to put a note in a column (null = Inbox) before note beforeId (null = at the end).
      It keeps "done" in step with the Done column, and tells other modules (fences) unless quiet. */
  function setColumn(n, colId, beforeId = null, { board = deskOf(n), quiet = false } = {}) {
    const prev = K.colOf(board, n);
    K.placeCard(board, n, colId, beforeId);
    if (isDoneCol(board, colId)) n.done = true;
    else if (isDoneCol(board, prev) && n.done) delete n.done;
    if (!quiet && prev !== (colId || null)) for (const f of listeners.columnChanged) f(n, board, prev);
  }
  /** After n.done changed: move the card into (or out of) the Done column. */
  function syncDone(n, board = deskOf(n)) {
    if (!board || !K.hasColumns(board) || board.isGroup) return;
    const cur = K.colOf(board, n), dc = doneColOf(board);
    if (n.done && dc && cur !== dc) setColumn(n, dc, null, { board });
    else if (!n.done && dc && cur === dc) setColumn(n, K.columnsOf(board).find((c) => c.id !== dc)?.id || null, null, { board });
  }
  /** Creates a note in a column (used by quick add and the importer). */
  function createCard(board, colId, o = {}) {
    const n = A.newNote(o);
    Object.assign(n, freeSpot(board.notes, n));
    board.notes.push(n);
    setColumn(n, colId, null, { board, quiet: true });
    for (const f of ext.noteAdded) f(n, board);
    for (const f of listeners.columnChanged) f(n, board, null);
    return n;
  }
  /** Quick add text: "#tag" words become tags, a lone web address becomes a link note. */
  function parseQuick(text) {
    const t = [];
    const title = text.replace(/(^|\s)#([\p{L}\p{N}_-]+)/gu, (_, sp, tag) => { t.push(tag); return sp; }).replace(/\s+/g, ' ').trim();
    const found = K.parseTags(t);
    const o = { title, tags: found.length ? found : undefined };
    if (/^https?:\/\/\S+$/.test(title)) Object.assign(o, { type: 'hyperlink', url: title, title: (() => { try { return new URL(title).hostname.replace(/^www\./, ''); } catch { return title; } })() });
    return o;
  }

  /* ------------------------------------------------------------ groups */
  // The Inbox shows only when it has cards.
  function columnGroups(board, notes) {
    const out = [];
    const by = K.cardsByColumn(board, notes);
    const loose = by.get(null);
    if (loose.length) out.push({ key: '', colId: null, title: 'Inbox', color: COLHEX.gray, notes: loose, inbox: true });
    for (const c of K.columnsOf(board)) out.push({ key: c.id, colId: c.id, title: c.title, color: colHex(c.color), notes: by.get(c.id), col: c });
    return out;
  }
  // A note's own tags plus the tags on its checklist items (tasks.js).
  const anyTags = (n) => [...tags(n), ...(window.PaperDeskTasks ? window.PaperDeskTasks.itemTags(n) : [])];
  // A column per tag used anywhere on the desk (case does not matter: #Home and #home are one column).
  function tagGroups(board, notes) {
    const { groups, none } = K.groupByTag(notes, anyTags);
    const out = K.allTags(board.notes, anyTags).map((t) => ({ key: 'tag:' + t, tag: t, title: '#' + t, color: COLHEX.purple, notes: (groups.get(K.tagKey(t)) || []).sort(K.byRank) }));
    out.push({ key: 'tag:', tag: '', title: 'No tag', color: COLHEX.gray, notes: none.sort(K.byRank) });
    return out;
  }

  /* Lanes for a property (Group by on the Board): priority, type, badge or due date. Dropping a note in a lane
     gives it that value; a note's type cannot change, so type lanes only sort. */
  function propertyGroups(mode, notes) {
    const B = A.BADGES || [];
    const defs = mode === 'priority' ? [...P.PRIORITIES.map((p) => [p, P.PRIORITY_LABEL[p]]), ['', 'No priority']]
      : mode === 'due' ? P.DUE_BUCKETS
      : mode === 'badge' ? [...B.map((b) => [b.id, b.label]), ['', 'No badge']]
      : [...Object.entries(TYPES).filter(([k]) => notes.some((n) => n.type === k)).map(([k, t]) => [k, t.label])];
    const tone = { high: COLHEX.red, medium: COLHEX.orange, low: COLHEX.blue, late: COLHEX.red, today: COLHEX.green, tomorrow: COLHEX.blue };
    const lanes = defs.map(([v, title]) => ({ key: `${mode === 'priority' ? 'pri' : mode}:${v}`, val: v, title, color: tone[v] || COLHEX.gray, notes: [], kind: mode }));
    const by = new Map(lanes.map((l) => [l.val, l]));
    for (const n of notes) {
      const vals = mode === 'priority' ? [n.priority || ''] : mode === 'due' ? [P.dueBucket(n.due, n.done)] : mode === 'type' ? [n.type]
        : (() => { const b = A.badgesOf(n).filter((x) => by.has(x)); return b.length ? b : ['']; })();
      for (const v of vals) (by.get(v) || by.get(''))?.notes.push(n);
    }
    for (const l of lanes) l.notes.sort(mode === 'due' ? (a, b) => P.compareDue(a, b) || K.byRank(a, b) : K.byRank);
    // Badges and types: only the lanes in use, so twelve empty badge lanes do not crowd the board.
    return mode === 'badge' || mode === 'type' ? lanes.filter((l) => l.notes.length || l.val === '') : lanes;
  }
  /** The Calendar view's lanes: days, weeks or months (plan-core.js), with Overdue or Earlier, Later and No date. */
  function calendarGroups(notes) {
    const v = vp();
    const lanes = P.calendarLanes(v.calScale, v.calOffset || 0);
    const out = lanes.map((l) => ({ ...l, kind: 'cal', val: l.key.slice(4), color: l.today ? COLHEX.blue : l.key === 'cal:before' && l.title === 'Overdue' ? COLHEX.red : COLHEX.gray, notes: [] }));
    const by = new Map(out.map((l) => [l.key, l]));
    for (const n of notes) by.get(P.calendarLaneOf(n.due, lanes)).notes.push(n);
    for (const l of out) l.notes.sort((a, b) => P.compareDue(a, b) || K.byRank(a, b));
    // Before the range, only open notes count as overdue: done ones from the past stay out of the way.
    const before = by.get('cal:before');
    if (before.title === 'Overdue') before.notes = before.notes.filter((n) => !n.done);
    // Earlier, Overdue and Later only show when they hold something (nothing can be dropped there).
    return { groups: out.filter((l) => l.notes.length || (l.key !== 'cal:before' && l.key !== 'cal:after')), lanes };
  }
  let calLanesNow = null;   // the calendar's lanes as last drawn, for drops and quick add
  /** Which notes the board shows: its desk, or for the Calendar the scope (all desks) or the cluster. */
  function boardNotes(board) {
    if (board.viewMode === 'calendar' && !board.isGroup && vp().scope === 'all') return S.boards.filter((b) => !b.isGroup).flatMap((b) => A.visibleNotes(b));
    return A.visibleNotes(board);
  }

  /* ------------------------------------------------------------ card previews */
  const imgSrc = (n) => A.safeUrl(NF.mediaSrc(n, 'image'), /^image\//);
  function preview(n) {
    const m = n.meta || {};
    const textBody = (s) => (s ? `<div class="kb-text">${esc(s)}</div>` : '');
    switch (n.type) {
      case 'checklist': {
        const { done, total, pct } = NF.taskProgress(n);
        const max = density() === 'rich' ? 8 : 4;
        return `${total ? `<div class="kb-prog" title="${done} of ${total} done"><i style="width:${pct}%"></i></div>` : ''}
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
        return R && m.chart ? `<div class="kb-media chart">${R.chartSvg(m.chart, { w: 280, h: density() === 'rich' ? 170 : 120 })}</div>` : textBody(n.body);
      }
      case 'voice': case 'audio': {
        const tr = NF.transcriptOf(n);
        return `<div class="kb-audio"><button type="button" class="kb-play" data-kb-play aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill s14')}</button><span class="kb-wave" aria-hidden="true">${'<i></i>'.repeat(18)}</span><span class="kb-dur">${esc(m.duration || '')}</span></div>${textBody(tr || n.body)}`;
      }
      case 'video': {
        const src = A.safeUrl(NF.mediaSrc(n, 'video'), /^video\//);
        return `<div class="kb-media video">${src ? `<video src="${esc(src)}" preload="metadata" muted playsinline></video>` : ''}<span class="kb-playbig">${icon('play', 'fill s16')}</span>${m.duration ? `<span class="kb-badge">${esc(m.duration)}</span>` : ''}</div>${textBody(n.body)}`;
      }
      case 'pdf': case 'fileAttachment': {
        const f = NF.fileFacts(n);
        return `<div class="kb-file">${icon(n.type === 'pdf' ? 'file' : 'clip', 's18')}<div><b>${esc(f.name)}</b><small>${esc([f.pages, f.size].filter(Boolean).join(' · '))}</small></div></div>${textBody(m.textPreview || n.body)}`;
      }
      case 'webPreview': case 'hyperlink': case 'bookmark': {
        const host = NF.linkDomain(n);
        const shot = imgSrc(n) || A.safeUrl(m.snapshot, /^image\//);
        return `${shot ? `<div class="kb-media"><img src="${esc(shot)}" alt="" loading="lazy"/></div>` : ''}<div class="kb-site">${host ? `<img src="${esc(A.faviconOf(host))}" width="14" height="14" alt=""/>` : icon('globe', 's14')}<span>${esc(host || n.url)}</span></div>${textBody(n.body === n.url ? '' : n.body)}`;
      }
      case 'alarm': {
        const t = NF.alarmTime(n);
        return `<div class="kb-when">${icon('alarm', 's14')}<b>${esc(t || '')}</b><span>${esc(m.dateIso || '')}</span></div>${textBody(n.body)}`;
      }
      case 'calendar': {
        const d = NF.dateFacts(m.date);
        return `<div class="kb-when">${d ? `<span class="kb-datebox"><small>${esc(d.mon)}</small><b>${d.day}</b></span>` : icon('calendar', 's14')}<span>${esc([m.time, m.location].filter(Boolean).join(' · '))}</span></div>${textBody(n.body)}`;
      }
      case 'emailLink': {
        const e = A.emailOf(n);
        return `<div class="kb-site">${icon('mail', 's14')}<span>${esc(e)}</span></div>${textBody(n.body)}`;
      }
      case 'appShortcut': return `<div class="kb-site">${icon('zap', 's14')}<span>${esc(n.url || n.body)}</span></div>`;
      case 'iconStamp': return `<div class="kb-media empty">${icon('bulb')}</div>`;
      // A text note's body is Markdown, as on the canvas and in Quick Look.
      default: return n.type === 'text' && n.body && window.PDMarkdown ? `<div class="kb-text md">${window.PDMarkdown.md(n.body)}</div>` : textBody(n.body);
    }
  }
  function cardHtml(n, board, group) {
    const t = TYPES[n.type] || { label: n.type, icon: 'type' };
    const due = dueInfo(n);
    const chips = chipsOf(n, { card: true });
    const links = A.linksFor(n.id).length;
    const nc = noteHex(n);
    const showCol = !group?.col && !group?.inbox && board && !board.isGroup && K.colOf(board, n) && board.columns?.[n.col];
    const foot = [
      due ? `<span class="kb-chip due ${due.overdue ? 'late' : due.today ? 'today' : due.soon ? 'soon' : ''}">${icon('clock', 's12')}${esc(due.label)}</span>` : '', window.PaperDeskPlanning?.priorityChip(n) || '',
      showCol ? `<span class="kb-chip" style="--kc:${colHex(board.columns[n.col].color)}"><i class="kb-dot"></i>${esc(board.columns[n.col].title)}</span>` : '',
      ...chips.map((c) => chipHtml(c)),
      ...plainTags(n).filter((x) => !group?.tag || K.tagKey(x) !== K.tagKey(group.tag)).map((x) => `<span class="kb-chip tag">#${esc(x)}</span>`),
      n.type !== 'checklist' && n.tasks?.length ? `<span class="kb-chip">${icon('checklist', 's12')}${n.tasks.filter((x) => x.done).length}/${n.tasks.length}</span>` : '',
      links ? `<span class="kb-chip">${icon('link', 's12')}${links}</span>` : '',
      n.scribbles?.length && n.type !== 'drawing' ? `<span class="kb-chip" title="Has ink">${icon('pen', 's12')}</span>` : '',
    ].filter(Boolean).join('');
    const body = density() === 'compact' ? '' : preview(n);
    const name = n.title || (n.type === 'text' ? (n.body || '').split('\n')[0] : '') || 'Untitled';
    // A card is a list item that takes focus (Enter or Space opens it), not a button: it holds its own controls (checkboxes, menu).
    return `<article class="kb-card ${isDone(n) ? 'is-done' : ''} ${S.sel === n.id ? 'sel' : ''}" data-open="${n.id}" data-card="${n.id}" tabindex="0" role="listitem" aria-label="${esc(t.label + ': ' + name + (isDone(n) ? ', done' : ''))}" aria-describedby="kb-hint"${nc ? ` style="--card:${nc}"` : ''}>
      <div class="kb-card-top"><input type="checkbox" class="kb-done" data-kb-done ${isDone(n) ? 'checked' : ''} aria-label="Done: ${esc(name)}" title="Done"/>
        <span class="kb-title ${n.title ? '' : 'empty'}">${esc(name)}</span>
        <span class="kb-type" title="${esc(t.label)}">${icon(t.icon, 's14')}</span>
        <button type="button" class="ib sm kb-cardmenu" data-kb-cardmenu aria-label="Options for ${esc(name)}" title="Note options">${icon('more', 's14')}</button></div>
      ${body ? `<div class="kb-body">${body}</div>` : ''}
      ${foot ? `<div class="kb-foot">${foot}</div>` : ''}
    </article>`;
  }

  /* ------------------------------------------------------------ the board */
  function headHtml(board, count, mode) {
    const cal = mode === 'cal';
    const v = vp();
    const scale = (k, l) => `<button type="button" data-kb-scale="${k}" aria-pressed="${v.calScale === k}">${l}</button>`;
    return `<div class="sv-head kb-head"><h1>${esc(board.title)}</h1>
      ${cal ? `<div class="kb-calnav"><button type="button" class="ib sm" data-kb-cal="-1" aria-label="Earlier" title="Earlier">${icon('chev-l', 's16')}</button><button type="button" class="btn" data-kb-cal="0">Today</button><button type="button" class="ib sm" data-kb-cal="1" aria-label="Later" title="Later">${icon('chev-r', 's16')}</button></div>
        <div class="seg text" role="group" aria-label="Calendar scale">${scale('day', 'Days')}${scale('week', 'Weeks')}${scale('month', 'Months')}</div>` : ''}
      <span class="count">${count} ${count === 1 ? 'note' : 'notes'}</span>
      ${!cal && mode === 'column' && window.PaperDeskAITasks ? `<button type="button" class="btn" data-kb-ai title="Make a new column of tasks from a goal">${icon('sparkle', 's16')}<span>From a goal</span></button>` : ''}
    </div>`;
  }
  /** Collapsed: a real column uses its synced "rolled" flag (shared with its frame); the Inbox and tag groups a setting on this device. */
  const isCollapsed = (g) => (g.col ? !!g.col.rolled : !!pref.collapsed[g.key]);
  function columnHtml(g, board) {
    const collapsed = isCollapsed(g);
    const virtual = !g.col && !g.inbox;   // a tag, property or date lane, not a column of the desk
    const canAdd = !g.inbox && !(g.kind === 'cal' && (g.key === 'cal:before' || g.key === 'cal:after')) && g.kind !== 'type';
    const hasMenu = g.col || (g.kind === 'tag' && g.tag);
    const count = `${g.notes.length} ${g.notes.length === 1 ? 'note' : 'notes'}`;
    return `<section class="kb-col ${collapsed ? 'collapsed' : ''} ${g.inbox ? 'inbox' : ''} ${g.today ? 'today' : ''}" data-col="${esc(g.key)}" style="--kc:${g.color}" role="group" aria-label="${esc(g.title)}, ${count}">
      <header class="kb-col-head" ${g.col ? 'data-kb-colgrip' : ''}>
        <i class="kb-dot"></i><span class="kb-col-title" ${hasMenu ? 'data-kb-rename' : ''} title="${g.inbox ? 'Notes that are not in a column yet' : hasMenu ? 'Double-click to rename' : esc(g.title)}">${esc(g.title)}</span><span class="kb-count" aria-hidden="true">${g.notes.length}</span>
        <button type="button" class="ib sm" data-kb-collapse aria-expanded="${!collapsed}" aria-label="Notes in ${esc(g.title)}" title="${collapsed ? 'Expand' : 'Collapse'}">${icon(collapsed ? 'chev-r' : 'chev-l', 's14')}</button>
        ${hasMenu ? `<button type="button" class="ib sm" data-kb-colmenu aria-label="Options for ${esc(g.title)}" title="Column options">${icon('more', 's14')}</button>` : ''}
      </header>
      <div class="kb-list" data-list="${esc(g.key)}" role="list" aria-label="${esc(g.title)}">${g.notes.map((n) => cardHtml(n, board, g)).join('')}${!g.notes.length ? `<div class="kb-empty" role="listitem">${g.inbox ? 'All sorted' : virtual && !canAdd ? 'Nothing here' : 'Drop notes here'}</div>` : ''}</div>
      ${canAdd ? `<div class="kb-add">${icon('plus', 's14')}<input data-kb-add="${esc(g.key)}" placeholder="Add a note & press Enter" aria-label="Add a note to ${esc(g.title)}" enterkeyhint="done"/><button type="button" class="ib sm" data-kb-addtype aria-label="Add another kind of note" title="Add a checklist, voice memo, picture…">${icon('more', 's14')}</button></div>` : ''}
    </section>`;
  }
  function renderKanban() {
    const board = activeBoard();
    const mode = laneMode(board);
    if (board.isGroup && mode !== 'cal') {
      $('#structured').innerHTML = `<div class="sv"><div class="sv-head"><h1>${esc(board.title)}</h1></div><p class="muted kb-note">A board belongs to a desk. This cluster links notes from ${esc(board.desks.join(', '))}; open one of those desks to see its board, or use the grid, list or calendar here.</p></div>`;
      return;
    }
    if (!board.isGroup && K.ensureColumns(board)) save();
    const notes = boardNotes(board);
    let groups;
    if (mode === 'cal') { const c = calendarGroups(notes); groups = c.groups; calLanesNow = c.lanes; }
    else groups = mode === 'tag' ? tagGroups(board, notes).map((g) => ({ ...g, kind: 'tag' })) : mode === 'column' ? columnGroups(board, notes) : propertyGroups(mode, notes);
    const scroller = $('#structured .kb-cols');
    const keep = scroller ? { left: scroller.scrollLeft, lists: Object.fromEntries($$('.kb-list', scroller).map((l) => [l.dataset.list, l.scrollTop])) } : null;
    const focus = focusSpot();
    $('#structured').innerHTML = `<div class="sv kb ${mode === 'cal' ? 'kb-cal' : ''}" data-density="${density()}" data-width="${widthOf()}" data-lanes="${mode}">${headHtml(board, notes.length, mode)}
      <p id="kb-hint" class="sr-only">Enter opens the note. Alt with the up or down arrow moves it in its column; Alt with left or right moves it to the next column.</p>
      <div class="kb-cols">${groups.map((g) => columnHtml(g, board)).join('')}
        ${mode === 'column' ? `<button type="button" class="kb-newcol" data-kb-newcol>${icon('plus', 's16')}Add column</button>` : ''}</div></div>`;
    if (keep) { const s = $('#structured .kb-cols'); s.scrollLeft = keep.left; for (const l of $$('.kb-list', s)) if (keep.lists[l.dataset.list] != null) l.scrollTop = keep.lists[l.dataset.list]; }
    holdTouchOn($('#structured .kb'));
    restoreFocus(focus);
  }
  /* Redrawing the board replaces every element: remember what had the keyboard focus and give it back afterwards. */
  const FOCUS_ATTRS = ['kbAdd', 'kbDone', 'kbTask', 'kbCollapse', 'kbColmenu', 'kbCardmenu'];
  function focusSpot() {
    const a = document.activeElement; if (!a || !a.closest?.('#structured .kb')) return null;
    const attr = FOCUS_ATTRS.find((k) => a.dataset[k] != null);
    return { card: a.closest('.kb-card')?.dataset.card, col: a.closest('.kb-col')?.dataset.col, attr, val: attr ? a.dataset[attr] : null };
  }
  function restoreFocus(f) {
    if (!f) return;
    const root = f.card ? $(`#structured .kb-card[data-card="${CSS.escape(f.card)}"]`) : f.col != null ? $(`#structured .kb-col[data-col="${CSS.escape(f.col)}"]`) : null;
    if (!root) return;
    const dash = f.attr && 'data-' + f.attr.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
    const el = dash ? $(f.val ? `[${dash}="${CSS.escape(f.val)}"]` : `[${dash}]`, root) : root;
    (el || (f.card ? root : null))?.focus({ preventScroll: false });
  }
  A.setHooks({ renderStructured: () => (['kanban', 'calendar'].includes(activeBoard().viewMode) ? renderKanban() : A.orig.renderStructured()) });

  /* ------------------------------------------------------------ board actions */
  /** A lane key: a column id ('' = Inbox), or kind:value for tag, priority, type, badge, due and calendar lanes. */
  function groupOf(key) {
    const m = /^(tag|pri|type|badge|due|cal):([\s\S]*)$/.exec(key || '');
    if (!m) return { kind: 'column', colId: key || null };
    const kind = m[1] === 'pri' ? 'priority' : m[1];
    return { kind, val: m[2], key, ...(kind === 'tag' ? { tag: m[2] } : {}) };
  }
  /** Gives note n the value of lane g (coming from lane `from`). Returns a short message, '' for no change, or null when it cannot move there. */
  function applyLane(n, g, from) {
    switch (g.kind) {
      case 'tag': {
        if (from?.kind === 'tag' && K.tagKey(from.tag) === K.tagKey(g.tag)) return '';
        const t = tags(n).filter((x) => !(from?.kind === 'tag' && from.tag) || K.tagKey(x) !== K.tagKey(from.tag));
        setTags(n, g.tag ? [...t, g.tag] : t);
        return g.tag ? `Tagged #${g.tag}` : 'Tag removed';
      }
      case 'priority':
        if ((n.priority || '') === g.val) return '';
        if (g.val) n.priority = g.val; else delete n.priority;
        return g.val ? `Priority ${P.PRIORITY_LABEL[g.val].toLowerCase()}` : 'Priority removed';
      case 'badge': {
        if (from?.kind === 'badge' && from.val === g.val) return '';
        if (from?.kind === 'badge' && from.val) A.setBadge(n, from.val, false);
        if (g.val) A.setBadge(n, g.val, true);
        return g.val ? `Badge ${A.B?.[g.val]?.label || g.val}` : 'Badge removed';
      }
      case 'type': return from?.kind === 'type' && from.val === g.val ? '' : null;
      case 'due': case 'cal': {
        const next = g.kind === 'due' ? P.dueForBucket(g.val, n.due) : P.dueForLane(g.key, n.due, calLanesNow || []);
        if (next === null) return null;
        if ((n.due || '') === next) return '';
        if (next) n.due = next; else { delete n.due; delete n.dueTime; }
        return next ? `Due ${P.parseIso(next).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}` : 'Due date removed';
      }
      default: return '';
    }
  }
  const NO_MOVE = { type: 'A note keeps its type', due: 'Pick a day, not Overdue', cal: 'Pick a day: drop it on a date or on No date' };
  function noteFromEl(el) { const c = el.closest('[data-card]'); return c ? findNote(c.dataset.card) : null; }

  function addFromInput(input) {
    const raw = input.value.trim(); if (!raw) return;
    const board = laneBoard(); const g = groupOf(input.dataset.kbAdd);
    pushUndo();
    const o = parseQuick(raw);
    if (!o.tags) delete o.tags;
    const n = createCard(board, g.colId || null, o);
    if (g.kind !== 'column') applyLane(n, g, null);
    input.value = '';
    renderAll({ preview: false });
  }
  /** The desk a note added on the board goes to (a cluster's notes live on desks: the first note's). */
  const laneBoard = () => (activeBoard().isGroup ? homeBoard() : activeBoard());
  function addTypeMenu(btn, key) {
    const board = laneBoard(); const g = groupOf(key);
    // The same names as the Add menu (freeboard-menus.js), in the same order.
    const kinds = [['text', 'Note'], ['checklist', 'Checklist'], ['voice', 'Voice memo'], ['drawing', 'Drawing'], ['alarm', 'Reminder'], ['calendar', 'Event'], ['file', 'Picture or file…'], ['hyperlink', 'Link']];
    showMenu(btn, [{ lbl: g.kind === 'column' ? 'Add to this column' : 'Add here' }, ...kinds.map(([k, l]) => ({ label: l, icon: k === 'file' ? 'clip' : TYPES[k]?.icon || 'plus', action: () => {
      if (k === 'file') { pickInto(board, g); return; }
      pushUndo();
      const base = { type: k };
      if (k === 'checklist') Object.assign(base, { title: 'Checklist', h: 200 });
      const today = P.todayIso();
      if (k === 'alarm') Object.assign(base, { title: 'Reminder', meta: { time24: '09:00', dateIso: today, alarmTime: `${today} 09:00` } });
      if (k === 'calendar') Object.assign(base, { title: 'Event', meta: { date: today } });
      if (k === 'drawing') Object.assign(base, { title: 'Drawing', w: 280, h: 200 });
      const n = createCard(board, g.colId || null, base);
      if (g.kind !== 'column') applyLane(n, g, null);
      renderAll({ preview: false });
      if (k === 'voice' && FX.toggleVoiceRecording) FX.toggleVoiceRecording(n);
      else A.openPreview(n.id);
    } }))]);
  }
  /** Picks files and adds them as notes in the column (uses the app's own file handling). */
  function pickInto(board, g) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
    inp.addEventListener('change', () => {
      const files = [...inp.files]; if (!files.length) return;
      // Catch exactly the notes made for these files: listen to "note added" while they are created, and only
      // take notes named after one of the picked files (a note arriving by sync meanwhile is left alone).
      const names = files.map((f) => f.name);
      let pending = [], timer = 0, left = files.length;
      const place = () => {
        timer = 0; if (!pending.length) return;
        for (const n of pending) { setColumn(n, g.colId || null, null, { board }); if (g.kind !== 'column') applyLane(n, g, null); }
        pending = [];
        renderAll({ preview: false });
      };
      const hook = (n, b) => {
        const i = names.indexOf(n.title || n.meta?.fileName);
        if (b !== board || i < 0) return;
        names.splice(i, 1); pending.push(n);
        if (!timer) timer = setTimeout(place, 0);   // after the app has finished adding (and drawing) it
        if (--left <= 0) stop();
      };
      const stop = () => { const k = ext.noteAdded.indexOf(hook); if (k >= 0) ext.noteAdded.splice(k, 1); clearTimeout(giveUp); };
      ext.noteAdded.push(hook);
      const giveUp = setTimeout(stop, 10000);   // file notes may be made after the files are read
      A.addFilesNow(files);
    });
    inp.click();
  }
  /* A tag lives on notes and on checklist items (tasks.js): renaming or removing one changes both. */
  function eachTagged(board, fn) {
    for (const n of board.notes) {
      fn(n);
      if (n.type === 'checklist') for (const t of n.tasks || []) fn(t);
    }
  }
  function setTags(o, list) { const t = K.parseTags(list); if (t.length) o.tags = t; else delete o.tags; }
  async function renameTag(board, old) {
    const v = K.normTag(await promptText('Rename tag', 'Tag', old, 'Rename') || ''); if (!v || v === old) return;
    const k = K.tagKey(old);
    pushUndo();
    eachTagged(board, (o) => { if (tags(o).some((t) => K.tagKey(t) === k)) setTags(o, tags(o).map((t) => (K.tagKey(t) === k ? v : t))); });
    renderAll({ preview: false });
  }
  function removeTag(board, tag) {
    const k = K.tagKey(tag);
    pushUndo();
    eachTagged(board, (o) => { if (tags(o).some((t) => K.tagKey(t) === k)) setTags(o, tags(o).filter((t) => K.tagKey(t) !== k)); });
    renderAll({ preview: false });
  }
  function renameColumn(key) {
    const board = activeBoard();
    if (key.startsWith('tag:')) { if (key.slice(4)) renameTag(board, key.slice(4)); return; }
    renameCol(board, key);
  }

  /* ------------------------------------------------------------ column menu items (the board's column menu and the canvas frame menu share these) */
  async function renameCol(board, id) {
    const c = board.columns?.[id]; if (!c) return;
    const v = (await promptText('Rename column', 'Name', c.title, 'Rename'))?.trim(); if (!v || v === c.title) return;
    pushUndo(); c.title = v; renderAll({ preview: false });
  }
  function colorItems(board, id) {
    const c = board.columns[id];
    return Object.keys(COLHEX).map((name) => ({ label: COLNAMES[name], icon: 'ring', checked: c.color === name, action: () => { pushUndo(); c.color = name; renderAll({ preview: false }); } }));
  }
  function orderItems(board, id, [earlier, later] = ['Move left', 'Move right']) {
    const cols = K.columnsOf(board); const i = cols.findIndex((x) => x.id === id);
    return [
      { label: earlier, icon: 'chev-l', disabled: i <= 0, action: () => { pushUndo(); K.moveColumn(board, id, cols[i - 1].id); renderAll({ preview: false }); } },
      { label: later, icon: 'chev-r', disabled: i >= cols.length - 1, action: () => { pushUndo(); K.moveColumn(board, id, cols[i + 2]?.id || null); renderAll({ preview: false }); } },
    ];
  }
  /** Deletes a column after asking (when it has cards). Its cards move to the Inbox; `after` runs before the redraw. */
  async function deleteColumnAsk(board, id, { after } = {}) {
    const c = board.columns[id]; if (!c) return;
    const n = K.cardsIn(board, id).length;
    if (n && !(await confirmDialog('Delete column?', `“${c.title}” has ${n} ${n === 1 ? 'note' : 'notes'}. They move to the Inbox; nothing is deleted.`, 'Delete column', true))) return;
    pushUndo();
    const moved = K.deleteColumn(board, id);
    for (const m of moved) for (const f of listeners.columnChanged) f(m, board, id);
    after?.();
    renderAll({ preview: false });
  }
  /** The column's cards that show right now (search, filters and "hide done" apply), for actions on "all" of them. */
  function shownCards(board, id) {
    let notes = A.visibleNotes(board);
    return K.cardsIn(board, id, notes);
  }

  function columnMenu(btn, key) {
    const board = activeBoard();
    if (!board.columns?.[key] && !key.startsWith('tag:')) return;
    if (key.startsWith('tag:')) {
      const tag = key.slice(4);
      showMenu(btn, [{ lbl: '#' + tag },
        { label: 'Rename tag…', icon: 'type', action: () => renameTag(board, tag) },
        { label: 'Remove this tag from every note', icon: 'trash', action: () => removeTag(board, tag) }]);
      return;
    }
    const c = board.columns[key]; if (!c) return;
    const cards = K.cardsIn(board, key);
    const shown = shownCards(board, key).filter((n) => !n.done);
    showMenu(btn, [
      { lbl: c.title },
      { label: 'Rename…', icon: 'type', action: () => renameCol(board, key) },
      { label: 'Colour', icon: 'palette', sub: [{ head: 'Colour', icon: 'palette' }, ...colorItems(board, key)] },
      { sep: true },
      ...orderItems(board, key),
      { label: c.rolled ? 'Expand' : 'Collapse', icon: 'collapse', action: () => toggleCollapsed(key) },
      { label: 'Add column after', icon: 'plus', action: () => newColumn(key) },
      { sep: true },
      { label: 'Sort by due date', icon: 'clock', disabled: cards.length < 2, action: () => { pushUndo(); const s = [...cards].sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999') || (a.dueTime || '').localeCompare(b.dueTime || '')); const r = K.spreadRanks(s.length); s.forEach((n, j) => { n.rank = r[j]; }); renderAll({ preview: false }); } },
      // Only the cards you can see: a search or filter may hide some.
      { label: shown.length && shown.length < cards.filter((n) => !n.done).length ? `Mark ${shown.length} shown done` : 'Mark all done', icon: 'check', disabled: !shown.length, action: () => { pushUndo(); for (const n of shown) { n.done = true; syncDone(n, board); } renderAll({ preview: false }); } },
      ...(window.PaperDeskAITasks ? [{ label: 'Suggest more notes (AI)…', icon: 'sparkle', action: () => window.PaperDeskAITasks.moreCards(board, key) }] : []),
      { sep: true },
      { label: 'Delete column…', icon: 'trash', action: () => deleteColumnAsk(board, key) },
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
    if (!e.target.closest('.kb, .kb-grid')) return;
    if (swallowClick) { swallowClick = false; e.stopPropagation(); e.preventDefault(); return; }
    const t = e.target;
    const stop = () => { e.stopPropagation(); };
    const n = noteFromEl(t);
    if (t.matches('[data-kb-done]')) { stop(); pushUndo(); if (t.checked) n.done = true; else delete n.done; syncDone(n); renderAll({ preview: false }); return; }
    if (t.matches('[data-kb-task]')) { stop(); pushUndo(); n.tasks[+t.dataset.kbTask].done = t.checked; renderAll({ preview: false }); return; }
    if (t.closest('label.kb-task')) { stop(); return; }
    if (t.closest('[data-kb-play]')) { stop(); if (FX.togglePlayMedia) FX.togglePlayMedia(n); else { n.playing = !n.playing; } renderAll({ preview: false }); return; }
    if (t.closest('[data-kb-cardmenu]')) { stop(); e.preventDefault(); openCardMenu(t.closest('[data-kb-cardmenu]')); return; }
    const col = t.closest('.kb-col'); const key = col?.dataset.col ?? '';
    if (t.closest('[data-kb-collapse]')) { stop(); toggleCollapsed(key); return; }
    if (t.closest('[data-kb-colmenu]')) { stop(); columnMenu(t.closest('[data-kb-colmenu]'), key); return; }
    if (t.closest('[data-kb-addtype]')) { stop(); addTypeMenu(t.closest('[data-kb-addtype]'), key); return; }
    if (t.closest('[data-kb-newcol]')) { stop(); newColumn(null); return; }
    if (t.closest('[data-kb-ai]')) { stop(); window.PaperDeskAITasks?.fromGoal(activeBoard()); return; }
    const nav = t.closest('[data-kb-cal]');
    if (nav) { stop(); const d = +nav.dataset.kbCal; vp().calOffset = d ? (vp().calOffset || 0) + d : 0; renderKanban(); return; }
    const sc = t.closest('[data-kb-scale]');
    if (sc) { stop(); vp().calOffset = 0; window.PaperDeskViews?.set('calScale', sc.dataset.kbScale); return; }
    if (t.closest('.kb-add, .kb-head, .kb-col-head')) { stop(); return; }
    if (n) S.sel = n.id;
  }, true);
  function toggleCollapsed(key) {
    const board = activeBoard(); const c = laneMode(board) === 'column' ? board.columns?.[key] : null;
    if (c) { pushUndo(); if (c.rolled) delete c.rolled; else c.rolled = true; renderAll({ preview: false }); return; }   // synced, like its frame
    if (pref.collapsed[key]) delete pref.collapsed[key]; else pref.collapsed[key] = true;
    savePref(); renderKanban();
  }
  /* The card's options button opens the same note menu as a right-click (or a long press), so it works by keyboard and by touch. */
  function openCardMenu(btn) {
    const r = btn.getBoundingClientRect();
    btn.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left), clientY: Math.round(r.bottom + 4) }));
  }
  st.addEventListener('dblclick', (e) => { const r = e.target.closest('.kb [data-kb-rename]'); if (r) renameColumn(r.closest('.kb-col').dataset.col); }, true);
  st.addEventListener('keydown', (e) => {
    if (e.target.matches?.('[data-kb-add]')) {
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addFromInput(e.target); }
      else if (e.key === 'Escape') { e.target.value = ''; e.target.blur(); e.stopPropagation(); }
      return;
    }
    const card = e.target.closest?.('.kb-card'); if (!card || e.target.matches('input:not([type="checkbox"]), textarea, select')) return;
    const id = card.dataset.card;
    const key = e.key;
    if (card.closest('.kb-grid')) {   // grid cards open; they are not in columns
      if (e.target === card && (key === 'Enter' || key === ' ')) { e.preventDefault(); e.stopPropagation(); S.sel = id; A.openPreview(id); }
      return;
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (key === 'ArrowUp' || key === 'ArrowDown')) { e.preventDefault(); e.stopPropagation(); moveInList(card, key === 'ArrowDown' ? 1 : -1); return; }
    if ((e.altKey && !e.ctrlKey && !e.metaKey && (key === 'ArrowLeft' || key === 'ArrowRight')) || (!e.altKey && (key === '[' || key === ']'))) {
      e.preventDefault(); e.stopPropagation(); nudge([id], key === ']' || key === 'ArrowRight' ? 1 : -1); return;
    }
    // Enter or Space on the card itself opens it (its checkbox and buttons keep their own keys).
    if (e.target === card && (key === 'Enter' || key === ' ') && !e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); e.stopPropagation(); S.sel = id; A.openPreview(id); }
  }, true);
  /** Alt+Up / Alt+Down: moves a card one place in the list it shows in, then says where it went. */
  function moveInList(card, dir) {
    const list = card.closest('.kb-list'); const key = list.dataset.list;
    const ids = $$('.kb-card', list).map((c) => c.dataset.card);
    const i = ids.indexOf(card.dataset.card), j = i + dir;
    const title = card.closest('.kb-col').querySelector('.kb-col-title')?.textContent || '';
    if (j < 0 || j >= ids.length) { announce(`Already ${dir < 0 ? 'first' : 'last'} in ${title}`); return; }
    const n = findNote(card.dataset.card); if (!n) return;
    pushUndo();
    reorder(activeBoard(), n, key, dir < 0 ? ids[j] : ids[j + 1] || null, ids.filter((x) => x !== n.id));
    renderAll({ preview: false });
    requestAnimationFrame(() => $(`#structured .kb-card[data-card="${CSS.escape(n.id)}"]`)?.focus());
    announce(`Moved to position ${j + 1} of ${ids.length} in ${title}`);
  }
  /** Puts note n before beforeId within the shown group `key` (shownIds: that group's cards as shown, without n). */
  function reorder(board, n, key, beforeId, shownIds) {
    const g = groupOf(key);
    if (g.kind === 'column') { setColumn(n, g.colId, beforeId, { board }); return; }
    if (g.kind === 'cal' || g.kind === 'due') return;   // dated lanes are in date order
    // Lanes for a tag or property: the order is the cards' rank (the same rank that orders each column). Take a rank between the
    // shown neighbours; where none fits (equal ranks from different columns), keep to the note's own column.
    const shown = shownIds.map((x) => findNote(x)).filter(Boolean);
    const at = beforeId ? shown.findIndex((m) => m.id === beforeId) : shown.length;
    const r = K.rankAt(shown, at < 0 ? shown.length : at);
    if (r) { n.rank = r; return; }
    const col = K.colOf(board, n);
    const next = shown.slice(at < 0 ? shown.length : at).find((m) => K.colOf(board, m) === col);
    K.placeCard(board, n, col, next ? next.id : null);
  }
  st.addEventListener('focusin', (e) => { const c = e.target.closest?.('.kb-card'); if (c) S.sel = c.dataset.card; });

  /* ------------------------------------------------------------ drag and drop (pointer events: mouse, pen, touch) */
  let drag = null;
  st.addEventListener('dragstart', (e) => { if (e.target.closest?.('.kb')) e.preventDefault(); });   // no native image/text dragging
  // A touch drag must stop the page from scrolling under the finger. Browsers decide when a touch starts whether
  // it can be cancelled, from the listeners on the element touched, so this listener cannot wait for the drag to
  // begin. It goes on the things a drag starts from (cards and column handles) each time the board is drawn, and
  // does nothing unless a drag is under way. A swipe anywhere else on the board, and in the grid and list views
  // (which share #structured), scrolls without waiting for the page.
  function holdTouch(e) { if (drag?.started) e.preventDefault(); }
  function holdTouchOn(root) { if (root) for (const el of $$('.kb-card, [data-kb-colgrip]', root)) el.addEventListener('touchmove', holdTouch, { passive: false }); }
  st.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.kb') || e.target.closest('.kb-grid') || e.button !== 0) return;
    // A second finger (a pinch) never starts another drag: it cancels a drag that has not begun yet.
    if (drag) { if (!drag.started) cancel(); return; }
    if (e.target.closest('input, button, select, textarea, label, a, video, audio')) return;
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
      const shownIds = $$('.kb-card', d.el.parentElement).map((c) => c.dataset.card).filter((x) => x !== n.id);
      const gTo = groupOf(to), gFrom = groupOf(d.from);
      if (gTo.kind !== 'column') {
        const msg = to === d.from ? '' : applyLane(n, gTo, gFrom);
        if (msg === null) { A.S.undo.pop(); toast(NO_MOVE[gTo.kind] || 'It cannot go there'); renderKanban(); return; }
        if (msg) toast(msg, true);
      } else if (to !== d.from) { const c = board.columns?.[to]; toast(`Moved to ${c ? c.title : 'Inbox'}`, true); }
      reorder(n.id && ownerBoard(n.id) || board, n, to, next?.dataset.card || null, shownIds);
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
      const to = K.stepTarget(board, n, dir);
      if (to !== undefined) { setColumn(n, to, null, { board }); changed.push(n); }   // setColumn: the Done column ticks it
    }
    if (!changed.length) { announce(dir < 0 ? 'Already in the Inbox' : 'Already in the last column'); return; }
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
  /** Moves n (and the other selected notes) to column colId of n's desk. Selected notes from other desks
      (a group canvas) go to the column with the same name on their own desk, or stay put if it has none. */
  function moveTo(n, colId) {
    const ids = S.multi.size > 1 && S.multi.has(n.id) ? [...S.multi] : [n.id];
    const from = deskOf(n);
    pushUndo();
    let moved = 0, skipped = 0;
    for (const id of ids) {
      const m = findNote(id); if (!m) continue;
      const b = deskOf(m);
      const to = K.sameColumn(from, colId, b);
      if (to === undefined) { skipped++; continue; }
      setColumn(m, to, null, { board: b }); moved++;
    }
    renderAll({ preview: false });
    const name = colId ? from.columns[colId].title : 'Inbox';
    toast(`${moved > 1 ? moved + ' notes moved' : 'Moved'} to ${name}${skipped ? ` (${skipped} left where ${skipped === 1 ? 'it was: its desk has' : 'they were: their desks have'} no “${name}” column)` : ''}`, true);
  }

  /* ------------------------------------------------------------ due date and tags dialogs (for notes and, from tasks.js, checklist items) */
  function dueDialog(n, { subtitle = '', preview = false } = {}) {
    const d = A.openDialog(`<h2>Due date</h2>${subtitle ? `<p class="muted" style="margin:-4px 0 10px">${esc(subtitle)}</p>` : ''}
      <div class="kb-dlg-row"><label>Date<input class="field" type="date" name="d" value="${esc(n.due || '')}" autofocus/></label><label>Time<input class="field" type="time" name="t" value="${esc(n.dueTime || '')}"/></label></div>
      <div class="actions"><button class="btn" value="clear">Clear</button><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div>`);
    d.addEventListener('close', () => {
      if (d.returnValue === 'cancel' || !d.returnValue) return;
      pushUndo();
      if (d.returnValue === 'clear') { delete n.due; delete n.dueTime; }
      else { const v = d.querySelector('[name=d]').value, t = d.querySelector('[name=t]').value; if (v) n.due = v; else delete n.due; if (t && v) n.dueTime = t; else delete n.dueTime; }
      renderAll(preview ? undefined : { preview: false });   // preview: also redraw Quick Look (a checklist item shown there)
    }, { once: true });
  }
  async function tagsDialog(n, { title = 'Tags', preview = false } = {}) {
    const v = await promptText(title, 'Tags, separated by commas', tags(n).join(', '), 'Save', 'e.g. home, errands');
    if (v == null) return;
    pushUndo();
    setTags(n, v);
    renderAll(preview ? undefined : { preview: false });
  }

  /** Done or not done, keeping the Done column in step (the note menu). */
  function toggleDone(n) { pushUndo(); if (n.done) delete n.done; else n.done = true; syncDone(n); renderAll({ preview: false }); }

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
    const root = e.target.closest('#ql, #maxview, #xview'); if (!root) return;
    const n = A.viewerNote(root); if (!n) return;
    const board = ownerBoard(n.id);
    pushUndo();
    if (f === 'col') { if (e.target.value === '__new') { K.ensureColumns(board); setColumn(n, K.columnsOf(board)[0].id, null, { board }); } else setColumn(n, e.target.value || null, null, { board }); }
    else if (f === 'done') { if (e.target.checked) n.done = true; else delete n.done; syncDone(n); }
    else if (f === 'due') { if (e.target.value) n.due = e.target.value; else { delete n.due; delete n.dueTime; } }
    else if (f === 'dueTime') { if (e.target.value && n.due) n.dueTime = e.target.value; else delete n.dueTime; }
    else if (f === 'tags') setTags(n, e.target.value);
    renderAll();
  });

  /* ------------------------------------------------------------ canvas: column chips on notes */
  ext.afterCanvas.push((board) => {
    if (board.isGroup || !K.hasColumns(board)) return;
    const byId = new Map(board.notes.map((x) => [x.id, x]));   // one lookup table per draw instead of a scan per note
    for (const el of $$('#notes .note')) {
      const n = byId.get(el.dataset.id); if (!n) continue;
      const c = K.colOf(board, n) ? board.columns[n.col] : null;
      const due = dueInfo(n);
      const bits = [];
      bits.push(`<button type="button" class="col-chip ${c ? '' : 'none'}" data-colchip style="--kc:${c ? colHex(c.color) : 'var(--ink-3)'}" title="${c ? 'Column: ' + esc(c.title) + ' (click to change, [ ] to step)' : 'Not in a column (click to choose)'}"><i class="kb-dot"></i>${c ? esc(c.title) : 'Inbox'}</button>`);
      if (due) bits.push(`<span class="col-chip due ${due.overdue ? 'late' : ''}">${icon('clock', 's12')}${esc(due.label)}</span>`);
      if (n.done) bits.push(`<span class="col-chip done">${icon('check', 's12')}Done</span>`);
      // The canvas may keep a note's element between draws: replace the chips, never add a second set.
      const html = `<div class="col-chips">${bits.join('')}</div>`;
      const old = el.querySelector(':scope > .col-chips');
      if (!old || el._kbChips !== html) { old?.remove(); el.insertAdjacentHTML('beforeend', html); el._kbChips = html; }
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
  ext.groupNotes = (board, notes) => {
    const gv = window.PaperDeskViews ? window.PaperDeskViews.group() : '';
    if (board.isGroup || (gv !== 'column' && gv !== 'tag') || (window.PaperDeskViews && window.PaperDeskViews.scope() === 'all')) return null;
    if (gv === 'tag') return tagGroups(board, notes);
    K.ensureColumns(board);
    return columnGroups(board, notes);
  };
  ext.searchText.push((n) => [...tags(n).map((t) => '#' + t), n.due || ''].join(' '));

  /* ------------------------------------------------------------ keyboard: K board (and back), [ ] step column */
  let lastView = 'canvas';
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || typing() || $$('dialog').some((d) => d.open) || $('#menu').classList.contains('show') || S.previewId || S.maxId) return;
    if (A.keyOf(e) === 'k') { e.preventDefault(); const cur = A.viewGroup(activeBoard().viewMode); if (cur !== 'kanban') lastView = cur; A.setViewGroup(cur === 'kanban' ? lastView : 'kanban'); return; }
    if ((e.key === '[' || e.key === ']') && (S.sel || S.multi.size)) { e.preventDefault(); nudge(S.multi.size ? [...S.multi] : [S.sel], e.key === ']' ? 1 : -1); }
  });

  // Used by: savedviews (pref, savePref), views (setColumn), app (syncDone), ai-tasks and tasks (createCard, deskOf, dialogs),
  // focus and freeboard (noteMenuItems), fences (setColumn, colHex, onColumnChanged, the shared column menu items).
  window.PaperDeskColumns = {
    pref, savePref, setColumn, syncDone, createCard, deskOf, toggleDone, columnItems, dueDialog, tagsDialog, colHex, cardHtml, laneMode, columnMenu, COLHEX,
    onColumnChanged: (f) => listeners.columnChanged.push(f),
    renameColumn: renameCol, colorItems, orderItems, deleteColumnAsk, shownCards,
  };
  renderAll();
})();
