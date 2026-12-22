'use strict';
// values.js: what many parts of main ask of a value, and the helpers of the page
// for elements (public/utils.js), each of which took the place of several copies.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { isRecord, isInside, two, errorText, messageWords } = require('../values');
const { load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');

test('a record has names; a list, a text and nothing are none', () => {
  assert.deepEqual([{}, { a: 1 }, [], 'a', null, undefined, 3].map(isRecord), [true, true, false, false, false, false, false]);
});

test('inside a folder is the folder and what lies in it, not one whose name only begins the same', () => {
  const root = path.resolve('work', 'app');
  assert.deepEqual([root, path.join(root, 'a', 'b'), path.join(root, '..notes')].map((at) => isInside(root, at)), [true, true, true]);
  assert.deepEqual([path.dirname(root), `${root}2`, path.join(root, '..', 'other', 'a')].map((at) => isInside(root, at)), [false, false, false]);
});

test('two digits, and what an error says whatever was thrown', () => {
  assert.deepEqual([0, 7, 12].map(two), ['00', '07', '12']);
  assert.deepEqual([new Error('full'), 'text', new Error(''), null, Object.create(null)].map(errorText), ['full', 'text', 'Error', 'null', 'unknown error']);
});

test('the words of a message are its text, or its text blocks, a line for each', () => {
  const blocks = [{ type: 'text', text: 'one' }, null, { type: 'tool_use', name: 'Bash' }, { type: 'text', text: 5 }, { type: 'text', text: 'two' }];
  assert.deepEqual(['plain', blocks, undefined, {}].map(messageWords), ['plain', 'one\ntwo', '', '']);
});

test('an element is made with its parent or with its properties, and its text is only text', () => {
  const page = keyPage();
  const { makeIn, makeWith } = load(ELEMENTS, { file: 'public/utils.js', globals: page.globals });
  const parent = makeIn('div', 'box');
  const button = makeIn('button', 'go', parent, '<b>Go</b>');
  assert.deepEqual([button.type, button.textContent, button.parentElement === parent], ['button', '<b>Go</b>', true]);
  const list = makeWith('div', 'list', { role: 'listbox', 'aria-label': 'Files', textContent: '' }, null, button, undefined);
  assert.deepEqual([list.getAttribute('aria-label'), list.children.length], ['Files', 1]);
});
