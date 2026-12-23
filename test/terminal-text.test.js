'use strict';
// The text of a terminal for another page (public/terminal-text.js) is the one xterm's own
// addon gives, to the letter, whatever was printed: on the real xterm, with invented output.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('@xterm/addon-unicode-graphemes');

const { seededRandom } = require('../scripts/bench/data');
const pack = require('../public/scrollback-pack');
const { attach } = require('../public/terminal-text');

function open(t, { cols = 40, rows = 8, scrollback = 300, packed = false } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  const [own, theirs] = [new SerializeAddon(), new SerializeAddon()];
  terminal.loadAddon(own);
  terminal.loadAddon(theirs);
  if (packed) assert.equal(pack.attach(terminal), true);
  assert.equal(attach(own), true, 'this is the addon it was written for');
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
  '\x1b[K', '\x1b[1K', '\x1b[3X', '\x1b[1"q', '\x1b[0"q', '\x1b]8;;https://example.invalid/a\x07link\x1b]8;;\x07'];
const RARE = ['\x1b[3J', '\x1b[2J\x1b[H', '\x1b[2;6r\x1b[6H\n\n\x1b[r', '\x1b[3L', '\x1b[2M', '\x1b[3S', '\x1b[2T', '\x1bM\x1bM', '\x1b[H', '\x1b[5;9H', '\x1b[?1049h full screen \r\n\n', '\x1b[?1049l', '\x1b[?2004h\x1b[?1h'];

for (let seed = 1; seed <= 6; seed++) {
  test(`any output gives the text that xterm's addon gives (${seed})`, async (t) => {
    const random = seededRandom(seed);
    const pick = (n) => Math.floor(random() * n);
    const { terminal, own, theirs } = open(t, { packed: seed % 2 === 0 });
    for (let step = 0; step < 150; step++) {
      let text = '';
      for (let i = pick(seed % 3 ? 40 : 8); i >= 0; i--) text += PIECES[pick(PIECES.length)].repeat(1 + pick(3)) + (pick(3) ? '' : '\r\n');
      if (!pick(8)) text += RARE[pick(RARE.length)];
      await write(terminal, text);
      if (!pick(3)) pack.work();
      if (!pick(15)) terminal.resize(20 + pick(60), 3 + pick(14));
      if (!pick(50)) terminal.reset();
      assert.equal(own.serialize(), theirs.serialize(), `after step ${step}`);
    }
  });
}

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
