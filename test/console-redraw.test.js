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

// The console of Windows 11 ends each full row with a new line, goes back to its last column by
// the number of the row, and prints that character and the rest from there. It counts the rows it
// has itself: until it draws again, those are the ones from before the new size.
const full = (n, width) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, width - 1) + '>';
const longLine = (n, width) => `${full(n, width)}the end of line ${n}`;
/** A long line as this console prints it in its last row, with `tail` behind it. */
const printed = (n, [cols, rows], tail = '\r\n', color = '') => `${full(n, cols)}\r\n${color}\x1b[${rows - 1};${cols}H>the end of line ${n}${tail}`;
const nothing = (rows) => `\x1b[?25l\x1b[2J\x1b[m\x1b[H${Array(rows).fill('').join('\r\n')}\x1b[H\x1b[?25h`;
const bareOf = (rows) => rows.join('').replace(/\s/g, '');

test('a long line printed before the console has the new size: its end goes on where the line is, and no row is written over', async (t) => {
  for (const [what, size] of Object.entries({ taller: [60, 14], 'taller and wider': [75, 14], wider: [90, 8], 'taller and narrower': [35, 14], narrower: [35, 8], 'less tall': [60, 6] })) {
    const terminal = open(t);
    await write(terminal, `${lines(1, 30).join('\r\n')}\r\n`);
    terminal.resize(...size);
    const talk = Array.from({ length: 24 }, (_, i) => (i % 3 ? `line ${31 + i} of the talk` : longLine(31 + i, 60)));
    await write(terminal, talk.map((_, i) => (i % 3 ? `${talk[i]}\r\n` : printed(31 + i, [60, 8], '\r\n', i % 2 ? '\x1b[1m' : ''))).join(''));
    assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 30), ...talk]), what);
  }
});

test('the new size comes just between a full row and the way back to its end: no character is another one', async (t) => {
  const parts = ['\x1b[m', '\r', '\n', '\x1b[1m', '\x1b[7;60H'];
  for (const sizes of [[[35, 8]], [[35, 14]], [[75, 14]], [[60, 6]], [[35, 8], [75, 14]], [[75, 6], [35, 8], [20, 14]]]) for (const last of ['>', ' ']) for (const count of [0, 1, 2, 3, 4, 5]) {
    const [first, then] = [parts.slice(0, count).join(''), parts.slice(count).join('')];
    const terminal = open(t);
    await write(terminal, `${lines(1, 30).join('\r\n')}\r\n${full(31, 60).slice(0, -1)}${last}${first}`);
    for (const size of sizes) terminal.resize(...size);
    await write(terminal, `${then}${last}the end of line 31\r\n${printed(32, [60, 8])}`);
    assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 30), `${full(31, 60).slice(0, -1)}${last}the end of line 31`, longLine(32, 60)]), `${sizes.join(' and ')} ${last} ${count}`);
  }
});

test('after such lines the drawing of the console is found, and nothing is lost or there twice', async (t) => {
  const terminal = open(t);
  await write(terminal, `${lines(1, 30).join('\r\n')}\r\n`);
  terminal.resize(60, 14);
  const rows = [31, 32, 33, 34].flatMap((n) => [full(n, 60), `the end of line ${n}`]);
  await write(terminal, [31, 32, 33, 34].map((n) => printed(n, [60, 8])).join(''));
  await write(terminal, `\x1b[?25l\x1b[14;1H\n${drawing([...rows.slice(-7), ''], 14).replace('\x1b[?25l', '')}`);
  await write(terminal, lines(35, 50).join('\r\n'));
  assert.deepEqual(textOf(terminal), [...lines(1, 30), ...rows, ...lines(35, 50)]);
});

