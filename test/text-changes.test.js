'use strict';
// public/text-changes.js: the edits that make one text of another.

const test = require('node:test');
const assert = require('node:assert/strict');
const { changesBetween, differingParts, placesAfter } = require('../public/text-changes');

function apply(text, changes) {
  let out = '';
  let at = 0;
  for (const { from, to, insert } of changes) {
    assert.ok(from >= at && to >= from, 'in order, none over another');
    out += text.slice(at, from) + insert;
    at = to;
  }
  return out + text.slice(at);
}
const numbered = (count, from = 1) => Array.from({ length: count }, (_, i) => `line ${from + i}\n`).join('');

test('only the lines that differ are touched', () => {
  const before = numbered(100);
  const after = '// new\n' + before.replace('line 50\n', 'LINE 50\n').replace('line 70\n', '');
  assert.deepEqual(changesBetween(before, after).map(({ from, to, insert }) => [before.slice(from, to), insert]),
    [['', '// new\n'], ['line 50\n', 'LINE 50\n'], ['line 70\n', '']]);
  assert.deepEqual(placesAfter(changesBetween(before, after)).map(({ from, to }) => after.slice(from, to)), ['// new\n', 'LINE 50\n', '']);
});

test('nothing, all, and a last line without its end', () => {
  assert.deepEqual(changesBetween('a\n', 'a\n'), []);
  for (const [a, b] of [['', 'a\nb'], ['a\nb', ''], ['a', 'a\n'], ['a\n', 'a'], ['a\nb', 'a\nb\nc'], ['x\ny\n', 'p\nq\n']]) {
    assert.equal(apply(a, changesBetween(a, b)), b, JSON.stringify([a, b]));
  }
});

test('any two texts: the edits make the one of the other', () => {
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 400; round++) {
    const make = () => Array.from({ length: random(12) }, () => 'abcd'[random(4)] + (random(9) ? '\n' : '')).join('');
    const a = make(), b = make();
    assert.equal(apply(a, changesBetween(a, b)), b, JSON.stringify([a, b]));
  }
});

test('the end of a log that moved on: what is still there stays', () => {
  const all = numbered(5000);
  const before = all.slice(all.indexOf('line 1000\n'), all.indexOf('line 4000\n'));
  const after = all.slice(all.indexOf('line 1500\n'));
  const changes = changesBetween(before, after);
  assert.equal(apply(before, changes), after);
  assert.deepEqual(changes.map(({ from, to, insert }) => [to - from > 0, insert.length > 0]), [[true, false], [false, true]]);
});

test('two texts with nothing in common are one change, and quickly found', () => {
  const before = numbered(30000);
  const after = numbered(30000, 100000);
  const from = performance.now();
  const changes = changesBetween(before, after);
  assert.equal(changes.length, 1);
  assert.equal(apply(before, changes), after);
  assert.ok(performance.now() - from < 2000);
  assert.deepEqual(differingParts([1, 2, 3], [1, 9, 3]), [[1, 2, 1, 2]]);
});
