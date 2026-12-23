'use strict';
// The console of Windows draws its screen again after a new size, and begins at another
// row than the one on top here (public/console-redraw.js). On the real xterm.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const LineEnds = require('../public/line-ends');
const ConsoleRedraw = require('../public/console-redraw');

const write = (terminal, data) => new Promise((done) => terminal.write(data, done));
const rowsOf = ({ buffer: { normal } }) => Array.from({ length: normal.length }, (_, y) => normal.getLine(y).translateToString(true));
const textOf = (terminal) => rowsOf(terminal).join('\n').trimEnd().split('\n');
function open(t, { cols = 60, rows = 8, scrollback = 400 } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  LineEnds.attach(terminal);
  assert.equal(ConsoleRedraw.attach(terminal), true, 'this is the xterm it was written for');
  t.after(() => terminal.dispose());
  return terminal;
}
const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i} of the talk`);
/** As the console draws: every row, the cursor hidden meanwhile. */
const drawing = (rows, height) => `\x1b[?25l\x1b[H${[...rows, ...Array(Math.max(0, height - rows.length)).fill('')].map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[${rows.length};${rows.at(-1).length + 1}H\x1b[?25h`;

test('lines printed between the new size here and the one of the console: none is drawn over', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  terminal.resize(60, 11); // three rows more at the bottom
  await write(terminal, `\r\n${lines(31, 33).join('\r\n')}`); // of 8 rows, in the console: line 26 is on top
  await write(terminal, drawing(lines(26, 33), 11));
  await write(terminal, `\r\n${lines(34, 50).join('\r\n')}`);
  assert.deepEqual(textOf(terminal), lines(1, 50));
});

test('a narrower window: what the console wraps anew and has moved up stays, from the middle of a line too', async (t) => {
  const long = (n) => `line ${n} ${'of crates on the quay '.repeat(5)}end ${n}`;
  const bare = (rows) => rows.join('').replace(/\s/g, '');
  for (const height of [9, 8]) { // three rows a line: from the beginning of one, and from its second row
    const terminal = open(t, { cols: 140 });
    const talk = Array.from({ length: 20 }, (_, i) => long(i + 1));
    await write(terminal, talk.join('\r\n'));
    terminal.resize(50, height);
    await write(terminal, drawing(talk.flatMap((line) => line.match(/.{1,50}/g)).slice(-height), height));
    await write(terminal, '\r\nafter');
    assert.equal(bare(textOf(terminal)), bare([...talk, 'after']), `${height} rows`);
  }
});

test('a console that begins further up: no line is there twice', async (t) => {
  const terminal = open(t, { rows: 11 });
  await write(terminal, lines(1, 30).join('\r\n'));
  terminal.resize(60, 8);
  terminal.resize(60, 12);
  await write(terminal, drawing(lines(19, 30), 12));
  assert.deepEqual(textOf(terminal), lines(1, 30));
  const { normal } = terminal.buffer;
  assert.equal(normal.length, normal.baseY + 12);
});

test('a console that begins further up in text that comes again and again: no row is there twice', async (t) => {
  const terminal = open(t);
  const rows = [...lines(1, 9), ...Array(3).fill('the boat and the crates on the quay'), ...lines(10, 14)];
  await write(terminal, rows.join('\r\n'));
  terminal.resize(60, 7);
  await write(terminal, drawing(rows.slice(-8), 8));
  assert.deepEqual(textOf(terminal), rows);
});

test('lines that a program printed twice on purpose stay, whichever of them the console begins with', async (t) => {
  // The end of the screen is another one by the time it is drawn, as with a line that counts
  // seconds: by its characters alone it goes on a little longer from the first of the two.
  const block = lines(1, 7);
  const terminal = open(t);
  await write(terminal, [...lines(20, 30), ...block, ...block, 'waiting'].join('\r\n'));
  terminal.resize(60, 9);
  await write(terminal, drawing([...block, 'line 9 of the talk'], 9));
  assert.deepEqual(textOf(terminal), [...lines(20, 30), ...block, ...block, 'line 9 of the talk']);
  const same = open(t);
  const talk = [...lines(20, 30), ...Array(24).fill('the same line again'), ...lines(40, 42)];
  await write(same, talk.join('\r\n'));
  same.resize(60, 12);
  await write(same, drawing(talk.slice(-8), 12));
  assert.deepEqual(textOf(same), talk);
});

test('nothing is held back while the drawing comes in, also when it never says that it is over', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  terminal.resize(60, 11);
  await write(terminal, `\r\n${lines(31, 33).join('\r\n')}\x1b[?25l\x1b[Hline 26 of the talk\x1b[K\r\nline 27`);
  const { active } = terminal.buffer;
  assert.deepEqual([0, 1].map((y) => active.getLine(active.baseY + y).translateToString(true).slice(0, 7)), ['line 26', 'line 27']);
  await write(terminal, ` of the talk\x1b[K\r\n${lines(28, 33).join('\x1b[K\r\n')}\x1b[J\r\n${lines(34, 40).join('\r\n')}`);
  assert.deepEqual(textOf(terminal), lines(1, 40));
});

test('it holds when the terminal is full, and leaves a user who has scrolled up at the place', async (t) => {
  const terminal = open(t, { scrollback: 20 });
  await write(terminal, lines(1, 50).join('\r\n'));
  terminal.resize(60, 11);
  await write(terminal, `\r\n${lines(51, 53).join('\r\n')}`);
  await write(terminal, drawing(lines(46, 53), 11));
  assert.deepEqual(textOf(terminal), lines(26, 53));
  const other = open(t);
  await write(other, lines(1, 50).join('\r\n'));
  other.scrollToLine(10);
  other.resize(60, 11);
  await write(other, `\r\n${lines(51, 53).join('\r\n')}${drawing(lines(46, 53), 11)}`);
  assert.equal(other.buffer.normal.viewportY, 10);
  assert.deepEqual(textOf(other), lines(1, 53));
});

test('a blank in the last column and one back, as the console begins a character there: the letter before it stays', async (t) => {
  const terminal = open(t);
  await write(terminal, `${'x'.repeat(58)}u \bn\r\nloads\r\n${'x'.repeat(60)}\bY\r\nab\bc`);
  assert.deepEqual(textOf(terminal), [`${'x'.repeat(58)}un`, 'loads', `${'x'.repeat(58)}Yx`, 'ac']);
});

test('everything stays as it is without a new size, for another text, for one that is there twice, and on the other screen', async (t) => {
  const screenOf = async (first, size, then) => {
    const both = [open(t), new Terminal({ cols: 60, rows: 8, scrollback: 400, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } })];
    for (const terminal of both) { await write(terminal, first); if (size) terminal.resize(...size); await write(terminal, then); }
    const [ours, plain] = both.map((terminal) => [rowsOf(terminal), terminal.buffer.active.type, terminal.buffer.active.baseY, terminal.buffer.active.cursorY]);
    assert.deepEqual(ours, plain);
  };
  const talk = lines(1, 30).join('\r\n');
  await screenOf(talk, null, drawing(lines(26, 30), 8));
  await screenOf(talk, [60, 11], drawing(['another program', 'draws its own screen'], 11));
  await screenOf(talk, [60, 11], drawing([''], 11));
  await screenOf(Array(30).fill('the same line again').join('\r\n'), [60, 11], drawing(Array(5).fill('the same line again'), 11));
  await screenOf(`${talk}\x1b[?1049h`, [60, 11], drawing(lines(26, 30), 11));
  await screenOf('', [60, 11], `\x1b[2J\x1b[H${talk}`);
});
