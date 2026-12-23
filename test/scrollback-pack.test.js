'use strict';
// The lines above the screen are kept packed (public/scrollback-pack.js). Here
// on the real xterm, beside one that packs nothing: every cell has to be the
// same whatever is printed, resized, read or cleared in between.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { SearchAddon } = require('@xterm/addon-search');
const { UnicodeGraphemesAddon } = require('../test-support/graphemes');

const { seededRandom } = require('../scripts/bench/data');
const pack = require('../public/scrollback-pack');

function open(t, { packed, cols = 60, rows = 8, scrollback = 400 }) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  terminal.serializer = new SerializeAddon();
  terminal.loadAddon(terminal.serializer);
  if (packed) assert.equal(pack.attach(terminal), true, 'this is the xterm it was written for');
  t.after(() => terminal.dispose());
  return terminal;
}
const write = (terminal, data) => new Promise((done) => terminal.write(data, done));
const normal = (terminal) => terminal._core.buffers.normal;
/** All that is due, as when nothing happens for a while. */
const settle = () => { for (let i = 0; i < 20; i++) pack.work(); };

/** Every cell with all that belongs to it. It unpacks the lines it reads. */
function cellsOf(terminal, buffer = normal(terminal)) {
  return Array.from({ length: buffer.lines.length }, (_, y) => {
    const line = buffer.lines.get(y);
    return { length: line.length, isWrapped: line.isWrapped, cells: [...line._data], combined: { ...line._combined },
      extended: Object.fromEntries(Object.entries(line._extendedAttrs).map(([at, e]) => [at, [e.ext, e.underlineStyle, e.underlineColor]])) };
  });
}
const textOf = (terminal) => Array.from({ length: terminal.buffer.active.length }, (_, y) => terminal.buffer.active.getLine(y).translateToString(true));

function assertSame(a, b, when) {
  for (const name of ['ybase', 'ydisp', 'x', 'y']) assert.equal(normal(a)[name], normal(b)[name], `${name} ${when}`);
  assert.deepEqual(textOf(a), textOf(b), `the text ${when}`);
  assert.equal(a.serializer.serialize(), b.serializer.serialize(), `the snapshot ${when}`);
  assert.deepEqual(cellsOf(a), cellsOf(b), `the cells ${when}`);
}

