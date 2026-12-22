'use strict';
// What counts as a phase and as an item in plan-tracker.md and todos.md
// (public/plan-parser.js), and that a tick changes one character of the file.

const test = require('node:test');
const assert = require('node:assert/strict');
const { parsePlan, parseTodos, toggleLine, setLineText, findLine, tickedTexts } = require('../public/plan-parser');

const texts = (items) => items.map((it) => it.text);

test('what is in a code block is no item and no phase, in either kind of line end', () => {
  const lines = ['## Phase 1', '- [ ] real', '  ```md', '  - [x] example', '## not a phase', '  ```', '- [ ] after', '~~~', '- [x] example', '```', '~~~', '## Phase 2'];
  for (const eol of ['\n', '\r\n']) {
    const text = lines.join(eol);
    const plan = parsePlan(text);
    assert.deepEqual(plan.phases.map((p) => p.title), ['Phase 1', 'Phase 2']);
    assert.deepEqual(texts(plan.phases[0].items), ['real', 'after']);
    assert.deepEqual(texts(parseTodos(text)), ['real', 'after']);
    assert.equal(tickedTexts(text).size, 0);
  }
  assert.equal(parsePlan('```\n- [ ] a\n```\n').total, 0);
});

test('an example with the words of an item does not stand in the way of a tick', () => {
  const text = '# t\n```\n- [ ] ship\n```\n- [ ] ship\n';
  assert.equal(findLine(text, 0, '- ship'), 4);
  assert.equal(findLine(text, 2, '- ship'), 4, 'nor is it the one that is ticked');
});

test('a code block that is never closed, and code in a line, hide nothing', () => {
  assert.deepEqual(texts(parseTodos('- [ ] a\n```\n- [ ] b\n')), ['a', 'b']);
  assert.deepEqual(texts(parseTodos('```x``` is a word\n- [ ] a\n```x``` too\n')), ['a']);
});

test('items of a numbered list and of a "+" list are items; a tick and an edit keep the mark', () => {
  const text = '1. [ ] one\r\n   2) [x] two\r\n+ [ ] three';
  assert.deepEqual(texts(parseTodos(text)), ['one', 'two', 'three']);
  assert.equal(toggleLine(text, 0, true).content, '1. [x] one\r\n   2) [x] two\r\n+ [ ] three');
  assert.equal(setLineText(text, 2, 'drei').content, '1. [ ] one\r\n   2) [x] two\r\n+ [ ] drei');
  assert.deepEqual(parsePlan('## P\n1. [x] one\n2. [x] two\n').done, 1);
  assert.deepEqual(parseTodos('1.[ ] no\n12 [ ] no\n1. no [ ]\n'), []);
});
