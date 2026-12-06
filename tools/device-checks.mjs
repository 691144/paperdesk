#!/usr/bin/env node
/* Device checks: what the unit tests cannot reach, run in a real browser engine. Touch goes through the browser's
 * own input path (so passive listeners, touch-action and scrolling behave as on a phone), the accessibility tree
 * is read as screen readers get it, and permission prompts and media devices are answered by the browser's
 * test switches (fake microphone and screen, notifications granted).
 *
 *   node tools/device-checks.mjs [address] [touch|a11y|permissions ...]
 *
 * Address: default http://localhost:8080/ (start the local server first). With no check named, all run.
 * Edge or Chrome runs headless with an empty, temporary profile (deleted afterwards), driven over the
 * DevTools protocol with Node 22's built-in WebSocket: nothing to install. Exits with 1 if a check fails.
 */
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const BASE = args.find((a) => /^https?:/.test(a)) || 'http://localhost:8080/';
const ONLY = args.filter((a) => !/^https?:/.test(a));
const BROWSERS = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = BROWSERS.find((b) => fs.existsSync(b));
if (!exe) { console.error('No Edge or Chrome found; set BROWSER to its path.'); process.exit(1); }
// a free port each run, so a browser left from an earlier run can never answer instead
const PORT = await new Promise((res) => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => res(port)); }); });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-checks-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required',
  'about:blank'], { stdio: 'ignore' });

/** Ends the browser: politely over the protocol, then its whole process tree (on Windows the browser can outlive
    the process that started it), and deletes the profile. Runs once, also on Ctrl+C. */
let closing = null;
function closeBrowser() {
  return closing || (closing = (async () => {
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
      const b = new WebSocket(webSocketDebuggerUrl);
      await new Promise((r, j) => { b.addEventListener('open', r, { once: true }); b.addEventListener('error', j, { once: true }); });
      b.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      await sleep(800); b.close();
    } catch { /* already gone */ }
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
    else try { proc.kill('SIGKILL'); } catch { /* gone */ }
    for (let i = 0; i < 10; i++) { try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); } }
  })());
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => closeBrowser().then(() => process.exit(130)));

async function connect() {
  for (let i = 0; i < 50; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const page = list.find((t) => t.type === 'page'); if (page) return page.webSocketDebuggerUrl; } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('The browser did not start');
}
const ws = new WebSocket(await connect().catch(async (e) => { await closeBrowser(); console.error(e.message); process.exit(1); }));
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const waiting = new Map(); const events = []; const consoleErrors = []; const hooks = new Map();
/** Runs fn(params) for every protocol event of this kind; returns a function that stops it. */
const on = (method, fn) => { if (!hooks.has(method)) hooks.set(method, new Set()); hooks.get(method).add(fn); return () => hooks.get(method).delete(fn); };
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { const { res, rej } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); return; }
  if (!msg.method) return;
  events.push(msg.method);
  for (const fn of hooks.get(msg.method) || []) { try { fn(msg.params); } catch (e) { console.error(e); } }
  if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
});
/** One protocol call; it fails after 60 s instead of hanging the run. */
const send = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq;
  const t = setTimeout(() => { waiting.delete(id); rej(new Error(`${method} ${JSON.stringify(params).slice(0, 160)} got no answer in 60 s`)); }, 60000);
  waiting.set(id, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const load = async (url) => { events.length = 0; await send('Page.navigate', { url }); for (let i = 0; i < 100 && !events.includes('Page.loadEventFired'); i++) await sleep(100); };
/** A fresh PaperDesk with its example desk, at the given screen size. */
async function fresh({ w = 1280, h = 800, mobile = false } = {}) {
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await load(BASE);
  await evaluate(`localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('paperdesk'); q.onsuccess = q.onerror = q.onblocked = r; });`);
  await load(BASE);
  await evaluate(`for (let i = 0; i < 100 && !window.PaperDeskApp?.S?.boards?.length; i++) await new Promise((r) => setTimeout(r, 100)); await document.fonts.ready;`);
  consoleErrors.length = 0;
}

/* ------------------------------------------------------------ results */
const results = [];
function check(name, ok, detail = '') { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); }

