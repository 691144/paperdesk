// PaperDesk service worker: works offline, and picks up new versions on the
// next launch. App files are fetched from the network first (falling back to
// the cache when offline or slow). The fonts are part of the app shell. The
// libraries in vendor/ (each in a folder named with its exact version, so a file
// never changes) are cached the first time a feature uses them, in a cache of
// their own that survives app updates. AI model files are cached by the AI code.
const CACHE = 'paperdesk-v44';
const LIBS = 'paperdesk-libs-v2';   // v1 held the same libraries from jsDelivr
const VENDOR = new URL('./vendor/', location).href;
const SHARE = 'paperdesk-share';
const SHELL = [
  './',
  './index.html',
  './boot.js',
  './app.js',
  './app.css',
  './manifest.json',
  './freeboard_features.css',
  './freeboard_features.js',
  './config.js',
  './sync-core.js',
  './sync-cloud.js',
  './sync.js',
  './send-formats.js',
  './send-catalog.js',
  './send-connectors.js',
  './send.js',
  './send.css',
  './ai.css',
  './look.js',
  './look.css',
  './ai.js',
  './ai-render-text.js',
  './ai-render-chart.js',
  './ai-render-ink.js',
  './ai-render-scene.js',
  './ai-render-audio.js',
  './audio-stream.js',
  './ai-render-cloud.js',
  './ai-render.js',
  './ai-store.js',
  './ai-asr-worker.js',
  './ai-llm-worker.js',
  './ai-image-worker.js',
  './columns-core.js',
  './tasks.js',
  './kanban.js',
  './kanban.css',
  './fences.js',
  './izzy-import.js',
  './ai-tasks.js',
  './markdown.js',
  './files-core.js',
  './note-facts.js',
  './workspace-file.js',
  './pwa-install.js',
  './freeboard-helpers.js',
  './freeboard-audio.js',
  './freeboard-reminders.js',
  './freeboard-snipper.js',
  './freeboard-create.js',
  './freeboard-render.js',
  './freeboard-events.js',
  './freeboard-menus.js',
  './plan-core.js',
  './planning.js',
  './planning.css',
  './views.js',
  './views.css',
  './viewbar.js',
  './explorer.js',
  './explorer.css',
  './savedviews.js',
  './search-core.js',
  './search.js',
  './retrieve-core.js',
  './notelinks-core.js',
  './reminder-core.js',
  './doctext.js',
  './focus.js',
  './focus.css',
  './launch.js',
  './capture.js',
  './capture.css',
  './kanban-phone.js',
  './move.js',
  './kanban-phone.css',
  './notelinks.js',
  './notelinks.css',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/icon.svg',
  './fonts/Geist-Variable.woff2',
  './fonts/GeistMono-Variable.woff2'
];

self.addEventListener('install', (event) => {
  // Bypass the browser's HTTP cache so a new version never mixes with old files.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

/** PaperDesk's own caches from older versions (fonts-v1 held Google Fonts). Downloaded AI models live in other
    caches and must survive updates. */
function isOldCache(name) {
  return /^paperdesk-(v\d+|libs-v\d+|fonts-v\d+)$/.test(name) && name !== CACHE && name !== LIBS;
}
/* Library files of versions the app no longer uses. Each package keeps its two newest cached versions (two, in
   case one library loads another version of the same package), so older ones do not pile up with every update. */
function staleLibUrls(urls, keep = 2) {
  const parse = (u) => { const m = /\/vendor\/((?:@[^/]+\/)?[^@/]+)@([^/]+)\//.exec(u); return m ? { pkg: m[1], ver: m[2] } : null; };
  const cmp = (a, b) => {
    const pa = a.split(/[.-]/), pb = b.split(/[.-]/);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] ?? '', y = pb[i] ?? '';
      if (/^\d+$/.test(x) && /^\d+$/.test(y)) { if (Number(x) !== Number(y)) return Number(x) - Number(y); }
      else if (x !== y) return x < y ? -1 : 1;
    }
    return 0;
  };
  const versions = new Map();
  for (const u of urls) { const p = parse(u); if (p) versions.set(p.pkg, (versions.get(p.pkg) || new Set()).add(p.ver)); }
  const kept = new Map([...versions].map(([pkg, vs]) => [pkg, new Set([...vs].sort(cmp).slice(-keep))]));
  return urls.filter((u) => { const p = parse(u); return p && !kept.get(p.pkg).has(p.ver); });
}

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(isOldCache).map((k) => caches.delete(k)));
    try {
      const libs = await caches.open(LIBS);
      for (const url of staleLibUrls((await libs.keys()).map((r) => r.url))) await libs.delete(url);
    } catch { /* tidying only */ }
  })());
  self.clients.claim();
});

