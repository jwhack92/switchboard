'use strict';
// What main keeps of a session's output for a window that draws it anew, and
// which screen it knows the program to be on.

const test = require('node:test');
const assert = require('node:assert/strict');
const { keepOutput } = require('../output-tail');
const { noteScreen, beginsOnAlternate } = require('../screen-switch');

const session = () => ({ outputBuffer: [], outputBufferSize: 0, altScreen: false });
const sizeOf = (s) => s.outputBuffer.join('').length;

test('the oldest pieces go, and the size stays right', () => {
  const s = session();
  for (const piece of ['aaaa', 'bbbb', 'cccc']) keepOutput(s, piece, 8);
  assert.deepEqual(s.outputBuffer, ['bbbb', 'cccc']);
  assert.equal(s.outputBufferSize, 8);
  keepOutput(s, 'longer than all of it', 8);
  assert.deepEqual(s.outputBuffer, ['longer than all of it']);
});

test('a colour cut in two by a piece that goes is kept whole', () => {
  const s = session();
  for (const piece of ['old \x1b[38;5', ';196mred', ' more']) keepOutput(s, piece, 20);
  assert.equal(s.outputBuffer.join(''), '\x1b[38;5;196mred more');
  assert.equal(s.outputBufferSize, sizeOf(s));
});

test('a sequence that never ends does not keep the buffer from getting smaller', () => {
  const s = session();
  keepOutput(s, '\x1b]1337;File=:', 10000);
  for (let i = 0; i < 100; i++) keepOutput(s, 'A'.repeat(1000), 10000);
  assert.ok(sizeOf(s) < 16000, `${sizeOf(s)} characters`);
  assert.equal(s.outputBufferSize, sizeOf(s));
});

test('the last switch of a piece says which screen it is', () => {
  const s = session();
  assert.equal(noteScreen(s, 'text \x1b[?25l'), false);
  assert.equal(noteScreen(s, '\x1b[?1049h'), true);
  // One full-screen program ends and the next starts at once.
  assert.equal(noteScreen(s, 'bye\x1b[?1049l$ less\r\n\x1b[?1049h'), false);
  assert.equal(s.altScreen, true);
  assert.equal(noteScreen(s, '\x1b[?1049l'), true);
  assert.equal(s.altScreen, false);
});

test('a switch spread over pieces, or together with other modes, is seen', () => {
  const s = session();
  for (const piece of ['a\x1b', '[?10', '49', 'h']) noteScreen(s, piece);
  assert.equal(s.altScreen, true);
  noteScreen(s, '\x1b[?25;1049l');
  assert.equal(s.altScreen, false);
});

test('where a kept text begins follows from the first switch in it', () => {
  assert.equal(beginsOnAlternate('text\x1b[?1049hfull', true), false);
  assert.equal(beginsOnAlternate('full\x1b[?1049ltext', false), true);
  assert.equal(beginsOnAlternate('full', true), true);
  assert.equal(beginsOnAlternate('text', false), false);
});
