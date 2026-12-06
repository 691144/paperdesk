(function () {
'use strict';
/* ====================================================================
   PaperDesk — standalone PWA build
   ==================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const IS_MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const MOD = IS_MAC ? '⌘' : 'Ctrl ';
// Ids are made on several devices that sync: time first (sorts by age), then 48 random bits from the crypto source.
const uid = (p) => { const r = new Uint32Array(2); crypto.getRandomValues(r); return p + '_' + Date.now().toString(36) + r[0].toString(36) + (r[1] & 0xffff).toString(36); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isPhone = () => window.matchMedia('(max-width: 719px)').matches;

const TYPES = {
  text: { label: 'Text', icon: 'type', app: 'Text editor' },
  voice: { label: 'Voice memo', icon: 'mic', app: 'Audio player' },
  hyperlink: { label: 'Link', icon: 'link', app: 'Web browser' },
  webPreview: { label: 'Web snapshot', icon: 'globe', app: 'Web browser' },
  screenClip: { label: 'Screen clip', icon: 'scissors', app: 'Image editor' },
  drawing: { label: 'Drawing', icon: 'pen', app: 'Image editor' },
  pdf: { label: 'PDF', icon: 'file', app: 'PDF viewer' },
  video: { label: 'Video', icon: 'video', app: 'Video player' },
  audio: { label: 'Audio', icon: 'music', app: 'Audio player' },
  checklist: { label: 'Checklist', icon: 'checklist', app: 'Task list' },
  alarm: { label: 'Reminder', icon: 'alarm', app: 'Clock' },
  calendar: { label: 'Event', icon: 'calendar', app: 'Calendar' },
  invitation: { label: 'Invitation', icon: 'users', app: 'Calendar' },
  emailLink: { label: 'Email', icon: 'mail', app: 'Email client' },
  bookmark: { label: 'Bookmark', icon: 'bookmark', app: 'Web browser' },
  appShortcut: { label: 'App shortcut', icon: 'zap', app: 'App launcher' },
  iconStamp: { label: 'Stamp', icon: 'stamp', app: 'Image editor' },
  fileAttachment: { label: 'File', icon: 'clip', app: 'File manager' },
};
const COMMON_TYPES = ['text', 'checklist', 'webPreview', 'drawing', 'alarm', 'calendar', 'emailLink', 'appShortcut'];
const URL_TYPES = new Set(['hyperlink', 'webPreview', 'bookmark', 'pdf', 'video', 'audio', 'emailLink', 'invitation', 'appShortcut', 'fileAttachment', 'screenClip']);
const FILE_TYPES = new Set(['pdf', 'fileAttachment', 'video', 'audio', 'voice', 'screenClip']);

const BADGES = [
  { id: 'urgent', label: 'Urgent', icon: 'alert', tone: 'red', kind: 'chip', desc: 'Critical priority' },
  { id: 'raise', label: 'Raised', icon: 'up', tone: 'amber', kind: 'chip', desc: 'Escalate or bring up at the next meeting' },
  { id: 'deadline', label: 'Deadline', icon: 'clock', tone: 'amber', kind: 'chip', desc: 'Time-sensitive' },
  { id: 'review', label: 'Review', icon: 'eye', tone: 'blue', kind: 'chip', desc: 'Needs a review' },
  { id: 'followUp', label: 'Follow up', icon: 'reply', tone: 'violet', kind: 'chip', desc: 'Follow up with someone' },
  { id: 'question', label: 'Question', icon: 'help', tone: 'gray', kind: 'chip', desc: 'Open question' },
  { id: 'verified', label: 'Verified', icon: 'check', tone: 'green', kind: 'chip', desc: 'Done or verified' },
  { id: 'flag', label: 'Flagged', icon: 'flag', tone: 'amber', kind: 'chip', desc: 'Flagged for quick filtering' },
  { id: 'significance', label: 'Significant', icon: 'sparkle', tone: 'teal', kind: 'chip', desc: 'Key milestone or high value' },
  { id: 'star', label: 'Star', icon: 'star', tone: 'amber', kind: 'marker', desc: 'Favourite idea' },
  { id: 'pin', label: 'Pin', icon: 'pin', tone: 'gray', kind: 'marker', desc: 'Locks the note in place' },
  { id: 'circle', label: 'Circle', icon: 'ring', tone: 'red', kind: 'annotation', desc: 'Hand-drawn ring around the note' },
];
const B = Object.fromEntries(BADGES.map((b) => [b.id, b]));

/* ------------------------------------------------------------------
   Badges are views of the note's real fields, so a label is stored once:
     Urgent   = priority "high"        Verified = done
     the other chips are built-in tags (they keep their icon and colour)
     Star, Pin and Circle are flags kept in n.badges
   `deadline` is the tag "deadline" (the due date itself is n.due).
   ------------------------------------------------------------------ */
const BADGE_TAGS = { raise: 'raised', deadline: 'deadline', review: 'review', followUp: 'follow-up', question: 'question', flag: 'flagged', significance: 'significant' };
const TAG_BADGES = Object.fromEntries(Object.entries(BADGE_TAGS).map(([b, t]) => [t, b]));
const sameTag = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const hasTagNamed = (n, t) => Array.isArray(n.tags) && n.tags.some((x) => sameTag(x, t));
function hasBadge(n, id) {
  if (id === 'urgent') return n.priority === 'high';
  if (id === 'verified') return !!n.done;
  if (BADGE_TAGS[id]) return hasTagNamed(n, BADGE_TAGS[id]);
  return (n.badges || []).includes(id);
}
/** Badge ids that show on the note: flags in the order they were added, then the chips. */
const badgesOf = (n) => [...(n.badges || []), ...BADGES.filter((b) => b.kind === 'chip' && hasBadge(n, b.id)).map((b) => b.id)];
/** The chip badges to draw. Cards that already show priority and done state leave those two out. */
const chipsOf = (n, { card = false } = {}) => BADGES.filter((b) => b.kind === 'chip' && !(card && (b.id === 'urgent' || b.id === 'verified')) && hasBadge(n, b.id)).map((b) => b.id);
/** Tags that are not one of the built-in label tags (those draw as chips). */
const plainTags = (n) => (Array.isArray(n.tags) ? n.tags : []).filter((t) => !TAG_BADGES[String(t).trim().toLowerCase()]);
function setBadge(n, id, on) {
  if (id === 'urgent') { if (on) n.priority = 'high'; else if (n.priority === 'high') delete n.priority; }
  else if (id === 'verified') { if (on) n.done = true; else delete n.done; }
  else if (BADGE_TAGS[id]) {
    const t = BADGE_TAGS[id], rest = (n.tags || []).filter((x) => !sameTag(x, t));
    const next = on ? [...rest, t] : rest;
    if (next.length) n.tags = next; else delete n.tags;
  } else {
    const rest = (n.badges || []).filter((b) => b !== id);
    n.badges = on ? [...rest, id] : rest;
  }
}
/* ------------------------------------------------------------------
   One date model: n.due / n.dueTime. Calendar, invitation and reminder notes keep their own meta
   fields for their editors (meta.date/time, meta.dateIso/time24); this keeps the two in step, so the
   agenda, search, planning and Send see every dated note and rescheduling one anywhere moves it everywhere.
   meta.dueMirror remembers what was last copied, to tell which side was edited.
   ------------------------------------------------------------------ */
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/, TIME_RE = /^\d{1,2}:\d{2}$/;
const hhmm = (t) => (TIME_RE.test(t || '') ? t.padStart(5, '0') : '');
function reconcileDue(n) {
  if (n.type !== 'alarm' && n.type !== 'calendar' && n.type !== 'invitation') return;
  const m = n.meta || (n.meta = {});
  const [dk, tk] = n.type === 'alarm' ? ['dateIso', 'time24'] : ['date', 'time'];
  const cur = `${DATE_RE.test(n.due || '') ? n.due : ''} ${DATE_RE.test(n.due || '') ? hhmm(n.dueTime) : ''}`.trim();
  const mine = `${DATE_RE.test(m[dk] || '') ? m[dk] : ''} ${hhmm(m[tk])}`.trim();
  const mirror = m.dueMirror || '';
  if (cur !== mirror) {                       // due was changed elsewhere (agenda, board, planning): the note's own fields follow
    if (cur) {
      const [d, t] = cur.split(' ');
      m[dk] = d; if (t) m[tk] = t;
      if (n.type === 'alarm') m.alarmTime = `${d} ${hhmm(m[tk]) || ''}`.trim();
    } else delete m[dk];
    m.dueMirror = cur;
  } else if (mine !== mirror) {               // the note's editor changed its own fields: due follows
    if (DATE_RE.test(m[dk] || '')) { n.due = m[dk]; if (hhmm(m[tk])) n.dueTime = hhmm(m[tk]); else delete n.dueTime; }
    else { delete n.due; delete n.dueTime; }
    m.dueMirror = `${n.due || ''} ${n.due ? hhmm(n.dueTime) : ''}`.trim();
  }
}
/** A small letter icon for a site, drawn here: asking a favicon service would tell it every site you save. */
/**
 * An address that may go into src or href: web pages, blob: addresses made on this device, and stored file data
 * of an allowed kind (dataKinds is a pattern for the type after "data:", for example /^image\//). Anything else,
 * such as javascript: or a data: page, gives ''.
 */
function safeUrl(u, dataKinds = null) {
  const s = String(u ?? '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^blob:/i.test(s)) {
    // A stored file keeps the type it had as a data URL: the same kind check applies, so a web page saved as a "picture" is not shown.
    const id = urlId.get(s);
    return id && dataKinds && !dataKinds.test(String(fileBlob.get(id)?.type || '').toLowerCase()) ? '' : s;
  }
  const m = /^data:([^;,]*)[;,]/i.exec(s);
  if (m && dataKinds && dataKinds.test(m[1].toLowerCase())) return s;
  return '';
}
/** A file name made from a title, letters of any language kept (Greek titles too). */
const fileSlug = (title, fallback = 'paperdesk') => String(title || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || fallback;
function faviconOf(domain) {
  const d = String(domain || '').replace(/^www\./i, '');
  const letter = (d[0] || '?').toUpperCase().replace(/[&<>"']/g, '?');
  let h = 0; for (const c of d) h = (h * 31 + c.charCodeAt(0)) | 0;
  const fill = ['#2D55D9', '#0B7342', '#C2410C', '#7C3AED', '#C0267A', '#B7791F', '#6B665C'][Math.abs(h) % 7];
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="${fill}"/><text x="16" y="23" font-size="19" font-weight="700" text-anchor="middle" fill="#fff" font-family="system-ui,sans-serif">${letter}</text></svg>`);
}
/** Old notes (and notes from a device that has not updated yet) carry chip badges: move them onto the real fields. Safe to run again. */
function migrateBadges(n) {
  if (!Array.isArray(n.badges)) return;
  const keep = [];
  for (const b of n.badges) { if (B[b]?.kind === 'chip') setBadge(n, b, true); else keep.push(b); }
  n.badges = keep;
}

const INKS = [['#1C1B18', 'Ink'], ['#B42318', 'Red'], ['#2D55D9', 'Blue'], ['#0B7342', 'Green'], ['#C2410C', 'Orange']];

/* ------------------------------------------------------------------
   Seed workspace (mirrors the Flutter sample)
   ------------------------------------------------------------------ */
function seed() {
  const now = Date.now();
  const n = (o) => Object.assign({ badges: [], tasks: [], meta: {}, scribbles: [], body: '', url: '', createdAt: now }, o);
  return [
    {
      id: 'board_main_desk', title: 'Main desk', viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [],
      notes: [
        n({ id: 'n_welcome_text', type: 'text', title: 'PaperDesk thought-dumping board', body: 'Double-click anywhere on the paper to start writing. Move, resize, scribble or link notes — no boxes in the way. Drop a badge from the toolbar onto any note.', x: 56, y: 48, w: 280, h: 176, badges: ['star', 'pin'], scribbles: [{ color: '#B42318', width: 2.5, points: [[12, 58], [95, 56], [170, 59], [232, 55]] }] }),
        n({ id: 'n_web_preview', type: 'webPreview', title: 'A web page to keep an eye on', body: 'Paste any address. Open the page from here, or show it live on the card.', url: 'https://news.ycombinator.com', x: 446, y: 40, w: 270, h: 240, badges: ['review', 'significance'] }),
        n({ id: 'n_checklist', type: 'checklist', title: 'Launch day action items', x: 826, y: 48, w: 260, h: 212, badges: ['urgent', 'deadline'], tasks: [{ title: 'Install PaperDesk as an app', done: false }, { title: 'Drop a file onto the desk', done: false }, { title: 'Link two notes into a group', done: false }, { title: 'Try a reminder', done: false }] }),
        n({ id: 'n_email_link', type: 'emailLink', title: 'Email to write', body: 'Add an address from the note menu; Open starts the email in your mail app.', x: 1206, y: 48, w: 250, h: 176, badges: ['flag', 'followUp'] }),
        n({ id: 'n_voice_memo', type: 'voice', title: 'Voice memo', body: 'Press record to speak a thought; it is kept on this device.', x: 56, y: 340, w: 280, h: 184, badges: ['followUp'] }),
        n({ id: 'n_pdf_doc', type: 'pdf', title: 'A PDF to read', body: 'Drop a PDF onto the desk and it opens right here.', x: 446, y: 332, w: 270, h: 232, badges: ['review'] }),
        n({ id: 'n_video_clip', type: 'video', title: 'A video', body: 'Drop a video file onto the desk to play it on its card.', x: 826, y: 332, w: 260, h: 248, badges: ['raise'] }),
        n({ id: 'n_calendar_inv', type: 'invitation', title: 'A meeting', body: 'Set the time and the meeting link from the note menu, then answer Yes, Maybe or No.', x: 1206, y: 340, w: 250, h: 176, badges: ['circle'] }),
        n({ id: 'n_screen_clip', type: 'screenClip', title: 'Screen snip', body: 'Choose Snip again to pick a window or screen and keep the part you drag over.', x: 56, y: 640, w: 280, h: 208, badges: ['star'] }),
        n({ id: 'n_audio_music', type: 'audio', title: 'Music or a recording', body: 'Drop an audio file onto the desk to play it here.', x: 446, y: 640, w: 270, h: 150 }),
        n({ id: 'n_alarm_reminder', type: 'alarm', title: 'A reminder', body: 'Set a time; PaperDesk rings and shows a notification while it is open.', x: 826, y: 640, w: 260, h: 136, badges: ['deadline'], meta: { armed: false } }),
        n({ id: 'n_app_shortcut', type: 'appShortcut', title: 'App shortcut', body: 'Give it an app address (vscode:, notion:, obsidian:, slack:) to open that app from the desk.', x: 1206, y: 640, w: 250, h: 144 }),
        n({ id: 'n_free_drawing', type: 'drawing', title: 'Mind-map sketch', body: 'Freehand sketch on the paper', x: 56, y: 920, w: 280, h: 176, scribbles: [{ color: '#2D55D9', width: 3, points: [[25, 100], [75, 70], [135, 100], [80, 135], [25, 100]] }, { color: '#B42318', width: 3, points: [[135, 100], [215, 100], [195, 82], [215, 100], [195, 118]] }] }),
        n({ id: 'n_calendar_entry', type: 'calendar', title: 'A date to remember', body: 'Pick the day from the note menu; it shows in Agenda and can be saved to your calendar.', x: 446, y: 920, w: 270, h: 136 }),
        n({ id: 'n_bookmark_item', type: 'bookmark', title: 'Desktop metaphor', body: 'Why a desk with papers on it is a good place to think', url: 'https://en.wikipedia.org/wiki/Desktop_metaphor', x: 826, y: 920, w: 260, h: 144 }),
        n({ id: 'n_hyperlink', type: 'hyperlink', title: 'Markdown guide', body: 'Text notes and Focus mode understand Markdown', url: 'https://www.markdownguide.org/basic-syntax/', x: 1206, y: 920, w: 250, h: 144, badges: ['significance'] }),
      ],
      links: [
        { id: 'lnk_1', src: 'n_web_preview', dst: 'n_checklist', group: 'Getting started', label: 'then' },
        { id: 'lnk_2', src: 'n_checklist', dst: 'n_email_link', group: 'Getting started', label: 'tell someone' },
        { id: 'lnk_3', src: 'n_checklist', dst: 'n_alarm_reminder', group: 'Getting started', label: 'remind me' },
        { id: 'lnk_4', src: 'n_voice_memo', dst: 'n_pdf_doc', group: 'Reading', label: 'notes on' },
        { id: 'lnk_5', src: 'n_pdf_doc', dst: 'n_video_clip', group: 'Reading', label: 'see also' },
      ],
    },
    {
      id: 'board_scratchpad', title: 'Side scratchpad', viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [], links: [],
      notes: [
        n({ id: 'n_scratch_1', type: 'text', title: 'Offload ideas here', body: 'Move any note between desks from its action bar, or link notes into named groups.', x: 64, y: 64, w: 300, h: 160, badges: ['pin'] }),
        n({ id: 'n_scratch_file', type: 'fileAttachment', title: 'Any file', body: 'Drop a spreadsheet, document or any file up to 25 MB; it is kept with the desk.', x: 440, y: 64, w: 270, h: 176, badges: ['significance'] }),
        n({ id: 'n_scratch_icon', type: 'iconStamp', title: 'Breakthrough', body: 'Sticker on the paper', x: 64, y: 280, w: 220, h: 150, badges: ['star'] }),
      ],
    },
  ];
}

/* ------------------------------------------------------------------
   State & persistence
   ------------------------------------------------------------------ */
/* ------------------------------------------------------------------
   normalizeBoards: the one place that makes loaded, restored, imported and synced data safe to draw.
   Notes and desks come from files and other devices, and their values end up in HTML attributes and
   styles: ids, colours and numbers are forced into their expected shapes, and missing lists are added,
   so a bad file cannot inject markup or crash every redraw.
   ------------------------------------------------------------------ */
const SAFE_NAME = /^[A-Za-z0-9_-]{1,24}$/;
const SAFE_HEX = /^#[0-9a-fA-F]{3,8}$/;
function normalizeBoards(boards) {
  const num = (v, d) => (Number.isFinite(+v) && v !== '' && v !== null && typeof v !== 'boolean' ? +v : d);
  const safeId = (v) => String(v ?? '').replace(/[^A-Za-z0-9_:.~-]/g, '_').slice(0, 80);
  const ink = (c) => (typeof c === 'string' && (SAFE_HEX.test(c) || SAFE_NAME.test(c)) ? c : '#1C1B18');
  const strokes = (list) => (Array.isArray(list) ? list : []).filter((st) => st && Array.isArray(st.points)).map((st) => {
    st.color = ink(st.color); st.width = Math.min(60, Math.max(0.5, num(st.width, 2.5)));
    return st;
  });
  for (const b of boards) {
    b.id = safeId(b.id) || uid('board');
    if (typeof b.title !== 'string') b.title = String(b.title ?? 'Desk');
    b.zoom = num(b.zoom, 1) || 1; b.panX = num(b.panX, 0); b.panY = num(b.panY, 0);
    if (!Array.isArray(b.notes)) b.notes = [];
    if (!Array.isArray(b.links)) b.links = [];
    b.strokes = strokes(b.strokes);
    if (b.groupInk && typeof b.groupInk === 'object' && !Array.isArray(b.groupInk)) { for (const k of Object.keys(b.groupInk)) b.groupInk[k] = strokes(b.groupInk[k]); }
    else delete b.groupInk;
    if (b.columns && typeof b.columns === 'object') for (const id of Object.keys(b.columns)) {
      const c = b.columns[id];
      if (!c || typeof c !== 'object') { delete b.columns[id]; continue; }
      if (typeof c.color !== 'string' || !SAFE_NAME.test(c.color)) c.color = 'gray';
    }
    for (const n of b.notes) {
      n.id = safeId(n.id) || uid('n');
      for (const k of ['title', 'body', 'url']) if (typeof n[k] !== 'string') n[k] = n[k] == null ? '' : String(n[k]);
      if (!Array.isArray(n.badges)) n.badges = [];
      migrateBadges(n);
      if (!Array.isArray(n.tasks)) n.tasks = [];
      if (!n.meta || typeof n.meta !== 'object' || Array.isArray(n.meta)) n.meta = {};
      n.scribbles = strokes(n.scribbles);
      n.x = num(n.x, 0); n.y = num(n.y, 0); n.w = Math.max(60, num(n.w, 260)); n.h = Math.max(40, num(n.h, 150));
      if (n.color != null && (typeof n.color !== 'string' || !SAFE_NAME.test(n.color))) delete n.color;
      if (n.col != null && typeof n.col !== 'string') delete n.col;
      delete n.recording; delete n.playing;   // a recording or playback never survives a reload
    }
    for (const l of b.links) { l.id = safeId(l.id) || uid('l'); l.src = safeId(l.src); l.dst = safeId(l.dst); }
  }
  return boards;
}

/* ------------------------------------------------------------------
   Big files (pictures, PDFs, voice memos) are data URLs inside notes. Everything that copies the
   workspace (an undo step, a save) swaps each one for a short marker and keeps a single shared copy
   of the data: undo steps stay small and a save writes each file to the database only once.
   ------------------------------------------------------------------ */
const FILE_MIN = 2048, FILE_MARK = '\u0001', FILE_KEY = 'pd.file.';
const PF = window.PDFiles;
// A file lives in the database as a Blob and in notes as a short blob: address. Text (data URL) form is made only when
// something needs it (sync, a backup file, an attachment), and when there is no database (private mode) files stay text.
const fileUrl = new Map();    // id -> blob: address
const urlId = new Map();      // blob: address -> id
const fileBlob = new Map();   // id -> Blob
const fileHead = new Map();   // id -> start of the original data URL, kept for an exact round trip
const fileStr = new Map();    // id -> data URL (only where Blobs cannot be stored)
const fileIds = new Map();    // data URL -> id
const useBlobs = () => !!PF && window.PDStore?.status?.().mode === 'idb';
const isDataFile = (v) => typeof v === 'string' && v.length >= FILE_MIN && v.startsWith('data:');
const isFileData = (v) => isDataFile(v) || (typeof v === 'string' && urlId.has(v));
function registerBlob(id, blob) {
  let u = fileUrl.get(id);
  if (!u) { u = URL.createObjectURL(blob); fileUrl.set(id, u); urlId.set(u, id); }
  fileBlob.set(id, blob);
  return u;
}
function idOfData(str) {
  let id = fileIds.get(str);
  if (!id) {
    let h1 = 0x811c9dc5, h2 = 5381;
    for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (Math.imul(h2, 33) + c) | 0; }
    id = (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + str.length.toString(36);
    fileIds.set(str, id);
  }
  return id;
}
/** The id of a file, whether notes hold it as text or as a blob: address; it is made a Blob here the first time. */
function fileIdOf(str) {
  if (urlId.has(str)) return urlId.get(str);
  const id = idOfData(str);
  if (useBlobs()) { if (!fileUrl.has(id)) { fileHead.set(id, (PF.parseDataUrl(str) || {}).head || ''); registerBlob(id, PF.dataUrlToBlob(str)); } }
  else fileStr.set(id, str);
  return id;
}
/** What a note shows for a stored file: its blob: address (or its text, when it cannot be a Blob). */
function fileById(id) {
  if (fileUrl.has(id)) return fileUrl.get(id);
  if (fileStr.has(id)) return fileStr.get(id);
  const v = window.PDStore?.get(FILE_KEY + id);
  if (typeof Blob === 'function' && v instanceof Blob) return registerBlob(id, v);
  if (typeof v !== 'string') return '';
  if (useBlobs()) {   // saved by an older version as text: it becomes a Blob now, and is stored as one
    const u = registerBlob(id, PF.dataUrlToBlob(v)); fileHead.set(id, (PF.parseDataUrl(v) || {}).head || '');
    window.PDStore.set(FILE_KEY + id, fileBlob.get(id));
    return u;
  }
  fileIds.set(v, id); fileStr.set(id, v);
  return v;
}
/** Swaps data URLs held by notes for their blob: addresses, in place (called when saving). */
function adoptFiles(o) {
  if (!o || typeof o !== 'object') return;
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') { if (isDataFile(v)) { const id = fileIdOf(v); if (fileUrl.has(id)) o[k] = fileUrl.get(id); } }
    else adoptFiles(v);
  }
}
/** The text form (data URL) of a file address; anything else comes back as it is. */
async function fileDataUrl(u) {
  const id = typeof u === 'string' ? urlId.get(u) : null;
  if (!id) return u;
  return PF.blobToDataUrl(fileBlob.get(id) || await (await fetch(u)).blob(), fileHead.get(id));
}
/** A copy of boards (or anything made of plain values) with every file address turned into its data URL. */
async function inlineFiles(value) {
  const map = new Map();
  const find = (o) => { if (!o || typeof o !== 'object') return; for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string') { if (urlId.has(v)) map.set(v, null); } else find(v); } };
  find(value);
  for (const u of map.keys()) map.set(u, await fileDataUrl(u));
  return JSON.parse(JSON.stringify(value, (k, v) => (typeof v === 'string' && map.has(v) ? map.get(v) : v)));
}
/** JSON.stringify replacer: files become markers; `used` collects their ids. */
const packFiles = (used) => (k, v) => { if (k === 'blobUrl') return undefined; if (!isFileData(v)) return v; const id = fileIdOf(v); used?.add(id); return FILE_MARK + id; };
const unpackFiles = (k, v) => (typeof v === 'string' && v.charCodeAt(0) === 1 ? fileById(v.slice(1)) : v);
function unpackInPlace(o) {
  if (!o || typeof o !== 'object') return o;
  for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string') { if (v.charCodeAt(0) === 1) o[k] = fileById(v.slice(1)); } else unpackInPlace(v); }
  return o;
}
const snapshot = () => JSON.stringify(S.boards, packFiles());
const persistedFiles = new Set((window.PDStore?.keys?.(FILE_KEY) || []).map((k) => k.slice(FILE_KEY.length)));
let lastWritten = null;

const STORE_KEY = 'paperdesk_workspace_v2';
// The workspace lives in IndexedDB through PDStore (boot.js); localStorage is the fallback.
function loadStore() {
  if (window.PDStore) return window.PDStore.get(STORE_KEY);
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch { return null; }
}
const stored = loadStore();
if (stored) unpackInPlace(stored);
if (stored?.boards) normalizeBoards(stored.boards);
// blob: addresses die with the page that made them; the stored file data (dataUrl) is what survives a reload.
for (const b of stored?.boards || []) for (const n of b.notes || []) if (n.meta?.blobUrl) delete n.meta.blobUrl;
const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;

const S = {
  boards: stored?.boards?.length ? stored.boards : normalizeBoards(seed()),
  activeId: stored?.activeId || 'board_main_desk',
  groupViews: {},
  tool: 'select', drawMode: 'draw', ink: stored?.ink || '#B42318',
  pen: Object.assign({ kind: 'pen', shape: 'rect', size: 'm', hl: '#FFD84D', fill: false, erase: 'ink', eraseSize: 'm' }, stored?.pen || {}),
  sel: null, multi: new Set(), previewId: null, maxId: null, qlInfo: stored?.qlInfo ?? window.innerWidth >= 1100, editingId: null,
  pendingLink: null, linkGroup: stored?.linkGroup || 'Getting started',
  search: '', badgeFilter: null, typeFilter: null,
  trayOpen: false, showMap: stored?.showMap ?? true,
  theme: stored?.theme || (prefersDark ? 'dark' : 'light'),
  undo: [], redo: [], undoKey: null, undoAt: 0,
};
if (!S.boards.some((b) => b.id === S.activeId) && !String(S.activeId).startsWith('group:')) S.activeId = S.boards[0].id;

/* Extension points for kanban.js, fences.js and other add-ons (each a list of functions). */
const ext = {
  beforeCanvas: [],    // (board) before the canvas is drawn (may move notes)
  afterCanvas: [],     // (board, visibleNotes) after the canvas is drawn
  notesDropped: [],    // (notes, board) after notes were dragged or resized on the canvas
  noteAdded: [],       // (note, board) right after a note is created, before drawing
  filters: [],         // (note) => false hides a note in every view
  searchText: [],      // (note) => extra text that search should find
  structuredHead: [],  // (board) => extra controls for the grid/list header (HTML)
  groupNotes: null,    // (board, notes) => [{key, title, color, notes}] to show grid/list in sections, or null
};
let saveTimer = 0;
function writeNow() {
  clearTimeout(saveTimer); saveTimer = 0;
  const data = {
    boards: S.boards, activeId: S.activeId, theme: S.theme, showMap: S.showMap, linkGroup: S.linkGroup, ink: S.ink, pen: S.pen, qlInfo: S.qlInfo,
  };
  if (window.PDStore) {
    const used = new Set();
    if (useBlobs()) adoptFiles(S.boards);   // pictures and recordings just added become Blobs
    const text = JSON.stringify(data, packFiles(used));
    if (text === lastWritten) return;          // nothing changed (a redraw that only selected or looked at something)
    lastWritten = text;
    // Files go to their own records, once; records nothing refers to any more are dropped. One batch, so never half-saved.
    const newFiles = {};
    for (const id of used) if (!persistedFiles.has(id)) { const val = fileBlob.get(id) ?? fileStr.get(id); window.PDStore.set(FILE_KEY + id, val); persistedFiles.add(id); newFiles[id] = val; }
    for (const id of [...persistedFiles]) if (!used.has(id)) { window.PDStore.set(FILE_KEY + id, null); persistedFiles.delete(id); }
    window.PDStore.set(STORE_KEY, JSON.parse(text));
    tellOtherWindows(newFiles);
  } else {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); }
    catch { saveFailed('This device ran out of room for notes. Recent changes are not saved here.'); }
  }
  window.PaperDeskApp?.onSaved?.();
  document.dispatchEvent(new Event('pd:saved'));
}
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(writeNow, 250); }

/* Two windows of the app on one device share one saved workspace. Each tells the others what it saved, and they
   take it over, so neither overwrites the other's notes with an older copy. Zoom, the open desk, theme and tools
   stay per window. Sync runs in one window only (sync.js), and the others follow it through this channel. */
const winChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('paperdesk-workspace') : null;
function tellOtherWindows(files) {
  try { winChannel?.postMessage({ boards: snapshot(), files }); } catch { /* a closed channel: nothing to tell */ }
}
winChannel?.addEventListener('message', (e) => {
  const { boards, files } = e.data || {};
  if (typeof boards !== 'string') return;
  for (const [id, str] of Object.entries(files || {})) {
    if (typeof Blob === 'function' && str instanceof Blob) registerBlob(id, str);
    else if (typeof str === 'string') { fileIds.set(str, id); fileStr.set(id, str); }
    else continue;
    persistedFiles.add(id);   // the other window already stored it
  }
  if (boards === snapshot()) return;
  clearTimeout(saveTimer); saveTimer = 0;
  if (!replaceBoards(JSON.parse(boards, unpackFiles))) return;
  S.undo = []; S.redo = [];   // older steps would undo the other window's changes
  S.undoKey = null;
  // What this window would write now is what is already saved: remember it, so it is not written back.
  lastWritten = JSON.stringify({ boards: S.boards, activeId: S.activeId, theme: S.theme, showMap: S.showMap, linkGroup: S.linkGroup, ink: S.ink, pen: S.pen, qlInfo: S.qlInfo }, packFiles(new Set()));
  renderAll();
  // The window that syncs hears about the change as if it had saved it itself, so it is shared with other devices.
  window.PaperDeskApp?.onSaved?.();
  document.dispatchEvent(new Event('pd:saved'));
});
/** Writes pending changes now (page hidden, sync about to record its base). */
async function flushSave() {
  if (saveTimer) writeNow();
  await window.PDStore?.flush?.();
}
addEventListener('pagehide', () => { if (saveTimer) writeNow(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && saveTimer) writeNow(); });

/* A banner that stays until saving works again: losing changes silently is the worst outcome. */
function saveFailed(msg) {
  let el = document.getElementById('save-warn');
  if (!msg) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('div'); el.id = 'save-warn'; el.setAttribute('role', 'alert');
    el.innerHTML = '<span></span><button type="button" class="btn">Files &amp; backup</button>';
    el.querySelector('button').addEventListener('click', () => window.PaperDeskFeatures?.backupDialog?.());
    document.body.appendChild(el);
  }
  el.querySelector('span').textContent = msg;
}
if (window.PDStore) window.PDStore.onStatus((st) => saveFailed(st.failed
  ? `Changes are not being saved on this device (${st.failed}). Free up space or export a backup.` : ''));

function pushUndo(key) {
  const now = Date.now();
  if (key && key === S.undoKey && now - S.undoAt < 2000) { S.undoAt = now; return; }
  S.undoKey = key || null; S.undoAt = now;
  const snap = snapshot();
  if (snap === S.undo[S.undo.length - 1]) return;     // nothing changed since the last step
  S.undo.push(snap);
  if (S.undo.length > 60) S.undo.shift();
  S.redo = [];
}
/**
 * The one way to put a whole new set of desks in place (undo and redo, opening a desk file, a sync from another
 * device). It checks and repairs the desks, keeps each desk's zoom and scroll where the same desk was open, picks a
 * desk that exists, and forgets selections of notes that are gone. It does not draw or save: the caller does that.
 * opts.activeId: the desk to show, when it exists. opts.keepViews (default true): keep zoom and scroll.
 */
function replaceBoards(boards, { activeId = null, keepViews = true } = {}) {
  if (!Array.isArray(boards) || !boards.length) return false;
  const views = keepViews ? Object.fromEntries(S.boards.map((b) => [b.id, b])) : {};
  S.boards = normalizeBoards(boards);
  for (const b of S.boards) { const v = views[b.id]; if (v) { b.zoom = v.zoom; b.panX = v.panX; b.panY = v.panY; } }
  groupCache = null;
  if (activeId && (S.boards.some((b) => b.id === activeId) || String(activeId).startsWith('group:'))) S.activeId = activeId;
  if (!S.boards.some((b) => b.id === S.activeId) && !groupTabs().some((g) => g.id === S.activeId)) S.activeId = S.boards[0].id;
  if (S.sel && !findNote(S.sel)) S.sel = null;
  for (const id of [...S.multi]) if (!findNote(id)) S.multi.delete(id);
  if (S.multi.size < 2) S.multi.clear();
  if (S.previewId && !findNote(S.previewId)) S.previewId = null;
  if (S.maxId && !findNote(S.maxId)) S.maxId = null;
  if (S.editingId && !findNote(S.editingId)) S.editingId = null;
  return true;
}
function restore(raw) { replaceBoards(JSON.parse(raw, unpackFiles)); }
function undo() { if (!S.undo.length) return; S.redo.push(snapshot()); restore(S.undo.pop()); S.undoKey = null; renderAll(); }
function redo() { if (!S.redo.length) return; S.undo.push(snapshot()); restore(S.redo.pop()); S.undoKey = null; renderAll(); }

/* ------------------------------------------------------------------
   Model helpers
   ------------------------------------------------------------------ */
function groupNames() {
  const set = new Set();
  for (const b of S.boards) for (const l of b.links) if (l.group && l.group.trim()) set.add(l.group.trim());
  return [...set];
}
// A group's colour comes from its name, so it does not change when another group is added or removed.
const groupIndex = (name) => { let h = 0; for (const c of (name || '').trim().toLowerCase()) h = (Math.imul(h, 31) + c.codePointAt(0)) | 0; return Math.abs(h); };
const gVars = (name) => { const i = groupIndex(name) % 6; return `--gc: var(--g${i}); --gsoft: var(--g${i}-soft);`; };
const gColor = (name) => `var(--g${groupIndex(name) % 6})`;

let groupCache = null;
/** Group canvases: every note joined by links of one group name, from any desk. Cached until the current task ends. */
function groupTabs() {
  if (groupCache) return groupCache;
  const map = new Map();
  const byId = {};
  for (const b of S.boards) for (const n of b.notes) byId[n.id] = n;
  for (const b of S.boards) {
    for (const l of b.links) {
      const g = (l.group || '').trim();
      if (!g) continue;
      const s = byId[l.src], d = byId[l.dst];
      if (!s || !d) continue;
      if (!map.has(g)) map.set(g, { notes: new Map(), links: [], desks: new Set() });
      const e = map.get(g);
      e.notes.set(s.id, s); e.notes.set(d.id, d); e.links.push(l); e.desks.add(b.title);
    }
  }
  groupCache = [...map.entries()].map(([name, e]) => {
    const id = 'group:' + name;
    const v = S.groupViews[id] || (S.groupViews[id] = { zoom: 1, panX: 0, panY: 0, fresh: true });
    const notes = [...e.notes.values()];
    // Ink drawn on a group canvas is kept on the desk of the group's first note (board.groupInk[name]),
    // so it is saved, synced and undone like any other ink.
    const home = () => ownerBoard(notes[0]?.id) || S.boards[0];
    return {
      id, title: name, isGroup: true, groupName: name, notes, links: e.links, desks: [...e.desks], viewMode: v.viewMode || 'freeform', view: v,
      get strokes() { return home().groupInk?.[name] || []; },
      set strokes(list) { const h = home(); h.groupInk = h.groupInk || {}; if (Array.isArray(list)) h.groupInk[name] = list; else delete h.groupInk[name]; },
    };
  });
  queueMicrotask(() => { groupCache = null; });
  return groupCache;
}
function activeBoard() {
  if (String(S.activeId).startsWith('group:')) {
    const g = groupTabs().find((t) => t.id === S.activeId);
    if (g) return g;
    S.activeId = S.boards[0].id;
  }
  return S.boards.find((b) => b.id === S.activeId) || S.boards[0];
}
const viewOf = (board) => (board.isGroup ? board.view : board);
// On a group canvas a new note goes on the same desk as the group's first note, so the link that ties it in can find both ends.
const homeBoard = () => { const b = activeBoard(); return b.isGroup ? (ownerBoard(b.notes[0]?.id) || S.boards[0]) : b; };
function findNote(id) { for (const b of S.boards) { const n = b.notes.find((x) => x.id === id); if (n) return n; } return null; }
function ownerBoard(id) { return S.boards.find((b) => b.notes.some((n) => n.id === id)); }
function linksFor(id) { const out = []; for (const b of S.boards) for (const l of b.links) if (l.src === id || l.dst === id) out.push(l); return out; }
function visibleNotes(board = activeBoard()) {
  const sp = ext.parseSearch ? ext.parseSearch(S.search) : null; const q = (sp ? sp.text : S.search).trim().toLowerCase();
  return board.notes.filter((n) => {
    if (S.badgeFilter && !hasBadge(n, S.badgeFilter)) return false;
    if (S.typeFilter && n.type !== S.typeFilter) return false;
    if (sp && sp.test && !sp.test(n, board)) return false;
    for (const f of ext.filters) if (f(n, board) === false) return false;
    if (!q) return true;
    return [n.title, n.body, TYPES[n.type]?.label || '', ...n.tasks.map((t) => t.title), ...badgesOf(n).map((b) => B[b]?.label || ''), ...ext.searchText.map((f) => f(n) || '')].join(' ').toLowerCase().includes(q);
  });
}

/**
 * The one shape of a new note: every field a note needs, with o on top. It is not placed on any desk.
 * Without x/y it sits at the middle of the view. Used by addNote, Kanban cards, task cards and the importer.
 */
function newNote(o = {}) {
  const c = (o.x == null || o.y == null) ? viewCenter() : { x: 0, y: 0 };
  return Object.assign({
    id: uid('n'), type: 'text', title: '', body: '', url: '', badges: [], tasks: [], meta: {}, scribbles: [],
    x: Math.round(c.x - 130), y: Math.round(c.y - 80), w: 260, h: 150, createdAt: Date.now(),
  }, o);
}
function addNote(o, { edit = false, undo = true } = {}) {
  if (undo) pushUndo();
  const board = homeBoard();
  const note = newNote(o);
  note.x = Math.round(note.x); note.y = Math.round(note.y);
  migrateBadges(note);
  Object.assign(note, freeSpot(board.notes, note));
  board.notes.push(note);
  for (const f of ext.noteAdded) f(note, board);
  const act = activeBoard();
  if (act.isGroup && act.notes.length) {
    board.links.push({ id: uid('l'), src: act.notes[0].id, dst: note.id, group: act.groupName, label: 'added to group' });
  }
  S.sel = note.id;
  if (edit) S.editingId = note.id;
  renderAll();
  if (activeBoard().viewMode === 'freeform') requestAnimationFrame(() => reveal(note));
  else toast(`Added to ${board.title}`, true);
  return note;
}
/** Nearest position around (x, y) where a note of this size overlaps nothing. */
function freeSpot(notes, { x, y, w, h }) {
  const gap = 24;
  const hits = (px, py) => notes.some((n) => px < n.x + n.w + gap && px + w + gap > n.x && py < n.y + n.h + gap && py + h + gap > n.y);
  if (!hits(x, y)) return { x, y };
  for (let r = 1; r < 40; r++) {
    for (let i = -r; i <= r; i++) {
      for (const [dx, dy] of [[i, -r], [i, r], [-r, i], [r, i]]) {
        const px = x + dx * 48, py = y + dy * 48;
        if (!hits(px, py)) return { x: Math.round(px / 8) * 8, y: Math.round(py / 8) * 8 };
      }
    }
  }
  return { x, y };
}

/**
 * Moves a note to another desk. Its links stay (a link may join notes on two desks, and group canvases show them
 * together), its Kanban column goes with it when the other desk has one of the same name, and it lands where it
 * overlaps nothing.
 */
function moveNoteToDesk(n, dest) {
  const owner = ownerBoard(n.id);
  if (!owner || !dest || owner === dest) return;
  pushUndo();
  owner.notes = owner.notes.filter((x) => x.id !== n.id);
  window.PDColumns?.carryColumn?.(owner, dest, n);
  // Landing in the other desk's Done column ticks the note (setColumn does that; the column stays as carried).
  const carried = window.PDColumns?.colOf?.(dest, n);
  if (carried) window.PaperDeskColumns?.setColumn?.(n, carried, null, { board: dest, quiet: true });
  Object.assign(n, freeSpot(dest.notes, n));
  dest.notes.push(n);
  S.sel = null; S.multi.clear();
  renderAll();
  toast(`Moved to ${dest.title}`, true);
}
/**
 * The usual order for a change made by any module: one undo step, the change, one redraw (which also saves).
 * opts.key merges quick repeats (typing) into one undo step; opts.undo = false for a change that is not undone;
 * opts.render = false when the caller redraws itself, then it is only saved. Returns what fn returned.
 */
function change(fn, { key, undo = true, render = true, preview = true } = {}) {
  if (undo) pushUndo(key);
  const out = fn();
  if (render) renderAll({ preview }); else save();
  return out;
}
function deleteNote(id) {
  pushUndo();
  for (const b of S.boards) { b.notes = b.notes.filter((n) => n.id !== id); b.links = b.links.filter((l) => l.src !== id && l.dst !== id); }
  if (S.sel === id) S.sel = null;
  if (S.previewId === id) S.previewId = null;
  if (S.maxId === id) S.maxId = null;
  renderAll();
  toast('Note deleted', true);
}
function deleteNotes(ids) {
  const gone = new Set(ids); if (!gone.size) return;
  pushUndo();
  for (const b of S.boards) { b.notes = b.notes.filter((n) => !gone.has(n.id)); b.links = b.links.filter((l) => !gone.has(l.src) && !gone.has(l.dst)); }
  if (gone.has(S.sel)) S.sel = null;
  S.multi.clear();
  renderAll();
  toast(gone.size === 1 ? 'Note deleted' : `${gone.size} notes deleted`, true);
}
function toggleBadge(id, badge, force) {
  const n = findNote(id); if (!n) return;
  const has = hasBadge(n, badge);
  if (force === true && has) return;
  pushUndo();
  setBadge(n, badge, !has);
  if (badge === 'verified') window.PaperDeskColumns?.syncDone?.(n);
  renderAll();
}
function createLink(src, dst, group, label = '') {
  if (src === dst) return;
  pushUndo();
  const g = (group || '').trim() || 'Linked cluster';
  S.linkGroup = g;
  const board = S.boards.find((b) => b.notes.some((n) => n.id === src) && b.notes.some((n) => n.id === dst)) || ownerBoard(src) || S.boards[0];
  const existing = board.links.find((l) => (l.src === src && l.dst === dst) || (l.src === dst && l.dst === src));
  if (existing) { existing.group = g; if (label) existing.label = label; }
  else board.links.push({ id: uid('l'), src, dst, group: g, label });
  renderAll();
  toast(`Linked in “${g}”`, true);
}
function viewCenter() {
  const vp = $('#viewport').getBoundingClientRect();
  const v = viewOf(activeBoard());
  return { x: (vp.width / 2 - v.panX) / v.zoom, y: ((vp.height - railInset()) / 2 - v.panY) / v.zoom };
}
const railInset = () => (isPhone() ? 96 : 84);
const tasksDone = (n) => n.tasks.filter((t) => t.done).length;
function shortAgo(t) { const m = Math.floor((Date.now() - t) / 60000); if (m < 1) return 'now'; if (m < 60) return m + 'm'; const h = Math.floor(m / 60); return h < 24 ? h + 'h' : Math.floor(h / 24) + 'd'; }
function timeAgo(t) { const m = Math.floor((Date.now() - t) / 60000); if (m < 1) return 'just now'; if (m < 60) return m + ' min ago'; const h = Math.floor(m / 60); return h < 24 ? h + ' h ago' : Math.floor(h / 24) + ' d ago'; }
const host = (u) => { try { const x = new URL(u); return x.host + (x.pathname.length > 1 ? x.pathname : ''); } catch { return u || ''; } };
const emailOf = (n) => n.meta.sender || ((n.url || n.body).match(/[\w.\-]+@[\w.\-]+\w/) || [''])[0];
const nameFromEmail = (e) => e.replace('mailto:', '').split('@')[0].split(/[.\s_\-]+/).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');
const initials = (e) => { const p = e.split('@')[0].split(/[.\s_\-]+/).filter(Boolean); return p.length > 1 ? (p[0][0] + p[1][0]).toUpperCase() : (p[0] || '?')[0].toUpperCase(); };
const fileName = (u) => (u || '').split(/[\\/]/).pop();

/* ------------------------------------------------------------------
   Rendering — chrome
   ------------------------------------------------------------------ */
function renderAll({ preview = true } = {}) {
  document.documentElement.dataset.theme = S.theme;
  try { localStorage.setItem('pd.theme', S.theme); } catch { /* storage blocked */ }   // read by index.html before the first paint
  renderTopbar();
  renderGroupBar();
  for (const b of S.boards) for (const n of b.notes) reconcileDue(n);
  renderMain();
  renderRail();
  if (preview) renderViewers();
  save();
}

function renderTopbar() {
  const board = activeBoard();
  const users = S.boards, groups = groupTabs();
  const tab = (b, isGroup) => `<button class="tab ${isGroup ? 'group' : ''}" data-tab="${esc(b.id)}" ${b.id === board.id ? 'aria-current="page"' : ''} style="${isGroup ? gVars(b.groupName) : ''}" ${isGroup ? '' : 'title="Right-click to rename or close"'}>${isGroup ? '<span class="gdot"></span>' : ''}${esc(b.title)}<span class="count">${b.notes.length}</span></button>`;
  $('#tabs').innerHTML = users.map((b) => tab(b, false)).join('') +
    (groups.length ? '<div class="vdiv" style="height:18px;margin:0 6px"></div>' : '') +
    groups.map((g) => tab(g, true)).join('') +
    `<button class="ib sm" id="new-desk" aria-label="New desk" title="New desk">${icon('plus', 's16')}</button>`;
  $('#desk-switch-label').textContent = board.title;
  const group = viewGroup(board.viewMode);
  $$('.topbar .seg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === group)));
  const tidy = $('#tidy-btn');
  tidy.style.display = board.viewMode === 'freeform' && !board.isGroup ? '' : 'none';
  tidy.classList.toggle('active', !!board.tidy);
  tidy.querySelector('.tidy-label').textContent = board.tidy ? 'Undo tidy' : 'Tidy up';
  tidy.title = board.tidy ? 'Put notes back where you left them' : 'Arrange notes in a tidy grid (reversible)';
  const fb = $('#fence-btn'); if (fb) { fb.style.display = tidy.style.display; fb.classList.toggle('active', !!board.fences); }
  $('#sync-label').textContent = window.PaperDeskSync ? window.PaperDeskSync.label() : 'This device';
  $('#theme-btn').innerHTML = icon(S.theme === 'dark' ? 'sun' : 'moon');
  $('#theme-btn').setAttribute('aria-label', S.theme === 'dark' ? 'Switch to warm paper' : 'Switch to dark slate');
  $('#theme-btn').title = $('#theme-btn').getAttribute('aria-label');
  const vt = $('#view-toggle-phone');
  vt.innerHTML = icon(board.viewMode === 'freeform' ? 'list' : 'canvas', 's20');
  vt.setAttribute('aria-label', board.viewMode === 'freeform' ? 'Switch to list view' : 'Switch to canvas view');
  $('#search-kbd').textContent = MOD + 'K';
}

function renderGroupBar() {
  const board = activeBoard();
  const bar = $('#group-bar');
  bar.classList.toggle('show', !!board.isGroup);
  if (!board.isGroup) return;
  $('#group-icon').style.color = gColor(board.groupName);
  $('#group-msg').textContent = isPhone()
    ? `${board.notes.length} linked notes · edits update the originals`
    : `${board.notes.length} linked notes from ${board.desks.join(', ')} — edits here update the originals.`;
}

const viewGroup = (m) => (m === 'freeform' ? 'canvas' : m === 'kanban' ? 'kanban' : ['gallery', 'symmetricalGrid', 'asymmetricalGrid'].includes(m) ? 'grid' : 'list');
function setViewGroup(g) {
  const board = activeBoard();
  if (viewGroup(board.viewMode) === g) return;
  const v = viewOf(board);
  v.viewMode = g === 'canvas' ? 'freeform' : g === 'kanban' ? 'kanban' : g === 'grid' ? 'symmetricalGrid' : 'detailsList';
  if (board.isGroup) board.viewMode = v.viewMode;
  renderAll();
}

function renderMain() {
  const board = activeBoard();
  const canvas = board.viewMode === 'freeform';
  $('#viewport').style.display = canvas ? '' : 'none';
  $('#structured').classList.toggle('show', !canvas);
  $('#history').style.display = canvas ? '' : 'none';
  $('#zoombox').style.display = canvas ? '' : 'none';
  $('#phone-ctrl').style.visibility = canvas ? '' : 'hidden';
  $('#rail-wrap').style.display = canvas ? '' : 'none';
  $('#fab').classList.toggle('show', !canvas);
  if (canvas) renderCanvas(); else { $('#note-bar').classList.remove('show'); $('#link-banner').classList.remove('show'); $('#empty').classList.remove('show'); renderStructured(); }
}

/* ------------------------------------------------------------------
   Rendering — canvas
   ------------------------------------------------------------------ */
function noteContext(n) {
  switch (n.type) {
    case 'checklist': return n.tasks.length ? `${tasksDone(n)}/${n.tasks.length}` : '';
    case 'webPreview': return n.meta.liveIframe ? 'Live' : '';
    case 'voice': case 'audio': case 'video': return n.meta.duration || '';
    case 'pdf': return n.meta.pages || '';
    case 'fileAttachment': return n.meta.size || n.meta.fileSize || '';
    case 'alarm': return (n.meta.alarmTime || '').replace(/\d{1,2}:\d{2}/, '').trim();
    default: return '';
  }
}
const WAVE = [.22, .36, .57, .43, .71, .86, .5, .29, .64, .93, .71, .43, .29, .57, .79, 1, .64, .36, .22, .43, .64, .86, .57, .36, .5, .71, .43, .29, .22, .36];
function waveHtml(n) {
  const count = Math.max(10, Math.floor((n.w - 24 - 42) / 5));
  const played = Math.round(count * (n.progress || 0));
  return Array.from({ length: count }, (_, i) => `<i class="${i < played ? 'on' : ''}" style="height:${Math.max(3, Math.round(28 * WAVE[i % WAVE.length]))}px"></i>`).join('');
}
function chipHtml(id, extra = '') { const b = B[id]; return `<span class="chip t-${b.tone} ${extra}">${icon(b.icon, 's12')}${esc(b.label)}</span>`; }

function typeBody(n) {
  const m = n.meta;
  switch (n.type) {
    case 'checklist':
      return `<div>${n.tasks.map((t, i) => `<label class="task ${t.done ? 'done' : ''}"><input type="checkbox" data-task="${i}" ${t.done ? 'checked' : ''}/><span>${esc(t.title)}</span></label>`).join('')}</div>`;
    case 'webPreview':
      return `<div class="thumb web"><div class="dots"><i></i><i></i><i></i></div><div class="bar h"></div><div class="bar" style="width:90%"></div><div class="bar" style="width:84%"></div><div class="cells"><i></i><i></i><i></i></div></div><div class="monoline">${esc(host(n.url || n.body))}</div>`;
    case 'voice': case 'audio':
      return `<div class="player"><button class="play" data-play aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill s14')}</button><div class="wave" aria-hidden="true">${waveHtml(n)}</div></div><div class="body ${n.type === 'voice' ? 'italic' : ''}">${esc(n.body)}</div>`;
    case 'pdf': case 'fileAttachment': {
      const bits = [fileName(n.url), m.fileSize || m.size].filter(Boolean).join(' · ');
      return `<div class="thumb pages"><i></i><i></i></div><div class="monoline">${esc(bits)}</div>`;
    }
    case 'video':
      return `<div class="thumb video"><button class="playbig" data-play aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill s16')}</button>${m.duration ? `<span class="duration">${esc(m.duration)}</span>` : ''}</div><div class="sub">${esc(n.body)}</div>`;
    case 'screenClip':
      return `<div class="thumb clip"><div>${icon('image')}${m.dimensions ? `<div class="mono" style="font-size:11px;margin-top:4px">${esc(m.dimensions)}</div>` : ''}</div></div><div class="sub">${esc(n.body)}</div>`;
    case 'iconStamp':
      return `<div class="stamp">${icon('bulb', '').replace('class="i ', 'style="width:40px;height:40px" class="i ')}</div><div class="sub">${esc(n.body)}</div>`;
    case 'emailLink': {
      const e = emailOf(n);
      return `<div class="person"><span class="avatar">${esc(initials(e))}</span><span class="who"><b>${esc(nameFromEmail(e))}</b><span class="monoline">${esc(e)}</span></span></div>`;
    }
    case 'invitation': {
      const r = (m.rsvp || '').match(/(\d+)\s*\/\s*(\d+)/);
      return `<div class="body" style="font-size:12.5px">${esc(n.body)}</div>${r ? `<div class="row" style="color:var(--ink-2);font-size:12.5px">${icon('users', 's16')}${r[1]} of ${r[2]} attending</div>` : ''}`;
    }
    case 'calendar': {
      const d = m.date ? new Date(m.date + 'T12:00:00') : null;
      const mon = d ? d.toLocaleString('en', { month: 'short' }).toUpperCase() : '';
      return `<div class="row" style="align-items:flex-start">${d ? `<div class="datebox"><small>${mon}</small><b>${d.getDate()}</b></div>` : ''}<div class="body" style="font-size:12.5px">${esc(n.body)}</div></div>`;
    }
    case 'alarm': {
      const t = ((m.alarmTime || n.title).match(/\d{1,2}:\d{2}/) || [])[0];
      return `<div class="row">${t ? `<span class="bigtime">${t}</span>` : ''}<span class="sub" style="white-space:normal">${esc(n.body)}</span></div>`;
    }
    case 'appShortcut':
      return `<div class="monoline">${esc(n.url || n.body)}</div><div><button class="btn" data-launch style="height:30px;font-size:12.5px">${icon('external', 's14')}Launch</button></div>`;
    case 'hyperlink': case 'bookmark':
      return `${n.url ? `<div class="monoline">${esc(host(n.url))}</div>` : ''}<div class="body" style="font-size:12.5px">${esc(n.body === n.url ? '' : n.body)}</div>`;
    default:
      return `<div class="body">${esc(n.body)}</div>`;
  }
}

function noteHtml(n) {
  const t = TYPES[n.type] || TYPES.text;
  const editing = S.editingId === n.id;
  const pinned = n.badges.includes('pin');
  const cls = ['note', (S.sel === n.id || S.multi.has(n.id)) ? 'selected' : '', editing ? 'editing' : '', S.pendingLink === n.id ? 'link-source' : ''].join(' ');
  const chips = chipsOf(n);
  const ctx = noteContext(n);
  const label = `${t.label}: ${n.title || 'Untitled'}${badgesOf(n).length ? '. Badges: ' + badgesOf(n).map((b) => B[b]?.label).join(', ') : ''}`;
  const meta = `<div class="meta">${icon(t.icon, 's14')}<span class="type">${t.label}</span>${editing ? '<span>Esc to finish</span>' : `${ctx ? `<span class="ctx">${esc(ctx)}</span>` : ''}${n.type === 'webPreview' ? `<button class="mini" data-refresh aria-label="Reload the live page" title="Reload the live page">${icon('refresh', 's14')}</button>` : ''}<button class="mini max" data-max aria-label="Expand to canvas" title="Expand to canvas (F)">${icon('expand', 's14')}</button>${n.badges.includes('star') ? `<span class="star" title="Starred">${icon('star', 'fill s14')}</span>` : ''}${pinned ? `<span title="Pinned — position locked">${icon('pin', 's14')}</span>` : ''}${pinned ? '' : `<span class="grip">${icon('grip', 's14')}</span>`}`}</div>`;
  const inner = editing
    ? `${meta}<input class="edit-title" value="${esc(n.title)}" placeholder="Title" aria-label="Title"/><textarea class="edit-body" placeholder="Write anything…" aria-label="Note text">${esc(n.body)}</textarea>`
    : `${meta}<div class="title ${n.title ? '' : 'empty'}">${esc(n.title || 'Untitled')}</div><div class="content">${typeBody(n)}</div>${chips.length ? `<div class="badges">${chips.map((c) => chipHtml(c)).join('')}</div>` : ''}`;
  const ring = n.badges.includes('circle')
    ? `<svg class="ring" viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="none"><path d="M${n.w * .12} ${n.h * .02} C ${n.w * .45} ${-n.h * .16}, ${n.w * 1.02} ${-n.h * .08}, ${n.w * 1.04} ${n.h * .38} C ${n.w * 1.07} ${n.h * .86}, ${n.w * .74} ${n.h * 1.1}, ${n.w * .45} ${n.h * 1.07} C ${n.w * .1} ${n.h * 1.04}, ${-n.w * .06} ${n.h * .78}, ${-n.w * .04} ${n.h * .45} C ${-n.w * .02} ${n.h * .16}, ${n.w * .12} ${-n.h * .02}, ${n.w * .36} ${-n.h * .06}" fill="none" stroke="var(--danger)" stroke-opacity=".8" stroke-width="2.25" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>` : '';
  const scribbles = n.scribbles?.length
    ? `<svg class="scribbles" width="${n.w}" height="${n.h}">${inkLayer(n.scribbles)}</svg>` : '';
  return `<div class="${cls}" data-id="${n.id}" tabindex="0" role="group" aria-label="${esc(label)}" style="left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px">
    <div class="card">${inner}</div>${ring}${scribbles}
    <span class="handle tl" data-h="tl"></span><span class="handle tr" data-h="tr"></span><span class="handle bl" data-h="bl"></span><span class="handle br" data-h="br"></span>
  </div>`;
}
const pathOf = (pts) => pts.length ? 'M' + pts.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' L') : '';
/* Ink: pen strokes (no kind, or kind 'pen'), highlighter ('hl') and shapes ('shape').
   Every kind keeps its outline in `points`, so older code can still draw it. */
const HL_INKS = [['#FFD84D', 'Yellow'], ['#7BE495', 'Green'], ['#FF8FC7', 'Pink'], ['#7CC4FF', 'Blue'], ['#FFB35C', 'Orange']];
const SHAPES = [
  ['line', 'Line', '<path d="M4 20 20 4"/>'],
  ['arrow', 'Arrow', '<path d="M4 20 20 4M11 4h9v9"/>'],
  ['rect', 'Rectangle', '<rect x="3.5" y="5.5" width="17" height="13" rx="1"/>'],
  ['ellipse', 'Ellipse', '<ellipse cx="12" cy="12" rx="8.5" ry="6.5"/>'],
  ['triangle', 'Triangle', '<path d="M12 4 21 19.5H3z"/>'],
  ['diamond', 'Diamond', '<path d="M12 3 21 12 12 21 3 12z"/>'],
  ['star', 'Star', '<path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/>'],
];
const INK_W = { pen: { s: 1.6, m: 2.6, l: 4.5 }, hl: { s: 10, m: 18, l: 28 }, shape: { s: 1.6, m: 2.6, l: 4.5 } };
const ERASE_PX = { s: 8, m: 16, l: 30 };
function inkSvg(s) {
  if (s.kind === 'text') return `<text x="${s.x}" y="${s.y}" font-size="${s.size || 12}" fill="${esc(s.color || '#1C1B18')}" text-anchor="${s.anchor === 'start' || s.anchor === 'end' ? s.anchor : 'middle'}" dominant-baseline="central" font-family="Inter, system-ui, sans-serif">${esc(s.text)}</text>`;
  const d = pathOf(s.points || []); if (!d) return '';
  if (s.kind === 'hl') return `<path class="hl" d="${d}" fill="none" stroke="${s.color}" stroke-opacity=".45" stroke-width="${s.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const fill = s.kind === 'shape' && s.fill ? `fill="${s.color}" fill-opacity=".14"` : 'fill="none"';
  return `<path d="${d}" ${fill} stroke="${s.color}" stroke-width="${s.width || 2.6}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
// Highlighter sits under pen and shapes.
const inkLayer = (strokes = []) => strokes.filter((s) => s.kind === 'hl').map(inkSvg).join('') + strokes.filter((s) => s.kind !== 'hl').map(inkSvg).join('');
function shapePoints(shape, a, b, even, width) {
  let [x1, y1] = a, [x2, y2] = b;
  const r1 = (v) => Math.round(v * 2) / 2;
  if (shape === 'line' || shape === 'arrow') {
    if (even) { const ang = Math.round(Math.atan2(y2 - y1, x2 - x1) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(x2 - x1, y2 - y1); x2 = x1 + Math.cos(ang) * len; y2 = y1 + Math.sin(ang) * len; }
    const pts = [[x1, y1], [x2, y2]];
    if (shape === 'arrow') {
      const ang = Math.atan2(y2 - y1, x2 - x1), hl = Math.min(Math.max(10, width * 3 + 6), Math.hypot(x2 - x1, y2 - y1) * 0.5), sp = 0.5;
      pts.push([x2 - hl * Math.cos(ang - sp), y2 - hl * Math.sin(ang - sp)], [x2, y2], [x2 - hl * Math.cos(ang + sp), y2 - hl * Math.sin(ang + sp)]);
    }
    return pts.map(([x, y]) => [r1(x), r1(y)]);
  }
  if (even) { const sz = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)); x2 = x1 + Math.sign(x2 - x1 || 1) * sz; y2 = y1 + Math.sign(y2 - y1 || 1) * sz; }
  const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), bt = Math.max(y1, y2), cx = (l + r) / 2, cy = (t + bt) / 2, rx = (r - l) / 2, ry = (bt - t) / 2;
  let pts;
  if (shape === 'rect') pts = [[l, t], [r, t], [r, bt], [l, bt], [l, t]];
  else if (shape === 'triangle') pts = [[cx, t], [r, bt], [l, bt], [cx, t]];
  else if (shape === 'diamond') pts = [[cx, t], [r, cy], [cx, bt], [l, cy], [cx, t]];
  else if (shape === 'star') { pts = []; for (let i = 0; i <= 10; i++) { const k = i % 10, rad = k % 2 ? 0.45 : 1, ang = -Math.PI / 2 + k * Math.PI / 5; pts.push([cx + Math.cos(ang) * rx * rad, cy + Math.sin(ang) * ry * rad]); } }
  else { pts = []; for (let i = 0; i <= 48; i++) { const ang = (i / 48) * Math.PI * 2; pts.push([cx + Math.cos(ang) * rx, cy + Math.sin(ang) * ry]); } }
  return pts.map(([x, y]) => [r1(x), r1(y)]);
}
function newStroke(p) {
  const k = S.pen.kind, width = INK_W[k][S.pen.size] || INK_W[k].m;
  if (k === 'hl') return { kind: 'hl', color: S.pen.hl, width, points: [p] };
  if (k === 'shape') return { kind: 'shape', shape: S.pen.shape, fill: !!S.pen.fill, color: S.ink, width, points: [p, p] };
  return { kind: 'pen', color: S.ink, width, points: [p] };
}
/* Eraser geometry: distance from a point to a segment, and splitting a stroke
   where the eraser passes. Shapes are removed whole. */
function segDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}
function eraseStrokes(strokes, p, r) {
  let changed = false; const out = [];
  for (const s of strokes) {
    const pts = s.points || [], reach = r + (s.width || 2.6) / 2;
    if (pts.length < 2 || !pts.some((q, i) => i && segDist(p, pts[i - 1], q) <= reach)) { out.push(s); continue; }
    changed = true;
    if (s.kind === 'shape' || s.kind === 'text') continue;
    // Densify, drop the points under the eraser, keep the runs that are left.
    const dense = [pts[0]], step = Math.max(1, r / 2);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step);
      for (let j = 1; j <= n; j++) dense.push([a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n]);
    }
    let run = [];
    const flush = () => { if (run.length > 1) out.push({ ...s, points: run.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]) }); run = []; };
    for (const q of dense) { if (Math.hypot(q[0] - p[0], q[1] - p[1]) <= reach) flush(); else run.push(q); }
    flush();
  }
  return changed ? out : null;
}