test('a row the console fills with blanks: the next line begins below it, not further up', async (t) => {
  const talk = [full(30, 60), 'the end of line 30', ...lines(31, 40)];
  const [before, then] = [printed(30, [60, 8]), `${'line 31 of the talk'.padEnd(60)}\x1b[8;1H\n${'line 32 of the tal'.padEnd(60)}\x1b[8;19Hk\x1b[K\r\n${lines(33, 40).join('\r\n')}`];
  for (const isBefore of [true, false]) { // the long line that says how this console does it
    const terminal = open(t);
    await write(terminal, `${lines(1, 29).join('\r\n')}\r\n${isBefore ? before : ''}`);
    terminal.resize(60, 14);
    await write(terminal, `${isBefore ? '' : before}${then}`);
    assert.deepEqual(textOf(terminal).map((row) => row.trimEnd()), [...lines(1, 29), ...talk]);
  }
});

test('the end of a row that it filled with blanks is printed again, and is one short: the next line begins below it too', async (t) => {
  for (const size of [[60, 14], [100, 14], [90, 11]]) {
    const terminal = open(t);
    await write(terminal, `${lines(1, 29).join('\r\n')}\r\n${printed(30, [60, 8])}`);
    terminal.resize(...size);
    // "line 31 of the" and blanks, back to column 54, five characters more, and to the beginning of the same row.
    await write(terminal, `${lines(31, 33).join('\r\n')}\r\n\x1b[?25l${'line 34 of the'.padEnd(60)}\x1b[8;54H\x1b[?25h talk\x1b[8;1H\n${printed(35, [60, 8])}${lines(36, 40).join('\r\n')}`);
    assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 29), longLine(30, 60), ...lines(31, 34), longLine(35, 60), ...lines(36, 40)]), `${size}`);
    // One short from the beginning, as a row with an emoji.
    const short = 'line 41 of the talk'.padEnd(59, '.');
    terminal.resize(...size.map((n) => n + 3)); // it has the size of before still
    await write(terminal, `\r\n${short}\x1b[8;1H\n${lines(42, 50).join('\r\n')}`);
    assert.deepEqual(textOf(terminal).slice(-10), [short, ...lines(42, 50)]);
  }
});

test('from the last row of a long line the console goes to its beginning, and then down: the next line is not printed over the end', async (t) => {
  // As recorded (seed 505 of --text-kept): that row is one short of full, so the console does not end it with a return.
  for (const cols of [44, 23, 60, 85, 130]) for (const more of [0, 1]) for (const moved of [false, true]) {
    let terminal = open(t, { cols: 60 });
    await write(terminal, lines(1, 12).join('\r\n'));
    const text = `long ${'of crates on the quay '.repeat(20)}`.slice(0, 119 + more * 60);
    const rows = text.match(/.{1,60}/g);
    const printed = rows.map((row, i) => (i ? `\x1b[7;60H${rows[i - 1].at(-1)}${row}` : row)).join('\r\n');
    const down = '\n';
    if (moved) { // to another window, just before the new line
      await write(terminal, `\r\n${printed}\x1b[8;1H`);
      const before = terminal;
      terminal = open(t, { cols });
      await write(terminal, `${lines(1, 12).join('\r\n')}\r\n${text}`);
      ConsoleRedraw.resumeElsewhere(terminal, ConsoleRedraw.stateOf(before));
      await write(terminal, `${down}after it\r\nand that`);
    } else {
      terminal.resize(cols, 8);
      await write(terminal, `\r\n${printed}\x1b[8;1H${down}after it\r\nand that`);
    }
    const { normal } = terminal.buffer;
    let all = '';
    for (let y = 0; y < normal.length; y++) all += (normal.getLine(y).isWrapped ? '' : '\n') + normal.getLine(y).translateToString(true);
    assert.deepEqual(all.trim().split('\n').slice(-3).map((line) => line.trimEnd()), [text.trimEnd(), 'after it', 'and that'], `${cols} columns, ${rows.length} rows${moved ? ', moved' : ''}`);
  }
  // From another row of it the way down leads into the line.
  for (const cols of [44, 23, 85, 130]) {
    const terminal = open(t, { cols: 60 });
    const text = 'crates on the quay '.repeat(20).slice(0, 179);
    const rows = text.match(/.{1,60}/g);
    const printed = rows.map((row, i) => (i ? `\x1b[7;60H${rows[i - 1].at(-1)}${row}` : row)).join('\r\n');
    await write(terminal, lines(1, 12).join('\r\n'));
    terminal.resize(cols, 8);
    await write(terminal, `\r\n${printed}\x1b[6;1H\nHERE`); // its first row is the sixth
    assert.ok(textOf(terminal).join('').includes(`${text.slice(0, 60)}HERE${text.slice(64)}`.trimEnd()), `${cols} columns, into it`);
  }
});

