'use strict';
// public/link-colors.js: the names in a terminal that a click opens are blue, whoever printed
// them. With a real xterm buffer and the real provider of the links; what is on the disk is given.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { attach } = require('../public/link-colors');
const { createFileLinkProvider } = require('../public/terminal-links');

const BLUE = '#7fa6f0';
const rest = (ms = 320) => new Promise((resolve) => setTimeout(resolve, ms));

/** Until these are blue, and no others: how long that takes goes by how busy the computer is. */
async function shows(s, wanted) {
  for (const from = Date.now(); Date.now() - from < 4000 && s.blue().join('|') !== wanted.join('|');) await rest(20);
  assert.deepEqual(s.blue(), wanted);
}

function setup(t, { cols = 100, rows = 8, there = () => true, Observer = null, keepMs } = {}) {
  const terminal = new Terminal({ cols, rows, allowProposedApi: true });
  const asked = [];
  const look = { color: BLUE };
  const provider = createFileLinkProvider(terminal, {
    getSession: () => ({ sessionId: 's' }),
    resolve: async (list) => { asked.push(...list); return list.map((name) => (there(name) ? { filePath: name } : null)); },
  });
  const colors = attach(terminal, { provider, color: () => look.color, element: {}, Observer, keepMs });
  t.after(() => terminal.dispose());
  const decorations = () => [...terminal._core._decorationService.decorations];
  return { terminal, asked, look, colors, decorations,
    write: (text) => new Promise((resolve) => terminal.write(text, resolve)),
    /** What is colored: 'line:text', in the order of the screen. */
    blue: () => decorations().filter((one) => one.options.foregroundColor === look.color)
      .sort((a, b) => a.marker.line - b.marker.line || a.options.x - b.options.x)
      .map(({ marker, options }) => `${marker.line}:${terminal.buffer.active.getLine(marker.line).translateToString(false, options.x, options.x + options.width)}`) };
}

test('a name that a click opens is blue, one that is not there is not, and the text stays as it is', async (t) => {
  const s = setup(t, { there: (name) => ['REPORT.md', 'and/or', './src/app.js:12'].includes(name) });
  await s.write('I updated REPORT.md and gone.md, and/or ./src/app.js:12.');
  assert.deepEqual(s.blue(), [], 'only when main has said that it is there');
  await shows(s, ['0:REPORT.md', '0:and/or', '0:./src/app.js:12']);
  assert.equal(s.terminal.buffer.active.getLine(0).translateToString(true), 'I updated REPORT.md and gone.md, and/or ./src/app.js:12.');
});

test('a name over two rows is blue in both, without the margin', async (t) => {
  const s = setup(t, { cols: 40, there: (name) => name === 'Counts by store.xlsx' });
  await s.write('\u25cf I have now updated the Counts by\r\n  store.xlsx for you.');
  await shows(s, ['0:Counts by', '1:store.xlsx']);
});

test('text that has a color of its own keeps it, white and gray text does not', async (t) => {
  const s = setup(t);
  await s.write(['\x1b[32mgreen.md\x1b[0m', '\x1b[38;2;177;185;249mcode.md\x1b[0m', '\x1b[48;2;34;92;43madded.md\x1b[0m', '\x1b[7mturned.md\x1b[0m',
    '\x1b[38;2;255;255;255mwhite.md\x1b[0m', '\x1b[38;5;246mgray.md\x1b[0m', '\x1b[48;2;55;55;55mmine.md\x1b[0m'].join(' '));
  await shows(s, ['0:white.md', '0:gray.md', '0:mine.md']);
});

test('a row that is written over loses its color at once, and one that comes back has it at once', async (t) => {
  const s = setup(t);
  await s.write('see plan.md');
  await shows(s, ['0:plan.md']);
  await s.write('\r\x1b[2Kwait a moment');
  assert.deepEqual(s.blue(), []);
  assert.equal(s.decorations().length, 0);
  const before = s.asked.length;
  await s.write('\r\x1b[2K\r\n\r\nsee plan.md');
  assert.deepEqual(s.blue(), ['2:plan.md']);
  await rest();
  await shows(s, ['2:plan.md']);
  assert.equal(s.asked.length, before, 'and nobody is asked again');
});

test('a program that never rests has its links after a second', async (t) => {
  const s = setup(t);
  await s.write('see plan.md\r\n');
  const from = Date.now();
  while (!s.blue().length && Date.now() - from < 4000) { await s.write(`\r${Date.now()}`); await rest(40); }
  assert.deepEqual(s.blue(), ['0:plan.md']);
  assert.ok(Date.now() - from >= 700, 'not before');
});