function linkGeom(s, d) {
  const scx = s.x + s.w / 2, scy = s.y + s.h / 2, dcx = d.x + d.w / 2, dcy = d.y + d.h / 2;
  const dx = dcx - scx, dy = dcy - scy;
  let p1, p2, c1, c2;
  if (Math.abs(dx) >= Math.abs(dy) * 0.6) {
    p1 = [dx >= 0 ? s.x + s.w : s.x, scy]; p2 = [dx >= 0 ? d.x : d.x + d.w, dcy];
    const k = Math.max(40, Math.abs(p2[0] - p1[0]) / 2) * (dx >= 0 ? 1 : -1);
    c1 = [p1[0] + k, p1[1]]; c2 = [p2[0] - k, p2[1]];
  } else {
    p1 = [scx, dy >= 0 ? s.y + s.h : s.y]; p2 = [dcx, dy >= 0 ? d.y : d.y + d.h];
    const k = Math.max(40, Math.abs(p2[1] - p1[1]) / 2) * (dy >= 0 ? 1 : -1);
    c1 = [p1[0], p1[1] + k]; c2 = [p2[0], p2[1] - k];
  }
  const mid = [0, 1].map((i) => 0.125 * p1[i] + 0.375 * c1[i] + 0.375 * c2[i] + 0.125 * p2[i]);
  return { d: `M ${p1} C ${c1} ${c2} ${p2}`, p2, mid };
}