test('the console draws an empty screen for a size it got before anything was printed: the next size is known all the same', async (t) => {
  const terminal = open(t, { rows: 20 });
  terminal.resize(60, 8);
  await write(terminal, `${nothing(8)}${lines(1, 30).join('\r\n')}\r\n`);
  terminal.resize(60, 14);
  await write(terminal, [31, 32, 33].map((n) => printed(n, [60, 8])).join(''));
  assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 30), ...[31, 32, 33].map((n) => longLine(n, 60))]));
});

test('no drawing is seen for a size: the way back to the end of a row tells that the console has it', async (t) => {
  const terminal = open(t, { rows: 20 });
  terminal.resize(60, 8);
  await write(terminal, `${lines(1, 30).join('\r\n')}\r\n${printed(31, [60, 8])}`);
  terminal.resize(60, 14);
  await write(terminal, `${lines(32, 36).join('\r\n')}\r\n${'line 37 of the talk'.padEnd(60)}\x1b[8;1H\n${lines(38, 40).join('\r\n')}`);
  assert.deepEqual(textOf(terminal).map((row) => row.trimEnd()), [...lines(1, 30), full(31, 60), 'the end of line 31', ...lines(32, 40)]);
});

test('two sizes before the console draws for the first: its rows are the ones of the size it has by then', async (t) => {
  const terminal = open(t);
  await write(terminal, `${lines(1, 30).join('\r\n')}\r\n`);
  terminal.resize(60, 10);
  terminal.resize(60, 16);
  await write(terminal, printed(31, [60, 8]));
  await write(terminal, drawing([...lines(26, 30), full(31, 60), 'the end of line 31', ''], 10));
  await write(terminal, `${lines(32, 33).join('\r\n')}\r\n${[34, 35, 36].map((n) => printed(n, [60, 10])).join('')}`);
  assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 30), longLine(31, 60), ...lines(32, 33), ...[34, 35, 36].map((n) => longLine(n, 60))]));
});

test('the console draws for a size that is not the last, narrower and with fewer rows: what stood beside and below goes', async (t) => {
  const terminal = open(t);
  const long = 'line 33 is longer than the console is wide in between ...';
  await write(terminal, [...lines(1, 32), long, ...lines(34, 40)].join('\r\n'));
  terminal.resize(50, 10);
  terminal.resize(60, 16);
  const first = ['line 32 of the talk'.padEnd(50), `${long}\x1b[K`, ...lines(34, 40).map((row) => `\x1b[44m${row}\x1b[K\x1b[m`)]; // a full row has no erase
  await write(terminal, `\x1b[?25l\x1b[H${first.join('\r\n')}\x1b[?25h\r\n${lines(41, 43).join('\r\n')}`);
  const { active } = terminal.buffer;
  assert.equal(active.getLine(active.baseY + 5).getCell(45).getBgColor(), 4, 'an erase that colors the rest of the row');
  await write(terminal, drawing([...lines(31, 32), long, ...lines(34, 43)], 16));
  await write(terminal, `\r\n${lines(44, 60).join('\r\n')}`);
  assert.deepEqual(textOf(terminal).map((row) => row.trimEnd()), [...lines(1, 32), long, ...lines(34, 60)]);
});

