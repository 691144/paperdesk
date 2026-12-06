/* PaperDesk cloud providers: Google Drive and Microsoft OneDrive.
   Sign-in runs as a full-page redirect (works in installed apps on desktop and
   Android), and every file lives in the app's own private folder:
   - Google: the hidden appDataFolder (scope drive.appdata)
   - OneDrive: Apps/<app name> (scope Files.ReadWrite.AppFolder)
   Nothing passes through any server other than Google's or Microsoft's.
   Every request goes through request(): a time limit, a few retries with growing
   waits for temporary failures, and the server's Retry-After when it sends one. */
(function () {
  'use strict';
  const C = window.PDSyncCore;
  const CFG = window.PAPERDESK_CONFIG || {};
  const FILE = 'paperdesk-sync.json';
  const PENDING = 'pd.auth.pending';
  const WINDOW = 'pd.auth.window', WINDOW_RESULT = 'pd.auth.windowResult';   // read by boot.js in the sign-in window
  const FORMAT = C.FORMAT || 1;            // sync file format this version reads and writes
  const SIMPLE_MAX = 4 * 1024 * 1024;      // bigger uploads go in parts (Google refuses simple uploads over 5 MB)

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
    set(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
  };
  const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, '');
  function b64url(bytes) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  function rand(n = 24) { const a = new Uint8Array(n); crypto.getRandomValues(a); return b64url(a); }
  async function pkce() {
    const verifier = rand(48);
    const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return { verifier, challenge: b64url(new Uint8Array(d)) };
  }
  function clientId(type) { return String(ls.get('pd.clientId.' + type) || CFG[type + 'ClientId'] || '').trim(); }

  /* ---------------- requests ---------------- */
  const timing = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };   // replaced in tests
  const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);
  const IDEMPOTENT = new Set(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE']);
  const MAX_WAIT = 20000;   // a longer Retry-After is left to the caller (sync waits that long before trying again)
  const backoffMs = (attempt) => Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
  /** Retry-After as milliseconds: either seconds or an HTTP date. null when missing or unreadable. */
  function retryAfterMs(value, now = Date.now()) {
    if (value == null || value === '') return null;
    const s = String(value).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s) * 1000);
    const t = Date.parse(s);
    return Number.isNaN(t) ? null : Math.max(0, t - now);
  }

  class NetError extends Error { constructor() { super('Could not reach the cloud. You may be offline.'); this.code = 'network'; } }
  // A request that never answers would leave "Syncing…" on screen for good: give up after a while (large uploads get longer).
  async function net(url, opts = {}) {
    const ms = opts.body && opts.body.length > 1_000_000 ? 120000 : 30000;
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), ms);
    try { return await fetch(url, { ...opts, signal: opts.signal || ctl.signal }); } catch { throw new NetError(); } finally { clearTimeout(timer); }
  }
  /* Google reports some rate limits as 403 with a reason in the body. */
  async function isRateLimited(res) {
    if (res.status !== 403) return false;
    try { return /rateLimitExceeded|userRateLimitExceeded/.test(await res.clone().text()); } catch { return false; }
  }
  /** fetch with a time limit and retries. Requests that are safe to repeat (GET, PUT, PATCH, DELETE, or
      opts.retry = true) are retried after a network error or a 5xx; any request is retried after a 429,
      which means it was not carried out. opts.retry = false turns retries off. */
  async function request(url, opts = {}) {
    const method = String(opts.method || 'GET').toUpperCase();
    const safe = opts.retry ?? IDEMPOTENT.has(method);
    const tries = opts.retry === false ? 0 : (opts.retries ?? 3);
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await net(url, opts); }
      catch (e) { if (!safe || attempt >= tries) throw e; await timing.sleep(backoffMs(attempt)); continue; }
      const limited = res.status === 429 || await isRateLimited(res);
      if (attempt >= tries || !(limited || (safe && RETRY_STATUS.has(res.status)))) return res;
      const wait = retryAfterMs(res.headers.get('Retry-After'));
      if (wait != null && wait > MAX_WAIT) return res;
      await timing.sleep(wait ?? backoffMs(attempt));
    }
  }
  function httpError(message, res, detail = '') {
    const e = new Error(message); e.code = 'http'; e.status = res ? res.status : 0; e.detail = detail;
    const wait = res && res.headers ? retryAfterMs(res.headers.get('Retry-After')) : null;
    if (wait != null) e.retryAfterMs = wait;
    return e;
  }
  async function ok(res, what) {
    if (res.ok) return res;
    let detail = ''; try { detail = (await res.text()).slice(0, 200); } catch { /* ignore */ }
    throw httpError(`${what} failed (HTTP ${res.status}).`, res, detail);
  }

  /* ---------------- the sync file ---------------- */
  const payload = (doc, meta = {}) => JSON.stringify({ app: 'PaperDesk', format: FORMAT, savedAt: new Date().toISOString(), writeId: meta.writeId || null, lineage: meta.lineage || [], doc });
  function parsePayload(text) {
    let j; try { j = JSON.parse(text); } catch { j = null; }
    if (!j || j.app !== 'PaperDesk' || !j.doc) throw new Error('The cloud file is not a PaperDesk sync file.');
    // A newer PaperDesk may store things this one would drop: never merge into it or write over it.
    if (Number(j.format) > FORMAT) { const e = new Error('Your desks were synced by a newer version of PaperDesk. Reload this app to update it, then sync again.'); e.code = 'format'; throw e; }
    return { doc: j.doc, writeId: j.writeId || null, lineage: Array.isArray(j.lineage) ? j.lineage : [] };
  }
  const bytesOf = (text) => new TextEncoder().encode(text);

  /* ---------------- shared token handling ---------------- */
  class Provider {
    constructor(type, label) { this.type = type; this.label = label; this.key = 'pd.auth.' + type; }
    get configured() { return !!clientId(this.type); }
    get connected() { return !!ls.get(this.key); }
    get account() { return ls.get(this.key)?.hint || ''; }
    tokens() { return ls.get(this.key) || {}; }
    /** Scopes granted so far (as the provider reported them). */
    get scopes() { return this.tokens().scopes || []; }
    hasScopes(list) { const have = new Set(this.scopes.map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase())); return list.every((x) => have.has(x.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase())); }
    /** When the current access token runs out (ms), or Infinity when it renews by itself. */
    get expiresAt() { const t = this.tokens(); return t.refresh ? Infinity : (t.access ? t.exp || 0 : 0); }
    saveTokens(t) { ls.set(this.key, { ...this.tokens(), ...t }); }
    expire() { const t = this.tokens(); if (t.access) { delete t.access; ls.set(this.key, t); } }
    async api(url, opts = {}) {
      const send = async () => request(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + await this.token() } });
      let res = await send();
      if (res.status === 401) { this.expire(); res = await send(); }
      return res;
    }
  }

  /* ---------------- Google Drive ---------------- */
  const G_FILES = 'https://www.googleapis.com/drive/v3/files';
  const G_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const G_SYNC_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const G_CHUNK = 8 * 1024 * 1024;   // a multiple of 256 KB, as Google asks
  const rangeEnd = (header, fallback) => { const m = /bytes=0-(\d+)/.exec(header || ''); return m ? Number(m[1]) + 1 : fallback; };
  class GoogleDrive extends Provider {
    constructor() { super('google', 'Google Drive'); }
    async authUrl(silent, extra = []) {
      const state = rand();
      const scope = [...new Set([G_SYNC_SCOPE, ...extra])].join(' ');
      const p = new URLSearchParams({
        client_id: clientId('google'), redirect_uri: redirectUri(), response_type: 'token',
        scope, include_granted_scopes: 'true', state,
      });
      // Sync asks for consent explicitly; extra permissions only prompt when they are new.
      if (silent) p.set('prompt', 'none'); else if (!extra.length) p.set('prompt', 'consent');
      if (this.account) p.set('login_hint', this.account);
      return { url: 'https://accounts.google.com/o/oauth2/v2/auth?' + p, pending: { state } };
    }
    async complete(params) {
      const access = params.get('access_token');
      if (!access) throw new Error('Google did not return a sign-in token.');
      this.saveTokens({ access, exp: Date.now() + (Number(params.get('expires_in')) || 3600) * 1000 - 60000, scopes: (params.get('scope') || '').split(/\s+/).filter(Boolean) });
      try {
        const r = await this.api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)');
        if (r.ok) this.saveTokens({ hint: (await r.json()).user?.emailAddress || '' });
      } catch { /* the account name is only a hint */ }
    }
    async token() {
      const t = this.tokens();
      if (t.access && t.exp > Date.now()) return t.access;
      throw new C.AuthError('Google sign-in has expired.');
    }
    /** True when Send to uses this sign-in too (it was granted more than the sync folder). */
    get usedBySend() { return this.scopes.some((s) => s !== G_SYNC_SCOPE && !/^(openid|email|profile)$|\/userinfo\./.test(s)); }
    /** Signs out. With keepForSend, a sign-in that Send to also uses is kept (only syncing stops); returns false then. */
    async disconnect({ keepForSend = false } = {}) {
      if (keepForSend && this.usedBySend) return false;
      const t = this.tokens(); ls.set(this.key, null);
      if (t.access) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t.access), { method: 'POST' }); } catch { /* best effort */ } }
      return true;
    }
    /** All files with this name, oldest first (two devices creating the sync file at once make two). */
    async findAll(name) {
      const q = new URLSearchParams({ spaces: 'appDataFolder', q: `name = '${name}' and trashed = false`, fields: 'files(id,version,createdTime)', orderBy: 'createdTime', pageSize: '20' });
      const r = await ok(await this.api(`${G_FILES}?${q}`), 'Looking for the Drive copy');
      return (await r.json()).files || [];
    }
    async find(name) { return (await this.findAll(name))[0] || null; }
    /** Creates (no id) or replaces (id) a file's content; big content goes up in parts. Returns {id, version}. */
    async upload({ id = null, name, content, mime }) {
      const bytes = bytesOf(content);
      if (bytes.length > SIMPLE_MAX) {
        const url = id ? `${G_UPLOAD}/${id}?uploadType=resumable&fields=id,version` : `${G_UPLOAD}?uploadType=resumable&fields=id,version`;
        const start = await ok(await this.api(url, {
          method: id ? 'PATCH' : 'POST', retry: true,
          headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(bytes.length) },
          body: JSON.stringify(id ? {} : { name, parents: ['appDataFolder'] }),
        }), 'Starting an upload to Drive');
        const session = start.headers.get('Location');
        if (!session) throw httpError('Drive did not start the upload.', null);
        return this.sendParts(session, bytes, mime);
      }
      if (id) return (await ok(await this.api(`${G_UPLOAD}/${id}?uploadType=media&fields=id,version`, { method: 'PATCH', headers: { 'Content-Type': mime }, body: content }), 'Saving to Drive')).json();
      const boundary = 'pd' + rand(9);
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: ['appDataFolder'] })}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n${content}\r\n--${boundary}--`;
      return (await ok(await this.api(`${G_UPLOAD}?uploadType=multipart&fields=id,version`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body }), 'Saving to Drive')).json();
    }
    /* Sends a resumable upload in parts. When a part is lost or refused for now, asks Drive how much
       arrived and carries on from there instead of starting again. */
    async sendParts(session, bytes, mime) {
      const total = bytes.length; let from = 0, failures = 0;
      for (;;) {
        const to = Math.min(from + G_CHUNK, total);
        let res = null;
        try { res = await this.api(session, { method: 'PUT', retry: false, headers: { 'Content-Range': `bytes ${from}-${to - 1}/${total}`, 'Content-Type': mime }, body: bytes.subarray(from, to) }); }
        catch (e) { if (e.code === 'auth' || failures >= 4) throw e; }
        if (res && (res.status === 200 || res.status === 201)) return res.json();
        if (res && res.status === 308) { failures = 0; from = rangeEnd(res.headers.get('Range'), to); continue; }
        if (res && !(RETRY_STATUS.has(res.status) || await isRateLimited(res))) await ok(res, 'Uploading to Drive');
        if (++failures > 4) { if (res) await ok(res, 'Uploading to Drive'); throw new NetError(); }
        await timing.sleep(res ? retryAfterMs(res.headers.get('Retry-After')) ?? backoffMs(failures) : backoffMs(failures));
        let q = null;
        try { q = await this.api(session, { method: 'PUT', retry: false, headers: { 'Content-Range': `bytes */${total}` } }); } catch { /* still offline: try the part again */ }
        if (q && (q.status === 200 || q.status === 201)) return q.json();
        if (q && q.status === 308) from = rangeEnd(q.headers.get('Range'), 0);
      }
    }
    async download(id, what) { return (await ok(await this.api(`${G_FILES}/${id}?alt=media`), what)).text(); }
    async remove(id) {
      const r = await this.api(`${G_FILES}/${id}`, { method: 'DELETE' });
      if (r.status !== 404) await ok(r, 'Removing a file from Drive');
    }
    async read(known = null) {
      const files = await this.findAll(FILE);
      if (!files.length) return null;
      if (files.length > 1) return this.mergeDuplicates(files);
      const f = files[0];
      if (known != null && String(known) === String(f.version)) return { unchanged: true, version: String(f.version) };
      return { ...parsePayload(await this.download(f.id, 'Downloading from Drive')), version: String(f.version) };
    }
    /* Two devices created the sync file at the same time. Merges every copy into the oldest one, keeps all
       their write ids in its history (so neither device thinks its write was lost), and removes the others. */
    async mergeDuplicates(files) {
      const parts = [];
      for (const f of files) parts.push(parsePayload(await this.download(f.id, 'Downloading from Drive')));
      let doc = parts[0].doc;
      for (const p of parts.slice(1)) doc = C.merge3(null, doc, p.doc).doc;
      const lineage = [...new Set(parts.flatMap((p) => [...p.lineage, p.writeId]).filter(Boolean))].slice(-50);
      const writeId = 'merge-' + rand(12);
      const saved = await this.upload({ id: files[0].id, content: payload(doc, { writeId, lineage }), mime: 'application/json; charset=UTF-8' });
      for (const f of files.slice(1)) await this.remove(f.id);
      return { doc, writeId, lineage, version: String(saved.version) };
    }
    /* Google cannot refuse a write when the file changed since it was read; the check below narrows the
       window, and the sync file's history (writeId, lineage) lets a device whose write was overwritten
       notice and merge it back (sync-core.js). */
    async write(doc, version, meta = {}) {
      const f = await this.find(FILE);
      if ((f ? String(f.version) : null) !== (version == null ? null : String(version))) throw new C.ConflictError();
      const saved = await this.upload({ id: f ? f.id : null, name: FILE, content: payload(doc, meta), mime: 'application/json; charset=UTF-8' });
      return saved && saved.version != null ? String(saved.version) : undefined;
    }
    async readBlob(h) {
      const f = await this.find(`blob-${h}.txt`);
      return f ? this.download(f.id, 'Downloading an attachment') : null;
    }
    async writeBlob(h, value) {
      if (await this.find(`blob-${h}.txt`)) return;
      await this.upload({ name: `blob-${h}.txt`, content: value, mime: 'text/plain; charset=UTF-8' });
    }
    async listBlobs() {
      const out = []; let pageToken = '';
      do {
        const q = new URLSearchParams({ spaces: 'appDataFolder', q: "name contains 'blob-' and trashed = false", fields: 'nextPageToken,files(name,createdTime)', pageSize: '1000' });
        if (pageToken) q.set('pageToken', pageToken);
        const j = await (await ok(await this.api(`${G_FILES}?${q}`), 'Listing attachments')).json();
        for (const f of j.files || []) { const m = /^blob-([0-9a-f]+)\.txt$/.exec(f.name || ''); if (m) out.push({ hash: m[1], created: Date.parse(f.createdTime) || 0 }); }
        pageToken = j.nextPageToken || '';
      } while (pageToken);
      return out;
    }
    async deleteBlob(h) { for (const f of await this.findAll(`blob-${h}.txt`)) await this.remove(f.id); }
  }

  /* ---------------- Microsoft OneDrive ---------------- */
  const MS = 'https://login.microsoftonline.com/common/oauth2/v2.0';
  const MS_SCOPE = 'Files.ReadWrite.AppFolder offline_access openid profile';
  const ROOT = 'https://graph.microsoft.com/v1.0/me/drive/special/approot';
  const MS_CHUNK = 320 * 1024 * 20;   // a multiple of 320 KB, as OneDrive asks
  const enc = (path) => path.split('/').map(encodeURIComponent).join('/');
  const nextFrom = (ranges, fallback) => { const m = /^(\d+)-/.exec((ranges || [])[0] || ''); return m ? Number(m[1]) : fallback; };
  /* Token errors that mean the saved sign-in can never work again; anything else (a server error, a
     timeout) is temporary and keeps it. */
  const MS_DEAD = /invalid_grant|interaction_required|login_required|consent_required/;
  class OneDrive extends Provider {
    constructor() { super('microsoft', 'OneDrive'); }
    scopeString(extra = []) { return [...new Set([...MS_SCOPE.split(' '), ...(this.tokens().extra || []), ...extra])].join(' '); }
    async authUrl(silent, extra = []) {
      const state = rand(); const { verifier, challenge } = await pkce();
      const p = new URLSearchParams({
        client_id: clientId('microsoft'), response_type: 'code', redirect_uri: redirectUri(), response_mode: 'fragment',
        scope: this.scopeString(extra), state, code_challenge: challenge, code_challenge_method: 'S256', prompt: silent ? 'none' : 'select_account',
      });
      if (this.account) p.set('login_hint', this.account);
      return { url: `${MS}/authorize?${p}`, pending: { state, verifier, extra } };
    }
    async tokenRequest(form, extra = []) {
      const res = await request(`${MS}/token`, { method: 'POST', retry: true, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId('microsoft'), scope: this.scopeString(extra), ...form }).toString() });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status >= 500 || res.status === 429) throw httpError('Microsoft sign-in is not answering right now. Sync will try again.', res);
        const e = new C.AuthError(j.error_description?.split('\r\n')[0] || 'Microsoft sign-in has expired.');
        e.status = res.status; e.revoked = MS_DEAD.test(String(j.error || '') + ' ' + String(j.error_description || ''));
        throw e;
      }
      const t = { access: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 - 60000 };
      if (j.refresh_token) t.refresh = j.refresh_token;
      if (j.scope) t.scopes = j.scope.split(/\s+/).filter(Boolean);
      if (extra.length) t.extra = [...new Set([...(this.tokens().extra || []), ...extra])];
      if (j.id_token) { try { const claims = JSON.parse(atob(j.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); t.hint = claims.preferred_username || claims.email || ''; } catch { /* hint only */ } }
      this.saveTokens(t);
      return t.access;
    }
    async complete(params, pending) {
      const code = params.get('code');
      if (!code) throw new Error('Microsoft did not return a sign-in code.');
      await this.tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(), code_verifier: pending.verifier }, pending.extra || []);
    }
    async token() {
      const t = this.tokens();
      if (t.access && t.exp > Date.now()) return t.access;
      if (t.refresh) {
        try { return await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }); }
        catch (e) { if (e.code === 'auth' && e.revoked) { const cur = this.tokens(); delete cur.refresh; ls.set(this.key, cur); } throw e; }
      }
      throw new C.AuthError('Microsoft sign-in has expired.');
    }
    /** True when Send to asked this sign-in for more than the sync folder. */
    get usedBySend() { return (this.tokens().extra || []).length > 0; }
    async disconnect({ keepForSend = false } = {}) {
      if (keepForSend && this.usedBySend) return false;
      ls.set(this.key, null);
      return true;
    }
    /** Uploads content to a path; big content goes through an upload session in parts. Returns the item (with eTag). */
    async put(path, content, mime, { ifMatch = null, mustBeNew = false } = {}) {
      const bytes = bytesOf(content);
      if (bytes.length <= SIMPLE_MAX) {
        const headers = { 'Content-Type': mime };
        if (ifMatch) headers['If-Match'] = ifMatch;
        const res = await this.api(`${ROOT}:/${enc(path)}:/content` + (mustBeNew ? '?@microsoft.graph.conflictBehavior=fail' : ''), { method: 'PUT', headers, body: content });
        if (res.status === 412 || res.status === 409) throw new C.ConflictError();
        return (await ok(res, 'Saving to OneDrive')).json().catch(() => ({}));
      }
      const headers = { 'Content-Type': 'application/json' };
      if (ifMatch) headers['If-Match'] = ifMatch;
      const start = await this.api(`${ROOT}:/${enc(path)}:/createUploadSession`, { method: 'POST', retry: true, headers, body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': mustBeNew ? 'fail' : 'replace' } }) });
      if (start.status === 412 || start.status === 409) throw new C.ConflictError();
      const { uploadUrl } = await (await ok(start, 'Starting an upload to OneDrive')).json();
      return this.sendParts(uploadUrl, bytes);
    }
    /* Sends an upload session in parts (the session address needs no sign-in token). When a part is lost,
       asks OneDrive what it still expects and carries on from there. */
    async sendParts(uploadUrl, bytes) {
      const total = bytes.length; let from = 0, failures = 0;
      for (;;) {
        const to = Math.min(from + MS_CHUNK, total);
        let res = null;
        try { res = await request(uploadUrl, { method: 'PUT', retry: false, headers: { 'Content-Range': `bytes ${from}-${to - 1}/${total}` }, body: bytes.subarray(from, to) }); }
        catch (e) { if (failures >= 4) throw e; }
        if (res && (res.status === 200 || res.status === 201)) return res.json();
        if (res && res.status === 202) { failures = 0; from = nextFrom((await res.json().catch(() => ({}))).nextExpectedRanges, to); continue; }
        if (res && (res.status === 412 || res.status === 409)) throw new C.ConflictError();
        if (res && !(RETRY_STATUS.has(res.status) || res.status === 416)) await ok(res, 'Uploading to OneDrive');
        if (++failures > 4) { if (res) await ok(res, 'Uploading to OneDrive'); throw new NetError(); }
        await timing.sleep(res ? retryAfterMs(res.headers.get('Retry-After')) ?? backoffMs(failures) : backoffMs(failures));
        try {
          const q = await request(uploadUrl, { retry: false });
          if (q.ok) from = nextFrom((await q.json().catch(() => ({}))).nextExpectedRanges, from);
        } catch { /* still offline: try the part again */ }
      }
    }
    async read(known = null) {
      const meta = await this.api(`${ROOT}:/${FILE}?$select=eTag`);
      if (meta.status === 404) return null;
      await ok(meta, 'Looking for the OneDrive copy');
      const { eTag } = await meta.json();
      if (known != null && String(known) === String(eTag)) return { unchanged: true, version: eTag };
      const r = await ok(await this.api(`${ROOT}:/${FILE}:/content`), 'Downloading from OneDrive');
      return { ...parsePayload(await r.text()), version: eTag };
    }
    async write(doc, version, meta = {}) {
      const item = await this.put(FILE, payload(doc, meta), 'application/json', version ? { ifMatch: version } : { mustBeNew: true });
      return item && item.eTag ? item.eTag : undefined;
    }
    async readBlob(h) {
      const r = await this.api(`${ROOT}:/${enc(`blobs/${h}.txt`)}:/content`);
      if (r.status === 404) return null;
      return (await ok(r, 'Downloading an attachment')).text();
    }
    async writeBlob(h, value) { await this.put(`blobs/${h}.txt`, value, 'text/plain'); }
    async listBlobs() {
      const out = []; let url = `${ROOT}:/blobs:/children?$select=name,createdDateTime&$top=999`;
      while (url) {
        const r = await this.api(url);
        if (r.status === 404) return out;
        const j = await (await ok(r, 'Listing attachments')).json();
        for (const f of j.value || []) { const m = /^([0-9a-f]+)\.txt$/.exec(f.name || ''); if (m) out.push({ hash: m[1], created: Date.parse(f.createdDateTime) || 0 }); }
        url = j['@odata.nextLink'] || '';
      }
      return out;
    }
    async deleteBlob(h) {
      const r = await this.api(`${ROOT}:/${enc(`blobs/${h}.txt`)}`, { method: 'DELETE' });
      if (r.status !== 404) await ok(r, 'Removing an attachment');
    }
  }

  const providers = { google: new GoogleDrive(), microsoft: new OneDrive() };

  /** Sends the page to the provider's sign-in. silent = no prompt, used to renew. */
  async function startSignIn(type, { silent = false, scopes = [], purpose = 'sync', resume = null } = {}) {
    const p = providers[type];
    const { url, pending } = await p.authUrl(silent, scopes);
    ls.set(PENDING, { ...pending, provider: type, silent, purpose, resume, at: Date.now() });
    location.assign(url);
  }

  /* Signing in again without leaving the page. Google gives a web app no lasting sign-in, so renewing means
     visiting Google; done in the page it reloads the app. Instead a small window goes there (at once, signed in,
     when Google can), comes back to this address and hands the answer over through this site's own storage
     (boot.js does that and closes the window), and the token is checked and kept here. Browsers open windows
     only from a click, so this must start in one: the window is opened before anything is awaited. */
  let windowRun = 0;
  /** Resolves { ok } / { ok: false, error } once the window answers, { ok: false, blocked } when no window could
      open, { ok: false, timeout } when none answered (closed, or an installed iPhone app, whose storage the
      browser's window does not share). */
  async function signInWindow(type, { scopes = [], timeoutMs = 180000 } = {}) {
    const p = providers[type];
    const w = window.open('', 'pd-signin', 'popup,width=500,height=660');
    if (!w) return { ok: false, blocked: true };
    const run = ++windowRun;
    let url, pending;
    try { ({ url, pending } = await p.authUrl(true, scopes)); } catch (e) { try { w.close(); } catch { /* gone */ } return { ok: false, error: e.message }; }
    // If the provider needs the person (pick an account, approve again), the window shows its sign-in instead.
    const next = url.replace(/([?&]prompt=)none\b/, '$1select_account');
    ls.set(WINDOW_RESULT, null);
    ls.set(WINDOW, { state: pending.state, provider: type, next, at: Date.now() });
    try { w.location.href = url; } catch { ls.set(WINDOW, null); return { ok: false, blocked: true }; }
    const answer = await new Promise((resolve) => {
      const done = (r) => { clearInterval(poll); clearTimeout(timer); removeEventListener('storage', onStorage); resolve(r); };
      const check = () => {
        if (run !== windowRun) { done(null); return; }   // a newer window took over
        const r = ls.get(WINDOW_RESULT);
        if (r && r.state === pending.state) { ls.set(WINDOW_RESULT, null); done(r); }
      };
      const onStorage = (e) => { if (e.key === WINDOW_RESULT) check(); };
      addEventListener('storage', onStorage);
      const poll = setInterval(check, 400);
      const timer = setTimeout(() => done(null), timeoutMs);
    });
    if (run === windowRun) ls.set(WINDOW, null);
    if (!answer) return { ok: false, timeout: true };
    const params = new URLSearchParams(answer.hash);
    if (params.get('error')) return { ok: false, error: params.get('error_description') || params.get('error') };
    try { await p.complete(params, pending); return { ok: true }; } catch (e) { return { ok: false, error: e.message }; }
  }

  /** Finishes a sign-in when the page loads with the provider's answer in the URL. */
  async function handleRedirect() {
    const pending = ls.get(PENDING);
    if (!pending) return null;
    const params = new URLSearchParams(location.hash.slice(1));
    if (params.get('state') !== pending.state) {
      if (Date.now() - (pending.at || 0) > 10 * 60000) ls.set(PENDING, null);
      return null;
    }
    ls.set(PENDING, null);
    history.replaceState(null, '', location.pathname + location.search);
    const p = providers[pending.provider];
    const base = { provider: pending.provider, silent: pending.silent, purpose: pending.purpose || 'sync', resume: pending.resume || null };
    let result;
    if (params.get('error')) result = { ...base, ok: false, error: params.get('error_description') || params.get('error') };
    else {
      try { await p.complete(params, pending); result = { ...base, ok: true }; }
      catch (e) { result = { ...base, ok: false, error: e.message }; }
    }
    window.PDCloud.lastReturn = result;
    try { window.dispatchEvent(new CustomEvent('pd-auth-return', { detail: result })); } catch { /* old browsers */ }
    return result;
  }

  window.PDCloud = {
    providers, startSignIn, signInWindow, handleRedirect, redirectUri, clientId, setClientId: (type, v) => ls.set('pd.clientId.' + type, v ? String(v).trim() : null), NetError,
    request,   // fetch with a time limit, retries and Retry-After, for other code that talks to the cloud
    // for tests
    _test: { timing, request, retryAfterMs, parsePayload, payload, SIMPLE_MAX },
  };
})();
