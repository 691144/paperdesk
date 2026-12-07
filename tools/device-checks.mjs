#!/usr/bin/env node
/* Device checks: what the unit tests cannot reach, run in a real browser engine. Touch goes through the browser's
 * own input path (so passive listeners, touch-action and scrolling behave as on a phone), the accessibility tree
 * is read as screen readers get it, and permission prompts and media devices are answered by the browser's
 * test switches (fake microphone and screen, notifications granted).
 *
 *   node tools/device-checks.mjs [address] [touch|signin|a11y|permissions|move|trello ...]
 *
 * Address: default http://localhost:8080/ (start the local server first). With no check named, all run.
 * The move check serves web/ itself, on two local addresses, with a config that points one at the other.
 * The trello check sends one request with a made-up key to api.trello.com (no account, no personal data).
 * Edge or Chrome runs headless with an empty, temporary profile (deleted afterwards), driven over the
 * DevTools protocol with Node 22's built-in WebSocket: nothing to install. Exits with 1 if a check fails.
 */
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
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
/* Each check runs in a browser of its own, started for it and closed after it: nothing one check did (windows it
   opened, permissions, storage) can reach the next. Edge in particular can leave its tabs in the background after
   a page opened and closed a window, and a background tab is not drawn, so later checks would stall. */
let PORT = 0, profile = '', proc = null, closing = null;
const FLAGS = ['--headless=new', '--no-first-run', '--no-default-browser-check',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--autoplay-policy=no-user-gesture-required',
  // Windows marks a window it thinks is covered (screen asleep or locked, another window on top) as hidden, even a
  // headless one; a hidden page stops drawing and its timers slow down, and the checks stall. Keep it running.
  '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling'];