test('a drawing for a wider size than the last: a line that fills the screen here and moves it up while it is printed stays whole', async (t) => {
  const terminal = open(t, { cols: 100 });
  const long = `line 31 ${'of crates on the quay '.repeat(4)}`.trimEnd();
  await write(terminal, lines(1, 30).join('\r\n'));
  terminal.resize(100, 12);
  terminal.resize(40, 8);
  await write(terminal, drawing([...lines(25, 30), long, ...lines(32, 33)], 12)); // the console has printed three more
  assert.equal(textOf(terminal).join('').replace(/\s/g, ''), [...lines(1, 30), long, ...lines(32, 33)].join('').replace(/\s/g, ''));
});

const GULLS = 'the while and boat a nobody unloads gull counts its looks them crates on ';
/** A console that has 100 columns gets others, and the terminal still others before it draws. Twelve long rows stand here. */
async function lateDrawing(t, inConsole, here) {
  const terminal = open(t, { cols: 100, rows: 12 });
  await write(terminal, Array.from({ length: 12 }, (_, i) => `#${1970 + i}:${GULLS.slice(0, 68)}~`).join('\r\n'));
  if (inConsole) terminal.resize(inConsole, 12);
  terminal.resize(here, 12);
  return terminal;
}

test('a late drawing for another width: no old text stands behind a row that was full there', async (t) => {
  // A full row has no erase, and here it ends in the middle of a row.
  const long = `#1978:${GULLS.repeat(3)}~`;
  const wide = `${long.slice(0, 39)}\u6e2f\u53e3${long.slice(39)}`; // no room for the first of them at the edge of 40
  const inColours = (row) => row.replace(/.{1,7}/g, '$&\x1b[1m\x1b[m');
  for (const [name, line, inConsole, here, first = inConsole, as = (row) => row] of [
    ['narrower here', long, 90, 40], ['in colours', long, 90, 40, 90, inColours], ['a wide character at the edge', wide, 90, 40, 88],
    ['full here as well', long, 80, 40], ['wider here', long, 90, 120],
  ]) {
    const terminal = await lateDrawing(t, inConsole, here);
    const rows = [as(line.slice(0, first)), line.slice(first, first + inConsole), `${line.slice(first + inConsole)}\x1b[K`, '#1979:gull\x1b[K'];
    await write(terminal, `\x1b[25l\x1b[H${rows.join('\r\n')}`);
    const now = textOf(terminal).join('').replace(/\s/g, '');
    assert.ok(now.includes(`${line}#1979:gull`.replace(/\s/g, '')), `${name}: ${now}`);
  }
});

test('main has the console draw for a column more: a row filled with blanks leaves nothing of the old one below it', async (t) => {
  const terminal = open(t, { cols: 73, rows: 12 });
  await write(terminal, lines(1, 30).join('\r\n'));
  ConsoleRedraw.expect(terminal, 74, 12);
  ConsoleRedraw.expect(terminal, 73, 12);
  // Windows 11 does that to a row with an emoji. The last blank goes on into the next row here.
  const rows = lines(19, 30).map((row) => (row === 'line 24 of the talk' ? row.padEnd(74) : `${row}\x1b[K`));
  await write(terminal, `\x1b[?25l\x1b[H${rows.join('\r\n')}\x1b[?25h`);
  assert.deepEqual(textOf(terminal).map((row) => row.trimEnd()).filter(Boolean), lines(1, 30));
});

