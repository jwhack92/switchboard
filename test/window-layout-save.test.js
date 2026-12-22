'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

test('main.js: a window layout that cannot be saved is no uncaught error, in the timer and at the close', () => {
  const timers = [];
  let tried = 0;
  const context = load(cut('main.js', 'let layoutTimer = null;', '// The record of the open sessions'), { file: 'main.js', globals: {
    setTimeout: (fn) => timers.push(fn), clearTimeout() {},
    registry: { allWindows: () => [{ isMinimized: () => false, getBounds: () => ({ x: 0, y: 0, width: 9, height: 9 }) }] },
    mergeSetting: () => { tried++; throw new Error('database is locked'); },
  } });
  context.saveWindowLayout();
  timers[0]();
  context.flushWindowLayout();
  assert.equal(tried, 2);
});