function renderLinks() {
  const board = activeBoard();
  const notes = visibleNotes(board);
  const byId = Object.fromEntries(notes.map((n) => [n.id, n]));
  const focus = S.sel || S.pendingLink;
  let svg = '', labels = '';
  for (const l of board.links) {
    const s = byId[l.src], d = byId[l.dst];
    if (!s || !d) continue;
    const g = linkGeom(s, d);
    const touches = focus && (l.src === focus || l.dst === focus);
    const op = !focus ? 0.9 : touches ? 1 : 0.4;
    const col = gColor(l.group);
    svg += `<path d="${g.d}" fill="none" stroke="${col}" stroke-opacity="${op}" stroke-width="${touches ? 2.25 : 1.75}" stroke-linecap="round"/><circle cx="${g.p2[0]}" cy="${g.p2[1]}" r="3" fill="${col}" fill-opacity="${op}"/>`;
    if (touches) labels += `<button class="link-pill" data-link="${l.id}" style="left:${g.mid[0]}px;top:${g.mid[1]}px" title="Edit link · ${esc(l.group)}"><span class="gdot" style="--gc:${col}"></span>${esc(l.label || l.group)}</button>`;
  }
  $('#links').innerHTML = svg;
  $('#labels').innerHTML = labels;
}
function renderInk() {
  const board = activeBoard();
  // Notes are opaque now, so ink drawn on the paper sits above them (highlighter first, so it marks text without hiding it).
  $('#ink').innerHTML = '';
  $('#ink-top').innerHTML = inkLayer(board.strokes || []) + (live.ink ? inkSvg(live.ink) : '');
}

/**
 * fn, run at most once per screen frame however often it is asked for. Pointer moves arrive faster than the
 * screen draws (up to 4 per frame on a fast mouse), so moving the minimap, the links and the note bar is batched.
 */