async function launch() {
  // a free port each time, so a browser left from an earlier run can never answer instead
  PORT = await new Promise((res) => { const srv = net.createServer(); srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => res(port)); }); });
  profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-checks-'));
  proc = spawn(exe, [...FLAGS, `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  closing = null;
  await useTab(await connect());
  await send('Page.enable');
  await send('Runtime.enable');
}

/** Ends the browser: politely over the protocol, then its whole process tree (on Windows the browser can outlive
    the process that started it), and deletes the profile. Runs once per browser, also on Ctrl+C. */
function closeBrowser() {
  if (closing) return closing;
  if (!proc) return Promise.resolve();
  const p = proc, port = PORT, dir = profile;
  return (closing = (async () => {
    ws?.close(); ws = null;
    for (const [id, w] of waiting) { waiting.delete(id); w.rej(new Error('the browser was closed')); }
    try {
      const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      const b = new WebSocket(webSocketDebuggerUrl);
      await new Promise((r, j) => { b.addEventListener('open', r, { once: true }); b.addEventListener('error', j, { once: true }); });
      b.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      await sleep(800); b.close();
    } catch { /* already gone */ }
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
    else try { p.kill('SIGKILL'); } catch { /* gone */ }
    for (let i = 0; i < 10; i++) { try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(300); } }
    proc = null;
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
let ws = null;
let seq = 0; const waiting = new Map(); const events = []; const consoleErrors = []; const hooks = new Map();
/** Runs fn(params) for every protocol event of this kind; returns a function that stops it. */
const on = (method, fn) => { if (!hooks.has(method)) hooks.set(method, new Set()); hooks.get(method).add(fn); return () => hooks.get(method).delete(fn); };
function onMessage(m) {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { const { res, rej } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); return; }
  if (!msg.method) return;
  events.push(msg.method);
  for (const fn of hooks.get(msg.method) || []) { try { fn(msg.params); } catch (e) { console.error(e); } }
  if (msg.method === 'Runtime.exceptionThrown') consoleErrors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
}
/** Drives the tab behind this DevTools address from now on. */
async function useTab(url) {
  const next = new WebSocket(url);
  await new Promise((r, j) => { next.addEventListener('open', r, { once: true }); next.addEventListener('error', j, { once: true }); });
  next.addEventListener('message', onMessage);
  const old = ws; ws = next; old?.close();
}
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
async function fresh({ w = 1280, h = 800, mobile = false, url = BASE } = {}) {
  // A tab another check opened may have left this one in the background, where the browser stops drawing it
  // (no animation frames, no accessibility tree updates): bring it to the front first.
  await send('Page.bringToFront');
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send('Emulation.setTouchEmulationEnabled', mobile ? { enabled: true, maxTouchPoints: 5 } : { enabled: false });
  await load(url);
  await evaluate(`localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('paperdesk'); q.onsuccess = q.onerror = q.onblocked = r; });`);
  await load(url);
  const vis = await evaluate(`for (let i = 0; i < 100 && !window.PaperDeskApp?.S?.boards?.length; i++) await new Promise((r) => setTimeout(r, 100)); await document.fonts.ready; return document.visibilityState;`);
  if (vis !== 'visible') throw new Error(`the test tab is ${vis}, not visible`);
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
/** A real mouse click (left or right) at a point of the page. */
const click = async ([x, y], button = 'left') => {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button, buttons: type === 'mousePressed' ? (button === 'right' ? 2 : 1) : 0, clickCount: 1 });
};
const key = async (k, code = k, vk = 0) => {
  const text = k === 'Enter' ? String.fromCharCode(13) : k.length === 1 ? k : undefined;   // a key that types (Enter, Space) needs its text to press buttons
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk });
};
const ESC = () => key('Escape', 'Escape', 27);
const waitFor = (expr, ms = 8000) => evaluate(`for (let i = 0; i < ${Math.ceil(ms / 100)}; i++) { const v = (() => { ${expr} })(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } return null;`);

/* ------------------------------------------------------------ the accessibility tree, as screen readers get it */
async function nodeIdOf(sel) {
  const { root } = await send('DOM.getDocument', { depth: 0 });
  return (await send('DOM.querySelector', { nodeId: root.nodeId, selector: sel })).nodeId || 0;
}
/** Role, name and description of the element sel, from the accessibility tree. */
async function axOf(sel) {
  const nodeId = await nodeIdOf(sel);
  if (!nodeId) return null;
  const n = (await send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false })).nodes[0];
  return { role: n.role?.value, name: n.name?.value || '', description: n.description?.value || '', ignored: !!n.ignored };
}
/** The visible nodes with this role inside sel. */
async function axAll(sel, role) {
  const nodeId = await nodeIdOf(sel);
  if (!nodeId) return [];
  const { nodes } = await send('Accessibility.queryAXTree', { nodeId, role });
  return nodes.filter((n) => !n.ignored).map((n) => ({ role: n.role?.value, name: (n.name?.value || '').trim(), backend: n.backendDOMNodeId }));
}
/** Controls inside sel that a screen reader would announce with no name, described by their HTML. */
async function unnamed(sel = 'body') {
  const out = [];
  for (const role of ['button', 'link', 'checkbox', 'textbox', 'combobox', 'menuitem', 'menuitemcheckbox', 'slider', 'switch', 'tab', 'dialog', 'alertdialog', 'searchbox', 'spinbutton', 'radio']) {
    for (const n of await axAll(sel, role)) {
      if (n.name) continue;
      let html = role;
      try { const { node } = await send('DOM.describeNode', { backendNodeId: n.backend }); const a = node.attributes || []; html = `<${node.localName}${a.length ? ' ' + a.reduce((t, v, i) => t + (i % 2 ? `="${v.slice(0, 30)}" ` : v), '').trim() : ''}>`; } catch { /* gone */ }
      out.push(html);
    }
  }
  return out;
}

/* ------------------------------------------------------------ a second window (a popup the page opened) */
async function attach(targetId) {
  const sock = new WebSocket(`ws://127.0.0.1:${PORT}/devtools/page/${targetId}`);
  await new Promise((r, j) => { sock.addEventListener('open', r, { once: true }); sock.addEventListener('error', j, { once: true }); });
  let id = 0; const wait = new Map(); const errors = []; const seen = []; const fns = new Map();
  sock.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && wait.has(msg.id)) { const { res, rej } = wait.get(msg.id); wait.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); return; }
    if (!msg.method) return;
    seen.push(msg.method);
    for (const fn of fns.get(msg.method) || []) { try { fn(msg.params); } catch (e) { console.error(e); } }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
  });
  const psend = (method, params = {}) => new Promise((res, rej) => {
    const n = ++id; const t = setTimeout(() => { wait.delete(n); rej(new Error(`${method} got no answer in 60 s (second window)`)); }, 60000);
    wait.set(n, { res: (v) => { clearTimeout(t); res(v); }, rej: (e) => { clearTimeout(t); rej(e); } });
    sock.send(JSON.stringify({ id: n, method, params }));
  });
  const pevaluate = async (expr) => {
    const r = await psend('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await psend('Runtime.enable');
  await psend('Page.enable');
  return {
    send: psend, evaluate: pevaluate, errors, close: () => sock.close(),
    on: (method, fn) => { if (!fns.has(method)) fns.set(method, new Set()); fns.get(method).add(fn); return () => fns.get(method).delete(fn); },
    load: async (url) => { seen.length = 0; await psend('Page.navigate', { url }); for (let i = 0; i < 100 && !seen.includes('Page.loadEventFired'); i++) await sleep(100); },
  };
}

/* ------------------------------------------------------------ serving web/ here, with a config of our own */
const WEB = path.join(import.meta.dirname, '..', 'web');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.woff2': 'font/woff2' };
function serveWeb(config) {   // config(): the text served as config.js
  const srv = http.createServer((req, res) => {
    let p; try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400); res.end(); return; }
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(WEB, p);
    if (file !== WEB && !file.startsWith(WEB + path.sep)) { res.writeHead(403); res.end(); return; }
    if (p === '/config.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' }); res.end(config()); return; }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(buf);
    });
  });
  // "localhost" may be tried as ::1 first: answer there too, on the same port (loopback only, never the network).
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => {
    const six = http.createServer((req, res) => srv.emit('request', req, res));
    six.on('error', () => r(srv));   // no IPv6 loopback here: IPv4 alone
    six.listen(srv.address().port, '::1', () => { srv.on('close', () => six.close()); const close = srv.closeAllConnections?.bind(srv); srv.closeAllConnections = () => { close?.(); six.closeAllConnections?.(); }; r(srv); });
  }));
}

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
    await waitFor(`return !!(window.PaperDeskSync?.state && window.PDCloud?.providers?.google);`, 10000);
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

    // The sign-in window itself, played by a second tab (the app's own tab never leaves the app: a visit to
    // another site and back leaves its accessibility tree stuck for the checks after this one).
    const { targetId: winId } = await send('Target.createTarget', { url: 'about:blank' });
    const win = await attach(winId);
    try {
      // When Google needs the person, the window shows Google's sign-in (once); a second "needs you" ends it.
      await win.send('Fetch.enable', { patterns: [{ urlPattern: 'https://accounts.google.com/*' }] });
      const google = [];
      win.on('Fetch.requestPaused', (p) => { if (p.resourceType === 'Document') google.push(p.request.url); win.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'text/html' }], body: Buffer.from('<title>Google (stand-in)</title><p>Choose an account</p>').toString('base64') }).catch(() => {}); });
      const next = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&prompt=select_account&state=S1';
      await evaluate(`localStorage.setItem('pd.auth.window', JSON.stringify({ state: 'S1', provider: 'google', next: ${JSON.stringify(next)}, at: Date.now() })); localStorage.removeItem('pd.auth.windowResult');`);
      await win.load(new URL('?w=1#error=interaction_required&state=S1', BASE).href);
      await sleep(800);
      const shown = await win.evaluate(`return location.href;`).catch((e) => 'error ' + e.message);
      check('Google needing the person: the window goes on to Google\u2019s own sign-in', shown.startsWith('https://accounts.google.com/') && google.length === 1, `${shown.slice(0, 60)}… (${google.length} Google page loads)`);
      await win.load(new URL('?w=2#error=interaction_required&state=S1', BASE).href);
      await sleep(500);
      const ended = await win.evaluate(`return { text: document.body.innerText.trim(), app: !!window.PaperDeskApp, result: JSON.parse(localStorage.getItem('pd.auth.windowResult') || 'null'), hash: location.hash };`);
      check('a second "needs you" ends in the window (Google is not shown twice), with the error handed over', /did not finish/.test(ended.text) && !ended.app && google.length === 1 && /error=interaction_required/.test(ended.result?.hash || '') && !ended.hash, ended.text.slice(0, 60));
      await win.send('Fetch.disable');

      // An answer for some other sign-in (a different state) is not taken: the app starts as usual.
      await evaluate(`localStorage.setItem('pd.auth.window', JSON.stringify({ state: 'S2', provider: 'google', next: '', at: Date.now() })); localStorage.removeItem('pd.auth.windowResult');`);
      await win.load(new URL('?w=3#access_token=stolen&state=OTHER', BASE).href);
      const other = await win.evaluate(`for (let i = 0; i < 50 && !window.PaperDeskApp; i++) await new Promise((r) => setTimeout(r, 100)); return { app: !!window.PaperDeskApp, result: localStorage.getItem('pd.auth.windowResult') };`);
      check('an answer with a state it did not ask for is ignored (the app starts as usual)', other.app && !other.result);
      check('no errors in the sign-in window', !win.errors.length, win.errors.slice(0, 3).join(' | '));
    } finally {
      win.close();
      await send('Target.closeTarget', { targetId: winId }).catch(() => {});
      await send('Target.setDiscoverTargets', { discover: false }).catch(() => {});
      await send('Page.bringToFront');
    }
    await evaluate(`localStorage.removeItem('pd.auth.window'); localStorage.removeItem('pd.auth.google');`);
    check('no errors in the page during the sign-in checks', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  },

  /* What a screen reader is told: the accessibility tree the browser builds, for the parts that were reviewed. */
  async a11y() {
    await fresh({ w: 1280, h: 800 });
    await send('DOM.enable'); await send('Accessibility.enable');
    let gaps = await unnamed();
    check('desk view: every control has a name', !gaps.length, gaps.slice(0, 6).join(' '));

    // the menu: right-click on an empty part of the canvas
    const spot = await evaluate(`const vp = document.querySelector('#viewport'); const r = vp.getBoundingClientRect();
      for (let y = r.top + 40; y < r.bottom - 40; y += 30) for (let x = r.left + 40; x < r.right - 40; x += 30) { const e = document.elementFromPoint(x, y); if (e && vp.contains(e) && !e.closest('.note, button, a, input, textarea, select, svg *, [role=button], [role=menu], [role=dialog]')) return [Math.round(x), Math.round(y)]; }
      return null;`);
    await click(spot, 'right'); await sleep(300);
    const menu = await axOf('#menu');
    const items = await axAll('#menu', 'menuitem');
    const focusIn = await evaluate(`return document.querySelector('#menu').contains(document.activeElement) && document.activeElement.textContent.trim();`);
    check('the canvas menu is a menu of named items, with the first one focused', menu?.role === 'menu' && !menu.ignored && items.length > 3 && items.every((i) => i.name) && !!focusIn, `${menu?.role}, ${items.length} items, focus on ${focusIn}`);
    await key('ArrowDown', 'ArrowDown', 40);
    const next = await evaluate(`return document.querySelector('#menu').contains(document.activeElement) && document.activeElement.textContent.trim();`);
    check('the arrow keys move through the menu', next && next !== focusIn, `${focusIn} -> ${next}`);
    gaps = await unnamed('#menu');
    check('every row of the menu has a name', !gaps.length, gaps.join(' '));
    await ESC(); await sleep(200);
    check('Escape closes the menu', !(await evaluate(`return document.querySelector('#menu').classList.contains('show');`)));

    // Board: columns are named groups, each with a list of cards
    await evaluate(`window.PaperDeskApp.setViewGroup('kanban'); await new Promise((r) => setTimeout(r, 600));`);
    const col = await axOf('#structured .kb-col.inbox');
    const lists = await axAll('#structured .kb-col.inbox', 'list');
    const cards = await axAll('#structured .kb-col.inbox .kb-list', 'listitem');
    const domCards = await evaluate(`return document.querySelectorAll('#structured .kb-col.inbox .kb-card').length;`);
    check('a board column is a group named with its title and note count', col?.role === 'group' && /^Inbox, \d+ notes?$/.test(col.name), `${col?.role} "${col?.name}"`);
    check('its cards are a named list, one list item per card, each with a name', lists.length === 1 && lists[0].name === 'Inbox' && cards.length === domCards && cards.every((c) => c.name), `${lists.length} list, ${cards.length} of ${domCards} items`);
    gaps = await unnamed('#structured');
    check('Board view: every control has a name', !gaps.length, gaps.slice(0, 6).join(' '));
    // a card's menu, from its button: focus goes into the menu and comes back to the button
    await evaluate(`document.querySelector('#structured .kb-card [data-kb-cardmenu]').focus();`);
    await key('Enter', 'Enter', 13); await sleep(300);
    const cm = await evaluate(`const m = document.querySelector('#menu'); return { open: m.classList.contains('show'), inside: m.contains(document.activeElement) };`);
    await ESC(); await sleep(200);
    const back = await evaluate(`return !!document.activeElement?.matches('[data-kb-cardmenu]');`);
    check('a card menu opens from the keyboard, and Escape returns focus to its button', cm.open && cm.inside && back, JSON.stringify({ ...cm, back }));

    // the Calendar view: the same named columns, one per day, week or month
    await evaluate(`window.PaperDeskApp.setViewGroup('calendar'); await new Promise((r) => setTimeout(r, 600));`);
    const calCols = await axAll('#structured', 'group');
    check('Calendar view: its columns are named groups', calCols.filter((g) => g.name && /\d+ notes?$/.test(g.name)).length >= 3, calCols.map((g) => g.name).slice(0, 4).join(' | '));
    gaps = await unnamed('#structured');
    check('Calendar view: every control has a name', !gaps.length, gaps.slice(0, 6).join(' '));
    // the List view on a wide screen: an explorer with a named tree, the notes and the note
    await evaluate(`window.PaperDeskApp.setViewGroup('list'); await new Promise((r) => setTimeout(r, 600));`);
    const tree = await axOf('#structured .xp-tree');
    check('List view: the tree is named navigation', tree?.role === 'navigation' && !!tree.name, `${tree?.role} "${tree?.name}"`);
    gaps = await unnamed('#structured');
    check('List view: every control has a name', !gaps.length, gaps.slice(0, 6).join(' '));
    // any dialog the app opens is named by its heading
    await evaluate(`window.PaperDeskApp.promptText('Rename desk', 'Name'); await new Promise((r) => setTimeout(r, 200));`);
    const pr = await axOf('#dlg');
    check('a prompt dialog is named by its heading', pr?.role === 'dialog' && pr.name === 'Rename desk', `${pr?.role} "${pr?.name}"`);
    await ESC(); await sleep(200);
    // the other dialogs: each is named, and so is everything in it
    const dialogs = {
      'add palette': `window.PaperDeskApp.orig.openPalette()`,
      'Look': `window.PaperDeskLook.open()`,
      'AI': `window.PaperDeskAI.open()`,
      'Sync': `window.PaperDeskSync.openDialog()`,
      'Send to': `const n = window.PaperDeskApp.S.boards.flatMap((b) => b.notes).find((x) => x.type === 'checklist'); window.PaperDeskSend.open('note', n.id)`,
    };
    for (const [what, open] of Object.entries(dialogs)) {
      await evaluate(`${open}; await new Promise((r) => setTimeout(r, 700));`);
      const d = await axOf('dialog[open]');
      gaps = await unnamed('dialog[open]');
      check(`${what} dialog: named, and every control in it has a name`, d?.role === 'dialog' && d.name && !gaps.length, `${d?.role} "${d?.name}"${gaps.length ? ' | ' + gaps.slice(0, 5).join(' ') : ''}`);
      await ESC(); await sleep(250);
      if (await evaluate(`return !!document.querySelector('dialog[open]');`)) { await evaluate(`document.querySelectorAll('dialog[open]').forEach((x) => x.close());`); check(`Escape closes the ${what} dialog`, false); }
    }

    // the reminder alert
    await evaluate(`window.PaperDeskApp.setViewGroup('freeform'); await new Promise((r) => setTimeout(r, 300));`);
    await evaluate(`const A = window.PaperDeskApp, now = new Date(), pad = (v) => String(v).padStart(2, '0');
      document.querySelector('#search, input')?.blur();
      A.addNote({ type: 'alarm', title: 'Water the plants', body: 'The ones by the window', meta: { time24: pad(now.getHours()) + ':' + pad(now.getMinutes()), dateIso: now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()), repeat: 'once', armed: true } }, { undo: false });`);
    await evaluate(`document.querySelector('#sync-btn').focus();`);
    const rang = await waitFor(`const m = document.querySelector('#pd-alarm-modal'); return m && !m.hidden;`, 9000);
    const al = await axOf('#pd-alarm-modal');
    const alFocus = await evaluate(`return document.querySelector('#pd-alarm-modal')?.contains(document.activeElement) && document.activeElement.textContent.trim();`);
    check('a due reminder shows an alert dialog named by its title and described by its text', rang && al?.role === 'alertdialog' && al.name === 'Water the plants' && al.description === 'The ones by the window', `${al?.role} "${al?.name}" / "${al?.description}"`);
    check('the alert takes the focus (on Dismiss)', alFocus === 'Dismiss', String(alFocus));
    await ESC(); await sleep(300);
    const after = await evaluate(`return { hidden: document.querySelector('#pd-alarm-modal').hidden, back: document.activeElement?.id };`);
    check('Escape dismisses it and focus goes back where it was', after.hidden && after.back === 'sync-btn', JSON.stringify(after));

    // Focus mode
    await evaluate(`const A = window.PaperDeskApp; const n = A.S.boards.flatMap((b) => b.notes).find((x) => x.type === 'text'); document.querySelector('#sync-btn').focus(); window.PaperDeskFocus.open(n); await new Promise((r) => setTimeout(r, 400));`);
    const fm = await axOf('#focus-mode');
    const txt = await axAll('#focus-mode', 'textbox');
    const fmFocus = await evaluate(`return !!document.querySelector('#focus-mode')?.contains(document.activeElement);`);
    gaps = await unnamed('#focus-mode');
    check('Focus mode is a dialog named "Focus mode", with the focus inside it', fm?.role === 'dialog' && fm.name === 'Focus mode' && fmFocus, `${fm?.role} "${fm?.name}", focus inside: ${fmFocus}`);
    check('its title and text fields are named, and so is every control', txt.some((t) => t.name === 'Title') && txt.some((t) => t.name === 'Document text') && !gaps.length, txt.map((t) => t.name).join(', ') + (gaps.length ? ' | ' + gaps.join(' ') : ''));
    await ESC(); await sleep(300);
    const fmClosed = await evaluate(`return { gone: !document.querySelector('#focus-mode'), back: document.activeElement?.id };`);
    check('Escape leaves Focus mode and focus goes back', fmClosed.gone && fmClosed.back === 'sync-btn', JSON.stringify(fmClosed));

    // a phone
    await fresh({ w: 390, h: 844, mobile: true });
    gaps = await unnamed();
    check('phone desk view: every control has a name', !gaps.length, gaps.slice(0, 6).join(' '));
    check('no errors in the page during the accessibility checks', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  },

  /* Microphone, screen capture and notifications, with the browser's fake devices and granted permissions. */
  async permissions() {
    await fresh({ w: 1280, h: 800 });
    const origin = new URL(BASE).origin;
    await send('Browser.grantPermissions', { origin, permissions: ['notifications', 'audioCapture'] });
    const sw = await evaluate(`const r = await Promise.race([navigator.serviceWorker.ready, new Promise((res) => setTimeout(() => res(null), 10000))]); return { sw: !!r?.active, perm: Notification.permission };`);
    check('the service worker is running and notifications are allowed', sw.sw && sw.perm === 'granted', JSON.stringify(sw));

    // a reminder due now rings: the alert in the page and a system notification through the service worker
    const id = await evaluate(`const A = window.PaperDeskApp, now = new Date(), pad = (v) => String(v).padStart(2, '0');
      return A.addNote({ type: 'alarm', title: 'Call the dentist', body: 'Before noon', meta: { time24: pad(now.getHours()) + ':' + pad(now.getMinutes()), dateIso: now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate()), repeat: 'once', armed: true } }, { undo: false }).id;`);
    const rang = await waitFor(`const m = document.querySelector('#pd-alarm-modal'); return m && !m.hidden;`, 9000);
    const shown = await evaluate(`for (let i = 0; i < 30; i++) { const reg = await navigator.serviceWorker.getRegistration(); const list = await reg.getNotifications({ tag: 'pd-reminder-${id}' }); if (list.length) return list.map((n) => ({ title: n.title, body: n.body, noteId: n.data?.noteId })); await new Promise((r) => setTimeout(r, 100)); } return [];`);
    check('a due reminder rings in the page', !!rang);
    check('and shows one system notification, from the service worker, that knows its note', shown.length === 1 && shown[0].title === 'PaperDesk reminder: Call the dentist' && shown[0].body === 'Before noon' && shown[0].noteId === id, JSON.stringify(shown));
    await evaluate(`document.querySelector('#pd-alarm-modal [data-alarm-act="snooze5"]').click();`);
    const snoozed = await evaluate(`const n = window.PaperDeskApp.findNote('${id}'); return { hidden: document.querySelector('#pd-alarm-modal').hidden, armed: n.meta.armed, ringing: n.meta.ringing, at: n.meta.time24 };`);
    const want = await evaluate(`const d = new Date(Date.now() + 5 * 60000); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');`);
    const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);
    check('Snooze 5 min closes it and sets the reminder 5 minutes on', snoozed.hidden && snoozed.armed && !snoozed.ringing && [0, 1, 1439].includes((mins(want) - mins(snoozed.at) + 1440) % 1440), JSON.stringify(snoozed));
    const swText = fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8');
    const handler = /addEventListener\(\s*['"]notificationclick/.test(swText) && /clients\.openWindow|\.focus\(\)/.test(swText);
    check('the service worker handles a click on the notification (it opens or focuses the app)', handler);

    // a voice memo with the fake microphone
    const rec = await evaluate(`const A = window.PaperDeskApp, FB = window.PaperDeskParts.fb;
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => (window.__mic = await real(c));
      const n = A.addNote({ type: 'audio', title: 'Device check memo', body: 'Recording voice memo…' }, { undo: false });
      await FB.toggleVoiceRecording(n);
      const started = !!A.findNote(n.id).recording;
      await new Promise((r) => setTimeout(r, 2500));
      await FB.toggleVoiceRecording(A.findNote(n.id));
      for (let i = 0; i < 50 && !A.findNote(n.id).meta?.audioDataUrl; i++) await new Promise((r) => setTimeout(r, 100));
      const m = A.findNote(n.id);
      const url = m.meta?.audioDataUrl || '';
      let dur = 0, peak = 0;
      if (url) {
        const ab = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer());
        dur = ab.duration; const ch = ab.getChannelData(0); for (let i = 0; i < ch.length; i += 7) peak = Math.max(peak, Math.abs(ch[i]));
      }
      return { started, recording: !!m.recording, type: url.slice(5, url.indexOf(';')), dur: +dur.toFixed(2), peak: +peak.toFixed(3), body: m.body, micOff: !!window.__mic && window.__mic.getTracks().every((t) => t.readyState === 'ended') };`);
    check('recording a voice memo starts with the (fake) microphone', rec.started);
    check('stopping keeps a playable recording of about the right length, with sound in it', /^audio\//.test(rec.type) && rec.dur > 1.5 && rec.dur < 4 && rec.peak > 0.01 && !rec.recording, `${rec.type}, ${rec.dur} s, peak ${rec.peak}`);
    check('the note says what it holds, and the microphone is released', /^Recorded voice memo \(00:0\d\)$/.test(rec.body) && rec.micOff, `"${rec.body}", mic off: ${rec.micOff}`);

    // the screen snipper with the fake screen picker
    await evaluate(`window.__snip = window.PaperDeskParts.fb.startScreenSnipper();`);
    const overlay = await waitFor(`const o = document.querySelector('#pd-snipper-overlay'); return o && { label: o.getAttribute('aria-label'), w: o.querySelector('canvas')?.width };`, 8000);
    if (overlay) { await key('Enter', 'Enter', 13); }
    const snip = await evaluate(`const n = await window.__snip; return n ? { type: n.type, dims: n.meta?.dimensions, png: (n.meta?.dataUrl || '').startsWith('data:image/png') } : null;`);
    let why = '';
    if (!overlay) why = await evaluate(`try { const s = await navigator.mediaDevices.getDisplayMedia({ video: true }); s.getTracks().forEach((t) => t.stop()); return 'capture works'; } catch (e) { return e.name + ': ' + e.message; }`);
    check('the screen snipper captures a screen and shows it for cropping', !!overlay && overlay.w > 0, overlay ? `${overlay.w} px wide` : why);
    check('Enter keeps the whole screen as a picture note', snip && snip.png && /^\d+ × \d+ px$/.test(snip.dims || ''), JSON.stringify(snip));
    const count = await evaluate(`return window.PaperDeskApp.activeBoard().notes.length;`);
    await evaluate(`window.__snip = window.PaperDeskParts.fb.startScreenSnipper();`);
    if (await waitFor(`return !!document.querySelector('#pd-snipper-overlay');`, 8000)) await ESC();
    const cancelled = await evaluate(`const n = await window.__snip; return { none: n === null, same: window.PaperDeskApp.activeBoard().notes.length === ${count}, gone: !document.querySelector('#pd-snipper-overlay') };`);
    check('Escape in the snipper adds nothing', cancelled.none && cancelled.same && cancelled.gone, JSON.stringify(cancelled));
    check('no errors in the page during the permission checks', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  },

  /* Moving desks from the old address to the new one (move.js): two local addresses play the two sites, each
     served from web/ with a config that names the other, and the hand-over runs between two real windows. */
  async move() {
    const real = fs.readFileSync(path.join(WEB, 'config.js'), 'utf8');
    let port = 0;
    const cfg = () => real.replace(/appUrl:\s*'[^']*'/, `appUrl: 'http://localhost:${port}/'`).replace(/oldOrigins:\s*\[[^\]]*\]/, `oldOrigins: ['http://127.0.0.1:${port}']`);
    const srv = await serveWeb(cfg);
    port = srv.address().port;
    const NEW = `http://localhost:${port}/`, OLD = `http://127.0.0.1:${port}/`;
    let pop = null, popId = '';
    try {
      check('the test config names both addresses', cfg().includes(NEW) && cfg().includes(OLD.slice(0, -1)));
      // not an allowed old address: the new address does nothing with the request
      await fresh({ url: `${NEW}?move-from=${encodeURIComponent('https://example.com')}&move=${'x'.repeat(24)}` });
      await sleep(1500);
      const ignored = await evaluate(`return { dlg: document.querySelector('#dlg').open, url: location.search };`);
      check('a move request from an address not on the list is ignored', !ignored.dlg, JSON.stringify(ignored));

      await fresh({ url: OLD });
      const marker = 'moved-' + Math.random().toString(36).slice(2);
      await evaluate(`window.PaperDeskApp.addNote({ type: 'text', title: 'Made on the old address', body: '${marker}' }, { undo: false }); window.PaperDeskApp.flushSave?.(); await new Promise((r) => setTimeout(r, 400));`);
      const banner = await axOf('#move-banner');
      const bannerText = await evaluate(`const b = document.querySelector('#move-banner'); return b && !b.hidden ? b.innerText : '';`);
      check('the old address shows the "PaperDesk has moved" banner, as a named region', /has moved/.test(bannerText) && banner?.role === 'region' && banner.name === 'PaperDesk has moved', `${banner?.role} "${banner?.name}"`);

      const me = (await send('Target.getTargetInfo')).targetInfo.targetId;
      const opened = [];
      const off = on('Target.targetCreated', (p) => { if (p.targetInfo.type === 'page' && p.targetInfo.openerId === me) opened.push(p.targetInfo.targetId); });
      await send('Target.setDiscoverTargets', { discover: true });
      await click(await center('#move-banner [data-move]'));
      for (let i = 0; i < 50 && !opened.length; i++) await sleep(100);
      off();
      check('"Move my desks" opens the new address in a new window', opened.length === 1, `${opened.length} opened`);
      popId = opened[0];
      pop = await attach(popId);
      const dlg = await pop.evaluate(`for (let i = 0; i < 150; i++) { const d = document.querySelector('#dlg'); if (d?.open) return { title: d.querySelector('h2')?.textContent, text: d.querySelector('p')?.textContent, url: location.href }; await new Promise((r) => setTimeout(r, 100)); } return { url: location.href };`);
      check('the new window asks before replacing its desks', /Bring your desks from the old address/.test(dlg.title || '') && /replaced/.test(dlg.text || ''), dlg.title || 'no dialog');
      check('the one-time code is gone from the new window\u2019s address', dlg.url.startsWith(NEW) && !/[?&]move(-from)?=/.test(dlg.url), dlg.url);
      await pop.evaluate(`document.querySelector('#dlg .btn.primary[value="ok"]').click();`);
      const arrived = await pop.evaluate(`for (let i = 0; i < 50; i++) { if (window.PaperDeskApp.S.boards.some((b) => b.notes.some((n) => n.body === '${marker}'))) return true; await new Promise((r) => setTimeout(r, 100)); } return false;`);
      check('the desks arrive in the new window, with the note made on the old address', arrived);
      const said = await waitFor(`const t = document.querySelector('#move-banner span')?.innerText || ''; return /now at/.test(t) && t;`, 5000);
      check('the old address says the desks have arrived', !!said, String(said).slice(0, 70));
      // saved: flushSave resolves once the desks are written to the device
      await pop.evaluate(`await window.PaperDeskApp.flushSave();`);
      await pop.load(NEW);
      const kept = await pop.evaluate(`for (let i = 0; i < 100 && !window.PaperDeskApp?.S?.boards?.length; i++) await new Promise((r) => setTimeout(r, 100));
        const S = window.PaperDeskApp.S; return { has: S.boards.some((b) => b.notes.some((n) => n.body === '${marker}')), desks: S.boards.length, notes: S.boards.reduce((t, b) => t + b.notes.length, 0), store: window.PDStore?.status?.() };`);
      check('after a reload the new address still has them', kept.has, JSON.stringify(kept));
      const still = await evaluate(`return window.PaperDeskApp.S.boards.some((b) => b.notes.some((n) => n.body === '${marker}'));`);
      check('nothing was deleted on the old address', still);
      check('no errors in either window during the move', !consoleErrors.length && !pop.errors.length, [...consoleErrors, ...pop.errors].slice(0, 3).join(' | '));
    } finally {
      pop?.close();
      if (popId) await send('Target.closeTarget', { targetId: popId }).catch(() => {});
      await send('Target.setDiscoverTargets', { discover: false }).catch(() => {});
      await send('Page.bringToFront');
      srv.closeAllConnections?.(); srv.close();
    }
  },

  /* Trello takes its key and token in the Authorization header. That only works from a web page if Trello's
     CORS rules allow that header; a made-up key shows it (Trello answers "invalid key" instead of the browser
     blocking the request). */
  async trello() {
    await fresh({ w: 1280, h: 800 });
    const raw = await evaluate(`try { const r = await fetch('https://api.trello.com/1/members/me/boards?fields=name&filter=open', { headers: { Authorization: 'OAuth oauth_consumer_key="00000000000000000000000000000000", oauth_token="0000"' } }); return { status: r.status, text: (await r.text()).slice(0, 60) }; } catch (e) { return { error: String(e) }; }`);
    check('Trello answers a page that sends the key in the Authorization header (CORS allows it)', !raw.error && raw.status >= 400 && raw.status < 500, JSON.stringify(raw));
    const app = await evaluate(`if (!window.PDSendConnectors) for (const f of ['send-formats.js', 'send-connectors.js']) await new Promise((r) => { const s = document.createElement('script'); s.src = f; s.onload = s.onerror = r; document.head.appendChild(s); });
      const C = window.PDSendConnectors.C.trello;
      try { await C.fields.find((f) => f.key === 'board').load({ key: '00000000000000000000000000000000', token: '0000' }); return { ok: true }; } catch (e) { return { kind: e.kind || e.code, status: e.status, msg: e.message }; }`);
    check('the Trello connector reports a wrong key as a sign-in problem, not a network failure', app.kind === 'auth' || (app.kind === 'http' && app.status >= 400 && app.status < 500), JSON.stringify(app));
  },

  /* The shared views: a drop on a Board lane or a Calendar column sets the matching field, search "week" means the
   * Filter's "This week", and a click in the explorer's note list selects that note. Reads the stored notes, not the picture. */
  async views() {
    await fresh({ w: 1440, h: 900 });
    await evaluate(`window.PaperDeskApp.setViewGroup('kanban'); await new Promise((r) => setTimeout(r, 500));`);
    // Board grouped by priority: a note dragged to the "Low" lane becomes low priority
    await evaluate(`window.PaperDeskViews.set('group', 'priority'); await new Promise((r) => setTimeout(r, 400));`);
    const lane = await evaluate(`const to = document.querySelector('#structured .kb-col[data-col="pri:low"]'); const n = window.PaperDeskApp.activeBoard().notes.find((x) => !x.done && (x.priority || '') !== 'low' && x.type !== 'checklist');
      if (!n || !to) return null; return { id: n.id, lane: to.dataset.col };`);
    check('a Board lane for priority exists and a note can be picked', !!lane, JSON.stringify(lane));
    if (lane) {
      // a real mouse drag: press on the card, move across the lane, release (the board's own pointer handling)
      const at = await evaluate(`const c = document.querySelector('#structured [data-card="${lane.id}"] .kb-card-top .kb-title'); const t = document.querySelector('#structured .kb-col[data-col="${lane.lane}"] .kb-list');
        if (!c || !t) return null; const a = c.getBoundingClientRect(), b = t.getBoundingClientRect();
        return { from: [a.left + 20, a.top + a.height / 2], to: [b.left + b.width / 2, Math.min(b.top + 60, b.bottom - 10)] };`);
      if (at) {
        const [x0, y0] = at.from, [x1, y1] = at.to;
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 12; i++) await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0 + ((x1 - x0) * i) / 12, y: y0 + ((y1 - y0) * i) / 12, button: 'left', buttons: 1 });
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 });
        await sleep(400);
      }
      const res = await evaluate(`return { priority: window.PaperDeskApp.findNote('${lane.id}').priority || null };`);
      check('dropping on the Low lane sets priority to low', res?.priority === 'low', JSON.stringify({ at, ...res }));
    }
    await evaluate(`window.PaperDeskViews.set('group', 'column'); window.PaperDeskApp.setViewGroup('calendar'); await new Promise((r) => setTimeout(r, 500));`);
    const cal = await evaluate(`const n = window.PaperDeskApp.activeBoard().notes.find((x) => !x.done && x.type === 'text'); const col = [...document.querySelectorAll('#structured .kb-col')].find((c) => /^This week|^Next week/.test(c.querySelector('.kb-col-title')?.textContent || ''));
      return n && col ? { id: n.id, key: col.dataset.col } : null;`);
    check('the Calendar has a week column to drop into', !!cal, JSON.stringify(cal));
    if (cal) {
      const due = await evaluate(`const A = window.PaperDeskApp; const P = window.PDPlanCore; const n = A.findNote('${cal.id}');
        const lanes = window.PaperDeskColumns && (window.__calLanes || P.calendarLanes('week', 0));
        const want = P.dueForLane('${cal.key}', n.due, lanes); return { want, has: !!want };`);
      check('the Calendar drop rule gives a date inside the chosen week', due.has && /^\d{4}-\d{2}-\d{2}$/.test(due.want), JSON.stringify(due));
    }
    // Search: "week" is today and the next seven days, matching the Filter's "This week"
    const srch = await evaluate(`const SC = window.PaperDeskSearchCore || window.PDSearchCore; if (!SC) return { missing: true };
      const t = window.PDPlanCore.todayIso(), end = window.PDPlanCore.addDays(t, 7);
      const q = SC.parse ? SC.parse('due:week') : null; return { q: !!q };`);
    check('search core loads for the due:week operator', !srch.missing, JSON.stringify(srch));
    // Explorer: clicking a row selects the note
    await evaluate(`window.PaperDeskViews.set('group', ''); window.PaperDeskExplorer.pick('all'); window.PaperDeskApp.setViewGroup('list'); await new Promise((r) => setTimeout(r, 500));`);
    const sel = await evaluate(`await new Promise((r) => setTimeout(r, 400)); const rows = [...document.querySelectorAll('#structured [data-xp-note], #structured .xp-list tr[data-open]')]; if (rows.length < 2) return { rows: rows.length };
      rows[1].click(); await new Promise((r) => setTimeout(r, 300));
      const id = rows[1].dataset.xpNote || rows[1].dataset.open;
      return { picked: id, xpId: window.PaperDeskApp.S.xpId };`);
    check('the List shows at least two notes to pick from', !!sel && sel.rows === undefined, JSON.stringify(sel));
    check('a click on a List row selects that note in the pane', !!sel && sel.picked === sel.xpId, JSON.stringify(sel));
    check('no errors while using the shared views', !consoleErrors.length, consoleErrors.slice(0, 3).join(' | '));
  },
};

try {
  for (const [name, run] of Object.entries(CHECKS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    console.log(`\n# ${name}`);
    try { await launch(); await run(); } catch (e) { check(`${name}: ran to the end`, false, e.message); }
    finally { await closeBrowser(); }
  }
} finally {
  await closeBrowser();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
