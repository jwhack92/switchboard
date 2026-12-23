'use strict';
// What was printed for the size of before is read before the terminal gets another one
// (public/terminal-queue.js, safeFit in terminal-manager.js). On the real xterm.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const TerminalQueue = require('../public/terminal-queue');
const LineEnds = require('../public/line-ends');
const ConsoleRedraw = require('../public/console-redraw');
const { cut } = require('../test-support/source-cut');

const LONG = `#2:${'gull counts its looks them crates on the while and boat a nobody unloads '.repeat(4)}~`;
/** As the console of Windows 11 prints a row that is full: a new line, and back to its end by its number. */
const PRINTED = `\x1b[47;1H#1:~\r\n${LONG.slice(0, 160)}\r\n\x1b[46;160H${LONG.slice(159)}\x1b[47;1H\n#3:the while~\r\n#4:~`;

function open(t) {
  const terminal = new Terminal({ cols: 160, rows: 47, scrollback: 400, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  assert.equal(TerminalQueue.attach(terminal), true, 'this is the xterm it was written for');
  LineEnds.attach(terminal);
  ConsoleRedraw.attach(terminal);
  t.after(() => terminal.dispose());
  return terminal;
}

function talkOf({ buffer: { normal } }) {
  let text = '';
  for (let y = 0; y < normal.length; y++) { const line = normal.getLine(y); text += (line.isWrapped ? '' : '\n') + line.translateToString(true); }
  return text.trim().split('\n').filter(Boolean);
}
const read = (terminal) => new Promise((done) => terminal.write('', done));

/** The fit of the app, for a pane of 76 columns and 27 rows. */
function entryOf(t, terminal) {
  const box = { getBoundingClientRect: () => ({ top: 0, bottom: 800 }) };
  const screen = { getBoundingClientRect: () => ({ top: 0, height: 600 }) };
  const { write, resize } = terminal;
  const entry = {
    closed: false, session: { sessionId: 's' },
    fitAddon: { proposeDimensions: () => ({ cols: 76, rows: 27 }), fit() {} },
    terminal: Object.assign(terminal, { write, resize }),
  };
  Object.defineProperty(terminal, 'element', { value: { querySelector: () => screen, closest: () => box } });
  globalThis.TerminalQueue = TerminalQueue;
  globalThis.openSessions = new Map([['s', entry]]);
  t.after(() => { delete globalThis.TerminalQueue; delete globalThis.openSessions; });
  return entry;
}

test('a line that waits to be read when the terminal gets narrower stays whole', async (t) => {
  const { safeFit } = require('../public/terminal-manager');
  const terminal = open(t);
  const entry = entryOf(t, terminal);
  terminal.write(PRINTED);
  safeFit(entry);
  assert.equal(terminal.cols, 76);
  await read(terminal);
  assert.deepEqual(talkOf(terminal), ['#1:~', LONG, '#3:the while~', '#4:~']);
});

test('a size that comes out of the text itself reads nothing twice', async (t) => {
  const { safeFit } = require('../public/terminal-manager');
  const terminal = open(t);
  const entry = entryOf(t, terminal);
  terminal.write('one\r\n', () => safeFit(entry)); // as when the last of its history is in
  terminal.write('two\r\n');
  terminal.parser.registerCsiHandler({ prefix: '=', final: 'z' }, () => { assert.equal(TerminalQueue.isReading(terminal), true); return TerminalQueue.readAll(terminal, Infinity) || true; });
  terminal.write('three\x1b[=z\r\nfour');
  await read(terminal);
  assert.equal(terminal.cols, 76);
  assert.deepEqual(talkOf(terminal), ['one', 'two', 'three', 'four']);
});

test('what has more to read than there is time for gets its size all the same', (t) => {
  const terminal = open(t);
  for (let i = 0; i < 50; i++) terminal.write('a line of the harbor\r\n'.repeat(4000));
  assert.equal(TerminalQueue.readAll(terminal, Date.now() + 1), false);
  assert.equal(TerminalQueue.readAll(terminal, Infinity), true);
  assert.equal(TerminalQueue.readAll({}, Infinity), false, 'another xterm');
});

test('also before the console alone gets another size, and what the page still holds back', () => {
  assert.match(cut('public/session-snapshot.js', 'window.api.onConsoleSize', 'ReplacedScreen.expect('), /readBeforeSize\(entry\)[\s\S]*ConsoleRedraw\.expect/);
  const body = cut('public/terminal-manager.js', 'function readBeforeSize(', '// --- Raw output recorder');
  assert.ok(body.indexOf('flushTerminalBuffer') < body.indexOf('readAll') && body.indexOf('isReading') < body.indexOf('flushTerminalBuffer'));
});
