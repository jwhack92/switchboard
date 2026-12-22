'use strict';
// public/viewer-follow.js: a file that is read gets the text another program
// wrote, and the reader keeps cursor and place. The editor is a real
// CodeMirror state; its view and the page are small fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EditorState } = require('@codemirror/state');

global.window = undefined;
globalThis.TextChanges = require('../public/text-changes');
const { followInEditor, placeOf } = require('../public/viewer-follow');

function editor(text, { cursor = 0, scroll } = {}) {
  const marks = [];
  globalThis.cmSetDiskMarks = (_view, places) => marks.push(places);
  const view = {
    marks, kept: 0, dom: { isConnected: true },
    scrollDOM: { scrollTop: 0, clientHeight: 100, scrollHeight: 100, ...scroll },
    state: EditorState.create({ doc: text, selection: { anchor: cursor } }),
    scrollSnapshot: () => ({ map: () => { view.kept++; return []; } }),
    dispatch(spec) { view.state = view.state.update(spec).state; },
  };
  return view;
}

test('the cursor stays in its line, and the new lines are marked', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const view = editor('a\nb\nc\n', { cursor: 4, scroll: { scrollTop: 20, scrollHeight: 400 } });
  followInEditor(view, 'new\na\nb\nc\n');
  assert.equal(view.state.doc.toString(), 'new\na\nb\nc\n');
  assert.equal(view.state.doc.lineAt(view.state.selection.main.head).text, 'c');
  assert.deepEqual(view.marks, [[{ from: 0, to: 4 }]]);
  assert.equal(view.kept, 1, 'the first line in view is held');
  t.mock.timers.tick(3000);
  assert.deepEqual(view.marks.at(-1), [], 'the mark goes by itself');
});

test('at the end of a file that grows the reader stays at its end, elsewhere not', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const place = { clientHeight: 100, scrollHeight: 400 };
  const atEnd = editor('a\n', { scroll: { ...place, scrollTop: 300 } });
  const above = editor('a\n', { scroll: { ...place, scrollTop: 100 } });
  for (const view of [atEnd, above]) followInEditor(view, 'a\nb\n');
  assert.equal(atEnd.scrollDOM.scrollTop, 400);
  assert.equal(above.scrollDOM.scrollTop, 100);
  // A change further up is none the end moves with.
  const other = editor('a\nb\n', { scroll: { ...place, scrollTop: 300 } });
  followInEditor(other, 'A\nb\n');
  assert.equal(other.scrollDOM.scrollTop, 300);
});

test('the same text is no edit', () => {
  const view = editor('a\n');
  followInEditor(view, 'a\n');
  assert.deepEqual(view.marks, []);
});

test('a block of a preview is found again after blocks came and went above it', () => {
  const parts = [[0, 0, 0, 2], [3, 5, 5, 6]];
  assert.deepEqual([0, 2, 3, 4, 5, 9].map(index => placeOf(index, parts)), [2, 4, 5, 5, 6, 10]);
});
