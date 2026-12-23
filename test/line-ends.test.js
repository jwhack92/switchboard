'use strict';
// A terminal that gets narrower and then a little wider keeps the ends of its lines
// (public/line-ends.js), on the real xterm, with and without packed lines.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const pack = require('../public/scrollback-pack');
const LineEnds = require('../public/line-ends');

const write = (terminal, data) => new Promise((done) => terminal.write(data, done));
const textOf = (terminal) => Array.from({ length: terminal.buffer.normal.length }, (_, y) => terminal.buffer.normal.getLine(y).translateToString(true));
function open(t, { packed = false, kept = true, scrollback = 400 } = {}) {
  const terminal = new Terminal({ cols: 150, rows: 8, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  if (packed) pack.attach(terminal);
  if (kept) assert.equal(LineEnds.attach(terminal), true, 'this is the xterm it was written for');
  t.after(() => terminal.dispose());
  return terminal;
}
const LONG = `${'a crate '.repeat(17)}\u6e2f e\u0301 END`;
const print = (terminal) => write(terminal, Array.from({ length: 200 }, (_, i) => `${i} ${LONG}`).join('\r\n'));

for (const packed of [false, true]) {
  test(`the ends of the lines are there after 150, 60, 100 and 150 columns${packed ? ', also of packed lines' : ''}`, async (t) => {
    const terminal = open(t, { packed });
    await print(terminal);
    for (let i = 0; packed && i < 5; i++) pack.work();
    const before = textOf(terminal);
    assert.match(before[0], /END$/);
    for (const [cols, rows] of [[60, 8], [100, 12], [61, 5], [140, 8], [150, 8]]) {
      terminal.resize(cols, rows);
      const now = textOf(terminal);
      assert.deepEqual(now.slice(0, before.length), before, `at ${cols} columns`);
      assert.equal(Object.hasOwn(terminal._core.buffers.normal.lines.get(3), 'resize'), false, 'nothing is left on a line');
    }
  });
}

test('it holds after a reset of the terminal, and while a program is on the other screen', async (t) => {
  const terminal = open(t);
  terminal.reset();
  await print(terminal);
  const before = textOf(terminal);
  await write(terminal, '\x1b[?1049hfull screen');
  terminal.resize(60, 8);
  terminal.resize(100, 8);
  await write(terminal, '\x1b[?1049l');
  assert.deepEqual(textOf(terminal), before);
});

test('an erase of characters behind a row that is just full leaves its last character', async (t) => {
  const terminal = open(t);
  await write(terminal, `${'x'.repeat(149)}Y\x1b[44m\x1b[20X\x1b[0m\r\nnext\x1b[2D\x1b[9X`);
  assert.match(textOf(terminal)[0], /xY$/);
  assert.equal(textOf(terminal)[1], 'ne', 'elsewhere it erases');
});

for (const [what, more] of [['more text', ''], ['an erase to the edge', '\x1b[K'], ['an erase of characters', '\x1b[44m\x1b[50X\x1b[50C\x1b[0m\r\n']]) {
  test(`a terminal that is sized while a line is printed loses nothing of it when ${what} follows`, async (t) => {
    for (const sizes of [[60], [60, 100], [100, 60, 80], [60, 150]]) {
      const terminal = open(t);
      await write(terminal, `${'abcdefghij'.repeat(12)}`);
      for (const cols of sizes) terminal.resize(cols, 8);
      await write(terminal, `${more}KLMNO`);
      assert.equal(textOf(terminal).join('').replace(/\s/g, ''), `${'abcdefghij'.repeat(12)}KLMNO`, `at ${sizes}`);
    }
  });
}

test('sizes in random order, while text is printed and while it is handed to another terminal', async (t) => {
  const { piecesOf, look } = require('../scripts/smoke/numbered');
  const { createRandom } = require('../scripts/random-user/steps');
  const { SerializeAddon } = require('@xterm/addon-serialize');
  const { load } = require('../test-support/source-cut');
  const { textToHandOver } = load(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/session-snapshot.js'), 'utf8'),
    { file: 'public/session-snapshot.js', globals: { console, window: { api: {} } } });
  for (let seed = 1; seed <= 12; seed++) {
    const random = createRandom(seed);
    const between = (low, high) => low + Math.floor(random() * (high - low + 1));
    const [from, to] = [open(t, { packed: seed % 2 === 0, scrollback: 5000 }), open(t, { scrollback: 5000 })];
    const size = (terminal) => terminal.resize(between(40, 170), between(5, 40));
    for (const piece of piecesOf(1, 250)) { await write(from, piece); if (random() < 0.15) size(from); }
    const all = (terminal, what) => { const { first, last, wrong } = look(textOf(terminal).join('\n')); assert.deepEqual([first, last, wrong], [1, 250, ''], `${what}, seed ${seed}`); };
    all(from, 'where it was printed');
    const serializeAddon = new SerializeAddon();
    from.loadAddon(serializeAddon);
    const text = textToHandOver({ terminal: from, serializeAddon });
    for (let at = 0; at < text.length; at += 2000) { await write(to, text.slice(at, at + 2000)); if (random() < 0.2) size(to); }
    all(to, 'where it was handed to');
  }
});

test('a gap nobody wrote in, at the edge of a terminal that is narrower now, costs no character when it is handed on', async (t) => {
  const { SerializeAddon } = require('@xterm/addon-serialize');
  const { load } = require('../test-support/source-cut');
  const { textToHandOver } = load(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/session-snapshot.js'), 'utf8'),
    { file: 'public/session-snapshot.js', globals: { console, window: { api: {} } } });
  // The console of Windows moves the cursor over a gap. The colours change there, or go on.
  const words = Array.from({ length: 14 }, (_, i) => `word${i}+${i * 7}`);
  const line = words.map((word, i) => `\x1b[${['31;44', '4', '7', '38;2;4;7;9', '9;1', '0'][i % 6]}m${word}${i % 2 ? '\x1b[0m' : ''}\x1b[${1 + i % 3}C`).join('');
  for (let cols = 30; cols < 100; cols++) {
    const from = open(t);
    await write(from, `${line}\x1b[0mEND\r\n`.repeat(12) + `${line}\x1b[0m\r\n\x1b[31mone\x1b[0m\x1b[3Ctwo\x1b[5D`);
    from.resize(cols, 8);
    const serializeAddon = new SerializeAddon();
    from.loadAddon(serializeAddon);
    assert.equal(require('../public/terminal-text').attach(serializeAddon), true);
    const text = textToHandOver({ terminal: from, serializeAddon });
    const to = new Terminal({ cols, rows: 8, scrollback: 400, allowProposedApi: true });
    t.after(() => to.dispose());
    await write(to, text);
    const plain = (terminal) => textOf(terminal).join('').replace(/\s/g, '');
    assert.equal(plain(to), plain(from), `${cols} columns`);
    assert.equal(to.buffer.active.cursorX, from.buffer.active.cursorX, `the cursor at ${cols} columns`);
    for (let y = 0; y < to.buffer.active.length; y++) {
      const row = to.buffer.active.getLine(y);
      for (let x = 0; x < cols; x++) {
        const cell = row.getCell(x);
        if (cell.getChars() === ' ') assert.ok(!cell.isUnderline() && !cell.isInverse() && !cell.isStrikethrough(), `a line or a color in the gap at ${x}, ${cols} columns`);
      }
    }
  }
});

test('a line the terminal has become too narrow for is whole again after a reload, in two rows', async (t) => {
  const { SerializeAddon } = require('@xterm/addon-serialize');
  const { load } = require('../test-support/source-cut');
  const { textToHandOver } = load(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/session-snapshot.js'), 'utf8'),
    { file: 'public/session-snapshot.js', globals: { console, window: { api: {} } } });
  const from = open(t);
  from.resize(40, 8);
  await write(from, 'the crates are on the quay\r\nsecond');
  from.resize(15, 8);
  const seen = (terminal) => textOf(terminal).map((row) => row.slice(0, 15).trimEnd()).filter(Boolean);
  assert.deepEqual(seen(from), ['the crates are', 'second']);
  const serializeAddon = new SerializeAddon();
  from.loadAddon(serializeAddon);
  assert.equal(require('../public/terminal-text').attach(serializeAddon), true);
  const to = open(t);
  to.resize(15, 8);
  await write(to, textToHandOver({ terminal: from, serializeAddon }));
  assert.deepEqual(seen(to), ['the crates are', 'on the quay', 'second']);
  assert.equal(to.buffer.normal.getLine(1).isWrapped, true, 'one line, also in a copy');
});

test('what is erased up to the edge does not come back with a wider window', async (t) => {
  const terminal = open(t);
  await write(terminal, `${LONG}\r\n${LONG}\r\n${LONG}`);
  terminal.resize(60, 8);
  await write(terminal, '\x1b[1;1Hnew\x1b[K\x1b[2;1H\x1b[2K\x1b[3;5H\x1b[1K');
  terminal.resize(150, 8);
  const [first, second, third] = textOf(terminal);
  assert.equal(first, 'new');
  assert.equal(second, '');
  assert.match(third, /^ {5}.*END$/, 'only its beginning was erased');
});

test('a row that is printed anew up to the edge has nothing of the old one behind it', async (t) => {
  // The console of Windows wraps its lines anew and draws them, a full row without an erase,
  // and in several pieces when it has colours.
  const old = 'abcdefghij'.repeat(14);
  for (const [how, between, piece] of [['on its own', '', 60], ['with a line end', '\r\n', 60], ['in colours', '\r\n', 7]]) {
    const terminal = open(t);
    await write(terminal, `${old}\r\n${old}\r\nlast`);
    terminal.resize(60, 8);
    const rows = ['A'.repeat(60), `${'B'.repeat(56)}\u6e2f\u6e2f`, 'C'.repeat(20)];
    const drawn = rows.map((row) => row.replace(new RegExp(`.{1,${piece}}`, 'g'), '$&\x1b[1m\x1b[0m'));
    await write(terminal, `\x1b[H${drawn.join(between)}`);
    terminal.resize(150, 8);
    const now = textOf(terminal);
    assert.deepEqual(now.slice(0, 2), rows.slice(0, 2), how);
    assert.equal(now[2], rows[2], `${how}: "last" is written over`);
  }
});

test('a row that is printed over in part keeps its end', async (t) => {
  // A border or a counter at the right edge fills the last column, but the row is the old one.
  for (const [printed, wanted] of [['\x1b[Hnew\x1b[59G!', /^new.*!.*END$/], ['\x1b[60G\u2502', /^a crate.*\u2502.*END$/], ['\x1b[Hnew\x1b[56G12:45', /^new.*12:45.*END$/]]) {
    const terminal = open(t);
    await write(terminal, LONG);
    terminal.resize(60, 8);
    await write(terminal, printed);
    await write(terminal, '\r\n');
    terminal.resize(150, 8);
    assert.match(textOf(terminal)[0], wanted);
  }
});

test('an xterm that looks other than expected is left as it is', () => {
  assert.equal(LineEnds.attach({}), false);
  assert.equal(LineEnds.attach({ _core: { _bufferService: { buffers: { resize() {} } } } }), false);
});
