// Run with: node --test tests/*.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { md } = require('../web/markdown.js');

test('escapes raw HTML so note text can never inject markup', () => {
  const out = md('<img src=x onerror=alert(1)> & "quotes"');
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('&lt;img'));
  assert.ok(out.includes('&amp;'));
});

test('headings, bold, italic, strike and code', () => {
  assert.equal(md('# Title'), '<h3>Title</h3>');
  assert.equal(md('## Sub'), '<h4>Sub</h4>');
  assert.match(md('a **bold** and *ital* and ~~gone~~ and `x<y`'), /<strong>bold<\/strong>.*<em>ital<\/em>.*<del>gone<\/del>.*<code>x&lt;y<\/code>/);
});

test('bullet, numbered and checkbox lists', () => {
  assert.equal(md('- one\n- two'), '<ul><li>one</li><li>two</li></ul>');
  assert.equal(md('1. first\n2. second'), '<ol><li>first</li><li>second</li></ol>');
  const tasks = md('- [ ] open\n- [x] done');
  assert.match(tasks, /<li class="md-task"><input type="checkbox" disabled aria-label="open"> <span>open<\/span><\/li>/);
  assert.match(tasks, /<li class="md-task done"><input type="checkbox" disabled checked aria-label="done">/);
  // the tick box is named after its task, as plain text (screen readers said only "checkbox")
  assert.match(md('- [ ] **Buy** milk & [[Eggs]]'), /aria-label="Buy milk &amp; Eggs"/);
  assert.match(md('- [ ] say "hi" <b>'), /aria-label="say &quot;hi&quot; &lt;b&gt;"/);
});

test('fenced code keeps its text literal', () => {
  assert.equal(md('```\n**not bold** <b>\n```'), '<pre><code>**not bold** &lt;b&gt;</code></pre>');
});

test('links only for http, https and mailto', () => {
  assert.match(md('[site](https://example.com)'), /<a href="https:\/\/example.com" target="_blank" rel="noopener noreferrer">site<\/a>/);
  assert.ok(!/href="javascript:/i.test(md('[x](javascript:alert(1))')));
  assert.match(md('[mail](mailto:a@b.co)'), /href="mailto:a@b.co"/);
});

test('[[wiki links]] become link elements, marked missing when no note has the title', () => {
  const resolve = (t) => t === 'Plan';
  const out = md('see [[Plan]] and [[Nope]]', { resolve });
  assert.match(out, /<a class="wikilink" href="#" data-wiki="Plan">Plan<\/a>/);
  assert.match(out, /<a class="wikilink missing" href="#" data-wiki="Nope">Nope<\/a>/);
});

test('line breaks in a paragraph and blank lines between paragraphs', () => {
  assert.equal(md('a\nb\n\nc'), '<p>a<br>b</p><p>c</p>');
});

test('[[titles]] with *, ** or backticks stay whole, and longer than 120 characters still link', () => {
  assert.match(md('see [[a *b* c]]'), /data-wiki="a \*b\* c">a \*b\* c<\/a>/);
  assert.match(md('see [[**x**]]'), /data-wiki="\*\*x\*\*"/);
  assert.match(md('see [[x `y` z]]'), /data-wiki="x `y` z"/);
  const long = 'T'.repeat(200);
  assert.match(md(`[[${long}]]`), new RegExp(`data-wiki="${long}"`));
  assert.equal(md('[[ ]]'), '<p>[[ ]]</p>');
  assert.match(md('`[[not a link]]`'), /<code>\[\[not a link\]\]<\/code>/);
});

test('emphasis is not applied inside link addresses or inside words', () => {
  assert.match(md('[x](https://a.co/*b*/c*)'), /href="https:\/\/a.co\/\*b\*\/c\*"/);
  assert.match(md('https://a.co/_x_/*y*'), /href="https:\/\/a.co\/_x_\/\*y\*"/);
  assert.equal(md('2*3*4'), '<p>2*3*4</p>');
  assert.equal(md('λέξη*μέση*λέξη'), '<p>λέξη*μέση*λέξη</p>');
  assert.equal(md('a * b * c'), '<p>a * b * c</p>');
  assert.equal(md('*πλάγια*'), '<p><em>πλάγια</em></p>');
});

test('a NUL marker typed in the text is not mistaken for code', () => {
  assert.equal(md('`a` \x000\x00'), '<p><code>a</code> 0</p>');
});

test('addresses with parentheses, bare addresses, and trailing punctuation', () => {
  assert.match(md('[law](https://en.wikipedia.org/wiki/Bar_(law))'), /href="https:\/\/en.wikipedia.org\/wiki\/Bar_\(law\)"[^>]*>law<\/a>/);
  assert.equal(md('Go to https://example.com/a?b=1&c=2.'), '<p>Go to <a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">https://example.com/a?b=1&amp;c=2</a>.</p>');
  assert.match(md('(see https://x.co/p)'), /\(see <a href="https:\/\/x.co\/p"[^>]*>https:\/\/x.co\/p<\/a>\)/);
  assert.match(md('"https://x.co"'), /&quot;<a href="https:\/\/x.co"[^>]*>https:\/\/x.co<\/a>&quot;/);
  assert.ok(!md('javascript:alert(1)').includes('<a'));
  assert.ok(!md('ftp://x.co').includes('<a'));
});

test('a line full of [ stays fast', () => {
  const t0 = Date.now();
  md('['.repeat(20000) + '](' + 'x'.repeat(20000));
  md(('[a' + ' ').repeat(5000));
  assert.ok(Date.now() - t0 < 500);
});

test('numbered lists start at their first number', () => {
  assert.equal(md('3. three\n4. four'), '<ol start="3"><li>three</li><li>four</li></ol>');
  assert.equal(md('1. one\n\n2. two'), '<ol><li>one</li><li>two</li></ol>');
});

test('nested lists, by indenting', () => {
  assert.equal(md('- a\n  - b\n  - c\n- d'), '<ul><li>a<ul><li>b</li><li>c</li></ul></li><li>d</li></ul>');
  assert.equal(md('1. a\n   - b\n2. c'), '<ol><li>a<ul><li>b</li></ul></li><li>c</li></ol>');
  assert.equal(md('- a\n    - b\n        - c'), '<ul><li>a<ul><li>b<ul><li>c</li></ul></li></ul></li></ul>');
  assert.equal(md('- a\n  more\nafter'), '<ul><li>a<br>more</li></ul><p>after</p>');
});

test('quotes: consecutive lines make one quote, and a fence inside a list item stays in it', () => {
  assert.equal(md('> one\n> two\n\nafter'), '<blockquote><p>one<br>two</p></blockquote><p>after</p>');
  assert.equal(md('> - x\n> - y'), '<blockquote><ul><li>x</li><li>y</li></ul></blockquote>');
  assert.equal(md('- item\n  ```\n  code *x*\n  ```\n- next'), '<ul><li>item<pre><code>code *x*</code></pre></li><li>next</li></ul>');
});

test('odd input: empty, unclosed fence, CRLF and headings with emphasis', () => {
  assert.equal(md(''), '');
  assert.equal(md(null), '');
  assert.equal(md('```\nopen'), '<pre><code>open</code></pre>');
  assert.equal(md('a\r\nb'), '<p>a<br>b</p>');
  assert.equal(md('### *x*'), '<h5><em>x</em></h5>');
  assert.equal(md('#### four'), '<p>#### four</p>');
});