const PIECES = ['the boat unloads ', '\u2500'.repeat(30), '\u2022 ', '\u6e2f\u53e3', '\u{1f6a2}', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', 'e\u0301', '        ', '\x1b[4C', '\xe9\xff', '',
  '\x1b[31m', '\x1b[38;2;12;200;7m', '\x1b[48;5;120m', '\x1b[0m', '\x1b[1;3m', '\x1b[4:3m\x1b[58;2;9;8;7m', '\x1b[K', '\x1b]8;;https://example.invalid/a\x07link\x1b]8;;\x07'];
const RARE = ['\x1b[3J', '\x1b[2J\x1b[H', '\x1b[2;6r\x1b[6H\n\n\x1b[r', '\x1b[3L', '\x1b[2M', '\x1b[3S', '\x1b[2T', '\x1b[?1049h full screen \r\n\n\n\n\n\n\n\n\n\n\x1b[?1049l', '\x1bM\x1bM', '\x1b[H'];

for (let seed = 1; seed <= 4; seed++) {
  test(`whatever happens, the packed terminal is the same as a plain one (${seed})`, async (t) => {
    const random = seededRandom(seed);
    const pick = (n) => Math.floor(random() * n);
    const packed = open(t, { packed: true });
    const plain = open(t, { packed: false });
    const both = [packed, plain];
    for (let step = 0; step < 220; step++) {
      let text = '';
      for (let i = pick(60); i >= 0; i--) text += PIECES[pick(PIECES.length)].repeat(1 + pick(3)) + (pick(3) ? '\r\n' : '');
      if (!pick(12)) text += RARE[pick(RARE.length)];
      for (const terminal of both) await write(terminal, text);
      if (!pick(3)) pack.work();
      if (!pick(15)) { const [cols, rows] = [30 + pick(80), 3 + pick(14)]; for (const terminal of both) terminal.resize(cols, rows); }
      if (!pick(8)) { const lines = pick(300) - 200; for (const terminal of both) terminal.scrollLines(lines); }
      if (!pick(60)) for (const terminal of both) terminal.clear();
      if (!pick(90)) for (const terminal of both) terminal.reset();
      if (step % 44 === 43) assertSame(packed, plain, `after step ${step}`);
    }
    settle();
    assertSame(packed, plain, 'at the end');
    settle();
    assertSame(packed, plain, 'packed once more');
  });
}

test('a full terminal takes a fraction of the memory, and reading its text does not change that', async (t) => {
  const terminal = open(t, { packed: true, cols: 150, rows: 50, scrollback: 10000 });
  await write(terminal, 'the invented boat unloads its crates\r\n'.repeat(12000));
  settle();
  assert.deepEqual(pack.count(terminal), { lines: 10000, packed: 10000, awake: 0 });
  const blocks = new Set();
  for (let y = 0; y < 10000; y++) blocks.add(normal(terminal).lines.get(y)._block.buffer);
  const taken = [...blocks].reduce((sum, block) => sum + block.byteLength, 0);
  assert.ok(taken < 10000 * 150 * 12 / 20, `${taken} bytes`);

  assert.equal(textOf(terminal)[17], 'the invented boat unloads its crates');
  assert.equal(pack.count(terminal).awake, 0, 'the text was read without unpacking');
  terminal.resize(170, 50);
  assert.equal(pack.count(terminal).awake, 0, 'a wider window costs nothing');
  assert.equal(normal(terminal).lines.get(17).length, 170);
});

test('a full terminal prints into lines that were packed, also when it prints more than is packed meanwhile', async (t) => {
  const pairs = [60, 90].map((cols) => ({ packed: open(t, { packed: true, cols, scrollback: 3000 }), plain: open(t, { packed: false, cols, scrollback: 3000 }) }));
  const text = (n) => Array.from({ length: n }, (_, i) => `\x1b[3${i % 8}m${i} e\u0301 \x1b[4:3m\x1b[58;2;9;8;7mthe boat\x1b[0m unloads`).join('\r\n') + '\r\n';
  const print = async ({ packed, plain }, n) => { for (const terminal of [packed, plain]) await write(terminal, text(n)); };
  await print(pairs[0], 3200);
  settle();
  // At once, so that nothing comes to pack them but the output itself.
  for (const terminal of [pairs[0].packed, pairs[0].plain]) terminal._core.writeSync(text(2000));
  const { lines, packed } = pack.count(pairs[0].packed);
  assert.ok(lines - packed < 700, `${lines - packed} of ${lines} lines have memory of their own`);

  settle();
  for (const pair of [pairs[1], pairs[0], pairs[1]]) await print(pair, 2000);
  for (const { packed, plain } of pairs) assertSame(packed, plain, `at ${packed.cols} columns, one after the other`);
});

test('what was unpacked is packed again, but not the lines in view', async (t) => {
  const terminal = open(t, { packed: true, rows: 10 });
  await write(terminal, 'one line\r\n'.repeat(400));
  settle();
  terminal.serializer.serialize();
  assert.ok(pack.count(terminal).awake > 300, 'the snapshot asks for every cell');
  settle();
  assert.equal(pack.count(terminal).awake, 10, 'the ones just above the screen'); // rows around the view
  assert.equal(pack.count(terminal).packed, pack.count(terminal).lines);
});

test('the search finds a match far up', async (t) => {
  const terminal = open(t, { packed: true });
  const search = new SearchAddon();
  terminal.loadAddon(search);
  await write(terminal, `${'plain\r\n'.repeat(20)}a rare zephyr\r\n${'plain\r\n'.repeat(300)}`);
  settle();
  let selected = null;
  terminal.select = (...at) => { selected = at; }; // a selection needs a page
  terminal.getSelectionPosition = () => undefined;
  terminal.clearSelection = () => {};
  assert.equal(search.findPrevious('zephyr'), true);
  assert.deepEqual(selected, [7, 20, 6]);
});

test('packing comes by itself after output, once, and rests when there is nothing to do', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  settle(); // what an earlier test left
  t.mock.timers.tick(pack.PACK_AFTER_MS);
  const terminal = open(t, { packed: true });
  const parsed = new Promise((done) => terminal.onWriteParsed(done));
  terminal.write('one line\r\n'.repeat(200));
  t.mock.timers.tick(1); // xterm parses in a timer of its own
  await parsed;
  assert.equal(pack.count(terminal).packed, 0);
  t.mock.timers.tick(pack.PACK_AFTER_MS);
  const { lines, packed } = pack.count(terminal);
  assert.equal(packed, lines);
  let more = 0;
  const { set } = normal(terminal).lines;
  normal(terminal).lines.set = function (...args) { more++; return set.apply(this, args); };
  t.mock.timers.tick(60000);
  assert.equal(more, 0);
});

test('with another xterm than expected nothing is packed', () => {
  assert.equal(pack.attach({ _core: {} }), false);
  assert.equal(pack.attach({}), false);
  const lines = { get: () => ({ _cells: [] }), recycle() {} };
  assert.equal(pack.attach({ _core: { _bufferService: { buffers: { normal: { lines } } } } }), false);
});

test('a line with more colors than are kept by their number, and with colors that come back, is the same', async (t) => {
  const packed = open(t, { packed: true, cols: 150 });
  const plain = open(t, { packed: false, cols: 150 });
  const line = (n) => Array.from({ length: 140 }, (_, i) => `\x1b[38;2;${(i * 5 + n) % 90};7;9m\x1b[48;5;${i % (n % 60 + 1)}m${i % 11 ? '' : '\x1b[0m'}x`).join('') + '\x1b[0m\r\n';
  const text = Array.from({ length: 200 }, (_, n) => line(n)).join('');
  await Promise.all([write(packed, text), write(plain, text)]);
  settle();
  assert.ok(pack.count(packed).packed > 150);
  assertSame(packed, plain, 'with many colors');
});
