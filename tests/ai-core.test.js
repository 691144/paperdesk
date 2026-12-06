// Tests for the pure helpers in web/ai-render.js that the cloud models, charts, dictation and
// desk-wide actions rely on.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../web/ai-render.js');

const SCHEMA = { type: 'object', properties: { title: { type: 'string', maxLength: 80 }, tasks: { type: 'array', maxItems: 5, items: { type: 'string' } }, kind: { type: 'string', enum: ['a', 'b'] } }, required: ['title', 'tasks'] };

test('strictSchema: no length limits, closed objects, optional properties stay optional', () => {
  const s = R.strictSchema(SCHEMA);
  assert.equal(s.additionalProperties, false);
  assert.equal(s.properties.title.maxLength, undefined);
  assert.equal(s.properties.tasks.maxItems, undefined);
  assert.deepEqual(s.required, ['title', 'tasks']);
});

test('openaiStrict: every property required, optional ones nullable; dropNulls removes the nulls', () => {
  const s = R.openaiStrict(SCHEMA);
  assert.deepEqual(s.required, ['title', 'tasks', 'kind']);
  assert.deepEqual(s.properties.kind.type, ['string', 'null']);
  assert.deepEqual(s.properties.kind.enum, ['a', 'b', null]);
  assert.equal(s.properties.title.type, 'string');
  assert.deepEqual(R.nullable({ $ref: '#/x' }), { anyOf: [{ $ref: '#/x' }, { type: 'null' }] });
  assert.deepEqual(R.dropNulls({ title: 'x', kind: null, tasks: [{ a: null, b: 1 }] }), { title: 'x', tasks: [{ b: 1 }] });
});

test('sseParser: split chunks, comments, multi-line data, a last line without a newline', () => {
  const p = R.sseParser();
  assert.deepEqual(p.push(': keep-alive\n\ndata: {"a"'), []);
  assert.deepEqual(p.push(':1}\n\nevent: ping\r\ndata: x\r\ndata: y\r\n\r\n'), [{ event: 'message', data: '{"a":1}' }, { event: 'ping', data: 'x\ny' }]);
  assert.deepEqual(p.push('data: [DONE]'), []);
  assert.deepEqual(p.end(), [{ event: 'message', data: '[DONE]' }]);
});

test('openaiChunk: text, finish reason, errors and [DONE]', () => {
  assert.deepEqual(R.openaiChunk('{"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}'), { text: 'Hi', finish: null });
  assert.deepEqual(R.openaiChunk('{"choices":[{"delta":{},"finish_reason":"length"}]}'), { text: '', finish: 'length' });
  assert.deepEqual(R.openaiChunk('{"error":{"message":"Rate limited"}}'), { error: 'Rate limited' });
  assert.deepEqual(R.openaiChunk('{"error":"bad key"}'), { error: 'bad key' });
  assert.deepEqual(R.openaiChunk(' [DONE] '), { done: true });
  assert.deepEqual(R.openaiChunk('not json'), {});
});

test('num reads European and English formats and clamps huge values', () => {
  assert.equal(R.num('1.234,56'), 1234.56);
  assert.equal(R.num('950,5'), 950.5);
  assert.equal(R.num('1,200'), 1200);
  assert.equal(R.num('1.234.567'), 1234567);
  assert.equal(R.num('1 234'), 1234);
  assert.equal(R.num("1'234"), 1234);
  assert.equal(R.num('€850'), 850);
  assert.equal(R.num('−3'), -3);
  assert.equal(R.num('12 %'), 12);
  assert.equal(R.num('1e400'), 1);
  assert.equal(R.num(Number.MAX_VALUE), 1e15);
  assert.equal(R.num(-Infinity), 0);
  assert.equal(R.num('nothing'), 0);
});

test('chartFromCSV: semicolon tables with decimal commas, and a currency first row is data', () => {
  const c = R.chartFromCSV('Month;Rent;Food\nJan;900,50;400\nFeb;910;380,25');
  assert.deepEqual(c.labels, ['Jan', 'Feb']);
  assert.deepEqual(c.series.map((s) => s.name), ['Rent', 'Food']);
  assert.deepEqual(c.series[0].values, [900.5, 910]);
  assert.deepEqual(c.series[1].values, [400, 380.25]);
  const d = R.chartFromCSV('Rent, €850\nFood, €400');
  assert.deepEqual(d.labels, ['Rent', 'Food']);
  assert.deepEqual(d.series[0].values, [850, 400]);
  const t = R.chartFromCSV('A\t1,5\nB\t2');
  assert.deepEqual(t.series[0].values, [1.5, 2]);
});