/* ------------------------------------------------------------ real touch input */
const touch = (type, x, y) => send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }] });
/** A finger: down at from, held for hold ms, moved to `to` in steps, lifted. */
async function swipe([x0, y0], [x1, y1], { hold = 0, steps = 16, stepMs = 16, end = true } = {}) {
  await touch('touchStart', x0, y0);
  if (hold) await sleep(hold);
  for (let i = 1; i <= steps; i++) { await touch('touchMove', x0 + ((x1 - x0) * i) / steps, y0 + ((y1 - y0) * i) / steps); await sleep(stepMs); }
  if (end) await touch('touchEnd');
}
/** With PD_SHOTS=<folder>, a picture of the page at this point (for looking into a failure). */
async function shot(name) {
  if (!process.env.PD_SHOTS) return;
  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(process.env.PD_SHOTS, { recursive: true }); fs.writeFileSync(path.join(process.env.PD_SHOTS, `${name}.png`), Buffer.from(data, 'base64'));
}
const center = (sel) => evaluate(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'nearest' }); const r = e.getBoundingClientRect(); return [Math.round(r.left + r.width / 2), Math.round(r.top + r.height / 2)];`);

/** The event listeners on the first element matching sel, as the browser lists them (type, passive, ...). */
async function listeners(sel) {
  const r = await send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)})` });
  if (!r.result.objectId) return [];
  return (await send('DOMDebugger.getEventListeners', { objectId: r.result.objectId })).listeners;
}
const tap = async ([x, y]) => { await touch('touchStart', x, y); await sleep(60); await touch('touchEnd'); };

