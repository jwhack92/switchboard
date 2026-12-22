'use strict';
// The way to one tool call in the message history (public/history-seek.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, peek, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

test('the call that was looked for has the keyboard, and says what it is', () => {
  const page = keyPage();
  const find = page.make('button');
  page.document.getElementById = () => ({ before() {} });
  const el = page.make('div');
  const call = page.make('div', { parent: el, className: 'jsonl-tool-block', attrs: { 'data-tool-use-id': 'one' } });
  for (const [className, text] of [['jsonl-tool-bullet', '\u25cf'], ['jsonl-tool-name', 'Edit'], ['jsonl-tool-summary', ' work/README.md ']]) page.make('span', { parent: call, className, text });
  const context = load(fs.readFileSync(path.join(ROOT, 'public/history-seek.js'), 'utf8'), {
    file: 'public/history-seek.js',
    globals: { ...page.globals, CSS: { escape: String }, historyPage: { el }, historyGoTo() {}, requestAnimationFrame() {}, setTimeout, clearTimeout },
  });
  find.focus();
  peek(context, 'historySeek').start('one');
  assert.equal(page.document.activeElement, call);
  assert.deepEqual([call.getAttribute('role'), call.getAttribute('aria-label')], ['group', 'Edit work/README.md']);
});
