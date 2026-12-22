'use strict';
// escape-tail.js against the real xterm: a text cut anywhere, its first half
// shown in one terminal and its unfinished end plus the second half in another.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');

const { unfinishedEscape } = require('../escape-tail');

test('the unfinished sequence at the end of a text, and nothing when the last one is complete', () => {
  for (const [text, wanted] of [
    ['', ''], ['plain', ''],
    ['a\x1b', '\x1b'],
    ['a\x1b[', '\x1b['], ['a\x1b[3', '\x1b[3'], ['a\x1b[?2026', '\x1b[?2026'], ['a\x1b[0 ', '\x1b[0 '], ['a\x1b[31m', ''], ['a\x1b[31mb', ''],
    ['a\x1b(', '\x1b('], ['a\x1b(B', ''], ['a\x1b7', ''],
    ['a\x1b]0;My ti', '\x1b]0;My ti'], ['a\x1b]0;\u2733 T', '\x1b]0;\u2733 T'], ['a\x1b]0;T\x07', ''], ['a\x1b]0;T\x07b', ''],
    ['a\x1b]0;T\x1b', '\x1b'], ['a\x1b]0;T\x1b\\', ''],
    ['a\x1bPq#0', '\x1bPq#0'], ['a\x1bPq\x07', '\x1bPq\x07'], ['a\x1bPq\x1b\\', ''],
    ['a\x1b_G', '\x1b_G'], ['a\x1b[3\x18', ''], ['a\x1b]0;T\x18b', ''],
    ['\x1b[3\x1b[4', '\x1b[4'],
  ]) assert.equal(unfinishedEscape(text), wanted, JSON.stringify(text));
});

test('cut at any character, the rest shows as it does without a cut', async () => {
  const text = 'a\x1b[1;31mb\x1b[0mc\x1b]0;My \u2733 title\x07d\x1b]8;;http://x.test\x1b\\e\x1b(Bf\x1bPq#0\x1b\\g\x1b_app\x1b\\h\x1b[?25li';
  const shown = async (...parts) => {
    const terminal = new Terminal({ cols: 80, rows: 5, allowProposedApi: true });
    for (const part of parts) await new Promise((done) => terminal.write(part, done));
    return terminal.buffer.active.getLine(0).translateToString(true);
  };
  assert.equal(await shown(text), 'abcdefghi');
  // All at once: a terminal shows what it was given at its next timer, and they can share one.
  await Promise.all(Array.from({ length: text.length + 1 }, async (_, at) => {
    const first = text.slice(0, at);
    // The first terminal hands over what it shows, as a snapshot does.
    assert.equal(await shown(await shown(first), unfinishedEscape(first), text.slice(at)), 'abcdefghi', JSON.stringify(first));
  }));
});
