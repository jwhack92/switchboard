'use strict';
// public/window-parts.js: which part of the window a key leads to. That each part has a
// place for the keyboard is a check of the smoke run (tour.js), in the real page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { nextPart } = require('../public/window-parts');
const { createAppKeys } = require('../public/app-keys');

test('the key goes round through the parts that are on screen, both ways', () => {
  const all = [true, true, true, true], noPanel = [true, true, false, true];
  assert.deepEqual([0, 1, 2, 3].map((here) => nextPart(here, all, 1)), [1, 2, 3, 0]);
  assert.deepEqual([0, 1, 2, 3].map((here) => nextPart(here, all, -1)), [3, 0, 1, 2]);
  assert.deepEqual([0, 1, 3].map((here) => nextPart(here, noPanel, 1)), [1, 3, 0]);
  assert.equal(nextPart(3, noPanel, -1), 1);
});

test('from nowhere it goes to the first or the last part, and with nothing on screen nowhere', () => {
  assert.equal(nextPart(-1, [false, true, true], 1), 1);
  assert.equal(nextPart(-1, [true, true, false], -1), 1);
  assert.equal(nextPart(0, [false, false], 1), -1);
});

test('a terminal does not get the key: it is the way out of one', () => {
  const terminal = { tagName: 'TEXTAREA', classList: { contains: (name) => name === 'xterm-helper-textarea' } };
  const press = (shiftKey) => ({ key: 'F6', code: 'F6', ctrlKey: true, shiftKey, target: terminal });
  assert.deepEqual([false, true].map((shift) => createAppKeys().actionOf(press(shift))), ['part-next', 'part-prev']);
});
