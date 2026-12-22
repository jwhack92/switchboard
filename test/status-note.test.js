'use strict';
// The line in the status bar (public/status-note.js): how long Undo can be pressed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

function boot() {
  const page = keyPage();
  const { document } = page;
  const bar = page.make('div', { attrs: { id: 'status-bar' } });
  document.getElementById = () => ({ insertAdjacentElement: (_where, el) => bar.append(el) });
  const timers = [];
  const notes = load(fs.readFileSync(path.join(ROOT, 'public/status-note.js'), 'utf8'), {
    file: 'public/status-note.js',
    globals: { ...page.globals, setTimeout: (fn) => timers.push(fn), clearTimeout() {} },
  });
  return { page, bar, notes, timeIsUp: () => timers.splice(0).forEach((fn) => fn()), button: () => bar.querySelector('button') };
}

test('a line does not go while the keyboard is on its button, and goes once it has left', () => {
  const { page, notes, timeIsUp, button } = boot();
  notes.showStatusNote({ text: 'Hid the project', ms: 8000, action: { label: 'Undo', run() {} } });
  button().focus();
  timeIsUp();
  assert.equal(button()?.textContent, 'Undo');
  page.make('button').focus();
  timeIsUp();
  assert.equal(button(), null);
});

test('without the keyboard on it, it goes when its time is up', () => {
  const { notes, timeIsUp, button } = boot();
  notes.showStatusNote({ text: 'Hid the project', ms: 8000, action: { label: 'Undo', run() {} } });
  timeIsUp();
  assert.equal(button(), null);
});

test('a press of its button gives the keyboard back to what had it: the button goes', () => {
  const { page, notes, button } = boot();
  const terminal = page.make('textarea');
  terminal.focus();
  let ran = null;
  notes.showStatusNote({ text: 'Window closed', action: { label: 'Open the window again', run: () => { ran = page.document.activeElement; } } });
  const pressed = button();
  pressed.focus();
  pressed.click();
  assert.equal(ran, terminal, 'and before the action, which can want it elsewhere');
  assert.equal(page.document.activeElement, terminal);
});
