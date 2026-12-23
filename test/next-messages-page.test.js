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
const { typedDrafts } = require('../test-support/typed-drafts');

function boot({ drafts = null, add = null } = {}) {
  const page = keyPage();
  const added = [];
  const given = [];
  let pasting = null;
  const session = { sessionId: 's', name: 'Paint the pier', projectPath: 'C:\\work\\harbor' };
  page.window.CompletePaths = { attach: (field, options) => given.push(options) };
  page.window.FieldFiles = { attach: (field, options) => { given.push(options); return { isBusy: () => !!pasting, done: () => pasting }; } };
  page.window.TypedDrafts = drafts;
  page.window.api = {
    onNextMessagesChanged: (fn) => { page.changed = fn; }, onReleaseSession: (fn) => { page.released = fn; },
    nextMessages: async (action, _id, text) => {
      if (action === 'add') { added.push(text); await add?.(); }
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

test('a message that was added while its panel was closed is not in the field again', async () => {
  const drafts = typedDrafts();
  let done;
  const h = boot({ drafts, add: () => new Promise((resolve) => { done = resolve; }) });
  h.field.value = 'go on';
  h.add();
  await h.settle();
  h.press('Escape');
  await h.settle();
  assert.equal(drafts.take('next:s'), 'go on', 'as long as nobody knows whether it is on the list');
  done();
  await h.settle();
  assert.equal(drafts.take('next:s'), null);
});

test('a session with another id takes both texts along, and one that goes to another window leaves them', async () => {
  const drafts = typedDrafts();
  const h = boot({ drafts });
  h.press('Escape');
  await h.settle();
  drafts.keep('next:s', 'go on');
  drafts.keep('next-edit:s:7', { text: 'go on, then', was: 'go' });
  h.changed({ id: 'new', was: 's', count: 1 });
  assert.deepEqual([drafts.take('next:s'), drafts.take('next-edit:s:7')], [null, null]);
  assert.deepEqual([drafts.take('next:new'), drafts.take('next-edit:new:7').text], ['go on', 'go on, then']);
  h.released('new');
  assert.deepEqual([drafts.has('next:new'), drafts.has('next-edit:new:7')], [false, false]);
  assert.equal(drafts.take('next:new'), 'go on', 'the next window that asks has it');
});
