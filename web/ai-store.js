/* PaperDesk model storage: AI model files live in the browser's private file
   system (OPFS) for this site. Unlike the Cache API, which can refuse single
   files of a few hundred MB, it holds files of any size; downloads stream
   straight to disk and are read back without extra copies. A small ".ok"
   marker is written last, so a cut-off download never counts as finished.
   In the AI workers (where the big downloads run) files are written in place,
   so a download that was cancelled or cut off continues where it stopped. */
const DIR = 'paperdesk-models';
const nameOf = (url) => String(url).replace(/^https?:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '_').slice(-180);
const keyOf = (k) => (typeof k === 'string' ? k : k?.url || String(k));

/** Pinned model revisions (Hugging Face commits), so a change upstream cannot swap the files under us. */
export const REV = {
  'onnx-community/whisper-large-v3-turbo': '360ebcde2559d60bb474678be3c1de9ef347d01a',
  'onnx-community/whisper-small': '36050c46d777d46dc4b5f43f6d90574fc38f8732',
  'schmuell/sd-turbo-ort-web': 'ace89b7d2cd849f9a73914cdbb8a3ea60c853dd1',
  'Xenova/clip-vit-base-patch16': '342fdf2f67aded64d138ff074745fb4a5d2bba5f',
};
/** The address of a file of a model at its pinned revision. */
export const hf = (repo, path) => `https://huggingface.co/${repo}/resolve/${REV[repo] || 'main'}/${path}`;
// Files saved before the revisions were pinned were stored under the "main" address. Each pin
// above was the head of main when it was made, so those finished files are the same files.
const PINNED = new Set(Object.values(REV));
const legacyOf = (url) => String(url).replace(/\/resolve\/([0-9a-f]{40})\//, (m, sha) => (PINNED.has(sha) ? '/resolve/main/' : m));

async function dir() { const root = await navigator.storage.getDirectory(); return root.getDirectoryHandle(DIR, { create: true }); }
async function exists(d, name) { try { await d.getFileHandle(name); return true; } catch { return false; } }
/** The stored name of a finished file for this address (the pinned one, else the one saved before pinning), or ''. */
async function finished(d, url) {
  for (const n of new Set([nameOf(url), nameOf(legacyOf(url))])) if (await exists(d, n + '.ok')) return n;
  return '';
}

export async function has(url) {
  try { return !!(await finished(await dir(), url)); } catch { return false; }
}
export async function file(url) {
  try { const d = await dir(), n = await finished(d, url); return n ? await (await d.getFileHandle(n)).getFile() : null; } catch { return null; }
}
export async function remove(url) {
  const d = await dir();
  for (const base of new Set([nameOf(url), nameOf(legacyOf(url))])) for (const n of [base + '.ok', base]) { try { await d.removeEntry(n); } catch { /* not there */ } }
}
/** Bytes of an unfinished download of this address (0 when there is none or it is finished). */
export async function partial(url) {
  try {
    const d = await dir(), n = nameOf(url);
    if (await exists(d, n + '.ok')) return 0;
    return (await (await d.getFileHandle(n)).getFile()).size;
  } catch { return 0; }
}

/**
 * Files no model uses: anything outside the pinned revisions, unfinished files saved before
 * pinning, and stray ".ok" markers. Returns { names, bytes }.
 */
export async function leftovers() {
  const d = await dir(), files = new Map();
  for await (const [name, h] of d.entries()) {
    if (h.kind !== 'file') continue;
    let size = 0; try { size = (await h.getFile()).size; } catch { /* in use by a download */ }
    files.set(name, size);
  }
  const current = Object.entries(REV).map(([repo, sha]) => nameOf(`https://huggingface.co/${repo}/resolve/${sha}/`));
  const legacy = Object.keys(REV).map((repo) => nameOf(`https://huggingface.co/${repo}/resolve/main/`));
  const names = [];
  let bytes = 0;
  for (const [name, size] of files) {
    const base = name.endsWith('.ok') ? name.slice(0, -3) : name;
    const keep = current.some((p) => base.startsWith(p)) || (legacy.some((p) => base.startsWith(p)) && files.has(base + '.ok') && files.has(base));
    if (!keep) { names.push(name); bytes += size; }
  }
  return { names, bytes };
}
export async function removeNames(names) {
  const d = await dir();
  for (const n of names) { try { await d.removeEntry(n); } catch { /* gone */ } }
}

// Written in place (workers only): the bytes stay on disk if the download stops.
const canSync = (fh) => typeof fh.createSyncAccessHandle === 'function' && typeof WorkerGlobalScope !== 'undefined';

/** Streams a body into a file from byte `at` on; onBytes(n) reports progress. */
async function writeStream(fh, stream, onBytes, at = 0) {
  const reader = stream.getReader();
  if (canSync(fh)) {
    const h = await fh.createSyncAccessHandle();
    try {
      h.truncate(at);
      let since = 0;
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        h.write(value, { at }); at += value.length; onBytes?.(value.length);
        if ((since += value.length) > 64e6) { h.flush(); since = 0; }   // so a cut-off download keeps most of what came
      }
    } finally { try { h.flush(); } catch { /* closed */ } h.close(); }
    return at;
  }
  const w = await fh.createWritable();
  try {
    for (;;) { const { done, value } = await reader.read(); if (done) break; await w.write(value); at += value.length; onBytes?.(value.length); }
    await w.close();
  } catch (e) { try { await w.abort(); } catch { /* closed */ } throw e; }
  return at;
}

