'use strict';
// The field for a new message in the panel "Next messages" (public/next-messages.js): files
// and commands are offered in it, and no message goes on the list without a file that is still
// on its way into it. What becomes of the list: next-messages.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');

function boot() {
  const page = keyPage();
  const added = [];
  const given = [];
  let pasting = null;
  const session = { sessionId: 's', name: 'Paint the pier', projectPath: 'C:\\work\\harbor' };
  page.window.CompletePaths = { attach: (field, options) => given.push(options) };
  page.window.FieldFiles = { attach: (field, options) => { given.push(options); return { isBusy: () => !!pasting, done: () => pasting }; } };
  page.window.api = {
    onNextMessagesChanged() {},
    nextMessages: async (action, _id, text) => {
      if (action === 'add') added.push(text);
      return action === 'list' ? { items: [], sent: [], paused: false, sending: null, state: '' } : {};
    },
  };
  const ctx = load(cut('public/dialog-keys.js', '/** What can lie over the page.'), {
    file: 'public/dialog-keys.js',
    globals: {
      ...page.globals, console, KeyTitles: require('../test-support/key-titles').keyTitles(), sessionMap: new Map([['s', session]]), openSessions: new Map(), activeSessionId: 's',
      SessionChains: require('../test-support/no-session-chains'), projectForSession: () => null, ignoreHeldKey() {}, restoreFocusAfterAppDialog() {},
    },
  });
  vm.runInContext(ELEMENTS + fs.readFileSync(path.join(__dirname, '../public/next-messages.js'), 'utf8'), ctx);
  ctx.window.NextMessages.open('s');
  const field = page.document.activeElement;
  return {
    ...page, given, added, field, wait: (promise) => { pasting = promise; }, settle: () => new Promise(setImmediate),
    add: () => page.press('Enter', { ctrlKey: true }), says: () => page.document.querySelector('.nm-problem').textContent,
  };
}

test('files and commands of the folder of the session are offered in the field', () => {
  const h = boot();
  assert.equal(h.field.tagName, 'TEXTAREA');
  assert.deepEqual(h.given.map((options) => options.folder()), ['C:\\work\\harbor', 'C:\\work\\harbor']);
  assert.notEqual(h.given[0].commands, false, 'a command can be a next message');
  h.given[1].problem('Not pasted');
  assert.equal(h.says(), 'Not pasted');
});

test('a message is not added without a file that is on its way into it', async () => {
  const h = boot();
  let put;
  h.wait(new Promise((resolve) => { put = resolve; }));
  h.field.value = 'look at';
  h.add();
  await h.settle();
  assert.deepEqual(h.added, []);
  h.field.value = 'look at @a.png ';
  put(true);
  h.wait(null);
  await h.settle();
  assert.deepEqual(h.added, ['look at @a.png ']);
  h.wait(Promise.resolve(false));
  h.field.value = 'and this';
  h.add();
  await h.settle();
  assert.equal(h.added.length, 1, 'the file could not be put in');
  h.wait(null);
  h.add();
  await h.settle();
  assert.equal(h.added.length, 2, 'and the next try goes');
});
