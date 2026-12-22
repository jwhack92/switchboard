'use strict';
// Who has the keyboard while a session comes to the screen behind an open
// dialog (public/dialog-keyboard.js), against a page with just the focus.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

function boot() {
  const page = { active: null, dialogs: [] };
  let onFocusIn = null;
  const element = (inside) => {
    const el = { inside, closest: (selector) => (selector === '#terminals' ? inside === 'terminals' : page.dialogs.includes(inside)) || null };
    el.focus = () => { page.active = el; onFocusIn({ target: el }); };
    return el;
  };
  page.element = element;
  page.open = () => {
    const dialog = { contains: (el) => el.inside === dialog };
    dialog.first = element(dialog);
    dialog.querySelector = () => dialog.first;
    page.dialogs.push(dialog);
    return dialog;
  };
  vm.runInNewContext(read('public/dialog-keyboard.js'), {
    QUICK_SWITCH_DIALOGS: '.dialogs',
    document: { addEventListener: (type, fn) => { if (type === 'focusin') onFocusIn = fn; }, querySelectorAll: () => page.dialogs },
  });
  return page;
}

test('a terminal that takes the focus behind a dialog loses it to where the user was in the dialog', () => {
  const page = boot();
  const terminal = page.element('terminals');
  const dialog = page.open();
  terminal.focus();
  assert.equal(page.active, dialog.first, 'nothing in it was used yet');
  const field = page.element(dialog);
  field.focus();
  terminal.focus();
  assert.equal(page.active, field);
  const above = page.open();
  terminal.focus();
  assert.equal(page.active, above.first, 'the dialog on top, not the one under it');
});

test('without a dialog, and outside the terminals, the focus is left alone', () => {
  const page = boot();
  const terminal = page.element('terminals');
  page.open();
  page.dialogs.length = 0;
  terminal.focus();
  assert.equal(page.active, terminal);
  page.open();
  const search = page.element('sidebar');
  search.focus();
  assert.equal(page.active, search);
});

test('the page loads it after the file with the list of dialogs', () => {
  const html = read('public/index.html');
  assert.ok(html.indexOf('src="dialog-keyboard.js"') > html.indexOf('src="quick-switcher.js"'));
});
