'use strict';
// A terminal nobody sees is written to rarely. Here on the real xterm: whoever
// reads or shows it gets the newest state, and no line is lost, doubled or out
// of order. When it is written to is in terminal-flush.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');

const { cut, load, peek } = require('../test-support/source-cut');

const MANAGER = 'public/terminal-manager.js';
const START = '\x1b[?2026h';
const END = '\x1b[?2026l';

/** Timers and frames never come by themselves: what is read was not written by one of them. */
function page() {
  let receive = null;
  const openSessions = new Map();
  const context = load(
    cut(MANAGER, '// --- Terminal write buffering ---', '// --- Raw output recorder')
      + cut(MANAGER, 'function windowIsHidden() {', '// --- Terminal lifecycle helpers ---')
      + cut('public/app.js', 'window.api.onTerminalData(', "// A session's id can change under us")
      + cut('public/app.js', 'function setActiveSession(id) {', '  // A session and a task log are two modes') + '}\n'
      + cut('public/ctx-handoff.js', 'function handoffScreenRead(id) {', 'function handoffScreenRows(id) {'),
    { file: MANAGER, globals: {
      openSessions, activeSessionId: null, gridViewActive: false, gridCards: new Map(),
      document: { hidden: false, addEventListener() {}, querySelectorAll: () => [] },
      sessionStorage: { setItem() {}, removeItem() {} },
      isAtBottom: () => true, scheduleSettledRepaint() {}, recordRaw() {}, noteOutputForCheck() {},
      setTimeout: () => 1, clearTimeout() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
      window: { api: { onTerminalData: (fn) => { receive = fn; } }, _openSessions: openSessions },
    } },
  );
  return {
    context,
    open(id) {
      const terminal = new Terminal({ cols: 100, rows: 10, scrollback: 10000, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
      openSessions.set(id, { terminal });
      return terminal;
    },
    receive: (id, data) => receive(id, data),
    waiting: (id) => peek(context, 'terminalWriteBuffers').get(id)?.size || 0,
    screen: (id) => [...context.handoffScreenRead(id).rows].filter(Boolean),
  };
}

const allLines = (terminal) => {
  const { active } = terminal.buffer;
  return Array.from({ length: active.length }, (_, i) => active.getLine(i).translateToString(true));
};
const settled = (terminal) => new Promise((done) => terminal.write('', done));

test('the hand-off and the prompt check read the newest screen of a terminal nobody sees', () => {
  const p = page();
  p.open('s');
  p.receive('s', 'Working\r\n');
  assert.ok(p.waiting('s') > 0, 'it waits for its timer');
  assert.deepEqual(p.screen('s'), ['Working']);
  p.receive('s', 'Do you want to go on?');
  assert.deepEqual(p.screen('s'), ['Working', 'Do you want to go on?']);
  assert.equal(p.waiting('s'), 0);
});

test('half a synchronized frame is not read: the screen before it stands until the rest is there', () => {
  const p = page();
  p.open('s');
  p.receive('s', 'before');
  p.screen('s');
  p.receive('s', `${START}\r\x1b[Khalf `);
  assert.equal(p.context.catchUpTerminal('s'), false);
  assert.deepEqual(p.screen('s'), ['before']);
  p.receive('s', `whole${END}`);
  assert.equal(p.context.catchUpTerminal('s'), true);
  assert.deepEqual(p.screen('s'), ['half whole']);
});

test('while xterm is still busy with an earlier write the terminal is not said to be up to date', async () => {
  const p = page();
  const terminal = p.open('s');
  p.receive('s', 'first');
  p.context.flushTerminalBuffer('s'); // queued in xterm, which takes a task of its own
  assert.equal(p.context.catchUpTerminal('s'), false);
  p.receive('s', ' second');
  assert.equal(p.context.catchUpTerminal('s'), false);
  await settled(terminal);
  assert.equal(p.context.catchUpTerminal('s'), true);
  assert.deepEqual(p.screen('s'), ['first second']);
});

test('a session that is shown has all its output the moment it is shown', () => {
  const p = page();
  const terminal = p.open('s');
  p.receive('s', 'printed behind another one');
  p.context.setActiveSession('s');
  assert.equal(allLines(terminal)[0], 'printed behind another one');
});

test('a session no window has open, and one without output, are no error', () => {
  const p = page();
  assert.equal(p.context.catchUpTerminal('nobody'), true);
  assert.equal(p.context.handoffScreenRead('nobody'), null);
  p.open('s');
  assert.equal(p.context.catchUpTerminal('s'), true);
});

test('every line is there once and in order, however often the terminal is shown, hidden and read meanwhile', async () => {
  const p = page();
  const terminal = p.open('s');
  // 9000 lines with colors and characters of two code units, cut anywhere.
  let text = '';
  for (let n = 0; n < 9000; n++) text += `\x1b[3${n % 8}mline ${n}\x1b[0m \u{1F6A2}${n % 50 ? '' : START + 'frame' + END}\r\n`;
  let at = 0;
  for (let i = 0; at < text.length; i++) {
    const size = [1, 7, 900, 4096, 65536][i * 7 % 5];
    p.receive('s', text.slice(at, at + size));
    at += size;
    if (i % 11 === 3) p.context.setActiveSession('s');
    if (i % 11 === 7) p.context.setActiveSession(null);
    if (i % 13 === 5) p.context.handoffScreenRead('s');
    if (i % 17 === 9) await settled(terminal);
    if (i % 19 === 2) { p.context.document.hidden = !p.context.document.hidden; p.context.onWindowVisibilityChange(); }
  }
  p.context.flushTerminalBuffer('s');
  await settled(terminal);
  const plain = new Terminal({ cols: 100, rows: 10, scrollback: 10000, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  plain.write(text);
  await settled(plain);
  const got = allLines(terminal).filter(Boolean);
  assert.equal(got.length, 9000);
  assert.deepEqual(got, allLines(plain).filter(Boolean));
});
