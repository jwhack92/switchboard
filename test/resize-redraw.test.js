'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sizeMark } = require('../output-tail');
const { keepPiece, noteSize, settleRedraw } = require('../resize-redraw');

const MAX = 1000;
function terminal(platform = 'linux') {
  const session = { outputBuffer: [], outputBufferSize: 0 };
  return {
    session,
    print: (...pieces) => pieces.forEach((data) => keepPiece(session, data, MAX, MAX, platform)),
    resize: () => { session._suppressBuffer = true; }, // for 200 ms, by main
    later: () => { session._suppressBuffer = false; settleRedraw(session); },
    kept() {
      const text = session.outputBuffer.join('');
      assert.equal(session.outputBufferSize, text.length, 'the size is that of what is kept');
      return text;
    },
  };
}

test('what a program prints while its window is sized is kept', () => {
  const t = terminal();
  t.print('line 1\r\nli');
  t.resize();
  t.print('ne 2\r\n', 'line 3\r\n');
  assert.equal(t.kept(), 'line 1\r\nline 2\r\nline 3\r\n', 'at once, for a page that comes now');
  t.later();
  assert.equal(t.kept(), 'line 1\r\nline 2\r\nline 3\r\n');
});

test('a prompt that is drawn again at each size is not kept again', () => {
  const t = terminal();
  t.print('$ ');
  for (let i = 0; i < 5; i++) { t.resize(); t.print('\r\x1b[K', '$ '); if (i % 2) t.later(); }
  t.later();
  assert.equal(t.kept(), '$ ');
  t.print('ls');
  assert.equal(t.kept(), '$ ls');
});

test('each size stays where it was, also when the next one comes before the drawing for it is over', () => {
  const t = terminal();
  t.print('$ ');
  for (const cols of [100, 90]) { t.resize(); noteSize(t.session, cols, 40); t.print('\r\x1b[K', '$ '); }
  t.print('line 1\r\n');
  t.later();
  assert.equal(t.kept(), `$ ${sizeMark(90, 40)}\r\x1b[K$ line 1\r\n`);
});

test('what the console of Windows draws again is kept: what comes next stands where that has left off', () => {
  const screen = '\x1b[?25l\x1b[m\x1b[Hline 1\x1b[K\r\nline 2\x1b[K\r\n\x1b[K\x1b[?25h';
  const t = terminal('win32');
  t.print('line 0\r\nline 1\r\nline 2\r\n');
  t.resize();
  t.print(screen);
  t.later();
  t.print('\x1b[3;1Hline 3\r\n');
  t.resize();
  t.print('\x1b[4;1H$ ');
  t.later();
  assert.equal(t.kept(), `line 0\r\nline 1\r\nline 2\r\n${screen}\x1b[3;1Hline 3\r\n\x1b[4;1H$ `);
});

test('typed letters, a lone carriage return and a progress that ends its line stay', () => {
  for (const text of ['ls', '\r', '\r 99 %\r100 %\r\n', '\x1b[31mred', '\r\n', '\x1b[?2026hhalf a frame']) {
    const t = terminal();
    t.resize();
    t.print(text);
    t.later();
    assert.equal(t.kept(), text);
  }
});

test('when more was printed than is kept, nothing goes', () => {
  const t = terminal();
  t.print('old\r\n');
  t.resize();
  t.print(...Array.from({ length: 40 }, (_, i) => `\rstep ${String(i).padStart(3, '0')}${'.'.repeat(40)}`));
  const before = t.kept();
  t.later();
  assert.equal(t.kept(), before);
});

test('while no page shows it, more is kept: nobody else has it', () => {
  const session = { outputBuffer: [], outputBufferSize: 0, rendererAttached: false };
  for (let i = 0; i < 30; i++) keepPiece(session, 'x'.repeat(100), 1000, 5000);
  assert.equal(session.outputBufferSize, 3000);
  assert.equal(session.outputDropped, undefined);
  session.rendererAttached = true;
  keepPiece(session, 'y', 1000, 5000);
  assert.ok(session.outputBufferSize <= 1000);
  assert.equal(session.outputDropped, true, 'the page that shows it has more now');
});

test('what came since a move began is left as it is: its pieces are counted', () => {
  const t = terminal();
  t.print('$ ');
  t.resize();
  t.print('\r$ ');
  t.session.move = { unseen: 1 };
  t.later();
  assert.equal(t.kept(), '$ \r$ ');
});
