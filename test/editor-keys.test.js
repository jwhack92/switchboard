'use strict';
// Several cursors, columns and Tab in the editors (public/editor-keys-setup.js):
// what they make of a text. The module is bundled in memory. That the mouse and
// the keys reach it is for the smoke check.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const Module = require('module');

function setup() {
  const { outputFiles } = require('esbuild').buildSync({
    stdin: { contents: `export * from './editor-keys-setup.js'; export { EditorState, EditorSelection } from '@codemirror/state';
      export { indentUnit } from '@codemirror/language';`, resolveDir: path.join(__dirname, '..', 'public') },
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
  });
  const made = new Module('editor-keys-in-memory');
  made._compile(outputFiles[0].text, 'editor-keys-in-memory.js');
  return made.exports;
}
const { columnRanges, toggleCursor, indentHere, indentOf, EditorState, EditorSelection, indentUnit } = setup();

const stateOf = (doc, selection, ...extensions) => EditorState.create({ doc, selection, extensions: [EditorState.allowMultipleSelections.of(true), ...extensions] });
const texts = (state, ranges) => ranges.map((range) => state.sliceDoc(range.from, range.to));

test('a column takes the same place of each line, either way round', () => {
  const state = stateOf('one two\nabc def\nfour five');
  const column = (a, b) => texts(state, columnRanges(state, a, b));
  assert.deepEqual(column({ line: 1, col: 4 }, { line: 3, col: 7 }), ['two', 'def', ' fi']);
  assert.deepEqual(column({ line: 3, col: 7 }, { line: 1, col: 4 }), ['two', 'def', ' fi']);
});

test('a line that ends before the column gets no cursor, unless none reaches it', () => {
  const state = stateOf('a long line\n\nx\nanother one');
  assert.deepEqual(texts(state, columnRanges(state, { line: 1, col: 2 }, { line: 4, col: 6 })), ['long', 'othe']);
  const short = columnRanges(state, { line: 2, col: 5 }, { line: 3, col: 9 });
  assert.deepEqual(short.map((range) => range.head), [12, 14], 'at the ends');
});

test('a tab counts as wide as it is shown', () => {
  const state = stateOf('\tx = 1\n    y = 2');
  assert.deepEqual(texts(state, columnRanges(state, { line: 1, col: 4 }, { line: 2, col: 5 })), ['x', 'y']);
});

test('a click adds a cursor, a second one takes it away, and one stays', () => {
  const one = EditorSelection.single(3);
  const two = toggleCursor(one, 8);
  assert.deepEqual(two.ranges.map((range) => range.head), [3, 8]);
  assert.equal(two.main.head, 8);
  assert.deepEqual(toggleCursor(two, 3).ranges.map((range) => range.head), [8]);
  assert.deepEqual(toggleCursor(one, 3).ranges.map((range) => range.head), [3]);
});

/** The text after Tab, or null when Tab was left to the page. */
function afterTab(doc, selection, unit = '  ', ...more) {
  let state = stateOf(doc, selection, indentUnit.of(unit), ...more);
  return indentHere({ state, dispatch: (tr) => { state = tr.state; } }) ? state.doc.toString() : null;
}

test('Tab goes to the next step inside a line, and moves the line from its start', () => {
  assert.equal(afterTab('abc', { anchor: 3 }), 'abc ');
  assert.equal(afterTab('abc', { anchor: 2 }, '    '), 'ab  c');
  assert.equal(afterTab('a b', { anchor: 1 }, '\t'), 'a\t b');
  assert.equal(afterTab('  abc', { anchor: 1 }), '    abc');
});

test('Tab with a selection moves its lines, and at several cursors each', () => {
  assert.equal(afterTab('a\nb\nc', { anchor: 0, head: 3 }), '  a\n  b\nc');
  assert.equal(afterTab('ab\nabc', EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(6)])), 'ab  \nabc ');
});

test('Tab leaves a text that is only read', () => {
  assert.equal(afterTab('abc', { anchor: 1 }, '  ', EditorState.readOnly.of(true)), null);
});

test('the step is the one of the file', () => {
  const of = (text) => indentOf(stateOf(text).doc);
  assert.equal(of('func main() {\n\tprint()\n}'), '\t');
  assert.equal(of('def a():\n    b\n        c'), '    ');
  assert.equal(of('/*\n * note\n */\nif (a) {\n  b\n    c\n}'), '  ');
  assert.equal(of('no indent'), '  ');
});
