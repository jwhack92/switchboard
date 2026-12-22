'use strict';
// search-text.js: what a search box means.

const test = require('node:test');
const assert = require('node:assert/strict');
const { wordsOf, isShort, quoted, bestMatch, snippetAt } = require('../search-text');

test('words: in any order, each once, quotes keep a phrase together', () => {
  assert.deepEqual(wordsOf('  Handoff "Context  Meter" spec.md a "open po'),
    ['handoff', 'context meter', 'spec.md', 'a', 'open', 'po']);
  assert.deepEqual(wordsOf('xxx XXX'), ['xxx']);
  assert.deepEqual(wordsOf('"" "'), []);
  assert.equal(wordsOf(Array.from({ length: 51 }, (_, i) => 'w' + i).join(' ')).length, 50);
});

test('isShort: one and two characters are too short for the index, counted as characters', () => {
  for (const q of ['a', 'UI', '中文', '\u{1F600}\u{1F600}']) assert.equal(isShort(q), true, q);
  for (const q of ['fix', '中文字', '\u{1F600}ab']) assert.equal(isShort(q), false, q);
});

test('quoted: quotes in the typed text are literal', () => {
  assert.equal(quoted('say "hi"'), '"say ""hi"""');
});

test('bestMatch: the words in a row, else the longest that is there', () => {
  assert.deepEqual(bestMatch('The Context\n handoff', ['context', 'handoff']), { find: 'context handoff', at: 4 });
  assert.deepEqual(bestMatch('a handoff', ['context', 'handoff']), { find: 'handoff', at: 2 });
  assert.equal(bestMatch('a+b (c)', ['a+b', '(c)']).find, 'a+b (c)');
  assert.equal(bestMatch('nothing', ['context', 'handoff']), null);
});

test('snippetAt: one line, marked where it was cut', () => {
  const line = snippetAt('a'.repeat(100) + ' needle ' + 'b'.repeat(200), 101);
  assert.ok(line.startsWith('…') && line.endsWith('…') && line.includes('needle'), line);
  assert.ok(line.length <= 122);
  assert.equal(snippetAt('one\n  two', 0), 'one two');
  for (let at = 0; at < 4; at++) assert.ok(!snippetAt('x'.repeat(at) + '😀'.repeat(200), 100).includes('\uFFFD'));
});
