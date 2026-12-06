// move.js: the new address accepts a move only from a listed old address, with a well-formed one-time code.
const test = require('node:test');
const assert = require('node:assert/strict');
const { moveRequest, appOrigin } = require('../web/move.js');

const OLD = ['https://691144.github.io'];
const CODE = 'abcDEF123_-xyzabcdefgh';

test('moveRequest: an allowed old address with a code is accepted', () => {
  assert.deepEqual(moveRequest(`?move-from=${encodeURIComponent(OLD[0])}&move=${CODE}`, OLD), { from: OLD[0], code: CODE });
});

test('moveRequest: other origins, look-alikes and bad codes are refused', () => {
  for (const from of ['https://evil.example', 'https://691144.github.io.evil.example', 'http://691144.github.io', 'https://691144.github.io/', 'null', '']) {
    assert.equal(moveRequest(`?move-from=${encodeURIComponent(from)}&move=${CODE}`, OLD), null, from);
  }
  for (const code of ['', 'short', 'has space in it 1234567', 'x'.repeat(65), '<script>alert(1)</script>xx']) {
    assert.equal(moveRequest(`?move-from=${encodeURIComponent(OLD[0])}&move=${encodeURIComponent(code)}`, OLD), null, code);
  }
  assert.equal(moveRequest('', OLD), null);
  assert.equal(moveRequest(`?move-from=${encodeURIComponent(OLD[0])}&move=${CODE}`, undefined), null);
});

test('appOrigin: https (or localhost) only', () => {
  assert.equal(appOrigin('https://paperdesk-app.vercel.app/'), 'https://paperdesk-app.vercel.app');
  assert.equal(appOrigin('http://localhost:8080/'), 'http://localhost:8080');
  assert.equal(appOrigin('http://paperdesk-app.vercel.app/'), '');
  assert.equal(appOrigin('javascript:alert(1)'), '');
  assert.equal(appOrigin(undefined), '');
});

test('config: the app address is not one of the old addresses', () => {
  const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../web/config.js'), 'utf8'), ctx);
  const cfg = ctx.window.PAPERDESK_CONFIG;
  const app = appOrigin(cfg.appUrl);
  assert.ok(app);
  assert.ok(!cfg.oldOrigins.includes(app));
  for (const o of cfg.oldOrigins) assert.equal(new URL(o).origin, o, 'old addresses are exact origins');
});

/* ---- the whole hand-over, with two simulated windows at different origins ---- */
const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
const SRC = fs.readFileSync(path.join(__dirname, '../web/move.js'), 'utf8');
const APP_URL = 'https://paperdesk-app.vercel.app/';
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0)); };

/** One proxy per (window, viewer) pair, as browsers give: e.source can be compared with what window.open returned. */
const proxies = new Map();
function proxyOf(target, viewer) {
  const k = target.id + '>' + viewer.id;
  if (!proxies.has(k)) proxies.set(k, {
    postMessage(data, targetOrigin) {
      if (targetOrigin !== target.origin) return;          // the browser drops it
      const ev = { origin: viewer.origin, source: proxyOf(viewer, target), data: structuredClone(data) };
      setTimeout(() => { for (const f of target.listeners) f(ev); }, 0);
    },
  });
  return proxies.get(k);
}

/** A fake element: one stub per selector, so tests can click buttons and read the text. */
function fakeEl() {
  const parts = new Map();
  const part = (sel) => { if (!parts.has(sel)) parts.set(sel, { hidden: /data-file/.test(sel), innerHTML: '', on: {}, addEventListener(t, f) { this.on[t] = f; } }); return parts.get(sel); };
  return { hidden: false, innerHTML: '', setAttribute() {}, querySelector: part, part };
}

let ids = 0;
function makeWindow(href, { opener = null, features = {}, onOpen } = {}) {
  const url = new URL(href);
  const w = { id: ++ids, origin: url.origin, listeners: [], timers: [], els: [], toasts: [], asked: 0, replaced: null, opener };
  const win = {
    location: { origin: url.origin, href: url.href, search: url.search },
    PAPERDESK_CONFIG: { appUrl: APP_URL, oldOrigins: OLD },
    PaperDeskApp: { esc: String, toast: (m) => w.toasts.push(m), save() {}, confirmDialog: async () => { w.asked++; return false; } },
    PaperDeskFeatures: features,
    opener: opener ? proxyOf(opener, w) : null,
    open: (u) => { const child = onOpen(u, w); return proxyOf(child, w); },
  };
  const ctx = {
    window: win, location: win.location, URL, URLSearchParams, btoa, crypto: globalThis.crypto,
    addEventListener: (t, f) => { if (t === 'message') w.listeners.push(f); },
    setTimeout: (f, ms) => { w.timers.push({ f, ms }); return w.timers.length; }, clearTimeout() {},
    sessionStorage: { getItem: () => null, setItem() {} },
    history: { state: null, replaceState: (_s, _t, u) => { w.replaced = u; } },
    document: { createElement: () => { const e = fakeEl(); w.els.push(e); return e; }, body: { appendChild() {} } },
  };
  ctx.globalThis = ctx;
  w.win = win;
  vm.runInNewContext(SRC.replace(/typeof window !== 'undefined' \? window : globalThis/, 'window'), ctx, { filename: 'move.js' });
  return w;
}

