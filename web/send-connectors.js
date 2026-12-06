/* PaperDesk "Send to" connectors: create items directly in other tools.
   Every call goes straight from this device to the tool's own API; nothing
   passes through a PaperDesk server. Tokens typed here stay on this device.
   Only tools whose APIs accept requests from web apps (CORS) are here: Notion's
   API does not, so Notion is reached through files and copy instead. The same
   code loads in Node for tests (with fetch replaced). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./send-formats.js'));
  else root.PDSendConnectors = factory(root.PDSendFormats);
})(typeof self !== 'undefined' ? self : this, function (F) {
  'use strict';

  /* ------------------------------------------------------------ helpers */
  class SendError extends Error { constructor(msg, code, status) { super(msg); this.code = code; this.status = status; } }
  const NET_MSG = 'The browser could not reach this service. You may be offline, or the service does not accept requests from web apps — try another way below.';
  const UNCONFIRMED = 'Sent. The service does not let the browser confirm delivery, so check there before sending again.';
  // Tests replace sleep so retries do not really wait.
  const timing = { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), tries: 4, maxWait: 60000 };

  async function readBody(res) {
    const text = await res.text().catch(() => '');
    try { return { text, json: text ? JSON.parse(text) : null }; } catch { return { text, json: null }; }
  }
  function errorFrom(res, { text, json }) {
    if (res.status === 429) return new SendError('Too many requests: the service asked PaperDesk to slow down. Wait a minute, then retry the ones that failed.', 'rate', 429);
    const j = json || {};
    const msg = j.error?.message || j.error_description || j.message || (typeof j.error === 'string' ? j.error : '') || j.errors?.[0]?.message || j.err || (text || '').slice(0, 200);
    const pre = res.status === 401 ? 'Not signed in or the token is not valid. ' : res.status === 403 ? 'Not allowed: check the token\'s permissions. ' : res.status === 404 ? 'Not found: check the list, board or page you chose. ' : '';
    return new SendError(`${pre}${msg || 'HTTP ' + res.status}`.trim(), res.status === 401 ? 'auth' : 'http', res.status);
  }
  /**
   * How long to wait (ms) before trying again after a reply with this status, or -1 for
   * "do not retry". "Too many requests" (429) waits for Retry-After (seconds or a date),
   * else a retry_after field in the reply (Discord), else 1, 2, 4 s. "Busy" (503) is
   * retried only when the service says when. Browsers hide Retry-After from web apps
   * unless the service exposes it, hence the fallbacks.
   */
  function retryDelay(status, retryAfter, attempt, json, now = Date.now()) {
    if (status !== 429 && status !== 503) return -1;
    let s = NaN;
    if (retryAfter != null && String(retryAfter).trim() !== '') {
      s = Number(retryAfter);
      if (!Number.isFinite(s)) { const t = Date.parse(retryAfter); if (!Number.isNaN(t)) s = (t - now) / 1000; }
    }
    if (!Number.isFinite(s) && json && Number.isFinite(Number(json.retry_after))) s = Number(json.retry_after);
    if (!Number.isFinite(s)) { if (status === 503) return -1; s = 2 ** attempt; }
    return Math.max(0, Math.round(s * 1000));
  }
  /** Runs one request, waiting and trying again (a few times) while the service says "too many requests". */
  async function respond(doFetch) {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch();
      const body = await readBody(res);
      if (res.ok) return body.json ?? body.text;
      const wait = attempt < timing.tries - 1 ? retryDelay(res.status, res.headers?.get?.('Retry-After'), attempt, body.json) : -1;
      if (wait < 0 || wait > timing.maxWait) throw errorFrom(res, body);
      await timing.sleep(wait);
    }
  }
  // The cloud helper (sync-cloud.js) adds a time limit, so a stalled service fails instead of hanging; retries stay
  // here in respond(), so a request is never repeated by both.
  const fetchOnce = (url, opts) => (globalThis.PDCloud?.request ? globalThis.PDCloud.request(url, { ...opts, retry: false }) : fetch(url, opts));
  const http = (url, opts = {}) => respond(async () => { try { return await fetchOnce(url, opts); } catch { throw new SendError(NET_MSG, 'net'); } });
  async function viaProvider(type, url, opts = {}) {
    const p = globalThis.PDCloud?.providers?.[type];
    if (!p?.connected) throw new SendError('Connect your account first.', 'auth');
    return respond(async () => {
      try { return await p.api(url, opts); } catch (e) { if (e.code === 'auth') throw new SendError('Your sign-in has expired. Connect again to continue.', 'auth'); throw new SendError(NET_MSG, 'net'); }
    });
  }
  /** Posts a "simple" request whose reply the browser may not read (the service sends no
      CORS headers), such as a Slack webhook. It arrives, but delivery cannot be confirmed,
      so it is reported as sent rather than failed, and sending again cannot post it twice. */
  async function blindPost(url, body) {
    try { await fetch(url, { method: 'POST', mode: 'no-cors', body }); } catch { throw new SendError(NET_MSG, 'net'); }
    return { note: UNCONFIRMED };
  }
  /** Collects a picker list across pages. page(cursor, n) returns { items, next }; a falsy next ends it. */
  async function allPages(page, max = 1000) {
    const out = []; let cursor, n = 0;
    do { const r = await page(cursor, n++); out.push(...(r.items || [])); cursor = r.next; } while (cursor && out.length < max && n < 50);
    return out.slice(0, max);
  }
  /** Pages numbered 1, 2, 3…: get(page) returns that page's array; a short page is the last. */
  const numbered = (get, per = 100) => allPages(async (page) => { const p = page || 1; const arr = await get(p); const items = Array.isArray(arr) ? arr : []; return { items, next: items.length >= per ? p + 1 : 0 }; });

  const GRAPH = 'https://graph.microsoft.com/v1.0';
  const ms = (path, opts) => viaProvider('microsoft', path.startsWith('http') ? path : GRAPH + path, opts);
  const msAll = (path) => allPages(async (next) => { const j = await ms(next || path); return { items: j?.value || [], next: j?.['@odata.nextLink'] }; });
  const goog = (url, opts) => viaProvider('google', url, opts);
  const seg = encodeURIComponent;
  const bearer = (token, extra = {}) => ({ Authorization: `Bearer ${String(token || '').trim()}`, ...extra });
  const jsonOpts = (method, body, headers = {}) => ({ method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  const sleep = (ms2) => timing.sleep(ms2);
  const uuid = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => ((Math.random() * 16) | (c === 'y' ? 8 : 0)).toString(16)));
  const details = (it, { tasks = false } = {}) => [it.text.trim(), tasks ? it.tasks.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.title}`).join('\n') : '', it.url, it.location ? `Location: ${it.location}` : ''].filter(Boolean).join('\n\n');
  const localISO = (it) => (it.dueDate ? new Date(`${it.dueDate}T${it.dueTime || '00:00'}:00`).toISOString() : '');
  const blobOf = (a) => new Blob([F.dataUrlBytes(a.dataUrl)], { type: a.mime });
  const combinedTitle = (ctx) => ctx.title || `${ctx.desk || 'PaperDesk'} — ${new Date().toLocaleDateString()}`;
  const clip = F.clip;

  /**
   * The shared send loop. Runs fn once per item, or once per batch of items when
   * opts.batch is given (fn then gets an array). Each result row has the item's title,
   * ok, and the ids of the notes it covers, so "Retry failed only" can resend just those.
   * One row per batch, or one per item with opts.perItem (fn may then return an array
   * with one result per item). Stops at sign-in, network or rate-limit errors and marks
   * the rest "Not sent".
   *   opts: { batch, perItem, title(batchItems) — the row title for a batch of several }
   */
  async function each(items, ctx, fn, opts = {}) {
    const grouped = opts.batch != null, size = Math.max(1, opts.batch || 1);
    const units = []; for (let i = 0; i < items.length; i += size) units.push(items.slice(i, i + size));
    const rowsOf = (u) => (opts.perItem ? u.map((it) => ({ title: it.title, ids: [it.id] }))
      : [{ title: u.length === 1 ? u[0].title : (opts.title?.(u) || `${u.length} notes`), ids: u.map((it) => it.id) }]);
    const out = [];
    for (let k = 0, done = 0; k < units.length; done += units[k].length, k++) {
      const u = units[k], rows = rowsOf(u);
      ctx.progress?.(done, items.length);
      try {
        const r = await fn(grouped ? u : u[0], k);
        rows.forEach((row, i) => out.push({ ...row, ok: true, ...((Array.isArray(r) ? r[i] : r) || {}) }));
      } catch (e) {
        rows.forEach((row) => out.push({ ...row, ok: false, error: e.message, code: e.code }));
        if (e.code === 'auth' || e.code === 'net' || e.code === 'rate') {
          for (const rest of units.slice(k + 1)) for (const row of rowsOf(rest)) out.push({ ...row, ok: false, error: 'Not sent', code: 'notsent' });
          break;
        }
      }
    }
    ctx.progress?.(items.length, items.length);
    return out;
  }
  const pick = (arr, value, label) => (arr || []).map((x) => ({ value: String(typeof value === 'function' ? value(x) : x[value]), label: typeof label === 'function' ? label(x) : x[label] }));

  const COMBINE = { key: 'combine', label: 'How to send', type: 'choice', def: 'each', choices: [['each', 'One per note'], ['one', 'All notes together']] };
  const SPLIT = { key: 'split', label: 'Checklist items', type: 'choice', def: 'steps', choices: [['steps', 'Keep inside each task'], ['tasks', 'Make each item its own task']] };
  const TAGS = { key: 'tags', label: 'Badges', type: 'choice', def: 'off', choices: [['off', 'Leave out'], ['on', 'Add as labels / tags']] };
  const PROXY_NOTE = (name) => `${name} may refuse requests from web apps (CORS); it then needs a relay (proxy) in between. If sending fails, use the CSV route, or send through Zapier or Make, which act as that relay.`;

  /* ================================================================ Microsoft */
  const C = {};
  C.onenote = {
    name: 'OneNote', auth: 'microsoft', scopes: ['Notes.Create'],
    steps: ['Connect your Microsoft account. PaperDesk asks only to create pages and see notebook names.', 'Choose a notebook and section.'],
    fields: [
      { key: 'notebook', label: 'Notebook', type: 'picker', load: async () => pick(await msAll('/me/onenote/notebooks?$select=id,displayName&$orderby=displayName'), 'id', 'displayName') },
      { key: 'section', label: 'Section', type: 'picker', deps: ['notebook'], empty: 'Default section', load: async (cfg) => pick(await msAll(`/me/onenote/notebooks/${seg(cfg.notebook)}/sections?$select=id,displayName`), 'id', 'displayName') },
    ],
    options: [{ ...COMBINE, choices: [['each', 'One page per note'], ['one', 'One page with all notes']] }],
    async send(items, cfg, ctx) {
      const url = cfg.section ? `/me/onenote/sections/${seg(cfg.section)}/pages` : '/me/onenote/pages';
      return each(items, ctx, async (g) => {
        const title = g.length > 1 ? combinedTitle(ctx) : g[0].title;
        let n = 0; const parts = [];
        const withParts = g.map((it) => ({ ...it, attachments: it.attachments.map((a) => { const part = `p${++n}`; parts.push({ part, a }); return { ...a, part }; }) }));
        const body = withParts.map((it) => F.itemHtml(it, { flavor: 'onenote', images: 'parts', level: g.length > 1 ? 2 : 0 })).join('\n<br/>\n');
        const html = `<!DOCTYPE html><html><head><title>${F.esc(title)}</title><meta name="created" content="${new Date().toISOString()}"/></head><body>${body}</body></html>`;
        let res;
        if (!parts.length) res = await ms(url, { method: 'POST', headers: { 'Content-Type': 'text/html' }, body: html });
        else {
          const fd = new FormData();
          fd.append('Presentation', new Blob([html], { type: 'text/html' }));
          for (const { part, a } of parts) fd.append(part, blobOf(a), a.name);
          res = await ms(url, { method: 'POST', body: fd });
        }
        return { url: res?.links?.oneNoteWebUrl?.href || '' };
      }, { batch: ctx.opts.combine === 'one' ? items.length : 1, title: () => combinedTitle(ctx) });
    },
  };

  C.mstodo = {
    name: 'Microsoft To Do', auth: 'microsoft', scopes: ['Tasks.ReadWrite'],
    steps: ['Connect your Microsoft account. PaperDesk asks to read and create your tasks.', 'Choose a list, or let PaperDesk make one called "PaperDesk".'],
    fields: [{ key: 'list', label: 'List', type: 'picker', load: async () => [{ value: '__new', label: 'New list: PaperDesk' }, ...pick(await msAll('/me/todo/lists'), 'id', 'displayName')] }],
    options: [SPLIT],
    async send(items, cfg, ctx) {
      let list = cfg.list;
      if (!list || list === '__new') {
        const lists = await msAll('/me/todo/lists');
        list = lists.find((l) => l.displayName === 'PaperDesk')?.id || (await ms('/me/todo/lists', jsonOpts('POST', { displayName: 'PaperDesk' }))).id;
      }
      const make = async (title, it, { body = '', done = false, withDue = true } = {}) => {
        const t = { title: clip(title, 255), status: done ? 'completed' : 'notStarted', importance: it.priority === 'high' ? 'high' : 'normal' };
        if (body) t.body = { content: body, contentType: 'text' };
        if (withDue && it.dueDate) {
          t.dueDateTime = { dateTime: `${it.dueDate}T00:00:00`, timeZone: 'UTC' };
          if (it.dueTime) { t.isReminderOn = true; t.reminderDateTime = { dateTime: localISO(it).replace('Z', ''), timeZone: 'UTC' }; }
        }
        return ms(`/me/todo/lists/${seg(list)}/tasks`, jsonOpts('POST', t));
      };
      return each(items, ctx, async (it) => {
        if (ctx.opts.split === 'tasks' && it.tasks.length) {
          for (const s of it.tasks) await make(s.title, it, { body: `From "${it.title}"`, done: s.done });
          return { note: `${it.tasks.length} tasks` };
        }
        const task = await make(it.title, it, { body: details(it), done: it.done });
        for (const s of it.tasks) await ms(`/me/todo/lists/${seg(list)}/tasks/${seg(task.id)}/checklistItems`, jsonOpts('POST', { displayName: clip(s.title, 255), isChecked: s.done }));
        return { note: it.tasks.length ? `${it.tasks.length} steps` : '' };
      }).then((r) => { r.open = { url: 'https://to-do.live.com/tasks/', label: 'Open Microsoft To Do' }; return r; });
    },
  };

  C.planner = {
    name: 'Planner', auth: 'microsoft', scopes: ['Tasks.ReadWrite'], note: 'Works with Microsoft 365 work or school accounts. Personal accounts have no Planner.',
    steps: ['Connect the Microsoft 365 account that has your plans.', 'Choose a plan and a bucket.'],
    fields: [
      { key: 'plan', label: 'Plan', type: 'picker', required: true, load: async () => pick(await msAll('/me/planner/plans'), 'id', 'title') },
      { key: 'bucket', label: 'Bucket', type: 'picker', deps: ['plan'], empty: 'No bucket', load: async (cfg) => pick(await msAll(`/planner/plans/${seg(cfg.plan)}/buckets`), 'id', 'name') },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.plan) throw new SendError('Choose a plan first.', 'config');
      return each(items, ctx, async (it) => {
        const t = { planId: cfg.plan, title: clip(it.title, 255), priority: it.priority === 'high' ? 1 : it.priority === 'medium' ? 3 : 5, percentComplete: it.done ? 100 : 0 };
        if (cfg.bucket) t.bucketId = cfg.bucket;
        if (it.dueDate) t.dueDateTime = `${it.dueDate}T12:00:00Z`;
        const task = await ms('/planner/tasks', jsonOpts('POST', t));
        const desc = details(it);
        if (desc || it.tasks.length) {
          let det; for (let k = 0; k < 3; k++) { try { det = await ms(`/planner/tasks/${seg(task.id)}/details`); break; } catch (e) { if (k === 2) throw e; await sleep(800); } }
          const checklist = {}; it.tasks.slice(0, 20).forEach((s) => { checklist[uuid()] = { '@odata.type': 'microsoft.graph.plannerChecklistItem', title: clip(s.title, 100), isChecked: s.done }; });
          await ms(`/planner/tasks/${seg(task.id)}/details`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'If-Match': det['@odata.etag'] }, body: JSON.stringify({ description: desc, ...(it.tasks.length ? { checklist, previewType: 'checklist' } : {}) }) });
        }
        return {};
      });
    },
  };

  /* ================================================================ Google */
  const GT = 'https://tasks.googleapis.com/tasks/v1';
  C.gtasks = {
    name: 'Google Tasks', auth: 'google', scopes: ['https://www.googleapis.com/auth/tasks'],
    steps: ['Connect your Google account. PaperDesk asks to manage your Google Tasks.', 'Choose a task list.'],
    fields: [{ key: 'list', label: 'Task list', type: 'picker', empty: 'My Tasks (default list)', load: async () => pick(await allPages(async (tok) => { const j = await goog(`${GT}/users/@me/lists?maxResults=100${tok ? `&pageToken=${seg(tok)}` : ''}`); return { items: j?.items || [], next: j?.nextPageToken }; }), 'id', 'title') }],
    options: [SPLIT],
    async send(items, cfg, ctx) {
      const list = cfg.list || '@default';
      const add = (body, q = '') => goog(`${GT}/lists/${seg(list)}/tasks${q}`, jsonOpts('POST', body));
      return each(items, ctx, async (it) => {
        const base = (title, notes, done) => ({ title: clip(title, 1024), ...(notes ? { notes: clip(notes, 8000) } : {}), ...(it.dueDate ? { due: `${it.dueDate}T00:00:00.000Z` } : {}), status: done ? 'completed' : 'needsAction' });
        if (ctx.opts.split === 'tasks' && it.tasks.length) { for (const s of [...it.tasks].reverse()) await add(base(s.title, `From "${it.title}"`, s.done)); return { note: `${it.tasks.length} tasks` }; }
        const t = await add(base(it.title, details(it), it.done));
        let prev = '';
        for (const s of it.tasks) { const sub = await add(base(s.title, '', s.done), `?parent=${seg(t.id)}${prev ? `&previous=${seg(prev)}` : ''}`); prev = sub.id; }
        return { url: t.webViewLink || '' };
      }).then((r) => { r.open = { url: 'https://tasks.google.com/', label: 'Open Google Tasks' }; return r; });
    },
  };

  C.gdocs = {
    name: 'Google Docs', auth: 'google', scopes: ['https://www.googleapis.com/auth/drive.file'],
    steps: ['Connect your Google account. PaperDesk asks only to create files it can see itself, nothing else in your Drive.'],
    fields: [{ key: 'name', label: 'Document name', type: 'text', placeholder: 'Leave empty to use the desk name and date' }],
    options: [{ ...COMBINE, def: 'one', choices: [['one', 'One document with all notes'], ['each', 'One document per note']] }],
    async send(items, cfg, ctx) {
      const docTitle = () => cfg.name || combinedTitle(ctx);
      return each(items, ctx, async (g) => {
        const title = g.length > 1 ? docTitle() : g[0].title;
        const html = F.toHtml(g, { standalone: true, title: g.length > 1 ? title : '' });
        const boundary = 'pd' + Math.random().toString(36).slice(2);
        const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: title, mimeType: 'application/vnd.google-apps.document' })}\r\n--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${html}\r\n--${boundary}--`;
        const f = await goog('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
        return { url: f.webViewLink || `https://docs.google.com/document/d/${f.id}/edit` };
      }, { batch: ctx.opts.combine !== 'each' ? items.length : 1, title: docTitle });
    },
  };

  /* ================================================================ Token-based tools */
  const TD = 'https://api.todoist.com/api/v1';
  const listOf = (j) => (Array.isArray(j) ? j : j?.results || j?.items || []);
  C.todoist = {
    name: 'Todoist', auth: 'token',
    steps: ['In Todoist open Settings → Integrations → Developer and copy your API token.', 'Paste it below. It stays on this device.'],
    fields: [
      { key: 'token', label: 'API token', type: 'password', required: true },
      { key: 'project', label: 'Project', type: 'picker', deps: ['token'], empty: 'Inbox', load: async (cfg) => pick(await allPages(async (cur) => { const j = await http(`${TD}/projects?limit=200${cur ? `&cursor=${seg(cur)}` : ''}`, { headers: bearer(cfg.token) }); return { items: listOf(j), next: j?.next_cursor }; }), 'id', 'name') },
    ],
    options: [TAGS],
    async send(items, cfg, ctx) {
      const H = bearer(cfg.token);
      const add = (body) => http(`${TD}/tasks`, jsonOpts('POST', body, H));
      return each(items, ctx, async (it) => {
        const body = { content: clip(it.title, 500), description: details(it), priority: it.priority === 'high' ? 4 : it.priority === 'medium' ? 3 : 1 };
        if (cfg.project) body.project_id = cfg.project;
        if (it.dueTime) body.due_datetime = localISO(it); else if (it.dueDate) body.due_date = it.dueDate;
        if (ctx.opts.tags === 'on' && it.tags.length) body.labels = it.tags.map((t) => t.replace(/\s+/g, '_'));
        const t = await add(body);
        for (const s of it.tasks) {
          const sub = await add({ content: clip(s.title, 500), parent_id: t.id, ...(cfg.project ? { project_id: cfg.project } : {}) });
          if (s.done) await http(`${TD}/tasks/${seg(sub.id)}/close`, { method: 'POST', headers: H });
        }
        return { url: t.url || `https://app.todoist.com/app/task/${t.id}` };
      });
    },
  };

  // Trello: the key and token go in the Authorization header, never in the address.
  const TR = 'https://api.trello.com/1';
  const trH = (cfg, extra = {}) => ({ Authorization: `OAuth oauth_consumer_key="${String(cfg.key || '').trim()}", oauth_token="${String(cfg.token || '').trim()}"`, ...extra });
  C.trello = {
    name: 'Trello', auth: 'token',
    steps: [
      'Open trello.com/power-ups/admin, create a Power-Up for your workspace (any name, e.g. PaperDesk), then open its API key tab and generate a key.',
      'Paste the key below, then press "Get token" and approve. Copy the token Trello shows and paste it below. The token lasts 30 days; after that, press "Get token" again.',
    ],
    fields: [
      { key: 'key', label: 'API key', type: 'text', required: true },
      { key: 'token', label: 'Token', type: 'password', required: true, action: { label: 'Get token', href: (cfg) => cfg.key ? `https://trello.com/1/authorize?expiration=30days&name=PaperDesk&scope=read,write&response_type=token&key=${seg(cfg.key)}` : '' } },
      { key: 'board', label: 'Board', type: 'picker', required: true, deps: ['key', 'token'], load: async (cfg) => pick(await http(`${TR}/members/me/boards?fields=name&filter=open`, { headers: trH(cfg) }), 'id', 'name') },
      { key: 'list', label: 'List', type: 'picker', required: true, deps: ['board'], load: async (cfg) => pick(await http(`${TR}/boards/${seg(cfg.board)}/lists?fields=name&filter=open`, { headers: trH(cfg) }), 'id', 'name') },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.list) throw new SendError('Choose a list first.', 'config');
      const post = (path, body) => http(`${TR}${path}`, jsonOpts('POST', body, trH(cfg)));
      return each(items, ctx, async (it) => {
        const card = await post('/cards', { idList: cfg.list, name: clip(it.title, 16384), desc: details(it), pos: 'bottom', ...(it.dueDate ? { due: localISO(it) } : {}) });
        if (it.tasks.length) {
          const cl = await post('/checklists', { idCard: card.id, name: 'Checklist' });
          for (const s of it.tasks) await post(`/checklists/${seg(cl.id)}/checkItems`, { name: s.title, checked: s.done });
        }
        if (it.url) await post(`/cards/${seg(card.id)}/attachments`, { url: it.url });
        for (const a of it.attachments) { const fd = new FormData(); fd.append('file', blobOf(a), a.name); fd.append('name', a.name); await http(`${TR}/cards/${seg(card.id)}/attachments`, { method: 'POST', headers: trH(cfg), body: fd }); }
        return { url: card.shortUrl || card.url };
      });
    },
  };

  const AS = 'https://app.asana.com/api/1.0';
  const asanaAll = (cfg, path) => allPages(async (off) => { const j = await http(`${AS}${path}${path.includes('?') ? '&' : '?'}limit=100${off ? `&offset=${seg(off)}` : ''}`, { headers: bearer(cfg.token) }); return { items: j?.data || [], next: j?.next_page?.offset }; });
  C.asana = {
    name: 'Asana', auth: 'token',
    steps: ['Open app.asana.com/0/my-apps, create a personal access token and copy it.', 'Paste it below and choose the workspace and project.'],
    fields: [
      { key: 'token', label: 'Personal access token', type: 'password', required: true },
      { key: 'workspace', label: 'Workspace', type: 'picker', required: true, deps: ['token'], load: async (cfg) => pick(await asanaAll(cfg, '/workspaces'), 'gid', 'name') },
      { key: 'project', label: 'Project', type: 'picker', deps: ['workspace'], empty: 'My Tasks', load: async (cfg) => pick(await asanaAll(cfg, `/projects?workspace=${seg(cfg.workspace)}&archived=false`), 'gid', 'name') },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.workspace) throw new SendError('Choose a workspace first.', 'config');
      const H = bearer(cfg.token);
      return each(items, ctx, async (it) => {
        const data = { name: it.title, notes: details(it), workspace: cfg.workspace, completed: it.done };
        if (cfg.project) data.projects = [cfg.project]; else data.assignee = 'me';
        if (it.dueTime) data.due_at = localISO(it); else if (it.dueDate) data.due_on = it.dueDate;
        const t = (await http(`${AS}/tasks?opt_fields=permalink_url`, jsonOpts('POST', { data }, H))).data;
        for (const s of it.tasks) await http(`${AS}/tasks/${seg(t.gid)}/subtasks`, jsonOpts('POST', { data: { name: s.title, completed: s.done } }, H));
        return { url: t.permalink_url };
      });
    },
  };

  // Linear, ClickUp and monday.com take the raw key, without "Bearer".
  const LIN = 'https://api.linear.app/graphql';
  const gql = (cfg, query, variables) => http(LIN, jsonOpts('POST', { query, variables }, { Authorization: String(cfg.token || '').trim() })).then((j) => { if (j.errors?.length) throw new SendError(j.errors[0].message, 'http'); return j.data; });
  C.linear = {
    name: 'Linear', auth: 'token',
    steps: ['In Linear open Settings → Security & access → Personal API keys, create a key and copy it.', 'Paste it below and choose the team.'],
    fields: [
      { key: 'token', label: 'API key', type: 'password', required: true },
      { key: 'team', label: 'Team', type: 'picker', required: true, deps: ['token'], load: async (cfg) => pick(await allPages(async (after) => {
        const d = await gql(cfg, 'query($after: String) { teams(first: 100, after: $after) { nodes { id name key } pageInfo { hasNextPage endCursor } } }', { after: after || null });
        return { items: d.teams.nodes, next: d.teams.pageInfo?.hasNextPage && d.teams.pageInfo.endCursor };
      }), 'id', (t) => `${t.name} (${t.key})`) },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.team) throw new SendError('Choose a team first.', 'config');
      return each(items, ctx, async (it) => {
        const input = { teamId: cfg.team, title: it.title, description: [it.text.trim(), it.tasks.map((s) => `- [${s.done ? 'x' : ' '}] ${s.title}`).join('\n'), it.url].filter(Boolean).join('\n\n'), priority: it.priority === 'high' ? 2 : it.priority === 'medium' ? 3 : 0 };
        if (it.dueDate) input.dueDate = it.dueDate;
        const d = await gql(cfg, 'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url identifier } } }', { input });
        return { url: d.issueCreate.issue?.url, note: d.issueCreate.issue?.identifier };
      });
    },
  };

  const ghH = (cfg) => bearer(cfg.token, { Accept: 'application/vnd.github+json' });
  C.github = {
    name: 'GitHub Issues', auth: 'token',
    steps: ['On GitHub open Settings → Developer settings → Personal access tokens → Fine-grained tokens.', 'Create a token for the repository with "Issues: Read and write", copy it and paste it below.'],
    fields: [
      { key: 'token', label: 'Token', type: 'password', required: true },
      { key: 'repo', label: 'Repository', type: 'picker', required: true, deps: ['token'], load: async (cfg) => pick(await numbered((p) => http(`https://api.github.com/user/repos?per_page=100&sort=updated&page=${p}`, { headers: ghH(cfg) })), 'full_name', 'full_name') },
    ],
    options: [TAGS],
    async send(items, cfg, ctx) {
      if (!cfg.repo) throw new SendError('Choose a repository first.', 'config');
      return each(items, ctx, async (it) => {
        const body = { title: it.title, body: F.itemMarkdown(it, { level: 0 }) };
        if (ctx.opts.tags === 'on' && it.tags.length) body.labels = it.tags;
        const r = await http(`https://api.github.com/repos/${cfg.repo.split('/').map(seg).join('/')}/issues`, jsonOpts('POST', body, ghH(cfg)));
        return { url: r.html_url, note: `#${r.number}` };
      });
    },
  };

  const glBase = (cfg) => `${(cfg.host || 'https://gitlab.com').replace(/\/+$/, '')}/api/v4`;
  C.gitlab = {
    name: 'GitLab Issues', auth: 'token',
    steps: ['In GitLab open Preferences → Access tokens, create a token with the "api" scope and copy it.', 'Paste it below. For your own GitLab server, change the address.'],
    fields: [
      { key: 'host', label: 'GitLab address', type: 'url', placeholder: 'https://gitlab.com' },
      { key: 'token', label: 'Access token', type: 'password', required: true },
      // watch: the list reloads when the server address changes, though the address is optional.
      { key: 'project', label: 'Project', type: 'picker', required: true, deps: ['token'], watch: ['host'], load: async (cfg) => pick(await numbered((p) => http(`${glBase(cfg)}/projects?membership=true&simple=true&per_page=100&order_by=last_activity_at&page=${p}`, { headers: bearer(cfg.token) })), 'id', 'path_with_namespace') },
    ],
    options: [TAGS],
    async send(items, cfg, ctx) {
      if (!cfg.project) throw new SendError('Choose a project first.', 'config');
      return each(items, ctx, async (it) => {
        const body = { title: it.title, description: F.itemMarkdown(it, { level: 0 }) };
        if (it.dueDate) body.due_date = it.dueDate;
        if (ctx.opts.tags === 'on' && it.tags.length) body.labels = it.tags.join(',');
        const r = await http(`${glBase(cfg)}/projects/${seg(cfg.project)}/issues`, jsonOpts('POST', body, bearer(cfg.token)));
        return { url: r.web_url, note: `#${r.iid}` };
      });
    },
  };

  const CU = 'https://api.clickup.com/api/v2';
  const cuH = (cfg) => ({ Authorization: String(cfg.token || '').trim() });
  C.clickup = {
    name: 'ClickUp', auth: 'token', beta: true, note: PROXY_NOTE('ClickUp'),
    steps: ['In ClickUp open your avatar → Settings → Apps and generate a personal API token (starts with pk_).', 'Paste it below and choose the list.'],
    fields: [
      { key: 'token', label: 'API token', type: 'password', required: true },
      { key: 'list', label: 'List', type: 'picker', required: true, deps: ['token'], load: async (cfg) => {
        const out = [];
        for (const team of (await http(`${CU}/team`, { headers: cuH(cfg) })).teams || []) {
          for (const space of (await http(`${CU}/team/${seg(team.id)}/space?archived=false`, { headers: cuH(cfg) })).spaces || []) {
            for (const l of (await http(`${CU}/space/${seg(space.id)}/list?archived=false`, { headers: cuH(cfg) })).lists || []) out.push({ value: String(l.id), label: `${space.name} / ${l.name}` });
            for (const f of (await http(`${CU}/space/${seg(space.id)}/folder?archived=false`, { headers: cuH(cfg) })).folders || []) for (const l of f.lists || []) out.push({ value: String(l.id), label: `${space.name} / ${f.name} / ${l.name}` });
          }
        }
        return out;
      } },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.list) throw new SendError('Choose a list first.', 'config');
      return each(items, ctx, async (it) => {
        const body = { name: it.title, markdown_description: [it.text.trim(), it.url].filter(Boolean).join('\n\n'), ...(it.priority ? { priority: it.priority === 'high' ? 1 : 2 } : {}) };
        if (it.dueDate) { body.due_date = new Date(`${it.dueDate}T${it.dueTime || '12:00'}:00`).getTime(); body.due_date_time = !!it.dueTime; }
        const t = await http(`${CU}/list/${seg(cfg.list)}/task`, jsonOpts('POST', body, cuH(cfg)));
        if (it.tasks.length) {
          const cl = (await http(`${CU}/task/${seg(t.id)}/checklist`, jsonOpts('POST', { name: 'Checklist' }, cuH(cfg)))).checklist;
          for (const s of it.tasks) await http(`${CU}/checklist/${seg(cl.id)}/checklist_item`, jsonOpts('POST', { name: s.title, resolved: s.done }, cuH(cfg)));
        }
        return { url: t.url };
      });
    },
  };

  const MO = 'https://api.monday.com/v2';
  const mo = (cfg, query, variables) => http(MO, jsonOpts('POST', { query, variables }, { Authorization: String(cfg.token || '').trim() })).then((j) => { if (j.errors?.length || j.error_message) throw new SendError(j.errors?.[0]?.message || j.error_message, 'http'); return j.data; });
  C.monday = {
    name: 'monday.com', auth: 'token', beta: true, note: PROXY_NOTE('monday.com'),
    steps: ['In monday.com open your avatar → Developers → My access tokens, and copy the token.', 'Paste it below and choose the board.'],
    fields: [
      { key: 'token', label: 'Access token', type: 'password', required: true },
      { key: 'board', label: 'Board', type: 'picker', required: true, deps: ['token'], load: async (cfg) => pick(await numbered(async (p) => (await mo(cfg, 'query($p: Int!) { boards(limit: 100, page: $p, state: active) { id name } }', { p })).boards), 'id', 'name') },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.board) throw new SendError('Choose a board first.', 'config');
      return each(items, ctx, async (it) => {
        const item = (await mo(cfg, 'mutation($b: ID!, $n: String!) { create_item(board_id: $b, item_name: $n) { id } }', { b: cfg.board, n: clip(it.title, 255) })).create_item;
        const html = F.itemHtml({ ...it, attachments: [] }, { level: 0 });
        if (html.trim()) await mo(cfg, 'mutation($i: ID!, $body: String!) { create_update(item_id: $i, body: $body) { id } }', { i: item.id, body: html });
        for (const s of it.tasks) await mo(cfg, 'mutation($p: ID!, $n: String!) { create_subitem(parent_item_id: $p, item_name: $n) { id } }', { p: item.id, n: clip(s.title, 255) });
        return {};
      });
    },
  };

  const AT = 'https://api.airtable.com/v0';
  C.airtable = {
    name: 'Airtable', auth: 'token',
    steps: ['Open airtable.com/create/tokens and create a token with the scopes data.records:write and schema.bases:read, and access to your base.', 'Paste it below and choose the base and table. PaperDesk fills the first matching fields: name, long text, date, multiple select, URL and checkbox.'],
    fields: [
      { key: 'token', label: 'Personal access token', type: 'password', required: true },
      { key: 'base', label: 'Base', type: 'picker', required: true, deps: ['token'], load: async (cfg) => pick(await allPages(async (off) => { const j = await http(`${AT}/meta/bases${off ? `?offset=${seg(off)}` : ''}`, { headers: bearer(cfg.token) }); return { items: j?.bases || [], next: j?.offset }; }), 'id', 'name') },
      { key: 'table', label: 'Table', type: 'picker', required: true, deps: ['base'], load: async (cfg) => pick((await http(`${AT}/meta/bases/${seg(cfg.base)}/tables`, { headers: bearer(cfg.token) })).tables, 'id', 'name') },
    ],
    async send(items, cfg, ctx) {
      if (!cfg.base || !cfg.table) throw new SendError('Choose a table first.', 'config');
      const H = bearer(cfg.token);
      const table = ((await http(`${AT}/meta/bases/${seg(cfg.base)}/tables`, { headers: H })).tables || []).find((t) => t.id === cfg.table);
      if (!table) throw new SendError('That table was not found.', 'config');
      const fields = table.fields || [];
      const f = (types) => fields.find((x) => types.includes(x.type))?.name;
      const map = { title: fields.find((x) => x.id === table.primaryFieldId)?.name, text: f(['multilineText', 'richText']), date: f(['date', 'dateTime']), tags: f(['multipleSelects']), url: f(['url']), done: f(['checkbox']) };
      const rec = (it) => {
        const o = {};
        if (map.title) o[map.title] = it.title;
        if (map.text) o[map.text] = details(it, { tasks: true });
        if (map.date && it.dueDate) o[map.date] = it.dueTime ? localISO(it) : it.dueDate;
        if (map.tags && it.tags.length) o[map.tags] = it.tags;
        if (map.url && it.url) o[map.url] = it.url;
        if (map.done) o[map.done] = !!it.done;
        return { fields: o };
      };
      // Airtable takes at most 10 records per request.
      return each(items, ctx, async (chunk) => {
        const r = await http(`${AT}/${seg(cfg.base)}/${seg(cfg.table)}`, jsonOpts('POST', { records: chunk.map(rec), typecast: true }, H));
        return chunk.map((it, k) => ({ url: r.records?.[k] ? `https://airtable.com/${cfg.base}/${cfg.table}/${r.records[k].id}` : '' }));
      }, { batch: 10, perItem: true });
    },
  };

  const RD = 'https://api.raindrop.io/rest/v1';
  C.raindrop = {
    name: 'Raindrop.io', auth: 'token',
    steps: ['Open app.raindrop.io/settings/integrations, create an app (any name), open it and press "Create test token".', 'Paste the token below. Only notes with a web link are saved.'],
    fields: [
      { key: 'token', label: 'Test token', type: 'password', required: true },
      { key: 'collection', label: 'Collection', type: 'picker', deps: ['token'], empty: 'Unsorted', load: async (cfg) => pick((await http(`${RD}/collections`, { headers: bearer(cfg.token) })).items, '_id', 'title') },
    ],
    async send(items, cfg, ctx) {
      const withUrl = items.filter((it) => /^https?:/i.test(it.url));
      const skipped = items.filter((it) => !withUrl.includes(it)).map((it) => ({ title: it.title, ids: [it.id], ok: false, error: 'No web link in this note', code: 'skipped' }));
      if (!withUrl.length) return skipped;
      // Raindrop takes at most 100 bookmarks per request.
      const res = await each(withUrl, ctx, async (chunk) => {
        await http(`${RD}/raindrops`, jsonOpts('POST', { items: chunk.map((it) => ({ link: it.url, title: it.title, excerpt: clip(it.text, 10000), tags: it.tags, pleaseParse: {}, collection: { $id: Number(cfg.collection || -1) } })) }, bearer(cfg.token)));
        return { url: 'https://app.raindrop.io/' };
      }, { batch: 100, perItem: true });
      return [...res, ...skipped];
    },
  };

  /* ================================================================ Chat */
  C.slack = {
    name: 'Slack', auth: 'token',
    steps: ['Create a Slack app at api.slack.com/apps (From scratch), turn on Incoming Webhooks and add a webhook to the channel.', 'Copy the webhook URL (https://hooks.slack.com/services/…) and paste it below.'],
    fields: [{ key: 'url', label: 'Webhook URL', type: 'url', required: true, placeholder: 'https://hooks.slack.com/services/…' }],
    options: [{ ...COMBINE, def: 'one', choices: [['one', 'One message'], ['each', 'One message per note']] }],
    async send(items, cfg, ctx) {
      if (!/^https:\/\//i.test(cfg.url || '')) throw new SendError('Enter the webhook URL (it starts with https://).', 'config');
      const mrk = (it) => [`*${it.title}*`, it.text.trim(), ...it.tasks.map((s) => `${s.done ? '☑' : '☐'} ${s.title}`), it.url].filter(Boolean).join('\n');
      // Slack webhooks send no CORS headers, so the reply cannot be read. Form-encoded is a
      // "simple" request: it is delivered without asking first, so it is sent blind, once.
      return each(items, ctx, (g) => blindPost(cfg.url, new URLSearchParams({ payload: JSON.stringify({ text: g.map(mrk).join('\n\n') }) })),
        { batch: ctx.opts.combine !== 'each' ? items.length : 1 });
    },
  };

  C.discord = {
    name: 'Discord', auth: 'token',
    steps: ['In Discord open the channel settings → Integrations → Webhooks → New Webhook, and copy its URL.', 'Paste it below.'],
    fields: [{ key: 'url', label: 'Webhook URL', type: 'url', required: true, placeholder: 'https://discord.com/api/webhooks/…' }],
    async send(items, cfg, ctx) {
      return each(items, ctx, async (it) => {
        const text = [`**${it.title}**`, it.text.trim(), ...it.tasks.map((s) => `${s.done ? '☑' : '☐'} ${s.title}`), it.url].filter(Boolean).join('\n');
        for (const part of F.splitText(text, 1900)) await http(cfg.url, jsonOpts('POST', { content: part, username: 'PaperDesk', allowed_mentions: { parse: [] } }));
        return {};
      });
    },
  };

  C.ntfy = {
    name: 'ntfy', auth: 'token',
    steps: ['Install the ntfy app on your phone (Android or iPhone) and subscribe to a topic with a hard-to-guess name, e.g. paperdesk-7f3k2.', 'Enter the same topic below. Anyone who knows the topic name can read it, so keep it unusual, or use your own ntfy server with a token.'],
    fields: [
      { key: 'server', label: 'Server', type: 'url', placeholder: 'https://ntfy.sh' },
      { key: 'topic', label: 'Topic', type: 'text', required: true },
      { key: 'token', label: 'Access token (optional)', type: 'password' },
    ],
    async send(items, cfg, ctx) {
      const server = (cfg.server || 'https://ntfy.sh').replace(/\/+$/, '');
      return each(items, ctx, async (it) => {
        const msg = { topic: cfg.topic, title: clip(it.title, 250), message: clip(F.itemText({ ...it, title: '' }).trim(), 4000) || it.title, tags: ['memo'], priority: it.priority === 'high' ? 4 : 3 };
        if (it.url) msg.click = it.url;
        await http(server, jsonOpts('POST', msg, cfg.token ? bearer(cfg.token) : {}));
        return {};
      });
    },
  };

  /* ================================================================ Webhooks (automation, custom) */
  const TEAMS_TEMPLATE = '{"type":"message","attachments":[{"contentType":"application/vnd.microsoft.card.adaptive","content":{"$schema":"http://adaptivecards.io/schemas/adaptive-card.json","type":"AdaptiveCard","version":"1.4","body":[{"type":"TextBlock","text":{{title|json}},"weight":"Bolder","size":"Medium","wrap":true},{"type":"TextBlock","text":{{plain|json}},"wrap":true}]}}]}';
  // Content types a browser sends without asking the service first (no CORS pre-flight).
  const SIMPLE_TYPE = /^\s*(text\/plain|application\/x-www-form-urlencoded|multipart\/form-data)\s*(;|$)/i;
  /**
   * cfg: { url, method, headers (lines "Name: value"), template, contentType, attachments }
   * With no template the body is the PaperDesk Send JSON (format, version, items[]).
   */
  async function postHook(cfg, items, all, ctx) {
    const headers = {};
    for (const line of String(cfg.headers || '').split('\n')) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
    let body, type = 'application/json';
    if (cfg.template) { body = F.renderTemplate(cfg.template, items[0], all); type = cfg.contentType || 'application/json'; }
    else body = F.toJSON(items, { desk: ctx.desk, withAttachments: !!cfg.attachments, pretty: false });
    const method = String(cfg.method || 'POST').toUpperCase();
    const extra = Object.keys(headers).length > 0 || method !== 'POST';
    try { await http(cfg.url, { method, headers: { 'Content-Type': type, ...headers }, body }); return {}; }
    catch (e) {
      if (e.code !== 'net' || globalThis.navigator?.onLine === false) throw e;
      // A simple request goes out without the browser asking first, so it most likely
      // arrived and only the reply was unreadable. Sending it again would post it twice.
      if (!extra && SIMPLE_TYPE.test(type)) return { note: UNCONFIRMED };
      // Otherwise the browser asked first and the service said no, so nothing was sent.
      // Custom headers (such as Authorization) and methods cannot be sent any other way.
      if (extra) throw new SendError('This service does not accept requests with custom headers or methods from web apps (CORS), so nothing was sent. Remove them, or put an automation service such as Zapier or Make in between.', 'net');
      // Plain JSON: send it once as a simple request, which the browser delivers without asking.
      try { await fetch(cfg.url, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body }); }
      catch { throw new SendError(NET_MSG, 'net'); }
      return { note: UNCONFIRMED };
    }
  }
  C.webhook = {
    name: 'Webhook', auth: 'none',
    async send(items, cfg, ctx) {
      if (!/^https?:\/\//i.test(cfg.url || '')) throw new SendError('Enter the web address (it starts with https://).', 'config');
      const tcfg = { ...cfg, template: cfg.body === 'template' ? cfg.template : cfg.preset === 'teams' ? TEAMS_TEMPLATE : '' };
      if (cfg.mode === 'each' || tcfg.template) return each(items, ctx, (it) => postHook(tcfg, [it], items, ctx));
      return each(items, ctx, (g) => postHook(tcfg, g, items, ctx), { batch: items.length, title: (g) => `${g.length} notes in one request` });
    },
  };

  return { C, http, SendError, TEAMS_TEMPLATE, each, retryDelay, allPages, numbered, bearer, blindPost, postHook, timing, UNCONFIRMED };
});
