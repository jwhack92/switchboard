'use strict';
// public/find-matches.js, the parts of public/find-in-view.js that need no page,
// and the JSON reader's opening of branches for a search.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { Element } = require('../test-support/fake-page');
const { findMatches, patternFor } = require('../public/find-matches.js');
const { textIndex, locate } = require('../public/find-in-view.js');

test('matches do not overlap, ignore case, and are positions in the text as it is', () => {
  assert.deepEqual(findMatches('aaaaa', 'aa').matches, [[0, 2], [2, 4]]);
  assert.deepEqual(findMatches('Ab aB ab', 'AB').matches, [[0, 2], [3, 5], [6, 8]]);
  assert.deepEqual(findMatches('a.b axb f(x) f[x]', 'a.b').matches, [[0, 3]]);
  assert.deepEqual(findMatches('a.b axb f(x) f[x]', 'f(x)').matches, [[8, 12]]);
  assert.deepEqual(findMatches('^$*+?{}|\\/-', '^$*+?{}|\\/-').matches, [[0, 11]]);
  assert.deepEqual(findMatches('abc', ''), { matches: [], limited: false });
  assert.deepEqual(findMatches('', 'a'), { matches: [], limited: false });
  // 'İ'.toLowerCase() is two units long, so positions from a lowercased copy are off by one.
  assert.deepEqual(findMatches('İx İX', 'x').matches, [[1, 2], [4, 5]]);
});

test('the limit', () => {
  const text = 'e'.repeat(10);
  assert.deepEqual(findMatches(text, 'e', 10).limited, false);
  const cut = findMatches(text, 'e', 3);
  assert.deepEqual(cut, { matches: [[0, 1], [1, 2], [2, 3]], limited: true });
  const long = findMatches('e '.repeat(6000), 'e');
  assert.equal(long.matches.length, 5000);
  assert.equal(long.limited, true);
});

test('a 2 MB text is read once, not once per match', () => {
  const text = 'e '.repeat(1024 * 1024);
  const originals = {};
  let copies = 0;
  for (const name of ['toLowerCase', 'toUpperCase', 'toLocaleLowerCase', 'slice', 'substring']) {
    originals[name] = String.prototype[name];
    String.prototype[name] = function (...args) {
      if (this.length === text.length && ++copies > 1) throw new Error('the text was copied again by ' + name);
      return originals[name].apply(this, args);
    };
  }
  try {
    assert.equal(findMatches(text, 'E').matches.length, 5000);
  } finally {
    Object.assign(String.prototype, originals);
  }
});

test('the pattern takes the query as it is written', () => {
  assert.equal(patternFor('a+b').test('A+B'), true);
  assert.equal(patternFor('a+b').test('aab'), false);
  assert.equal(patternFor(''), null);
});

test('the editor marks and counts from one search', () => {
  const [setup, marks] = ['codemirror-setup.js', 'find-marks.js']
    .map(name => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'));
  assert.match(marks, /from '\.\/find-matches\.js'/);
  assert.equal(marks.match(/findMatches\(/g).length, 1);
  assert.match(setup, /import \{ searchField, [^}]*\} from '\.\/find-marks\.js'/);
  assert.doesNotMatch(setup, /findMatches\(|toLowerCase\(\)\.indexOf/);
  assert.match(setup, /window\.cmOpenSearch = /);
});

// ── The text of a rendered view ─────────────────────────────────────

const text = data => ({ nodeType: 3, data });
const el = (tagName, ...childNodes) => ({ nodeType: 1, tagName, childNodes });

test('a match may run across inline elements but not across blocks', () => {
  const bold = text('bar');
  const first = text('foo ');
  const second = text('next');
  const tree = el('DIV', el('P', first, el('STRONG', bold)), el('P', second));
  const index = textIndex(tree);
  assert.equal(index.text, 'foo bar\nnext');
  const [match] = findMatches(index.text, 'foo bar').matches;
  assert.deepEqual(locate(index.parts, match), { start: first, startOffset: 0, end: bold, endOffset: 3 });
  assert.deepEqual(locate(index.parts, findMatches(index.text, 'next').matches[0]),
    { start: second, startOffset: 0, end: second, endOffset: 4 });
  assert.deepEqual(locate(index.parts, findMatches(index.text, 'bar').matches[0]),
    { start: bold, startOffset: 0, end: bold, endOffset: 3 }, 'a match that starts where a node does');
  assert.equal(textIndex(el('DIV', el('P', text('a'), el('BR'), text('b')))).text, 'a\nb');
});

// ── JSON branches ───────────────────────────────────────────────────

test('closed branches that hold a match are built and opened, the others stay shut', () => {
  const before = globalThis.document;
  globalThis.document = { createElement: tag => new Element(tag) };
  try {
    const JsonReader = require('../public/json-reader.js');
    const source = JSON.stringify({ shut: { a: { b: 'needle' } }, other: { c: [1, 2] }, deep: [[{ needleKey: 1 }]] });
    const tree = JsonReader.parseJsonForReader(source);
    const container = new Element();
    const state = { open: new Set() }; // a reload: nothing was left open
    JsonReader.renderTree(container, tree.root, state);
    const nodes = () => container.all('.json-reader-node');
    assert.equal(nodes().length, 1, 'only the top is built');
    const pattern = patternFor('needle');
    assert.equal(JsonReader.openMatches(container, value => pattern.test(value)), false);
    const key = node => node.children[0].all('.json-reader-key')[0]?.textContent;
    const open = nodes().filter(node => node.open).map(key);
    assert.deepEqual(open.filter(Boolean), ['"shut"', '"a"', '"deep"', '0', '0']);
    assert.equal(nodes().find(node => key(node) === '"other"').open, false);
    assert.equal(container.all('.json-reader-string')[0].textContent, '"needle"');
    assert.equal(state.open.has('/shut/a'), true, 'a reload keeps them open');
    // A match on a key and its value together, as the row reads.
    const whole = new Element();
    JsonReader.renderTree(whole, tree.root, { open: new Set() });
    JsonReader.openMatches(whole, value => value === '"b": "needle"');
    assert.deepEqual(whole.all('.json-reader-node').filter(node => node.open).map(key).filter(Boolean), ['"shut"', '"a"']);
    // Past the limit it says so.
    const many = new Element();
    const big = JsonReader.parseJsonForReader(JSON.stringify(Array.from({ length: 30 }, () => [['x']])));
    JsonReader.renderTree(many, big.root, { open: new Set() });
    assert.equal(JsonReader.openMatches(many, value => value.includes('x'), 5), true);
  } finally {
    globalThis.document = before;
  }
});