function perFrame(fn) {
  let id = 0;
  return () => { if (!id) id = requestAnimationFrame(() => { id = 0; fn(); }); };
}
const overviewSoon = perFrame(() => drawOverview());
const linksSoon = perFrame(() => { renderLinks(); positionNoteBar(); });
const inkSoon = perFrame(() => renderInk());
function applyTransform() {
  const v = viewOf(activeBoard());
  const vp = $('#viewport');
  $('#world').style.transform = `translate(${v.panX}px, ${v.panY}px) scale(${v.zoom})`;
  vp.style.setProperty('--z', v.zoom);
  vp.style.setProperty('--bgx', v.panX + 'px');
  vp.style.setProperty('--bgy', v.panY + 'px');
  $('#zoom-pct').textContent = Math.round(v.zoom * 100) + '%';
  positionNoteBar();
  overviewSoon();
}

/**
 * Draws the notes, touching only those whose HTML changed: an unchanged note keeps its element, so a PDF or web
 * frame does not reload and a playing video keeps playing. A note that holds the keyboard focus (someone is typing
 * in it) is not replaced either; it is redrawn on the next draw after the focus leaves.
 */
function patchNotes(container, notes) {
  const old = new Map();
  for (const el of container.children) if (el.dataset?.id) old.set(el.dataset.id, el);
  const tpl = document.createElement('template');
  let prev = null;
  for (const n of notes) {
    const html = noteHtml(n);
    let el = old.get(n.id);
    old.delete(n.id);
    if (!el || el._pdHtml !== html) {
      if (el && el.contains(document.activeElement) && document.activeElement.matches('input, textarea, select, [contenteditable="true"]')) {
        el._pdHtml = null;   // stale: redraw once the person is done typing
        el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; el.style.width = n.w + 'px'; el.style.height = n.h + 'px';
      } else {
        tpl.innerHTML = html.trim();
        const fresh = tpl.content.firstElementChild;
        fresh._pdHtml = html;
        if (el) el.replaceWith(fresh);
        el = fresh;
      }
    }
    const want = prev ? prev.nextElementSibling : container.firstElementChild;
    if (want !== el) container.insertBefore(el, want);
    prev = el;
  }
  for (const el of old.values()) el.remove();
  // Anything else in the container (left over from an older draw) goes too.
  for (const el of [...container.children]) if (!el.dataset?.id) el.remove();
}
function renderCanvas() {
  for (const f of ext.beforeCanvas) f(activeBoard());
  const board = activeBoard();
  const notes = visibleNotes(board);
  const vp = $('#viewport');
  vp.className = 'tool-' + (S.tool === 'draw' ? S.drawMode : S.tool);
  patchNotes($('#notes'), notes);
  renderLinks();
  renderInk();
  applyTransform();
  // empty state
  const searching = S.search.trim() || S.badgeFilter || S.typeFilter;
  $('#empty').classList.toggle('show', notes.length === 0);
  $('#empty-title').textContent = searching ? 'No notes match' : 'This desk is empty';
  $('#empty-msg').textContent = searching ? 'Try another word, or clear the search and badge filter.' : `Double-click anywhere to write, paste with ${MOD}V, or press Add.`;
  // link banner
  const lb = $('#link-banner');
  lb.classList.toggle('show', S.tool === 'link');
  $('#link-msg').textContent = S.pendingLink ? 'Now choose the note to link to' : 'Choose the first note to link';
  $('#link-group-name').textContent = S.linkGroup;
  $('#link-group-dot').style.setProperty('--gc', gColor(S.linkGroup));
  $('#undo-btn').disabled = !S.undo.length; $('#redo-btn').disabled = !S.redo.length; $('#undo-phone').disabled = !S.undo.length;
  $('#hint').textContent = 'Scroll to zoom · Drag to select notes · Hold Alt to pan · Double-click to write';
  $('#map-btn').setAttribute('aria-pressed', String(S.showMap));
  $('#overview').style.display = S.showMap ? '' : 'none';
  if (S.editingId) {
    const el = $(`.note[data-id="${S.editingId}"]`);
    if (el && !el.contains(document.activeElement)) {
      const n = findNote(S.editingId);
      (n && !n.title ? $('.edit-title', el) : $('.edit-body', el))?.focus();
    }
  }
  // A group canvas borrows desk positions — frame it the first time.
  if (board.isGroup && board.view.fresh) { board.view.fresh = false; requestAnimationFrame(() => fitTo(notes, 1)); }
  for (const f of ext.afterCanvas) f(board, notes);
}

function positionNoteBar() {
  const bar = $('#note-bar');
  updateMultiBar();
  const n = S.sel && S.tool === 'select' && !S.editingId ? findNote(S.sel) : null;
  if (!n || activeBoard().viewMode !== 'freeform' || !visibleNotes().some((x) => x.id === n.id)) { bar.classList.remove('show'); return; }
  const v = viewOf(activeBoard());
  const vp = $('#viewport').getBoundingClientRect();
  const left = n.x * v.zoom + v.panX, top = n.y * v.zoom + v.panY, bottom = (n.y + n.h) * v.zoom + v.panY;
  bar.classList.add('show');
  const bw = bar.offsetWidth || 300, bh = bar.offsetHeight || 42;
  let y = top - bh - 10;
  if (y < 8) y = bottom + 12;
  if (y > vp.height - railInset() - bh || left + n.w * v.zoom < 0 || left > vp.width) { bar.classList.remove('show'); return; }
  bar.style.left = clamp(left, 8, Math.max(8, vp.width - bw - 8)) + 'px';
  bar.style.top = y + 'px';
}

function contentBounds(notes) {
  if (!notes.length) return null;
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  for (const n of notes) { x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x + n.w); y2 = Math.max(y2, n.y + n.h); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}
function drawOverview() {
  if (!S.showMap || isPhone()) return;
  const cv = $('#overview'); const ctx = cv.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== 176 * dpr) { cv.width = 176 * dpr; cv.height = 104 * dpr; cv.style.width = '176px'; cv.style.height = '104px'; }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const css = getComputedStyle(document.documentElement);
  ctx.clearRect(0, 0, 176, 104);
  ctx.fillStyle = css.getPropertyValue('--surface'); ctx.fillRect(0, 0, 176, 104);
  const notes = visibleNotes();
  const vpEl = $('#viewport'); const v = viewOf(activeBoard());
  const vis = { x: -v.panX / v.zoom, y: -v.panY / v.zoom, w: vpEl.clientWidth / v.zoom, h: vpEl.clientHeight / v.zoom };
  const b = contentBounds(notes) || { x: 0, y: 0, w: 1200, h: 800 };
  const wx1 = Math.min(b.x - 120, vis.x), wy1 = Math.min(b.y - 120, vis.y);
  const wx2 = Math.max(b.x + b.w + 120, vis.x + vis.w), wy2 = Math.max(b.y + b.h + 120, vis.y + vis.h);
  const pad = 8, s = Math.min((176 - pad * 2) / (wx2 - wx1), (104 - pad * 2) / (wy2 - wy1));
  S._ov = { wx1, wy1, s, pad };
  for (const n of notes) {
    ctx.fillStyle = (n.id === S.sel || S.multi.has(n.id)) ? css.getPropertyValue('--accent') : css.getPropertyValue('--line-2');
    ctx.fillRect(pad + (n.x - wx1) * s, pad + (n.y - wy1) * s, Math.max(3, n.w * s), Math.max(3, n.h * s));
  }
  ctx.fillStyle = css.getPropertyValue('--accent-soft'); ctx.globalAlpha = 0.6;
  const rx = pad + (vis.x - wx1) * s, ry = pad + (vis.y - wy1) * s;
  ctx.fillRect(rx, ry, vis.w * s, vis.h * s); ctx.globalAlpha = 1;
  ctx.strokeStyle = css.getPropertyValue('--accent'); ctx.lineWidth = 1.5; ctx.strokeRect(rx, ry, vis.w * s, vis.h * s);
}

/* ------------------------------------------------------------------
   Rendering — tool rail & trays
   ------------------------------------------------------------------ */
