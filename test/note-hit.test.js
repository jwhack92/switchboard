'use strict';
// public/note-hit.js: a note or a plan from a search opens where the words stand.

const test = require('node:test');
const assert = require('node:assert/strict');
const { placeOf, show } = require('../public/note-hit.js');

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
