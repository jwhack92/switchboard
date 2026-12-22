'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { flashUntilFocused } = require('../window-flash');

function fakeWindow({ focused = false, destroyed = false } = {}) {
  const win = new EventEmitter();
  win.calls = [];
  win.isFocused = () => focused;
  win.isDestroyed = () => destroyed;
  win.flashFrame = (on) => { win.calls.push(on); };
  return win;
}

test('window flash: an unfocused window flashes until it gets the focus', () => {
  const win = fakeWindow();
  assert.equal(flashUntilFocused(win), true);
  flashUntilFocused(win);
  assert.deepEqual(win.calls, [true, true], 'a second question flashes again');
  assert.equal(win.listenerCount('focus'), 1, 'one listener however many questions');
  win.emit('focus');
  assert.deepEqual(win.calls, [true, true, false]);
  assert.equal(win.listenerCount('focus'), 0);
  flashUntilFocused(win);
  win.emit('focus');
  assert.deepEqual(win.calls.slice(3), [true, false], 'and once more after that');
});

test('window flash: a focused, closed or missing window does nothing, and a failure does not throw', () => {
  for (const win of [fakeWindow({ focused: true }), fakeWindow({ destroyed: true })]) {
    assert.equal(flashUntilFocused(win), false);
    assert.deepEqual(win.calls, []);
    assert.equal(win.listenerCount('focus'), 0);
  }
  assert.equal(flashUntilFocused(null), false);
  const broken = fakeWindow();
  broken.flashFrame = () => { throw new Error('gone'); };
  assert.equal(flashUntilFocused(broken), false);
});