function renderRail() {
  $$('#rail [data-tool]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tool === S.tool)));
  $('#badge-btn').setAttribute('aria-pressed', String(S.trayOpen));
  const dt = $('#draw-tray'), P = S.pen;
  dt.classList.toggle('show', S.tool === 'draw'); dt.classList.toggle('shape', P.kind === 'shape');
  $('#erase-tray').classList.toggle('show', S.tool === 'erase');
  $$('#draw-tray [data-draw]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.draw === S.drawMode)));
  $$('#draw-tray [data-kind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.kind === P.kind)));
  $$('#erase-tray [data-erase]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.erase === P.erase)));
  $('#shape-pick').innerHTML = SHAPES.map(([id, name, svg]) => `<button data-shape="${id}" aria-label="${name}" title="${name}" aria-pressed="${P.shape === id}"><svg viewBox="0 0 24 24">${svg}</svg></button>`).join('')
    + `<button data-fill aria-label="Filled shapes" title="Fill shapes with a light tint" aria-pressed="${!!P.fill}"><svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/></svg></button>`;
  const dots = (attr, cur, px) => ['s', 'm', 'l'].map((k, i) => `<button data-${attr}="${k}" aria-label="${['Small', 'Medium', 'Large'][i]}" title="${['Small', 'Medium', 'Large'][i]}" aria-pressed="${cur === k}"><i class="sz" style="width:${px[i]}px;height:${px[i]}px"></i></button>`).join('');
  $('#ink-sizes').innerHTML = dots('size', P.size, [4, 7, 11]);
  $('#erase-sizes').innerHTML = dots('esize', P.eraseSize, [5, 9, 14]);
  const pal = P.kind === 'hl' ? HL_INKS : INKS, cur = P.kind === 'hl' ? P.hl : S.ink;
  // "Ink" is drawn in the colour that reads on the desk (dark on wood, light on chalk...), so the swatch shows that colour.
  const deskInk = getComputedStyle($('#viewport')).getPropertyValue('--desk-ink').trim();
  const shown = (c) => (c !== '#1C1B18' ? c : deskInk || (S.theme === 'dark' ? 'var(--ink)' : c));
  $('#swatches').innerHTML = pal.map(([c, name]) => `<button class="swatch" data-ink="${c}" aria-label="${name}" title="${name}" aria-pressed="${cur === c}" style="--c:${shown(c)}"><i></i></button>`).join('');
  $('#clear-ink').disabled = !(activeBoard().strokes || []).length;
  const tray = $('#badge-tray');
  tray.classList.toggle('show', S.trayOpen);
  if (S.trayOpen) {
    const sel = S.sel ? findNote(S.sel) : null;
    $('#badge-hint').textContent = sel ? `Tap to toggle on “${sel.title || 'Untitled'}”, or drag onto any note` : 'Drag onto a note · tap to filter the desk';
    $('#clear-filter').style.display = S.badgeFilter && !sel ? '' : 'none';
    $('#badge-chips').innerHTML = BADGES.map((b) => {
      const on = sel ? hasBadge(sel, b.id) : S.badgeFilter === b.id;
      return `<button class="chip lg t-${b.tone} ${on ? 'on' : ''}" draggable="true" data-badge="${b.id}" title="${esc(b.desc)}" aria-pressed="${on}">${icon(b.icon, 's14')}${b.label}</button>`;
    }).join('');
  }
}

/* ------------------------------------------------------------------
   Rendering — grid & list views
   ------------------------------------------------------------------ */
function subtitle(n) {
  switch (n.type) {
    case 'checklist': return `${tasksDone(n)} of ${n.tasks.length} done`;
    case 'webPreview': case 'hyperlink': case 'bookmark': return host(n.url);
    case 'voice': case 'audio': case 'video': return n.meta.duration || n.body;
    case 'pdf': return [n.meta.pages, n.meta.fileSize].filter(Boolean).join(' · ');
    case 'emailLink': return nameFromEmail(emailOf(n));
    case 'alarm': return n.meta.alarmTime || n.body;
    default: return (n.body || '').split('\n')[0];
  }
}
function renderStructured() {
  const board = activeBoard();
  const notes = ext.arrangeNotes ? ext.arrangeNotes(board, visibleNotes(board)) : visibleNotes(board);
  const mode = board.viewMode;
  const grid = viewGroup(mode) === 'grid';
  const opts = grid ? [['symmetricalGrid', 'Even'], ['gallery', 'Gallery'], ['asymmetricalGrid', 'Mosaic']] : [['list', 'Compact'], ['detailsList', 'Details']];
  const head = `<div class="sv-head"><h1>${esc(board.title)}</h1>
    <div class="seg text" role="group" aria-label="Layout">${opts.map(([v, l]) => `<button data-mode="${v}" aria-pressed="${mode === v}">${l}</button>`).join('')}</div>
    <label class="sr-only" for="type-filter">Type</label>
    <select id="type-filter"><option value="">Type: All</option>${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${S.typeFilter === k ? 'selected' : ''}>Type: ${t.label}</option>`).join('')}</select>
    <label class="sr-only" for="badge-filter">Badge</label>
    <select id="badge-filter"><option value="">Badge: Any</option>${BADGES.map((b) => `<option value="${b.id}" ${S.badgeFilter === b.id ? 'selected' : ''}>Badge: ${b.label}</option>`).join('')}</select>
    ${ext.structuredHead.map((f) => f(board) || '').join('')}
    <span class="count">${notes.length} ${notes.length === 1 ? 'note' : 'notes'}</span></div>`;
  let body;
  const chips = (n) => chipsOf(n, { card: true }).map((c) => chipHtml(c)).join('');
  // Grouped (by column or tag, from kanban.js): one section per group, each drawn the same way.
  const groups = ext.groupNotes ? ext.groupNotes(board, notes) : null;
  if (groups && notes.length) {
    const bodyFor = renderStructuredBody;
    body = groups.map((g) => `<section class="sv-group" data-group="${esc(g.key)}"${g.color ? ` style="--gcol:${g.color}"` : ''}>
      <h2><span class="sv-gdot"></span>${esc(g.title)} <small>${g.notes.length}</small></h2>
      ${g.notes.length ? bodyFor(g.notes) : '<p class="muted sv-gempty">Nothing here</p>'}</section>`).join('');
  } else body = renderStructuredBody(notes);
  $('#structured').innerHTML = `<div class="sv">${head}${body}</div>`;
}
function renderStructuredBody(notes) {
  const board = activeBoard();
  const mode = board.viewMode;
  const grid = viewGroup(mode) === 'grid';
  let body;
  const chips = (n) => chipsOf(n, { card: true }).map((c) => chipHtml(c)).join('');
  if (!notes.length) body = `<p class="muted" style="text-align:center;padding:48px 0">No notes match the current search or filter.</p>`;
  else if (grid) {
    const cls = mode === 'gallery' ? 'gallery' : mode === 'asymmetricalGrid' ? 'mosaic' : '';
    body = `<div class="cards ${cls}">${notes.map((n) => {
      const t = TYPES[n.type];
      const content = n.type === 'checklist'
        ? n.tasks.map((x) => `<div class="task ${x.done ? 'done' : ''}" style="min-height:20px">${icon(x.done ? 'check' : 'ring', 's14')}<span>${esc(x.title)}</span></div>`).join('')
        : `<div class="body">${esc(n.body || subtitle(n))}</div>`;
      return `<button class="card2" data-open="${n.id}"><div class="meta">${icon(t.icon, 's14')}<span class="type">${t.label}</span>${n.badges.includes('star') ? `<span class="star">${icon('star', 'fill s14')}</span>` : ''}</div><div class="title">${esc(n.title || 'Untitled')}</div>${content}${chips(n) ? `<div class="badges" style="margin-top:auto">${chips(n)}</div>` : ''}</button>`;
    }).join('')}</div>`;
  } else if (mode === 'list' || isPhone()) {
    body = `<div class="list">${notes.map((n) => `<div class="lrow" data-open="${n.id}" role="button" tabindex="0"><span class="tt">${icon(TYPES[n.type].icon)}</span><div class="main"><b>${esc(n.title || 'Untitled')}</b><small>${TYPES[n.type].label} · ${esc(subtitle(n))}</small>${isPhone() && chips(n) ? `<div class="cell-badges" style="margin-top:6px">${chips(n)}</div>` : ''}</div>${isPhone() ? '' : `<div class="cell-badges">${chips(n)}</div>`}<button class="ib" data-native="${n.id}" aria-label="Open in ${TYPES[n.type].app}" title="Open in ${TYPES[n.type].app}">${icon('external')}</button></div>`).join('')}</div>`;
  } else {
    body = ext.renderTable ? ext.renderTable(notes) : `<div class="table-wrap"><table class="details"><thead><tr><th>Note</th><th>Badges</th><th>Group</th><th>Opens with</th><th><span class="sr-only">Actions</span></th></tr></thead><tbody>${notes.map((n) => {
      const groups = [...new Set(linksFor(n.id).map((l) => l.group).filter(Boolean))];
      return `<tr data-open="${n.id}"><td><div class="cell-note"><span class="tt">${icon(TYPES[n.type].icon)}</span><div><b>${esc(n.title || 'Untitled')}</b><small>${TYPES[n.type].label} · ${esc(subtitle(n))}</small></div></div></td><td><div class="cell-badges">${chips(n)}</div></td><td>${groups.map((g) => `<span class="gname"><span class="gdot" style="--gc:${gColor(g)}"></span>${esc(g)}</span>`).join('<br/>')}</td><td class="muted" style="color:var(--ink-2)">${TYPES[n.type].app}</td><td style="text-align:right;white-space:nowrap"><button class="ib sm" data-open="${n.id}" aria-label="Quick preview">${icon('eye', 's16')}</button><button class="ib sm" data-native="${n.id}" aria-label="Open in ${TYPES[n.type].app}">${icon('external', 's16')}</button></td></tr>`;
    }).join('')}</tbody></table></div>`;
  }
  return body;
}
/* ------------------------------------------------------------------
   Rendering — Quick Look pop-up and expanded (maximized) note
   ------------------------------------------------------------------ */
function waveBars(n, count) {
  let s = 7; for (const c of n.id) s = (s * 31 + c.charCodeAt(0)) >>> 0;
  return Array.from({ length: count }, () => { s = (s * 1103515245 + 12345) >>> 0; return 0.22 + (((s >>> 8) % 1000) / 1000) * 0.78; });
}
const pad2 = window.PDPlanCore.pad2;   // dates have one home: plan-core.js

/** The big, type-specific content area shared by Quick Look and the expanded view. */
function viewerStage(n, lg) {
  const m = n.meta || {}; const t = TYPES[n.type] || TYPES.text;
  const doc = (ph = 'Write anything…') => `<textarea class="doc" data-vf="body" placeholder="${ph}" aria-label="Note text">${esc(n.body)}</textarea>`;
  const notes = (label = 'Notes', ph = 'Add notes…') => `<section><div class="sec-h">${label}</div><textarea class="field" data-vf="body" placeholder="${ph}" aria-label="${label}">${esc(n.body)}</textarea></section>`;
  const hero = (art, title, sub, extra = '') => `<div class="hero">${art}<div class="grow"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>${extra}</div>`;
  const bigIcon = (name) => `<span class="hero-ic">${icon(name)}</span>`;
  let html, fill = false;
  switch (n.type) {
    case 'pdf': case 'fileAttachment':
      html = `<div class="spread"><span class="page head"></span><span class="page"></span></div>
        <div class="cap">${m.pages ? `Pages 1–2 of ${esc(m.pages)}` : esc(fileName(n.url) || t.label)}${m.fileSize ? ` · ${esc(m.fileSize)}` : ''}</div>${notes()}`; break;
    case 'video':
      html = `<div class="vid"><button class="big" data-v="play" aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill')}</button>
        ${m.duration ? `<span class="dur mono">${esc(m.duration)}</span>` : ''}<div class="scrub"><i style="width:${Math.round((n.progress || 0) * 100)}%"></i></div></div>${notes('Description')}`; break;
    case 'voice': case 'audio': {
      const bars = waveBars(n, lg ? 72 : 56); const played = Math.round(bars.length * (n.progress || 0));
      html = `<div class="aud"><button class="play" data-v="play" aria-label="${n.playing ? 'Pause' : 'Play'}">${icon(n.playing ? 'pause' : 'play', 'fill')}</button>
        <div class="wave" aria-hidden="true">${bars.map((h, i) => `<i class="${i < played ? 'on' : ''}" style="height:${Math.round(h * 100)}%"></i>`).join('')}</div>
        ${m.duration ? `<span class="mono dur">${esc(m.duration)}</span>` : ''}</div>${notes(n.type === 'voice' ? 'Transcript' : 'Notes', n.type === 'voice' ? 'Add a transcript…' : 'Add notes…')}`; break;
    }
    case 'webPreview':
      html = `<div class="browser"><div class="chrome"><i></i><i></i><i></i><span class="url mono">${esc(n.url || host(n.body) || 'about:blank')}</span></div>
        <div class="page"><span class="bar h"></span><span class="bar"></span><span class="bar"></span><span class="bar" style="width:72%"></span><div class="cells"><i></i><i></i><i></i></div></div></div>
        <div class="row" style="justify-content:space-between"><span class="muted monoline" style="font-size:12.5px">${esc(host(n.url).split('/')[0])}</span><button class="btn ghost" data-v="refresh">${icon('refresh', 's16')}${n.meta?.liveIframe ? 'Reload page' : 'Show live page'}</button></div>${notes()}`; break;
    case 'screenClip':
      html = `<div class="clipimg">${icon('image')}${m.dimensions ? `<span class="mono">${esc(m.dimensions)}</span>` : ''}</div>${notes()}`; break;
    case 'drawing':
      html = `<div class="drawbox">${n.scribbles?.length ? `<svg viewBox="0 0 ${n.w} ${n.h}" preserveAspectRatio="xMidYMid meet">${inkLayer(n.scribbles)}</svg>` : `<span class="muted">${icon('pen')}<br/>No ink yet — draw on the note with the Draw tool</span>`}</div>${notes()}`; break;
    case 'checklist': {
      const done = tasksDone(n), total = n.tasks.length;
      html = `<div class="progress"><div class="row" style="justify-content:space-between"><span class="muted">${done} of ${total} done</span><span class="mono muted">${total ? Math.round(done / total * 100) : 0}%</span></div><div class="track"><i style="width:${total ? done / total * 100 : 0}%"></i></div></div>
        <div class="tasks">${n.tasks.map((x, i) => `<label class="vtask ${x.done ? 'done' : ''}"><input type="checkbox" data-vtask="${i}" ${x.done ? 'checked' : ''}/><span>${esc(x.title)}</span></label>`).join('')}</div>
        <label class="newtask">${icon('plus', 's16')}<input data-vnewtask placeholder="Add a task and press Enter" aria-label="New task"/></label>${notes()}`; break;
    }
    case 'calendar': {
      const d = m.date ? new Date(m.date + 'T12:00:00') : null;
      html = hero(d ? `<span class="datebox lg"><small>${d.toLocaleString('en', { month: 'short' }).toUpperCase()}</small><b>${d.getDate()}</b></span>` : bigIcon('calendar'),
        d ? esc(d.toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })) : 'No date yet', esc(m.time || m.location || '')) + doc('Agenda, people, details…'); break;
    }
    case 'alarm': {
      const tm = ((m.alarmTime || n.title).match(/\d{1,2}:\d{2}/) || [])[0];
      html = hero(tm ? `<span class="bigtime">${tm}</span>` : bigIcon('alarm'), 'Reminder', esc(m.repeat || '')) + doc('What should you remember?'); break;
    }
    case 'invitation': {
      const r = (m.rsvp || '').match(/(\d+)\s*\/\s*(\d+)/);
      html = hero(bigIcon('users'), r ? `${r[1]} of ${r[2]} attending` : 'Invitation', esc(m.date || '')) + doc(); break;
    }
    case 'emailLink': {
      const e = emailOf(n);
      html = hero(`<span class="avatar lg">${esc(initials(e))}</span>`, esc(nameFromEmail(e)), `<span class="mono">${esc(e)}</span>`, `<button class="btn" data-v="open">${icon('mail', 's16')}Write</button>`) + doc('Draft or notes…'); break;
    }
    case 'appShortcut':
      html = hero(bigIcon('zap'), 'App shortcut', `<span class="mono">${esc(n.url || '')}</span>`, `<button class="btn primary" data-v="open">${icon('external', 's16')}Launch</button>`) + doc('How and when to use it…'); break;
    case 'hyperlink': case 'bookmark':
      html = hero(bigIcon(n.type === 'bookmark' ? 'bookmark' : 'globe'), esc(host(n.url) || 'No link yet'), `<span class="mono">${esc(n.url || '')}</span>`, n.url ? `<button class="btn" data-v="open">${icon('external', 's16')}Open link</button>` : '') + doc('Why this link matters…'); break;
    case 'iconStamp':
      html = hero(bigIcon('bulb'), 'Stamp', '') + doc(); break;
    default:
      html = doc(); fill = true;
  }
  return `<div class="vs ${lg ? 'lg' : ''} ${fill ? 'fill' : ''}">${html}</div>`;
}

/** Badges, links and details — the side panel of both views. */
function viewerInfo(n) {
  const t = TYPES[n.type] || TYPES.text;
  const links = linksFor(n.id); const isFile = FILE_TYPES.has(n.type);
  const created = new Date(n.createdAt || Date.now());
  // Only short readable values: meta also holds file data, flags and objects that are not for display.
  const extraMeta = Object.entries(n.meta || {}).filter(([k, v]) => !['snapshotStatus', 'blobUrl'].includes(k) && (typeof v === 'number' || (typeof v === 'string' && v.length <= 80 && !v.startsWith('data:'))));
  return `<div class="pv-actions"><button class="btn primary" data-v="open">${icon('external', 's16')}<span>Open in ${t.app}</span></button>${n.url ? `<button class="btn" data-v="copy">${isFile ? 'Copy path' : 'Copy link'}</button>` : ''}</div>
    <section><div class="sec-h">Badges<button class="btn ghost" data-v="badge-menu" style="height:30px">Add</button></div>
      ${badgesOf(n).length ? `<div class="chips-row">${BADGES.filter((b) => hasBadge(n, b.id)).map((b) => `<span class="chip lg t-${b.tone}">${icon(b.icon, 's14')}${b.label}<button class="x" data-unbadge="${b.id}" aria-label="Remove ${b.label}">${icon('x', 's12')}</button></span>`).join('')}</div>` : '<p class="muted" style="margin:0">No badges yet.</p>'}</section>
    <section><div class="sec-h">Links</div>${links.length ? `<div class="links">${links.map((l) => { const out = l.src === n.id; const o = findNote(out ? l.dst : l.src); return `<button class="linkrow" data-editlink="${l.id}">${icon(out ? 'arrow-r' : 'arrow-l', 's16')}<span class="grow"><b>${esc(o?.title || 'Untitled')}</b>${l.label ? `<small>${esc(l.label)}</small>` : ''}</span><span class="gname" style="font-size:12px"><span class="gdot" style="--gc:${gColor(l.group)}"></span>${esc(l.group)}</span></button>`; }).join('')}</div>` : '<p class="muted" style="margin:0">Not linked yet. Use the link button on the note to connect it.</p>'}</section>
    <section><div class="sec-h">Details</div>
      <input class="field mono" data-vf="url" value="${esc(n.url)}" placeholder="${isFile ? 'File path' : 'Link'}" aria-label="${isFile ? 'File path' : 'Link'}"/>
      <dl class="details"><dt>Desk</dt><dd>${esc(ownerBoard(n.id)?.title || '—')}</dd><dt>Opens with</dt><dd>${t.app}</dd><dt>Added</dt><dd>${created.getFullYear()}-${pad2(created.getMonth() + 1)}-${pad2(created.getDate())} ${pad2(created.getHours())}:${pad2(created.getMinutes())}</dd>${extraMeta.map(([k, v]) => `<dt>${esc(k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase()))}</dt><dd>${esc(v)}</dd>`).join('')}</dl></section>`;
}

function browseList() { const b = activeBoard(); const l = visibleNotes(b); return l.length ? l : b.notes; }

function qlHtml(n) {
  const t = TYPES[n.type] || TYPES.text; const compact = isPhone();
  const list = browseList(); const i = list.findIndex((x) => x.id === n.id);
  return `<div class="ql-bar">
      <button class="ib" data-v="close" aria-label="Close Quick Look" title="Close (Space)">${icon('x')}</button>
      ${compact ? '' : `<button class="ib" data-v="prev" aria-label="Previous note" title="Previous (←)">${icon('chev-l')}</button><button class="ib" data-v="next" aria-label="Next note" title="Next (→)">${icon('chev-r')}</button>`}
      <div class="ttl">${icon(t.icon, 's16')}<input class="title-in" data-vf="title" value="${esc(n.title)}" placeholder="Untitled" aria-label="Title"/></div>
      ${compact ? '' : `<button class="btn" data-v="open">${icon('external', 's16')}<span>Open with ${t.app}</span></button>
      <button class="ib" data-v="info" aria-pressed="${!!S.qlInfo}" aria-label="${S.qlInfo ? 'Hide info' : 'Show info'}" title="${S.qlInfo ? 'Hide info (I)' : 'Show info (I)'}">${icon('info')}</button>`}
      <button class="ib" data-v="max" aria-label="Expand to canvas" title="Expand to canvas (F)">${icon('expand')}</button>
    </div>
    <div class="v-main"><div class="v-stage">${viewerStage(n, false)}${compact ? `<div class="v-info inline">${viewerInfo(n)}</div>` : ''}</div>${!compact && S.qlInfo ? `<aside class="v-info" aria-label="Note info">${viewerInfo(n)}</aside>` : ''}</div>
    ${compact ? '' : `<div class="ql-foot"><span><kbd>←</kbd> <kbd>→</kbd> browse · <kbd>Space</kbd> close · <kbd>F</kbd> expand to canvas</span><span class="mono">${i >= 0 ? `${i + 1} of ${list.length}` : ''}</span></div>`}`;
}

function maxHtml(n) {
  const t = TYPES[n.type] || TYPES.text; const compact = isPhone();
  const chips = chipsOf(n).slice(0, 3);
  return `<div class="mv-inner"><header class="mv-head">
      <button class="btn ghost back" data-v="restore" aria-label="Back to desk" title="Back to the desk (Esc)">${icon('collapse', 's18')}<span>${compact ? 'Back' : 'Back to desk'}</span></button>
      <div class="vdiv" style="height:24px"></div>
      <span class="mv-type">${icon(t.icon, 's18')}</span>
      <input class="title-in big" data-vf="title" value="${esc(n.title)}" placeholder="Untitled" aria-label="Title"/>
      ${compact ? '' : `<span class="chips-row">${chips.map((c) => chipHtml(c)).join('')}</span>`}
      <button class="ib" data-v="ql" aria-label="Quick Look" title="Quick Look (Space)">${icon('eye')}</button>
      ${compact ? `<button class="ib" data-v="open" aria-label="Open in ${t.app}">${icon('external')}</button>` : ''}
      <button class="ib danger" data-v="delete" aria-label="Delete note" title="Delete note">${icon('trash')}</button>
    </header>
    <div class="v-main"><div class="v-stage">${viewerStage(n, true)}${compact ? `<div class="v-info inline">${viewerInfo(n)}</div>` : ''}</div>${compact ? '' : `<aside class="v-info" aria-label="Note info">${viewerInfo(n)}</aside>`}</div></div>`;
}

/** Re-renders a viewer in place, keeping focus, caret and scroll position. */
function patchViewer(root, html) {
  const a = document.activeElement; const inside = a && root.contains(a);
  const key = inside ? (a.dataset.vf ? `[data-vf="${a.dataset.vf}"]` : a.dataset.vtask ? `[data-vtask="${a.dataset.vtask}"]` : a.hasAttribute('data-vnewtask') ? '[data-vnewtask]' : a.dataset.v ? `[data-v="${a.dataset.v}"]` : null) : null;
  const sel = inside && 'selectionStart' in a ? [a.selectionStart, a.selectionEnd] : null;
  const scrolls = $$('.v-stage, .v-info', root).map((x) => x.scrollTop);
  root.innerHTML = html;
  $$('.v-stage, .v-info', root).forEach((x, i) => { x.scrollTop = scrolls[i] || 0; });
  if (inside) {
    const el = key && $(key, root);
    if (el) { el.focus({ preventScroll: true }); if (sel) try { el.setSelectionRange(sel[0], sel[1]); } catch { /* not a text field */ } }
    else root.focus({ preventScroll: true });
  }
}

function renderViewers() {
  const qn = S.previewId ? findNote(S.previewId) : null;
  if (!qn) S.previewId = null;
  const layer = $('#ql-layer'), ql = $('#ql');
  if (qn) { ql.classList.toggle('info', !!S.qlInfo && !isPhone()); ql.setAttribute('aria-label', `Quick Look: ${qn.title || 'Untitled'}`); patchViewer(ql, qlHtml(qn)); layer.hidden = false; }
  else if (!VIEW.qlClosing) { layer.hidden = true; ql.innerHTML = ''; }
  const mn = S.maxId ? findNote(S.maxId) : null;
  if (!mn) S.maxId = null;
  const mv = $('#maxview');
  if (mn) { mv.setAttribute('aria-label', `Expanded note: ${mn.title || 'Untitled'}`); patchViewer(mv, maxHtml(mn)); mv.hidden = false; }
  else if (!VIEW.maxClosing) { mv.hidden = true; mv.innerHTML = ''; }
  document.body.classList.toggle('has-max', !!mn);
}

/* ------------------------------------------------------------------
   Toast, menus, dialogs
   ------------------------------------------------------------------ */
let toastTimer = 0;
/**
 * A short message at the bottom. undoable: true shows Undo for the last change to the notes; a function shows Undo
 * that calls it instead (for things that are not notes, such as a deleted saved view).
 */
let toastUndo = null;
function toast(msg, undoable = false) {
  const t = $('#toast');
  $('#toast-msg').textContent = msg;
  $('#toast-act').hidden = !undoable;
  toastUndo = typeof undoable === 'function' ? undoable : null;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

let menuClose = null;
/**
 * The one menu of the app (button menus, right-click menus, phone sheets).
 * anchor: the button it opens from, or a point { x, y } (right-click).
 * items: { label, icon, hint, checked, disabled, danger, action } | { sub: [items] } | { sep: true } | { lbl | sec | head: 'text' }.
 * Keyboard: arrows move, Home/End, Enter/Space choose, Right opens a submenu, Left or Esc goes back, Esc closes.
 * Items act on click, so scrolling a long sheet on a phone picks nothing. While a menu is open no other shortcut runs.
 */
function showMenu(anchor, items) {
  menuClose?.();
  const m = $('#menu');
  let sub = $('#menu-sub');
  if (!sub) { sub = document.createElement('div'); sub.id = 'menu-sub'; sub.className = 'menu sub'; sub.setAttribute('role', 'menu'); m.after(sub); }
  const opener = anchor instanceof Element ? anchor : document.activeElement;
  let stack = [];   // on a phone a submenu replaces the list, with a Back row

  const rows = (list, scope) => list.map((it, i) => {
    if (it.sep) return '<div class="sep" role="separator"></div>';
    const text = it.lbl || it.sec || it.head;
    if (text) return `<div class="lbl">${it.head && it.icon ? icon(it.icon, 's14') : ''}${esc(text)}</div>`;
    const hasSub = Array.isArray(it.sub) && it.sub.length > 0;
    const role = it.checked === undefined ? 'menuitem' : 'menuitemcheckbox';
    return `<button type="button" role="${role}" data-i="${scope}:${i}" ${it.checked !== undefined ? `aria-checked="${!!it.checked}"` : ''} ${hasSub ? 'aria-haspopup="menu" aria-expanded="false"' : ''} ${it.disabled ? 'disabled' : ''} class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon, 's16') : '<span class="i s16"></span>'}<span class="grow">${esc(it.label)}</span>${it.hint ? `<span class="mono hint">${esc(it.hint)}</span>` : ''}${hasSub ? icon('chev-r', 's14') : ''}</button>`;
  }).join('');
  const listOf = (scope) => (scope === 'sub' ? sub._items : m._items);
  const place = (el, x, y, below) => {
    el.style.maxHeight = (innerHeight - 16) + 'px'; el.style.overflowY = 'auto';
    el.style.left = '0px'; el.style.top = '0px';
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = clamp(x, 8, Math.max(8, innerWidth - w - 8)) + 'px';
    el.style.top = (below != null && y + h > innerHeight - 8 ? Math.max(8, below - h - 6) : clamp(y, 8, Math.max(8, innerHeight - h - 8))) + 'px';
  };
  const focusFirst = (el) => el.querySelector('button:not([disabled])')?.focus();
  function fill(list) {
    m._items = list;
    m.innerHTML = (stack.length ? `<button type="button" role="menuitem" data-back>${icon('back', 's16')}<span class="grow">Back</span></button><div class="sep"></div>` : '') + rows(list, 'main');
  }
  function closeSub() { sub.classList.remove('show'); sub._items = null; $$('[aria-expanded="true"]', m).forEach((b) => b.setAttribute('aria-expanded', 'false')); }
  function openSub(btn, list, focus) {
    if (isPhone()) { stack.push(m._items); fill(list); focusFirst(m); return; }
    closeSub();
    sub._items = list; sub.innerHTML = rows(list, 'sub');
    btn.setAttribute('aria-expanded', 'true');
    sub.classList.add('show');
    const r = btn.getBoundingClientRect();
    const right = r.right + 4 + sub.offsetWidth <= innerWidth - 8;
    place(sub, right ? r.right + 4 : r.left - sub.offsetWidth - 4, r.top - 6);
    if (focus) focusFirst(sub);
  }
  const onClick = (e) => {
    if (e.target.closest('[data-back]')) { fill(stack.pop() || []); focusFirst(m); return; }
    const b = e.target.closest('button[data-i]'); if (!b || b.disabled) return;
    const [scope, i] = b.dataset.i.split(':'); const it = listOf(scope)?.[+i]; if (!it) return;
    if (it.sub) { openSub(b, it.sub, e.detail === 0); return; }
    close(); it.action?.();
  };
  const onHover = (e) => {
    if (e.pointerType === 'touch' || isPhone()) return;
    const b = e.target.closest('button[data-i]'); if (!b || !m.contains(b)) return;
    const it = m._items?.[+b.dataset.i.split(':')[1]];
    if (it?.sub) { if (b.getAttribute('aria-expanded') !== 'true') openSub(b, it.sub, false); } else closeSub();
  };
  const onOutside = (e) => { if (!m.contains(e.target) && !sub.contains(e.target)) close(false); };
  const onKey = (e) => {
    const inSub = sub.contains(document.activeElement);
    const panel = inSub ? sub : m;
    const btns = $$('button:not([disabled])', panel); const i = btns.indexOf(document.activeElement);
    const k = e.key;
    if (k === 'Escape' || (k === 'ArrowLeft' && (inSub || stack.length))) {
      e.preventDefault(); e.stopPropagation();
      if (inSub) { const parent = $('[aria-expanded="true"]', m); closeSub(); parent?.focus(); }
      else if (stack.length) { fill(stack.pop()); focusFirst(m); }
      else close();
    } else if (k === 'ArrowDown' || k === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); btns[(i + (k === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length]?.focus(); }
    else if (k === 'Home' || k === 'End') { e.preventDefault(); e.stopPropagation(); btns[k === 'Home' ? 0 : btns.length - 1]?.focus(); }
    else if (k === 'ArrowRight' && !inSub) {
      const b = document.activeElement; const it = b?.dataset?.i && m._items?.[+b.dataset.i.split(':')[1]];
      if (it?.sub) { e.preventDefault(); e.stopPropagation(); openSub(b, it.sub, true); }
    } else if (k === 'Tab') { e.preventDefault(); close(); }
    else if (k !== 'Enter' && k !== ' ') e.stopPropagation();   // Delete, letters: never reach the desk behind the menu
  };
  function close(refocus = true) {
    m.classList.remove('show'); closeSub(); m._items = null;
    m.removeEventListener('click', onClick); sub.removeEventListener('click', onClick); m.removeEventListener('pointerover', onHover);
    document.removeEventListener('pointerdown', onOutside, true); document.removeEventListener('keydown', onKey, true);
    menuClose = null;
    if (refocus && opener?.isConnected) opener.focus({ preventScroll: true });
  }
  fill(items);
  m.classList.add('show');
  // A top-bar button hidden on a phone (its entry is in the More menu): open from the More button instead.
  let at = anchor;
  if (at instanceof Element && !at.getClientRects().length) { const more = $('#more-phone'); at = more?.getClientRects().length ? more : null; }
  if (at instanceof Element) { const r = at.getBoundingClientRect(); place(m, r.left, r.bottom + 6, r.top); }
  else place(m, at?.x ?? innerWidth / 2, at?.y ?? innerHeight / 2);
  focusFirst(m);
  m.addEventListener('click', onClick); sub.addEventListener('click', onClick); m.addEventListener('pointerover', onHover);
  setTimeout(() => { document.addEventListener('pointerdown', onOutside, true); document.addEventListener('keydown', onKey, true); });
  menuClose = close;
}
const closeMenu = () => menuClose?.(false);
const menuOpen = () => !!menuClose;

function openDialog(html, mount) {
  // Every dialog gets a fresh element: listeners that a caller adds in `mount` must not pile up on the next one.
  let d = $('#dlg');
  if (d.open) d.close('cancel');
  const fresh = d.cloneNode(false);
  fresh.removeAttribute('open'); fresh.className = '';
  d.replaceWith(fresh); d = fresh;
  d.innerHTML = `<form method="dialog" class="dlg">${html}</form>`;
  d.returnValue = '';
  // Enter in a one-line field presses the primary button (the browser would press the first one: Cancel).
  d.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.shiftKey || !e.target.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])')) return;
    const primary = d.querySelector('.actions .btn.primary[value]');
    if (primary) { e.preventDefault(); d.close(primary.value); }
  };
  // `closed` resolves with the button value when the dialog closes; `signal` aborts then, so a caller can add
  // listeners elsewhere (document, window) with { signal: d.signal } and they go away with the dialog.
  const ac = new AbortController();
  d.signal = ac.signal;
  d.closed = new Promise((resolve) => d.addEventListener('close', () => { ac.abort(); resolve(d.returnValue); }, { once: true }));
  d.showModal();
  mount?.(d);
  d.querySelector('[autofocus]')?.focus();
  return d;
}
function promptText(title, label, initial = '', action = 'Save', hint = '') {
  return new Promise((resolve) => {
    const d = openDialog(`<h2>${esc(title)}</h2><label>${esc(label)}<input class="field" name="v" value="${esc(initial)}" placeholder="${esc(hint)}" autofocus/></label>
      <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">${esc(action)}</button></div>`);
    d.addEventListener('close', () => resolve(d.returnValue === 'ok' ? d.querySelector('[name=v]').value.trim() : null), { once: true });
  });
}
function confirmDialog(title, msg, action = 'OK', danger = false) {
  return new Promise((resolve) => {
    const d = openDialog(`<h2>${esc(title)}</h2><p>${esc(msg)}</p><div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok" style="${danger ? 'background:var(--danger);border-color:var(--danger)' : ''}" autofocus>${esc(action)}</button></div>`);
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
  });
}

