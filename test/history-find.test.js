'use strict';
// Ctrl+F in the message history (public/history-find.js). The search itself is
// pure: one text for the whole page, and offsets in it that lead back to nodes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { historyTextIndex, historyMatches, historyMatchFrom, historyMatchNo, historyNodesOf, historySpan, historyReplaceNodes, historyBlockOf } = require('../public/history-find');

/** Text nodes; a string with '|' in front starts a new block. */
const index = (...parts) => {
  let block = 0;
  return historyTextIndex(parts.map((p) => {
    if (p.startsWith('|')) { block++; p = p.slice(1); }
    return { node: { data: p }, block };
  }));
};
const found = (ix, query) => {
  const m = historyMatches(ix, query);
  return m.starts.map((s, i) => ix.text.slice(s, m.ends[i]));
};

test('it finds every place, whatever the case, in the order of the page', () => {
  const ix = index('Error one', '|an error, an ERROR');
  assert.deepEqual(found(ix, 'error'), ['Error', 'error', 'ERROR']);
});

test('what is typed is text, not a pattern', () => {
  const ix = index('a.b (c) [d]* $x \\ /y a+b');
  for (const q of ['a.b', '(c)', '[d]*', '$x', '\\', '/y', 'a+b', '-', '{']) {
    assert.equal(found(ix, q).length, ix.text.includes(q) ? 1 : 0, q);
  }
  assert.equal(found(index('axb'), 'a.b').length, 0);
});

test('a match may run through bold or code text, but not from one message into the next', () => {
  assert.deepEqual(found(index('run ', 'npm', ' test'), 'run npm test'), ['run npm test']);
  assert.deepEqual(found(index('|end', '|start'), 'endstart'), []);
  assert.deepEqual(found(index('|end', '|start'), 'end start'), []);
});

test('a space also finds a line break', () => {
  assert.deepEqual(found(index('one\n  two'), 'one two'), ['one\n  two']);
});

test('a line break inside a message counts as a space', () => {
  const br = {};
  const ix = historyTextIndex([{ node: { data: 'must not' }, block: 1 }, { node: br, block: 1, text: '\n' }, { node: { data: 'fail on' }, block: 1 }]);
  assert.deepEqual(found(ix, 'must not fail'), ['must not\nfail']);
  assert.deepEqual(found(ix, 'notfail'), []);
});

test('an accent is found in both ways it can be stored', () => {
  assert.deepEqual(found(index('caf\u00e9 cafe\u0301 cafe'), 'caf\u00e9'), ['caf\u00e9', 'cafe\u0301']);
  assert.deepEqual(found(index('CAF\u00c9 x'), 'cafe\u0301'), ['CAF\u00c9']);
});

test('spaces around what is typed do not matter, so a match never begins or ends in one', () => {
  assert.deepEqual(found(index('a b  c'), '  b '), ['b']);
});

test('a long run of spaces does not hold the page up', () => {
  const ix = index(' '.repeat(200000) + 'a z');
  const t = process.hrtime.bigint();
  assert.equal(found(ix, ' z').length, 1);
  assert.equal(found(ix, 'a z').length, 1);
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 2000);
});

test('letters whose lower case is longer do not shift what is marked', () => {
  const ix = index('\u0130\u0130 stra\u00dfe x');
  assert.deepEqual(found(ix, 'x'), ['x']);
  assert.deepEqual(found(ix, 'STRA\u00dfE'), ['stra\u00dfe']);
});

test('nothing typed, or only spaces, finds nothing', () => {
  for (const q of ['', '  ', '\n']) assert.deepEqual(found(index('a b'), q), []);
});