test('chartSvg: small values keep their digits, an all-zero pie, a broken size, a big table', () => {
  const small = R.chartSvg({ type: 'bar', labels: ['a', 'b'], series: [{ name: 'v', values: [0.01, 0.04] }] });
  assert.match(small, />0\.01</);
  assert.doesNotMatch(small, /NaN|Infinity/);
  const pie = R.chartSvg({ type: 'pie', labels: ['a', 'b'], series: [{ name: 'v', values: [0, 0] }] });
  assert.match(pie, /stroke-dasharray/);
  assert.doesNotMatch(pie, /NaN|%/);
  const broken = R.chartSvg({ type: 'line', labels: ['a', 'b'], series: [{ name: 'v', values: [1, 2] }] }, { w: NaN, h: undefined });
  assert.match(broken, /viewBox="0 0 320 200"/);
  assert.doesNotMatch(broken, /NaN/);
  const rows = Array.from({ length: 150 }, (_, i) => i);
  const spec = { type: 'bar', labels: rows.map(String), series: [{ name: 'v', values: rows }] };
  assert.equal(R.normalizeChart(spec).labels.length, 150);   // the saved data is kept whole
  assert.match(R.chartSvg(spec), /Showing 60 of 150 rows/);
});

test('stripThink, repairJSON and splitText edge cases', () => {
  assert.equal(R.stripThink('Answer <think>still thinking'), 'Answer');
  assert.equal(R.stripThink('<think>only the start'), 'only the start');
  assert.equal(R.stripThink('reasoning</think>The answer'), 'The answer');
  assert.equal(R.repairJSON('{"t": "a, ]", n: 1,}'), '{"t": "a, ]", "n": 1}');
  const long = 'x'.repeat(5000);
  const parts = R.splitText(long, 2200);
  assert.ok(parts.every((p) => p.length <= 2200));
  assert.equal(parts.join(''), long);
  const words = Array.from({ length: 900 }, () => 'word').join(' ');
  assert.ok(R.splitText(words, 500).every((p) => p.length <= 500));
});

test('3D templates: colour words are whole words, Greek in capitals works', () => {
  const chair = R.sceneTemplate('a covered chair');
  assert.ok(chair);
  assert.notEqual(chair.parts.find((p) => p.name === 'seat').color.toUpperCase(), '#C0392B');
  assert.equal(R.sceneTemplate('a red chair').parts.find((p) => p.name === 'seat').color.toUpperCase(), '#C0392B');
  const greek = R.sceneTemplate('ΚΟΚΚΙΝΗ ΚΑΡΕΚΛΑ');
  assert.ok(greek);
  assert.equal(greek.parts.find((p) => p.name === 'seat').color.toUpperCase(), '#C0392B');
});

test('textStroke measures only the text it keeps; deep mind maps get every level', () => {
  const t = R.textStroke('y'.repeat(500), 0, 0, 10);
  assert.equal(t.text.length, 80);
  const xs = t.points.map((p) => p[0]);
  assert.ok(Math.max(...xs) - Math.min(...xs) < 80 * 10);
  const nodes = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, label: id }));
  const edges = [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e']].map(([from, to]) => ({ from, to }));
  const { boxes } = R.layoutDiagram(nodes, edges, 'radial');
  const ok = boxes.every((b) => Number.isFinite(b.x) && Number.isFinite(b.y));
  assert.ok(ok);
  // every node has its own place (none left piled on the centre)
  assert.equal(new Set(boxes.map((b) => `${Math.round(b.x)},${Math.round(b.y)}`)).size, boxes.length);
});

test('mergeDictation keeps text typed during dictation', () => {
  assert.equal(R.mergeDictation('Click Rec to record', '', 'Hello', 'Hello', true), 'Hello');
  assert.equal(R.mergeDictation('My notes', '', 'Hello', 'Hello'), 'My notes\nHello');
  assert.equal(R.mergeDictation('My notes\nHello', 'Hello', 'Hello world', 'world'), 'My notes\nHello world');
  assert.equal(R.mergeDictation('Hello and more typed', 'Hello', 'Hello world', 'world'), 'Hello world and more typed');
  assert.equal(R.mergeDictation('Hallo (edited)', 'Hello', 'Hello world', 'world'), 'Hallo (edited) world');
  assert.equal(R.mergeDictation('Keep', 'x', '', ''), 'Keep');
});

