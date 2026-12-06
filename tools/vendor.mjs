#!/usr/bin/env node
/* Copies the third-party code PaperDesk uses into web/vendor (and the Geist fonts into web/fonts), so the app loads
 * nothing from a CDN and every file it runs is in this repository, where it can be reviewed and checked.
 *
 *   node tools/vendor.mjs           download, copy, and write web/vendor/manifest.json
 *
 * Each package is fetched with `npm pack` at an exact version: npm checks the tarball against the registry's
 * integrity hash. Nothing from the packages is run here. Only the files the app uses are copied; three.js is
 * minified and the Anthropic SDK is bundled into one file with esbuild (both at pinned versions).
 * The manifest lists every copied file with its SHA-256; tests/vendor.test.js checks the files against it.
 *
 * To update a library: change its version below (and in the paths the app uses, see the `used by` notes),
 * run this script, run the tests, and check the app in a browser.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const ESBUILD = 'esbuild@0.28.2';
const isWin = process.platform === 'win32';
const npm = (args, opts = {}) => execFileSync(isWin ? 'npm.cmd' : 'npm', args, { encoding: 'utf8', shell: isWin, ...opts });

/* dest is relative to web/. files: [from (inside the package), to (inside dest)] or a directory to copy whole. */
const PACKAGES = [
  { spec: 'three@0.186.1', dest: 'vendor/three@0.186.1', license: 'LICENSE', usedBy: 'index.html importmap (3D notes)',
    files: [['build/three.module.js', 'three.module.js', 'min'], ['build/three.core.js', 'three.core.js', 'min'],
      ['examples/jsm/controls/OrbitControls.js', 'addons/controls/OrbitControls.js', 'min'],
      ['examples/jsm/exporters/GLTFExporter.js', 'addons/exporters/GLTFExporter.js', 'min']] },
  { spec: 'pdfjs-dist@6.5.438', dest: 'vendor/pdfjs-dist@6.5.438', license: 'LICENSE', usedBy: 'doctext.js (PDF text, OCR of scans)',
    files: [['build/pdf.min.mjs', 'pdf.min.mjs'], ['build/pdf.worker.min.mjs', 'pdf.worker.min.mjs'], ['wasm/'], ['cmaps/'], ['standard_fonts/']] },
  { spec: 'tesseract.js@7.0.0', dest: 'vendor/tesseract.js@7.0.0', license: 'LICENSE.md', usedBy: 'doctext.js (OCR)',
    files: [['dist/tesseract.min.js', 'tesseract.min.js'], ['dist/worker.min.js', 'worker.min.js']] },
  // OCR always uses the LSTM engine (createWorker(langs, 1)); the worker picks one of these by what the browser supports.
  { spec: 'tesseract.js-core@7.0.0', dest: 'vendor/tesseract.js-core@7.0.0', license: 'LICENSE', usedBy: 'doctext.js (OCR)',
    files: [['tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'], ['tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
      ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js']] },
  ...['eng', 'ell', 'deu', 'fra', 'spa', 'ita'].map((l) => ({ spec: `@tesseract.js-data/${l}@1.0.0`, dest: 'vendor/tessdata/4.0.0_best_int', notice: 'tessdata', usedBy: 'doctext.js (OCR languages)',
    files: [[`4.0.0_best_int/${l}.traineddata.gz`, `${l}.traineddata.gz`]] })),
  { spec: '@huggingface/transformers@4.3.1', dest: 'vendor/transformers@4.3.1', license: 'LICENSE', usedBy: 'ai-asr-worker.js, ai-image-worker.js',
    files: [['dist/transformers.min.js', 'transformers.min.js']] },
  // transformers.js 4.3.1 carries its own ONNX Runtime (a 1.31.0 dev build): its WebAssembly must be that exact build.
  { spec: 'onnxruntime-web@1.31.0-dev.20260914-8d85527a0', dest: 'vendor/onnxruntime-web@1.31.0-dev.20260914-8d85527a0', notice: 'mit-microsoft', usedBy: 'ai-asr-worker.js (via transformers.js)',
    files: [['dist/ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.mjs'], ['dist/ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.asyncify.wasm']] },
  { spec: 'onnxruntime-web@1.31.1', dest: 'vendor/onnxruntime-web@1.31.1', notice: 'mit-microsoft', usedBy: 'ai-image-worker.js',
    files: [['dist/ort.webgpu.bundle.min.mjs', 'ort.webgpu.bundle.min.mjs'], ['dist/ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.mjs'],
      ['dist/ort-wasm-simd-threaded.asyncify.wasm', 'ort-wasm-simd-threaded.asyncify.wasm']] },
  { spec: '@mlc-ai/web-llm@0.2.86', dest: 'vendor/web-llm@0.2.86', license: 'LICENSE', usedBy: 'ai.js, ai-llm-worker.js',
    files: [['lib/index.js', 'web-llm.js']] },
  { spec: 'geist@1.9.2', dest: 'fonts', license: 'LICENSE.txt', usedBy: 'app.css (@font-face)',
    files: [['dist/fonts/geist-sans/Geist-Variable.woff2', 'Geist-Variable.woff2'], ['dist/fonts/geist-mono/GeistMono-Variable.woff2', 'GeistMono-Variable.woff2']] },
];
// The official Claude SDK has dependencies, so it is bundled into one browser module (used by ai.js).
const SDK = { spec: '@anthropic-ai/sdk@1.17.0', dest: 'vendor/anthropic-sdk@1.17.0', file: 'anthropic-sdk.mjs', license: 'LICENSE', usedBy: 'ai.js (Claude)' };

/* Two packages ship no licence file; their notices are written here. */
const MIT = (who) => `MIT License

Copyright (c) ${who}

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
`;
const NOTICES = {
  'mit-microsoft': () => `ONNX Runtime Web (npm: onnxruntime-web), https://github.com/microsoft/onnxruntime

${MIT('Microsoft Corporation')}`,
  // the Apache-2.0 text is the one pdf.js ships (copied just before, in the same run)
  tessdata: () => `Tesseract trained data (tessdata_best, 4.0.0_best_int), https://github.com/tesseract-ocr/tessdata_best
Licensed under the Apache License 2.0; packaged for npm as @tesseract.js-data/* (MIT).

` +
    fs.readFileSync(path.join(WEB, 'vendor/pdfjs-dist@6.5.438/LICENSE-pdfjs-dist.txt'), 'utf8'),
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-vendor-'));
const sha256 = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifest = { note: 'Written by tools/vendor.mjs. tests/vendor.test.js checks every file against its SHA-256.', packages: [], files: {} };

function unpack(spec) {
  const res = JSON.parse(npm(['pack', spec, '--json', '--pack-destination', tmp]));
  const out = Array.isArray(res) ? res[0] : Object.values(res)[0]; // npm 10 prints a list, npm 11 an object keyed by name
  const dir = path.join(tmp, out.filename.replace(/\.tgz$/, ''));
  fs.mkdirSync(dir, { recursive: true });
  // relative paths: GNU tar on Windows reads "C:\..." as a remote host
  execFileSync('tar', ['-xzf', out.filename, '-C', path.basename(dir)], { cwd: tmp });
  return { dir: path.join(dir, 'package'), integrity: out.integrity, version: out.version, name: out.name };
}
function copyAll(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    if (e.isDirectory()) copyAll(path.join(from, e.name), path.join(to, e.name));
    else fs.copyFileSync(path.join(from, e.name), path.join(to, e.name));
  }
}
const minify = (file) => execFileSync(isWin ? 'npx.cmd' : 'npx', ['--yes', ESBUILD, file, '--minify', '--format=esm', `--outfile=${file}`, '--allow-overwrite', '--log-level=warning'], { shell: isWin, stdio: 'inherit' });

for (const dest of new Set([...PACKAGES.map((p) => p.dest), SDK.dest])) fs.rmSync(path.join(WEB, dest), { recursive: true, force: true });

for (const p of PACKAGES) {
  const pkg = unpack(p.spec);
  const dest = path.join(WEB, p.dest);
  for (const [from, to, how] of p.files) {
    if (from.endsWith('/')) { copyAll(path.join(pkg.dir, from), path.join(dest, from)); continue; }
    const out = path.join(dest, to);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.copyFileSync(path.join(pkg.dir, from), out);
    if (how === 'min') minify(out);
  }
  if (p.license) fs.copyFileSync(path.join(pkg.dir, p.license), path.join(dest, `LICENSE-${pkg.name.replace(/[@/]/g, '_')}.txt`));
  else if (p.notice) fs.writeFileSync(path.join(dest, p.notice === 'tessdata' ? 'LICENSE-tessdata.txt' : `LICENSE-${pkg.name}.txt`), NOTICES[p.notice]());
  manifest.packages.push({ name: pkg.name, version: pkg.version, integrity: pkg.integrity, dest: p.dest, usedBy: p.usedBy });
  console.log('copied', p.spec);
}

{ // the Claude SDK: installed with its dependencies in a scratch folder (no install scripts), then bundled
  const work = path.join(tmp, 'sdk');
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(work, 'package.json'), '{"private":true}');
  npm(['install', '--ignore-scripts', '--no-audit', '--no-fund', SDK.spec], { cwd: work });
  fs.writeFileSync(path.join(work, 'entry.mjs'), "export { default } from '@anthropic-ai/sdk';\nexport * from '@anthropic-ai/sdk';\n");
  const out = path.join(WEB, SDK.dest, SDK.file);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync(isWin ? 'npx.cmd' : 'npx', ['--yes', ESBUILD, 'entry.mjs', '--bundle', '--minify', '--format=esm', '--platform=browser', '--target=es2022', `--outfile=${out}`, '--log-level=warning'], { cwd: work, shell: isWin, stdio: 'inherit' });
  const lock = JSON.parse(fs.readFileSync(path.join(work, 'package-lock.json'), 'utf8'));
  const sdkDir = path.join(work, 'node_modules', '@anthropic-ai', 'sdk');
  fs.copyFileSync(path.join(sdkDir, SDK.license), path.join(WEB, SDK.dest, 'LICENSE-_anthropic-ai_sdk.txt'));
  const deps = Object.entries(lock.packages).filter(([k]) => k).map(([k, v]) => ({ name: k.replace(/^.*node_modules\//, ''), version: v.version, integrity: v.integrity }));
  manifest.packages.push({ name: '@anthropic-ai/sdk', version: SDK.spec.split('@').pop(), dest: SDK.dest, usedBy: SDK.usedBy, bundled: deps });
  console.log('bundled', SDK.spec);
}

// every copied file, with its hash
for (const dest of new Set([...PACKAGES.map((p) => p.dest), SDK.dest])) {
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const f of walk(path.join(WEB, dest))) manifest.files[path.relative(WEB, f).split(path.sep).join('/')] = sha256(f);
}
manifest.files = Object.fromEntries(Object.entries(manifest.files).sort(([a], [b]) => (a < b ? -1 : 1)));
fs.writeFileSync(path.join(WEB, 'vendor', 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`done: ${Object.keys(manifest.files).length} files`);
