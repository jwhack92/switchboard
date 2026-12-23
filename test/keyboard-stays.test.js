'use strict';
// A click with the mouse leaves the keyboard in the terminal (public/keyboard-stays.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { keyPage } = require('../test-support/key-page');
const { ROOT, load } = require('../test-support/source-cut');

function boot(more = {}) {
  const page = keyPage();
  const { document } = page;
  document.getSelection = () => ({ isCollapsed: true });
  document.getElementById = (id) => document.querySelector('#' + id);
  page.make('div', { id: 'terminal-header' });
  const container = page.make('div', { parent: page.make('div', { id: 'terminals' }), className: 'terminal-container' });
  const field = page.make('textarea', { parent: container, className: 'xterm-helper-textarea' });
  const list = page.make('div', { id: 'sidebar-content' });
  const stop = (className) => page.make('div', { parent: list, className, attrs: { role: 'treeitem', tabindex: '-1' } });
  const globals = { ...page.globals, activeSessionId: null, ...more };
  load(fs.readFileSync(path.join(ROOT, 'public/keyboard-stays.js'), 'utf8'), { file: 'public/keyboard-stays.js', globals });
  /** As a browser does it: the button that goes down takes the keyboard there. */
  const press = (el) => {
    page.dispatch(el, { type: 'mousedown', button: 0 });
    if (el.getAttribute('tabindex') !== null || el.tagName === 'BUTTON') el.focus(); else document.activeElement = document.body;
    page.dispatch(el, { type: 'click', button: 0 });
    return document.activeElement;
  };
  return { page, field, list, stop, press };
}

test('a click that folds a project, a group or a list leaves the keyboard in the terminal', () => {
  const { field, stop, press } = boot();
  for (const className of ['project-header', 'worktree-header', 'folder-group-header', 'slug-group-header', 'sessions-more-toggle expanded']) {
    field.focus();
    assert.equal(press(stop(className)), field, className);
  }
});

test('who walks through the list with the keys keeps the keyboard there, and a button has it as ever', () => {
  const { page, field, stop, press } = boot();
  const [row, head] = [stop('session-item'), stop('project-header')];
  row.focus();
  assert.equal(press(head), head);
  field.focus();
  const button = page.make('button', { parent: head });
  assert.equal(press(button), button);
});

test('a notice of the status bar that goes with its button leaves the keyboard somewhere', () => {
  const given = [];
  const { page, press } = boot({ restoreFocusAfterAppDialog: (previous) => given.push(previous) });
  const bar = page.make('div', { id: 'status-bar' });
  const later = page.make('button', { parent: bar });
  press(later);
  assert.deepEqual(given, [], 'the button is still there and has it');
  later.addEventListener('click', () => { later.remove(); page.document.activeElement = page.document.body; });
  press(later);
  assert.deepEqual(given, [null]);
  press(page.make('div', { id: 'elsewhere' }));
  assert.equal(given.length, 1, 'only there');
});
