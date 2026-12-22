'use strict';
// The import dialog of "Another computer" (public/settings-carry.js) and the keyboard:
// it is in the dialog, also when the file has nothing to import. What is compared and
// written: settings-carry.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

async function open(items) {
  const page = keyPage();
  const form = page.make('div');
  for (const id of ['says', 'undo-text']) page.make('div', { parent: form, id: `sv-carry-${id}` });
  for (const id of ['export', 'import', 'undo']) page.make('button', { parent: form, id: `sv-carry-${id}` });
  const answers = {
    'undo-info': null,
    open: { token: 1, name: 'settings.json', platform: 'linux', made: '', folders: [], aside: [], state: 'x', items, same: {}, parts: [{ id: 'settings', name: 'Settings' }] },
  };
  page.window.api = { settingsCarry: async (what) => answers[what] };
  page.document.getElementById = (id) => page.document.querySelector(`#${id}`);
  const ctx = load(cut('public/dialog-keys.js', '/** What can lie over the page.'), {
    file: 'public/dialog-keys.js',
    globals: { ...page.globals, console, ignoreHeldKey() {}, restoreFocusAfterAppDialog() {} },
  });
  vm.runInContext(cut('public/utils.js', 'function makeEl(', '/** The row at `index` is the chosen one of a list, for the eye and for a screen reader, and in view. */'), ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/settings-carry.js'), 'utf8'), ctx);
  ctx.window.SettingsCarry.attach(form, { reload() {} });
  const button = form.querySelector('#sv-carry-import');
  button.focus();
  button.click();
  for (let i = 0; i < 20; i++) await null;
  return { page, dialog: page.document.querySelector('.carry-import') };
}

test('a file that would change nothing: the keyboard is on Cancel, not behind the dialog', async () => {
  const { page, dialog } = await open([]);
  assert.ok(dialog);
  assert.ok(dialog.contains(page.document.activeElement));
  assert.equal(page.document.activeElement.textContent, 'Cancel');
});

test('a file with something new: the keyboard is on the first box', async () => {
  const { page, dialog } = await open([{ id: 'a', part: 'settings', name: 'Look', state: 'new', there: 'dark' }]);
  assert.ok(dialog.contains(page.document.activeElement));
  assert.equal(page.document.activeElement.tagName, 'INPUT');
});
