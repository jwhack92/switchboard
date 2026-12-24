'use strict';
// What was printed for the size of before is read before the terminal gets another one
// (public/terminal-queue.js, safeFit in terminal-manager.js). On the real xterm.

const test = require('node:test');
const assert = require('node:assert/strict');
const { restingTimers } = require('../test-support/quick-timers');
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

const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });
const textOf = ({ buffer: { active } }) => Array.from({ length: active.length }, (_, y) => active.getLine(y).translateToString(true)).join('\n').trimEnd();

test('what is written by who hears that all was read is read too, right after a key', async (t) => {
  const terminal = open(t);
  let times = 0;
  terminal.onWriteParsed(() => {
    if (times++) return;
    terminal._core._writeBuffer.handleUserInput(); // as for a key: xterm then reads the next write at once
    terminal.write('two ');
  });
  terminal.write('one ');
  await pause(20);
  terminal.write('three');
  await pause(20);
  assert.equal(textOf(terminal), 'one two three');
});

test('a handler that answers with a promise is waited for, and nobody is told that something was read when nothing was', async (t) => {
  restingTimers(t, 5000); // xterm's own, for a promise that takes too long
  const terminal = open(t);
  let seen = null;
  terminal.parser.registerOscHandler(99, () => pause(30).then(() => { seen = textOf(terminal); return true; }));
  terminal.write('one \x1b]99;x\x07two ');
  terminal.write('three');
  assert.equal(TerminalQueue.readAll(terminal, Date.now() + 10), false);
  for (let i = 0; i < 200 && !textOf(terminal).endsWith('three'); i++) await pause(20);    // a busy computer takes longer than the handler
  assert.equal(seen, 'one', 'nothing was read past it');
  assert.equal(textOf(terminal), 'one two three');
  let told = 0;
  terminal.onWriteParsed(() => { told++; });
  terminal.write(' four');
  assert.equal(TerminalQueue.readAll(terminal, Infinity), true);
  await pause(20); // the timer of the write
  assert.equal(told, 1);
});

test('an error in a callback or a handler: the size is given, nothing is read twice, and what follows is read', async (t) => {
  const { safeFit } = require('../public/terminal-manager');
  const thrown = [];
  const listeners = process.listeners('uncaughtException');
  process.removeAllListeners('uncaughtException');
  process.on('uncaughtException', (error) => thrown.push(error.message));
  t.after(() => { process.removeAllListeners('uncaughtException'); for (const one of listeners) process.on('uncaughtException', one); });
  const terminal = open(t);
  const entry = entryOf(t, terminal);
  terminal.parser.registerOscHandler(99, () => { throw new Error('the handler'); });
  terminal.write('one\r\n', () => { throw new Error('the callback'); });
  terminal.write('two\x1b]99;x\x07');
  terminal.write('\x1b[0m\r\nthree\r\n');
  safeFit(entry);
  assert.equal(terminal.cols, 76);
  await pause(20);
  terminal.write('four');
  await pause(20);
  assert.equal(textOf(terminal), 'one\ntwo\nthree\nfour');
  assert.deepEqual(thrown, ['the callback', 'the handler'], 'and it is said');
});

test('only a terminal it is attached to is read, and twice is once', (t) => {
  const terminal = new Terminal({ allowProposedApi: true });
  t.after(() => terminal.dispose());
  terminal.write('one');
  assert.equal(TerminalQueue.readAll(terminal, Infinity), false, 'nobody would know that it is being read');
  TerminalQueue.attach(terminal);
  const { _innerWrite } = terminal._core._writeBuffer;
  assert.equal(TerminalQueue.attach(terminal), true);
  assert.equal(terminal._core._writeBuffer._innerWrite, _innerWrite);
  assert.equal(TerminalQueue.readAll(terminal, Infinity), true);
  assert.match(cut('public/task-runner.js', 'function createTaskLogView(', 'function fitTaskLog('), /TerminalQueue\.attach\(terminal\)/, 'a task has a size too');
});

