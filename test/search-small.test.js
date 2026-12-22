'use strict';
// search-small.js: the search over plans and agent files.

const test = require('node:test');
const assert = require('node:assert/strict');
const { searchSmall } = require('../search-small');

const ROWS = [
  { id: 'far', title: 'notes', body: 'release\n'.repeat(3) + 'and much later a version' },
  { id: 'row', title: 'notes', body: 'the release version is bumped' },
  { id: 'title', title: 'Release version', body: 'x' },
  { id: 'caf\u00e9', title: 'style', body: 'Write Caf\u00e9 so' },
];
/** As db.js answers: the words as they are typed, and only the rows asked for are read. */
function over(rows = ROWS) {
  const read = [];
  return { read, byType: (_type, words, { titleOnly }) => rows.filter((r) => words.every((w) => (titleOnly ? r.title : r.title + ' ' + r.body).toLowerCase().includes(w))).map((r) => r.id),
    texts: (_type, ids) => { read.push(ids && [...ids]); return rows.filter((r) => !ids || ids.includes(r.id)); } };
}

test('the title first, then the words in a row, and a line that shows where', () => {
  const db = over();
  const { ids, lines, words, shown } = searchSmall(db, 'memory', 'version of the release version');
  assert.deepEqual([ids, words, shown], [['title', 'far', 'row'], ['version', 'release'], 3]);
  assert.deepEqual(searchSmall(db, 'memory', 'release version').ids, ['title', 'row', 'far']);
  assert.match(lines.row.snippet, /release version/);
  assert.equal(lines.title, undefined, 'the title says it');
  assert.ok(db.read.every((ids) => ids.length === 3), 'the other texts are not read');
});

test('without the accent, with an error, and titles only', () => {
  assert.deepEqual(searchSmall(over(), 'memory', 'cafe').ids, ['caf\u00e9']);
  const { ids, instead } = searchSmall(over(), 'memory', 'relase version');
  assert.deepEqual([ids[0], instead], ['title', ['release']]);
  assert.deepEqual(searchSmall(over(), 'memory', 'release', true).ids, ['title']);
  assert.deepEqual(searchSmall(over(), 'memory', 'nothing').ids, []);
  assert.deepEqual(searchSmall(over(), 'memory', '  ').ids, []);
});
