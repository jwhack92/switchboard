'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rendererLogLevel } = require('../renderer-log');

test('renderer log: a warning is a warning and an error an error, by name or by number; the rest is not logged', () => {
  for (const [level, expected] of [['warning', 'warn'], [2, 'warn'], ['error', 'error'], [3, 'error'], ['info', null], [1, null], ['debug', null], [undefined, null]]) {
    assert.equal(rendererLogLevel(level, 'Something broke'), expected, String(level));
  }
});

test('renderer log: the known harmless messages go to debug, near misses keep their level', () => {
  for (const [level, message] of [
    ['warning', '[focus] page-load hasFocus=true visible=true'],
    ['warning', 'task queue exceeded allotted deadline by 30ms'],
    ['error', "Blocked script execution in 'switchboard-preview://abc/page.html' because the document's frame is sandboxed and the 'allow-scripts' permission is not set."],
  ]) assert.equal(rendererLogLevel(level, message), 'debug', message);
  const pdf = 'TypeError: object null is not iterable (cannot read property Symbol(Symbol.iterator))';
  assert.equal(rendererLogLevel('error', pdf, 'node:electron/js2c/sandbox_bundle'), 'debug');
  assert.equal(rendererLogLevel('error', pdf, 'file:///app/public/app.js'), 'error');
  assert.equal(rendererLogLevel('warning', '[focus] dialog kind=confirm site=x'), 'warn');
  assert.equal(rendererLogLevel('error', "Blocked script execution in 'https://example.com/'"), 'error');
  assert.equal(rendererLogLevel('error', 'webgl context not restored; firing onContextLoss'), 'error');
});
