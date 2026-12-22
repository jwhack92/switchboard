'use strict';
// How wide a diff is whose lines do not wrap (public/git-diff-wrap.js). What it
// looks like is for the smoke check.

const test = require('node:test');
const assert = require('node:assert/strict');
const { gitDiffColumns } = require('../public/git-diff-wrap');
const { parseGitDiff } = require('../public/git-diff-model');

const widthOf = (...lines) => gitDiffColumns(parseGitDiff(['diff --git a/x b/x', `@@ -1,0 +1,${lines.length} @@`, ...lines.map((line) => `+${line}`), ''].join('\n')));

test('the longest line counts, tabs at their widest and wide letters twice', () => {
  assert.equal(widthOf('abc', 'abcdef', 'ab'), 6);
  assert.equal(widthOf('\tab', 'abcde'), 6);
  assert.equal(widthOf('abcde', '漢字漢字'), 8);
  assert.equal(widthOf(''), 0);
});

test('a line of a million letters is as wide as what is shown of it', () => {
  assert.equal(widthOf('x'.repeat(1e6)), 5100);
});

test('there is room for what is said at the end of a line', () => {
  const model = parseGitDiff('@@ -1 +1 @@\n-a\n+b\n\\ No newline at end of file\n');
  assert.ok(gitDiffColumns(model) > 35);
});