function linkDialog(src) {
  const n = findNote(src);
  const others = activeBoard().notes.filter((x) => x.id !== src);
  if (!others.length) { toast('Add another note to this desk to link it'); return; }
  const d = openDialog(`<h2>Link “${esc(n.title || 'Untitled')}”</h2>
    <p>Linked notes in the same group also appear together on that group’s canvas.</p>
    <label>Link to<select class="field" name="dst">${others.map((o) => `<option value="${o.id}">${esc(TYPES[o.type].label)} · ${esc(o.title || 'Untitled')}</option>`).join('')}</select></label>
    <label>Group<input class="field" name="group" value="${esc(S.linkGroup)}" autofocus/></label>
    <div class="chips-row">${groupNames().map((g) => `<button type="button" class="pick" data-g="${esc(g)}"><span class="gdot" style="--gc:${gColor(g)}"></span>${esc(g)}</button>`).join('')}</div>
    <label>Label (optional)<input class="field" name="label" placeholder="e.g. blocks, supports, follow-up"/></label>
    <div class="actions"><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Link</button></div>`, (dl) => {
    dl.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => { dl.querySelector('[name=group]').value = b.dataset.g; }));
  });
  d.addEventListener('close', () => {
    if (d.returnValue !== 'ok') return;
    createLink(src, d.querySelector('[name=dst]').value, d.querySelector('[name=group]').value, d.querySelector('[name=label]').value.trim());
  }, { once: true });
}
function editLinkDialog(id) {
  let link, board;
  for (const b of S.boards) { const l = b.links.find((x) => x.id === id); if (l) { link = l; board = b; } }
  if (!link) return;
  const s = findNote(link.src), t = findNote(link.dst);
  const d = openDialog(`<h2>Edit link</h2><p>${esc(s?.title || 'Note')} → ${esc(t?.title || 'Note')}</p>
    <label>Group<input class="field" name="group" value="${esc(link.group)}" autofocus/></label>
    <label>Label (optional)<input class="field" name="label" value="${esc(link.label || '')}"/></label>
    <div class="actions"><button class="btn danger-ghost left" value="remove">${icon('link', 's16')}Remove link</button><button class="btn" value="cancel">Cancel</button><button class="btn primary" value="ok">Save</button></div>`);
  d.addEventListener('close', () => {
    if (d.returnValue === 'remove') { pushUndo(); board.links = board.links.filter((l) => l.id !== id); renderAll(); toast('Link removed', true); }
    else if (d.returnValue === 'ok') { pushUndo(); link.group = d.querySelector('[name=group]').value.trim() || link.group; link.label = d.querySelector('[name=label]').value.trim(); renderAll(); }
  }, { once: true });
}
async function newDesk() {
  const name = await promptText('New desk', 'Desk name', '', 'Create desk', 'e.g. Q4 architecture, Home renovation');
  if (name === null) return;
  pushUndo();
  const b = { id: uid('board'), title: name || `Desk ${S.boards.length + 1}`, viewMode: 'freeform', zoom: 1, panX: 0, panY: 0, strokes: [], notes: [], links: [] };
  S.boards.push(b); S.activeId = b.id; S.sel = null; S.multi.clear(); renderAll();
}
/** Deletes a desk after asking: every note on it goes, on every synced device. Undo works until the app is reloaded. */
async function closeDesk(id) {
  const b = S.boards.find((x) => x.id === id);
  if (!b || S.boards.length < 2) return;
  const n = b.notes.length;
  if (!(await confirmDialog(`Delete “${b.title}”?`, n ? `Its ${n} note${n === 1 ? '' : 's'} will be deleted too, on every device you sync with.` : 'This desk is empty.', 'Delete desk', true))) return;
  pushUndo(); S.boards = S.boards.filter((x) => x.id !== id);
  if (S.activeId === id) S.activeId = S.boards[0].id;
  S.sel = null; S.multi.clear(); renderAll(); toast('Desk deleted', true);
}
/** A copy of a desk with its own note and link ids, so the two desks never share notes after a sync. */
function duplicateDesk(id) {
  const b = S.boards.find((x) => x.id === id); if (!b) return null;
  pushUndo();
  const copy = JSON.parse(JSON.stringify(b));
  const map = new Map();
  for (const n of copy.notes) { const nid = uid('n'); map.set(n.id, nid); n.id = nid; }
  copy.links = (copy.links || []).filter((l) => map.has(l.src) && map.has(l.dst)).map((l) => ({ ...l, id: uid('lnk'), src: map.get(l.src), dst: map.get(l.dst) }));
  copy.id = uid('board'); copy.title = b.title + ' (copy)';
  S.boards.push(copy); toast('Desk duplicated', true);
  return copy;
}
async function deskMenu(btn, id) {
  const b = S.boards.find((x) => x.id === id); if (!b) return;
  showMenu(btn, [
    { label: 'Rename desk', icon: 'type', action: async () => { const v = await promptText('Rename desk', 'Desk name', b.title, 'Rename'); if (v) { pushUndo(); b.title = v; renderAll(); } } },
    { label: 'Duplicate desk', icon: 'copy', action: () => { const c = duplicateDesk(id); if (c) { S.activeId = c.id; renderAll(); } } },
    { label: 'Delete desk…', icon: 'trash', danger: true, disabled: S.boards.length < 2, action: () => closeDesk(id) },
  ]);
}
function deskSheet() {
  const groups = groupTabs();
  const row = (b, g) => `<button type="button" class="linkrow" data-go="${esc(b.id)}" style="min-height:52px">${g ? `<span class="gdot" style="--gc:${gColor(b.groupName)};width:12px;height:12px"></span>` : icon('desk', 's16')}<span class="grow"><b style="${b.id === S.activeId ? 'font-weight:600' : ''}">${esc(b.title)}</b></span><span class="mono muted">${b.notes.length}</span>${b.id === S.activeId ? `<span style="color:var(--accent)">${icon('check', 's16')}</span>` : ''}</button>`;
  const d = openDialog(`<h2>Desks</h2><div class="links">${S.boards.map((b) => row(b, false)).join('')}</div>${groups.length ? `<div class="sec-h" style="margin:4px 0 -6px">Group canvases</div><div class="links">${groups.map((g) => row(g, true)).join('')}</div>` : ''}
    <div class="actions"><button type="button" class="btn ghost left" data-new>${icon('plus', 's16')}New desk</button><button class="btn" value="cancel">Close</button></div>`, (dl) => {
    dl.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => { switchTo(b.dataset.go); dl.close(); }));
    dl.querySelector('[data-new]').addEventListener('click', () => { dl.close(); newDesk(); });
  });
  return d;
}
let installPrompt = null;
/** The Sync dialog is drawn by sync.js (it replaces this through setHooks). */
function syncDialog() { toast('Sync is loading…'); }
/** Plays or pauses a note's recording (freeboard_features.js owns the audio player). */
function playNote(n) {
  const F = window.PaperDeskFeatures;
  if (F?.togglePlayMedia) F.togglePlayMedia(n);
  else toast('Playback is still loading');
}
/** Web previews have no stored snapshot: this shows the live page, or reloads it when it is already shown. */
function reloadPreview(n) {
  n.meta = n.meta || {};
  if (!n.meta.liveIframe) { pushUndo(); n.meta.liveIframe = true; renderAll(); toast('Showing the live page'); return; }
  for (const f of $$('iframe')) if (f.closest(`[data-id="${CSS.escape(n.id)}"], #ql, #maxview`)) { const src = f.src; f.src = 'about:blank'; f.src = src; }
  toast('Page reloaded');
}
function openNative(n) {
  const u = n.url || '';
  if (/^(https?:|mailto:|notion:|obsidian:|vscode:)/i.test(u)) { window.open(u, '_blank', 'noopener'); return; }
  if (u) { navigator.clipboard?.writeText(u).then(() => toast(`Path copied — open it in your ${TYPES[n.type].app.toLowerCase()}`), () => toast(u)); return; }
  navigator.clipboard?.writeText(`${n.title}\n${n.body}`).then(() => toast('Note text copied'), () => {});
}

/* ------------------------------------------------------------------
   Add palette
   ------------------------------------------------------------------ */
const PAL = { q: '', hi: 0, all: false, form: null, at: null, clip: '' };
function openPalette(at = null) {
  Object.assign(PAL, { q: '', hi: 0, all: false, form: null, at, clip: '' });
  const d = $('#palette');
  renderPalette();
  d.showModal();
  $('#pal-q', d)?.focus();
}
const palTypes = () => { const q = PAL.q.trim().toLowerCase(); const base = PAL.all || q ? Object.keys(TYPES) : COMMON_TYPES; return q ? base.filter((k) => TYPES[k].label.toLowerCase().includes(q)) : base; };
const isUrl = (s) => /^https?:\/\//.test(s);
function placeText(raw) {
  const text = raw.trim(); if (!text) return;
  const at = PAL.at ? { x: PAL.at.x, y: PAL.at.y } : {};
  if (isUrl(text)) addNote({ type: 'webPreview', title: host(text).split('/')[0], url: text, w: 270, h: 240, ...at });
  else { const lines = text.split('\n'); addNote({ type: 'text', title: lines[0], body: lines.slice(1).join('\n').trim(), ...at }); }
  $('#palette').close();
}
function capture(kind) {
  if (kind === 'paste') {
    const go = (t) => { if (t && t.trim()) placeText(t); else toast('The clipboard is empty'); };
    if (PAL.clip) go(PAL.clip);
    else if (location.protocol !== 'file:' && navigator.clipboard?.readText) navigator.clipboard.readText().then(go, () => toast(`Press ${MOD}V on the desk to paste`));
    else { $('#palette').close(); toast(`Press ${MOD}V on the desk to paste`); }
    return;
  }
  // Snip and Voice are real tools in freeboard_features.js: the snipper captures the screen, a voice note records.
  if (kind === 'snip' || kind === 'voice') {
    $('#palette').close();
    const F = window.PaperDeskFeatures;
    if (!F?.createNoteOnCanvas) { toast('Still loading, try again in a moment'); return; }
    const n = F.createNoteOnCanvas(kind === 'snip' ? 'screenClip' : 'voice', PAL.at || null);
    if (kind === 'voice' && n) F.toggleVoiceRecording?.(n);
    return;
  }
  if (kind === 'file') { pickFiles(); return; }
  $('#palette').close();
}
function pickFiles() {
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
  inp.onchange = () => { addFiles([...inp.files], PAL.at); $('#palette').close(); };
  inp.click();
}
function addFiles(files, at) {
  if (!files.length) return Promise.resolve();
  const c = at || viewCenter();
  files.forEach((f, i) => {
    const type = /pdf$/i.test(f.name) ? 'pdf' : /^video\//.test(f.type) ? 'video' : /^audio\//.test(f.type) ? 'audio' : /^image\//.test(f.type) ? 'screenClip' : 'fileAttachment';
    const size = f.size > 1e6 ? (f.size / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(f.size / 1024)) + ' KB';
    addNote({ type, title: f.name, body: f.type || 'File', url: f.name, x: c.x + i * 24, y: c.y + i * 24, w: 270, h: 200, meta: type === 'pdf' ? { fileSize: size } : { size } });
  });
  toast(files.length === 1 ? 'File added' : `${files.length} files added`, true);
}
function renderPalette(keepFocus = false) {
  const d = $('#palette');
  const focusedQ = keepFocus && document.activeElement?.id === 'pal-q';
  if (PAL.form) { renderPaletteForm(d); return; }
  const q = PAL.q.trim();
  const types = palTypes();
  let html = `<div class="pal-input">${icon('plus')}<input id="pal-q" value="${esc(PAL.q)}" placeholder="Type a note, paste a link, or search…" aria-label="Type a note, paste a link or search for a type" autocomplete="off"/><kbd>Esc</kbd></div><div class="pal-body">`;
  if (q) {
    html += `<button class="pal-row ${PAL.hi === 0 ? 'hi' : ''}" data-pal="text"><span class="ic">${icon(isUrl(q) ? 'globe' : 'type', 's16')}</span><span class="grow"><b>${isUrl(q) ? 'Add web snapshot' : 'Add as a text note'}</b><small>${esc(q)}</small></span><span class="mono muted" style="font-size:11px">Enter</span></button>`;
    types.forEach((k, i) => { html += `<button class="pal-row ${PAL.hi === i + 1 ? 'hi' : ''}" data-type="${k}"><span class="ic">${icon(TYPES[k].icon, 's16')}</span><span class="grow"><b>New ${TYPES[k].label.toLowerCase()}…</b></span></button>`; });
  } else {
    const caps = [['paste', 'clipboard', 'Paste from clipboard', PAL.clip ? PAL.clip.split('\n')[0] + (isUrl(PAL.clip) ? ' — becomes a web snapshot' : '') : '', MOD + 'V'], ['snip', 'scissors', 'Snip part of the screen'], ['voice', 'mic', 'Record a voice memo'], ['file', 'clip', 'Attach a file or PDF…', '', MOD + 'O']];
    html += `<div class="capture-tiles">${caps.map(([k, ic, , ]) => `<button data-cap="${k}">${icon(ic, 's20')}${{ paste: 'Paste', snip: 'Snip', voice: 'Voice', file: 'File' }[k]}</button>`).join('')}</div>`;
    html += `<div class="capture-rows"><div class="pal-label">Capture</div>${caps.map(([k, ic, label, sub, key], i) => `<button class="pal-row ${PAL.hi === i ? 'hi' : ''}" data-cap="${k}"><span class="ic">${icon(ic, 's16')}</span><span class="grow"><b>${label}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span>${key ? `<span class="mono muted" style="font-size:11px">${esc(key)}</span>` : ''}</button>`).join('')}</div>`;
    html += `<div class="pal-label" style="padding-left:18px">Create</div><div class="type-grid">${types.map((k, i) => `<button class="type-tile ${PAL.hi === i + 4 ? 'hi' : ''}" data-type="${k}">${icon(TYPES[k].icon)}${TYPES[k].label}</button>`).join('')}</div>`;
    html += `<div style="padding:4px 14px 8px"><button class="btn ghost" data-all>${PAL.all ? 'Fewer types' : 'All 18 types'}</button></div>`;
  }
  html += `</div><div class="pal-foot"><span>↑↓ move · Enter choose</span><span>Or drop files anywhere on the paper</span></div>`;
  d.innerHTML = html;
  if (!keepFocus || focusedQ) { const inp = $('#pal-q', d); inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
}
function renderPaletteForm(d) {
  const k = PAL.form; const t = TYPES[k];
  const urlLabel = k === 'emailLink' ? 'Email address or mailto: link' : k === 'appShortcut' ? 'App link or command' : ['hyperlink', 'webPreview', 'bookmark', 'invitation'].includes(k) ? 'Web address' : 'File path';
  const pre = PAL.q.trim();
  d.innerHTML = `<form class="dlg" style="width:100%" id="pal-form">
    <div class="row"><button type="button" class="ib" data-back aria-label="Back">${icon('back')}</button>${icon(t.icon)}<h2 style="flex:1">New ${t.label.toLowerCase()}</h2></div>
    <label>Title<input class="field" name="title" value="${esc(isUrl(pre) ? '' : pre)}" autofocus/></label>
    <label>${k === 'checklist' ? 'Tasks — one per line' : 'Notes'}<textarea class="field" name="body" rows="4"></textarea></label>
    ${URL_TYPES.has(k) ? `<label>${urlLabel}<input class="field" name="url" value="${esc(isUrl(pre) ? pre : '')}"/></label>` : ''}
    <div><div class="sec-h">Badges</div><div class="chips-row">${BADGES.map((b) => `<button type="button" class="chip lg t-${b.tone}" data-fb="${b.id}" aria-pressed="false">${icon(b.icon, 's14')}${b.label}</button>`).join('')}</div></div>
    <div class="actions"><button type="button" class="btn" data-cancel>Cancel</button><button class="btn primary">Place on desk</button></div></form>`;
  const f = $('#pal-form', d);
  f.querySelector('[name=title]').focus();
  f.querySelectorAll('[data-fb]').forEach((b) => b.addEventListener('click', () => { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); b.classList.toggle('on', on); }));
  f.querySelector('[data-back]').addEventListener('click', () => { PAL.form = null; renderPalette(); });
  f.querySelector('[data-cancel]').addEventListener('click', () => d.close());
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    const body = f.querySelector('[name=body]').value.trim();
    const tasks = k === 'checklist' ? body.split('\n').map((s) => s.trim()).filter(Boolean).map((title) => ({ title, done: false })) : [];
    const at = PAL.at ? { x: PAL.at.x, y: PAL.at.y } : {};
    addNote({ type: k, title: f.querySelector('[name=title]').value.trim(), body: k === 'checklist' ? '' : body, url: f.querySelector('[name=url]')?.value.trim() || '', tasks,
      badges: $$('[data-fb][aria-pressed="true"]', f).map((b) => b.dataset.fb), w: 270, h: k === 'checklist' ? clamp(96 + tasks.length * 26, 140, 360) : 170, ...at });
    d.close();
  });
}
$('#palette').addEventListener('input', (e) => { if (e.target.id === 'pal-q') { PAL.q = e.target.value; PAL.hi = 0; renderPalette(true); } });
$('#palette').addEventListener('click', (e) => {
  const d = $('#palette');
  if (e.target === d) { d.close(); return; }
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.cap) capture(b.dataset.cap);
  else if (b.dataset.type) { PAL.form = b.dataset.type; renderPalette(); }
  else if (b.dataset.pal === 'text') placeText(PAL.q);
  else if (b.hasAttribute('data-all')) { PAL.all = !PAL.all; renderPalette(); }
});
$('#palette').addEventListener('keydown', (e) => {
  if (PAL.form || e.target.id !== 'pal-q') return;
  const q = PAL.q.trim(); const types = palTypes();
  const count = q ? types.length + 1 : 4 + types.length;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); PAL.hi = (PAL.hi + (e.key === 'ArrowDown' ? 1 : -1) + count) % count; renderPalette(true); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    if (q) { if (PAL.hi === 0) placeText(q); else { PAL.form = types[PAL.hi - 1]; renderPalette(); } }
    else if (PAL.hi < 4) capture(['paste', 'snip', 'voice', 'file'][PAL.hi]);
    else { PAL.form = types[PAL.hi - 4]; renderPalette(); }
  }
});

/* ------------------------------------------------------------------
   Canvas interaction (pointer events: mouse, pen and touch)
   ------------------------------------------------------------------ */
const live = { ink: null };
const pointers = new Map();
let gesture = null;
let warnedPin = false;
const vpEl = $('#viewport');

function toWorld(cx, cy) {
  const r = vpEl.getBoundingClientRect(); const v = viewOf(activeBoard());
  return { x: (cx - r.left - v.panX) / v.zoom, y: (cy - r.top - v.panY) / v.zoom };
}
function zoomAt(factor, cx, cy) {
  const v = viewOf(activeBoard()); const r = vpEl.getBoundingClientRect();
  const z = clamp(v.zoom * factor, 0.22, 3.2); const f = z / v.zoom;
  const px = cx - r.left, py = cy - r.top;
  v.panX = px - (px - v.panX) * f; v.panY = py - (py - v.panY) * f; v.zoom = z;
  applyTransform(); save();
}
function animateView(target) {
  const v = viewOf(activeBoard()); const from = { zoom: v.zoom, panX: v.panX, panY: v.panY };
  const t0 = performance.now(), dur = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;
  const step = (now) => {
    const p = dur ? Math.min(1, (now - t0) / dur) : 1; const e = 1 - Math.pow(1 - p, 3);
    v.zoom = from.zoom + (target.zoom - from.zoom) * e; v.panX = from.panX + (target.panX - from.panX) * e; v.panY = from.panY + (target.panY - from.panY) * e;
    applyTransform(); if (p < 1) requestAnimationFrame(step); else save();
  };
  requestAnimationFrame(step);
}
function fitTo(notes, maxZoom = 1.2) {
  const b = contentBounds(notes); if (!b) return;
  const pad = 48, W = vpEl.clientWidth, H = vpEl.clientHeight - railInset();
  const z = clamp(Math.min(W / (b.w + pad * 2), H / (b.h + pad * 2)), 0.22, maxZoom);
  animateView({ zoom: z, panX: W / 2 - (b.x + b.w / 2) * z, panY: H / 2 - (b.y + b.h / 2) * z });
}
/** Pans (without zooming) so the note is fully in view. */
function reveal(n) {
  const v = viewOf(activeBoard()); const W = vpEl.clientWidth, H = vpEl.clientHeight - railInset();
  const l = n.x * v.zoom + v.panX, t = n.y * v.zoom + v.panY, r = l + n.w * v.zoom, b = t + n.h * v.zoom;
  if (l >= 16 && t >= 16 && r <= W - 16 && b <= H - 16) return;
  animateView({ zoom: v.zoom, panX: W / 2 - (n.x + n.w / 2) * v.zoom, panY: H / 2 - (n.y + n.h / 2) * v.zoom });
}
function zoomStep(f) { const r = vpEl.getBoundingClientRect(); zoomAt(f, r.left + r.width / 2, r.top + (r.height - railInset()) / 2); }
function resetZoom() { const v = viewOf(activeBoard()); const W = vpEl.clientWidth, H = vpEl.clientHeight - railInset(); const c = { x: (W / 2 - v.panX) / v.zoom, y: (H / 2 - v.panY) / v.zoom }; animateView({ zoom: 1, panX: W / 2 - c.x, panY: H / 2 - c.y }); }

/** Every selected note id: the multi-selection, or the single selected note. */
function selectedIds() { return S.multi.size > 1 ? [...S.multi] : S.sel ? [S.sel] : []; }
function setSelection(ids) {
  ids = [...new Set(ids)];
  const one = ids.length === 1 ? ids[0] : null;
  if (S.editingId && S.editingId !== one) commitEdit();
  S.sel = one;
  S.multi = new Set(ids.length > 1 ? ids : []);
  $$('.note').forEach((el) => el.classList.toggle('selected', ids.includes(el.dataset.id)));
  $('#world').classList.toggle('multi-sel', ids.length > 1);
  renderLinks(); positionNoteBar(); drawOverview(); renderRail();
}
function select(id) { setSelection(id ? [id] : []); }
function updateMultiBar() {
  let bar = $('#multi-bar');
  const n = S.multi.size; $('#world').classList.toggle('multi-sel', n > 1);
  if (n < 2 || S.tool !== 'select' || S.editingId) { bar?.classList.remove('show'); return; }
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'multi-bar'; bar.className = 'overlay float';
    bar.innerHTML = '<span class="count"></span><button type="button" data-multi="send">Send to…</button><button type="button" data-multi="delete">Delete</button><button type="button" data-multi="clear">Clear</button>';
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-multi]'); if (!btn) return;
      if (btn.dataset.multi === 'send') window.PaperDeskSend?.open('selection');
      else if (btn.dataset.multi === 'delete') deleteNotes(selectedIds()); else setSelection([]);
    });
    vpEl.appendChild(bar);
  }
  $('.count', bar).textContent = `${n} notes selected`;
  bar.classList.add('show');
}
function commitEdit() {
  const id = S.editingId; if (!id) return;
  const el = $(`.note[data-id="${id}"]`); const n = findNote(id);
  S.editingId = null;
  if (el && n) {
    const title = $('.edit-title', el)?.value ?? n.title, body = $('.edit-body', el)?.value ?? n.body;
    if (title !== n.title || body !== n.body) { pushUndo('content_' + id); n.title = title; n.body = body; }
  }
  renderAll({ preview: false });
}
function startEdit(id) { S.sel = id; S.editingId = id; renderCanvas(); }

vpEl.addEventListener('pointerdown', (e) => {
  if (e.button === 2) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    gesture = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    return;
  }
  const target = e.target;
  if (target.closest('input, textarea, button, label.task, .link-pill, [contenteditable]')) return;
  const noteEl = target.closest('.note');
  const handle = target.closest('.handle');
  const w = toWorld(e.clientX, e.clientY);
  const v = viewOf(activeBoard());
  menuClose?.();

  if (S.tool === 'draw') {
    const onNote = S.drawMode === 'scribble' && noteEl ? findNote(noteEl.dataset.id) : null;
    const o = onNote ? { x: onNote.x, y: onNote.y } : { x: 0, y: 0 };
    const p = [w.x - o.x, w.y - o.y];
    gesture = { kind: 'ink', note: onNote, o, start: p, stroke: newStroke(p) };
    live.ink = onNote ? null : gesture.stroke;
  } else if (S.tool === 'erase') {
    gesture = { kind: 'erase', last: w, hit: new Set(), undone: false };
    eraseAt(gesture, w);
  } else if (handle && noteEl) {
    const n = findNote(noteEl.dataset.id);
    gesture = { kind: 'resize', note: n, h: handle.dataset.h, sx: w.x, sy: w.y, o: { x: n.x, y: n.y, w: n.w, h: n.h }, moved: false };
  } else if (noteEl && S.tool !== 'pan') {
    const id = noteEl.dataset.id; const n = findNote(id);
    if (S.tool === 'link') {
      if (!S.pendingLink) { S.pendingLink = id; renderCanvas(); }
      else if (S.pendingLink === id) { S.pendingLink = null; renderCanvas(); }
      else { const src = S.pendingLink; S.pendingLink = null; createLink(src, id, S.linkGroup); }
      return;
    }
    if (S.editingId === id) return;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    if (additive) {
      const ids = new Set(selectedIds());
      if (ids.has(id)) ids.delete(id); else ids.add(id);
      setSelection([...ids]);
      return;
    }
    const inGroup = S.multi.size > 1 && S.multi.has(id);
    if (!inGroup && (S.sel !== id || S.multi.size)) select(id);
    const group = (inGroup ? [...S.multi].map(findNote).filter(Boolean) : [n]).map((m) => ({ n: m, ox: m.x, oy: m.y, pinned: m.badges.includes('pin') }));
    gesture = { kind: 'note', note: n, group, collapse: inGroup, sx: e.clientX, sy: e.clientY, ox: n.x, oy: n.y, moved: false, pinned: group.every((m) => m.pinned) };
  } else if (S.tool === 'select' && e.button === 0 && !e.altKey && e.pointerType !== 'touch' && activeBoard().viewMode === 'freeform') {
    // Drag on empty paper draws a selection box. Pan with the Pan tool (H), middle mouse, Alt-drag or touch.
    const r = vpEl.getBoundingClientRect();
    gesture = { kind: 'marquee', sx: e.clientX, sy: e.clientY, r, add: e.shiftKey || e.ctrlKey || e.metaKey, base: selectedIds(), moved: false, world: w };
  } else {
    gesture = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: v.panX, oy: v.panY, moved: false, world: w };
    if (S.tool === 'pan') vpEl.classList.add('panning');
  }
  vpEl.setPointerCapture(e.pointerId);
});