const CHECKS = {
  /* Kanban on a phone, with real touches: swipes scroll, a long press drags, and nothing else waits for the page. */
  async touch() {
    await fresh({ w: 390, h: 844, mobile: true });
    await evaluate(`window.PaperDeskApp.setViewGroup('kanban'); await new Promise((r) => setTimeout(r, 600));`);
    const widths = await evaluate(`return [...document.querySelectorAll('#structured .kb-col')].map((c) => Math.round(c.getBoundingClientRect().width));`);
    check('phone Kanban: every column fits on the screen', widths.length > 1 && widths.every((w) => w <= 390 - 24), `widths ${widths.join(', ')}`);

    const area = (await listeners('#structured')).filter((l) => l.type.startsWith('touch'));
    const card = (await listeners('#structured .kb-card')).filter((l) => l.type === 'touchmove');
    check('no touch listener on the views area: swipes there never wait for the page', !area.length, area.map((l) => `${l.type}${l.passive ? '' : ' (blocking)'}`).join(', '));
    check('cards carry the blocking touchmove listener a drag needs', card.some((l) => !l.passive));

    const state = () => evaluate(`const s = document.querySelector('#structured .kb-cols'), l = document.querySelector('#structured .kb-col.inbox .kb-list');
      return { left: Math.round(s.scrollLeft), top: Math.round(l.scrollTop), page: Math.round(document.scrollingElement.scrollTop), dragging: document.body.classList.contains('kb-dragging'), menu: !!document.querySelector('.menu.show') };`);
    const colOf = (id) => evaluate(`return document.querySelector('#structured .kb-card[data-card="${id}"]')?.closest('.kb-col')?.dataset.col ?? null;`);
    const ids = await evaluate(`return [...document.querySelectorAll('#structured .kb-col.inbox .kb-card')].map((c) => c.dataset.card);`);

    // a quick vertical swipe on a card scrolls its column; a quick sideways one scrolls the board
    let c = await center(`#structured .kb-card[data-card="${ids[1]}"]`);
    let before = await state();
    await swipe(c, [c[0], c[1] - 260], { steps: 10 });
    await sleep(700);
    let after = await state();
    check('a vertical swipe on a card scrolls the column, no drag', after.top - before.top > 80 && !after.dragging && after.page === 0, `scrolled ${after.top - before.top}px`);
    c = await center(`#structured .kb-card[data-card="${ids[2]}"]`);
    before = await state();
    await swipe([c[0] + 120, c[1]], [c[0] - 160, c[1]], { steps: 10 });
    await sleep(900);
    after = await state();
    check('a sideways swipe on a card scrolls the board, no drag', after.left - before.left > 100 && !after.dragging && (await colOf(ids[2])) === '', `scrolled ${after.left - before.left}px`);
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; document.querySelector('#structured .kb-col.inbox .kb-list').scrollTop = 0; await new Promise((r) => setTimeout(r, 400));`);

    // moving more than 8 px before the 300 ms hold is a swipe, not a drag
    c = await center(`#structured .kb-card[data-card="${ids[0]}"]`);
    await touch('touchStart', ...c); await sleep(60); await touch('touchMove', c[0], c[1] - 20); await sleep(500);
    after = await state(); await touch('touchEnd'); await sleep(300);
    check('moving 20 px at once starts no drag', !after.dragging);

    // a long press picks the card up; holding still longer opens no menu under the finger (B5); the board scrolls
    // when the finger nears the edge; letting go drops the card in the column under it
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; document.querySelector('#structured .kb-col.inbox .kb-list').scrollTop = 0; await new Promise((r) => setTimeout(r, 400));`);
    c = await center(`#structured .kb-card[data-card="${ids[0]}"]`);
    await touch('touchStart', ...c); await sleep(80); await touch('touchMove', c[0] + 3, c[1] + 2); await sleep(400);
    const picked = await state();
    check('a long press (300 ms, under 8 px of movement) picks the card up', picked.dragging);
    await sleep(1300);
    const held = await state();
    check('holding still during a drag opens no menu (B5)', held.dragging && !held.menu);
    for (let x = c[0]; x <= 380; x += 20) { await touch('touchMove', x, c[1]); await sleep(16); }
    for (let i = 0; i < 40 && (await state()).left < 300; i++) { await touch('touchMove', 380 - (i % 2), c[1]); await sleep(60); }
    const scrolled = await state();
    check('near the edge the board scrolls under the dragged card', scrolled.left >= 300, `scrollLeft ${scrolled.left}`);
    for (let x = 380; x >= 200; x -= 20) { await touch('touchMove', x, c[1]); await sleep(16); }
    await sleep(200);
    await touch('touchEnd'); await sleep(600);
    const dropped = await state();
    const now = await colOf(ids[0]);
    check('letting go drops the card into the column under the finger', now && now !== '' && !dropped.dragging, `now in ${now ?? 'nowhere'}`);
    check('the page itself never scrolled', dropped.page === 0);

    // a card dragged within its own column changes place and stays in that column
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; document.querySelector('#structured .kb-col.inbox .kb-list').scrollTop = 0; await new Promise((r) => setTimeout(r, 400));`);
    const order = () => evaluate(`return [...document.querySelectorAll('#structured .kb-col.inbox .kb-card')].map((c) => c.dataset.card);`);
    const was = await order();
    c = await center(`#structured .kb-card[data-card="${was[0]}"]`);
    await touch('touchStart', ...c); await sleep(450);
    for (let y = c[1]; y <= c[1] + 330; y += 15) { await touch('touchMove', c[0], y); await sleep(16); }
    await sleep(200); await touch('touchEnd'); await sleep(600);
    const is = await order();
    check('a card dragged down its own column moves there and stays in the column', is.includes(was[0]) && is.indexOf(was[0]) > 0 && (await colOf(was[0])) === '', `place ${is.indexOf(was[0])} of ${is.length}`);

    // over the next column's edge and back again before letting go: the card stays where it started
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; document.querySelector('#structured .kb-col.inbox .kb-list').scrollTop = 0; await new Promise((r) => setTimeout(r, 400));`);
    const back = (await order())[2];
    c = await center(`#structured .kb-card[data-card="${back}"]`);
    await touch('touchStart', ...c); await sleep(450);
    for (let x = c[0]; x <= 372; x += 24) { await touch('touchMove', x, c[1]); await sleep(16); }
    await sleep(120);
    for (let x = 372; x >= 120; x -= 24) { await touch('touchMove', x, c[1]); await sleep(16); }
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; await new Promise((r) => setTimeout(r, 200));`);
    await touch('touchMove', 120, c[1]); await sleep(200); await touch('touchEnd'); await sleep(600);
    const backCol = await colOf(back);
    check('a card taken to the next column and back stays on the board', backCol !== null, `now in ${backCol === '' ? 'the Inbox' : backCol ?? 'nowhere'}`);

    // a card's options button opens its menu as a bottom sheet
    await evaluate(`document.querySelector('#structured .kb-cols').scrollLeft = 0; await new Promise((r) => setTimeout(r, 400));`);
    const btn = await center(`#structured .kb-card[data-card="${ids[3]}"] [data-kb-cardmenu]`);
    await tap(btn); await sleep(500);
    const sheet = await evaluate(`const m = document.querySelector('.menu.show'); if (!m) return null; const r = m.getBoundingClientRect(); return { sheet: m.classList.contains('kb-sheet'), left: Math.round(r.left), bottom: Math.round(r.bottom), width: Math.round(r.width), items: m.querySelectorAll('button').length };`);
    check('the card menu opens as a bottom sheet on a phone', sheet && sheet.sheet && sheet.left === 0 && sheet.bottom >= 840 && sheet.width === 390 && sheet.items > 3, JSON.stringify(sheet));
    await shot('kanban-sheet');
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(300);
    check('Escape closes the sheet', !(await state()).menu);
    check('no errors in the page during the touch checks', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));

    // the same board with a mouse on a desktop: a card dragged to another column lands there
    await fresh({ w: 1280, h: 800 });
    await evaluate(`window.PaperDeskApp.setViewGroup('kanban'); await new Promise((r) => setTimeout(r, 600));`);
    const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' });
    const id = await evaluate(`return document.querySelector('#structured .kb-col.inbox .kb-card').dataset.card;`);
    const from = await center(`#structured .kb-card[data-card="${id}"] .kb-title`);
    const to = await center(`#structured .kb-col[data-col="col_doing"] .kb-list`);
    await mouse('mousePressed', ...from);
    for (let i = 1; i <= 20; i++) { await mouse('mouseMoved', from[0] + ((to[0] - from[0]) * i) / 20, from[1] + ((to[1] - from[1]) * i) / 20); await sleep(16); }
    await mouse('mouseReleased', ...to); await sleep(600);
    const landed = await evaluate(`return document.querySelector('#structured .kb-card[data-card="${id}"]')?.closest('.kb-col')?.dataset.col ?? null;`);
    check('desktop: a card dragged with the mouse lands in the column it was dropped on', landed === 'col_doing', `now in ${landed ?? 'nowhere'}`);
  },

  /* Renewing a Google sign-in in a small window, without reloading the app (sync.js renew, sync-cloud.js
     signInWindow, boot.js). Google is played by this page: its answers come back to the app's own address, and
     its sign-in page is answered locally, so no account and no network are needed. */
  async signin() {
    await fresh({ w: 1280, h: 800 });
    const app = await evaluate(`return window.__marker = Math.random();`);
    await evaluate(`
      localStorage.setItem('pd.auth.google', JSON.stringify({ access: 'old-token', exp: Date.now() + 60000, scopes: ['https://www.googleapis.com/auth/drive.appdata'], hint: 'test@example.com' }));
      const st = window.PaperDeskSync.state; st.type = 'google'; st.leader = true; st.status = 'idle';
      const G = window.PDCloud.providers.google;
      G.authUrl = async () => { const state = 'st_' + Math.random().toString(36).slice(2); window.__state = state;
        return { url: location.origin + '/?signin#access_token=new-token&token_type=Bearer&expires_in=3599&scope=' + encodeURIComponent('https://www.googleapis.com/auth/drive.appdata') + '&state=' + state + '&prompt=none', pending: { state } }; };
      const real = window.fetch;
      window.fetch = (url, init) => String(url).startsWith('https://www.googleapis.com/drive/v3/about') ? Promise.resolve(new Response(JSON.stringify({ user: { emailAddress: 'test@example.com' } }), { headers: { 'content-type': 'application/json' } })) : real(url, init);
      document.dispatchEvent(new Event('visibilitychange'));
      await new Promise((r) => setTimeout(r, 500));`);
    const before = await evaluate(`return { label: window.PaperDeskSync.label(), state: document.querySelector('#sync-btn').dataset.state };`);
    check('a sign-in about to run out turns the sync button into "Renew sign-in"', before.label === 'Renew sign-in' && before.state === 'renew', JSON.stringify(before));

    // watch the window the click opens
    const opened = [], closed = [];
    const offA = on('Target.targetCreated', (p) => { if (p.targetInfo.type === 'page' && p.targetInfo.openerId) opened.push(p.targetInfo.targetId); });
    const offB = on('Target.targetDestroyed', (p) => { if (opened.includes(p.targetId)) closed.push(p.targetId); });
    await send('Target.setDiscoverTargets', { discover: true });
    await sleep(300); opened.length = 0;   // turning discovery on also lists the pages already open
    const btn = await center('#sync-btn');
    const click = async ([x, y]) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 }); };
    await click(btn);
    let after = null;
    for (let i = 0; i < 50; i++) {
      await sleep(200);
      after = await evaluate(`const t = JSON.parse(localStorage.getItem('pd.auth.google') || '{}'); return { token: t.access, left: Math.round((t.exp - Date.now()) / 60000), label: window.PaperDeskSync.label(), toast: document.querySelector('#toast-msg')?.textContent, marker: window.__marker, result: localStorage.getItem('pd.auth.windowResult'), want: localStorage.getItem('pd.auth.window') };`);
      if (after.token === 'new-token' && closed.length) break;
    }
    offA(); offB();
    check('one click opens a sign-in window', opened.length === 1, `${opened.length} opened`);
    check('the window hands the new sign-in to the app and closes by itself', after.token === 'new-token' && after.left >= 55 && closed.length === 1, `token ${after.token}, ${after.left} min left, ${closed.length} closed`);
    check('the app was not reloaded', after.marker === app);
    check('nothing is left in storage, and the button says synced again', !after.result && !after.want && after.label !== 'Renew sign-in', JSON.stringify({ label: after.label, toast: after.toast }));

    // When Google needs the person, the window shows Google's sign-in (once); a second "needs you" ends it.
    await send('Fetch.enable', { patterns: [{ urlPattern: 'https://accounts.google.com/*' }] });
    const google = [];
    const offF = on('Fetch.requestPaused', (p) => { if (p.resourceType === 'Document') google.push(p.request.url); send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<title>Google (stand-in)</title><p>Choose an account</p>').toString('base64') }).catch(() => {}); });
    const next = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&prompt=select_account&state=S1';
    await evaluate(`localStorage.setItem('pd.auth.window', JSON.stringify({ state: 'S1', provider: 'google', next: ${JSON.stringify(next)}, at: Date.now() })); localStorage.removeItem('pd.auth.windowResult');`);
    await load(new URL('?w=1#error=interaction_required&state=S1', BASE).href);
    await sleep(800);
    const shown = await evaluate(`return location.href;`).catch((e) => 'error ' + e.message);
    check('Google needing the person: the window goes on to Google\u2019s own sign-in', shown.startsWith('https://accounts.google.com/') && google.length === 1, `${shown.slice(0, 60)}… (${google.length} Google page loads)`);
    await load(new URL('?w=2#error=interaction_required&state=S1', BASE).href);
    await sleep(500);
    const ended = await evaluate(`return { text: document.body.innerText.trim(), app: !!window.PaperDeskApp, result: JSON.parse(localStorage.getItem('pd.auth.windowResult') || 'null'), hash: location.hash };`);
    check('a second "needs you" ends in the window (Google is not shown twice), with the error handed over', /did not finish/.test(ended.text) && !ended.app && google.length === 1 && /error=interaction_required/.test(ended.result?.hash || '') && !ended.hash, ended.text.slice(0, 60));
    offF(); await send('Fetch.disable');

    // An answer for some other sign-in (a different state) is not taken: the app starts as usual.
    await evaluate(`localStorage.setItem('pd.auth.window', JSON.stringify({ state: 'S2', provider: 'google', next: '', at: Date.now() })); localStorage.removeItem('pd.auth.windowResult');`);
    await load(new URL('?w=3#access_token=stolen&state=OTHER', BASE).href);
    const other = await evaluate(`for (let i = 0; i < 50 && !window.PaperDeskApp; i++) await new Promise((r) => setTimeout(r, 100)); return { app: !!window.PaperDeskApp, result: localStorage.getItem('pd.auth.windowResult') };`);
    check('an answer with a state it did not ask for is ignored (the app starts as usual)', other.app && !other.result);
    await evaluate(`localStorage.removeItem('pd.auth.window'); localStorage.removeItem('pd.auth.google');`);
    check('no errors in the page during the sign-in checks', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  },
};

try {
  await send('Page.enable');
  await send('Runtime.enable');
  for (const [name, run] of Object.entries(CHECKS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    console.log(`\n# ${name}`);
    try { await run(); } catch (e) { check(`${name}: ran to the end`, false, e.message); }
  }
} finally {
  ws.close();
  await closeBrowser();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