test('after a reload main says two sizes just after the terminal got another one: the console draws for that one last, and its cursor is there', async (t) => {
  // Main has the console draw for a column more and back, and has not heard of the new size by then.
  for (const [cols, rows] of [[61, 13], [90, 13], [61, 7], [70, 13]]) for (const announced of [[[71, 9], [70, 9]], [[70, 9], [71, 9], [70, 9]]]) {
    const terminal = open(t, { cols: 70, rows: 9 });
    const long = longLine(1, 70);
    await write(terminal, `${long}\r\nline 2 of the talk\r\n`);
    terminal.resize(cols, rows);
    for (const size of announced) ConsoleRedraw.expect(terminal, ...size);
    const drawn = (width, height) => {
      const taken = Math.ceil(long.length / width) + 2; // the cursor stands in the row below the two lines
      return `\x1b[?25l\x1b[H${[long, 'line 2 of the talk', ...Array(height - taken + 1).fill('')].map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[${taken};1H\x1b[?25h`;
    };
    for (const size of announced) await write(terminal, drawn(...size));
    await write(terminal, drawn(cols, rows));
    const { cursorX, cursorY } = terminal.buffer.normal;
    assert.deepEqual([cursorX, cursorY], [0, Math.ceil(long.length / cols) + 1], `${cols} x ${rows}, ${announced.length} announced`);
    await write(terminal, 'line 3');
    assert.equal(bareOf(textOf(terminal)), bareOf([long, 'line 2 of the talk', 'line 3']), `${cols} x ${rows}, ${announced.length} announced`);
  }
});

test('what a program prints over a row in part leaves the end of it, also when a new size is due', async (t) => {
  const full = GULLS.repeat(2).slice(0, 90);
  const END = /looks them crate~/;
  for (const [name, inConsole, printed, row] of [
    ['a row that is not full', 90, '\x1b[Hthe gull\r\n', 0],
    ['no new line follows', 90, `\x1b[H${full}`, 2],
    ['a return alone', 90, `\x1b[H${full}\r`, 2],
    ['longer than the row of the console', 90, `\x1b[H${full}the\r\n`, 2],
    ['at a place it went to by its number', 90, `\x1b[H\x1b[1;5H${full.slice(4)}\r\n`, 2],
    ['no drawing', 90, `\x1b[2;1H${full}\r\n`, 3],
    ['no size is due', 0, `\x1b[H\x1b[?25h\x1b[H${full}\r\n`, 2],
  ]) {
    const terminal = await lateDrawing(t, inConsole, 40);
    if (!inConsole) await write(terminal, '\x1b[H\x1b[?25h'); // that was the drawing for it
    await write(terminal, printed);
    terminal.resize(100, 12);
    const { normal } = terminal.buffer;
    assert.match(normal.getLine(normal.baseY + row).translateToString(true), END, name);
  }
});

test('after a crash both sizes are announced before the console draws for the first: the last is still not the one of this terminal', async (t) => {
  // The text comes again every 73 characters: with an old row left in between, the next drawing found another place.
  const long = `line 9 ${'a gull counts its looks on the crates and the boat while nobody unloads. '.repeat(5)}`.slice(0, 340);
  const shown = (width) => [`${long.slice(73)}\x1b[K`, 'line 10 of the talk'.padEnd(width), 'line 11 of the talk\x1b[K', 'line 12\x1b[K', '\x1b[K'];
  const terminal = open(t, { cols: 73, rows: 8 });
  const talk = [...lines(1, 8), long, 'line 10 of the talk', 'line 11 of the talk', 'line 12'];
  await write(terminal, `${talk.join('\r\n')}\r\n`);
  const draw = (width) => `\x1b[?25l\x1b[H${shown(width).join('\r\n')}\x1b[?25h`;
  ConsoleRedraw.expect(terminal, 73, 8);
  ConsoleRedraw.expect(terminal, 74, 8);
  await write(terminal, draw(73));
  await write(terminal, draw(74));
  ConsoleRedraw.expect(terminal, 73, 8);
  await write(terminal, draw(73));
  assert.equal(bareOf(textOf(terminal)), bareOf(talk));
});

