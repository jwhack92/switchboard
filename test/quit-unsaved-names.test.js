'use strict';
// public/quit-question.js: the files it names to main as not saved.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

test('text that was kept over a reload and not looked at since is not saved either', () => {
  let ask;
  const replies = [];
  const window = {
    addEventListener() {},
    document: {},
    console,
    api: { onQuitQuestion: (heard) => { ask = heard; }, replyQuitQuestion: (step, _token, value) => replies.push([step, [...value]]) },
    ViewerPanel: {
      all: new Set([{ _drafts: new Map([['/w/draft.md', {}]]), _aside: new Map(), isDirty: () => true, filePath: '/w/open.md' }]),
      reloaded: new Map([['C:\\w\\kept.md', [{}]]]),
    },
  };
  window.window = window;
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'quit-question.js'), 'utf8'), vm.createContext(window));
  ask('look', 1);
  assert.deepEqual(replies, [['look', ['draft.md', 'open.md', 'kept.md']]]);
});
