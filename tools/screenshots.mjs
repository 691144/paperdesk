#!/usr/bin/env node
/* Takes the README screenshots (docs/screenshots/*.png) of a fresh PaperDesk, with its built-in example desk.
 *
 *   node tools/screenshots.mjs [address]     default http://localhost:8080/ (start the local server first)
 *
 * It starts Edge or Chrome headless with an empty, temporary profile, drives it over the DevTools protocol
 * (Node 22's built-in WebSocket; nothing to install) and deletes the profile afterwards.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const BASE = process.argv[2] || 'http://localhost:8080/';
const PORT = 9339;
const BROWSERS = [
  process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
].filter(Boolean);

/* Each shot: viewport, colour scheme, and what to do in the page before the picture (App = window.PaperDeskApp). */
const SHOTS = [
  { name: 'desk', w: 1280, h: 800, setup: 'App.setViewGroup("canvas")' },
  { name: 'kanban', w: 1280, h: 800, setup: 'App.setViewGroup("kanban")' },
  { name: 'dark', w: 1280, h: 800, dark: true, setup: 'App.setViewGroup("canvas")' },
  { name: 'phone', w: 390, h: 844, scale: 2, mobile: true, setup: 'App.setViewGroup("canvas")' },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const exe = BROWSERS.find((b) => fs.existsSync(b));
if (!exe) { console.error('No Edge or Chrome found; set BROWSER to its path.'); process.exit(1); }
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-shots-'));
const proc = spawn(exe, ['--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore' });

async function connect() {
  for (let i = 0; i < 50; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json(); const page = list.find((t) => t.type === 'page'); if (page) return page.webSocketDebuggerUrl; } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error('The browser did not start');
}

const ws = new WebSocket(await connect());
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0; const waiting = new Map(); const events = [];
ws.addEventListener('message', (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && waiting.has(msg.id)) { const { res, rej } = waiting.get(msg.id); waiting.delete(msg.id); msg.error ? rej(new Error(msg.error.message)) : res(msg.result); }
  else if (msg.method) events.push(msg.method);
});
const send = (method, params = {}) => new Promise((res, rej) => { const id = ++seq; waiting.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params })); });
const evaluate = async (expr) => {
  const r = await send('Runtime.evaluate', { expression: `(async () => { ${expr} })()`, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const load = async (url) => { events.length = 0; await send('Page.navigate', { url }); for (let i = 0; i < 100 && !events.includes('Page.loadEventFired'); i++) await sleep(100); };

try {
  await send('Page.enable');
  await send('Runtime.enable');
  fs.mkdirSync(OUT, { recursive: true });
  for (const s of SHOTS) {
    await send('Emulation.setDeviceMetricsOverride', { width: s.w, height: s.h, deviceScaleFactor: s.scale || 1, mobile: !!s.mobile });
    await send('Emulation.setTouchEmulationEnabled', { enabled: !!s.mobile });
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: s.dark ? 'dark' : 'light' }] });
    await load(BASE);
    // a fresh start every time: the example desk, the theme from the colour scheme
    await evaluate(`localStorage.clear(); await new Promise((r) => { const q = indexedDB.deleteDatabase('paperdesk'); q.onsuccess = q.onerror = q.onblocked = r; });`);
    await load(BASE);
    await evaluate(`for (let i = 0; i < 100 && !window.PaperDeskApp?.S?.boards?.length; i++) await new Promise((r) => setTimeout(r, 100)); await document.fonts.ready;`);
    await evaluate(`const App = window.PaperDeskApp; ${s.setup};`);
    await sleep(1200);   // drawing, fonts, the minimap
    const { data } = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(OUT, s.name + '.png'), Buffer.from(data, 'base64'));
    console.log('saved', path.relative(ROOT, path.join(OUT, s.name + '.png')));
  }
} finally {
  // Closing over the protocol ends every browser process; killing the main one would leave its helpers running.
  const exited = new Promise((r) => proc.once('exit', r));
  try { await Promise.race([send('Browser.close'), sleep(3000)]); } catch { /* already closing */ }
  await Promise.race([exited, sleep(5000)]);
  ws.close(); if (proc.exitCode === null) proc.kill();
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); }
  catch { console.warn('Could not delete the temporary profile', profile); }
}
