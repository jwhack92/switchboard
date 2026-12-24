'use strict';
// The text of a terminal for another page (public/terminal-text.js) is the one xterm's own
// addon gives, to the letter but for two faults of that, whatever was printed. And written into
// another terminal it is the same screen. On the real xterm, with invented output.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('../test-support/graphemes');

const { seededRandom } = require('../scripts/bench/data');
const pack = require('../public/scrollback-pack');
const LineEnds = require('../public/line-ends');
const { attach } = require('../public/terminal-text');
const { load } = require('../test-support/source-cut');

function open(t, { cols = 40, rows = 8, scrollback = 300, packed = false, asAddon = false } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  const [own, theirs] = [new SerializeAddon(), new SerializeAddon()];
  terminal.loadAddon(own);
  terminal.loadAddon(theirs);
  if (packed) assert.equal(pack.attach(terminal), true);
  assert.equal(LineEnds.attach(terminal), true);
  assert.equal(attach(own, { asAddon }), true, 'this is the addon it was written for');
  // Never by the way back to the addon: it would hide a fault of its own.
  own._serializeBufferByRange = ((fast) => function (...args) {
    const { warn } = console;
    console.warn = (_text, err) => { throw err; };
    try { return fast.apply(this, args); } finally { console.warn = warn; }
  })(own._serializeBufferByRange);
  t.after(() => terminal.dispose());
  return { terminal, own, theirs };
}
const write = (terminal, data) => new Promise((done) => terminal.write(data, done));

