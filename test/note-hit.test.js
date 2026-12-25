'use strict';
// public/note-hit.js: a note or a plan from a search opens where the words stand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { placeOf, placeOfLine, show, showLine } = require('../public/note-hit.js');

const found = (text, words) => { const at = placeOf(text, words); return at && text.slice(at.from, at.to); };

test('all words in a row are found first, else the longest that is there', () => {
  assert.equal(found('A gate. The green\n gate.', ['green', 'gate']), 'green\n gate');
  assert.equal(found('A gate, and it is green.', ['gate', 'green']), 'green');
  assert.equal(found('Only a gate.', ['gate', 'green']), 'gate');
  assert.equal(found('Nothing', ['gate']), null);
  assert.equal(found('Nothing', []), null);
});

test('capitals, accents and signs are as the search has them', () => {
  assert.equal(found('Le Caf\u00e9 Noir', ['cafe']), 'Caf\u00e9');
  assert.equal(found('call f(x) now', ['f(x)']), 'f(x)');
  assert.equal(found('one  exact\nsentence', ['exact sentence']), 'exact\nsentence');
});

test('in the editor it goes to the line and marks the word, and the keyboard stays in the list', () => {
  const went = [];
  const panel = { previewMode: false, getContent: () => 'one\ntwo\n  the anemone\n', goTo: (...args) => went.push(args) };
  show({ panel }, ['anemone']);
  assert.deepEqual(went, [[3, 7, null, { length: 7, focus: false }]]);
  show({ panel }, ['not there']);
  show(null, ['anemone']);
  assert.equal(went.length, 1, 'without the word it stays at the top');
});

test('a line of the file is found in the text of its preview, also when its words stand there more than once', () => {
  const file = '# Gate\n\nThe gate is red.\n\n- The gate is **red**, see [the book](book.md#x) too.\n\n| green | red |\n\nThe gate is red.\n';
  const shown = 'Gate\nThe gate is red.\nThe gate is red, see the book too.\ngreenred\nThe gate is red.\n';
  const at = (n) => { const place = placeOfLine(shown, file, n); return place && [place.from, shown.slice(place.from, place.to)]; };
  assert.deepEqual([1, 3, 5, 9].map(at), [[0, 'Gate'], [5, 'The gate is red'], [22, 'The gate is red, see the book too'], [66, 'The gate is red']]);
  assert.deepEqual(at(4), at(3), 'an empty line: the one above it');
  assert.deepEqual(at(99), at(9), 'the file has become shorter');
  assert.equal(at(7), null, 'nothing is marked when it is not there');
  assert.equal(placeOfLine('', '\n\n', 2), null);
});

test('a line in the editor', () => {
  const went = [];
  showLine({ panel: { previewMode: false, goTo: (...args) => went.push(args) } }, 12);
  showLine(null, 12);
  showLine({ panel: { previewMode: false } }, 0);
  assert.deepEqual(went, [[12, 1, null, { focus: false }]]);
});
