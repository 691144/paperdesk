// index.html's security policy allows its inline scripts by hash: editing one without updating the hash would
// silently stop it (the theme would flash, three.js would not load). This keeps the two in step.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const html = fs.readFileSync(path.join(__dirname, '../web/index.html'), 'utf8');
const csp = (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1] || '';

test('index.html has a security policy that runs no unlisted inline script', () => {
  assert.ok(csp, 'policy missing');
  const script = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src')) || '';
  assert.ok(!script.includes("'unsafe-inline'"));
  assert.ok(!script.includes("'unsafe-eval'"));
  assert.match(csp, /object-src 'none'/);
});

test('every inline script in index.html is allowed by its hash', () => {
  const inline = [...html.matchAll(/<script(?: type="importmap")?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.ok(inline.length >= 1);
  for (const body of inline) {
    const h = `'sha256-${crypto.createHash('sha256').update(body, 'utf8').digest('base64')}'`;
    assert.ok(csp.includes(h), `no hash for inline script: ${body.slice(0, 60)}…`);
  }
});

test('no inline event handlers (they would be blocked)', () => {
  assert.doesNotMatch(html, /\son[a-z]+="/i);
  for (const f of fs.readdirSync(path.join(__dirname, '../web')).filter((x) => x.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, '../web', f), 'utf8');
    assert.doesNotMatch(src, /<[a-z][^>]*\son(?:click|error|load|change|input|submit)="/i, f);
  }
});

test('vercel.json sends the same policy as a header, with frame-ancestors added', () => {
  const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
  const all = cfg.headers.find((h) => h.source === '/(.*)').headers;
  const header = all.find((h) => h.key === 'Content-Security-Policy').value;
  assert.equal(header, csp + "; frame-ancestors 'none'");
  assert.ok(!all.some((h) => h.key === 'Cross-Origin-Opener-Policy'), 'COOP would break the move hand-over (move.js), which needs window.opener');
});
