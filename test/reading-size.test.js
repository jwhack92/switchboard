'use strict';
// The text size of files and messages (public/reading-size.js): the steps of the
// wheel and the keys, and when it is saved.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createReadingSize, clean, keyStep } = require('../public/reading-size');

function boot() {
  const h = { shown: [], saved: [], timers: [] };
  h.size = createReadingSize({ show: (n) => h.shown.push(n), save: (n) => h.saved.push(n),
    setTimer: (run) => h.timers.push(run), clearTimer: (id) => { h.timers[id - 1] = null; } });
  h.rest = () => { for (const run of h.timers.splice(0)) run?.(); };
  return h;
}
const wheel = (deltaY, more) => ({ ctrlKey: true, deltaMode: 0, deltaY, ...more });

test('a size is a whole number of percent from 60 to 250, and 100 when it is none', () => {
  assert.deepEqual([110, '90', 10, 999, '', null, undefined, 'big'].map(clean), [110, 90, 60, 250, 100, 100, 100, 100]);
});

test('Ctrl+plus, minus and 0, on a Mac with Cmd, and nothing else', () => {
  const ctrl = (key, more) => ({ key, ctrlKey: true, metaKey: false, altKey: false, ...more });
  assert.deepEqual(['+', '=', '-', '0', 'a'].map((key) => keyStep(ctrl(key), false)), [1, 1, -1, 0, null]);
  assert.equal(keyStep(ctrl('+'), true), null);
  assert.equal(keyStep(ctrl('+', { ctrlKey: false, metaKey: true }), true), 1);
  assert.equal(keyStep(ctrl('+', { altKey: true }), false), null, 'AltGr writes characters');
  assert.equal(keyStep(ctrl('+', { ctrlKey: false }), false), null);
});

test('the wheel makes a step per notch, and the size is saved once it stops', () => {
  const h = boot();
  for (const e of [wheel(-100), wheel(-15), wheel(-15), wheel(-15), wheel(1, { deltaMode: 1 })]) assert.equal(h.size.onWheel(e), true);
  assert.deepEqual([h.shown, h.saved], [[110, 120, 110], []]);
  h.rest();
  assert.deepEqual(h.saved, [110]);
  assert.equal(h.size.onWheel(wheel(-100, { ctrlKey: false })), false, 'to scroll');
});

test('a saved size does not undo a change that is not saved yet, and 0 goes back to 100', () => {
  const h = boot();
  h.size.apply(150);
  h.size.step(1);
  h.size.apply(150);
  assert.deepEqual(h.shown, [150, 160]);
  h.rest();
  h.size.step(0);
  h.rest();
  h.size.step(0);
  assert.deepEqual([h.shown.at(-1), h.saved, h.timers.length], [100, [160, 100], 0], 'nothing to save the second time');
});
