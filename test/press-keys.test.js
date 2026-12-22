'use strict';
// A row that is no button is pressed with Enter and Space.
// public/press-keys.js as it ships, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

function boot() {
  const page = keyPage();
  const calls = [];
  const app = load(cut('public/press-keys.js', 'function pressable('), {
    file: 'public/press-keys.js',
    globals: { ...page.globals, ignoreHeldKey: () => calls.push('held key') },
  });
  return { ...page, app, calls };
}

test('Enter and Space click the row once, however long they are held', () => {
  for (const key of ['Enter', ' ']) {
    const { app, make, press, calls } = boot();
    const row = app.pressable(make('div'), { label: 'Harbor', expanded: false });
    row.onclick = () => calls.push('click');
    row.focus();
    assert.equal(press(key).defaultPrevented, true);
    press(key, { repeat: true });
    assert.deepEqual(calls, ['held key', 'click']);
    assert.deepEqual([row.getAttribute('role'), row.getAttribute('aria-label'), row.getAttribute('aria-expanded')], ['button', 'Harbor', 'false']);
  }
});

test('a real button, a field and a shortcut in the row keep their keys', () => {
  const { app, make, press, calls } = boot();
  const row = app.pressable(make('div'));
  row.onclick = () => calls.push('click');
  const field = make('input', { parent: row });
  field.focus();
  assert.equal(press(' ').defaultPrevented, false);
  row.focus();
  assert.equal(press('Enter', { ctrlKey: true }).defaultPrevented, false);
  assert.deepEqual(calls, []);
});
