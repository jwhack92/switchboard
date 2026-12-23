'use strict';
// Where the view stands while output comes in and when the size changes. On the
// real xterm: what it does on its own, and what terminal-manager.js adds.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { Terminal } = require('@xterm/xterm');
const { cut, load } = require('../test-support/source-cut');

const MANAGER = 'public/terminal-manager.js';
const page = () => load(
  cut(MANAGER, 'function isAtBottom(terminal) {', '// Fit terminal to container')
    + cut(MANAGER, 'function resizeInPlace(', 'function scheduleFitRetry(')
    + cut(MANAGER, 'function keepView(', '// --- Raw output recorder'),
  { file: MANAGER },
);

const SCROLLBACK = 200;
const open = () => new Terminal({ cols: 40, rows: 10, scrollback: SCROLLBACK, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
const write = (terminal, text) => new Promise((done) => terminal.write(text, done));
const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i}\r\n`).join('');
const topLine = ({ buffer: { active } }) => active.getLine(active.viewportY).translateToString(true);

/** One flush as flushTerminalBuffer does it. meanwhile: what the user does before xterm has parsed it. */
async function flush(terminal, text, meanwhile = () => {}) {
  const settle = page().keepView(terminal);
  const parsed = write(terminal, text);
  meanwhile();
  await parsed;
  settle(true);
}

test('text the user has scrolled up to stays while a full terminal prints on', async () => {
  const terminal = open();
  await write(terminal, lines(1, 500));
  terminal.scrollLines(-100);
  const before = topLine(terminal);
  for (let i = 0; i < 5; i++) await flush(terminal, lines(501 + i * 10, 510 + i * 10));
  assert.equal(topLine(terminal), before);
});

test('scrolling up while output is being parsed is not undone', async () => {
  const terminal = open();
  await write(terminal, lines(1, 100));
  await flush(terminal, lines(101, 110), () => terminal.scrollLines(-20));
  assert.equal(topLine(terminal), 'line 72');
  // And once more from there.
  await flush(terminal, lines(111, 120), () => terminal.scrollLines(-5));
  assert.equal(topLine(terminal), 'line 67');
});

test('at the bottom the view follows, also after the scrollback was cleared under a user who had scrolled up', async () => {
  const terminal = open();
  await write(terminal, lines(1, 100));
  terminal.scrollLines(-50);
  await flush(terminal, '\x1b[2J\x1b[3J\x1b[H');
  await flush(terminal, lines(1, 60));
  assert.equal(terminal.buffer.active.viewportY, terminal.buffer.active.baseY);
});

test('at the bottom nothing is asked to scroll: xterm would draw the whole screen for it', async () => {
  const terminal = open();
  let scrolls = 0;
  const { scrollToBottom } = terminal;
  terminal.scrollToBottom = () => { scrolls++; scrollToBottom.call(terminal); };
  await write(terminal, lines(1, 100));
  for (let i = 0; i < 5; i++) await flush(terminal, `${lines(101 + i, 101 + i)}a status line\r`);
  assert.equal(scrolls, 0);
  assert.equal(terminal.buffer.active.viewportY, terminal.buffer.active.baseY);
  // One who has scrolled up and is at the bottom without having gone there still follows again.
  terminal._core._bufferService.isUserScrolling = true;
  await flush(terminal, lines(200, 220));
  assert.equal(scrolls, 0);
  assert.equal(terminal.buffer.active.viewportY, terminal.buffer.active.baseY);
});

test('the view follows again after a program cleared, out of sight, the text the user had scrolled up to', async () => {
  const terminal = open();
  // In a page xterm moves its scrollbar for this, and does nothing when that stands at the end already.
  terminal.scrollToBottom = () => {};
  await write(terminal, lines(1, 100));
  terminal.scrollLines(-30);
  const settle = page().keepView(terminal);
  await write(terminal, '\x1b[2J\x1b[3J\x1b[Hnew');
  settle(false); // another session is on screen
  for (let i = 0; i < 3; i++) await flush(terminal, lines(200 + i * 10, 209 + i * 10));
  assert.equal(terminal.buffer.active.viewportY, terminal.buffer.active.baseY);
});

test('a reader right above the screen has it drawn after a write, one far above does not', async () => {
  const terminal = open();
  let drawn = 0;
  terminal.refresh = () => { drawn++; };
  await write(terminal, lines(1, 100));
  terminal.scrollLines(-5);
  await flush(terminal, '\x1b[1;1Hchanged\x1b[10;1H\r\n');
  assert.equal(drawn, 1, 'the line went out of the screen into the view');
  terminal.scrollLines(-30);
  await flush(terminal, lines(101, 102));
  assert.equal(drawn, 1);
  await flush(terminal, '\x1b[2J\x1b[3J');
  assert.equal(drawn, 2, 'the text there was cleared');
});

test('a program that clears everything and draws it again leaves the user at the same height', async () => {
  const terminal = open();
  await write(terminal, lines(1, 100));
  terminal.scrollLines(-50);
  const { viewportY } = terminal.buffer.active;
  await flush(terminal, '\x1b[2J\x1b[3J\x1b[H' + lines(1, 100));
  assert.equal(terminal.buffer.active.viewportY, viewportY);
});

test('fewer rows and more again leave the text the user has scrolled up to where it is', async () => {
  const terminal = open();
  await write(terminal, lines(1, 150));
  terminal.scrollLines(-60);
  const before = topLine(terminal);
  const { resizeInPlace } = page();
  for (const [cols, rows] of [[30, 4], [40, 10], [30, 4], [40, 10]]) {
    resizeInPlace(terminal, cols, rows);
    assert.equal(topLine(terminal), before, `${cols} x ${rows}`);
  }
  assert.equal(terminal.markers.length, 0, 'no marker is left behind');
});

test('the redraw xterm puts off for a hidden terminal is done with the resize', () => {
  const order = [];
  const terminal = {
    rows: 10, buffer: { active: { viewportY: 0, baseY: 0 } },
    resize: () => order.push('resize'),
    _core: { _renderService: { _pausedResizeTask: { flush: () => order.push('redraw') } } },
  };
  page().resizeInPlace(terminal, 40, 4);
  assert.deepEqual(order, ['resize', 'redraw']);
  // And xterm still has it under this name; without it a session stands still after the grid.
  const xterm = fs.readFileSync(require.resolve('@xterm/xterm'), 'utf8');
  assert.match(xterm, /_pausedResizeTask\.flush\(\)/);
});