/** Network first; the cached copy answers if the network fails or takes over 2.5 s. */
function networkFirst(req, cacheKey) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (res) => { if (!done && res) { done = true; resolve(res); } };
    const fromCache = () => caches.match(cacheKey || req, { ignoreSearch: true });
    const slow = setTimeout(() => fromCache().then(finish), 2500);
    // Revalidate with the server every time (GitHub Pages lets browsers reuse files for 10 minutes).
    fetch(new Request(req.url, { cache: 'no-cache', credentials: 'same-origin' }))
      .then((res) => {
        clearTimeout(slow);
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(cacheKey || req, copy)); finish(res); }
        else fromCache().then((hit) => finish(hit || res));   // a 404/5xx (e.g. mid-deploy) must not replace a good cached copy
      })
      .catch(() => { clearTimeout(slow); fromCache().then((hit) => finish(hit || Response.error())); });
  });
}

/* Android share sheet: keep what was shared, then reopen the app, which turns it into notes (launch.js).
   Each share is kept under its own id (./share/<id>/…), so a second share made before the app has added the
   first does not wipe it. The meta entry is written last: launch.js only picks up a share whose meta is there.
   If keeping it fails, the app is told (?share=failed) instead of the share vanishing silently. */
const shareId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
async function handleShare(req) {
  let ok = false;
  try {
    const form = await req.formData();
    const cache = await caches.open(SHARE);
    const base = './share/' + shareId() + '/';
    const files = [];
    let i = 0;
    for (const f of form.getAll('files')) {
      if (!f || typeof f === 'string') continue;
      const key = base + 'file-' + (i++);
      await cache.put(key, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
      files.push({ key, name: f.name, type: f.type });
    }
    const meta = { title: String(form.get('title') || ''), text: String(form.get('text') || ''), url: String(form.get('url') || ''), files };
    await cache.put(base + 'meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
    ok = true;
  } catch (e) { /* open the app anyway, and say so */ }
  return Response.redirect(new URL('./index.html?share=' + (ok ? '1' : 'failed'), self.registration.scope).href, 303);
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method === 'POST' && new URL(req.url).pathname.endsWith('/share-target')) { event.respondWith(handleShare(req)); return; }
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') {
    // Only the app itself is stored as the offline page; other pages (privacy.html…) keep their own entry.
    const isApp = url.origin === location.origin && /\/(index\.html)?$/.test(url.pathname);
    event.respondWith(networkFirst(req, isApp ? './index.html' : undefined)); return;
  }
  // Libraries: a file in a versioned vendor/ folder never changes, so the cached copy is always right.
  if (url.href.startsWith(VENDOR)) {
    event.respondWith(caches.open(LIBS).then((c) => c.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok && res.status === 200) c.put(req, res.clone());
      return res;
    }))));
    return;
  }
  if (url.origin === location.origin) { event.respondWith(networkFirst(req)); return; }
  // Everything else (sign-in, storage APIs, model downloads) goes straight to the network.
});

// A reminder's notification: clicking it brings the open PaperDesk window to the front, or opens one.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const scope = self.registration.scope;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((c) => c.url.startsWith(scope));
    if (win) return win.focus();
    return self.clients.openWindow(scope);
  })());
});
