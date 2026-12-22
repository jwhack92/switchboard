'use strict';
// What a replace changes and what it becomes: replace-in-files-match.js, public/replace-text.js,
// and the switches of the search (find-in-files-match.js). No disk.

const test = require('node:test');
const assert = require('node:assert/strict');
const { linePattern } = require('../find-in-files-match');
const { textIn, listMatches, editsIn, applyEdits, inverseOf } = require('../replace-in-files-match');
const { replacementFor } = require('../public/replace-text');

/** text with every match replaced, and that the way back leads to the old text. */
function replaced(text, words, by, { regex = false, only, ...switches } = {}) {
  const edits = editsIn(text, linePattern(words, regex, switches), { regex, by, only });
  const after = applyEdits(text, edits);
  assert.equal(applyEdits(after, inverseOf(text, edits)), text, 'undo');
  return after;
}

test('words: what is put in is text, whatever signs are in it', () => {
  assert.equal(replaced('a.b axb a.b', 'a.b', '$1 $& \\n'), '$1 $& \\n axb $1 $& \\n');
  assert.equal(replaced('one two', 'one ', ''), 'two');
});

test('upper and lower case count once a capital is typed, or when it is asked for', () => {
  assert.equal(replaced('boat Boat BOAT', 'boat', 'x'), 'x x x');
  assert.equal(replaced('boat Boat BOAT', 'Boat', 'x'), 'boat x BOAT');
  assert.equal(replaced('boat Boat BOAT', 'boat', 'x', { matchCase: true }), 'x Boat BOAT');
  assert.equal(replaced('boat Boat', 'b(oat)', '$1', { regex: true, matchCase: true }), 'oat Boat');
});

test('whole words, in letters of every script', () => {
  assert.equal(replaced('cat concat cat_ cat2 (cat) écat caté cat', 'cat', 'x', { whole: true }), 'x concat cat_ cat2 (x) écat caté x');
  assert.equal(replaced('Größe Größen', 'größe', 'x', { whole: true }), 'x Größen');
  assert.equal(replaced('ab b a', 'a|b', 'x', { regex: true, whole: true }), 'ab x x', 'an "or" is one word of either');
  assert.throws(() => linePattern('a)(b', true, { whole: true }), SyntaxError);
});

test('an expression: groups by number and by name, "$$", and what is no group stays as it is', () => {
  assert.equal(replaced('let a = 1;', '(\\w+) = (\\d)', '$2 = $1 [$&] $$1 $3', { regex: true }), 'let 1 = a [a = 1] $1 $3;');
  assert.equal(replaced('2026-12', '(?<y>\\d+)-(?<m>\\d+)', '$<m>/$<y>$<none>', { regex: true }), '12/2026');
  assert.equal(replaced('ac', 'a(b)?c', '<$1>', { regex: true }), '<>', 'a group that took no part is nothing');
  assert.equal(replacementFor('$12 $02 $00', true, ['m', 'one', 'two']), 'one2 two $00');
  for (const by of ['$1-$2', '$$&', '$&$&', 'a$', '$3']) {
    assert.equal(replacementFor(by, true, ['ab', 'a', 'b']), 'ab'.replace(/(a)(b)/, by), by);
  }
});

test('line ends, the byte order mark and the last line stay', () => {
  assert.equal(replaced('\uFEFFa\r\na\na\r\nb', 'a', 'x'), '\uFEFFx\r\nx\nx\r\nb');
  assert.equal(replaced('\uFEFFa\r\nb\r\n', '^', '> ', { regex: true }), '\uFEFF> a\r\n> b\r\n', '"^" is before each line, not after the last one');
  assert.equal(replaced('a \r\nb  \n', '\\s+$', '', { regex: true }), 'a\r\nb\n', 'an expression never takes the end of a line');
  assert.equal(replaced('a\r\nb', '$', ';', { regex: true }), 'a;\r\nb;');
});

test('an empty match goes on by one letter, also by one of two halves', () => {
  assert.equal(replaced('ab', 'x*', '-', { regex: true }), 'ab'.replace(/x*/g, '-'));
  assert.equal(replaced('🚢🚢', '🚢', 'x'), 'xx');
});

test('one of them only', () => {
  assert.equal(replaced('a a\na', 'a', 'bb', { only: 1 }), 'a bb\na');
  assert.equal(replaced('a a\na', 'a', 'bb', { only: 7 }), 'a a\na');
});

test('a row is one match, near the beginning of what is shown, and says how many there are', () => {
  const list = listMatches('  one two one\n' + 'x'.repeat(500) + 'one\n', linePattern('one'), false, 2);
  assert.deepEqual([list.matches, list.cut], [3, true]);
  assert.deepEqual(list.lines, [
    { line: 1, column: 3, length: 3, text: 'one two one', marks: [[0, 3]], nth: 0 },
    { line: 1, column: 11, length: 3, text: 'one two one', marks: [[8, 11]], nth: 1 }]);
  const [far] = listMatches('x'.repeat(500) + 'one', linePattern('one'), false, 1).lines;
  assert.equal(far.text.slice(...far.marks[0]), 'one');
  assert.ok(far.marks[0][0] < 30, 'the old and the new text fit beside it');
  assert.deepEqual(listMatches('ab', linePattern('(?<n>a)(b)', true), true, 1).lines[0].named, { n: 'a' });
  assert.equal(listMatches('abc', linePattern('x'), false, 1), null);
});

test('no text is made of what is none', () => {
  assert.deepEqual(textIn(Buffer.from('a\0b')), { problem: 'binary' });
  assert.deepEqual(textIn(Buffer.from([0x61, 0xE9, 0x62])), { problem: 'encoding' });
  assert.deepEqual(textIn(Buffer.from('é')), { text: 'é' });
});
