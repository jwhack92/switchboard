'use strict';
// A terminal that goes to another page as it is (public/terminal-carry.js) is the same there,
// cell by cell, and goes on the same: on the real xterm, with invented output.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('@xterm/addon-unicode-graphemes');

const { seededRandom } = require('../scripts/bench/data');
const pack = require('../public/scrollback-pack');
const terminalText = require('../public/terminal-text');
const lineEnds = require('../public/line-ends');
const carry = require('../public/terminal-carry');

const LINK = 'https://example.invalid/a';
const PIECES = ['the boat unloads ', '\u2500'.repeat(30), '\u2022 ', '\u6e2f\u53e3', '\u{1f6a2}', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', 'e\u0301', '        ', '\x1b[4C', '\xe9\xff', '',
  '\x1b[31m', '\x1b[38;2;12;200;7m', '\x1b[48;5;120m', '\x1b[0m', '\x1b[1;3m', '\x1b[4:3m\x1b[58;2;9;8;7m', '\x1b[K', `\x1b]8;;${LINK}\x07link\x1b]8;;\x07`];
const RARE = ['\x1b[3J', '\x1b[2J\x1b[H', '\x1b[2;6r', '\x1b[r', '\x1b[3L', '\x1b[2M', '\x1b[3S', '\x1b[2T', '\x1b7', '\x1b8', '\x1bM\x1bM', '\x1b[H', '\x1b[?1049h full screen \r\n\n', '\x1b[?1049l', '\x1b[?2004h\x1b[?1h'];

function open(t, { cols = 60, rows = 8, scrollback = 400 } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  const serializeAddon = new SerializeAddon();
  terminal.loadAddon(serializeAddon);
  terminalText.attach(serializeAddon);
  assert.equal(pack.attach(terminal), true);
  assert.equal(lineEnds.attach(terminal), true);
  t.after(() => terminal.dispose());
  return { terminal, serializeAddon };
}
const write = ({ terminal }, data) => new Promise((done) => terminal.write(data, done));
const normal = ({ terminal }) => terminal._core.buffers.normal;
const settle = () => { for (let i = 0; i < 20; i++) pack.work(); };

/** Every cell, and where a link leads instead of its number. */
function stateOf(entry) {
  const { terminal } = entry;
  const buffer = normal(entry);
  const links = terminal._core._oscLinkService;
  return {
    ...Object.fromEntries(['ybase', 'ydisp', 'x', 'y', 'savedX', 'savedY', 'scrollTop', 'scrollBottom'].map((name) => [name, buffer[name]])),
    cols: terminal.cols, rows: terminal.rows, type: terminal.buffer.active.type, modes: { ...terminal.modes },
    lines: Array.from({ length: buffer.lines.length }, (_, i) => {
      const line = buffer.lines.get(i);
      return { length: line.length, isWrapped: !!line.isWrapped, cells: line._data.join(), combined: { ...line._combined },
        extended: Object.entries(line._extendedAttrs).map(([x, one]) => [x, one.ext, one.urlId && links.getLinkData(one.urlId)?.uri]) };
    }),
  };
}

/** By way of the messages between the processes, which copy it. */
async function moved(t, from, options) {
  const { rows, text } = structuredClone(carry.take(from));
  const to = open(t, options);
  to.terminal.resize(rows.cols, rows.rows);
  assert.equal(carry.give(to, rows), true);
  await write(to, text);
  return to;
}

for (let seed = 1; seed <= 4; seed++) {
  test(`whatever was printed, the terminal is the same in the next page and goes on the same (${seed})`, async (t) => {
    const random = seededRandom(seed);
    const pick = (n) => Math.floor(random() * n);
    const print = () => {
      let text = '';
      for (let i = pick(60); i >= 0; i--) text += PIECES[pick(PIECES.length)].repeat(1 + pick(3)) + (pick(3) ? '' : '\r\n');
      return pick(4) ? text : text + RARE[pick(RARE.length)];
    };
    let one = open(t);
    for (let step = 0; step < 60; step++) {
      await write(one, print());
      if (!pick(3)) settle();
      if (!pick(9)) one.terminal.resize(30 + pick(60), 4 + pick(14));
      if (!pick(4)) one.terminal.scrollLines(-pick(200));
      if (pick(3)) continue;
      // The other screen goes as text, which saves the cursor anew.
      const isOther = one.terminal.buffer.active.type === 'alternate';
      const next = await moved(t, one, { cols: 20 + pick(90), rows: 4 + pick(20) });
      const [was, is] = [stateOf(one), stateOf(next)];
      if (isOther) for (const state of [was, is]) state.savedX = state.savedY = 0;
      assert.deepEqual(is, was, `after step ${step}`);
      if (!isOther) {
        const more = print();
        await write(one, more);
        await write(next, more);
        assert.deepEqual(stateOf(next).lines, stateOf(one).lines, `what was printed after step ${step}`);
      }
      one = next;
    }
  });
}

test('the lines stay packed on their way, and a full terminal goes on letting go of its oldest', async (t) => {
  const from = open(t);
  await write(from, Array.from({ length: 1000 }, (_, i) => `line ${i}\r\n`).join(''));
  settle();
  const to = await moved(t, from);
  const { packed, awake } = pack.count(to.terminal);
  assert.ok(packed > 390 && awake === 0, `${packed} packed, ${awake} not`);
  assert.equal(pack.count(from.terminal).awake, 0);
  await write(to, Array.from({ length: 300 }, (_, i) => `line ${1000 + i}\r\n`).join(''));
  const { lines } = normal(to);
  assert.deepEqual(Array.from({ length: 407 }, (_, i) => lines.get(i).translateToString(true)), Array.from({ length: 407 }, (_, i) => `line ${893 + i}`));
});

test('the place one had scrolled to and what was selected are there again', async (t) => {
  const from = open(t);
  await write(from, Array.from({ length: 200 }, (_, i) => `line ${i}\r\n`).join(''));
  from.terminal.scrollLines(-50);
  from.terminal.getSelectionPosition = () => ({ start: { x: 5, y: 150 }, end: { x: 3, y: 152 } }); // it needs a page
  const { rows } = structuredClone(carry.take(from));
  const to = open(t);
  const selected = [];
  to.terminal.select = (...args) => selected.push(args);
  assert.equal(carry.give(to, rows), true);
  assert.deepEqual(selected, [[5, 150, 118]]);
  const { ydisp } = normal(from);
  await write(to, 'more\r\n'.repeat(5));
  assert.equal(normal(to).ydisp, ydisp, 'what is printed does not take one away from there');
});

test('as text, for a narrower window: the lines break there anew, and the rest is as it was', async (t) => {
  const from = open(t, { cols: 60 });
  const long = 'the harbor '.repeat(9).trim(); // 98 characters
  await write(from, `\x1b[31m${long}\x1b[0m\r\n${'short\r\n'.repeat(30)}\x1b[32m> `);
  settle();
  const { rows, text } = structuredClone(carry.take(from));
  const to = open(t, { cols: 40 });
  await write(to, carry.textOf(rows) + text);
  const shown = Array.from({ length: normal(to).lines.length }, (_, i) => normal(to).lines.get(i));
  assert.deepEqual(shown.slice(0, 4).map((line) => line.isWrapped), [false, true, true, false]);
  assert.equal(shown.slice(0, 3).map((line) => line.translateToString(false)).join('').trimEnd(), long);
  assert.equal(shown.at(-1).translateToString(true), '> ');
  assert.equal(shown.filter((line) => line.translateToString(true) === 'short').length, 30);
  assert.equal(to.terminal._core._inputHandler._curAttrData.fg, from.terminal._core._inputHandler._curAttrData.fg);
});

test('only an empty terminal takes one in, and one that is not known is left to go as text', async (t) => {
  const from = open(t);
  await write(from, 'text');
  const { rows } = carry.take(from);
  assert.equal(carry.give(open(t, { cols: 33 }), rows), false, 'of another size');
  const to = open(t);
  await write(to, 'x');
  assert.equal(carry.give(to, rows), false);
  const other = new Terminal({ cols: 60, rows: 8, allowProposedApi: true });
  t.after(() => other.dispose());
  assert.equal(carry.give({ terminal: other }, rows), false, 'nobody looks after its lines');
  assert.equal(carry.take({ terminal: other, serializeAddon: {} }), null);
  assert.equal(carry.take({ terminal: {}, serializeAddon: new SerializeAddon() }), null);
});