function pair({ restoreAnswer = true, noOpener = false } = {}) {
  const payload = JSON.stringify({ app: 'PaperDesk', boards: [{ id: 'b1', notes: [{ id: 'n1', title: 'hello' }] }] });
  const st = { received: null, newWin: null, savedFile: false, payload };
  st.oldWin = makeWindow('https://691144.github.io/paperdesk/', {
    features: { workspacePayload: () => payload, saveWorkspaceToFile() { st.savedFile = true; } },
    onOpen: (u, opener) => (st.newWin = makeWindow(u, { opener: noOpener ? null : opener,
      features: { restoreWorkspaceJson: async (raw) => { st.received = raw; return restoreAnswer; }, openWorkspaceFromFile() {} } })),
  });
  st.banner = st.oldWin.els[0];
  return st;
}

test('move: the desks go from the old address to the new one, and the old one is told', async () => {
  const p = pair();
  assert.ok(p.banner, 'the old address shows the banner');
  p.banner.part('[data-move]').on.click();
  await settle();
  assert.equal(p.received, p.payload, 'the new address received the desks');
  assert.equal(p.newWin.replaced, '/', 'the one-time code is removed from the address bar');
  assert.match(p.banner.part('span').innerHTML, /are now at/);
});

test('move: a cancelled replace is reported back to the old address', async () => {
  const p = pair({ restoreAnswer: false });
  p.banner.part('[data-move]').on.click();
  await settle();
  assert.match(p.banner.part('span').innerHTML, /cancelled/);
});

test('move: the new address ignores data from another origin or window, or with the wrong code', async () => {
  const p = pair();
  // hold the real exchange: catch the new window before the old one answers
  p.banner.part('[data-move]').on.click();
  const code = new URLSearchParams(p.newWin.win.location.search).get('move');
  const real = p.newWin.win.opener;
  const forged = [
    { origin: 'https://evil.example', source: real, data: { type: 'paperdesk-move-data', code, payload: '{"boards":[{"evil":1}]}' } },
    { origin: OLD[0], source: {}, data: { type: 'paperdesk-move-data', code, payload: '{"boards":[{"evil":1}]}' } },
    { origin: OLD[0], source: real, data: { type: 'paperdesk-move-data', code: 'wrong-code-wrong-code', payload: '{"boards":[{"evil":1}]}' } },
  ];
  for (const e of forged) for (const f of p.newWin.listeners) await f(e);
  assert.equal(p.received, null, 'no forged message was taken');
  await settle();
  assert.equal(p.received, p.payload, 'the real one still is');
});

test('move: the old address answers only its own window with the right code', async () => {
  const p = pair();
  p.banner.part('[data-move]').on.click();
  const code = new URLSearchParams(p.newWin.win.location.search).get('move');
  const ours = { postMessage() {} };
  // another window at the new origin, the right window at another origin, or a wrong code: all ignored
  const forged = [
    { origin: 'https://paperdesk-app.vercel.app', source: {}, data: { type: 'paperdesk-move-ready', code } },
    { origin: 'https://evil.example', source: ours, data: { type: 'paperdesk-move-ready', code } },
    { origin: 'https://paperdesk-app.vercel.app', source: ours, data: { type: 'paperdesk-move-ready', code: 'x' } },
  ];
  for (const e of forged) for (const f of p.oldWin.listeners) f(e);
  assert.doesNotMatch(p.banner.part('span').innerHTML, /Sent/);
  await settle();
  assert.equal(p.received, p.payload);
});

test('move: without a link back, the old address offers a file and the new one asks for it', async () => {
  const p = pair({ noOpener: true });
  p.banner.part('[data-move]').on.click();
  await settle();
  assert.equal(p.received, null);
  assert.equal(p.newWin.asked, 1, 'the new address explains how to bring the desks with a file');
  const wait = p.oldWin.timers.find((x) => x.ms === 15000);
  assert.ok(wait, 'the old address waits');
  wait.f();
  assert.equal(p.banner.part('[data-file]').hidden, false, 'then offers a file');
  p.banner.part('[data-file]').on.click();
  assert.equal(p.savedFile, true);
});