/** Draws a screen again and again, and says how often a color came or went after it was first there. */
async function changes(s, rows, { times = 24, everyMs = 80 } = {}) {
  let was = null;
  let count = 0;
  for (let i = 0; i < times; i++) {
    await s.write(`\x1b[H${rows(i).map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[J`);
    await rest(everyMs);
    const is = s.blue().join('|');
    if (was !== null && is !== was) count++;
    if (was !== null || is) was = is;
  }
  return count;
}

test('what a tool call runs and prints is never blue while it changes, and a click still opens it', async (t) => {
  const s = setup(t, { rows: 20 });
  const rows = (i) => [`${i % 4 < 2 ? '\u25cf' : ' '} Bash(node src/app.js &&`, '      node src/more.js)', '  \u23bf  Running\u2026', '',
    '\u25cf Running 1 shell command\u2026', `  \u23bf  $ node src/step-${i >> 3}.js`, '     node src/next.js', '', '     src/late.js', '',
    '\u25cf Read(notes.md)', '', `* Baking\u2026 (${i}s)`];
  await changes(s, rows);
  assert.deepEqual([s.blue(), s.asked], [[], []]);
  const provider = createFileLinkProvider(s.terminal, { getSession: () => ({ sessionId: 's' }), resolve: async (list) => list.map((name) => ({ filePath: name })) });
  const links = [];
  await provider.provideLinks(1, (list) => links.push(...list));
  assert.deepEqual(links.map((link) => link.text), ['src/app.js']);
});

test('what Claude says is blue between two calls, also a list and a row that is deeper', async (t) => {
  const s = setup(t, { rows: 16 });
  await s.write(['  \u23bf  src/printed.js', '', '\u25cf I changed src/app.js (see below):', '  - src/list.js', '', '      src/deep.js', '', '\u25cf Done (see the end) with plan.md', '', '\u25cf Bash(cat src/no.js)'].join('\r\n'));
  await shows(s, ['2:src/app.js', '3:src/list.js', '5:src/deep.js', '7:plan.md']);
});

test('a row that turns out to be of a tool call loses its color', async (t) => {
  const s = setup(t, { there: (name) => name === 'plan.md' });
  await s.write('\u25cf Reading plan.md');
  await shows(s, ['0:plan.md']);
  await s.write('\r\n  \u23bf  12 lines');
  await shows(s, []);
});

test('a name beside a clock stays blue, and one that becomes longer is another one', async (t) => {
  const s = setup(t, { there: (name) => name === 'plan.md' });
  const count = await changes(s, (i) => [`plan.md is open for ${i}s`, '', `* Baking\u2026 (${i}s)`]);
  assert.equal(count, 0);
  await shows(s, ['0:plan.md']);
  await s.write('\x1b[Hplan.md.bak is open\x1b[K');
  assert.deepEqual(s.blue(), []);
});

test('a row whose paragraph changed while it was asked is asked again, and not taken for one without names', async (t) => {
  const s = setup(t, { cols: 40, rows: 10 });
  let wait = true;
  const long = (sign) => `\x1b[H${sign} These are the words of a long row that\r\n  goes on here with even more of its own\r\n  and then it names a file of src/app.js`;
  await s.write(long('-'));
  // The first answer comes after the first row has changed.
  const { asked } = s;
  const push = asked.push.bind(asked);
  asked.push = (...list) => { if (wait) { wait = false; s.terminal._core.writeSync(long('*')); } return push(...list); };
  await shows(s, ['2:src/app.js']);
});

test('only the rows on screen are asked and marked, also after scrolling', async (t) => {
  const s = setup(t, { rows: 4 });
  await s.write(Array.from({ length: 20 }, (_, i) => `file-${i}.md`).join('\r\n'));
  await shows(s, [16, 17, 18, 19].map((i) => `${i}:file-${i}.md`));
  assert.deepEqual([...new Set(s.asked)].sort(), ['file-16.md', 'file-17.md', 'file-18.md', 'file-19.md']);
  s.terminal.scrollToTop();
  await shows(s, [0, 1, 2, 3].map((i) => `${i}:file-${i}.md`));
  assert.equal(s.decorations().length, 4);
  assert.equal(s.terminal.markers.length, 0, 'none that others would find among theirs');
});

