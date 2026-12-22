'use strict';
// osc-text.js: the unfinished end of a chunk of terminal output is kept for the next one.

const test = require('node:test');
const assert = require('node:assert/strict');
const { takeOscText, unfinishedOsc, MAX_CARRY } = require('../osc-text');

const ESC = '\x1b';
const BEL = '\x07';

test('unfinishedOsc: only a sequence that has started and not ended is unfinished', () => {
  const cases = [
    ['', ''],
    ['plain text', ''],
    [`text${ESC}`, ESC],
    [`text${ESC}]`, `${ESC}]`],
    [`text${ESC}]0;My ti`, `${ESC}]0;My ti`],
    [`text${ESC}]0;My title${ESC}`, `${ESC}]0;My title${ESC}`],
    [`${ESC}]0;My title${BEL}`, ''],
    [`${ESC}]0;My title${ESC}\\`, ''],
    [`${ESC}]0;My title${BEL}text`, ''],
    [`${ESC}]0;one${BEL}${ESC}]9;tw`, `${ESC}]9;tw`],
    [`${ESC}]0;one${BEL}text${ESC}`, ESC],
    [`${ESC}]0;broken off${ESC}[2J`, ''],   // another sequence took its place
    [`${ESC}]0;broken off${ESC}[2J${ESC}`, ESC],
    [`${ESC}[2J`, ''],
  ];
  for (const [text, expected] of cases) assert.equal(unfinishedOsc(text), expected, JSON.stringify(text));
});

test('takeOscText: the kept part comes in front of the next chunk, once, and each session has its own', () => {
  const a = {};
  const b = {};
  assert.equal(takeOscText(a, `x${ESC}]0;My`), `x${ESC}]0;My`);
  assert.equal(takeOscText(b, 'other'), 'other');
  assert.equal(takeOscText(a, ' ti'), `${ESC}]0;My ti`);
  assert.equal(takeOscText(a, `tle${BEL}y`), `${ESC}]0;My title${BEL}y`);
  assert.equal(takeOscText(a, 'z'), 'z');
});

test('takeOscText: an unfinished sequence longer than the limit is let go', () => {
  const session = {};
  const start = `${ESC}]52;c;`;
  takeOscText(session, start + 'A'.repeat(MAX_CARRY - start.length));
  assert.equal(session._oscCarry.length, MAX_CARRY);
  takeOscText(session, 'A');
  assert.equal(session._oscCarry, '');
});