test('a program that goes to a row by its number itself: that stays as it is', async (t) => {
  const bothOf = async (then, size = [60, 14], first = '') => {
    const both = [open(t), new Terminal({ cols: 60, rows: 8, scrollback: 400, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } })];
    t.after(() => both[1].dispose());
    for (const terminal of both) { await write(terminal, `${lines(1, 30).join('\r\n')}\r\n${first}`); if (size) terminal.resize(...size); await write(terminal, then); }
    const [ours, plain] = both.map((terminal) => [rowsOf(terminal), terminal.buffer.active.cursorX, terminal.buffer.active.cursorY]);
    assert.deepEqual(ours, plain);
  };
  await bothOf('a row that is not full\r\n\x1b[7;60H>'); // a mark at the edge
  await bothOf(`${full(31, 60)}\r\n\x1b[5;60H>`);         // another row
  await bothOf(`${full(31, 60)}\r\n\x1b[7;50H>`);         // another column
  await bothOf(`\x1b[7;1H${full(31, 60)}\x1b[8;1Hthe last row`); // from the last row but one to the last
  await bothOf(`\x1b[2A\x1b[3;1H${full(31, 60)}\x1b[8;1Hthe last row`);
  await bothOf(`${full(31, 60)}\r\n\x1b7\x1b[3A\x1b[7;60H>\x1b8`);
  await bothOf(`\x1b[?1049h${full(31, 60)}\r\n\x1b[7;60H>`);
  await bothOf(printed(31, [60, 8]), null);
  // The program began at the new size: no drawing comes, and the row that was the last one is one like any other.
  const further = `${lines(31, 34).join('\r\n')}\r\n${full(35, 60)}`;
  await bothOf(`${further}\x1b[8;1Hover it`);
  await bothOf(`${further}\x1b[8;30Hover it`);
  // It drew for the new size on the other screen.
  await bothOf(`\x1b[?1049h\x1b[Hthe other screen\x1b[?1049l${further}\x1b[8;1Hover it`, [60, 14], printed(30, [60, 8]));
});

test('a prompt drawn again by the number of its row, after a move to a window of another size: no line above it is gone', async (t) => {
  // PowerShell does that with each key. The console has the size of the other window still.
  const long = `line 29 ${'of crates on the quay '.repeat(4)}end`; // two rows there, three in 40 columns
  const talk = [...lines(1, 28), long, 'line 30 of the talk'];
  const wanted = [...talk, '> node numbered.js', ...lines(31, 45)].join('').replace(/\s/g, '');
  for (const [name, here, sizes] of [
    ['more rows here', { cols: 50, rows: 14 }, [[60, 8]]], ['fewer rows here', { cols: 40, rows: 6 }, [[60, 8]]],
    ['one drawing for two sizes', { cols: 50, rows: 14 }, [[60, 8], [70, 11], [60, 9]]],
  ]) {
    const before = open(t, { cols: sizes[0][0], rows: sizes[0][1] });
    await write(before, lines(1, 28).join('\r\n'));
    for (const [cols, rows] of sizes.slice(1)) before.resize(cols, rows);
    const [, rows] = sizes.at(-1);
    if (sizes.length > 1) await write(before, drawing(lines(28 - rows + 1, 28), rows));
    await write(before, `\r\n${long}\r\nline 30 of the talk\r\n> n`);

    const after = open(t, here);
    await write(after, [...talk, '> n'].join('\r\n'));
    ConsoleRedraw.resumeElsewhere(after, ConsoleRedraw.stateOf(before));
    await write(after, `\x1b[?25l\x1b[${rows};1H> node\x1b[K\x1b[?25h`);
    await write(after, `\x1b[${rows};1H> node numbered.js\x1b[K\r\n${lines(31, 45).join('\r\n')}`);
    assert.equal(textOf(after).join('').replace(/\s/g, ''), wanted, name);
  }
});

