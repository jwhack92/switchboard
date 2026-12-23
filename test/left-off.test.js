'use strict';
// public/left-off.js: which place "Scroll to where you left off" goes to, and when it is offered.
// Real: the file, and xterm's buffer with its markers.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/xterm');
const { load } = require('../test-support/source-cut');

const SEC = 1000, MIN = 60 * SEC;

function boot({ scrollback = 1000 } = {}) {
  const openSessions = new Map(), heard = {}, h = { now: 1e9, covered: false, timer: null };
  const window = { addEventListener: (type, fn) => { heard[type] = fn; } };
  load(fs.readFileSync(path.join(__dirname, '../public/left-off.js'), 'utf8'), { file: 'public/left-off.js', globals: {
    window, setTimeout: (fn, ms) => { h.timer = { fn, at: h.now + ms }; }, clearTimeout: () => { h.timer = null; }, document: { hasFocus: () => false }, openSessions, isTerminalShown: () => !h.covered,
    isAtBottom: ({ buffer: { active } }) => active.viewportY >= active.baseY, moveView: (terminal, lines) => terminal.scrollLines(lines),
  } });
  const { LeftOff } = window;
  for (const id of ['a', 'b']) openSessions.set(id, { session: { sessionId: id }, closed: false, terminal: new Terminal({ cols: 40, rows: 20, scrollback, allowProposedApi: true }) });
  let n = 0;
  return Object.assign(h, {
    heard, openSessions,
    print: (id, lines) => new Promise((done) => openSessions.get(id).terminal.write(Array.from({ length: lines }, () => `${id} ${++n}\r\n`).join(''), done)),
    raw: (id, text) => new Promise((done) => openSessions.get(id).terminal.write(text, done)),
    show(id) { LeftOff.screenChanged(id, h.now); return h; },
    touch() { LeftOff.touched(h.now); return h; },
    after(ms) { h.now += ms; if (h.timer?.at <= h.now) { const { fn } = h.timer; h.timer = null; fn(); } return h; },
    away() { LeftOff.wentAway(h.now); return h; },
    back() { LeftOff.cameBack(h.now); return h; },
    item: (id) => LeftOff.item(openSessions.get(id)),
    /** The first and the last line in view, after the entry was chosen. */
    go(id) {
      LeftOff.item(openSessions.get(id)).onClick();
      const { active } = openSessions.get(id).terminal.buffer;
      return Array.from({ length: 20 }, (_, i) => active.getLine(active.viewportY + i).translateToString(true));
    },
  });
}

test('after another session was on screen it leads to the last line one saw, with some known ones over it', async () => {
  const h = boot();
  await h.print('a', 50);
  h.show('a').touch().after(MIN).show('b');
  assert.equal(h.item('a'), null, 'nothing was printed');
  await h.print('a', 5);
  assert.equal(h.after(MIN).show('a').item('a'), null, 'what is new is in view');
  await h.print('a', 200);
  const rows = h.go('a');
  assert.deepEqual([rows[0], rows[5]], ['a 46', 'a 51'], 'five known lines, then what is new');
  assert.equal(h.item('a'), null, 'one is there');
});

test('who had scrolled up comes back to the first line that was in view', async () => {
  const h = boot();
  await h.print('a', 100);
  h.show('a').touch();
  h.openSessions.get('a').terminal.scrollLines(-40);
  h.after(MIN).show('b');
  await h.print('a', 100);
  h.after(MIN).show('a');
  h.openSessions.get('a').terminal.scrollToBottom();
  assert.equal(h.go('a')[0], 'a 42');
});

test('walked off without a click: the place of the last touch, not of the first after it', async () => {
  const h = boot();
  await h.print('a', 50);
  h.show('a').after(MIN).touch();
  await h.print('a', 200);
  h.after(10 * MIN).touch();
  assert.equal(h.go('a')[5], 'a 51');
  // The same when the screen locked itself meanwhile.
  const other = boot();
  await other.print('a', 50);
  other.show('a').after(MIN).touch();
  await other.print('a', 200);
  other.after(5 * MIN).away().after(MIN).back().touch();
  assert.equal(other.go('a')[5], 'a 51');
});