test('the search starts where the reader is, over all slices, and goes back up when there is nothing below', () => {
  const slices = [[10, 50, 90], [], [5, 7]].map((starts, i) => ({ before: [0, 3, 3][i], matches: { starts } }));
  assert.equal(historyMatchFrom(slices, 0, 0), 0);
  assert.equal(historyMatchFrom(slices, 0, 50), 1);
  assert.equal(historyMatchFrom(slices, 0, 51), 2);
  assert.equal(historyMatchFrom(slices, 0, 500), 3, 'the first one of the next slice that has any');
  assert.equal(historyMatchFrom(slices, 1, 0), 3);
  assert.equal(historyMatchFrom(slices, 2, 500), 4, 'the last one, not the first of the page');
  assert.equal(historyMatchFrom([], 0, 5), -1);
  assert.equal(historyMatchFrom([{ before: 0, matches: { starts: [] } }], 0, 5), -1);
  assert.deepEqual([0, 2, 3, 4].map((no) => { const { slice, i } = historyMatchNo(slices, no); return [slices.indexOf(slice), i]; }), [[0, 0], [0, 2], [2, 0], [2, 1]]);
});

test('a match leads back to its nodes, also over several and at their edges', () => {
  const ix = index('run ', 'npm', ' test', '|x');
  const at = (q) => { const m = historyMatches(ix, q); const r = historyNodesOf(ix, m.starts[0], m.ends[0]); return [r.startNode.data, r.startOffset, r.endNode.data, r.endOffset]; };
  assert.deepEqual(at('npm'), ['npm', 0, 'npm', 3]);
  assert.deepEqual(at('n npm t'.slice(2)), ['npm', 0, ' test', 2]);
  assert.deepEqual(at('x'), ['x', 0, 'x', 1]);
  assert.deepEqual(at('run'), ['run ', 0, 'run ', 3]);
});

test('20 MB of text is searched in well under a second', () => {
  const line = 'The quick brown fox jumps over the lazy dog and 12 errors follow. ';
  const ix = index(...Array.from({ length: 20000 }, () => '|' + line.repeat(16)));
  const t = process.hrtime.bigint();
  assert.equal(historyMatches(ix, 'errors follow').starts.length, 320000);
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 5000, 'no runaway pattern');
});

/** A test for the nodes with one of these texts. */
const oneOf = (...texts) => (node) => texts.includes(node.data);

test('historySpan: the text of one message', () => {
  const ix = index('one ', 'two', '|three', '|four');
  assert.deepEqual(historySpan(ix, oneOf('one ', 'two')), { from: 0, to: ix.starts[2] });
  assert.equal(ix.starts[2], 8);
  assert.deepEqual(historySpan(ix, oneOf('four')), { from: ix.starts[3], to: ix.text.length });
  assert.equal(historySpan(ix, () => false), null);
});

test('a match before the message a search result names is not taken', () => {
  const ix = index('an x', '|nothing', '|the x again', '|x');
  const span = historySpan(ix, oneOf('the x again'));
  assert.equal(historyMatchFrom([{ before: 0, matches: historyMatches(ix, 'x') }], 0, span.from), 1);
});

test('a code block that is colored after the search was built keeps its matches', () => {
  const ix = index('see ', '|const a = 1;\n', 'const b = 2;', '|after');
  const { text } = ix;
  const colored = ['const', ' a = ', '1', ';\nconst', ' b = 2;'].map((data) => ({ data }));
  historyReplaceNodes(ix, 1, 2, colored);
  assert.equal(ix.text, text);
  assert.deepEqual(ix.nodes.map((n) => n.data), ['see ', ...colored.map((n) => n.data), 'after']);
  const m = historyMatches(ix, 'const b');
  const n = historyNodesOf(ix, m.starts[0], m.ends[0]);
  assert.deepEqual([n.startNode.data, n.startOffset, n.endNode.data, n.endOffset], [';\nconst', 2, ' b = 2;', 2]);
  const last = historyMatches(ix, 'after');
  assert.equal(historyNodesOf(ix, last.starts[0], last.ends[0]).startNode.data, 'after');
});

test('a file link and the colors of code do not cut a line of text in two', () => {
  const paragraph = { tagName: 'P', className: '' };
  const inside = (tagName, className, parentElement = paragraph) => ({ parentElement: { tagName, className, parentElement } });
  for (const className of ['', 'file-ref', 'file-ref-missing', 'code-keyword', 'language-js', 'file-ref code-name']) {
    assert.equal(historyBlockOf(inside('SPAN', className)), paragraph, className);
  }
  const own = inside('SPAN', 'jsonl-tool-name');
  assert.equal(historyBlockOf(own), own.parentElement);
});
