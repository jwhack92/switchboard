'use strict';
// The console of Windows 10 draws the other screen of a program over the lines that stand
// here, and on the way back only as many of them as it has rows by then
// (public/replaced-screen.js). On the real xterm, with drawings like that console's.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('../test-support/graphemes');
const ScrollbackPack = require('../public/scrollback-pack');
const LineEnds = require('../public/line-ends');
const TerminalText = require('../public/terminal-text');
const TerminalCarry = require('../public/terminal-carry');
const ConsoleRedraw = require('../public/console-redraw');
const ReplacedScreen = require('../public/replaced-screen');

const entryOf = (terminal) => ({ terminal, serializeAddon: terminal.addon, ptyTitle: '', outputMark: 7, history: {} });
const write = (terminal, data) => new Promise((done) => terminal.write(data, done));
const textOf = ({ buffer: { normal } }) => Array.from({ length: normal.length }, (_, y) => normal.getLine(y).translateToString(true)).join('\n').trimEnd().split('\n');
function open(t, { cols = 60, rows = 10 } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback: 400, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  terminal.addon = new SerializeAddon();
  terminal.loadAddon(terminal.addon);
  TerminalText.attach(terminal.addon);
  assert.equal(ScrollbackPack.attach(terminal), true);
  LineEnds.attach(terminal);
  assert.equal(ReplacedScreen.attach(terminal), true, 'this is the xterm it was written for');
  assert.equal(ConsoleRedraw.attach(terminal), true);
  t.after(() => terminal.dispose());
  return terminal;
}
const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i} of the talk`);
/** As that console draws: its ESC[25l has no question mark. */
const drawing = (rows, height) => `\x1b[25l\x1b[H${[...rows, ...Array(height - rows.length).fill('')].map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[${rows.length || 1};${(rows.at(-1) || '').length + 1}H\x1b[?25h`;
const page = (n) => Array.from({ length: n }, (_, i) => `page row ${i + 1} of a book`);
/** A program goes to the other screen and fills it. */
const leave = async (terminal) => { await write(terminal, drawing([], terminal.rows)); await write(terminal, drawing(page(terminal.rows), terminal.rows)); };
const resize = async (terminal, cols, rows, drawn = page(rows)) => { terminal.resize(cols, rows); await write(terminal, drawing(drawn, rows)); };
const numbers = (terminal) => textOf(terminal).filter((row) => row.startsWith('line '));

/** session-snapshot.js in a page that shows these terminals. */
function pageWith(entries, api = {}) {
  const globals = {
    window: { api: { onHistoryRows: (does) => { api.give = does; }, ...api } }, openSessions: new Map(entries), flushTerminalBuffer() {}, readBeforeSize() {}, writeInPieces: (terminal, text, then) => terminal.write(text, then),
    takeOldSize: ({ terminal }, cols, rows) => terminal.resize(cols, rows), TerminalCarry, ConsoleRedraw, ReplacedScreen,
  };
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'session-snapshot.js'), 'utf8');
  return { api, ...new Function(...Object.keys(globals), `${source}\nreturn { snapshotSession, toHandOver };`)(...Object.values(globals)) };
}
/** The terminal in another page, by way of the messages between the processes, which copy it. */
async function handOn(t, terminal, { cols, rows, ...more } = {}) {
  const taken = structuredClone(await pageWith([['s', entryOf(terminal)]]).snapshotSession('s', pageWith([]).toHandOver));
  const next = open(t, { cols, rows });
  pageWith([['s', { ...entryOf(next), ...more }]]).api.give('s', { ...taken.rows, moved: !!more.fitted });
  await write(next, taken.text);
  return next;
}

test('a lower terminal while a program is on the other screen: every line is there on the way back, once', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await leave(terminal);
  await resize(terminal, 60, 6);
  await write(terminal, drawing(lines(25, 30), 6));
  await write(terminal, `\r\n${lines(31, 33).join('\r\n')}`);
  assert.deepEqual(numbers(terminal), lines(1, 33));
});

test('a narrower one, from the beginning of a line and from its middle', async (t) => {
  const long = (n) => `line ${n} ${'of crates on the quay '.repeat(4)}end ${n}`; // three rows in the narrower one
  const talk = Array.from({ length: 12 }, (_, i) => long(i + 1));
  for (const height of [9, 8]) {
    const terminal = open(t, { cols: 120 });
    await write(terminal, talk.join('\r\n'));
    await leave(terminal);
    await resize(terminal, 50, height);
    await write(terminal, drawing(talk.flatMap((line) => line.match(/.{1,50}/g)).slice(-height), height));
    const bare = textOf(terminal).join('').replace(/\s/g, '');
    for (const line of talk) assert.equal(bare.split(line.replace(/\s/g, '')).length - 1, 1, `${height} rows: ${line}`);
    const { normal } = terminal.buffer;
    assert.equal(normal.getLine(normal.baseY).isWrapped, height === 8, 'the first row on screen goes on with the line above it');
  }
});

test('a shell that prints its prompt right after the way back', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await leave(terminal);
  await resize(terminal, 60, 6);
  await write(terminal, drawing([...lines(26, 30), 'C:\\crates\\on the quay>'], 6));
  assert.deepEqual(numbers(terminal), lines(1, 30));
});

test('other text that begins like the last line of a cleared screen does not bring its rows back', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await write(terminal, drawing([], 10));
  await write(terminal, 'something else, in the place of it');
  await resize(terminal, 60, 6, ['line 30 of the talk', 'goes on with what the program says now', 'and with some more of it']);
  assert.deepEqual(numbers(terminal), [...lines(1, 20), 'line 30 of the talk']);
});

test('all of it is back, and a new size comes later: no line is there twice', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await leave(terminal);
  await write(terminal, drawing(lines(21, 30), 10));
  terminal.resize(60, 6);
  await write(terminal, drawing(lines(25, 30), 6));
  assert.deepEqual(numbers(terminal), lines(1, 30));
});

test('all of it is back, and the history is cleared: a new size does not bring it back', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await leave(terminal);
  await write(terminal, drawing(lines(21, 30), 10));
  terminal.resize(60, 6);
  await write(terminal, '\x1b[3J');
  await write(terminal, drawing(lines(25, 30), 6));
  assert.deepEqual(numbers(terminal), lines(25, 30));
});

test('a shell clears its screen and prints its prompt again: a new size does not bring the rows back', async (t) => {
  const terminal = open(t);
  const prompt = 'C:\\crates\\on the quay>';
  await write(terminal, `${lines(1, 30).join('\r\n')}\r\n${prompt}`);
  await write(terminal, drawing([], 10));
  await write(terminal, prompt);
  await resize(terminal, 60, 6, [prompt]);
  assert.deepEqual(numbers(terminal), lines(1, 21));
});

test('the end of a cleared screen is printed again at the same size: the rest is not brought back', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await leave(terminal);
  await write(terminal, drawing(lines(27, 30), 10));
  assert.deepEqual(numbers(terminal), [...lines(1, 20), ...lines(27, 30)]);
});

test('main gives the console a column more and takes it back, so that the program draws again: every line is there, once', async (t) => {
  const wide = (cols) => Array.from({ length: 10 }, (_, i) => `~${i}`.padEnd(cols, '~')); // full rows: too long here for the column more
  const orders = {
    'a drawing for each size': [drawing(wide(61), 10), 60, drawing(wide(60), 10)],
    'two for each, and a new line in the frame': [drawing(wide(61), 10), drawing(wide(61), 10), 60, drawing(wide(60), 10), drawing(wide(60), 10).replace('\x1b[25l', '\x1b[25l\n')],
    'one for both': [60, drawing(wide(60), 10)],
  };
  for (const [name, steps] of Object.entries(orders)) {
    for (const from of [21, 23]) { // that console can have rows without text below by then
      const terminal = open(t);
      let onSize;
      pageWith([['s', { terminal }]], { onConsoleSize: (does) => { onSize = does; } });
      await write(terminal, lines(1, 30).join('\r\n'));
      await leave(terminal);
      onSize('s', 61, 10);
      for (const step of steps) if (typeof step === 'string') await write(terminal, step); else onSize('s', step, 10);
      await write(terminal, drawing(lines(from, 30), 10));
      await write(terminal, `\r\n${lines(31, 33).join('\r\n')}`);
      assert.deepEqual(numbers(terminal), lines(1, 33), `${name}, back from line ${from} on`);
      assert.equal(terminal.cols, 60);
    }
  }
});

test('a second program after the way back: nothing is remembered of the first screen any more', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 10).join('\r\n'));
  await leave(terminal);
  assert.equal(ReplacedScreen.stateOf(terminal).screens.length, 1);
  await write(terminal, drawing(lines(1, 10), 10));
  assert.equal(ReplacedScreen.stateOf(terminal).screens.length, 0);
  await leave(terminal);
  assert.deepEqual(ReplacedScreen.stateOf(terminal).screens.map((one) => one.isDrawn), [false]);
});

test('a cleared screen is not brought back by other text', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await write(terminal, drawing([], 10));
  await write(terminal, lines(31, 34).join('\r\n'));
  terminal.resize(60, 6);
  await write(terminal, drawing(lines(31, 34), 6));
  assert.deepEqual(numbers(terminal), [...lines(1, 20), ...lines(31, 34)]);
});

test('another page takes the session over meanwhile: it has the lines, with their colours and wide characters', async (t) => {
  const first = open(t);
  await write(first, `${lines(1, 22).join('\r\n')}\r\n\x1b[1;4:3;38;2;9;120;200mline 23\x1b[m of 港口 🚢 café\r\n${lines(24, 30).join('\r\n')}`);
  await leave(first);
  const all = [...lines(1, 22), 'line 23 of 港口 🚢 café', ...lines(24, 30)];
  const same = await handOn(t, await handOn(t, first));
  await resize(same, 60, 6);
  const smaller = await handOn(t, first, { cols: 50, rows: 6, fitted: true }); // as text, and no new size comes after it
  for (const [name, terminal] of Object.entries({ same, smaller })) {
    await write(terminal, drawing(lines(25, 30), 6));
    assert.deepEqual(numbers(terminal), all, name);
    const { normal } = terminal.buffer;
    const y = Array.from({ length: normal.length }, (_, i) => i).find((i) => normal.getLine(i).translateToString(true).startsWith('line 23'));
    const line = normal.getLine(y);
    const cell = line.getCell(0);
    assert.deepEqual([line.getCell(11).getWidth(), line.getCell(16).getChars(), line.getCell(16).getWidth()], [2, '🚢', 2], `${name}: as wide as in a page`);
    assert.deepEqual([cell.isBold() > 0, cell.isFgRGB(), cell.getFgColor(), cell.getUnderlineStyle()], [true, true, 0x0978c8, 3], name);
  }
});

test('it goes to a narrower window, and its console draws on at the width of before for a while: every line is there, once', async (t) => {
  const long = (n) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, 50 + n % 3) + '.'; // two rows in the narrower one
  const talk = Array.from({ length: 30 }, (_, i) => long(i + 1));
  const bare = (rows) => rows.join('').replace(/\s/g, '');
  const narrow = (height) => talk.flatMap((line) => line.match(/.{1,40}/g)).slice(-height);
  const other = (height) => drawing(page(height), height);
  const orders = {
    'back at the old size, then drawn for the new one': [drawing(talk.slice(-10), 10), drawing(narrow(8), 8)],
    'back after the new size': [other(8), drawing(narrow(8), 8)],
    'a page at the old size, one at the new, and back': [other(10), other(8), drawing(narrow(8), 8)],
    'back with the new size itself': [drawing(narrow(8), 8)],
  };
  for (const [name, drawings] of Object.entries(orders)) {
    const first = open(t);
    await write(first, talk.join('\r\n'));
    await leave(first);
    const next = await handOn(t, first, { cols: 40, rows: 8, fitted: true });
    for (const one of drawings) await write(next, one);
    const text = bare(textOf(next));
    for (const line of talk) assert.equal(text.split(bare([line])).length - 1, 1, `${name}: ${line.slice(0, 7)}`);
  }
});

test('another page at the same size: the way back brings all of it, once', async (t) => {
  const first = open(t);
  await write(first, lines(1, 30).join('\r\n'));
  await leave(first);
  const next = await handOn(t, first);
  await write(next, drawing(lines(21, 30), 10));
  await resize(next, 60, 6, lines(25, 30));
  assert.deepEqual(numbers(next), lines(1, 30));
});

test('a console that says when a program goes to the other screen is left alone', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await write(terminal, `\x1b[?1049h${drawing(page(10), 10).replace('[25l', '[?25l')}`);
  terminal.resize(60, 6);
  await write(terminal, '\x1b[?1049l');
  assert.deepEqual(numbers(terminal), lines(1, 30));
  assert.equal(ReplacedScreen.stateOf(terminal).screens.length, 0);
});

test('what is kept on the disk has none of the rows that were drawn over: they can have been cleared on purpose', async (t) => {
  const terminal = open(t);
  await write(terminal, lines(1, 30).join('\r\n'));
  await write(terminal, drawing([], 10));
  let keep;
  const kept = [];
  const { snapshotSession, toHandOver } = pageWith([['s', entryOf(terminal)]], { onKeepScreens: (does) => { keep = does; }, keepScreen: (_token, _id, one) => kept.push(one), screensKept() {} });
  await keep(1, ['s']);
  assert.deepEqual(Object.keys(kept[0]).sort(), ['isHalf', 'mark', 'text']);
  assert.match(kept[0].text, /line 20 of the talk/);
  assert.doesNotMatch(kept[0].text, /line 2[1-9]|line 30/);
  assert.equal((await snapshotSession('s', toHandOver)).rows.replaced.screens.length, 1, 'a move has them');
});

test('two sizes are due: every line is there once, whichever drawing brings the screen back', async (t) => {
  const back = [
    [drawing(lines(25, 30), 6), drawing(lines(25, 30), 12)], // rows without text below: that console has none above its screen
    [drawing(page(6), 6), drawing(lines(25, 30), 12)],
  ];
  for (const [i, [first, second]] of back.entries()) {
    const terminal = open(t);
    await write(terminal, lines(1, 30).join('\r\n'));
    await leave(terminal);
    terminal.resize(60, 6);
    terminal.resize(60, 12);
    await write(terminal, first);
    await write(terminal, second);
    await write(terminal, `\r\n${lines(31, 33).join('\r\n')}`);
    assert.deepEqual(numbers(terminal), lines(1, 33), `order ${i + 1}`);
  }
});

test('a program that shows the very text that stood there: no row of it is lost, none is there twice', async (t) => {
  const long = (from, to) => lines(from, to).map((line) => `${line}, on the quay`);
  const terminal = open(t);
  await write(terminal, long(1, 30).join('\r\n'));
  await write(terminal, drawing([], 10));
  await write(terminal, drawing([...long(21, 29), 'the book'], 10));
  await resize(terminal, 60, 8, [...long(21, 27), 'the book']);
  await write(terminal, drawing(long(23, 30), 8));
  assert.deepEqual(numbers(terminal).slice(-10), long(21, 30));
  assert.equal(numbers(terminal).filter((line) => line.startsWith('line 22 ')).length, 1);
});