test('another program, a page over the terminal, and a look that is no reading', async () => {
  const h = boot();
  await h.print('a', 50);
  h.show('a').after(MIN).touch().away();
  await h.print('a', 100);
  h.after(MIN).back().after(SEC).touch();
  h.after(20 * SEC).away().after(MIN).back();
  assert.equal(h.item('a') && h.go('a')[5], 'a 51', 'nothing was printed while the user was here');
  h.openSessions.get('a').terminal.scrollToBottom();
  h.after(SEC).touch();
  await h.print('a', 100);
  h.after(20 * SEC).touch();
  h.covered = true;
  h.after(2 * SEC).touch();
  await h.print('a', 100);
  h.after(MIN).touch();
  h.covered = false;
  h.after(2 * SEC).touch();
  assert.equal(h.go('a')[5], 'a 251', 'the page was opened there');
});

test('a short look keeps the old place only while that is out of sight', async () => {
  const h = boot();
  await h.print('a', 5);
  h.show('a').after(MIN).show('b').after(MIN).show('a').after(SEC).touch();
  await h.print('a', 100);
  h.after(SEC).show('b');
  await h.print('a', 200);
  assert.equal(h.after(MIN).show('a').go('a')[5], 'a 106', 'what one saw then, not the beginning');
  h.openSessions.get('a').terminal.scrollToBottom();
  h.after(SEC).touch().show('b').after(MIN).show('a');
  await h.print('a', 100);
  h.after(SEC).touch().after(SEC).show('b').after(MIN).show('a');
  assert.equal(h.go('a')[5], 'a 106');
});

test('one that went to another window is left alone', async () => {
  const h = boot();
  await h.print('a', 50);
  h.show('a').after(MIN);
  const { terminal } = h.openSessions.get('a');
  h.openSessions.delete('a');
  terminal.registerMarker = () => { throw new Error('taken apart'); };
  h.touch().away().back().after(MIN).show('b');
});

test('it is not offered when the place is gone, or on a whole screen', async () => {
  const cleared = boot();
  await cleared.print('a', 50);
  cleared.show('a').after(MIN).show('b');
  await cleared.raw('a', '\x1b[2J\x1b[3J\x1b[H');
  await cleared.print('a', 100);
  assert.equal(cleared.show('a').item('a'), null);
  const full = boot({ scrollback: 100 });
  await full.print('a', 50);
  full.show('a').after(MIN).show('b');
  await full.print('a', 500);
  assert.equal(full.show('a').item('a'), null, 'the line went out at the top');
  const whole = boot();
  await whole.print('a', 50);
  whole.show('a').after(MIN).show('b');
  await whole.print('a', 100);
  await whole.raw('a', '\x1b[?1049h');
  assert.equal(whole.show('a').item('a'), null);
  whole.after(MIN).touch().after(MIN).show('b');
  await whole.raw('a', '\x1b[?1049l');
  assert.ok(whole.show('a').item('a'), 'the place from before is still there');
});

test('the place in a session that has ended is not taken for one in the session that is opened next', async () => {
  const h = boot();
  await h.print('a', 200);
  await h.print('b', 50);
  h.show('b').after(MIN).show('a').after(MIN).touch();
  h.openSessions.get('a').closed = true;
  h.after(SEC).touch().show('b');   // the click on its row, and then nobody is there
  await h.print('b', 300);
  h.after(5 * MIN).touch();
  assert.equal(h.go('b')[5], 'b 251', 'where the user was in it, not the line that "a" was at');
});

test('after a reset of the terminal the old place is no place in the new text', async () => {
  const h = boot();
  await h.print('a', 50);
  h.show('a').after(MIN).show('b');
  await h.raw('a', '\x1bc');
  await h.print('a', 200);
  assert.equal(h.show('a').item('a'), null);
  h.after(MIN).touch().after(SEC).show('b');
  await h.print('a', 100);
  assert.ok(h.after(MIN).show('a').item('a'), 'a new one is taken');
});

test('a place in the middle of a long line stays when the terminal gets wider', async () => {
  const h = boot();
  await h.raw('a', `${'long '.repeat(24)}\r\n`.repeat(30));
  const { terminal } = h.openSessions.get('a');
  h.show('a');
  terminal.scrollLines(1 - terminal.buffer.active.viewportY);
  h.after(MIN).show('b');
  terminal.resize(100, 20);
  await h.print('a', 100);
  assert.ok(h.show('a').item('a'));
});