test('a program writes over a line further up before the console has the new size: the wrapped rows between are as long as they were', async (t) => {
  // They were printed at the width of then, and are not wrapped anew: a wider or narrower terminal still has them so.
  const talk = [1, 2, 3].map((n) => `line ${n} ${'of crates on the quay '.repeat(5)}end ${n}`);
  /** As the console of Windows 11 prints a line in the last of its 14 rows. */
  const said = (line, cols) => `${line.match(new RegExp(`.{1,${cols}}`, 'g')).reduce((all, part) => `${all}\r\n\x1b[13;${cols}H${all.at(-1)}${part}`)}\r\n`;
  for (const [cols, others] of [[50, [[90, 14], [120, 14], [90, 20], [70, 17]]], [90, [[50, 14], [60, 11], [70, 20]]]]) {
    const row = 14 - 3 * Math.ceil(talk[0].length / cols) - 1; // of the console, in which the status stands
    for (const size of others) {
      const terminal = open(t, { cols, rows: 14 });
      await write(terminal, `${lines(1, 20).join('\r\n')}\r\n10 % done\r\n${talk.slice(0, 2).map((line) => said(line, cols)).join('')}`);
      terminal.resize(...size);
      await write(terminal, `${said(talk[2], cols)}\x1b[${row};1H20 % done`);
      assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 20), '20 % done', ...talk]), `${cols} columns to ${size}`);
    }
  }
});

test('and back down from there: what comes next goes below the text, not over it', async (t) => {
  const talk = [1, 2].map((n) => `line ${n} ${'of crates on the quay '.repeat(5)}end ${n}`); // of three rows there
  for (const size of [[90, 20], [60, 25], [40, 20], [40, 30]]) {
    const terminal = open(t, { cols: 50, rows: 14 });
    await write(terminal, `${lines(1, 20).join('\r\n')}\r\n10 % done\r\n${talk[0]}\r\n`);
    terminal.resize(...size);
    await write(terminal, `${talk[1].slice(0, 50)}\r\n\x1b[13;50H${talk[1].slice(49, 100)}\r\n\x1b[13;50H${talk[1].slice(99)}\r\n`);
    for (const n of [20, 30]) await write(terminal, `\x1b[7;1H${n} % done\x1b[14;1H`);
    await write(terminal, 'the end');
    assert.equal(bareOf(textOf(terminal)), bareOf([...lines(1, 20), '30 % done', ...talk, 'the end']), `50 columns to ${size}`);
  }
});

test('a size on the way that the console never got: the cursor of a program that draws all again stands where the console says', async (t) => {
  // As recorded on Windows 11: a panel opens beside the terminal, or the window is dragged. The program draws at the
  // new size too, so all comes twice. A draft of two rows; the console names the row of its cursor.
  const long = `> look at ${'the crates on the quay '.repeat(3)}end`;
  for (const [cols, rows] of [[52, 14], [64, 14], [52, 11], [50, 11], [70, 20]]) {
    for (const [name, draft, place] of [['one row', '> look at', '3;10'], ['two rows', long, `4;${long.length - 50 + 1}`]]) {
      const terminal = open(t, { cols: 90, rows: 14 });
      const all = (height, taken) => `\x1b[?25l\x1b[H${['', '-'.repeat(40), draft, '-'.repeat(40), '  status', ...Array(height - 5 - taken).fill('')].map((row) => `${row}\x1b[K`).join('\r\n')}`;
      await write(terminal, `${lines(1, 30).join('\r\n')}\x1b[2J${all(14, 0)}\x1b[3;${draft.length + 1}H\x1b[?25h`);
      terminal.resize(cols, rows);
      terminal.resize(50, 14);
      const taken = draft === long ? 1 : 0;
      for (let i = 0; i < 3; i++) {
        await write(terminal, `${all(14, taken)}\x1b[${place}H\x1b[?25h${i ? '' : '\x1b[2J'}`);
        const { cursorX, cursorY } = terminal.buffer.normal;
        assert.equal(`${cursorY + 1};${cursorX + 1}`, place, `${cols} x ${rows}, ${name}, drawing ${i + 1}`);
      }
    }
  }
});

test('a drawing at the size of this terminal says which one the console has: a row it names after the next size is counted by it', async (t) => {
  // As recorded: the drawing for 70 columns came when the terminal had them, and the next size right after it.
  const long = `line 20 ${'of crates on the quay '.repeat(3)}`.slice(0, 66); // two rows in 60 columns
  const terminal = open(t, { cols: 60, rows: 10 });
  await write(terminal, [...lines(1, 19), long, ...lines(21, 24)].join('\r\n'));
  terminal.resize(70, 8);
  await write(terminal, `${drawing([...lines(17, 19), long, ...lines(21, 24)], 8)}\x1b[?25h`);
  terminal.resize(66, 12);
  await write(terminal, `\r\n${lines(25, 28).join('\r\n')}`); // the last row of the console, not of this terminal
  await write(terminal, `\x1b[8;1Hline 28 of the talk, and more\r\n${lines(29, 34).join('\r\n')}`);
  assert.deepEqual(textOf(terminal), [...lines(1, 19), long, ...lines(21, 27), 'line 28 of the talk, and more', ...lines(29, 34)]);
});

test('rows that a program draws from the top, as many as a size on the way has, say nothing about the console', async (t) => {
  const terminal = open(t, { cols: 60, rows: 14 });
  await write(terminal, lines(1, 30).join('\r\n'));
  terminal.resize(60, 10);
  terminal.resize(60, 12);
  await write(terminal, `\x1b[H${lines(101, 110).map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[?25h\r\n${lines(111, 113).join('\r\n')}\x1b[8;1H`);
  assert.equal(terminal.buffer.normal.cursorY, 7, 'the row as it is named');
});

test('an empty screen with the rows of the new size is the drawing for it: from there on nothing is taken for the old one', async (t) => {
  const both = [open(t), new Terminal({ cols: 60, rows: 8, scrollback: 400, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } })];
  t.after(() => both[1].dispose());
  for (const terminal of both) {
    terminal.resize(60, 14);
    // A bar as wide as the old size, and a program that then goes to the row that was the last one of it.
    await write(terminal, `${nothing(14)}${lines(1, 30).join('\r\n')}\r\n${full(31, 60)}\x1b[8;1Hover it\x1b[14;1H\r\n`);
    await write(terminal, `${lines(40, 60).join('\r\n')}\x1b[H${lines(50, 60).join('\r\n')}\x1b[14;1H\r\n`);
  }
  assert.deepEqual(rowsOf(both[0]), rowsOf(both[1]));
});

