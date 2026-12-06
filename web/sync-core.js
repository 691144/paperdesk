/* PaperDesk sync core: three-way merge of desks, notes and links, plus the
   sync loop. No DOM or network code lives here, so it runs in the browser
   and in Node tests alike.

   Sync file format (version 1):
     { app: 'PaperDesk', format: 1, savedAt, writeId, lineage, doc }
     doc = { order: [boardId], boards: {id: meta}, notes: {id: note}, links: {id: link} }
   Each entity carries _t (last change time, ms). Notes carry _b (board id) and
   _o (position in the board's note list). Links carry _b. Large data: URLs in
   a note are stored as separate blob files and referenced as "pdblob:<sha256>".
   writeId names each write; lineage lists the writes the file was merged from,
   so a device can tell when its own write was overwritten (see _once). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PDSyncCore = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const VIEW_KEYS = ['zoom', 'panX', 'panY'];      // per-device view, never synced
  const NOTE_LOCAL_KEYS = ['playing', 'recording'];  // transient UI state of this device
  const META_LOCAL_KEYS = ['blobUrl'];               // session-only object URLs
  const TEXT_KEYS = ['title', 'body', 'tasks', 'url'];
  const BLOB_PREFIX = 'pdblob:';
  const BLOB_MIN = 2048;
  const KINDS = ['boards', 'notes', 'links'];
  /* Lists merged item by item (desk ink, note ink, checklist items, badges, tags). Items with an id
     match by id; others match by their whole content, which suits ink (a stroke is never edited, only
     drawn or erased) and tags. Any other list of items with ids merges the same way. */
  const LIST_KEYS = ['strokes', 'scribbles', 'tasks', 'badges', 'tags'];

  /* ---------- helpers ---------- */
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }
  function bare(e) { if (!e) return e; const { _t, ...rest } = e; return rest; }
  const key = (e) => (e === undefined ? undefined : canon(bare(e)));
  function same(a, b) { if (a === undefined || b === undefined) return a === b; return key(a) === key(b); }
  function strHash(s) {
    let h1 = 0x811c9dc5, h2 = 5381;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (Math.imul(h2, 33) + c) | 0; }
    return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0') + s.length.toString(16);
  }
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  const emptyDoc = () => ({ order: [], boards: {}, notes: {}, links: {} });
  function docKey(doc) { const d = {}; for (const k of KINDS) { d[k] = {}; for (const id in doc[k]) d[k][id] = bare(doc[k][id]); } d.order = doc.order; return canon(d); }
  const sameDoc = (a, b) => docKey(a) === docKey(b);

  async function sha256(text) {
    const c = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto : (typeof require === 'function' ? require('crypto').webcrypto : null);
    const buf = await c.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  const isBlobValue = (v) => typeof v === 'string' && v.length >= BLOB_MIN && v.startsWith('data:');

  /* ---------- blob store (hash <-> data URL) ---------- */
  class BlobStore {
    /* local: { is(value), data(value) } for files this device keeps as short addresses (blob:) instead of text:
       data(value) gives the data URL (as a promise), so a file is hashed and uploaded as the same text as always. */
    constructor(hash = sha256, local = null) { this.hash = hash; this.local = local; this.byHash = new Map(); this.byValue = new Map(); }
    isLocal(value) { return !!this.local && typeof value === 'string' && this.local.is(value); }
    async ref(value) {
      let h = this.byValue.get(value);
      if (!h) { const text = this.isLocal(value) ? await this.local.data(value) : value; h = await this.hash(text); this.byValue.set(value, h); this.byHash.set(h, text); }
      return BLOB_PREFIX + h;
    }
    has(h) { return this.byHash.has(h); }
    get(h) { return this.byHash.get(h); }
    put(h, value) { this.byHash.set(h, value); this.byValue.set(value, h); }
  }
  function refsOf(doc) {
    const out = new Set();
    for (const id in doc.notes) {
      const n = doc.notes[id];
      const scan = (v) => { if (typeof v === 'string' && v.startsWith(BLOB_PREFIX)) out.add(v.slice(BLOB_PREFIX.length)); };
      scan(n.url); if (n.meta) Object.values(n.meta).forEach(scan);
    }
    return out;
  }
  /* Attachment references still sitting in this device's notes (their data was not here when they were
     applied, e.g. after restoring a snapshot offline). */
  function unresolvedRefs(boards) {
    const out = new Set();
    const scan = (v) => { if (typeof v === 'string' && v.startsWith(BLOB_PREFIX)) out.add(v.slice(BLOB_PREFIX.length)); };
    for (const b of boards || []) for (const n of b.notes || []) { scan(n.url); if (n.meta) Object.values(n.meta).forEach(scan); }
    return out;
  }

  /* ---------- change tracker: gives every entity a "last changed" time ---------- */
  /* A change gets max(this device's clock, newest change it has seen anywhere + 1), a hybrid logical clock.
     So an edit made after a sync always beats everything that was synced before it, even when this device's
     clock is behind another device's. Without that, a device whose clock runs fast would win every conflict. */
  class Tracker {
    constructor(seen = {}) {
      this.seen = seen; this.floor = 0;
      for (const k in seen) if (seen[k].t > this.floor) this.floor = seen[k].t;
    }
    stamp(kind, id, entity, now) {
      const h = strHash(key(entity)); const k = kind + ':' + id; const rec = this.seen[k];
      if (!rec || rec.h !== h) { const t = now > this.floor ? now : this.floor + 1; this.floor = t; this.seen[k] = { h, t }; this.dirty = true; }
      entity._t = this.seen[k].t;
    }
    accept(doc) {
      const seen = {};
      for (const kind of KINDS) for (const id in doc[kind]) {
        const t = doc[kind][id]._t || 0;
        seen[kind + ':' + id] = { h: strHash(key(doc[kind][id])), t };
        if (t > this.floor) this.floor = t;
      }
      this.seen = seen; this.dirty = true;
    }
  }

  /* ---------- boards <-> doc ---------- */
  async function normalize(boards, { tracker, blobs, now = Date.now() } = {}) {
    const doc = emptyDoc();
    for (const b of boards) {
      doc.order.push(b.id);
      const meta = {};
      for (const k in b) if (k !== 'notes' && k !== 'links' && !VIEW_KEYS.includes(k)) meta[k] = clone(b[k]);
      doc.boards[b.id] = meta;
      let i = 0;
      for (const n of b.notes || []) {
        const e = {};
        for (const k in n) if (!NOTE_LOCAL_KEYS.includes(k) && n[k] !== undefined) e[k] = clone(n[k]);
        if (e.meta) for (const k of META_LOCAL_KEYS) delete e.meta[k];
        if (blobs) {
          if (isBlobValue(e.url) || blobs.isLocal?.(e.url)) e.url = await blobs.ref(e.url);
          if (e.meta) for (const k in e.meta) if (isBlobValue(e.meta[k]) || blobs.isLocal?.(e.meta[k])) e.meta[k] = await blobs.ref(e.meta[k]);
        }
        e._b = b.id; e._o = i++;
        doc.notes[n.id] = e;
      }
      for (const l of b.links || []) doc.links[l.id] = { ...clone(l), _b: b.id };
    }
    if (tracker) for (const kind of KINDS) for (const id in doc[kind]) tracker.stamp(kind, id, doc[kind][id], now);
    return doc;
  }

  function denormalize(doc, localBoards = [], blobs) {
    const localB = new Map(localBoards.map((b) => [b.id, b]));
    const localN = new Map(); for (const b of localBoards) for (const n of b.notes || []) localN.set(n.id, n);
    const ids = doc.order.filter((id) => doc.boards[id]);
    for (const id in doc.boards) if (!ids.includes(id)) ids.push(id);
    const out = ids.map((id) => {
      const { _t, ...m } = doc.boards[id]; const lb = localB.get(id);
      return { ...clone(m), zoom: lb?.zoom ?? 1, panX: lb?.panX ?? 0, panY: lb?.panY ?? 0, notes: [], links: [] };
    });
    if (!out.length) return out;
    const byId = new Map(out.map((b) => [b.id, b]));
    const unref = (v) => (typeof v === 'string' && v.startsWith(BLOB_PREFIX) && blobs?.has(v.slice(BLOB_PREFIX.length)) ? blobs.get(v.slice(BLOB_PREFIX.length)) : v);
    const notes = Object.entries(doc.notes).sort((a, b) => (a[1]._o ?? 0) - (b[1]._o ?? 0));
    for (const [id, e] of notes) {
      const { _t, _b, _o, ...n } = clone(e);
      n.id = id;
      if (n.url !== undefined) n.url = unref(n.url);
      if (n.meta) for (const k in n.meta) n.meta[k] = unref(n.meta[k]);
      const ln = localN.get(id);
      if (ln?.meta?.blobUrl && n.meta && (n.meta.dataUrl === ln.meta.dataUrl)) n.meta.blobUrl = ln.meta.blobUrl;
      if (ln) for (const k of NOTE_LOCAL_KEYS) if (ln[k] !== undefined) n[k] = ln[k];   // e.g. a recording running here
      (byId.get(_b) || out[0]).notes.push(n);
    }
    const noteIds = new Set(Object.keys(doc.notes));
    for (const [id, e] of Object.entries(doc.links)) {
      if (!noteIds.has(e.src) || !noteIds.has(e.dst)) continue;
      const { _t, _b, ...l } = clone(e); l.id = id;
      (byId.get(_b) || out[0]).links.push(l);
    }
    return out;
  }

  /* ---------- three-way merge ---------- */
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  /* Merges two versions of an object key by key against their common base.
     Plain objects inside (a desk's columns, a note's meta) merge key by key
     too, so adding a column on one device and another column elsewhere keeps
     both. Lists in LIST_KEYS, and lists of items with ids, merge item by item
     (mergeList). Other arrays and values are taken whole. */
  function mergeObj(b, l, r, lWins, path, conflicts) {
    const res = {};
    const keys = new Set([...Object.keys(l), ...Object.keys(r)]); keys.delete('_t');
    for (const k of keys) {
      const bv = b ? b[k] : undefined, lv = l[k], rv = r[k];
      let v;
      if (canon(lv) === canon(rv)) v = lv;
      else if (b && canon(lv) === canon(bv)) v = rv;
      else if (b && canon(rv) === canon(bv)) v = lv;
      else if (isObj(lv) && isObj(rv) && (bv === undefined || isObj(bv))) v = mergeObj(isObj(bv) ? bv : (b ? {} : undefined), lv, rv, lWins, path + k + '.', conflicts);
      else if (isItemList(k, lv, rv, bv)) v = mergeList(bv, lv, rv, lWins, path + k + '.', conflicts);
      else { v = lWins ? lv : rv; conflicts.push(path + k); }
      if (v !== undefined) res[k] = clone(v);
    }
    return res;
  }
  const hasId = (x) => isObj(x) && (typeof x.id === 'string' || typeof x.id === 'number');
  function isItemList(k, lv, rv, bv) {
    if (!Array.isArray(lv) || !Array.isArray(rv) || (bv !== undefined && !Array.isArray(bv))) return false;
    return LIST_KEYS.includes(k) || (lv.length > 0 && rv.length > 0 && lv.every(hasId) && rv.every(hasId));
  }
  /** A key per list item: its id, or its content (the second identical item gets "#2", and so on). */
  function itemKeys(list) {
    const count = new Map();
    return list.map((x) => {
      if (hasId(x)) return 'i:' + x.id;
      const c = 'c:' + canon(x); const n = (count.get(c) || 0) + 1; count.set(c, n);
      return c + '#' + n;
    });
  }
  /* Three-way merge of a list, item by item: an item added on either side is kept, an item removed on
     either side goes (unless the other side changed it), an item changed on both sides merges field by
     field. The order follows the side that reordered; the other side's new items go after the item they
     followed there. */
  function mergeList(b, l, r, lWins, path, conflicts) {
    b = Array.isArray(b) ? b : [];
    const kb = itemKeys(b), kl = itemKeys(l), kr = itemKeys(r);
    const B = new Map(kb.map((k, i) => [k, b[i]])), L = new Map(kl.map((k, i) => [k, l[i]])), R = new Map(kr.map((k, i) => [k, r[i]]));
    const common = (ks) => ks.filter((k) => B.has(k) && L.has(k) && R.has(k));
    const sameSeq = (x, y) => x.length === y.length && x.every((v, i) => v === y[i]);
    const lead = sameSeq(common(kl), common(kb)) ? kr : kl;
    const other = lead === kl ? kr : kl;
    const order = [...lead];
    for (let i = 0; i < other.length; i++) {
      const k = other[i]; if (order.includes(k)) continue;
      let j = i - 1; while (j >= 0 && !order.includes(other[j])) j--;
      order.splice(j < 0 ? 0 : order.indexOf(other[j]) + 1, 0, k);
    }
    const res = [];
    for (const k of order) {
      const bv = B.get(k), lv = L.get(k), rv = R.get(k);
      let v;
      if (lv !== undefined && rv !== undefined) {
        if (canon(lv) === canon(rv)) v = lv;
        else if (bv !== undefined && canon(lv) === canon(bv)) v = rv;
        else if (bv !== undefined && canon(rv) === canon(bv)) v = lv;
        else if (isObj(lv) && isObj(rv)) v = mergeObj(isObj(bv) ? bv : undefined, lv, rv, lWins, path + k.slice(2) + '.', conflicts);
        else { v = lWins ? lv : rv; conflicts.push(path + k.slice(2)); }
      } else {
        const one = lv !== undefined ? lv : rv;
        v = bv === undefined || canon(one) !== canon(bv) ? one : undefined;   // removed on the other side
      }
      if (v !== undefined) res.push(clone(v));
    }
    return res;
  }
  function mergeFields(b, l, r) {
    const lWins = (l._t || 0) > (r._t || 0) || ((l._t || 0) === (r._t || 0) && key(l) >= key(r));
    const conflicts = [];
    const res = mergeObj(b, l, r, lWins, '', conflicts);
    res._t = Math.max(l._t || 0, r._t || 0);
    return { res, conflicts, loser: lWins ? r : l };
  }

  function merge3(base, local, remote) {
    base = base || emptyDoc();
    const doc = emptyDoc(); let conflicts = 0, copies = 0;
    for (const kind of KINDS) {
      const B = base[kind] || {}, L = local[kind] || {}, R = remote[kind] || {};
      for (const id of new Set([...Object.keys(B), ...Object.keys(L), ...Object.keys(R)])) {
        const b = B[id], l = L[id], r = R[id];
        let out;
        if (same(l, r)) out = l && r ? ((l._t || 0) >= (r._t || 0) ? l : r) : l;
        else if (same(l, b)) out = r;            // only the other device changed (or deleted) it
        else if (same(r, b)) out = l;            // only this device changed (or deleted) it
        else if (!l) out = r;                    // an edit beats a delete
        else if (!r) out = l;
        else {
          const m = mergeFields(b, l, r); out = m.res;
          if (m.conflicts.length) conflicts++;
          if (kind === 'notes' && m.conflicts.some((k) => TEXT_KEYS.includes(k.split('.')[0]))) {
            const lo = m.loser; const cid = id + '~' + strHash(key(lo)).slice(0, 10);
            if (!doc.notes[cid] && !L[cid] && !R[cid]) {
              doc.notes[cid] = { ...clone(lo), title: 'Conflict copy · ' + (lo.title || 'Untitled'), x: (lo.x || 0) + 24, y: (lo.y || 0) + 24, _o: (lo._o || 0) + 0.5, _t: lo._t || 0 };
              copies++;
            }
          }
        }
        if (out) doc[kind][id] = clone(out);
      }
    }
    // board order: this device's order, then boards that only exist elsewhere
    // Follow whichever side changed the order; if this device did not touch it, take the other device's. (Always putting
    // this device's own order first made two devices with different orders rewrite the file at every sync.)
    const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    const lo = local.order || [], ro = remote.order || [], bo = base.order || [];
    const lead = base.order && sameList(lo, bo) ? ro : lo;
    const seen = new Set();
    for (const id of [...lead, ...lo, ...ro, ...Object.keys(doc.boards)]) if (doc.boards[id] && !seen.has(id)) { seen.add(id); doc.order.push(id); }
    // a note whose desk was deleted elsewhere moves to the first desk
    const first = doc.order[0];
    for (const id in doc.notes) if (!doc.boards[doc.notes[id]._b] && first) doc.notes[id]._b = first;
    for (const id in doc.links) {
      const lk = doc.links[id];
      if (!doc.notes[lk.src] || !doc.notes[lk.dst]) delete doc.links[id];
      else if (!doc.boards[lk._b] && first) lk._b = first;
    }
    return { doc, conflicts, copies };
  }

  /* ---------- sync loop ---------- */
  class ConflictError extends Error { constructor() { super('The cloud copy changed while saving'); this.code = 'conflict'; } }
  class AuthError extends Error { constructor(m) { super(m || 'Sign-in needed'); this.code = 'auth'; } }
  /** Raised instead of writing when a sync would remove a large share of the notes. */
  class MassDeleteError extends Error {
    constructor(removed, total) { super(`This sync would delete ${removed} of ${total} notes. Nothing was changed.`); this.code = 'mass-delete'; this.removed = removed; this.total = total; }
  }
  /* The sample desks every new install starts with. Their ids are fixed, so on a first connect they would
     win every field against the real cloud copy and bring back samples deleted elsewhere. */
  const SEED_NOTES = new Set(['welcome_text', 'web_preview', 'checklist', 'email_link', 'voice_memo', 'pdf_doc', 'video_clip', 'calendar_inv', 'screen_clip', 'audio_music', 'alarm_reminder', 'app_shortcut', 'free_drawing', 'calendar_entry', 'bookmark_item', 'hyperlink', 'scratch_1', 'scratch_file', 'scratch_icon'].map((x) => 'n_' + x));
  const isSeedId = (kind, id) => (kind === 'boards' ? id === 'board_main_desk' || id === 'board_scratchpad' : kind === 'notes' ? SEED_NOTES.has(id) : /^lnk_[1-5]$/.test(id));
  function dropSeed(doc) {
    const out = { ...doc };
    for (const kind of KINDS) { out[kind] = {}; for (const id in doc[kind] || {}) if (!isSeedId(kind, id)) out[kind][id] = doc[kind][id]; }
    out.order = (doc.order || []).filter((id) => !isSeedId('boards', id));
    return out;
  }
  const GUARD_MIN_NOTES = 10, GUARD_SHARE = 0.2, SNAPSHOT_KEEP = 30;
  const DAY = 86400000;
  const LINEAGE_KEEP = 50;        // how many earlier writes a sync file remembers
  const ORPHAN_DAYS = SNAPSHOT_KEEP + 1;   // an attachment nothing uses is deleted after this many days
  const pad2 = (n) => String(n).padStart(2, '0');
  /** The calendar day on this device (snapshots are named by the user's own day, not UTC). */
  const dayOf = (t) => { const d = new Date(t); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); };
  const newWriteId = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : strHash(Date.now() + ':' + Math.random()));
  /** Errors that stop the whole sync (it cannot go on without sign-in or a connection); others skip one attachment. */
  const isFatal = (e) => e && (e.code === 'auth' || e.code === 'network');

  /** kv: { get(k), set(k, v) } with JSON values.
      provider: read(knownVersion) -> null | {doc, version, writeId?, lineage?} | {unchanged: true, version}
                write(doc, version, {writeId, lineage}) -> new version (or nothing); throws ConflictError
                readBlob(h), writeBlob(h, value), and optionally listBlobs() -> [{hash, created}], deleteBlob(h);
                account: who is signed in (a change of account starts afresh). */
  class SyncEngine {
    constructor({ provider, kv, getBoards, applyBoards, flush = () => {}, blobs = new BlobStore(), now = () => Date.now() }) {
      Object.assign(this, { provider, kv, getBoards, applyBoards, flush, blobs, now });
      this.tracker = new Tracker(kv.get('seen') || {});
      this.uploaded = new Set(kv.get('uploaded') || []);
      this.running = null; this.again = false; this.allowDeletes = false;
      this.cache = null;   // the cloud copy as last read or written: {version, doc, writeId, lineage}
    }
    /** opts.allowDeletes: let this run remove many notes (the user confirmed it). */
    sync(opts = {}) {
      if (this.running) {
        // A run the user allowed to delete waits for the current one and then runs on its own, so the permission is never lost.
        if (opts.allowDeletes) return this.running.catch(() => {}).then(() => this.sync(opts));
        this.again = true; return this.running;
      }
      this.running = (async () => {
        try {
          let result;
          this.allowDeletes = !!opts.allowDeletes;
          do { this.again = false; result = await this._once(); } while (this.again);
          return result;
        } finally { this.running = null; this.allowDeletes = false; }
      })();
      return this.running;
    }
    /** Gives this device's changes their time now, without syncing (offline, or waiting to retry), so an edit
        made offline keeps the time it was made instead of the time it finally syncs. */
    async track() {
      if (this.running) return;
      await normalize(this.getBoards(), { tracker: this.tracker, blobs: this.blobs, now: this.now() });
      this._saveSeen();
    }
    /** Stores the change times, when any changed. */
    _saveSeen() { if (this.tracker.dirty) { this.kv.set('seen', this.tracker.seen); this.tracker.dirty = false; } }
    /** Snapshots: one copy of the merged sync file per day, the last SNAPSHOT_KEEP days. */
    listSnapshots() { return (this.kv.get('snapDays') || []).slice().sort().reverse(); }
    /** Restores a daily copy. Attachments it needs that are no longer on this device are fetched first,
        so the restored notes are not left with broken attachments. Returns how many could not be found. */
    async restoreSnapshot(day) {
      const doc = this.kv.get('snap.' + day);
      if (!doc) throw new Error('No snapshot for ' + day);
      const missing = [...refsOf(doc)].filter((h) => !this.blobs.has(h));
      for (const h of missing) {
        let v = null;
        try { v = await this.provider.readBlob(h); }
        catch (e) { if (isFatal(e)) throw new Error('This copy has attachments that are only in the cloud. Connect to the internet and try again.'); }
        if (v != null) { this.blobs.put(h, v); this.uploaded.add(h); }
      }
      this.applyBoards(denormalize(doc, this.getBoards(), this.blobs));
      return { missing: missing.filter((h) => !this.blobs.has(h)).length };
    }
    _snapshot(doc) {
      const day = dayOf(this.now());
      const days = this.kv.get('snapDays') || [];
      if (days.includes(day)) return;
      this.kv.set('snap.' + day, doc);
      const keep = [day, ...days].sort().reverse();
      for (const old of keep.slice(SNAPSHOT_KEEP)) this.kv.set('snap.' + old, null);
      this.kv.set('snapDays', keep.slice(0, SNAPSHOT_KEEP));
    }
    /* Counts notes this device still has that the sync would remove, i.e. deleted on another device.
       Notes deleted here are not counted: deleting them is the user's own action. */
    _guardDeletes(base, local, merged) {
      if (this.allowDeletes) return;
      const before = Object.keys(base.notes || {});
      const gone = before.filter((id) => local.notes[id] && !merged.notes[id]).length;
      if (before.length >= GUARD_MIN_NOTES && gone > before.length * GUARD_SHARE) throw new MassDeleteError(gone, before.length);
    }
    /* Signed in to another account: what this device last shared belongs to the other account's cloud copy.
       Merging against it would read every note missing there as "deleted", so start afresh. */
    _checkAccount() {
      const acct = String(this.provider.account || '').toLowerCase(), was = this.kv.get('account') || '';
      if (acct && was && acct !== was) this._forget();
      if (acct && acct !== was) this.kv.set('account', acct);
    }
    _forget() {
      for (const k of ['base', 'pending', 'uploaded', 'orphans']) this.kv.set(k, null);
      this.uploaded.clear(); this.cache = null;
    }
    /** Reads the cloud copy; when its version is the one already held, nothing is downloaded. */
    async _read() {
      const r = await this.provider.read(this.cache ? this.cache.version : null);
      if (r && r.unchanged) {
        if (this.cache && String(r.version) === String(this.cache.version)) return { ...this.cache, unchanged: true };
        this.cache = null; return this._read();
      }
      this.cache = r ? { version: r.version, doc: r.doc, writeId: r.writeId || null, lineage: r.lineage || [] } : null;
      return this.cache;
    }
    /** Uploads attachments the cloud does not have yet. One that fails (too big, refused) is skipped and tried again next time. */
    async _uploadBlobs(doc) {
      let failed = 0;
      for (const h of refsOf(doc)) {
        if (this.uploaded.has(h) || !this.blobs.has(h)) continue;
        try { await this.provider.writeBlob(h, this.blobs.get(h)); this.uploaded.add(h); }
        catch (e) { if (isFatal(e)) throw e; failed++; }
      }
      return failed;
    }
    async _once() {
      this._checkAccount();
      let base = this.kv.get('base');
      const pending = this.kv.get('pending');   // this device's last write, until the cloud shows it was kept
      let local = await normalize(this.getBoards(), { tracker: this.tracker, blobs: this.blobs, now: this.now() });
      this._saveSeen();
      let merged, conflicts = 0, copies = 0, uploaded = false, remote = null, first = false, blobErrors = 0, mergeBase = base, wrote = null;
      for (let attempt = 0; ; attempt++) {
        remote = await this._read();
        if (attempt === 0) {
          // Nothing changed anywhere since the last sync: skip the merge.
          if (remote && remote.unchanged && base && !pending && sameDoc(local, base)) {
            await this._sweepBlobs(base);
            return { uploaded: false, downloaded: false, conflicts: 0, copies: 0, blobErrors: 0, skewMs: Math.max(0, this.tracker.floor - this.now()) };
          }
          // The cloud copy is gone (hidden app data deleted): upload everything again, attachments included.
          if (!remote && base) { this._forget(); base = null; }
          first = !base && !!remote;
          // first connect to a cloud copy that already exists: the sample desks give way to it
          if (first) local = dropSeed(local);
          /* This device's last write is not in the cloud copy's history: another device overwrote it (Google
             cannot refuse a write when the file changed in between). Merge against the copy that write was
             based on, so the notes it added count as added here, not as deleted elsewhere. (A file written
             by an older PaperDesk has no writeId: nothing can be told from it.) */
          mergeBase = base;
          if (remote && remote.writeId && pending && base && pending.id !== remote.writeId && !(remote.lineage || []).includes(pending.id)) mergeBase = pending.parent || null;
        }
        const remoteDoc = remote ? remote.doc : null;
        if (remoteDoc) ({ doc: merged, conflicts, copies } = merge3(mergeBase, local, remoteDoc));
        else { merged = local; conflicts = 0; copies = 0; }
        if (mergeBase) this._guardDeletes(mergeBase, local, merged);
        blobErrors = await this._uploadBlobs(merged);
        if (remoteDoc && sameDoc(merged, remoteDoc)) break;
        const writeId = newWriteId();
        const lineage = remote ? [...(remote.lineage || []), remote.writeId].filter(Boolean).slice(-LINEAGE_KEEP) : [];
        try {
          const v = await this.provider.write(merged, remote ? remote.version : null, { writeId, lineage });
          this.cache = v != null ? { version: v, doc: merged, writeId, lineage } : null;
          wrote = { id: writeId, parent: mergeBase || null };
          uploaded = true; break;
        } catch (e) { this.cache = null; if (e.code !== 'conflict' || attempt >= 4) throw e; }
      }
      for (const h of refsOf(merged)) {
        if (this.blobs.has(h)) continue;
        const v = await this.provider.readBlob(h);
        if (v != null) { this.blobs.put(h, v); this.uploaded.add(h); }
      }
      // keep any edits made on this device while the sync was running
      let now2 = await normalize(this.getBoards(), { tracker: this.tracker, blobs: this.blobs, now: this.now() });
      if (first) now2 = dropSeed(now2);
      const final = sameDoc(now2, local) ? merged : merge3(local, now2, merged).doc;
      const changedHere = !sameDoc(final, now2);
      // attachments that were only references here (restored offline) are filled in once their data arrived
      const fillIn = [...unresolvedRefs(this.getBoards())].some((h) => this.blobs.has(h));
      if (changedHere || fillIn) this.applyBoards(denormalize(final, this.getBoards(), this.blobs));
      // The workspace is written before the record of what was last shared, so a kill in between
      // can never leave a base that is ahead of the notes (which would read as "deleted here").
      await this.flush();
      this.kv.set('base', merged);
      this.kv.set('pending', wrote);
      this.kv.set('baseAt', this.now());
      this._snapshot(merged);
      this.kv.set('uploaded', [...this.uploaded]);
      this.tracker.accept(final);
      this._saveSeen();
      if (!sameDoc(final, merged)) this.again = true;
      await this._sweepBlobs(merged);
      // How far ahead of this device's clock the newest change from anywhere is (another device's clock runs fast).
      const skewMs = Math.max(0, this.tracker.floor - this.now());
      return { uploaded, downloaded: changedHere, conflicts, copies, blobErrors, skewMs };
    }
    /* Once a day: deletes cloud attachments that nothing has used for ORPHAN_DAYS (longer than snapshots are
       kept, so a restore still finds them), and forgets "already uploaded" for attachments the cloud no longer
       has, so they are uploaded again. Never stops a sync. */
    async _sweepBlobs(doc) {
      if (!this.provider.listBlobs) return;
      const now = this.now();
      if (now - (this.kv.get('sweptAt') || 0) < DAY) return;
      this.kv.set('sweptAt', now);
      try {
        const keep = refsOf(doc);
        for (const day of this.listSnapshots()) { const s = this.kv.get('snap.' + day); if (s) for (const h of refsOf(s)) keep.add(h); }
        const orphans = this.kv.get('orphans') || {}, next = {};
        const listed = await this.provider.listBlobs();
        const inCloud = new Set(listed.map((b) => b.hash));
        for (const { hash, created } of listed) {
          if (keep.has(hash)) continue;
          const since = orphans[hash] || now;
          // a day's grace after upload too: another device may have uploaded it for a sync file it is about to write
          if (this.provider.deleteBlob && now - since >= ORPHAN_DAYS * DAY && now - (created || 0) >= DAY) { await this.provider.deleteBlob(hash); inCloud.delete(hash); }
          else next[hash] = since;
        }
        for (const h of [...this.uploaded]) if (!inCloud.has(h)) this.uploaded.delete(h);
        this.kv.set('orphans', next);
        this.kv.set('uploaded', [...this.uploaded]);
      } catch { /* tried again tomorrow */ }
    }
  }

  return { canon, strHash, sha256, normalize, denormalize, merge3, sameDoc, refsOf, dayOf, BlobStore, Tracker, SyncEngine, ConflictError, AuthError, MassDeleteError, BLOB_PREFIX, FORMAT: 1, emptyDoc };
});