/** Stores a response body as a finished file (used for the small files transformers.js fetches). */
export async function write(url, stream, onBytes) {
  const d = await dir(), name = nameOf(url);
  try { await d.removeEntry(name + '.ok'); } catch { /* new file */ }
  await writeStream(await d.getFileHandle(name, { create: true }), stream, onBytes, 0);
  await d.getFileHandle(name + '.ok', { create: true });
}

export async function sizeOf(url) {
  try { const r = await fetch(url, { method: 'HEAD' }); return Number(r.headers.get('content-length')) || 0; } catch { return 0; }
}
/**
 * Downloads a file into the store. An unfinished file from an earlier try is continued with a
 * range request when the server allows it. onBytes(n) reports progress (first the bytes already
 * here); `signal` cancels, keeping what has arrived for next time.
 */
export async function download(url, onBytes, signal) {
  const d = await dir(), name = nameOf(url);
  try { await d.removeEntry(name + '.ok'); } catch { /* new file */ }
  const fh = await d.getFileHandle(name, { create: true });
  let have = canSync(fh) ? (await fh.getFile()).size : 0;
  let res = await fetch(url, { signal, ...(have ? { headers: { Range: `bytes=${have}-` } } : {}) });
  if (have && res.status !== 206) {   // no range support, or the old part does not fit: start again
    have = 0;
    if (!res.ok) res = await fetch(url, { signal });
  }
  if (!res.ok || !res.body) throw new Error(`Download failed (${res.status}) for ${url.split('/').pop()}`);
  const rest = Number(res.headers.get('content-length')) || 0;
  if (have) onBytes?.(have);
  const size = await writeStream(fh, res.body, onBytes, have);
  if (rest && size !== have + rest) throw new Error(`The download of ${url.split('/').pop()} was cut off. Try again; it continues where it stopped.`);
  await d.getFileHandle(name + '.ok', { create: true });
}

/** A Web Cache–like object for transformers.js (env.customCache). */
export const cache = {
  async match(key) { const f = await file(keyOf(key)); return f ? new Response(f, { headers: { 'content-length': String(f.size) } }) : undefined; },
  async put(key, response) { try { if (response?.body) await write(keyOf(key), response.body); } catch (e) { console.warn('PaperDesk could not store', keyOf(key), e); } },
};