test('rows that a program erases and draws again leave nothing behind, and all of them stay blue', async (t) => {
  const s = setup(t);
  const row = (i) => `one-${i}.md and two-${i}.md`;
  const all = Array.from({ length: 8 }, (_, i) => i);
  await s.write(all.map(row).join('\r\n'));
  const wanted = all.flatMap((i) => [`${i}:one-${i}.md`, `${i}:two-${i}.md`]);
  await shows(s, wanted);
  // As xterm looks for them when it draws.
  const found = () => all.map((line) => [...s.terminal._core._decorationService.getDecorationsAtCell(1, line)].length).join('');
  for (let i = 0; i < 10; i++) {
    await s.write(`\x1b[5;1H\x1b[J${all.slice(4).map(row).join('\r\n')}`);
    await s.write(`\x1b[2J\x1b[H${all.map(row).join('\r\n')}`);
    assert.equal(found(), '11111111');
  }
  assert.deepEqual(s.blue(), wanted);
  assert.equal(s.decorations().length, wanted.length);
});

test('much output is looked at once for a piece of it, not once for each line', async (t) => {
  const s = setup(t);
  await s.write('see plan.md');
  await rest();
  let looks = 0;
  const { getNullCell } = Object.getPrototypeOf(s.terminal.buffer.active);
  t.mock.method(Object.getPrototypeOf(s.terminal.buffer.active), 'getNullCell', function () { looks++; return getNullCell.call(this); });
  await s.write('\r\nfile.md'.repeat(3000));
  assert.ok(looks < 60, `${looks} looks for 3000 lines`);
});

test('a name whose second half comes later is blue in both rows, and the same words elsewhere are not', async (t) => {
  const s = setup(t, { cols: 40, there: (name) => name === 'src/components/button.js' });
  await s.write('\u25cf It is in the file src/components/but');
  await rest();
  assert.deepEqual(s.blue(), []);
  await s.write('\r\n  ton.js for you.');
  await shows(s, ['0:src/components/but', '1:ton.js']);
  await s.write('\r\n\r\nOther words.\r\n  ton.js for you.');
  await shows(s, ['0:src/components/but', '1:ton.js']);
});

test('a file that comes later turns blue without any output, and one that is gone loses it in both rows', async (t) => {
  const files = new Set(['Counts by store.xlsx']);
  const s = setup(t, { cols: 40, keepMs: 1600, there: (name) => files.has(name) });
  await s.write('\u25cf I have now updated the Counts by\r\n  store.xlsx for you.\r\n\r\nlater.md');
  await shows(s, ['0:Counts by', '1:store.xlsx']);
  files.clear();
  files.add('later.md');
  await shows(s, ['3:later.md']);
  const before = s.asked.length;
  await rest(2100);
  assert.equal(s.asked.length, before, 'once more, not for ever');
});

test('a frame beside a name is not blue, and wide characters count as two cells', async (t) => {
  const s = setup(t, { cols: 40, there: (name) => name === 'src/components/button.js' });
  await s.write('\u2502 \u6d4b\u8bd5 is in src/components/but \u2502\r\n\u2502 ton.js                             \u2502');
  await shows(s, ['0:src/components/but', '1:ton.js']);
});

test('the other screen begins without marks, and the usual one has them again', async (t) => {
  const s = setup(t);
  await s.write('see plan.md');
  await rest();
  await s.write('\x1b[?1049h\x1b[Hno names here');
  assert.deepEqual(s.blue(), []);
  await s.write('\x1b[?1049l');
  assert.deepEqual(s.blue(), ['0:plan.md']);
});

test('another theme gives another blue', async (t) => {
  const s = setup(t);
  await s.write('see plan.md');
  await rest();
  s.look.color = '#2a56b8';
  s.colors.look();
  assert.deepEqual(s.blue(), ['0:plan.md']);
  assert.equal(s.decorations().length, 1);
});

test('a terminal that is not on screen asks nothing until it is shown', async (t) => {
  let tell;
  const s = setup(t, { Observer: class { constructor(run) { tell = (isIntersecting) => run([{ isIntersecting }]); } observe() {} disconnect() {} } });
  await s.write('see plan.md');
  await rest();
  assert.deepEqual([s.asked, s.blue()], [[], []]);
  tell(true);
  await shows(s, ['0:plan.md']);
  tell(false);
  const before = s.asked.length;
  await s.write('\r\nand notes.md');
  await rest();
  assert.equal(s.asked.length, before);
});

test('nothing is left behind when the terminal closes while it asks', async (t) => {
  const s = setup(t);
  await s.write('see plan.md');
  await rest(205);
  s.terminal.dispose();
  await rest(60);
  assert.equal(s.decorations().length, 0);
});