/** The parts of the page that a size goes through, for one terminal. */
function pageOf(entry) {
  const { load } = require('../test-support/source-cut');
  const sessions = new Map([['s', entry]]);
  return load(cut('public/terminal-manager.js', 'function applyFit(', 'function scheduleFitRetry(')
    + cut('public/terminal-manager.js', '// What a running session printed before', '// --- Stale-row repaint ---')
    + cut('public/terminal-manager.js', '// --- Terminal write buffering ---', '// --- Raw output recorder')
    + cut('public/terminal-manager.js', 'function cancelScheduledFlush(', 'function scheduleFlush('), { file: 'public/terminal-manager.js', globals: {
    console, setTimeout, clearTimeout, cancelAnimationFrame() {}, TerminalQueue, openSessions: sessions, activeSessionId: 's', gridViewActive: false,
    isAtBottom: () => true, scheduleSettledRepaint() {}, window: { api: { resizeTerminal() {}, historyIn() {} } },
  } });
}

test('half a synchronized update that the page holds back is read before the new size as well', async (t) => {
  const { peek } = require('../test-support/source-cut');
  const terminal = open(t);
  const entry = { terminal, session: { sessionId: 's' } };
  const page = pageOf(entry);
  peek(page, 'terminalWriteBuffers').set('s', { chunks: [`\x1b[?2026h${PRINTED}`], syncDepth: 1 });
  page.readBeforeSize(entry);
  terminal.resize(76, 27);
  terminal.write('\x1b[?2026l');
  await read(terminal);
  assert.deepEqual(talkOf(terminal), ['#1:~', LONG, '#3:the while~', '#4:~']);
});

test('what came behind the last of the history is read before the terminal gets its own size', async (t) => {
  const terminal = open(t);
  const entry = { terminal, session: { sessionId: 's' }, history: { sized: true, sent: true } };
  const page = pageOf(entry);
  page.safeFit = () => { page.readBeforeSize(entry); terminal.resize(76, 27); };
  const over = new Promise((done) => { page.endHistory(entry, done); });
  terminal.write(PRINTED); // for the size of the history: the console hears of the other one only now
  await over;
  await read(terminal);
  assert.equal(terminal.cols, 76);
  assert.deepEqual(talkOf(terminal), ['#1:~', LONG, '#3:the while~', '#4:~']);
});

test('a fit that reads the size of the history leaves the terminal to that, and main hears of its own size at the end', async (t) => {
  const terminal = open(t);
  const told = [];
  const entry = { terminal, session: { sessionId: 's' }, history: { sizeKey: 7 } };
  const page = pageOf(entry);
  page.window.api.resizeTerminal = (id, cols, rows) => told.push([cols, rows]);
  page.takeHistorySizes(entry);
  terminal.onResize(() => page.tellSize(entry));
  page.safeFit = () => { if (!entry.history?.sized) page.applyFit(entry, { dims: { cols: 100, rows: 30 }, rows: 30, measured: true }); };
  const { peek } = require('../test-support/source-cut');
  peek(page, 'terminalWriteBuffers').set('s', { chunks: ['\x1b[=40;120;7tthe history\r\n'], syncDepth: 0 });
  page.safeFit(); // shown, or its pane has got another size, before the page has read any of it
  assert.deepEqual([terminal.cols, terminal.rows], [120, 40]);
  entry.history.sent = true;
  await new Promise((done) => { page.endHistory(entry, done); });
  assert.deepEqual([terminal.cols, terminal.rows], [100, 30]);
  assert.deepEqual(told, [[100, 30]], 'its console has the size of the history until then');
});

test('a session that is shown while its history comes in keeps the size of that, also when another terminal has one', (t) => {
  const terminal = open(t);
  const entry = { terminal, session: { sessionId: 's' }, history: { sized: true } };
  const page = pageOf(entry);
  page.safeFit = () => {}; // it does nothing then
  page.openSessions.set('other', { terminal: { cols: 90, rows: 30 }, fitted: true });
  page.fitForHistory(entry);
  assert.equal(terminal.cols, 160);
  entry.history = null;
  page.fitForHistory(entry);
  assert.equal(terminal.cols, 90);
});

test('the repair of a display reads before it takes a column away and gives it back', () => {
  const log = [];
  const { load } = require('../test-support/source-cut');
  const { repair } = load(cut('public/terminal-diagnostics.js', '  function repair(', '  // --- Capture ---'), { file: 'public/terminal-diagnostics.js', globals: {
    stillCorrupt: () => true, readBeforeSize: () => log.push('read'),
  } });
  repair({ terminal: { cols: 90, rows: 30, refresh() {}, resize: (cols) => log.push(cols) } }, { aggressive: true });
  assert.deepEqual(log, ['read', 89, 90]);
});