const PIECES = ['the boat unloads ', '\u2500'.repeat(30), '\u2022 ', '\u6e2f\u53e3', '\u{1f6a2}', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', 'e\u0301', '        ', '\x1b[4C', '\xe9\xff', '',
  ...[0, 1, 2, 3, 4, 5, 7, 8, 9, 21, 22, 23, 24, 25, 27, 28, 29, 31, 39, 42, 49, 53, 55, 94, 101, '38;5;7', '38;5;200', '48;5;120', '48;5;9', '38;2;12;200;7', '48;2;0;0;0', '4:3', '4:0', '58;2;9;8;7', '1;3;4'].map((n) => `\x1b[${n}m`),
  '\x1b[K', '\x1b[1K', '\x1b[3X', '\x1b[1"q', '\x1b[0"q', '\x1b]8;;https://example.invalid/a\x07link\x1b]8;;\x07',
  '\t', '\u05e9\u05dc\u05d5\u05dd', '\ud83d', '\udea2', '\u2764\ufe0f', '\u{1f1e9}\u{1f1ea}', '\u200d', '\x1b[4b'];
const RARE = ['\x1b[3J', '\x1b[2J\x1b[H', '\x1b[2;6r\x1b[6H\n\n\x1b[r', '\x1b[3L', '\x1b[2M', '\x1b[3S', '\x1b[2T', '\x1bM\x1bM', '\x1b[H', '\x1b[5;9H', '\x1b[?1049h full screen \r\n\n', '\x1b[?1049l', '\x1b[?2004h\x1b[?1h'];

for (let seed = 1; seed <= 6; seed++) {
  test(`any output gives the text that xterm's addon gives (${seed})`, async (t) => {
    const random = seededRandom(seed);
    const pick = (n) => Math.floor(random() * n);
    const { terminal, own, theirs } = open(t, { packed: seed % 2 === 0, asAddon: true });
    for (let step = 0; step < 150; step++) {
      let text = '';
      for (let i = pick(seed % 3 ? 40 : 8); i >= 0; i--) text += PIECES[pick(PIECES.length)].repeat(1 + pick(3)) + (pick(3) ? '' : '\r\n');
      if (!pick(8)) text += RARE[pick(RARE.length)];
      await write(terminal, text);
      if (!pick(3)) pack.work();
      if (!pick(15)) terminal.resize(pick(9) ? 20 + pick(60) : [2, 500][pick(2)], 2 + pick(15));
      if (!pick(50)) terminal.reset();
      assert.equal(own.serialize(), theirs.serialize(), `after step ${step}`);
    }
  });
}

/** What is written into a new terminal of that width: its lines, those that were broken as one, and the style of each character. */
async function seenIn(t, text, cols, rows = 8) {
  const { terminal } = open(t, { cols, rows });
  await write(terminal, text);
  return terminal;
}
const joined = ({ buffer: { active } }) => {
  let text = '';
  for (let y = 0; y < active.length; y++) text += active.getLine(y).translateToString(true).replaceAll(' ', '');
  return text;
};
const STYLES = ['isBold', 'isDim', 'isItalic', 'isUnderline', 'isInverse', 'isStrikethrough', 'isOverline'];
const styled = ({ buffer: { active } }, y = 0) => Array.from({ length: active.getLine(y).length }, (_, x) => active.getLine(y).getCell(x))
  .filter((cell) => cell.getChars()).map((cell) => [cell.getChars(), ...STYLES.filter((name) => cell[name]())].join(' '));

test('bold stays bold and dim stays dim where only the other one ends', async (t) => {
  const { terminal, own } = open(t);
  await write(terminal, '\x1b[2ma\x1b[22;1mb\x1b[2mc\x1b[22;2md\x1b[1me\x1b[22;1mf\x1b[22mg');
  const before = styled(terminal);
  assert.deepEqual(before, ['a isDim', 'b isBold', 'c isBold isDim', 'd isDim', 'e isBold isDim', 'f isBold', 'g']);
  assert.deepEqual(styled(await seenIn(t, own.serialize(), 40)), before);
});

test('a gap at the edge does not take the last character of the row', async (t) => {
  // The next row begins with the gap, or the other window is as wide as the text before it.
  for (const [cols, style] of [[40, ''], [20, ''], [20, '\x1b[4;7m'], [20, '\x1b[44m']]) {
    const { terminal, own } = open(t);
    await write(terminal, cols === 40 ? `${'x'.repeat(39)}Y.....Z\x1b[1;1H\x1b[2;1H\x1b[5X\x1b[2;7H` : `${style}${'x'.repeat(19)}Y\x1b[3CZ`);
    const other = await seenIn(t, own.serialize(), cols);
    assert.equal(joined(other), joined(terminal), `${cols} columns, ${JSON.stringify(style)}`);
    assert.match(joined(other), /xYZ$/);
  }
});

test('nobody sees a gap: it is not underlined, and what comes after it still is', async (t) => {
  const { terminal, own } = open(t);
  await write(terminal, '\x1b[4;7;9;53ma\x1b[3Cb');
  const other = await seenIn(t, own.serialize(), 40);
  const all = 'isUnderline isInverse isStrikethrough isOverline';
  assert.deepEqual(styled(other), [`a ${all}`, ' ', ' ', ' ', `b ${all}`]);
  assert.equal(other.buffer.active.cursorX, 5);
});

test('an emoji takes two cells here too, as in a page', async (t) => {
  const { terminal } = open(t);
  await write(terminal, '\u{1f6a2}');
  assert.equal(terminal.buffer.active.cursorX, 2);
});

test('whatever was printed, no character is missing in a window of any width', async (t) => {
  // As a page hands it on: what the addon writes where a line goes on fits only a window of the same width.
  const { textToHandOver } = load(require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/session-snapshot.js'), 'utf8'), { file: 'public/session-snapshot.js', globals: { console, window: { api: {} } } });
  const random = seededRandom(11);
  const pick = (n) => Math.floor(random() * n);
  const printed = PIECES.filter((piece) => !/[\ud83d\udea2]$|\u200d$/.test(piece)); // half a character has nowhere to go
  for (let n = 0; n < 150; n++) {
    const { terminal, own } = open(t, { cols: [20, 40, 80][pick(3)], scrollback: 500 });
    let text = '';
    for (let i = 5 + pick(100); i > 0; i--) text += printed[pick(printed.length)].repeat(1 + pick(2)) + (pick(4) ? '' : '\r\n');
    await write(terminal, text);
    for (const cols of [terminal.cols, 33, 60]) assert.equal(joined(await seenIn(t, textToHandOver({ terminal, serializeAddon: own }), cols)), joined(terminal), `screen ${n} in ${cols} columns`);
  }
});

test('a packed line does not get its cells back for good', async (t) => {
  const { terminal, own } = open(t, { packed: true });
  await write(terminal, 'one line of the harbor log\r\n'.repeat(250));
  for (let i = 0; i < 5; i++) pack.work();
  const before = pack.count(terminal);
  assert.ok(before.packed > 200);
  own.serialize();
  assert.deepEqual(pack.count(terminal), before);
});

test('another addon or another xterm is left to do it as before', (t) => {
  assert.equal(attach(undefined), false);
  assert.equal(attach({}), false);
  const addon = { _serializeBufferByRange: (...args) => ['theirs', ...args] };
  assert.equal(attach(addon), true);
  assert.deepEqual(addon._serializeBufferByRange({ rows: 3 }, { _buffer: {} }, { start: 0, end: 2 }, false), ['theirs', { rows: 3 }, { _buffer: {} }, { start: 0, end: 2 }, false]);
  const lines = { length: 3, get: (y) => (y === 2 ? { _data: new Uint32Array(3) } : null) };
  const warn = t.mock.method(console, 'warn', () => {});
  assert.equal(addon._serializeBufferByRange({ rows: 3, _core: { _inputHandler: { _curAttrData: {} } } }, { _buffer: { lines } }, { start: 0, end: 2 }, false)[0], 'theirs');
  assert.equal(warn.mock.callCount(), 1);
});