test('a full terminal that has no spare line left: a drawing that begins further down leaves no row empty, and what comes then stands in no other row', async (t) => {
  // As with the page after a reload or a crash, whose lines are all packed (scrollback-pack.js). Which of these it hits depends on how many lines are spare.
  const files = ['../public/scrollback-pack', '../public/console-redraw'].map((file) => require.resolve(file));
  const had = files.map((file) => require.cache[file]);
  t.after(() => files.forEach((file, i) => { if (had[i]) require.cache[file] = had[i]; else delete require.cache[file]; }));
  for (let more = 490; more <= 500; more++) {
    for (const file of files) delete require.cache[file];
    const [pack, redraw] = files.map((file) => require(file));
    const terminal = new Terminal({ cols: 60, rows: 5, scrollback: 1000, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
    assert.ok(pack.attach(terminal) && redraw.attach(terminal));
    const print = (from, to) => write(terminal, `${lines(from, to).join('\r\n')}\r\n`);
    await print(1, 1100);
    for (let i = 0; i < 4; i++) pack.work();
    const to = 1100 + more;
    await print(1101, to);
    terminal.resize(60, 10);
    await print(to + 1, to + 6);
    await write(terminal, drawing(lines(to + 5, to + 13), 10));
    await write(terminal, '\r\n');
    assert.deepEqual(textOf(terminal).slice(-40), lines(to - 26, to + 13), `${more} more`);
    // A row that is one with another one gets a later text, and the spare ones go out in reverse order: 25, 24, 23.
    const { lines: rows } = terminal._core.buffer;
    assert.equal(new Set(Array.from({ length: rows.length }, (_, y) => rows.get(y))).size, rows.length, `${more} more: each row is a line of its own`);
    await print(to + 14, to + 73);
    assert.deepEqual(textOf(terminal).slice(-100), lines(to - 26, to + 73), `${more} more, and 60`);
    terminal.dispose();
  }
});