vpEl.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId)) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!gesture) return;
  if (gesture.kind === 'pinch' && pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const dist = Math.hypot(a.x - b.x, a.y - b.y); const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const v = viewOf(activeBoard()); v.panX += mid.x - gesture.mid.x; v.panY += mid.y - gesture.mid.y;
    zoomAt(dist / gesture.dist, mid.x, mid.y);
    gesture.dist = dist; gesture.mid = mid;
    return;
  }
  const v = viewOf(activeBoard());
  if (gesture.kind === 'pan') {
    const dx = e.clientX - gesture.sx, dy = e.clientY - gesture.sy;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    gesture.moved = true; v.panX = gesture.ox + dx; v.panY = gesture.oy + dy; applyTransform();
  } else if (gesture.kind === 'marquee') {
    const g = gesture;
    if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 4) return;
    g.moved = true;
    let box = $('#marquee');
    if (!box) { box = document.createElement('div'); box.id = 'marquee'; vpEl.appendChild(box); $('#note-bar').classList.remove('show'); }
    const x1 = Math.min(g.sx, e.clientX), y1 = Math.min(g.sy, e.clientY), x2 = Math.max(g.sx, e.clientX), y2 = Math.max(g.sy, e.clientY);
    Object.assign(box.style, { left: x1 - g.r.left + 'px', top: y1 - g.r.top + 'px', width: x2 - x1 + 'px', height: y2 - y1 + 'px' });
    const a = toWorld(x1, y1), b = toWorld(x2, y2);
    const hit = visibleNotes().filter((n) => n.x < b.x && n.x + n.w > a.x && n.y < b.y && n.y + n.h > a.y).map((n) => n.id);
    g.ids = g.add ? [...new Set([...g.base, ...hit])] : hit;
    $$('.note').forEach((el) => el.classList.toggle('selected', g.ids.includes(el.dataset.id)));
    $('#world').classList.toggle('multi-sel', g.ids.length > 1);
  } else if (gesture.kind === 'note') {
    const dx = (e.clientX - gesture.sx) / v.zoom, dy = (e.clientY - gesture.sy) / v.zoom;
    if (!gesture.moved && Math.hypot(dx, dy) * v.zoom < 4) return;
    if (gesture.pinned) { if (!warnedPin) { warnedPin = true; toast('This note is pinned. Remove the pin to move it.'); } return; }
    if (!gesture.moved) { pushUndo(); gesture.moved = true; $('#note-bar').classList.remove('show'); $('#multi-bar')?.classList.remove('show'); }
    for (const m of gesture.group) {
      if (m.pinned) continue;
      m.n.x = m.ox + dx; m.n.y = m.oy + dy;
      const el = $(`.note[data-id="${m.n.id}"]`); if (el) { el.style.left = m.n.x + 'px'; el.style.top = m.n.y + 'px'; el.classList.add('dragging'); }
    }
    linksSoon(); overviewSoon();
  } else if (gesture.kind === 'resize') {
    const w = toWorld(e.clientX, e.clientY); const n = gesture.note, o = gesture.o, dx = w.x - gesture.sx, dy = w.y - gesture.sy;
    if (!gesture.moved) { if (Math.hypot(dx, dy) * v.zoom < 3) return; pushUndo(); gesture.moved = true; }
    if (gesture.h.includes('r')) n.w = clamp(o.w + dx, 160, 900); else { n.w = clamp(o.w - dx, 160, 900); n.x = o.x + o.w - n.w; }
    if (gesture.h.includes('b')) n.h = clamp(o.h + dy, 96, 750); else { n.h = clamp(o.h - dy, 96, 750); n.y = o.y + o.h - n.h; }
    const el = $(`.note[data-id="${n.id}"]`); if (el) Object.assign(el.style, { left: n.x + 'px', top: n.y + 'px', width: n.w + 'px', height: n.h + 'px' });
    linksSoon();
  } else if (gesture.kind === 'ink') {
    const g = gesture, w = toWorld(e.clientX, e.clientY), p = [w.x - g.o.x, w.y - g.o.y], st = g.stroke;
    if (st.kind === 'shape') st.points = shapePoints(st.shape, g.start, p, e.shiftKey, st.width);
    else if (e.shiftKey) st.points = [g.start, p];
    else st.points.push(p);
    if (!g.note) { inkSoon(); return; }
    const el = $(`.note[data-id="${g.note.id}"]`); if (!el) return;
    let svg = $('.scribbles.live', el);
    if (!svg) { el.insertAdjacentHTML('beforeend', `<svg class="scribbles live" width="${g.note.w}" height="${g.note.h}"></svg>`); svg = $('.scribbles.live', el); }
    svg.innerHTML = inkSvg(st);
  } else if (gesture.kind === 'erase') {
    eraseAt(gesture, toWorld(e.clientX, e.clientY));
  }
});

/* Eraser: walks from the last pointer position to this one in small steps,
   splitting pen and highlighter strokes, removing shapes whole, and (in
   "Ink and notes" mode) marking notes to delete when the drag ends. */
function eraseAt(g, w) {
  const z = viewOf(activeBoard()).zoom, r = (ERASE_PX[S.pen.eraseSize] || 16) / z;
  const n = Math.max(1, Math.ceil(Math.hypot(w.x - g.last.x, w.y - g.last.y) / (r / 2)));
  const board = activeBoard(), notes = visibleNotes(board);
  const touched = new Set(); let boardChanged = false;
  const firstChange = () => { if (!g.undone) { pushUndo(); g.undone = true; } };
  for (let i = 1; i <= n; i++) {
    const p = [g.last.x + (w.x - g.last.x) * (i / n), g.last.y + (w.y - g.last.y) * (i / n)];
    const res = eraseStrokes(board.strokes || [], p, r);
    if (res) { firstChange(); board.strokes = res; boardChanged = true; }
    for (const note of notes) {
      if (note.type !== 'drawing' && note.scribbles?.length && p[0] >= note.x - r && p[0] <= note.x + note.w + r && p[1] >= note.y - r && p[1] <= note.y + note.h + r) {
        const rn = eraseStrokes(note.scribbles, [p[0] - note.x, p[1] - note.y], r);
        if (rn) { firstChange(); note.scribbles = rn; touched.add(note); }
      }
      const inside = p[0] >= note.x && p[0] <= note.x + note.w && p[1] >= note.y && p[1] <= note.y + note.h;
      if (S.pen.erase === 'all' && inside && !note.badges.includes('pin') && !g.hit.has(note.id)) {
        g.hit.add(note.id); $(`.note[data-id="${note.id}"]`)?.classList.add('erase-hit');
      }
    }
  }
  g.last = w;
  if (boardChanged) renderInk();
  for (const note of touched) { const svg = $(`.note[data-id="${note.id}"] > svg.scribbles:not(.live)`); if (svg) svg.innerHTML = inkLayer(note.scribbles); }
}
function moveEraseRing(e) {
  if (S.tool !== 'erase') return;
  let ring = $('#erase-ring');
  if (!ring) { ring = document.createElement('div'); ring.id = 'erase-ring'; vpEl.appendChild(ring); }
  const r = vpEl.getBoundingClientRect(), d = (ERASE_PX[S.pen.eraseSize] || 16) * 2;
  Object.assign(ring.style, { left: e.clientX - r.left + 'px', top: e.clientY - r.top + 'px', width: d + 'px', height: d + 'px' });
}
vpEl.addEventListener('pointermove', moveEraseRing);
function endPointer(e) {
  pointers.delete(e.pointerId);
  vpEl.classList.remove('panning');
  if (!gesture) return;
  const g = gesture;
  if (g.kind === 'pinch') { if (pointers.size < 2) gesture = null; return; }
  gesture = null;
  const snap = (x) => Math.round(x / 8) * 8;
  if (g.kind === 'marquee' && g.moved) { $('#marquee')?.remove(); setSelection(g.ids || []); return; }
  if (g.kind === 'pan' || g.kind === 'marquee') {
    if (g.kind === 'pan' && g.moved) { save(); drawOverview(); return; }
    if (g.kind === 'marquee' && g.add) return;
    if (S.tool === 'text') { addNote({ type: 'text', x: g.world.x - 16, y: g.world.y - 20 }, { edit: true }); S.tool = 'select'; renderAll({ preview: false }); return; }
    if (S.editingId) commitEdit();
    if (S.pendingLink) { S.pendingLink = null; renderCanvas(); } else if (S.sel || S.multi.size) select(null);
  } else if (g.kind === 'note') {
    if (g.moved) {
      // Snap the group as a whole so the notes keep their spacing.
      const anchor = g.group.find((m) => !m.pinned);
      if (anchor) { const ddx = snap(anchor.n.x) - anchor.n.x, ddy = snap(anchor.n.y) - anchor.n.y; for (const m of g.group) if (!m.pinned) { m.n.x += ddx; m.n.y += ddy; } }
      for (const f of ext.notesDropped) f(g.group.filter((m) => !m.pinned).map((m) => m.n), activeBoard(), { kind: 'move' });
      renderAll({ preview: false });
    }
    else if (g.collapse) select(g.note.id);
  } else if (g.kind === 'resize') {
    if (!g.moved) return;
    Object.assign(g.note, { x: snap(g.note.x), y: snap(g.note.y), w: snap(g.note.w), h: snap(g.note.h) });
    for (const f of ext.notesDropped) f([g.note], activeBoard(), { kind: 'resize' });
    renderAll({ preview: false });
  } else if (g.kind === 'ink') {
    const st = g.stroke, xs = st.points.map((q) => q[0]), ys = st.points.map((q) => q[1]);
    const big = st.points.length > 1 && Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) >= 2;
    live.ink = null;
    if (big) { pushUndo(); if (g.note) (g.note.scribbles = g.note.scribbles || []).push(st); else { const ab = activeBoard(); (ab.strokes = ab.strokes || []).push(st); } }
    if (g.note) renderCanvas(); else renderInk();
    renderRail(); save();
  } else if (g.kind === 'erase') {
    $$('.note.erase-hit').forEach((el) => el.classList.remove('erase-hit'));
    if (g.hit.size) {
      if (!g.undone) pushUndo();
      const gone = g.hit;
      for (const b of S.boards) { b.notes = b.notes.filter((n) => !gone.has(n.id)); b.links = b.links.filter((l) => !gone.has(l.src) && !gone.has(l.dst)); }
      if (gone.has(S.sel)) S.sel = null;
      S.multi.clear();
      renderAll(); toast(gone.size === 1 ? 'Erased 1 note' : `Erased ${gone.size} notes`, true); return;
    }
    if (g.undone) { renderCanvas(); renderRail(); save(); }
  }
}
vpEl.addEventListener('pointerup', endPointer);
vpEl.addEventListener('pointercancel', endPointer);

vpEl.addEventListener('dblclick', (e) => {
  if (S.tool !== 'select') return;
  const noteEl = e.target.closest('.note');
  if (noteEl) {
    if (e.target.closest('input, textarea, button, label.task')) return;
    const n = findNote(noteEl.dataset.id);
    if (n.type === 'text' || n.type === 'drawing') startEdit(n.id); else openPreview(n.id);
    return;
  }
  const w = toWorld(e.clientX, e.clientY);
  addNote({ type: 'text', x: w.x - 16, y: w.y - 20 }, { edit: true });
});
vpEl.addEventListener('contextmenu', (e) => {
  if (e.target.closest('.note, input, textarea')) return;
  e.preventDefault(); openPalette(toWorld(e.clientX, e.clientY));
});
// The scroll wheel always zooms around the cursor (drag the paper to pan).
// Trackpad pinches arrive as ctrl+wheel with small deltas, so they get a stronger factor.
vpEl.addEventListener('wheel', (e) => {
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? vpEl.clientHeight : 1;
  const dy = clamp((Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * unit, -240, 240);
  zoomAt(Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
}, { passive: false });

// Clicks inside notes: checkboxes, play, refresh, launch, link pills
vpEl.addEventListener('change', (e) => {
  const cb = e.target.closest('input[data-task]'); if (!cb) return;
  const n = findNote(cb.closest('.note').dataset.id); pushUndo(); n.tasks[+cb.dataset.task].done = cb.checked; renderAll();
});
vpEl.addEventListener('click', (e) => {
  const pill = e.target.closest('.link-pill'); if (pill) { editLinkDialog(pill.dataset.link); return; }
  const noteEl = e.target.closest('.note'); if (!noteEl) return;
  const n = findNote(noteEl.dataset.id);
  if (e.target.closest('[data-play]')) playNote(n);
  else if (e.target.closest('[data-refresh]')) reloadPreview(n);
  else if (e.target.closest('[data-launch]')) openNative(n);
  else if (e.target.closest('[data-max]')) maximize(n.id);
});
vpEl.addEventListener('focusout', (e) => {
  if (!S.editingId) return;
  const el = $(`.note[data-id="${S.editingId}"]`);
  setTimeout(() => { if (S.editingId && el && !el.contains(document.activeElement)) commitEdit(); }, 0);
});
vpEl.addEventListener('keydown', (e) => {
  if (S.editingId && e.target.closest('.note.editing')) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); commitEdit(); $(`.note[data-id="${S.sel}"]`)?.focus(); }
    else if (e.key === 'Enter' && e.target.classList.contains('edit-title')) { e.preventDefault(); $('.edit-body', e.target.closest('.note')).focus(); }
    return;
  }
  const noteEl = e.target.closest('.note');
  if (noteEl && e.target === noteEl) {
    if (e.key === 'Enter') { e.preventDefault(); const n = findNote(noteEl.dataset.id); if (n.type === 'text' || n.type === 'drawing') startEdit(n.id); else openPreview(n.id); }
    else if (e.key.startsWith('Arrow') && S.sel === noteEl.dataset.id) {
      e.preventDefault(); const n = findNote(S.sel); if (n.badges.includes('pin')) return;
      pushUndo('nudge_' + n.id); const step = e.shiftKey ? 40 : 8;
      n.x = n.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0);
      n.y = n.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
      for (const f of ext.notesDropped) f([n], activeBoard(), { kind: 'nudge' });
      renderCanvas(); save(); $(`.note[data-id="${n.id}"]`)?.focus();
    }
  }
});
vpEl.addEventListener('focusin', (e) => {
  const noteEl = e.target.closest('.note');
  if (noteEl && e.target === noteEl && S.sel !== noteEl.dataset.id && !gesture) { S.sel = noteEl.dataset.id; renderLinks(); positionNoteBar(); $$('.note.selected').forEach((x) => x.classList.remove('selected')); noteEl.classList.add('selected'); }
});

// Badge drag & drop, file drop
vpEl.addEventListener('dragover', (e) => {
  e.preventDefault();
  $$('.note.drop').forEach((x) => x.classList.remove('drop'));
  if (e.dataTransfer.types.includes('text/badge')) e.target.closest('.note')?.classList.add('drop');
});
vpEl.addEventListener('dragleave', (e) => { if (!vpEl.contains(e.relatedTarget)) $$('.note.drop').forEach((x) => x.classList.remove('drop')); });
vpEl.addEventListener('drop', (e) => {
  e.preventDefault();
  $$('.note.drop').forEach((x) => x.classList.remove('drop'));
  const badge = e.dataTransfer.getData('text/badge');
  const noteEl = e.target.closest('.note');
  if (badge && noteEl) { const n = findNote(noteEl.dataset.id); toggleBadge(n.id, badge, true); toast(`${B[badge].label} added to “${n.title || 'Untitled'}”`, true); return; }
  if (e.dataTransfer.files?.length) addFiles([...e.dataTransfer.files], toWorld(e.clientX, e.clientY));
  else { const text = e.dataTransfer.getData('text/plain'); if (text) { const w = toWorld(e.clientX, e.clientY); PAL.at = w; placeTextDirect(text, w); } }
});
function placeTextDirect(text, at) {
  const t = text.trim(); if (!t) return;
  if (isUrl(t)) addNote({ type: 'webPreview', title: host(t).split('/')[0], url: t, w: 270, h: 240, ...(at || {}) });
  else { const lines = t.split('\n'); addNote({ type: 'text', title: lines[0], body: lines.slice(1).join('\n').trim(), ...(at || {}) }); }
  toast(isUrl(t) ? 'Link added as a web snapshot' : 'Pasted onto the desk', true);
}

/* ------------------------------------------------------------------
   Wiring — chrome, rail, preview, keyboard
   ------------------------------------------------------------------ */
function switchTo(id) {
  if (S.editingId) commitEdit();
  S.activeId = id; S.sel = null; S.multi.clear(); S.previewId = null; S.maxId = null; S.pendingLink = null;
  renderAll();
}
function setTool(t) {
  if (S.editingId) commitEdit();
  S.tool = t; S.pendingLink = null;
  if (t !== 'select') S.trayOpen = false;
  renderCanvas(); renderRail();
}
/* ------------------------------------------------------------------
   Quick Look (centered pop-up that zooms out of the note) and
   Expand to canvas (the note grows to fill the workspace)
   ------------------------------------------------------------------ */
const VIEW = { qlClosing: false, maxClosing: false };
const EASE_OUT = 'cubic-bezier(.2,.8,.2,1)', EASE_IN = 'cubic-bezier(.4,0,.7,.2)';
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const stopAnims = (el) => el?.getAnimations().forEach((a) => a.cancel());

