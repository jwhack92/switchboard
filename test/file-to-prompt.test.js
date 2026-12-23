'use strict';
// public/file-to-prompt.js: the path of the file beside a terminal at its prompt, with the
// selected lines. That it is not typed into a question is in session-paste-page.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { EditorState } = require('@codemirror/state');
const { load } = require('../test-support/source-cut');
const { selectedLines } = require('../public/file-to-prompt');

const state = (anchor, head = anchor) => EditorState.create({ doc: 'one\ntwo\nthree\nfour', selection: { anchor, head } });

test('the selected lines, also when they were selected upwards', () => {
  assert.equal(selectedLines(state(5)), null);
  assert.deepEqual(selectedLines(state(5, 6)), { first: 2, last: 2 });
  assert.deepEqual(selectedLines(state(10, 1)), { first: 1, last: 3 });
  assert.deepEqual(selectedLines(state(4, 8)), { first: 2, last: 2 }, 'nothing of the line it ends at');
});

function boot({ type = 'claude', closed = false } = {}) {
  const pasted = [];
  const window = { SessionPaste: { pastePaths: async (to, paths, after) => { pasted.push([to === entry, paths.join(), after]); } } };
  const entry = { closed, session: { type }, terminal: { focus: () => pasted.push('focus') } };
  load(fs.readFileSync(path.join(__dirname, '../public/file-to-prompt.js'), 'utf8'), { file: 'public/file-to-prompt.js', globals: { window, openSessions: new Map([['s', entry]]) } });
  return { items: window.FileToPrompt.items, pasted, entry };
}
const panel = (editorState, line = 1) => ({ editorView: { state: editorState }, lineInView: () => line });

test('the path goes to the terminal beside it, with the lines in words, and the keyboard too', async () => {
  const at = boot();
  const row = (...args) => at.items('s', '/w/a b.js', ...args)[0];
  assert.deepEqual([row().label, row().hint], ['Put at the prompt', '']);
  assert.equal(row(panel(state(4, 12))).hint, 'lines 2 to 3');
  assert.equal(row(panel(state(4, 6))).hint, 'line 2');
  assert.equal(row(panel(state(4, 12), null)).hint, '', 'a preview, or the end of a long file: no numbers that are true');
  await row(panel(state(4, 12))).onClick();
  await row().onClick();
  assert.deepEqual(at.pasted, ['focus', [true, '/w/a b.js', 'lines 2 to 3 '], 'focus', [true, '/w/a b.js', '']]);
});

test('a shell gets no lines, and an ended or unknown session offers nothing', () => {
  assert.equal(boot({ type: 'terminal' }).items('s', '/w/a.js', panel(state(4, 12)))[0].hint, '');
  assert.equal(boot({ closed: true }).items('s', '/w/a.js').length, 0);
  assert.equal(boot().items('other', '/w/a.js').length, 0);
});