test('cleanTasks strips bullets and numbering but keeps quantities, and drops repeats', () => {
  assert.equal(R.cleanTask('- [ ] Buy milk'), 'Buy milk');
  assert.equal(R.cleanTask('2. Call Anna'), 'Call Anna');
  assert.equal(R.cleanTask('2 eggs'), '2 eggs');
  assert.deepEqual(R.cleanTasks(['* Pack', 'pack', '', '  ', '[x] Book hotel']), ['Pack', 'Book hotel']);
});

test('packNotes puts the best notes first within the budget and counts them', () => {
  const items = [
    { head: 'A', text: 'a'.repeat(100), score: 0 },
    { head: 'B', text: 'b'.repeat(100), score: 2 },
    { head: 'C', text: 'c'.repeat(3000), score: 1 },
    { head: 'D', text: '   ', score: 5 },
  ];
  const p = R.packNotes(items, { budget: 300, perNote: 150 });
  assert.equal(p.total, 3);
  assert.equal(p.used, 2);   // B, then C cut to 150 characters; A no longer fits
  assert.ok(p.text.startsWith('B\n'));
  assert.ok(p.text.length <= 300);
  assert.match(p.text, /c…/);
});

test('sampleBuffer grows without losing samples and hands out the start', () => {
  const b = R.sampleBuffer(4);
  b.push(Float32Array.from([1, 2, 3]));
  b.push(Float32Array.from([4, 5, 6, 7]));
  assert.equal(b.length, 7);
  assert.deepEqual(Array.from(b.view()), [1, 2, 3, 4, 5, 6, 7]);
  assert.deepEqual(Array.from(b.take(3)), [1, 2, 3]);
  assert.deepEqual(Array.from(b.view()), [4, 5, 6, 7]);
  assert.deepEqual(Array.from(b.take(10)), [4, 5, 6, 7]);
  assert.equal(b.length, 0);
});

test('num: Greek and European formats, signs, units, and values that are not numbers', () => {
  const cases = [
    ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['1 234', 1234], ['1.234.567', 1234567], ['950,5', 950.5], ['1,200', 1200],
    ['€850', 850], ['12 %', 12], ['−3', -3], ['–7,5', -7.5], ['(abc)', 0], ['', 0], [null, 0], [undefined, 0], [NaN, 0], [Infinity, 0], [-Infinity, 0],
    ['χίλια', 0], ['Σύνολο: 2.500,00 €', 2500], ['3,', 3], ['7.', 7],
  ];
  for (const [input, want] of cases) assert.equal(R.num(input), want, String(input));
});

test('num: absurd magnitudes are clamped to something a chart can draw', () => {
  for (const v of [1e300, -1e300, Number.MAX_VALUE, '9'.repeat(400), '1e999']) {
    const n = R.num(v);
    assert.ok(Number.isFinite(n), String(v).slice(0, 12));
    assert.ok(Math.abs(n) <= 1e15, String(v).slice(0, 12));
  }
});

test('chartSvg: huge, NaN, negative and Greek-formatted values draw without NaN, Infinity or exponents', () => {
  const nasty = [1e300, 'NaN', null, undefined, '1.234,56', -5, '∞', '2.000.000,5', Number.MAX_VALUE];
  for (const type of R.CHART_TYPES) {
    const svg = R.chartSvg({ type, labels: nasty.map((_, i) => 'Ετικέτα ' + i), series: [{ name: 'Τιμές', values: nasty }, { name: 'B', values: nasty.slice().reverse() }] });
    assert.doesNotMatch(svg, /NaN|Infinity|undefined|null|e\+\d/, type);
    assert.match(svg, /^<svg/, type);
  }
  const greek = R.normalizeChart({ type: 'bar', labels: ['Ιαν', 'Φεβ'], series: [{ name: 'Έσοδα', values: ['1.234,5', '2.000,00'] }] });
  assert.deepEqual(greek.series[0].values, [1234.5, 2000]);
  assert.equal(R.num('3.141'), 3.141, 'a lone dot group stays a decimal point');
});

test('chartSvg: empty, one-point and all-negative charts', () => {
  for (const spec of [{}, { type: 'line', labels: [], series: [] }, { type: 'line', labels: ['a'], series: [{ name: 'v', values: [5] }] },
    { type: 'bar', labels: ['a', 'b'], series: [{ name: 'v', values: [-3, -9] }] }, { type: 'pie', labels: ['a', 'b'], series: [{ name: 'v', values: [-3, 9] }] }]) {
    const svg = R.chartSvg(spec);
    assert.doesNotMatch(svg, /NaN|Infinity/, JSON.stringify(spec).slice(0, 50));
  }
});