/** The note's rect on screen, or null when it isn't visible. */
function noteScreenRect(id) {
  const el = activeBoard().viewMode === 'freeform' ? $(`.note[data-id="${id}"]`) : $(`#structured [data-open="${id}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return null;
  return r;
}
/** Transform that maps the panel onto rect r (uniform scale, like macOS Quick Look). */
function zoomFrom(panel, r) {
  if (!r) return 'translateY(16px) scale(.92)';
  const p = panel.getBoundingClientRect();
  const s = clamp(Math.max(r.width / p.width, r.height / p.height), 0.06, 1);
  return `translate(${r.left + r.width / 2 - (p.left + p.width / 2)}px, ${r.top + r.height / 2 - (p.top + p.height / 2)}px) scale(${s})`;
}

function openPreview(id) {
  if (!findNote(id)) return;
  if (S.editingId) commitEdit();
  const wasOpen = !!S.previewId && !VIEW.qlClosing;
  VIEW.qlClosing = false;
  S.previewId = id; S.sel = id;
  renderAll();
  const ql = $('#ql'), bd = $('#ql-backdrop');
  ql.focus({ preventScroll: true });
  if (wasOpen) return;
  stopAnims(ql); stopAnims(bd);
  const d = reducedMotion() ? 1 : 320;
  ql.animate([{ transform: zoomFrom(ql, noteScreenRect(id)), opacity: 0.2 }, { opacity: 1, offset: 0.45 }, { transform: 'none', opacity: 1 }], { duration: d, easing: EASE_OUT });
  bd.animate([{ opacity: 0 }, { opacity: 1 }], { duration: d, easing: 'ease-out' });
}
function closePreview({ instant = false, refocus = true } = {}) {
  const id = S.previewId; if (!id || VIEW.qlClosing) return;
  const ql = $('#ql'), bd = $('#ql-backdrop');
  const done = () => {
    VIEW.qlClosing = false; stopAnims(ql); stopAnims(bd);
    S.previewId = null; renderAll();
    if (refocus) (S.maxId ? $('#maxview') : $(`.note[data-id="${id}"]`))?.focus({ preventScroll: true });
  };
  if (instant || reducedMotion()) { done(); return; }
  VIEW.qlClosing = true;
  const a = ql.animate([{ transform: 'none', opacity: 1 }, { opacity: 0.9, offset: 0.6 }, { transform: zoomFrom(ql, S.maxId ? null : noteScreenRect(id)), opacity: 0 }], { duration: 220, easing: EASE_IN, fill: 'forwards' });
  bd.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, fill: 'forwards' });
  a.finished.then(done, done);
}
function stepPreview(dir) {
  const list = browseList(); if (!list.length) return;
  const i = list.findIndex((x) => x.id === S.previewId);
  const n = list[(i + dir + list.length) % list.length];
  S.previewId = n.id; S.sel = n.id;
  if (activeBoard().viewMode === 'freeform') reveal(n);
  renderAll();
  $('#ql .v-main')?.animate([{ opacity: 0.25, transform: `translateX(${dir * 18}px)` }, { opacity: 1, transform: 'none' }], { duration: reducedMotion() ? 1 : 180, easing: EASE_OUT });
}

/** CSS inset() that clips the workspace down to rect r. */
function insetFor(r) {
  const ws = $('#workspace').getBoundingClientRect();
  if (!r) { const ix = ws.width * 0.2, iy = ws.height * 0.2; return `inset(${iy}px ${ix}px ${iy}px ${ix}px round 12px)`; }
  const f = (v) => Math.max(0, v).toFixed(1) + 'px';
  return `inset(${f(r.top - ws.top)} ${f(ws.right - r.right)} ${f(ws.bottom - r.bottom)} ${f(r.left - ws.left)} round 10px)`;
}
function maximize(id) {
  if (!findNote(id)) return;
  if (S.editingId) commitEdit();
  let origin = noteScreenRect(id);
  if (S.previewId) { origin = $('#ql').getBoundingClientRect(); closePreview({ instant: true, refocus: false }); }
  VIEW.maxClosing = false;
  S.maxId = id; S.sel = id;
  renderAll();
  const mv = $('#maxview'); stopAnims(mv);
  const d = reducedMotion() ? 1 : 340;
  mv.animate([{ clipPath: insetFor(origin) }, { clipPath: 'inset(0px 0px 0px 0px round 0px)' }], { duration: d, easing: EASE_OUT });
  $('.mv-inner', mv)?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: d * 0.7, easing: 'ease-out' });
  $('[data-v="restore"]', mv)?.focus({ preventScroll: true });
}
function restoreMax() {
  const id = S.maxId; if (!id || VIEW.maxClosing) return;
  const mv = $('#maxview');
  const done = () => {
    VIEW.maxClosing = false; stopAnims(mv);
    S.maxId = null; renderAll();
    $(`.note[data-id="${id}"]`)?.focus({ preventScroll: true });
  };
  if (reducedMotion()) { done(); return; }
  VIEW.maxClosing = true;
  const a = mv.animate([{ clipPath: 'inset(0px 0px 0px 0px round 0px)' }, { clipPath: insetFor(noteScreenRect(id)) }], { duration: 260, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' });
  $('.mv-inner', mv)?.animate([{ opacity: 1 }, { opacity: 0.3 }], { duration: 260, fill: 'forwards' });
  a.finished.then(done, done);
}
/** Keeps Tab inside a modal. */
function trapTab(e, root) {
  const f = $$('button:not([disabled]), input, textarea, select, [tabindex="0"]', root).filter((x) => x.offsetParent !== null);
  if (!f.length) return;
  const first = f[0], last = f[f.length - 1], a = document.activeElement;
  if (e.shiftKey && (a === first || a === root)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (a === last || !root.contains(a))) { e.preventDefault(); first.focus(); }
}
function toggleTidy() {
  const b = activeBoard(); if (b.isGroup) return;
  pushUndo();
  if (!b.tidy) {
    const cols = Math.max(1, Math.min(5, Math.floor((vpEl.clientWidth - 80) / 300)));
    b.notes.forEach((n, i) => { n.saved = { x: n.x, y: n.y, w: n.w, h: n.h }; n.x = 56 + (i % cols) * 300; n.y = 48 + Math.floor(i / cols) * 220; n.w = 270; n.h = 190; });
    b.tidy = true;
  } else {
    b.notes.forEach((n) => { if (n.saved) Object.assign(n, n.saved); delete n.saved; });
    b.tidy = false;
  }
  renderAll();
}

$('#tabs').addEventListener('click', (e) => {
  if (e.target.closest('#new-desk')) { newDesk(); return; }
  const t = e.target.closest('[data-tab]'); if (t) switchTo(t.dataset.tab);
});
$('#tabs').addEventListener('contextmenu', (e) => {
  const t = e.target.closest('.tab:not(.group)'); if (!t) return;
  e.preventDefault(); deskMenu(t, t.dataset.tab);
});
$$('.topbar .seg button').forEach((b) => b.addEventListener('click', () => setViewGroup(b.dataset.view)));
$('#tidy-btn').addEventListener('click', toggleTidy);
$('#sync-btn').addEventListener('click', syncDialog);
$('#theme-btn').addEventListener('click', () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; renderAll({ preview: false }); });
$('#desk-switch').addEventListener('click', deskSheet);
$('#view-toggle-phone').addEventListener('click', () => setViewGroup(activeBoard().viewMode === 'freeform' ? 'list' : 'canvas'));
$('#more-phone').addEventListener('click', (e) => {
  const b = activeBoard();
  showMenu(e.currentTarget, [
    // the view buttons are hidden on small screens
    b.viewMode === 'kanban' ? { label: 'Canvas view', icon: 'canvas', action: () => setViewGroup('canvas') } : { label: 'Kanban board', icon: 'kanban', action: () => setViewGroup('kanban') },
    ...(b.viewMode === 'freeform' && !b.isGroup ? [{ label: b.tidy ? 'Undo tidy' : 'Tidy up', icon: 'tidy', action: toggleTidy }] : []),
    { label: 'Redo', icon: 'redo', disabled: !S.redo.length, action: redo },
    { label: 'Grid view', icon: 'grid', action: () => setViewGroup('grid') },
    // top-bar buttons that do not fit on a phone (added by look.js, savedviews.js and fences.js)
    ...[['look-btn', 'Look', 'palette'], ['views-btn', 'Saved views', 'layers'], ['fence-btn', 'Frames', 'fence']]
      .filter(([id]) => $('#' + id)).map(([id, label, ic]) => ({ label, icon: ic, action: () => $('#' + id).click() })),
    { label: 'Sync and backup', icon: 'cloud', action: syncDialog },
    { label: S.theme === 'dark' ? 'Warm paper theme' : 'Dark slate theme', icon: S.theme === 'dark' ? 'sun' : 'moon', action: () => { S.theme = S.theme === 'dark' ? 'light' : 'dark'; renderAll({ preview: false }); } },
    ...(installPrompt ? [{ label: 'Install app', icon: 'download', action: () => { installPrompt.prompt(); installPrompt = null; } }] : []),
  ]);
});
const searchBox = $('#search-box'), searchInput = $('#search');
// Typing in Quick Look redraws the canvas behind it at most once a frame.
let redrawFrame = 0;
function redrawSoon() { if (!redrawFrame) redrawFrame = requestAnimationFrame(() => { redrawFrame = 0; renderTopbar(); renderMain(); }); }
let searchTimer = 0;
searchInput.addEventListener('input', () => { S.search = searchInput.value; S.sel = null; S.multi.clear(); clearTimeout(searchTimer); searchTimer = setTimeout(renderMain, 120); });
searchBox.addEventListener('click', () => { searchBox.classList.add('open'); searchInput.focus(); });
searchInput.addEventListener('blur', () => { if (!searchInput.value) searchBox.classList.remove('open'); });
searchInput.addEventListener('keydown', (e) => { if (e.key === 'Escape') { searchInput.value = ''; S.search = ''; renderMain(); searchInput.blur(); } });

$('#group-rename').addEventListener('click', async () => {
  const b = activeBoard(); if (!b.isGroup) return;
  const v = await promptText('Rename group', 'Group name', b.groupName, 'Rename');
  if (!v || v === b.groupName) return;
  pushUndo();
  for (const d of S.boards) {
    for (const l of d.links) if ((l.group || '').trim() === b.groupName) l.group = v;
    if (d.groupInk?.[b.groupName]) { d.groupInk[v] = d.groupInk[b.groupName]; delete d.groupInk[b.groupName]; }
  }
  if (S.linkGroup === b.groupName) S.linkGroup = v;
  S.groupViews['group:' + v] = S.groupViews[b.id];
  S.activeId = 'group:' + v; renderAll();
});
$('#group-ungroup').addEventListener('click', async () => {
  const b = activeBoard(); if (!b.isGroup) return;
  if (!(await confirmDialog(`Ungroup “${b.groupName}”?`, 'The links stay on their desks, but this group canvas tab goes away.', 'Ungroup', true))) return;
  pushUndo();
  for (const d of S.boards) for (const l of d.links) if ((l.group || '').trim() === b.groupName) l.group = '';
  S.activeId = S.boards[0].id; renderAll(); toast('Group removed', true);
});

// Note action bar
$('#note-bar').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]'); const n = S.sel && findNote(S.sel); if (!b || !n) return;
  const act = b.dataset.act;
  if (act === 'preview') openPreview(n.id);
  else if (act === 'maximize') maximize(n.id);
  else if (act === 'open') openNative(n);
  else if (act === 'link') linkDialog(n.id);
  else if (act === 'delete') deleteNote(n.id);
  else if (act === 'send') window.PaperDeskSend?.open('note', n.id);
  else if (act === 'ai') window.PaperDeskAI?.noteMenu(n, b);
  else if (act === 'look') window.PaperDeskLook?.open('sel');
  else if (act === 'badges') showMenu(b, BADGES.map((x) => ({ label: x.label, icon: x.icon, checked: hasBadge(n, x.id), action: () => toggleBadge(n.id, x.id) })));
  else if (act === 'move') {
    const owner = ownerBoard(n.id);
    const dests = S.boards.filter((d) => d !== owner);
    showMenu(b, dests.length ? dests.map((d) => ({ label: d.title, hint: String(d.notes.length), action: () => moveNoteToDesk(n, d) })) : [{ label: 'No other desks yet', disabled: true }, { sep: true }, { label: 'New desk…', icon: 'plus', action: newDesk }]);
  } else if (act === 'more') {
    showMenu(b, [
      ...(n.type === 'text' || n.type === 'drawing' ? [{ label: 'Edit text', icon: 'type', hint: 'Enter', action: () => startEdit(n.id) }] : []),
      { label: 'Zoom to note', icon: 'fit', action: () => fitTo([n], Math.max(1, viewOf(activeBoard()).zoom)) },
      { label: n.badges.includes('pin') ? 'Unpin' : 'Pin in place', icon: 'pin', action: () => toggleBadge(n.id, 'pin') },
      ...(n.scribbles?.length ? [{ label: 'Clear ink on note', icon: 'pen', action: () => { pushUndo(); n.scribbles = []; renderAll(); } }] : []),
    ]);
  }
});

// Rail & trays
$('#rail').addEventListener('click', (e) => {
  const t = e.target.closest('[data-tool]'); if (t) { setTool((t.dataset.tool === 'draw' || t.dataset.tool === 'erase') && S.tool === t.dataset.tool ? 'select' : t.dataset.tool); }
});
$('#badge-btn').addEventListener('click', () => { if (S.tool !== 'select') setTool('select'); S.trayOpen = !S.trayOpen; renderRail(); });
$('#close-tray').addEventListener('click', () => { S.trayOpen = false; renderRail(); });
$('#clear-filter').addEventListener('click', () => { S.badgeFilter = null; renderAll({ preview: false }); });
$('#add-btn').addEventListener('click', () => openPalette());
$('#phone-add').addEventListener('click', () => openPalette());
$('#fab').addEventListener('click', () => openPalette());
$('#draw-tray').addEventListener('click', (e) => {
  const m = e.target.closest('[data-draw]'); if (m) { S.drawMode = m.dataset.draw; renderCanvas(); renderRail(); return; }
  const sw = e.target.closest('[data-ink]'); if (sw) { if (S.pen.kind === 'hl') S.pen.hl = sw.dataset.ink; else S.ink = sw.dataset.ink; renderRail(); save(); return; }
  const pk = e.target.closest('[data-kind],[data-shape],[data-fill],[data-size],[data-esize],[data-erase]');
  if (pk) {
    const d = pk.dataset, P = S.pen;
    if (d.kind) P.kind = d.kind; else if (d.shape) { P.shape = d.shape; P.kind = 'shape'; } else if ('fill' in d) P.fill = !P.fill;
    else if (d.size) P.size = d.size; else if (d.esize) P.eraseSize = d.esize; else if (d.erase) P.erase = d.erase;
    renderRail(); save(); return;
  }
  if (e.target.closest('#clear-ink')) { pushUndo(); activeBoard().strokes = []; renderInk(); renderRail(); save(); toast('Ink cleared', true); }
});
$('#badge-chips').addEventListener('click', (e) => {
  const c = e.target.closest('[data-badge]'); if (!c) return;
  if (S.sel) toggleBadge(S.sel, c.dataset.badge);
  else { S.badgeFilter = S.badgeFilter === c.dataset.badge ? null : c.dataset.badge; renderAll({ preview: false }); }
});
$('#badge-chips').addEventListener('dragstart', (e) => {
  const c = e.target.closest('[data-badge]'); if (!c) return;
  e.dataTransfer.setData('text/badge', c.dataset.badge); e.dataTransfer.effectAllowed = 'copy';
});

// History & zoom
$('#undo-btn').addEventListener('click', undo); $('#redo-btn').addEventListener('click', redo); $('#undo-phone').addEventListener('click', undo);
$('#zoom-in').addEventListener('click', () => zoomStep(1.25)); $('#zoom-out').addEventListener('click', () => zoomStep(0.8));
$('#zoom-pct').addEventListener('click', resetZoom);
$('#zoom-fit').addEventListener('click', () => fitTo(visibleNotes())); $('#fit-phone').addEventListener('click', () => fitTo(visibleNotes()));
$('#map-btn').addEventListener('click', () => { S.showMap = !S.showMap; renderCanvas(); save(); });
const ov = $('#overview');
const ovJump = (e) => {
  const o = S._ov; if (!o) return; const r = ov.getBoundingClientRect();
  const wx = (e.clientX - r.left - o.pad) / o.s + o.wx1, wy = (e.clientY - r.top - o.pad) / o.s + o.wy1;
  const v = viewOf(activeBoard()); v.panX = vpEl.clientWidth / 2 - wx * v.zoom; v.panY = (vpEl.clientHeight - railInset()) / 2 - wy * v.zoom; applyTransform();
};
ov.addEventListener('pointerdown', (e) => { ov.setPointerCapture(e.pointerId); ovJump(e); });
ov.addEventListener('pointermove', (e) => { if (e.buttons) ovJump(e); });
ov.addEventListener('pointerup', save);

// Link banner
$('#link-done').addEventListener('click', () => setTool('select'));
$('#link-group').addEventListener('click', async () => { const v = await promptText('Link into group', 'Group name', S.linkGroup, 'Use group'); if (v) { S.linkGroup = v; renderCanvas(); save(); } });

// Structured views
$('#structured').addEventListener('click', (e) => {
  const nat = e.target.closest('[data-native]'); if (nat) { e.stopPropagation(); openNative(findNote(nat.dataset.native)); return; }
  const m = e.target.closest('[data-mode]'); if (m) { const v = viewOf(activeBoard()); v.viewMode = m.dataset.mode; renderAll({ preview: false }); return; }
  const o = e.target.closest('[data-open]'); if (o) openPreview(o.dataset.open);
});
$('#structured').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset.open) openPreview(e.target.dataset.open); });
$('#structured').addEventListener('change', (e) => {
  if (e.target.id === 'type-filter') S.typeFilter = e.target.value || null;
  else if (e.target.id === 'badge-filter') S.badgeFilter = e.target.value || null;
  else return;     // other controls (Kanban cards, quick add) handle their own changes
  renderAll({ preview: false });
});

// Quick Look and expanded-note interactions (shared markup, two roots)
for (const root of [$('#ql'), $('#maxview')]) {
  const noteOf = () => findNote(root.id === 'ql' ? S.previewId : S.maxId);
  root.addEventListener('click', (e) => {
    const n = noteOf(); if (!n) return;
    const un = e.target.closest('[data-unbadge]'); if (un) { toggleBadge(n.id, un.dataset.unbadge); return; }
    const el = e.target.closest('[data-editlink]'); if (el) { editLinkDialog(el.dataset.editlink); return; }
    const b = e.target.closest('[data-v]'); if (!b) return;
    switch (b.dataset.v) {
      case 'close': closePreview(); break;
      case 'prev': stepPreview(-1); break;
      case 'next': stepPreview(1); break;
      case 'info': S.qlInfo = !S.qlInfo; renderViewers(); save(); break;
      case 'max': maximize(n.id); break;
      case 'restore': restoreMax(); break;
      case 'ql': openPreview(n.id); break;
      case 'open': openNative(n); break;
      case 'copy': navigator.clipboard?.writeText(n.url).then(() => toast('Copied to clipboard')); break;
      case 'play': playNote(n); break;
      case 'refresh': reloadPreview(n); break;
      case 'badge-menu': showMenu(b, BADGES.map((x) => ({ label: x.label, icon: x.icon, checked: hasBadge(n, x.id), action: () => toggleBadge(n.id, x.id) }))); break;
      case 'delete': deleteNote(n.id); break;
    }
  });
  root.addEventListener('input', (e) => {
    const n = noteOf(); const f = e.target.dataset?.vf; if (!n || !f) return;
    pushUndo('content_' + n.id);
    if (f === 'title') n.title = e.target.value;
    if (f === 'body') n.body = e.target.value;
    if (f === 'url') n.url = e.target.value.trim();
    redrawSoon(); save();
  });
  root.addEventListener('change', (e) => {
    const n = noteOf(); const cb = e.target.closest('[data-vtask]'); if (!n || !cb) return;
    pushUndo(); n.tasks[+cb.dataset.vtask].done = cb.checked; renderAll();
  });
  root.addEventListener('keydown', (e) => {
    if (e.target.hasAttribute('data-vnewtask') && e.key === 'Enter' && e.target.value.trim()) {
      const n = noteOf(); pushUndo(); n.tasks.push({ title: e.target.value.trim(), done: false }); renderAll(); $('[data-vnewtask]', root)?.focus();
    }
    if (e.target.dataset?.vf === 'title' && e.key === 'Enter') { e.preventDefault(); $('[data-vf="body"]', root)?.focus(); }
  });
}
$('#ql-backdrop').addEventListener('click', () => closePreview());
$('#toast-act').addEventListener('click', () => { const f = toastUndo; toastUndo = null; $('#toast').classList.remove('show'); if (f) f(); else undo(); });

// Keyboard shortcuts
const typing = () => { const a = document.activeElement; return a && (a.matches('input, textarea, select, [contenteditable="true"]')); };
/**
 * The key a shortcut means, by its place on the keyboard (e.code), so shortcuts work the same with a Greek or any
 * other layout: KeyZ is 'z', Digit0 is '0', Equal is '=', Minus is '-'. Other keys fall back to e.key.
 */
const CODE_KEYS = { Equal: '=', Minus: '-', NumpadAdd: '+', NumpadSubtract: '-', Numpad0: '0' };
function keyOf(e) {
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) return c.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  return CODE_KEYS[c] || (e.key || '').toLowerCase();
}
document.addEventListener('keydown', (e) => {
  if ($$('dialog').some((d) => d.open) || menuOpen()) return;
  const mod = e.ctrlKey || e.metaKey; const k = keyOf(e);
  // Quick Look owns the keyboard while it is open.
  if (S.previewId) {
    if (e.key === 'Tab') { trapTab(e, $('#ql')); return; }
    if (e.key === 'Escape') { e.preventDefault(); if (typing()) $('#ql').focus(); else closePreview(); return; }
    if (typing()) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); closePreview(); }
    else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); stepPreview(1); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); stepPreview(-1); }
    else if (k === 'f') { e.preventDefault(); maximize(S.previewId); }
    else if (k === 'i' && !isPhone()) { S.qlInfo = !S.qlInfo; renderViewers(); save(); }
    return;
  }
  // So does the expanded note.
  if (S.maxId) {
    if (e.key === 'Escape') { e.preventDefault(); if (typing()) $('[data-v="restore"]', $('#maxview'))?.focus(); else restoreMax(); return; }
    if (typing()) return;
    if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod || e.altKey) return;
    if (e.key === ' ') { e.preventDefault(); openPreview(S.maxId); }
    else if (k === 'f') { e.preventDefault(); restoreMax(); }
    return;
  }
  if (mod && k === 'k') { e.preventDefault(); searchBox.classList.add('open'); searchInput.focus(); searchInput.select(); return; }
  if (e.key === 'Escape') {
    if (typing()) return;
    S.tool = 'select'; S.trayOpen = false; S.pendingLink = null; S.sel = null; S.multi.clear(); renderCanvas(); renderRail();
    return;
  }
  if (typing()) return;
  if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && k === 'y') { e.preventDefault(); redo(); return; }
  if (mod && k === 'a' && activeBoard().viewMode === 'freeform') { e.preventDefault(); setSelection(visibleNotes().map((n) => n.id)); return; }
  if (mod && k === 'o') { e.preventDefault(); PAL.at = null; pickFiles(); return; }
  if (mod && (k === '=' || k === '+')) { e.preventDefault(); zoomStep(1.25); return; }
  if (mod && k === '-') { e.preventDefault(); zoomStep(0.8); return; }
  if (mod && k === '0') { e.preventDefault(); resetZoom(); return; }
  if (mod || e.altKey) return;
  if (e.shiftKey && e.code === 'Digit1') { fitTo(visibleNotes()); return; }
  if (k === 'f' && S.sel) { e.preventDefault(); maximize(S.sel); return; }
  const tools = { v: 'select', h: 'pan', t: 'text', p: 'draw', e: 'erase', l: 'link' };
  if (tools[k] && activeBoard().viewMode === 'freeform') { setTool(tools[k]); return; }
  if (k === 'b') { if (S.tool !== 'select') setTool('select'); S.trayOpen = !S.trayOpen; renderRail(); return; }
  if (k === 'n') { e.preventDefault(); openPalette(); return; }
  if (k === 'a' && window.PaperDeskAI) { e.preventDefault(); window.PaperDeskAI.open(); return; }
  if (k === 'd' && window.PaperDeskAI) { e.preventDefault(); window.PaperDeskAI.dictate(); return; }
  if (k === 's' && window.PaperDeskSend) { e.preventDefault(); window.PaperDeskSend.open(undefined, undefined, { choose: e.shiftKey }); return; }
  if (e.key === ' ' && S.sel) { e.preventDefault(); openPreview(S.sel); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.multi.size > 1) { e.preventDefault(); deleteNotes(selectedIds()); return; }
  if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); deleteNote(S.sel); }
});
// Paste onto the paper (uses the paste event, so no clipboard permission prompt)
document.addEventListener('paste', (e) => {
  if ($('#palette').open && !PAL.form && !PAL.q.trim()) {
    if (e.clipboardData.files?.length) { e.preventDefault(); addFiles([...e.clipboardData.files], PAL.at); $('#palette').close(); return; }
    const text = e.clipboardData.getData('text/plain'); if (!text.trim()) return;
    e.preventDefault(); placeText(text); return;
  }
  if (typing() || $('#palette').open || $('#dlg').open) return;
  if (e.clipboardData.files?.length) { e.preventDefault(); addFiles([...e.clipboardData.files]); return; }
  const text = e.clipboardData.getData('text/plain'); if (!text.trim()) return;
  e.preventDefault(); placeTextDirect(text);
});

window.addEventListener('resize', () => { renderGroupBar(); renderMain(); renderViewers(); });

/* ------------------------------------------------------------------
   PWA
   ------------------------------------------------------------------ */
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

window.PaperDeskApp = {
  $, $$, esc, icon, MOD, uid, clamp, isPhone,
  TYPES, COMMON_TYPES, URL_TYPES, FILE_TYPES, BADGES, B, INKS,
  S, VIEW, PAL, live, vpEl,
  save, flushSave, pushUndo, undo, redo,
  groupNames, groupIndex, gVars, gColor, groupTabs,
  activeBoard, viewOf, homeBoard, findNote, ownerBoard, linksFor, visibleNotes,
  keyOf, replaceBoards, newNote, change, perFrame, overviewSoon, addNote, freeSpot, deleteNote, moveNoteToDesk, reloadPreview, playNote, toggleBadge, createLink, viewCenter,
  shortAgo, timeAgo, host, emailOf, nameFromEmail, initials, fileName, pathOf,
  renderAll, renderTopbar, renderGroupBar, renderMain, renderCanvas, renderLinks, renderInk, inkSvg, inkLayer, showMenu,
  applyTransform, positionNoteBar, drawOverview, renderRail, renderStructured, renderViewers,
  toWorld, zoomAt, animateView, fitTo, reveal, zoomStep, resetZoom,
  select, setSelection, selectedIds, deleteNotes, commitEdit, startEdit, switchTo, setTool, setViewGroup,
  openPreview, closePreview, stepPreview, maximize, restoreMax, toggleTidy,
  toast, showMenu, closeMenu, menuOpen, openDialog, promptText, confirmDialog, closeDesk, duplicateDesk, normalizeBoards,
  linkDialog, editLinkDialog, newDesk, deskMenu, deskSheet, faviconOf, safeUrl, fileDataUrl, inlineFiles, isFileUrl: (u) => urlId.has(u), fileSlug, hasBadge, badgesOf, chipsOf, plainTags, setBadge, BADGE_TAGS, TAG_BADGES,
  ext, subtitle, chipHtml, typeBodyOf: (n) => typeBody(n), noteContext,
  addFilesNow: (files, at) => addFiles(files, at), pickFiles: () => pickFiles(), viewerInfoNow: () => viewerInfo,
  getInstallPrompt: () => installPrompt,
  setInstallPrompt: (v) => { installPrompt = v; },
  orig: { typeBody, noteHtml, viewerStage, viewerInfo, openNative, openPalette, syncDialog, addFiles, pickFiles, renderStructured },
  setHooks(ext) {
    if (ext.typeBody) typeBody = ext.typeBody;
    if (ext.noteHtml) noteHtml = ext.noteHtml;
    if (ext.viewerStage) viewerStage = ext.viewerStage;
    if (ext.viewerInfo) viewerInfo = ext.viewerInfo;
    if (ext.openNative) openNative = ext.openNative;
    if (ext.openPalette) openPalette = ext.openPalette;
    if (ext.syncDialog) syncDialog = ext.syncDialog;
    if (ext.addFiles) addFiles = ext.addFiles;
    if (ext.pickFiles) pickFiles = ext.pickFiles;
    if (ext.renderStructured) renderStructured = ext.renderStructured;
  }
};

renderAll();
})();
