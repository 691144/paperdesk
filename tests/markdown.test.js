// Run with: node --test tests
const test = require('node:test');
const assert = require('node:assert/strict');
const { md, linkTitles } = require('../web/markdown.js');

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
  assert.match(tasks, /<li class="md-task"><input type="checkbox" disabled> <span>open<\/span><\/li>/);
  assert.match(tasks, /<li class="md-task done"><input type="checkbox" disabled checked>/);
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

test('linkTitles lists the raw titles in a text', () => {
  assert.deepEqual(linkTitles('x [[Alpha]] y [[ Beta ]] [[]]'), ['Alpha', 'Beta']);
});
